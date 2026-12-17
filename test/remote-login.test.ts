import { createHash, randomBytes } from 'node:crypto';
import { request as httpRequest, type Server } from 'node:http';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { sha1Hex } from '../src/auth/credentials.js';
import { EXIT_CONFIG_ERROR, EXIT_OK, run, type CliIo } from '../src/cli.js';
import { boundPort } from '../src/remote/http.js';
import { deriveKeys } from '../src/remote/login/keys.js';
import { REFRESH_REUSE_GRACE_S } from '../src/remote/login/server.js';
import { TOTAL_FAILURES, USER_FAILURES } from '../src/remote/login/limiter.js';
import { ACCESS_LIFETIME_S, SIGN_IN_LIFETIME_S } from '../src/remote/login/tokens.js';
import { hotp, totpCounter } from '../src/remote/login/totp.js';
import { json, memoryStore, tokenResponse, type RecordedCall } from './helpers.js';

/**
 * The built-in sign-in end to end, through the real CLI wiring: `run(["serve"])`
 * with a real HTTP listener. Only BedBooking is a stand-in.
 */

const SECRET = Buffer.alloc(32, 9).toString('base64');
const PUBLIC = 'http://localhost:9';
const HOST = 'localhost:9';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

const OWNER = { login: 'owner@example.com', password: 'correct horse' };
const STAFF = { login: 'staff@example.com', password: 'battery staple' };
const ACCOUNTS = new Map([
  [OWNER.login, { sha1: sha1Hex(OWNER.password), token: 'b'.repeat(40) }],
  [STAFF.login, { sha1: sha1Hex(STAFF.password), token: 'c'.repeat(40) }],
]);

/** BedBooking: signs in the accounts above and lists one calendar; records every request. */
function bedbooking() {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init: RequestInit = {}) => {
    const url = String(input);
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    calls.push({
      url,
      method: init.method ?? 'GET',
      headers,
      body: init.body as string,
      redirect: init.redirect,
    });
    if (url === 'https://api.bed-booking.com/api/v2/authorize') {
      const [user, sha1] = Buffer.from((headers.authorization ?? '').replace(/^Basic /, ''), 'base64')
        .toString()
        .split(':');
      const account = ACCOUNTS.get(user ?? '');
      return account && account.sha1 === sha1
        ? tokenResponse(account.token)
        : json(401, { error: 'invalid_client' });
    }
    if (url.startsWith('https://api.bed-booking.com/api/v2/calendar/index')) {
      return json(200, { messages: [], items: [{ id_calendar: 12, name: 'Kalendarz' }] });
    }
    throw new Error(`unexpected request: ${url}`);
  }) as typeof fetch;
  return {
    fetch: fetchImpl,
    calls,
    signIns: () => calls.filter((call) => call.url.endsWith('/api/v2/authorize')),
    apiCalls: () => calls.filter((call) => !call.url.endsWith('/api/v2/authorize')),
  };
}

const servers: Server[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

interface Started {
  port: number;
  err: string[];
  out: string[];
  bb: ReturnType<typeof bedbooking>;
}

function io(bb: ReturnType<typeof bedbooking>, out: string[], err: string[]): CliIo {
  return {
    out: (text) => void out.push(text),
    err: (text) => void err.push(text),
    createTransport: () => InMemoryTransport.createLinkedPair()[1],
    store: memoryStore(),
    fetch: bb.fetch,
    prompt: async () => '',
    promptSecret: async () => '',
    readStdin: async () => '',
    loadEnvFile: () => null,
    onHttpServer: (server) => void servers.push(server),
  };
}

const ENV = {
  BEDBOOKING_PUBLIC_URL: `${PUBLIC}/mcp`,
  BEDBOOKING_HTTP_PORT: '0',
  BEDBOOKING_SERVER_SECRET: SECRET,
  BEDBOOKING_ALLOWED_USERS: `${OWNER.login}, ${STAFF.login.toUpperCase()}`,
};

async function start(
  env: Record<string, string> = {},
  argv: string[] = ['--mode', 'read-write'],
): Promise<Started> {
  const bb = bedbooking();
  const out: string[] = [];
  const err: string[] = [];
  expect(await run(['serve', ...argv], { ...ENV, ...env }, io(bb, out, err))).toBeNull();
  const server = servers[servers.length - 1] as Server;
  return { port: boundPort(server), err, out, bb };
}

interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  json: () => Record<string, unknown>;
}

function raw(
  port: number,
  options: { method?: string; path: string; headers?: Record<string, string>; body?: string },
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: options.method ?? 'GET',
        path: options.path,
        headers: { Host: HOST, ...options.headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body, json: () => JSON.parse(body) });
        });
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}

const form = (values: Record<string, string>) => new URLSearchParams(values).toString();
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };

function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

async function register(port: number, metadata: Record<string, unknown> = {}) {
  const res = await raw(port, {
    method: 'POST',
    path: '/oauth/register',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: [CALLBACK],
      client_name: 'Claude',
      token_endpoint_auth_method: 'none',
      ...metadata,
    }),
  });
  return res;
}

