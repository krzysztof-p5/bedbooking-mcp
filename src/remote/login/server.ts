import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { sha1Hex, type Credentials } from '../../auth/credentials.js';
import { AuthError, createTokenManager, type TokenManager } from '../../auth/token-manager.js';
import type { Logger } from '../../logging.js';
import { ACCESS_LEVELS, type AccessLevel } from '../../operation-policy.js';
import { ceilingFromScopes, scopesUpTo, TokenError, type Principal, type TokenVerifier } from '../auth.js';
import { normalizeLogin, type BuiltinAuthConfig, type RemoteConfig } from '../config.js';
import { HttpError, readText, send, type AuthorizationServer } from '../http.js';
import { createClientRegistry, redirectMatches, RegistrationError, type Client } from './clients.js';
import { deriveKeys, safeEqual } from './keys.js';
import { createLoginLimiter } from './limiter.js';
import { errorPage, signInPage } from './page.js';
import {
  ACCESS_LIFETIME_S,
  createTokenCodec,
  InvalidTokenError,
  REFRESH_LIFETIME_S,
  SIGN_IN_LIFETIME_S,
} from './tokens.js';
import { verifyTotp } from './totp.js';

/**
 * The built-in authorization server (OAuth 2.1, docs/REMOTE.md "Logowanie
 * przez BedBooking"): users sign in with their BedBooking login and password,
 * checked by signing in to BedBooking, and the server issues its own tokens.
 * Tool calls then reach BedBooking with the credentials of whoever signed in.
 */

export const PATHS = {
  metadata: '/.well-known/oauth-authorization-server',
  register: '/oauth/register',
  authorize: '/oauth/authorize',
  token: '/oauth/token',
} as const;

const MAX_FORM_BYTES = 16 * 1024;
const MAX_SESSIONS = 32;
const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const PKCE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

const GENERIC_FAILURE = 'Nieprawidłowy login, hasło albo kod. Sprawdź dane i spróbuj ponownie.';

export interface BuiltinLogin {
  authorizationServer: AuthorizationServer;
  verifier: TokenVerifier;
  /** The BedBooking sign-in of one user, shared by their sign-in check and tool calls. */
  tokenManagerFor(credentials: Credentials): TokenManager;
}

export interface BuiltinLoginOptions {
  remote: RemoteConfig & { auth: BuiltinAuthConfig };
  /** The most the server allows; a sign-in can choose this level or less. */
  ceiling: AccessLevel | null;
  fetch: typeof fetch;
  logger: Logger;
  now?: () => number;
}

type AuthorizationRequest =
  | { kind: 'fatal'; message: string }
  | { kind: 'redirect'; redirectUri: string; state: string | null; error: string; description: string }
  | {
      kind: 'ok';
      client: Client;
      redirectUri: string;
      state: string | null;
      codeChallenge: string;
      requestedLevel: AccessLevel | null;
      params: Record<string, string>;
    };

const s256 = (verifier: string) => createHash('sha256').update(verifier, 'ascii').digest('base64url');

/**
 * How long a spent refresh token may be presented again by its own client and
 * still be honoured, so that a retry after a lost response or two refreshes in
 * parallel do not sign the user out. Past this, a second use counts as theft.
 */
export const REFRESH_REUSE_GRACE_S = 30;

/** A string-keyed map whose entries expire, for single-use codes, spent refresh tokens and revoked families. */
function expiringMap<V>(now: () => number) {
  const entries = new Map<string, { until: number; value: V }>();
  return {
    get(id: string): V | undefined {
      const entry = entries.get(id);
      return entry !== undefined && entry.until > now() ? entry.value : undefined;
    },
    has(id: string) {
      return this.get(id) !== undefined;
    },
    set(id: string, expiresAt: number, value: V) {
      if (entries.size > 10_000) {
        for (const [key, entry] of entries) if (entry.until <= now()) entries.delete(key);
      }
      entries.set(id, { until: expiresAt, value });
    },
  };
}

