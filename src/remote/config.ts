import { ConfigError } from '../config.js';

/** Settings of `bedbooking-mcp serve` (docs/REMOTE.md, "Konfiguracja"). */
export interface RemoteConfig {
  /** The MCP endpoint as clients see it; its host and path are enforced. */
  publicUrl: URL;
  /**
   * The resource identifier (RFC 8707/9728): BEDBOOKING_PUBLIC_URL exactly as
   * configured, because clients send the URL they were given, not a normalised one.
   */
  resource: string;
  /** The authorization server named in the resource metadata; the token's expected "iss". */
  issuer: string;
  /** Expected `aud` of access tokens. */
  audience: string;
  allowedOrigins: ReadonlySet<string>;
  listenHost: string;
  listenPort: number;
  auth: ExternalAuthConfig | BuiltinAuthConfig;
}

/** Tokens from an external identity provider (BEDBOOKING_OAUTH_ISSUER set). */
export interface ExternalAuthConfig {
  kind: 'external';
  /** Explicit JWKS location; discovered from the issuer's metadata when absent. */
  jwksUrl: URL | null;
  allowedSubjects: ReadonlySet<string>;
  /**
   * Where the token carries the access level: OAuth scopes (`scope` / `scp`) or
   * the RBAC `permissions` claim, for providers without custom scopes (WorkOS AuthKit).
   */
  accessClaim: AccessClaim;
}

/**
 * The server is its own authorization server and users sign in with their
 * BedBooking login and password (docs/REMOTE.md, "Logowanie przez BedBooking").
 */
export interface BuiltinAuthConfig {
  kind: 'builtin';
  /** Key material for tokens, client registrations and TOTP secrets; at least 32 bytes. */
  secret: Buffer;
  /** BedBooking logins allowed to sign in, normalised with `normalizeLogin`. */
  allowedUsers: ReadonlySet<string>;
  /** Whether a code from an authenticator app is required after the password. */
  totpRequired: boolean;
  /** Hosts an https redirect URI may point at; loopback redirects (native clients) are always allowed. */
  redirectHosts: ReadonlySet<string>;
}

/** BedBooking logins are compared without regard to case or surrounding spaces. */
export const normalizeLogin = (login: string): string => login.trim().toLowerCase();

export const DEFAULT_REDIRECT_HOSTS = ['claude.ai', 'claude.com'];
const MIN_SECRET_BYTES = 32;

export type AccessClaim = 'scope' | 'permissions';
const ACCESS_CLAIMS: readonly AccessClaim[] = ['scope', 'permissions'];

export const REMOTE_ENV_KEYS = [
  'BEDBOOKING_PUBLIC_URL',
  'BEDBOOKING_OAUTH_ISSUER',
  'BEDBOOKING_OAUTH_AUDIENCE',
  'BEDBOOKING_OAUTH_JWKS_URL',
  'BEDBOOKING_OAUTH_ALLOWED_SUBJECTS',
  'BEDBOOKING_OAUTH_ACCESS_CLAIM',
  'BEDBOOKING_SERVER_SECRET',
  'BEDBOOKING_ALLOWED_USERS',
  'BEDBOOKING_TOTP_REQUIRED',
  'BEDBOOKING_OAUTH_REDIRECT_HOSTS',
  'BEDBOOKING_HTTP_HOST',
  'BEDBOOKING_HTTP_PORT',
  'BEDBOOKING_HTTP_ALLOWED_ORIGINS',
] as const;

const DEFAULT_PORT = 8787;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export const isLoopback = (host: string): boolean => LOOPBACK_HOSTS.has(host.toLowerCase());

const list = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');

/**
 * Parses an absolute URL that must use HTTPS. Plain HTTP is accepted only for
 * a loopback host, so a local test setup works but nothing on a network does.
 */