/** Everything a client sends to /oauth/authorize. */
function authorizationParams(clientId: string, challenge: string, extra: Record<string, string> = {}) {
  return {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'state-123',
    resource: `${PUBLIC}/mcp`,
    ...extra,
  };
}

function signIn(
  port: number,
  params: Record<string, string>,
  user: { login: string; password: string },
  extra: Record<string, string> = {},
) {
  return raw(port, {
    method: 'POST',
    path: '/oauth/authorize',
    headers: { ...FORM, Origin: PUBLIC },
    body: form({
      ...params,
      login: user.login,
      password: user.password,
      level: 'read',
      action: 'allow',
      ...extra,
    }),
  });
}

/** Freezes `Date.now` (only) at the real time, so that a test can move it on. */
function freezeClock() {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
}

/** Moves the frozen clock past the window in which a spent refresh token is still honoured. */
function pastReuseGrace() {
  vi.setSystemTime(Date.now() + (REFRESH_REUSE_GRACE_S + 1) * 1000);
}

const redirectOf = (res: RawResponse) => new URL(res.headers.location as string);

/** Registers a client, signs in and exchanges the code: what claude.ai does when the connector is added. */
async function connect(
  port: number,
  user: { login: string; password: string } = OWNER,
  extra: Record<string, string> = {},
) {
  const client = (await register(port)).json();
  const { verifier, challenge } = pkce();
  const signedIn = await signIn(
    port,
    authorizationParams(client.client_id as string, challenge),
    user,
    extra,
  );
  expect(signedIn.status).toBe(303);
  const code = redirectOf(signedIn).searchParams.get('code') as string;
  const tokens = await exchange(port, client.client_id as string, code, verifier);
  expect(tokens.status).toBe(200);
  return {
    clientId: client.client_id as string,
    ...(tokens.json() as { access_token: string; refresh_token: string }),
  };
}

function exchange(
  port: number,
  clientId: string,
  code: string,
  verifier: string,
  extra: Record<string, string> = {},
) {
  return raw(port, {
    method: 'POST',
    path: '/oauth/token',
    headers: FORM,
    body: form({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      code_verifier: verifier,
      redirect_uri: CALLBACK,
      ...extra,
    }),
  });
}

const MCP_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

