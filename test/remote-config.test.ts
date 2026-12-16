import { describe, expect, test } from 'vitest';
import { ConfigError } from '../src/config.js';
import {
  isLoopback,
  parseRemoteConfig,
  type ExternalAuthConfig,
  type RemoteConfig,
} from '../src/remote/config.js';

const BASE = {
  BEDBOOKING_PUBLIC_URL: 'https://mcp.example.com/mcp',
  BEDBOOKING_OAUTH_ISSUER: 'https://auth.example.com/realms/x',
  BEDBOOKING_OAUTH_ALLOWED_SUBJECTS: 'owner-1',
};

const parse = (overrides: Record<string, string | undefined> = {}) =>
  parseRemoteConfig({ ...BASE, ...overrides });
const external = (config: RemoteConfig): ExternalAuthConfig => {
  if (config.auth.kind !== 'external') throw new Error('expected an external identity provider');
  return config.auth;
};
const fails = (overrides: Record<string, string | undefined>, message: RegExp) => {
  expect(() => parse(overrides)).toThrow(ConfigError);
  expect(() => parse(overrides)).toThrow(message);
};

describe('parseRemoteConfig', () => {
  test('defaults: loopback listener on 8787, audience = public URL as written, no browser origins', () => {
    const config = parse();
    expect(config.listenHost).toBe('127.0.0.1');
    expect(config.listenPort).toBe(8787);
    expect(config.resource).toBe('https://mcp.example.com/mcp');
    expect(config.audience).toBe('https://mcp.example.com/mcp');
    expect(external(config).jwksUrl).toBeNull();
    expect([...external(config).allowedSubjects]).toEqual(['owner-1']);
    expect(config.allowedOrigins.size).toBe(0);
  });

  test('keeps the public URL verbatim as the resource, without a normalising trailing slash', () => {
    // new URL('https://mcp.example.com').href would add "/", and the token audience would no longer match.
    expect(parse({ BEDBOOKING_PUBLIC_URL: 'https://mcp.example.com' }).resource).toBe(
      'https://mcp.example.com',
    );
  });

  test('the access level is read from scopes unless the permissions claim is chosen', () => {
    expect(external(parse()).accessClaim).toBe('scope');
    expect(external(parse({ BEDBOOKING_OAUTH_ACCESS_CLAIM: ' permissions ' })).accessClaim).toBe(
      'permissions',
    );
    expect(external(parse({ BEDBOOKING_OAUTH_ACCESS_CLAIM: 'scope' })).accessClaim).toBe('scope');
    // A typo must not silently fall back to another claim.
    fails({ BEDBOOKING_OAUTH_ACCESS_CLAIM: 'permission' }, /ACCESS_CLAIM must be one of: scope, permissions/);
    fails({ BEDBOOKING_OAUTH_ACCESS_CLAIM: 'roles' }, /ACCESS_CLAIM must be one of/);
  });

  test('the three required settings are required', () => {
    fails({ BEDBOOKING_PUBLIC_URL: undefined }, /BEDBOOKING_PUBLIC_URL is required/);
    fails({ BEDBOOKING_OAUTH_ALLOWED_SUBJECTS: undefined }, /ALLOWED_SUBJECTS is required/);
    // A list of separators only would otherwise mean "anyone".
    fails({ BEDBOOKING_OAUTH_ALLOWED_SUBJECTS: ' , ,' }, /ALLOWED_SUBJECTS is required/);
  });

  test('requires https everywhere, except plain http on a loopback host for local testing', () => {
    fails({ BEDBOOKING_PUBLIC_URL: 'http://mcp.example.com/mcp' }, /BEDBOOKING_PUBLIC_URL must use https/);
    fails({ BEDBOOKING_OAUTH_ISSUER: 'http://auth.example.com' }, /BEDBOOKING_OAUTH_ISSUER must use https/);
    fails({ BEDBOOKING_OAUTH_JWKS_URL: 'http://auth.example.com/certs' }, /JWKS_URL must use https/);
    fails({ BEDBOOKING_PUBLIC_URL: 'ftp://mcp.example.com/mcp' }, /must use https/);
    expect(parse({ BEDBOOKING_PUBLIC_URL: 'http://127.0.0.1:9000/mcp' }).publicUrl.port).toBe('9000');
    expect(parse({ BEDBOOKING_OAUTH_ISSUER: 'http://localhost:8080' }).issuer).toBe('http://localhost:8080');
  });

  test('rejects URLs with credentials, a query or a fragment', () => {
    fails({ BEDBOOKING_PUBLIC_URL: 'https://user:pw@mcp.example.com/mcp' }, /user name or password/);
    fails({ BEDBOOKING_PUBLIC_URL: 'https://mcp.example.com/mcp?x=1' }, /query string or fragment/);
    fails({ BEDBOOKING_OAUTH_ISSUER: 'https://auth.example.com/#x' }, /query string or fragment/);
    fails({ BEDBOOKING_PUBLIC_URL: 'not a url' }, /not a valid URL/);
  });

  test('takes an explicit audience and JWKS address', () => {
    const config = parse({
      BEDBOOKING_OAUTH_AUDIENCE: 'bedbooking-api',
      BEDBOOKING_OAUTH_JWKS_URL: 'https://auth.example.com/certs',
    });
    expect(config.audience).toBe('bedbooking-api');
    expect(external(config).jwksUrl?.href).toBe('https://auth.example.com/certs');
  });

  test('parses lists of subjects and origins', () => {
    const config = parse({
      BEDBOOKING_OAUTH_ALLOWED_SUBJECTS: ' a , b,,a ',
      BEDBOOKING_HTTP_ALLOWED_ORIGINS: 'https://inspector.example.com, http://localhost:6274/',
    });
    expect([...external(config).allowedSubjects]).toEqual(['a', 'b']);
    expect([...config.allowedOrigins]).toEqual(['https://inspector.example.com', 'http://localhost:6274']);
  });

  test('an origin with a path is a misunderstanding, not an origin', () => {
    fails({ BEDBOOKING_HTTP_ALLOWED_ORIGINS: 'https://example.com/app' }, /bare origins/);
    fails({ BEDBOOKING_HTTP_ALLOWED_ORIGINS: 'example.com' }, /invalid origin/);
  });

  test('validates the port', () => {
    expect(parse({ BEDBOOKING_HTTP_PORT: '0' }).listenPort).toBe(0);
    expect(parse({ BEDBOOKING_HTTP_PORT: '65535' }).listenPort).toBe(65535);
    fails({ BEDBOOKING_HTTP_PORT: '65536' }, /BEDBOOKING_HTTP_PORT/);
    fails({ BEDBOOKING_HTTP_PORT: '80a' }, /BEDBOOKING_HTTP_PORT/);
    fails({ BEDBOOKING_HTTP_PORT: '-1' }, /BEDBOOKING_HTTP_PORT/);
  });

  test('takes the listen host', () => {
    expect(parse({ BEDBOOKING_HTTP_HOST: '0.0.0.0' }).listenHost).toBe('0.0.0.0');
  });
});

