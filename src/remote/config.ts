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
  issuer: string;
  /** Expected `aud` of access tokens. */
  audience: string;
  /** Explicit JWKS location; discovered from the issuer's metadata when absent. */
  jwksUrl: URL | null;
  allowedSubjects: ReadonlySet<string>;
  allowedOrigins: ReadonlySet<string>;
  listenHost: string;
  listenPort: number;
}

export const REMOTE_ENV_KEYS = [
  'BEDBOOKING_PUBLIC_URL',
  'BEDBOOKING_OAUTH_ISSUER',
  'BEDBOOKING_OAUTH_AUDIENCE',
  'BEDBOOKING_OAUTH_JWKS_URL',
  'BEDBOOKING_OAUTH_ALLOWED_SUBJECTS',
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

export function parseRemoteConfig(env: Readonly<Record<string, string | undefined>>): RemoteConfig {
  const publicUrl = secureUrl('BEDBOOKING_PUBLIC_URL', env.BEDBOOKING_PUBLIC_URL);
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

  const resource = (env.BEDBOOKING_PUBLIC_URL ?? '').trim();
  const audience = env.BEDBOOKING_OAUTH_AUDIENCE?.trim() || resource;

  return {
    publicUrl,
    resource,
    issuer,
    audience,
    jwksUrl,
    allowedSubjects,
    allowedOrigins: parseOrigins(env.BEDBOOKING_HTTP_ALLOWED_ORIGINS),
    listenHost: env.BEDBOOKING_HTTP_HOST?.trim() || '127.0.0.1',
    listenPort: parsePort(env.BEDBOOKING_HTTP_PORT),
  };
}
