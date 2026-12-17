import { describe, expect, test } from 'vitest';
import { createClientRegistry, redirectMatches, redirectProblem } from '../src/remote/login/clients.js';
import { deriveKeys } from '../src/remote/login/keys.js';
import { createLoginLimiter, TOTAL_FAILURES, USER_FAILURES, WINDOW_MS } from '../src/remote/login/limiter.js';
import {
  ACCESS_LIFETIME_S,
  createTokenCodec,
  InvalidTokenError,
  SIGN_IN_LIFETIME_S,
  type CodeGrant,
} from '../src/remote/login/tokens.js';
import { base32, hotp, otpauthUri, totpCounter, verifyTotp } from '../src/remote/login/totp.js';

const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');

describe('TOTP (RFC 4226 / RFC 6238)', () => {
  test('HOTP matches the RFC 4226 test values', () => {
    expect([0, 1, 2, 9].map((counter) => hotp(RFC_SECRET, counter))).toEqual([
      '755224',
      '287082',
      '359152',
      '520489',
    ]);
  });

  test('TOTP matches the RFC 6238 SHA-1 test values', () => {
    const at = (seconds: number) => hotp(RFC_SECRET, totpCounter(seconds * 1000), 8);
    expect(at(59)).toBe('94287082');
    expect(at(1111111109)).toBe('07081804');
    expect(at(1234567890)).toBe('89005924');
    expect(at(2000000000)).toBe('69279037');
  });

  test('accepts the current code and its neighbours, returning the matched step', () => {
    const now = 1_700_000_000_000;
    const step = totpCounter(now);
    expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step), now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step + 1), now)).toBe(step + 1);
    // Spaces as the apps show them ("123 456") are fine.
    const code = hotp(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, `${code.slice(0, 3)} ${code.slice(3)}`, now)).toBe(step);
  });

  test('rejects old codes, codes of another secret and anything that is not six digits', () => {
    const now = 1_700_000_000_000;
    const step = totpCounter(now);
    expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step - 2), now)).toBeNull();
    expect(verifyTotp(Buffer.from('another secret 12345'), hotp(RFC_SECRET, step), now)).toBeNull();
    for (const code of ['', '12345', '1234567', 'abcdef', '12345a']) {
      expect(verifyTotp(RFC_SECRET, code, now)).toBeNull();
    }
  });

  test('base32 follows RFC 4648 without padding', () => {
    expect(base32(Buffer.from('f'))).toBe('MY');
    expect(base32(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
  });

  test('the otpauth URI carries the key, the account and the issuer', () => {
    const uri = new URL(
      otpauthUri(Buffer.from('foobar'), 'owner@example.com', 'BedBooking MCP (mcp.example.com)'),
    );
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.hostname).toBe('totp');
    expect(decodeURIComponent(uri.pathname)).toBe('/BedBooking MCP (mcp.example.com):owner@example.com');
    expect(uri.searchParams.get('secret')).toBe('MZXW6YTBOI');
    expect(uri.searchParams.get('issuer')).toBe('BedBooking MCP (mcp.example.com)');
    expect(uri.searchParams.get('digits')).toBe('6');
    expect(uri.searchParams.get('period')).toBe('30');
  });
});

describe('deriveKeys', () => {
  const secret = Buffer.alloc(32, 7);

  test('is deterministic, separates purposes, and gives each login its own TOTP key', () => {
    const a = deriveKeys(secret);
    const b = deriveKeys(Buffer.from(secret));
    expect(Buffer.from(a.tokens)).toEqual(Buffer.from(b.tokens));
    expect(Buffer.from(a.tokens).equals(a.clients)).toBe(false);
    expect(a.totpSecret('owner@example.com')).toEqual(b.totpSecret('owner@example.com'));
    // Same login however it is typed, different for another login.
    expect(a.totpSecret(' Owner@Example.com ')).toEqual(a.totpSecret('owner@example.com'));
    expect(a.totpSecret('staff@example.com').equals(a.totpSecret('owner@example.com'))).toBe(false);
    expect(a.totpSecret('owner@example.com')).toHaveLength(20);
  });

  test('another server secret gives entirely different keys', () => {
    const a = deriveKeys(secret);
    const c = deriveKeys(Buffer.alloc(32, 8));
    expect(Buffer.from(a.tokens).equals(Buffer.from(c.tokens))).toBe(false);
    expect(a.totpSecret('owner@example.com').equals(c.totpSecret('owner@example.com'))).toBe(false);
  });
});

