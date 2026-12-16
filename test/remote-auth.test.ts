import { SignJWT, UnsecuredJWT } from 'jose';
import { beforeAll, describe, expect, test } from 'vitest';
import { ConfigError } from '../src/config.js';
import {
  ceilingFromScopes,
  createTokenVerifier,
  discoverJwksUrl,
  metadataUrls,
  scopesUpTo,
  TokenError,
  type TokenVerifier,
} from '../src/remote/auth.js';
import { fakeFetch, json } from './helpers.js';
import {
  accessToken,
  ISSUER,
  JWKS_URL,
  OWNER,
  routedFetch,
  signingKey,
  type SigningKey,
} from './remote-helpers.js';

const AUDIENCE = 'https://mcp.example.com/mcp';

describe('scopes', () => {
  test('each level includes the lower ones', () => {
    expect(scopesUpTo('read')).toEqual(['bedbooking:read']);
    expect(scopesUpTo('write')).toEqual(['bedbooking:read', 'bedbooking:write']);
    expect(scopesUpTo('destructive')).toEqual([
      'bedbooking:read',
      'bedbooking:write',
      'bedbooking:destructive',
    ]);
  });

  test('the ceiling is the highest bedbooking scope; other scopes are ignored', () => {
    expect(ceilingFromScopes(['openid', 'bedbooking:write'])).toBe('write');
    expect(ceilingFromScopes(['bedbooking:destructive'])).toBe('destructive');
    expect(ceilingFromScopes(['bedbooking:read', 'bedbooking:write'])).toBe('write');
    expect(ceilingFromScopes(['openid', 'profile', 'bedbooking:admin'])).toBeNull();
  });
});