export function createBuiltinLogin(options: BuiltinLoginOptions): BuiltinLogin {
  const { remote, logger, ceiling } = options;
  const auth = remote.auth;
  const now = options.now ?? Date.now;
  const keys = deriveKeys(auth.secret);
  const clients = createClientRegistry(keys.clients, auth.redirectHosts);
  const codec = createTokenCodec({ key: keys.tokens, issuer: remote.issuer, resource: remote.resource, now });
  // Logins off the list never reach BedBooking, so they do not count towards the total limit.
  const limiter = createLoginLimiter(now, (login) => auth.allowedUsers.has(login));
  /** Used authorization codes, with the token family each one started. */
  const usedCodes = expiringMap<string>(now);
  /** Spent refresh tokens, with the time they were spent. */
  const spentRefreshTokens = expiringMap<number>(now);
  /**
   * Token families revoked because a spent refresh token was presented again:
   * one of the two holders is not the rightful client, and the server cannot
   * tell which, so neither keeps access. An entry outlives every token the
   * family could still hold (no new ones are issued once it is revoked).
   */
  const revokedFamilies = expiringMap<true>(now);
  const revokeFamily = (reason: string, subject: string, clientName: string, family: string) => {
    revokedFamilies.set(family, now() + REFRESH_LIFETIME_S * 1000, true);
    logger.warn(`${reason}; its token family is revoked`, { subject, client: clientName });
  };
  /** The last TOTP time step accepted per login: a code works once. */
  const lastTotpStep = new Map<string, number>();
  const offeredLevels: AccessLevel[] =
    ceiling === null ? [] : ACCESS_LEVELS.slice(0, ACCESS_LEVELS.indexOf(ceiling) + 1);
  const isAllowed = (login: string) => auth.allowedUsers.has(normalizeLogin(login));
  const url = (path: string) => `${remote.issuer}${path}`;

  const sessions = new Map<string, TokenManager>();
  const tokenManagerFor = (credentials: Credentials): TokenManager => {
    const key = `${credentials.username}\n${credentials.passwordSha1}`;
    let manager = sessions.get(key);
    if (manager === undefined) {
      manager = createTokenManager({
        getCredentials: () => credentials,
        fetch: options.fetch,
        logger,
        now,
        reauthHint: 'Reconnect the BedBooking connector and sign in again.',
      });
      if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value as string);
    } else {
      sessions.delete(key);
    }
    // Most recently used last, so the oldest is evicted first.
    sessions.set(key, manager);
    return manager;
  };

  const metadata = {
    issuer: remote.issuer,
    authorization_endpoint: url(PATHS.authorize),
    token_endpoint: url(PATHS.token),
    registration_endpoint: url(PATHS.register),
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
    scopes_supported: ceiling === null ? [] : scopesUpTo(ceiling),
    authorization_response_iss_parameter_supported: true,
  };

  function parseAuthorizationRequest(params: URLSearchParams): AuthorizationRequest {
    const clientId = params.get('client_id') ?? '';
    const client = clientId === '' ? null : clients.find(clientId);
    if (client === null) {
      return {
        kind: 'fatal',
        message: 'Nieznana aplikacja. Usuń połączenie w aplikacji i dodaj je ponownie.',
      };
    }
    const redirectUri = params.get('redirect_uri') ?? '';
    if (!client.redirectUris.some((registered) => redirectMatches(registered, redirectUri))) {
      return { kind: 'fatal', message: 'Adres powrotu nie zgadza się z rejestracją aplikacji.' };
    }
    const state = params.get('state');
    const fail = (error: string, description: string): AuthorizationRequest => ({
      kind: 'redirect',
      redirectUri,
      state,
      error,
      description,
    });
    if (params.get('response_type') !== 'code') {
      return fail('unsupported_response_type', 'only response_type=code is supported');
    }
    const codeChallenge = params.get('code_challenge') ?? '';
    if (params.get('code_challenge_method') !== 'S256' || !PKCE_CHALLENGE.test(codeChallenge)) {
      return fail('invalid_request', 'PKCE with code_challenge_method=S256 is required');
    }
    const resource = params.get('resource');
    if (resource !== null && resource !== remote.resource) {
      return fail('invalid_target', 'the requested resource is not this server');
    }
    if (ceiling === null) return fail('access_denied', 'the server configuration allows no access');
    const scope = params.get('scope');
    const kept: Record<string, string> = {
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    };
    if (state !== null) kept.state = state;
    if (resource !== null) kept.resource = resource;
    if (scope !== null) kept.scope = scope;
    return {
      kind: 'ok',
      client,
      redirectUri,
      state,
      codeChallenge,
      requestedLevel: scope === null ? null : ceilingFromScopes(scope.split(' ')),
      params: kept,
    };
  }

  const redirectTo = (
    res: ServerResponse,
    redirectUri: string,
    state: string | null,
    values: Record<string, string>,
  ) => {
    const target = new URL(redirectUri);
    for (const [name, value] of Object.entries(values)) target.searchParams.set(name, value);
    if (state !== null) target.searchParams.set('state', state);
    // RFC 9207: lets the client check which server answered (mix-up attacks).
    target.searchParams.set('iss', remote.issuer);
    res.writeHead(303, { Location: target.href, 'Cache-Control': 'no-store' });
    res.end();
  };

  const html = (res: ServerResponse, status: number, body: string, redirectUri?: string) => {
    // A form's redirect counts as form navigation, so the client's origin must be allowed too.
    const formAction = redirectUri ? `'self' ${new URL(redirectUri).origin}` : "'self'";
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      // Not "no-referrer": that would turn the form's Origin header into "null".
      'Referrer-Policy': 'same-origin',
    });
    res.end(body);
  };

  const page = (
    request: Extract<AuthorizationRequest, { kind: 'ok' }>,
    extra: { login?: string; error?: string; level?: AccessLevel } = {},
  ) =>
    signInPage({
      params: request.params,
      clientName: request.client.name,
      redirectHost: new URL(request.redirectUri).host,
      levels: offeredLevels,
      selectedLevel:
        extra.level ??
        (request.requestedLevel !== null && offeredLevels.includes(request.requestedLevel)
          ? request.requestedLevel
          : 'read'),
      totp: auth.totpRequired,
      login: extra.login,
      error: extra.error,
    });

  async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
    const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/x-www-form-urlencoded') {
      throw new HttpError(415, 'invalid_request', 'the body must be application/x-www-form-urlencoded');
    }
    return new URLSearchParams(await readText(req, MAX_FORM_BYTES));
  }

  async function authorize(req: IncomingMessage, res: ServerResponse, query: URLSearchParams) {
    if (req.method !== 'GET' && req.method !== 'POST') {
      throw new HttpError(405, 'method_not_allowed', 'only GET and POST are supported', {
        Allow: 'GET, POST',
      });
    }
    const form = req.method === 'POST' ? await readForm(req) : null;
    const request = parseAuthorizationRequest(form ?? query);
    if (request.kind === 'fatal') {
      html(res, 400, errorPage(request.message));
      return;
    }
    if (request.kind === 'redirect') {
      redirectTo(res, request.redirectUri, request.state, {
        error: request.error,
        error_description: request.description,
      });
      return;
    }
    if (form === null) {
      html(res, 200, page(request), request.redirectUri);
      return;
    }

    if (form.get('action') !== 'allow') {
      redirectTo(res, request.redirectUri, request.state, {
        error: 'access_denied',
        error_description: 'the user denied access',
      });
      return;
    }
    const login = (form.get('login') ?? '').trim();
    const password = form.get('password') ?? '';
    const level = form.get('level') as AccessLevel | null;
    const again = (status: number, error: string) =>
      html(res, status, page(request, { login, error, level: level ?? undefined }), request.redirectUri);

    if (login === '' || password === '') return again(400, 'Podaj login i hasło BedBooking.');
    if (level === null || !offeredLevels.includes(level)) return again(400, 'Wybierz uprawnienia aplikacji.');
    const wait = limiter.retryAfter(login);
    if (wait > 0) {
      logger.warn('sign-in throttled', { client: request.client.name });
      return again(429, `Zbyt wiele nieudanych prób. Spróbuj ponownie za ${Math.ceil(wait / 60_000)} min.`);
    }
    const refuse = (reason: string) => {
      limiter.fail(login);
      logger.warn('sign-in refused', { reason, client: request.client.name });
      return again(401, GENERIC_FAILURE);
    };

    // Both checks come before BedBooking: a stranger's guesses never reach the account.
    if (!isAllowed(login)) return refuse('login not allowed');
    if (auth.totpRequired) {
      const step = verifyTotp(keys.totpSecret(login), form.get('totp') ?? '', now());
      const key = normalizeLogin(login);
      if (step === null) return refuse('wrong authenticator code');
      if (step <= (lastTotpStep.get(key) ?? -1)) return refuse('authenticator code already used');
      lastTotpStep.set(key, step);
    }

    const credentials: Credentials = { username: login, passwordSha1: sha1Hex(password) };
    try {
      await tokenManagerFor(credentials).getToken();
    } catch (error) {
      if (error instanceof AuthError && error.kind === 'invalid-credentials') {
        return refuse('rejected by BedBooking');
      }
      logger.warn('sign-in failed: BedBooking unavailable');
      return again(503, 'BedBooking nie odpowiada. Spróbuj ponownie za chwilę.');
    }

    limiter.succeed(login);
    const code = await codec.issue('code', {
      credentials,
      level,
      clientId: request.client.clientId,
      clientName: request.client.name,
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
    });
    logger.info('signed in', { client: request.client.name, level });
    redirectTo(res, request.redirectUri, request.state, { code });
  }

  function clientFromRequest(req: IncomingMessage, form: URLSearchParams): Client {
    let clientId = form.get('client_id');
    let secret = form.get('client_secret');
    const header = req.headers.authorization;
    const basic = header === undefined ? null : /^Basic\s+([A-Za-z0-9+/]+=*)\s*$/i.exec(header);
    if (basic) {
      const decoded = Buffer.from(basic[1] as string, 'base64').toString('utf8');
      const colon = decoded.indexOf(':');
      if (colon < 0) throw new HttpError(401, 'invalid_client', 'malformed client credentials');
      // RFC 6749, section 2.3.1: both parts are form-urlencoded before being joined.
      const decode = (part: string) => {
        try {
          return decodeURIComponent(part.replace(/\+/g, ' '));
        } catch {
          // A stray "%" is a malformed header from the client, not a server failure.
          throw new HttpError(401, 'invalid_client', 'malformed client credentials', {
            'WWW-Authenticate': 'Basic realm="bedbooking-mcp"',
          });
        }
      };
      const fromHeader = decode(decoded.slice(0, colon));
      if (clientId !== null && clientId !== fromHeader) {
        throw new HttpError(400, 'invalid_request', 'client_id differs from the Authorization header');
      }
      clientId = fromHeader;
      secret = decode(decoded.slice(colon + 1));
    }
    const client = clientId === null ? null : clients.find(clientId);
    if (client === null || !clients.authenticate(client, secret)) {
      throw new HttpError(401, 'invalid_client', 'unknown client or wrong client secret', {
        'WWW-Authenticate': 'Basic realm="bedbooking-mcp"',
      });
    }
    return client;
  }

  async function issueTokens(
    res: ServerResponse,
    grant: {
      credentials: Credentials;
      level: AccessLevel;
      clientId: string;
      clientName: string;
      family: string;
      signedInAt: number;
    },
  ) {
    // The server's configuration may have shrunk since the sign-in.
    const level =
      ceiling === null
        ? null
        : ACCESS_LEVELS.indexOf(grant.level) <= ACCESS_LEVELS.indexOf(ceiling)
          ? grant.level
          : ceiling;
    if (level === null)
      throw new HttpError(400, 'invalid_grant', 'the server configuration allows no access');
    const narrowed = {
      credentials: grant.credentials,
      level,
      clientId: grant.clientId,
      clientName: grant.clientName,
      family: grant.family,
      signedInAt: grant.signedInAt,
    };
    const [accessToken, refreshToken] = await Promise.all([
      codec.issue('access', narrowed),
      codec.issue('refresh', narrowed),
    ]);
    // The access token may end before its usual hour when the sign-in itself is about to end.
    const expiresIn = Math.min(
      ACCESS_LIFETIME_S,
      Math.floor((grant.signedInAt + SIGN_IN_LIFETIME_S * 1000 - now()) / 1000),
    );
    send(
      res,
      200,
      {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: expiresIn,
        refresh_token: refreshToken,
        scope: scopesUpTo(level).join(' '),
      },
      { Pragma: 'no-cache' },
    );
  }

  async function token(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== 'POST') {
      throw new HttpError(405, 'method_not_allowed', 'only POST is supported', { Allow: 'POST' });
    }
    const form = await readForm(req);
    const client = clientFromRequest(req, form);
    const resource = form.get('resource');
    if (resource !== null && resource !== remote.resource) {
      throw new HttpError(400, 'invalid_target', 'the requested resource is not this server');
    }
    const invalid = (message: string) => new HttpError(400, 'invalid_grant', message);
    const grantType = form.get('grant_type');

    if (grantType === 'authorization_code') {
      let grant;
      try {
        grant = await codec.open('code', form.get('code') ?? '');
      } catch (error) {
        if (error instanceof InvalidTokenError) throw invalid('the authorization code is invalid or expired');
        throw error;
      }
      // Single use (RFC 6749, section 4.1.2), checked before anything else about the code.
      const earlierFamily = usedCodes.get(grant.id);
      // Each sign-in starts a new token family.
      const family = randomUUID();
      if (earlierFamily === undefined) usedCodes.set(grant.id, grant.expiresAt, family);
      const verifier = form.get('code_verifier') ?? '';
      const matches =
        grant.clientId === client.clientId &&
        form.get('redirect_uri') === grant.redirectUri &&
        PKCE_VERIFIER.test(verifier) &&
        safeEqual(s256(verifier), grant.codeChallenge);
      if (earlierFamily !== undefined) {
        // Only someone who holds the PKCE verifier could have redeemed the code, so
        // a replay that proves it means the tokens issued for it may be in the wrong
        // hands (RFC 6749, section 4.1.2). A replay without it changes nothing, so a
        // bystander who saw the code cannot sign the rightful client out.
        if (matches) {
          revokeFamily('authorization code reused', grant.credentials.username, client.name, earlierFamily);
        }
        throw invalid('the authorization code has already been used');
      }
      if (grant.clientId !== client.clientId) throw invalid('the code was issued to another client');
      if (form.get('redirect_uri') !== grant.redirectUri) throw invalid('redirect_uri does not match');
      if (!matches) throw invalid('the PKCE code_verifier does not match');
      if (!isAllowed(grant.credentials.username)) throw invalid('this login is no longer allowed');
      await issueTokens(res, { ...grant, family, signedInAt: now() });
      return;
    }

    if (grantType === 'refresh_token') {
      let grant;
      try {
        grant = await codec.open('refresh', form.get('refresh_token') ?? '');
      } catch (error) {
        if (error instanceof InvalidTokenError) throw invalid('the refresh token is invalid or expired');
        throw error;
      }
      if (grant.clientId !== client.clientId) throw invalid('the refresh token was issued to another client');
      if (revokedFamilies.has(grant.family)) throw invalid('the refresh token has been revoked');
      // The refresh token already expires with its sign-in; this also covers tokens issued before that.
      if (now() >= grant.signedInAt + SIGN_IN_LIFETIME_S * 1000) {
        throw invalid('the sign-in has expired; sign in again');
      }
      // Rotation: a refresh token works once; a second use means it was copied,
      // so every token descended from it is revoked (OAuth 2.0 Security BCP, 4.14.2),
      // unless it comes within the grace period (a retry or a parallel refresh).
      const spentAt = spentRefreshTokens.get(grant.id);
      if (spentAt === undefined) {
        spentRefreshTokens.set(grant.id, grant.expiresAt, now());
      } else if (now() - spentAt > REFRESH_REUSE_GRACE_S * 1000) {
        revokeFamily('refresh token reused', grant.credentials.username, client.name, grant.family);
        throw invalid('the refresh token has already been used');
      }
      if (!isAllowed(grant.credentials.username)) throw invalid('this login is no longer allowed');
      await issueTokens(res, grant);
      return;
    }

    throw new HttpError(
      400,
      'unsupported_grant_type',
      'only authorization_code and refresh_token are supported',
    );
  }

  async function register(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== 'POST') {
      throw new HttpError(405, 'method_not_allowed', 'only POST is supported', { Allow: 'POST' });
    }
    const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') {
      throw new HttpError(415, 'invalid_client_metadata', 'the registration must be application/json');
    }
    let metadata: unknown;
    try {
      metadata = JSON.parse(await readText(req, MAX_FORM_BYTES));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, 'invalid_client_metadata', 'the registration is not valid JSON');
    }
    let registered;
    try {
      registered = clients.register(metadata, now());
    } catch (error) {
      if (error instanceof RegistrationError) throw new HttpError(400, error.code, error.message);
      throw error;
    }
    const { client, secret } = registered;
    logger.info('client registered', {
      client: client.name,
      redirectHosts: [...new Set(client.redirectUris.map((uri) => new URL(uri).host))],
    });
    send(res, 201, {
      client_id: client.clientId,
      client_id_issued_at: client.issuedAt,
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: client.authMethod,
      ...(secret === null ? {} : { client_secret: secret, client_secret_expires_at: 0 }),
    });
  }

  const authorizationServer: AuthorizationServer = {
    async handle(req, res, requestUrl) {
      switch (requestUrl.pathname) {
        case PATHS.metadata:
          if (req.method !== 'GET') {
            throw new HttpError(405, 'method_not_allowed', 'only GET is supported', { Allow: 'GET' });
          }
          send(res, 200, metadata);
          return true;
        case PATHS.register:
          await register(req, res);
          return true;
        case PATHS.authorize:
          await authorize(req, res, requestUrl.searchParams);
          return true;
        case PATHS.token:
          await token(req, res);
          return true;
        default:
          return false;
      }
    },
  };

  const verifier: TokenVerifier = {
    async verify(accessToken) {
      let grant;
      try {
        grant = await codec.open('access', accessToken);
      } catch (error) {
        if (error instanceof InvalidTokenError) {
          throw new TokenError('invalid_token', 'the access token is invalid or has expired', {
            cause: error,
          });
        }
        throw error;
      }
      if (revokedFamilies.has(grant.family)) {
        throw new TokenError('invalid_token', 'the access token has been revoked');
      }
      if (!isAllowed(grant.credentials.username)) {
        throw new TokenError('forbidden', 'this account is not allowed to use the server');
      }
      const principal: Principal = {
        subject: grant.credentials.username,
        clientId: grant.clientName || null,
        scopes: scopesUpTo(grant.level),
        ceiling: grant.level,
        credentials: grant.credentials,
      };
      return principal;
    },
  };

  return { authorizationServer, verifier, tokenManagerFor };
}