function rpc(port: number, accessToken: string, method: string, params: Record<string, unknown> = {}) {
  return raw(port, {
    method: 'POST',
    path: '/mcp',
    headers: { ...MCP_HEADERS, Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
}

const toolNames = async (port: number, accessToken: string) =>
  ((await rpc(port, accessToken, 'tools/list')).json().result as { tools: { name: string }[] }).tools.map(
    (tool) => tool.name,
  );

describe('built-in sign-in: discovery', () => {
  test('the server names itself as the authorization server and publishes OAuth metadata', async () => {
    const s = await start();
    const resource = (await raw(s.port, { path: '/.well-known/oauth-protected-resource/mcp' })).json();
    expect(resource).toMatchObject({
      resource: `${PUBLIC}/mcp`,
      authorization_servers: [PUBLIC],
      scopes_supported: ['bedbooking:read', 'bedbooking:write'],
    });
    const metadata = (await raw(s.port, { path: '/.well-known/oauth-authorization-server' })).json();
    expect(metadata).toEqual({
      issuer: PUBLIC,
      authorization_endpoint: `${PUBLIC}/oauth/authorize`,
      token_endpoint: `${PUBLIC}/oauth/token`,
      registration_endpoint: `${PUBLIC}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
      scopes_supported: ['bedbooking:read', 'bedbooking:write'],
      authorization_response_iss_parameter_supported: true,
    });
    // Nothing reached BedBooking: the server has no credentials of its own.
    expect(s.bb.calls).toEqual([]);
    expect(s.err.join('')).toMatch(/remote server started .*"signIn":"bedbooking"/);
    expect(s.err.join('')).not.toMatch(/"credentials"/);
  });
});

describe('built-in sign-in: the whole flow', () => {
  test('register, sign in with the BedBooking login, exchange the code and call a tool as that user', async () => {
    const s = await start();
    const registered = await register(s.port);
    expect(registered.status).toBe(201);
    const client = registered.json();
    expect(client).toMatchObject({
      client_name: 'Claude',
      token_endpoint_auth_method: 'none',
      redirect_uris: [CALLBACK],
    });
    expect(client).not.toHaveProperty('client_secret');

    const { verifier, challenge } = pkce();
    const params = authorizationParams(client.client_id as string, challenge, { scope: 'bedbooking:write' });
    const pageRes = await raw(s.port, { path: `/oauth/authorize?${form(params)}` });
    expect(pageRes.status).toBe(200);
    expect(pageRes.body).toContain('<strong>Claude</strong>');
    expect(pageRes.body).toContain('<strong>claude.ai</strong>');
    // The requested scope preselects the level.
    expect(pageRes.body).toMatch(/value="write" checked/);
    // Enter submits the first button: it must sign in, not deny.
    expect(pageRes.body.indexOf('value="allow"')).toBeLessThan(pageRes.body.indexOf('value="deny"'));
    expect(pageRes.headers['content-security-policy']).toContain("form-action 'self' https://claude.ai");
    expect(pageRes.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(pageRes.headers['x-frame-options']).toBe('DENY');
    expect(pageRes.headers['cache-control']).toBe('no-store');
    expect(s.bb.calls).toEqual([]);

    const signedIn = await signIn(s.port, params, OWNER, { level: 'write' });
    expect(signedIn.status).toBe(303);
    const location = redirectOf(signedIn);
    expect(`${location.origin}${location.pathname}`).toBe(CALLBACK);
    expect(location.searchParams.get('state')).toBe('state-123');
    expect(location.searchParams.get('iss')).toBe(PUBLIC);
    const code = location.searchParams.get('code') as string;
    // The password was checked by signing in to BedBooking with its SHA-1, like "auth login" does.
    expect(s.bb.signIns()).toHaveLength(1);

    const tokens = await exchange(s.port, client.client_id as string, code, verifier);
    expect(tokens.status).toBe(200);
    expect(tokens.headers['cache-control']).toBe('no-store');
    const body = tokens.json();
    expect(body).toMatchObject({
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'bedbooking:read bedbooking:write',
    });

    const names = await toolNames(s.port, body.access_token as string);
    expect(names).toContain('bedbooking_amenities_set');
    expect(names).not.toContain('bedbooking_rooms_delete');

    const result = await rpc(s.port, body.access_token as string, 'tools/call', {
      name: 'bedbooking_calendars_list',
      arguments: {},
    });
    expect(result.body).toContain('Kalendarz');
    // The same BedBooking session as the sign-in: no second sign-in, and the user's own token.
    expect(s.bb.signIns()).toHaveLength(1);
    expect(s.bb.apiCalls()[0]?.headers.authorization).toBe(`Bearer ${'b'.repeat(40)}`);

    const status = await rpc(s.port, body.access_token as string, 'tools/call', {
      name: 'bedbooking_server_info',
      arguments: {},
    });
    expect(status.body).toContain('remote-login');

    const log = s.err.join('');
    expect(log).toMatch(
      /audit .*"subject":"owner@example.com","client":"Claude".*"tool":"bedbooking_calendars_list"/,
    );
    for (const secret of [
      OWNER.password,
      sha1Hex(OWNER.password),
      code,
      body.access_token,
      body.refresh_token,
    ]) {
      expect(log).not.toContain(secret);
    }
  });

  test('each user reaches BedBooking with their own account', async () => {
    const s = await start();
    const owner = await connect(s.port, OWNER);
    // Allowed although BEDBOOKING_ALLOWED_USERS spells it in capitals.
    const staff = await connect(s.port, STAFF);
    await rpc(s.port, owner.access_token, 'tools/call', { name: 'bedbooking_calendars_list', arguments: {} });
    await rpc(s.port, staff.access_token, 'tools/call', { name: 'bedbooking_calendars_list', arguments: {} });
    expect(s.bb.apiCalls().map((call) => call.headers.authorization)).toEqual([
      `Bearer ${'b'.repeat(40)}`,
      `Bearer ${'c'.repeat(40)}`,
    ]);
  });

  test('a read-only sign-in gets read tools only, and a write tool called directly reaches nothing', async () => {
    const s = await start({}, ['--mode', 'read-write', '--allow-destructive']);
    const { access_token: token } = await connect(s.port, OWNER, { level: 'read' });
    expect(await toolNames(s.port, token)).not.toContain('bedbooking_amenities_set');
    const res = await rpc(s.port, token, 'tools/call', {
      name: 'bedbooking_rooms_delete',
      arguments: { id_calendar: 12, id_room: 7 },
    });
    expect(res.body).toMatch(/not found/i);
    expect(s.bb.apiCalls()).toEqual([]);
  });

  test('a level above what the server allows cannot be chosen', async () => {
    const s = await start();
    const client = (await register(s.port)).json();
    const res = await signIn(
      s.port,
      authorizationParams(client.client_id as string, pkce().challenge),
      OWNER,
      {
        level: 'destructive',
      },
    );
    expect(res.status).toBe(400);
    expect(res.body).toContain('Wybierz uprawnienia');
    expect(s.bb.calls).toEqual([]);
  });

  test('refresh tokens rotate: a new pair works, the spent one is refused', async () => {
    freezeClock();
    const s = await start();
    const first = await connect(s.port);
    const refresh = (token: string) =>
      raw(s.port, {
        method: 'POST',
        path: '/oauth/token',
        headers: FORM,
        body: form({ grant_type: 'refresh_token', refresh_token: token, client_id: first.clientId }),
      });
    const renewed = await refresh(first.refresh_token);
    expect(renewed.status).toBe(200);
    const next = renewed.json() as { access_token: string; refresh_token: string };
    expect(await toolNames(s.port, next.access_token)).toContain('bedbooking_calendars_list');
    expect((await refresh(next.refresh_token)).status).toBe(200);
    pastReuseGrace();
    expect((await refresh(first.refresh_token)).json()).toMatchObject({ error: 'invalid_grant' });
    // Refreshing does not sign in to BedBooking again.
    expect(s.bb.signIns()).toHaveLength(1);
  });

  test('replaying a spent refresh token revokes every token descended from it', async () => {
    freezeClock();
    const s = await start();
    const victim = await connect(s.port);
    const other = await connect(s.port);
    const refresh = (token: string, clientId: string) =>
      raw(s.port, {
        method: 'POST',
        path: '/oauth/token',
        headers: FORM,
        body: form({ grant_type: 'refresh_token', refresh_token: token, client_id: clientId }),
      });
    // The thief uses the stolen R0 first and gets R1 (with its access token A1).
    const stolen = await refresh(victim.refresh_token, victim.clientId);
    expect(stolen.status).toBe(200);
    const thief = stolen.json() as { access_token: string; refresh_token: string };
    expect((await rpc(s.port, thief.access_token, 'tools/list')).status).toBe(200);
    // The rightful client then presents R0, after the grace period: the replay is refused...
    pastReuseGrace();
    expect((await refresh(victim.refresh_token, victim.clientId)).json()).toMatchObject({
      error: 'invalid_grant',
    });
    // ...and the thief's descendants stop working too.
    expect((await refresh(thief.refresh_token, victim.clientId)).json()).toMatchObject({
      error: 'invalid_grant',
    });
    expect((await rpc(s.port, thief.access_token, 'tools/list')).status).toBe(401);
    // Another sign-in of the same login is a separate family and keeps working.
    expect((await rpc(s.port, other.access_token, 'tools/list')).status).toBe(200);
    expect((await refresh(other.refresh_token, other.clientId)).status).toBe(200);
    // The log says whose tokens were revoked, without the tokens themselves.
    const warning = s.err.find((line) => line.includes('refresh token reused'));
    expect(warning).toContain(OWNER.login);
    expect(warning).not.toContain(victim.refresh_token);
  });

  test('a spent refresh token presented again within the grace period is honoured without revoking', async () => {
    freezeClock();
    const s = await start();
    const first = await connect(s.port);
    const refresh = (token: string) =>
      raw(s.port, {
        method: 'POST',
        path: '/oauth/token',
        headers: FORM,
        body: form({ grant_type: 'refresh_token', refresh_token: token, client_id: first.clientId }),
      });
    const lost = (await refresh(first.refresh_token)).json() as {
      access_token: string;
      refresh_token: string;
    };
    // The response was lost (or two refreshes raced): the client tries again with the same token.
    vi.setSystemTime(Date.now() + (REFRESH_REUSE_GRACE_S - 1) * 1000);
    const retried = await refresh(first.refresh_token);
    expect(retried.status).toBe(200);
    const kept = retried.json() as { access_token: string; refresh_token: string };
    // Nothing is revoked: both pairs still work.
    expect((await rpc(s.port, lost.access_token, 'tools/list')).status).toBe(200);
    expect((await rpc(s.port, kept.access_token, 'tools/list')).status).toBe(200);
    expect((await refresh(kept.refresh_token)).status).toBe(200);
    expect(s.err.some((line) => line.includes('token family is revoked'))).toBe(false);
    // The grace period counts from the first use, not from the retry.
    vi.setSystemTime(Date.now() + 2000);
    expect((await refresh(first.refresh_token)).json()).toMatchObject({ error: 'invalid_grant' });
    expect((await rpc(s.port, kept.access_token, 'tools/list')).status).toBe(401);
  });

  test('a sign-in ends after SIGN_IN_LIFETIME_S, however often it is refreshed', async () => {
    freezeClock();
    const s = await start();
    const signedInAt = Date.now();
    const first = await connect(s.port);
    const refresh = (token: string) =>
      raw(s.port, {
        method: 'POST',
        path: '/oauth/token',
        headers: FORM,
        body: form({ grant_type: 'refresh_token', refresh_token: token, client_id: first.clientId }),
      });
    type Pair = { access_token: string; refresh_token: string; expires_in: number };

    // Well inside the sign-in: an ordinary refresh with a full hour.
    vi.setSystemTime(signedInAt + (SIGN_IN_LIFETIME_S - 24 * 3600) * 1000);
    const day = (await refresh(first.refresh_token)).json() as Pair;
    expect(day.expires_in).toBe(ACCESS_LIFETIME_S);

    // Half an hour before the end: the new access token lasts only until then.
    vi.setSystemTime(signedInAt + (SIGN_IN_LIFETIME_S - 1800) * 1000);
    const last = (await refresh(day.refresh_token)).json() as Pair;
    expect(last.expires_in).toBeLessThanOrEqual(1800);
    expect(last.expires_in).toBeGreaterThan(1790);
    expect((await rpc(s.port, last.access_token, 'tools/list')).status).toBe(200);

    // Past the end: neither the fresh refresh token nor the access token works.
    vi.setSystemTime(signedInAt + (SIGN_IN_LIFETIME_S + 1) * 1000);
    expect((await refresh(last.refresh_token)).json()).toMatchObject({ error: 'invalid_grant' });
    expect((await rpc(s.port, last.access_token, 'tools/list')).status).toBe(401);
    // Signing in again starts a new sign-in.
    const again = await connect(s.port);
    expect((await rpc(s.port, again.access_token, 'tools/list')).status).toBe(200);
  });

  test('a spent refresh token honoured again after a restart still ends with its sign-in', async () => {
    freezeClock();
    const a = await start();
    const signedInAt = Date.now();
    const victim = await connect(a.port);
    const refreshAt = (port: number, token: string) =>
      raw(port, {
        method: 'POST',
        path: '/oauth/token',
        headers: FORM,
        body: form({ grant_type: 'refresh_token', refresh_token: token, client_id: victim.clientId }),
      });
    // The rightful client refreshes; the spent token is remembered only in memory.
    expect((await refreshAt(a.port, victim.refresh_token)).status).toBe(200);
    // After a restart the server no longer knows it was spent (docs/REMOTE.md): someone holding
    // a copy gets a new pair, and can keep refreshing...
    vi.setSystemTime(signedInAt + 3600 * 1000);
    const b = await start();
    const copied = (await refreshAt(b.port, victim.refresh_token)).json() as { refresh_token: string };
    expect(copied.refresh_token).toEqual(expect.any(String));
    // ...but not past the end of the sign-in it was copied from.
    vi.setSystemTime(signedInAt + (SIGN_IN_LIFETIME_S + 1) * 1000);
    expect((await refreshAt(b.port, copied.refresh_token)).json()).toMatchObject({
      error: 'invalid_grant',
    });
  });

  test('replaying a redeemed authorization code with its PKCE verifier revokes the tokens issued for it', async () => {
    const s = await start();
    const client = (await register(s.port)).json();
    const clientId = client.client_id as string;
    const { verifier, challenge } = pkce();
    const signedIn = await signIn(s.port, authorizationParams(clientId, challenge), OWNER);
    const code = redirectOf(signedIn).searchParams.get('code') as string;
    const tokens = (await exchange(s.port, clientId, code, verifier)).json() as {
      access_token: string;
      refresh_token: string;
    };
    expect((await rpc(s.port, tokens.access_token, 'tools/list')).status).toBe(200);
    const other = await connect(s.port);

    // A replay without the verifier is refused and changes nothing: someone who only
    // saw the code cannot sign the rightful client out.
    expect((await exchange(s.port, clientId, code, 'x'.repeat(43))).json()).toMatchObject({
      error: 'invalid_grant',
    });
    expect((await rpc(s.port, tokens.access_token, 'tools/list')).status).toBe(200);

    // A replay that proves the verifier means the code was redeemed twice by its holder.
    expect((await exchange(s.port, clientId, code, verifier)).json()).toMatchObject({
      error: 'invalid_grant',
    });
    expect((await rpc(s.port, tokens.access_token, 'tools/list')).status).toBe(401);
    const refreshed = await raw(s.port, {
      method: 'POST',
      path: '/oauth/token',
      headers: FORM,
      body: form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId }),
    });
    expect(refreshed.json()).toMatchObject({ error: 'invalid_grant' });
    // Only that sign-in's tokens.
    expect((await rpc(s.port, other.access_token, 'tools/list')).status).toBe(200);
    expect(s.err.find((line) => line.includes('authorization code reused'))).toContain(OWNER.login);
  });

  test('tokens survive a restart with the same secret, and stop working when the login is removed', async () => {
    const a = await start();
    const { access_token: token } = await connect(a.port);
    const b = await start();
    expect(await toolNames(b.port, token)).toContain('bedbooking_calendars_list');
    const c = await start({ BEDBOOKING_ALLOWED_USERS: STAFF.login });
    const res = await rpc(c.port, token, 'tools/list');
    expect(res.status).toBe(403);
    // Another secret: every token is invalid (the way to sign every device out).
    const d = await start({ BEDBOOKING_SERVER_SECRET: Buffer.alloc(32, 1).toString('base64') });
    expect((await rpc(d.port, token, 'tools/list')).status).toBe(401);
  });

  test('the user can deny access', async () => {
    const s = await start();
    const client = (await register(s.port)).json();
    const res = await signIn(
      s.port,
      authorizationParams(client.client_id as string, pkce().challenge),
      OWNER,
      {
        action: 'deny',
      },
    );
    expect(res.status).toBe(303);
    expect(redirectOf(res).searchParams.get('error')).toBe('access_denied');
    expect(redirectOf(res).searchParams.get('code')).toBeNull();
    expect(s.bb.calls).toEqual([]);
  });
});

describe('built-in sign-in: the code exchange', () => {
  async function codeFor(port: number) {
    const client = (await register(port)).json();
    const { verifier, challenge } = pkce();
    const res = await signIn(port, authorizationParams(client.client_id as string, challenge), OWNER);
    return {
      clientId: client.client_id as string,
      verifier,
      code: redirectOf(res).searchParams.get('code') as string,
    };
  }

  test('a code works once', async () => {
    const s = await start();
    const { clientId, verifier, code } = await codeFor(s.port);
    expect((await exchange(s.port, clientId, code, verifier)).status).toBe(200);
    const again = await exchange(s.port, clientId, code, verifier);
    expect(again.status).toBe(400);
    expect(again.json()).toMatchObject({ error: 'invalid_grant' });
  });

  test('a wrong PKCE verifier, redirect, resource or client gets nothing — and burns the code', async () => {
    const s = await start();
    const first = await codeFor(s.port);
    expect((await exchange(s.port, first.clientId, first.code, pkce().verifier)).json()).toMatchObject({
      error: 'invalid_grant',
    });
    // Even with the right verifier afterwards: the code is spent.
    expect((await exchange(s.port, first.clientId, first.code, first.verifier)).status).toBe(400);

    const second = await codeFor(s.port);
    expect(
      (
        await exchange(s.port, second.clientId, second.code, second.verifier, {
          redirect_uri: `${CALLBACK}/x`,
        })
      ).json(),
    ).toMatchObject({ error: 'invalid_grant' });

    const third = await codeFor(s.port);
    expect(
      (
        await exchange(s.port, third.clientId, third.code, third.verifier, {
          resource: 'https://other.example.com/mcp',
        })
      ).json(),
    ).toMatchObject({ error: 'invalid_target' });

    const fourth = await codeFor(s.port);
    const otherClient = (await register(s.port)).json().client_id as string;
    expect((await exchange(s.port, otherClient, fourth.code, fourth.verifier)).json()).toMatchObject({
      error: 'invalid_grant',
    });
  });

  test('a confidential client must present its secret', async () => {
    const s = await start();
    const client = (await register(s.port, { token_endpoint_auth_method: 'client_secret_basic' })).json();
    expect(client.client_secret).toEqual(expect.any(String));
    const { verifier, challenge } = pkce();
    const code = async () =>
      redirectOf(
        await signIn(s.port, authorizationParams(client.client_id as string, challenge), OWNER),
      ).searchParams.get('code') as string;

    const withoutSecret = await exchange(s.port, client.client_id as string, await code(), verifier);
    expect(withoutSecret.status).toBe(401);
    expect(withoutSecret.json()).toMatchObject({ error: 'invalid_client' });

    const basic = Buffer.from(
      `${encodeURIComponent(client.client_id as string)}:${client.client_secret as string}`,
    ).toString('base64');
    const withSecret = await raw(s.port, {
      method: 'POST',
      path: '/oauth/token',
      headers: { ...FORM, Authorization: `Basic ${basic}` },
      body: form({
        grant_type: 'authorization_code',
        code: await code(),
        code_verifier: verifier,
        redirect_uri: CALLBACK,
      }),
    });
    expect(withSecret.status).toBe(200);
  });

  test("a malformed Basic header is the client's error (401), not a server failure", async () => {
    const s = await start();
    for (const credentials of ['%:secret', 'bbm_x:%zz']) {
      const res = await raw(s.port, {
        method: 'POST',
        path: '/oauth/token',
        headers: { ...FORM, Authorization: `Basic ${Buffer.from(credentials).toString('base64')}` },
        body: form({ grant_type: 'refresh_token', refresh_token: 'x' }),
      });
      expect(res.status).toBe(401);
      expect(res.json()).toMatchObject({ error: 'invalid_client' });
      expect(res.headers['www-authenticate']).toContain('Basic');
    }
    expect(s.err.some((line) => line.includes('request failed'))).toBe(false);
  });

  test('an access token is not a refresh token and the other way round', async () => {
    const s = await start();
    const tokens = await connect(s.port);
    const asRefresh = await raw(s.port, {
      method: 'POST',
      path: '/oauth/token',
      headers: FORM,
      body: form({
        grant_type: 'refresh_token',
        refresh_token: tokens.access_token,
        client_id: tokens.clientId,
      }),
    });
    expect(asRefresh.json()).toMatchObject({ error: 'invalid_grant' });
    expect((await rpc(s.port, tokens.refresh_token, 'tools/list')).status).toBe(401);
  });
});

describe('built-in sign-in: refusing strangers and guesses', () => {
  async function prepared(env: Record<string, string> = {}) {
    const s = await start(env);
    const client = (await register(s.port)).json();
    const params = authorizationParams(client.client_id as string, pkce().challenge);
    return { s, params };
  }

  test('a login that is not allowed never reaches BedBooking, even with its right password', async () => {
    const { s, params } = await prepared({ BEDBOOKING_ALLOWED_USERS: STAFF.login });
    const res = await signIn(s.port, params, OWNER);
    expect(res.status).toBe(401);
    expect(res.body).toContain('Nieprawidłowy login, hasło albo kod');
    expect(s.bb.calls).toEqual([]);
  });

  test('a wrong password is checked once with BedBooking, then refused without asking it again', async () => {
    const { s, params } = await prepared();
    const wrong = { login: OWNER.login, password: 'guess' };
    const first = await signIn(s.port, params, wrong);
    expect(first.status).toBe(401);
    // The same message as for a login that is not allowed: nothing tells the two apart.
    expect(first.body).toContain('Nieprawidłowy login, hasło albo kod');
    expect(first.body).toContain(`value="${OWNER.login}"`);
    expect(first.body).not.toContain('guess');
    expect(s.bb.signIns()).toHaveLength(1);
    expect((await signIn(s.port, params, wrong)).status).toBe(401);
    // BedBooking already refused this password: sending it again would only risk locking the account.
    expect(s.bb.signIns()).toHaveLength(1);
  });

  test(`after ${USER_FAILURES} failures the login is locked, even for the right password`, async () => {
    const { s, params } = await prepared();
    for (let i = 0; i < USER_FAILURES; i++) {
      await signIn(s.port, params, { login: OWNER.login, password: `guess ${i}` });
    }
    const signInsBefore = s.bb.signIns().length;
    const locked = await signIn(s.port, params, OWNER);
    expect(locked.status).toBe(429);
    expect(locked.body).toContain('Zbyt wiele nieudanych prób');
    expect(s.bb.signIns()).toHaveLength(signInsBefore);
    // Other logins still work.
    expect((await signIn(s.port, params, STAFF)).status).toBe(303);
  });

  test('made-up logins cannot lock the allowed users out', async () => {
    const { s, params } = await prepared();
    // More failures than the total limit allows, none of them with a login on the list.
    for (let i = 0; i < TOTAL_FAILURES + 5; i++) {
      const res = await signIn(s.port, params, { login: `stranger${i}@example.com`, password: 'guess' });
      expect(res.status).toBe(401);
    }
    expect(s.bb.calls).toEqual([]);
    expect((await signIn(s.port, params, OWNER)).status).toBe(303);
  });

  test('a made-up login is throttled like an allowed one, so throttling does not reveal the list', async () => {
    const { s, params } = await prepared();
    const stranger = { login: 'stranger@example.com', password: 'guess' };
    for (let i = 0; i < USER_FAILURES; i++) expect((await signIn(s.port, params, stranger)).status).toBe(401);
    expect((await signIn(s.port, params, stranger)).status).toBe(429);
  });

  test('with TOTP required, a missing or wrong code stops the sign-in before BedBooking, and a code works once', async () => {
    const { s, params } = await prepared({ BEDBOOKING_TOTP_REQUIRED: 'true' });
    const page = await raw(s.port, { path: `/oauth/authorize?${form(params)}` });
    expect(page.body).toContain('name="totp"');

    expect((await signIn(s.port, params, OWNER)).status).toBe(401);
    expect((await signIn(s.port, params, OWNER, { totp: '000000' })).status).toBe(401);
    // Another login's code is not this login's code.
    const keys = deriveKeys(Buffer.from(SECRET, 'base64'));
    const staffCode = hotp(keys.totpSecret(STAFF.login), totpCounter(Date.now()));
    expect((await signIn(s.port, params, OWNER, { totp: staffCode })).status).toBe(401);
    expect(s.bb.calls).toEqual([]);

    const code = hotp(keys.totpSecret(OWNER.login), totpCounter(Date.now()));
    expect((await signIn(s.port, params, OWNER, { totp: code })).status).toBe(303);
    expect(s.bb.signIns()).toHaveLength(1);
    // Replaying the same code (e.g. seen over a shoulder) does not work.
    expect((await signIn(s.port, params, OWNER, { totp: code })).status).toBe(401);
  });

  test('a page from another site cannot post the sign-in form', async () => {
    const { s, params } = await prepared();
    const res = await raw(s.port, {
      method: 'POST',
      path: '/oauth/authorize',
      headers: { ...FORM, Origin: 'https://evil.example.com' },
      body: form({ ...params, login: OWNER.login, password: OWNER.password, level: 'read', action: 'allow' }),
    });
    expect(res.status).toBe(403);
    expect(s.bb.calls).toEqual([]);
  });
});

describe('built-in sign-in: malformed and hostile authorization requests', () => {
  test('an unknown client or a redirect it did not register gets an error page, never a redirect', async () => {
    const s = await start();
    const client = (await register(s.port)).json();
    const unknown = await raw(s.port, {
      path: `/oauth/authorize?${form(authorizationParams('bbm_forged.client', pkce().challenge))}`,
    });
    expect(unknown.status).toBe(400);
    expect(unknown.headers.location).toBeUndefined();
    expect(unknown.body).toContain('Nieznana aplikacja');

    const elsewhere = await raw(s.port, {
      path: `/oauth/authorize?${form(
        authorizationParams(client.client_id as string, pkce().challenge, {
          redirect_uri: 'https://claude.ai/other',
        }),
      )}`,
    });
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.headers.location).toBeUndefined();
  });

  test('missing PKCE, plain PKCE or another resource are sent back as OAuth errors', async () => {
    const s = await start();
    const clientId = (await register(s.port)).json().client_id as string;
    const errorFor = async (extra: Record<string, string>) =>
      redirectOf(
        await raw(s.port, {
          path: `/oauth/authorize?${form(authorizationParams(clientId, pkce().challenge, extra))}`,
        }),
      ).searchParams.get('error');
    expect(await errorFor({ code_challenge: '' })).toBe('invalid_request');
    expect(await errorFor({ code_challenge_method: 'plain' })).toBe('invalid_request');
    expect(await errorFor({ resource: 'https://other.example.com/mcp' })).toBe('invalid_target');
    expect(await errorFor({ response_type: 'token' })).toBe('unsupported_response_type');
  });

  test('clients cannot register a redirect to a host that is not allowed', async () => {
    const s = await start();
    const res = await register(s.port, { redirect_uris: ['https://evil.example.com/cb'] });
    expect(res.status).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid_redirect_uri' });
    // Claude Code: loopback redirect, any port.
    expect((await register(s.port, { redirect_uris: ['http://localhost:4567/callback'] })).status).toBe(201);
    // The allowed hosts are configurable.
    const custom = await start({ BEDBOOKING_OAUTH_REDIRECT_HOSTS: 'chat.example.com' });
    expect((await register(custom.port)).status).toBe(400);
    expect((await register(custom.port, { redirect_uris: ['https://chat.example.com/cb'] })).status).toBe(
      201,
    );
  });

  test('the client name is shown escaped', async () => {
    const s = await start();
    const client = (await register(s.port, { client_name: '<img src=x onerror=alert(1)>' })).json();
    const page = await raw(s.port, {
      path: `/oauth/authorize?${form(authorizationParams(client.client_id as string, pkce().challenge, { state: '"><script>' }))}`,
    });
    expect(page.body).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(page.body).not.toContain('<img');
    expect(page.body).not.toContain('"><script>');
    expect(page.body).toContain('value="&quot;&gt;&lt;script&gt;"');
  });
});

describe('built-in sign-in: configuration and the totp command', () => {
  test('without an issuer, the built-in sign-in needs a secret and the allowed logins', async () => {
    const bb = bedbooking();
    const err: string[] = [];
    const env = { BEDBOOKING_PUBLIC_URL: `${PUBLIC}/mcp`, BEDBOOKING_ALLOWED_USERS: OWNER.login };
    expect(await run(['serve'], env, io(bb, [], err))).toBe(EXIT_CONFIG_ERROR);
    expect(err.join('')).toMatch(/BEDBOOKING_SERVER_SECRET is required/);
    expect(await run(['serve'], { ...env, BEDBOOKING_SERVER_SECRET: 'c2hvcnQ=' }, io(bb, [], err))).toBe(
      EXIT_CONFIG_ERROR,
    );
    expect(err.join('')).toMatch(/at least 32 random bytes/);
    expect(
      await run(['serve'], { ...ENV, BEDBOOKING_OAUTH_ISSUER: 'https://auth.example.com' }, io(bb, [], err)),
    ).toBe(EXIT_CONFIG_ERROR);
    expect(err.join('')).toMatch(/only apply to the built-in BedBooking sign-in/);
    expect(servers).toHaveLength(0);
  });

  test('"totp" prints the key the sign-in expects, for allowed logins only', async () => {
    const bb = bedbooking();
    const out: string[] = [];
    const err: string[] = [];
    expect(await run(['totp', 'Owner@Example.com'], ENV, io(bb, out, err))).toBe(EXIT_OK);
    const text = out.join('');
    const uri = new URL(/otpauth:\/\/\S+/.exec(text)?.[0] as string);
    const keys = deriveKeys(Buffer.from(SECRET, 'base64'));
    const expected = keys.totpSecret(OWNER.login);
    // The printed key generates the same codes the server checks.
    const { base32 } = await import('../src/remote/login/totp.js');
    expect(uri.searchParams.get('secret')).toBe(base32(expected));
    expect(text).toContain('Set BEDBOOKING_TOTP_REQUIRED=true');
    expect(bb.calls).toEqual([]);
    expect(servers).toHaveLength(0);

    expect(await run(['totp', 'stranger@example.com'], ENV, io(bb, [], err))).toBe(EXIT_CONFIG_ERROR);
    expect(err.join('')).toMatch(/not in BEDBOOKING_ALLOWED_USERS/);
    expect(await run(['totp'], ENV, io(bb, [], err))).toBe(EXIT_CONFIG_ERROR);
  });
});