describe('client registration', () => {
  const hosts = new Set(['claude.ai', 'claude.com']);
  const registry = createClientRegistry(Buffer.alloc(32, 1), hosts);
  const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';

  test('redirects go to an allowed https host or to this computer, nowhere else', () => {
    expect(redirectProblem(CLAUDE, hosts)).toBeNull();
    expect(redirectProblem('http://localhost:33418/callback', hosts)).toBeNull();
    expect(redirectProblem('http://127.0.0.1:5000/cb', hosts)).toBeNull();
    expect(redirectProblem('https://evil.example.com/cb', hosts)).toMatch(
      /not in BEDBOOKING_OAUTH_REDIRECT_HOSTS/,
    );
    // A look-alike host is not the allowed one.
    expect(redirectProblem('https://claude.ai.evil.com/cb', hosts)).toMatch(/not in/);
    expect(redirectProblem('http://claude.ai/cb', hosts)).toMatch(/must use https/);
    expect(redirectProblem('myapp://callback', hosts)).toMatch(/must use https/);
    expect(redirectProblem('https://claude.ai/cb#x', hosts)).toMatch(/fragment/);
    expect(redirectProblem('https://u:p@claude.ai/cb', hosts)).toMatch(/user name/);
    expect(redirectProblem('/relative', hosts)).toMatch(/absolute/);
  });

  test('loopback redirects match on any port (RFC 8252), others only exactly', () => {
    expect(redirectMatches('http://localhost:1/cb', 'http://localhost:4567/cb')).toBe(true);
    expect(redirectMatches('http://localhost:1/cb', 'http://localhost:4567/other')).toBe(false);
    expect(redirectMatches('http://localhost:1/cb', 'http://127.0.0.1:1/cb')).toBe(false);
    expect(redirectMatches(CLAUDE, CLAUDE)).toBe(true);
    expect(redirectMatches(CLAUDE, `${CLAUDE}/x`)).toBe(false);
    expect(redirectMatches('https://claude.ai:443/cb', 'https://claude.ai:8443/cb')).toBe(false);
  });

  test('a registration is carried by its client_id; secrets only for confidential clients', () => {
    const { client, secret } = registry.register(
      { redirect_uris: [CLAUDE], client_name: 'Claude', token_endpoint_auth_method: 'none' },
      1_700_000_000_000,
    );
    expect(secret).toBeNull();
    expect(registry.find(client.clientId)).toEqual(client);
    expect(client).toMatchObject({ name: 'Claude', authMethod: 'none', redirectUris: [CLAUDE] });

    // RFC 7591 default: client_secret_basic.
    const confidential = registry.register({ redirect_uris: [CLAUDE] }, 0);
    expect(confidential.client.authMethod).toBe('client_secret_basic');
    expect(registry.authenticate(confidential.client, confidential.secret)).toBe(true);
    expect(registry.authenticate(confidential.client, 'wrong')).toBe(false);
    expect(registry.authenticate(confidential.client, null)).toBe(false);
  });

  test('an altered or foreign client_id is unknown', () => {
    const { client } = registry.register({ redirect_uris: [CLAUDE], token_endpoint_auth_method: 'none' }, 0);
    const [body, signature] = client.clientId.slice(4).split('.') as [string, string];
    const evil = Buffer.from(
      JSON.stringify({ r: ['https://evil.example.com/cb'], n: '', a: 'none', t: 0 }),
    ).toString('base64url');
    expect(registry.find(`bbm_${evil}.${signature}`)).toBeNull();
    expect(registry.find(`bbm_${body}.${signature.slice(0, -2)}xx`)).toBeNull();
    expect(registry.find('someone-else')).toBeNull();
    // Registered by a server with another secret.
    const other = createClientRegistry(Buffer.alloc(32, 2), hosts);
    expect(other.find(client.clientId)).toBeNull();
  });

  test('a registration whose redirect host is no longer allowed stops working', () => {
    const { client } = registry.register(
      { redirect_uris: ['https://claude.com/cb'], token_endpoint_auth_method: 'none' },
      0,
    );
    const narrower = createClientRegistry(Buffer.alloc(32, 1), new Set(['claude.ai']));
    expect(narrower.find(client.clientId)).toBeNull();
  });

  test('rejects registrations it cannot honour', () => {
    const bad = (metadata: unknown, message: RegExp) =>
      expect(() => registry.register(metadata, 0)).toThrow(message);
    bad([], /JSON object/);
    bad({}, /redirect_uris/);
    bad({ redirect_uris: [] }, /redirect_uris/);
    bad({ redirect_uris: ['https://evil.example.com/cb'] }, /not in BEDBOOKING_OAUTH_REDIRECT_HOSTS/);
    bad({ redirect_uris: [42] }, /string/);
    bad(
      { redirect_uris: [CLAUDE], token_endpoint_auth_method: 'private_key_jwt' },
      /token_endpoint_auth_method/,
    );
    bad({ redirect_uris: [CLAUDE], grant_types: ['implicit'] }, /grants/);
    bad({ redirect_uris: [CLAUDE], response_types: ['token'] }, /response type/);
  });

  test('control characters are removed from the displayed name', () => {
    const { client } = registry.register(
      { redirect_uris: [CLAUDE], client_name: 'Cla‮ude\u0000 ', token_endpoint_auth_method: 'none' },
      0,
    );
    expect(client.name).toBe('Claude');
  });
});