function secureUrl(name: string, value: string | undefined): URL {
  const raw = (value ?? '').trim();
  if (raw === '') throw new ConfigError(`${name} is required by "serve"`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError(`${name} is not a valid URL: "${raw}"`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) {
    throw new ConfigError(`${name} must use https (plain http is allowed only for localhost)`);
  }
  if (url.username !== '' || url.password !== '') {
    throw new ConfigError(`${name} must not contain a user name or password`);
  }
  if (url.search !== '' || url.hash !== '') {
    throw new ConfigError(`${name} must not contain a query string or fragment`);
  }
  return url;
}

function parsePort(value: string | undefined): number {
  const raw = (value ?? '').trim();
  if (raw === '') return DEFAULT_PORT;
  // Port 0 asks the system for a free port; useful in tests, harmless otherwise.
  if (!/^\d+$/.test(raw) || Number(raw) > 65535) {
    throw new ConfigError(`BEDBOOKING_HTTP_PORT must be a number from 0 to 65535, got "${raw}"`);
  }
  return Number(raw);
}

function parseOrigins(value: string | undefined): Set<string> {
  const origins = new Set<string>();
  for (const item of list(value)) {
    let origin: string;
    try {
      origin = new URL(item).origin;
    } catch {
      throw new ConfigError(`BEDBOOKING_HTTP_ALLOWED_ORIGINS contains an invalid origin: "${item}"`);
    }
    // An origin is scheme://host[:port] and nothing else; anything more is a misunderstanding.
    if (origin === 'null' || origin !== item.replace(/\/$/, '')) {
      throw new ConfigError(
        `BEDBOOKING_HTTP_ALLOWED_ORIGINS entries must be bare origins such as https://example.com, got "${item}"`,
      );
    }
    origins.add(origin);
  }
  return origins;
}

function parseAccessClaim(value: string | undefined): AccessClaim {
  const raw = (value ?? '').trim();
  if (raw === '') return 'scope';
  if (!(ACCESS_CLAIMS as readonly string[]).includes(raw)) {
    throw new ConfigError(
      `BEDBOOKING_OAUTH_ACCESS_CLAIM must be one of: ${ACCESS_CLAIMS.join(', ')}; got "${raw}"`,
    );
  }
  return raw as AccessClaim;
}

function parseSecret(value: string | undefined): Buffer {
  const raw = (value ?? '').trim();
  if (raw === '') {
    throw new ConfigError(
      'BEDBOOKING_SERVER_SECRET is required by "serve" without BEDBOOKING_OAUTH_ISSUER; ' +
        'generate one with: openssl rand -base64 32',
    );
  }
  const decoded = /^[A-Za-z0-9+/_-]+={0,2}$/.test(raw) ? Buffer.from(raw, 'base64') : Buffer.alloc(0);
  if (decoded.length < MIN_SECRET_BYTES) {
    throw new ConfigError(
      `BEDBOOKING_SERVER_SECRET must be base64 of at least ${MIN_SECRET_BYTES} random bytes; ` +
        'generate one with: openssl rand -base64 32',
    );
  }
  return decoded;
}

function parseBoolean(name: string, value: string | undefined): boolean {
  const raw = (value ?? '').trim().toLowerCase();
  if (raw === '' || raw === 'false') return false;
  if (raw === 'true') return true;
  throw new ConfigError(`${name} must be "true" or "false", got "${raw}"`);
}

function parseRedirectHosts(value: string | undefined): Set<string> {
  const items = value === undefined || value.trim() === '' ? DEFAULT_REDIRECT_HOSTS : list(value);
  const hosts = new Set<string>();
  for (const item of items) {
    const host = item.toLowerCase();
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) {
      throw new ConfigError(
        `BEDBOOKING_OAUTH_REDIRECT_HOSTS entries must be host names such as claude.ai, got "${item}"`,
      );
    }
    hosts.add(host);
  }
  return hosts;
}

const EXTERNAL_ONLY = [
  'BEDBOOKING_OAUTH_AUDIENCE',
  'BEDBOOKING_OAUTH_JWKS_URL',
  'BEDBOOKING_OAUTH_ALLOWED_SUBJECTS',
  'BEDBOOKING_OAUTH_ACCESS_CLAIM',
] as const;
const BUILTIN_ONLY = [
  'BEDBOOKING_SERVER_SECRET',
  'BEDBOOKING_ALLOWED_USERS',
  'BEDBOOKING_TOTP_REQUIRED',
  'BEDBOOKING_OAUTH_REDIRECT_HOSTS',
] as const;

