import { createRemoteJWKSet, customFetch, errors, jwtVerify, type JWTPayload } from 'jose';
import { ConfigError } from '../config.js';
import type { Credentials } from '../auth/credentials.js';
import { ACCESS_LEVELS, type AccessLevel } from '../operation-policy.js';
import type { AccessClaim } from './config.js';

/** OAuth scope for each access level; a higher one includes the lower ones (docs/REMOTE.md). */
export const SCOPES: Readonly<Record<AccessLevel, string>> = {
  read: 'bedbooking:read',
  write: 'bedbooking:write',
  destructive: 'bedbooking:destructive',
};

/** Scopes a client should ask for when the server allows at most `ceiling`. */
export function scopesUpTo(ceiling: AccessLevel): string[] {
  return ACCESS_LEVELS.slice(0, ACCESS_LEVELS.indexOf(ceiling) + 1).map((level) => SCOPES[level]);
}

/** Highest access level granted by a list of scopes, or null when none of ours is present. */
export function ceilingFromScopes(scopes: readonly string[]): AccessLevel | null {
  for (const level of [...ACCESS_LEVELS].reverse()) {
    if (scopes.includes(SCOPES[level])) return level;
  }
  return null;
}

/** Only asymmetric algorithms: a shared-secret (HS*) or unsigned token must never be accepted. */
export const ALLOWED_ALGORITHMS = [
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
  'Ed25519',
];

const CLOCK_TOLERANCE_S = 30;
const FETCH_TIMEOUT_MS = 5_000;

export interface Principal {
  subject: string;
  /** The OAuth client the token was issued to (`client_id`, else `azp`), for the audit log. */
  clientId: string | null;
  /** The token's scopes, or its permissions when the access level is read from `permissions`. */
  scopes: string[];
  ceiling: AccessLevel;
  /**
   * BedBooking credentials of the user who signed in (built-in sign-in). Absent with an
   * external identity provider, where the server uses its own configured credentials.
   */
  credentials?: Credentials;
}

export type TokenFailure = 'invalid_token' | 'forbidden' | 'insufficient_scope';