describe('createTokenVerifier', () => {
  let key: SigningKey;
  let otherKey: SigningKey;
  let verifier: TokenVerifier;
  let idp: ReturnType<typeof routedFetch>;

  beforeAll(async () => {
    key = await signingKey('key-1');
    otherKey = await signingKey('key-1'); // same kid, different key: a forgery attempt
    idp = routedFetch(() => [key.jwk], fakeFetch().fetch);
    verifier = createTokenVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      jwksUrl: new URL(JWKS_URL),
      allowedSubjects: new Set([OWNER]),
      fetch: idp.fetch,
    });
  });

  const rejects = async (token: string, kind: TokenError['kind'], message?: RegExp) => {
    const error = await verifier.verify(token).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TokenError);
    expect((error as TokenError).kind).toBe(kind);
    if (message) expect((error as TokenError).message).toMatch(message);
    // The message is shown to the client; it must never echo the token.
    expect((error as TokenError).message).not.toContain(token.slice(-20));
  };

  test('accepts a valid token and reports who, which client and how much', async () => {
    const token = await accessToken({
      key,
      audience: AUDIENCE,
      claims: { scope: 'openid bedbooking:write' },
    });
    expect(await verifier.verify(token)).toEqual({
      subject: OWNER,
      clientId: 'claude-ai',
      scopes: ['openid', 'bedbooking:write'],
      ceiling: 'write',
    });
  });

  test('fetches the key set without following redirects', async () => {
    const token = await accessToken({ key, audience: AUDIENCE });
    await verifier.verify(token);
    const keyRequests = idp.calls.filter((call) => call.url === JWKS_URL);
    expect(keyRequests.length).toBeGreaterThan(0);
    expect(keyRequests.every((call) => call.redirect === 'error')).toBe(true);
  });

  test('reads scopes from "scp" (array or string) and the client from "azp"', async () => {
    const fromArray = await accessToken({
      key,
      audience: AUDIENCE,
      claims: { scope: undefined, scp: ['bedbooking:destructive'], client_id: undefined, azp: 'cli' },
    });
    expect(await verifier.verify(fromArray)).toMatchObject({ ceiling: 'destructive', clientId: 'cli' });
    const fromString = await accessToken({
      key,
      audience: AUDIENCE,
      claims: { scope: undefined, scp: 'bedbooking:read' },
    });
    expect((await verifier.verify(fromString)).ceiling).toBe('read');
  });

  test('accepts a token whose audience list contains the server', async () => {
    const token = await accessToken({ key, audience: ['other-api', AUDIENCE] });
    expect((await verifier.verify(token)).subject).toBe(OWNER);
  });

  test('rejects a token issued for another resource (RFC 8707 audience)', async () => {
    await rejects(
      await accessToken({ key, audience: 'https://other.example.com/mcp' }),
      'invalid_token',
      /"aud"/,
    );
  });

  test('rejects a token from another issuer', async () => {
    await rejects(
      await accessToken({ key, audience: AUDIENCE, issuer: 'https://evil.example.com' }),
      'invalid_token',
      /"iss"/,
    );
  });

  test('rejects an expired token, beyond the 30 s clock tolerance', async () => {
    await rejects(await accessToken({ key, audience: AUDIENCE, expiresIn: -60 }), 'invalid_token', /expired/);
    // Within the tolerance it is still accepted.
    const justExpired = await accessToken({ key, audience: AUDIENCE, expiresIn: -10 });
    expect((await verifier.verify(justExpired)).subject).toBe(OWNER);
  });

  test('rejects a token without a subject or without an expiry', async () => {
    await rejects(await accessToken({ key, audience: AUDIENCE, subject: null }), 'invalid_token');
    const noExp = await new SignJWT({ scope: 'bedbooking:read' })
      .setProtectedHeader({ alg: 'ES256', kid: 'key-1' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(OWNER)
      .sign(key.privateKey);
    await rejects(noExp, 'invalid_token', /"exp"/);
  });

  test('rejects a token signed with a different key under a known key id', async () => {
    await rejects(await accessToken({ key: otherKey, audience: AUDIENCE }), 'invalid_token', /signature/);
  });

  test('rejects an unsigned token (alg "none")', async () => {
    const unsigned = new UnsecuredJWT({ scope: 'bedbooking:destructive' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(OWNER)
      .setExpirationTime('5m')
      .encode();
    await rejects(unsigned, 'invalid_token');
  });

  test('rejects an HMAC token, even one keyed with public key material', async () => {
    // Classic algorithm confusion: sign with HS256 using the public key as the secret.
    const secret = new TextEncoder().encode(JSON.stringify(key.jwk));
    const forged = await new SignJWT({ scope: 'bedbooking:destructive' })
      .setProtectedHeader({ alg: 'HS256', kid: 'key-1' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(OWNER)
      .setExpirationTime('5m')
      .sign(secret);
    await rejects(forged, 'invalid_token', /algorithm/);
  });

  test('rejects garbage', async () => {
    await rejects('not-a-jwt', 'invalid_token');
  });

  test('a valid token of another account of the same provider is forbidden', async () => {
    await rejects(
      await accessToken({ key, audience: AUDIENCE, subject: 'someone-else' }),
      'forbidden',
      /not allowed/,
    );
  });

  test('a valid token without any bedbooking scope is insufficient', async () => {
    await rejects(
      await accessToken({ key, audience: AUDIENCE, claims: { scope: 'openid profile' } }),
      'insufficient_scope',
    );
  });

  test('an unreachable key set is reported as unverifiable, with the cause kept for the log', async () => {
    const offline = createTokenVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      jwksUrl: new URL(JWKS_URL),
      allowedSubjects: new Set([OWNER]),
      fetch: fakeFetch(new TypeError('fetch failed')).fetch,
    });
    const error = (await offline
      .verify(await accessToken({ key, audience: AUDIENCE }))
      .catch((e: unknown) => e)) as TokenError;
    expect(error).toBeInstanceOf(TokenError);
    expect(error.message).toMatch(/could not be verified/);
    expect(error.cause).toBeInstanceOf(TypeError);
  });
});

describe('createTokenVerifier with the access level in "permissions" (WorkOS AuthKit)', () => {
  let key: SigningKey;
  let verifier: TokenVerifier;

  beforeAll(async () => {
    key = await signingKey('key-1');
    verifier = createTokenVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      jwksUrl: new URL(JWKS_URL),
      allowedSubjects: new Set([OWNER]),
      accessClaim: 'permissions',
      fetch: routedFetch(() => [key.jwk], fakeFetch().fetch).fetch,
    });
  });

  // Shaped like an AuthKit access token: RBAC permissions, no custom scopes.
  const authkitToken = (claims: Record<string, unknown>) =>
    accessToken({
      key,
      audience: AUDIENCE,
      claims: { scope: undefined, client_id: 'client_01', role: 'admin', ...claims },
    });

  test('the ceiling is the highest bedbooking permission; other permissions are ignored', async () => {
    const token = await authkitToken({
      permissions: ['reports:read', 'bedbooking:read', 'bedbooking:write'],
    });
    expect(await verifier.verify(token)).toEqual({
      subject: OWNER,
      clientId: 'client_01',
      scopes: ['reports:read', 'bedbooking:read', 'bedbooking:write'],
      ceiling: 'write',
    });
  });

  test('scopes do not count: a bedbooking scope without the permission is refused, not escalated', async () => {
    const error = (await verifier
      .verify(await authkitToken({ scope: 'bedbooking:destructive', permissions: [] }))
      .catch((e: unknown) => e)) as TokenError;
    expect(error).toBeInstanceOf(TokenError);
    // Forbidden, not insufficient_scope: asking for other scopes cannot change the account's role.
    expect(error.kind).toBe('forbidden');
    expect(error.message).toMatch(/no bedbooking permission/);

    const mixed = await authkitToken({ scope: 'bedbooking:destructive', permissions: ['bedbooking:read'] });
    expect((await verifier.verify(mixed)).ceiling).toBe('read');
  });

  test('a missing or malformed permissions claim grants nothing', async () => {
    for (const permissions of [undefined, 'bedbooking:write', { 0: 'bedbooking:write' }, [42, null]]) {
      const error = await verifier.verify(await authkitToken({ permissions })).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TokenError);
      expect((error as TokenError).kind).toBe('forbidden');
    }
  });

  test('in the default mode a permissions claim does not count', async () => {
    const scopeVerifier = createTokenVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      jwksUrl: new URL(JWKS_URL),
      allowedSubjects: new Set([OWNER]),
      fetch: routedFetch(() => [key.jwk], fakeFetch().fetch).fetch,
    });
    const error = (await scopeVerifier
      .verify(await authkitToken({ permissions: ['bedbooking:destructive'] }))
      .catch((e: unknown) => e)) as TokenError;
    expect(error.kind).toBe('insufficient_scope');
  });
});