describe('token codec', () => {
  const key = deriveKeys(Buffer.alloc(32, 3)).tokens;
  let clock = 1_700_000_000_000;
  const codec = createTokenCodec({
    key,
    issuer: 'https://mcp.example.com',
    resource: 'https://mcp.example.com/mcp',
    now: () => clock,
  });
  const grant: CodeGrant = {
    credentials: { username: 'owner@example.com', passwordSha1: 'a'.repeat(40) },
    level: 'write',
    clientId: 'bbm_client',
    clientName: 'Claude',
    redirectUri: 'https://claude.ai/cb',
    codeChallenge: 'c'.repeat(43),
  };

  test('round-trips each kind, and the token does not reveal the password hash', async () => {
    const access = await codec.issue('access', grant);
    expect(access).not.toContain('aaaa');
    expect(Buffer.from(access.split('.')[0] as string, 'base64url').toString()).toContain('"enc":"A256GCM"');
    expect(await codec.open('access', access)).toMatchObject({
      credentials: grant.credentials,
      level: 'write',
      clientId: 'bbm_client',
    });
    const code = await codec.issue('code', grant);
    expect(await codec.open('code', code)).toMatchObject({
      redirectUri: grant.redirectUri,
      codeChallenge: grant.codeChallenge,
    });
  });

  test('access and refresh tokens carry their family; older tokens fall back to their own id', async () => {
    const withFamily = { ...grant, family: 'fam-1' };
    expect(await codec.open('refresh', await codec.issue('refresh', withFamily))).toMatchObject({
      family: 'fam-1',
    });
    expect(await codec.open('access', await codec.issue('access', withFamily))).toMatchObject({
      family: 'fam-1',
    });
    // A token issued without a family (before this claim existed) is its own family,
    // so revoking it still reaches the tokens later refreshed from it.
    const legacy = await codec.open('refresh', await codec.issue('refresh', { ...grant, family: undefined }));
    expect(legacy.family).toBe(legacy.id);
  });

  test('access and refresh tokens never outlive their sign-in; older tokens count from their issue time', async () => {
    const signedInAt = clock - (SIGN_IN_LIFETIME_S - 600) * 1000;
    const late = { ...grant, family: 'fam-1', signedInAt };
    const refresh = await codec.open('refresh', await codec.issue('refresh', late));
    expect(refresh.signedInAt).toBe(Math.floor(signedInAt / 1000) * 1000);
    // Ten minutes left: both end then, not after their usual lifetime.
    expect(refresh.expiresAt).toBe(refresh.signedInAt + SIGN_IN_LIFETIME_S * 1000);
    const access = await codec.open('access', await codec.issue('access', late));
    expect(access.expiresAt).toBe(refresh.expiresAt);
    // Early in a sign-in the usual lifetime applies.
    const fresh = await codec.open('access', await codec.issue('access', { ...late, signedInAt: clock }));
    expect(fresh.expiresAt).toBe(Math.floor(clock / 1000) * 1000 + ACCESS_LIFETIME_S * 1000);
    // A token issued before the claim existed counts its sign-in from its own issue time.
    const legacy = await codec.open('refresh', await codec.issue('refresh', grant));
    expect(legacy.signedInAt).toBe(Math.floor(clock / 1000) * 1000);
  });

  test('one kind never passes for another', async () => {
    const code = await codec.issue('code', grant);
    const access = await codec.issue('access', grant);
    const refresh = await codec.issue('refresh', grant);
    await expect(codec.open('access', refresh)).rejects.toThrow(InvalidTokenError);
    await expect(codec.open('access', code)).rejects.toThrow(InvalidTokenError);
    await expect(codec.open('refresh', access)).rejects.toThrow(InvalidTokenError);
    await expect(codec.open('code', refresh)).rejects.toThrow(InvalidTokenError);
    // Same audience (the issuer) as a refresh token: only the typ header tells them apart.
    await expect(codec.open('refresh', code)).rejects.toThrow(InvalidTokenError);
    await expect(codec.open('code', access)).rejects.toThrow(InvalidTokenError);
  });

  test('expired, altered or foreign tokens are rejected', async () => {
    const access = await codec.issue('access', grant);
    const parts = access.split('.');
    parts[3] = `${(parts[3] as string).slice(0, -2)}AA`;
    await expect(codec.open('access', parts.join('.'))).rejects.toThrow(InvalidTokenError);

    const foreign = createTokenCodec({
      key: deriveKeys(Buffer.alloc(32, 4)).tokens,
      issuer: 'https://mcp.example.com',
      resource: 'https://mcp.example.com/mcp',
      now: () => clock,
    });
    await expect(codec.open('access', await foreign.issue('access', grant))).rejects.toThrow(
      InvalidTokenError,
    );

    clock += 3601 * 1000;
    await expect(codec.open('access', access)).rejects.toThrow(InvalidTokenError);
  });
});