describe('isLoopback', () => {
  test('recognises loopback names, and nothing else', () => {
    for (const host of ['127.0.0.1', 'localhost', 'LOCALHOST', '::1', '[::1]'])
      expect(isLoopback(host)).toBe(true);
    for (const host of ['0.0.0.0', '192.168.1.10', 'localhost.example.com', '::'])
      expect(isLoopback(host)).toBe(false);
  });
});

describe('parseRemoteConfig: built-in BedBooking sign-in', () => {
  const SECRET = Buffer.alloc(32, 5).toString('base64');
  const BUILTIN = {
    BEDBOOKING_PUBLIC_URL: 'https://mcp.example.com/mcp',
    BEDBOOKING_SERVER_SECRET: SECRET,
    BEDBOOKING_ALLOWED_USERS: ' Owner@Example.com , staff@example.com,',
  };
  const builtin = (overrides: Record<string, string | undefined> = {}) => {
    const config = parseRemoteConfig({ ...BUILTIN, ...overrides });
    if (config.auth.kind !== 'builtin') throw new Error('expected the built-in sign-in');
    return { config, auth: config.auth };
  };
  const refuses = (overrides: Record<string, string | undefined>, message: RegExp) =>
    expect(() => parseRemoteConfig({ ...BUILTIN, ...overrides })).toThrow(message);

  test('is chosen without an issuer; the server is its own authorization server', () => {
    const { config, auth } = builtin();
    expect(config.issuer).toBe('https://mcp.example.com');
    expect(config.audience).toBe('https://mcp.example.com/mcp');
    expect([...auth.allowedUsers]).toEqual(['owner@example.com', 'staff@example.com']);
    expect(auth.secret).toEqual(Buffer.alloc(32, 5));
    expect(auth.totpRequired).toBe(false);
    expect([...auth.redirectHosts]).toEqual(['claude.ai', 'claude.com']);
  });

  test('accepts base64url secrets, and refuses short or malformed ones', () => {
    expect(
      builtin({ BEDBOOKING_SERVER_SECRET: Buffer.alloc(48, 250).toString('base64url') }).auth.secret,
    ).toHaveLength(48);
    refuses({ BEDBOOKING_SERVER_SECRET: Buffer.alloc(31, 1).toString('base64') }, /at least 32 random bytes/);
    refuses({ BEDBOOKING_SERVER_SECRET: 'not base64 at all!' }, /at least 32 random bytes/);
    refuses({ BEDBOOKING_SERVER_SECRET: undefined }, /BEDBOOKING_SERVER_SECRET is required/);
  });

  test('requires the allowed logins: otherwise any BedBooking customer could sign in', () => {
    refuses({ BEDBOOKING_ALLOWED_USERS: undefined }, /BEDBOOKING_ALLOWED_USERS .* is required/);
    refuses({ BEDBOOKING_ALLOWED_USERS: ' , ' }, /BEDBOOKING_ALLOWED_USERS .* is required/);
  });

  test('TOTP is true or false, nothing else', () => {
    expect(builtin({ BEDBOOKING_TOTP_REQUIRED: 'TRUE' }).auth.totpRequired).toBe(true);
    expect(builtin({ BEDBOOKING_TOTP_REQUIRED: 'false' }).auth.totpRequired).toBe(false);
    refuses({ BEDBOOKING_TOTP_REQUIRED: 'yes' }, /BEDBOOKING_TOTP_REQUIRED must be "true" or "false"/);
  });

  test('redirect hosts are bare host names', () => {
    expect([...builtin({ BEDBOOKING_OAUTH_REDIRECT_HOSTS: 'Chat.Example.com' }).auth.redirectHosts]).toEqual([
      'chat.example.com',
    ]);
    refuses({ BEDBOOKING_OAUTH_REDIRECT_HOSTS: 'https://claude.ai' }, /must be host names/);
    refuses({ BEDBOOKING_OAUTH_REDIRECT_HOSTS: 'localhost' }, /must be host names/);
  });

  test('settings of the other mode are refused instead of silently ignored', () => {
    refuses(
      { BEDBOOKING_OAUTH_ALLOWED_SUBJECTS: 'user_1' },
      /BEDBOOKING_OAUTH_ALLOWED_SUBJECTS only apply with an external/,
    );
    refuses(
      { BEDBOOKING_OAUTH_ISSUER: 'https://auth.example.com', BEDBOOKING_OAUTH_ALLOWED_SUBJECTS: 'u' },
      /BEDBOOKING_SERVER_SECRET, BEDBOOKING_ALLOWED_USERS only apply to the built-in/,
    );
  });
});
