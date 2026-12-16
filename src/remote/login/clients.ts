import { randomBytes } from 'node:crypto';
import { isLoopback } from '../config.js';
import { mac, safeEqual } from './keys.js';

/**
 * OAuth clients registered dynamically (RFC 7591). Registrations are not
 * stored: the client_id itself carries them, signed with the server key, so
 * a forged or altered client_id is rejected and nothing piles up on disk.
 */

export type ClientAuthMethod = 'none' | 'client_secret_basic' | 'client_secret_post';
const AUTH_METHODS: readonly ClientAuthMethod[] = ['none', 'client_secret_basic', 'client_secret_post'];

export interface Client {
  clientId: string;
  redirectUris: string[];
  name: string;
  authMethod: ClientAuthMethod;
  issuedAt: number;
}

const PREFIX = 'bbm_';
const MAX_REDIRECT_URIS = 10;
const MAX_URI_LENGTH = 2000;
const MAX_NAME_LENGTH = 100;

export class RegistrationError extends Error {
  constructor(
    readonly code: 'invalid_redirect_uri' | 'invalid_client_metadata',
    message: string,
  ) {
    super(message);
  }
}

/**
 * Where an authorization code may be sent: https to an allowed host, or plain
 * http to this computer (native clients such as Claude Code, RFC 8252).
 * An attacker who registers a client with their own redirect could otherwise
 * collect the code of anyone tricked into signing in through their link.
 */
export function redirectProblem(uri: string, redirectHosts: ReadonlySet<string>): string | null {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return 'is not an absolute URL';
  }
  if (url.hash !== '' || uri.includes('#')) return 'must not contain a fragment';
  if (url.username !== '' || url.password !== '') return 'must not contain a user name or password';
  if (url.protocol === 'http:' && isLoopback(url.hostname)) return null;
  if (url.protocol !== 'https:') return 'must use https (plain http only to localhost)';
  if (!redirectHosts.has(url.hostname.toLowerCase())) {
    return `points at ${url.hostname}, which is not in BEDBOOKING_OAUTH_REDIRECT_HOSTS`;
  }
  return null;
}

/** RFC 8252, section 7.3: a loopback redirect matches on any port, everything else exactly. */
export function redirectMatches(registered: string, requested: string): boolean {
  if (registered === requested) return true;
  let a: URL;
  let b: URL;
  try {
    a = new URL(registered);
    b = new URL(requested);
  } catch {
    return false;
  }
  if (a.protocol !== 'http:' || !isLoopback(a.hostname)) return false;
  return (
    b.protocol === 'http:' &&
    a.hostname === b.hostname &&
    a.pathname === b.pathname &&
    a.search === b.search &&
    b.hash === ''
  );
}

const cleanName = (value: unknown): string => {
  if (typeof value !== 'string') return '';
  // Control characters could disguise the name on the sign-in page.
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
};

export interface ClientRegistry {
  register(metadata: unknown, now: number): { client: Client; secret: string | null };
  /** The registration behind a client_id, or null when it is unknown or altered. */
  find(clientId: string): Client | null;
  /** Checks the secret of a confidential client; public clients ("none") need none. */
  authenticate(client: Client, secret: string | null): boolean;
}

export function createClientRegistry(key: Buffer, redirectHosts: ReadonlySet<string>): ClientRegistry {
  const secretFor = (clientId: string) => mac(key, `secret:${clientId}`);

  return {
    register(metadata, now) {
      if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) {
        throw new RegistrationError('invalid_client_metadata', 'the registration must be a JSON object');
      }
      const body = metadata as Record<string, unknown>;
      const uris = body.redirect_uris;
      if (!Array.isArray(uris) || uris.length === 0 || uris.length > MAX_REDIRECT_URIS) {
        throw new RegistrationError(
          'invalid_redirect_uri',
          `redirect_uris must list 1 to ${MAX_REDIRECT_URIS} addresses`,
        );
      }
      for (const uri of uris) {
        if (typeof uri !== 'string' || uri.length > MAX_URI_LENGTH) {
          throw new RegistrationError('invalid_redirect_uri', 'every redirect URI must be a string');
        }
        const problem = redirectProblem(uri, redirectHosts);
        if (problem !== null) {
          throw new RegistrationError('invalid_redirect_uri', `redirect URI ${uri} ${problem}`);
        }
      }
      // RFC 7591: without a stated method the client authenticates with a secret (HTTP Basic).
      const method = body.token_endpoint_auth_method ?? 'client_secret_basic';
      if (!(AUTH_METHODS as readonly unknown[]).includes(method)) {
        throw new RegistrationError(
          'invalid_client_metadata',
          `token_endpoint_auth_method must be one of: ${AUTH_METHODS.join(', ')}`,
        );
      }
      const grants = body.grant_types ?? ['authorization_code'];
      if (
        !Array.isArray(grants) ||
        !grants.every((grant) => grant === 'authorization_code' || grant === 'refresh_token')
      ) {
        throw new RegistrationError(
          'invalid_client_metadata',
          'only the authorization_code and refresh_token grants are supported',
        );
      }
      const responses = body.response_types ?? ['code'];
      if (!Array.isArray(responses) || !responses.every((type) => type === 'code')) {
        throw new RegistrationError('invalid_client_metadata', 'only the "code" response type is supported');
      }

      const issuedAt = Math.floor(now / 1000);
      const payload = {
        r: uris as string[],
        n: cleanName(body.client_name),
        a: method as ClientAuthMethod,
        t: issuedAt,
        // Each registration is its own client, even with identical metadata.
        j: randomBytes(9).toString('base64url'),
      };
      const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
      const clientId = `${PREFIX}${encoded}.${mac(key, `client:${encoded}`)}`;
      const client: Client = {
        clientId,
        redirectUris: payload.r,
        name: payload.n,
        authMethod: payload.a,
        issuedAt,
      };
      return { client, secret: client.authMethod === 'none' ? null : secretFor(clientId) };
    },

    find(clientId) {
      if (!clientId.startsWith(PREFIX) || clientId.length > 8000) return null;
      const [encoded, signature, ...rest] = clientId.slice(PREFIX.length).split('.');
      if (encoded === undefined || signature === undefined || rest.length > 0) return null;
      if (!safeEqual(signature, mac(key, `client:${encoded}`))) return null;
      try {
        const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
          r: string[];
          n: string;
          a: ClientAuthMethod;
          t: number;
        };
        // Redirect hosts are checked again: the allowed list may have shrunk since the registration.
        if (payload.r.some((uri) => redirectProblem(uri, redirectHosts) !== null)) return null;
        return {
          clientId,
          redirectUris: payload.r,
          name: payload.n,
          authMethod: payload.a,
          issuedAt: payload.t,
        };
      } catch {
        return null;
      }
    },

    authenticate(client, secret) {
      if (client.authMethod === 'none') return true;
      return secret !== null && safeEqual(secret, secretFor(client.clientId));
    },
  };
}