/** The token was rejected. `message` is safe to show the client: it never contains the token. */
export class TokenError extends Error {
  override name = 'TokenError';
  constructor(
    readonly kind: TokenFailure,
    message: string,
    /** The underlying failure, for the server log only. */
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

export interface TokenVerifier {
  verify(token: string): Promise<Principal>;
}

export interface VerifierOptions {
  issuer: string;
  audience: string;
  jwksUrl: URL;
  allowedSubjects: ReadonlySet<string>;
  /** Defaults to `scope`. */
  accessClaim?: AccessClaim;
  fetch: typeof fetch;
}

function readScopes(payload: JWTPayload): string[] {
  const scopes: string[] = [];
  if (typeof payload.scope === 'string') scopes.push(...payload.scope.split(' '));
  // Some providers (Okta, Entra ID) put scopes in "scp", as an array or a string.
  if (Array.isArray(payload.scp)) {
    scopes.push(...payload.scp.filter((item): item is string => typeof item === 'string'));
  } else if (typeof payload.scp === 'string') {
    scopes.push(...payload.scp.split(' '));
  }
  return [...new Set(scopes.filter((scope) => scope !== ''))];
}

/** RBAC permissions (WorkOS AuthKit and others): an array of strings, ours named like the scopes. */
function readPermissions(payload: JWTPayload): string[] {
  if (!Array.isArray(payload.permissions)) return [];
  return [...new Set(payload.permissions.filter((item): item is string => typeof item === 'string'))];
}

function describeJoseError(error: unknown): string {
  if (error instanceof errors.JWTExpired) return 'the access token has expired';
  if (error instanceof errors.JWTClaimValidationFailed)
    return `the access token's "${error.claim}" claim is invalid`;
  if (error instanceof errors.JOSEAlgNotAllowed)
    return 'the access token is signed with an algorithm that is not allowed';
  if (error instanceof errors.JWKSNoMatchingKey) return 'the access token is signed with an unknown key';
  if (error instanceof errors.JWSSignatureVerificationFailed) return 'the access token signature is invalid';
  return 'the access token is invalid';
}

export function createTokenVerifier(options: VerifierOptions): TokenVerifier {
  const keys = createRemoteJWKSet(options.jwksUrl, {
    timeoutDuration: FETCH_TIMEOUT_MS,
    // A redirect could send the key request to a host we did not choose.
    [customFetch]: (url, init) => options.fetch(url, { ...init, redirect: 'error' }),
  });

  return {
    async verify(token) {
      let payload: JWTPayload;
      try {
        ({ payload } = await jwtVerify(token, keys, {
          issuer: options.issuer,
          audience: options.audience,
          algorithms: ALLOWED_ALGORITHMS,
          requiredClaims: ['exp', 'sub'],
          clockTolerance: CLOCK_TOLERANCE_S,
        }));
      } catch (error) {
        // Failing to reach the key set is our problem, not a bad token, but the
        // client can only retry either way; the reason is logged by the caller.
        if (
          error instanceof errors.JWKSTimeout ||
          (error instanceof Error && !(error instanceof errors.JOSEError))
        ) {
          throw new TokenError('invalid_token', 'the access token could not be verified right now', {
            cause: error,
          });
        }
        throw new TokenError('invalid_token', describeJoseError(error), { cause: error });
      }

      const subject = payload.sub as string;
      if (!options.allowedSubjects.has(subject)) {
        throw new TokenError('forbidden', 'this account is not allowed to use the server');
      }
      const fromPermissions = options.accessClaim === 'permissions';
      const scopes = fromPermissions ? readPermissions(payload) : readScopes(payload);
      const ceiling = ceilingFromScopes(scopes);
      if (ceiling === null) {
        // Permissions come from the account's role, so signing in again with other scopes cannot help:
        // a plain refusal, not a step-up challenge the client might loop on.
        if (fromPermissions) {
          throw new TokenError('forbidden', 'the access token carries no bedbooking permission');
        }
        throw new TokenError('insufficient_scope', 'the access token carries no bedbooking scope');
      }
      const clientId =
        typeof payload.client_id === 'string'
          ? payload.client_id
          : typeof payload.azp === 'string'
            ? payload.azp
            : null;
      return { subject, clientId, scopes, ceiling };
    },
  };
}

/**
 * Metadata locations to try for an issuer, in the order the MCP authorization
 * specification gives: RFC 8414 (path inserted after the well-known prefix),
 * then OpenID Connect Discovery in both forms.
 */
export function metadataUrls(issuer: string): URL[] {
  const url = new URL(issuer);
  const path = url.pathname.replace(/\/+$/, '');
  const at = (wellKnown: string) => new URL(`${url.origin}${wellKnown}`);
  const urls =
    path === ''
      ? [at('/.well-known/oauth-authorization-server'), at('/.well-known/openid-configuration')]
      : [
          at(`/.well-known/oauth-authorization-server${path}`),
          at(`/.well-known/openid-configuration${path}`),
          at(`${path}/.well-known/openid-configuration`),
        ];
  return urls;
}

/**
 * Finds the issuer's JWKS address from its published metadata. The metadata
 * must name the configured issuer exactly (RFC 8414, section 3.3); otherwise
 * it could point the server at someone else's keys.
 */
export async function discoverJwksUrl(issuer: string, fetchImpl: typeof fetch): Promise<URL> {
  const problems: string[] = [];
  for (const url of metadataUrls(issuer)) {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        redirect: 'error',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      problems.push(`${url.href}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (!response.ok) {
      problems.push(`${url.href}: HTTP ${response.status}`);
      continue;
    }
    let metadata: { issuer?: unknown; jwks_uri?: unknown };
    try {
      metadata = (await response.json()) as typeof metadata;
    } catch {
      problems.push(`${url.href}: not JSON`);
      continue;
    }
    if (metadata.issuer !== issuer) {
      throw new ConfigError(
        `the authorization server metadata at ${url.href} names issuer "${String(metadata.issuer)}", not "${issuer}"`,
      );
    }
    if (typeof metadata.jwks_uri !== 'string') {
      throw new ConfigError(`the authorization server metadata at ${url.href} has no jwks_uri`);
    }
    let jwks: URL;
    try {
      jwks = new URL(metadata.jwks_uri);
    } catch {
      throw new ConfigError(`the jwks_uri in ${url.href} is not a valid URL`);
    }
    if (jwks.protocol !== 'https:' && !(jwks.protocol === 'http:' && new URL(issuer).protocol === 'http:')) {
      throw new ConfigError(`the jwks_uri in ${url.href} must use https`);
    }
    return jwks;
  }
  throw new ConfigError(
    `could not read the authorization server metadata of ${issuer} (${problems.join('; ')}); ` +
      'set BEDBOOKING_OAUTH_JWKS_URL or check BEDBOOKING_OAUTH_ISSUER',
  );
}