describe('login limiter', () => {
  test('locks a login after repeated failures, for the window only', () => {
    let clock = 0;
    const limiter = createLoginLimiter(() => clock);
    for (let i = 0; i < USER_FAILURES - 1; i++) limiter.fail('Owner@example.com');
    expect(limiter.retryAfter('owner@example.com')).toBe(0);
    limiter.fail(' owner@example.com');
    expect(limiter.retryAfter('OWNER@example.com')).toBe(WINDOW_MS);
    // Other logins are not affected.
    expect(limiter.retryAfter('staff@example.com')).toBe(0);
    clock += WINDOW_MS;
    expect(limiter.retryAfter('owner@example.com')).toBe(0);
  });

  test('a success clears the login, and the total limit stops guessing across logins', () => {
    const limiter = createLoginLimiter(() => 0);
    limiter.fail('owner@example.com');
    limiter.succeed('owner@example.com');
    for (let i = 0; i < USER_FAILURES - 1; i++) limiter.fail('owner@example.com');
    expect(limiter.retryAfter('owner@example.com')).toBe(0);

    const spray = createLoginLimiter(() => 0);
    for (let i = 0; i < TOTAL_FAILURES; i++) spray.fail(`user${i}@example.com`);
    expect(spray.retryAfter('owner@example.com')).toBeGreaterThan(0);
  });

  const onlyOwner = (login: string) => login === 'owner@example.com';

  test('logins off the allowed list do not count towards the total', () => {
    const limiter = createLoginLimiter(() => 0, onlyOwner);
    for (let i = 0; i < TOTAL_FAILURES * 3; i++) limiter.fail(`stranger${i}@example.com`);
    expect(limiter.retryAfter('owner@example.com')).toBe(0);
    // Each made-up login is still limited on its own, like an allowed one.
    for (let i = 0; i < USER_FAILURES; i++) limiter.fail('stranger@example.com');
    expect(limiter.retryAfter('Stranger@example.com')).toBe(WINDOW_MS);
  });

  test('failures of allowed logins still add up to the total', () => {
    const allowed = Array.from(
      { length: Math.ceil(TOTAL_FAILURES / USER_FAILURES) },
      (_, i) => `user${i}@x.pl`,
    );
    const limiter = createLoginLimiter(
      () => 0,
      (login) => allowed.includes(login),
    );
    for (const login of allowed) for (let i = 0; i < USER_FAILURES; i++) limiter.fail(login);
    expect(limiter.retryAfter('user0@x.pl')).toBe(WINDOW_MS);
    expect(limiter.retryAfter('anyone@x.pl')).toBe(WINDOW_MS);
  });

  test('a flood of made-up logins does not erase the failures of an allowed one', () => {
    const limiter = createLoginLimiter(() => 0, onlyOwner);
    for (let i = 0; i < USER_FAILURES; i++) limiter.fail('owner@example.com');
    for (let i = 0; i < 2500; i++) limiter.fail(`junk${i}@example.com`);
    expect(limiter.retryAfter('owner@example.com')).toBe(WINDOW_MS);
  });
});