describe('metadataUrls', () => {
  test('issuer without a path: RFC 8414, then OIDC', () => {
    expect(metadataUrls('https://auth.example.com').map(String)).toEqual([
      'https://auth.example.com/.well-known/oauth-authorization-server',
      'https://auth.example.com/.well-known/openid-configuration',
    ]);
  });

  test('issuer with a path: path inserted after the well-known prefix, then OIDC appended', () => {
    expect(metadataUrls('https://auth.example.com/realms/x/').map(String)).toEqual([
      'https://auth.example.com/.well-known/oauth-authorization-server/realms/x',
      'https://auth.example.com/.well-known/openid-configuration/realms/x',
      'https://auth.example.com/realms/x/.well-known/openid-configuration',
    ]);
  });
});

describe('discoverJwksUrl', () => {
  const metadata = (body: unknown) => json(200, body);

  test('falls through missing documents to the first one that answers', async () => {
    const http = fakeFetch(
      new Response('nope', { status: 404 }),
      new TypeError('connection refused'),
      metadata({ issuer: ISSUER, jwks_uri: JWKS_URL }),
    );
    expect((await discoverJwksUrl(ISSUER, http.fetch)).href).toBe(JWKS_URL);
    expect(http.calls.map((call) => call.url)).toEqual(metadataUrls(ISSUER).map(String));
    expect(http.calls.every((call) => call.redirect === 'error')).toBe(true);
  });

  test('refuses metadata that names a different issuer (RFC 8414, section 3.3)', async () => {
    const http = fakeFetch(
      metadata({ issuer: 'https://evil.example.com', jwks_uri: 'https://evil.example.com/keys' }),
    );
    await expect(discoverJwksUrl(ISSUER, http.fetch)).rejects.toThrow(
      /names issuer "https:\/\/evil\.example\.com"/,
    );
  });

  test('refuses a key set over plain http or a missing jwks_uri', async () => {
    await expect(
      discoverJwksUrl(
        ISSUER,
        fakeFetch(metadata({ issuer: ISSUER, jwks_uri: 'http://auth.example.com/keys' })).fetch,
      ),
    ).rejects.toThrow(/must use https/);
    await expect(discoverJwksUrl(ISSUER, fakeFetch(metadata({ issuer: ISSUER })).fetch)).rejects.toThrow(
      /no jwks_uri/,
    );
  });

  test('explains what to do when no metadata can be read', async () => {
    const http = fakeFetch(
      new Response('x', { status: 500 }),
      new Response('x', { status: 404 }),
      new Response('<html>', { status: 200 }),
    );
    const error = await discoverJwksUrl(ISSUER, http.fetch).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as Error).message).toMatch(/HTTP 500.*HTTP 404.*not JSON.*BEDBOOKING_OAUTH_JWKS_URL/);
  });
});