const isSet = (env: Readonly<Record<string, string | undefined>>, key: string) =>
  (env[key] ?? '').trim() !== '';

export function parseRemoteConfig(env: Readonly<Record<string, string | undefined>>): RemoteConfig {
  const publicUrl = secureUrl('BEDBOOKING_PUBLIC_URL', env.BEDBOOKING_PUBLIC_URL);
  const resource = (env.BEDBOOKING_PUBLIC_URL ?? '').trim();
  const common = {
    publicUrl,
    resource,
    allowedOrigins: parseOrigins(env.BEDBOOKING_HTTP_ALLOWED_ORIGINS),
    listenHost: env.BEDBOOKING_HTTP_HOST?.trim() || '127.0.0.1',
    listenPort: parsePort(env.BEDBOOKING_HTTP_PORT),
  };

  // Settings of the other mode would be silently ignored, which hides a misunderstanding.
  const external = isSet(env, 'BEDBOOKING_OAUTH_ISSUER');
  const stray = (external ? BUILTIN_ONLY : EXTERNAL_ONLY).filter((key) => isSet(env, key));
  if (stray.length > 0) {
    throw new ConfigError(
      external
        ? `${stray.join(', ')} only apply to the built-in BedBooking sign-in, not with BEDBOOKING_OAUTH_ISSUER`
        : `${stray.join(', ')} only apply with an external identity provider (BEDBOOKING_OAUTH_ISSUER)`,
    );
  }

  if (!external) {
    const allowedUsers = new Set(list(env.BEDBOOKING_ALLOWED_USERS).map(normalizeLogin));
    // Any BedBooking customer could otherwise use this server as a gateway to their own account.
    if (allowedUsers.size === 0) {
      throw new ConfigError(
        'BEDBOOKING_ALLOWED_USERS (the BedBooking logins allowed to sign in) is required by "serve" ' +
          'and must not be empty',
      );
    }
    return {
      ...common,
      // The server is its own authorization server, at the root of its origin.
      issuer: publicUrl.origin,
      audience: resource,
      auth: {
        kind: 'builtin',
        secret: parseSecret(env.BEDBOOKING_SERVER_SECRET),
        allowedUsers,
        totpRequired: parseBoolean('BEDBOOKING_TOTP_REQUIRED', env.BEDBOOKING_TOTP_REQUIRED),
        redirectHosts: parseRedirectHosts(env.BEDBOOKING_OAUTH_REDIRECT_HOSTS),
      },
    };
  }

  // Validated as a URL, but kept as configured: it is compared verbatim with the token's "iss".
  secureUrl('BEDBOOKING_OAUTH_ISSUER', env.BEDBOOKING_OAUTH_ISSUER);
  const issuer = (env.BEDBOOKING_OAUTH_ISSUER ?? '').trim();
  const jwks = env.BEDBOOKING_OAUTH_JWKS_URL?.trim();
  const jwksUrl = jwks ? secureUrl('BEDBOOKING_OAUTH_JWKS_URL', jwks) : null;

  const allowedSubjects = new Set(list(env.BEDBOOKING_OAUTH_ALLOWED_SUBJECTS));
  // Without this list any account of the identity provider could use the server.
  if (allowedSubjects.size === 0) {
    throw new ConfigError('BEDBOOKING_OAUTH_ALLOWED_SUBJECTS is required by "serve" and must not be empty');
  }

  return {
    ...common,
    issuer,
    audience: env.BEDBOOKING_OAUTH_AUDIENCE?.trim() || resource,
    auth: {
      kind: 'external',
      jwksUrl,
      allowedSubjects,
      accessClaim: parseAccessClaim(env.BEDBOOKING_OAUTH_ACCESS_CLAIM),
    },
  };
}
