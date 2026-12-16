import { request as httpRequest, type Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { createApiClient } from '../src/api/client.js';
import { describeAuthentication } from '../src/auth/status.js';
import { createTokenManager } from '../src/auth/token-manager.js';
import { parseConfig } from '../src/config.js';
import { createTokenVerifier } from '../src/remote/auth.js';
import { parseRemoteConfig } from '../src/remote/config.js';
import {
  boundPort,
  createRequestHandler,
  listen,
  MAX_BODY_BYTES,
  type RequestHandler,
} from '../src/remote/http.js';
import { createServer, SERVER_INFO_TOOL, type ServerInfo } from '../src/server.js';
import { policy, storedCredentials, TOKEN } from './harness.js';
import { captureLogger, fakeFetch, json, memoryStore, tokenResponse, type Responder } from './helpers.js';
import {
  accessToken,
  ISSUER,
  JWKS_URL,
  OWNER,
  routedFetch,
  signingKey,
  type SigningKey,
} from './remote-helpers.js';

let key: SigningKey;
beforeAll(async () => {
  key = await signingKey();
});

const servers: Server[] = [];
const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

interface Setup {
  argv?: string[];
  /** BedBooking API responses after the sign-in. */
  responders?: Responder[];
  env?: Record<string, string>;
}

/**
 * The real request handler, MCP server, API client and token verifier behind a
 * real HTTP listener on 127.0.0.1. Only the identity provider's key set and
 * the BedBooking API are stand-ins.
 */
async function startRemote(setup: Setup = {}) {
  let handler: RequestHandler = async () => {};
  const server = await listen((req, res) => handler(req, res), '127.0.0.1', 0);
  servers.push(server);
  const base = `http://127.0.0.1:${boundPort(server)}`;
  const remote = parseRemoteConfig({
    BEDBOOKING_PUBLIC_URL: `${base}/mcp`,
    BEDBOOKING_OAUTH_ISSUER: ISSUER,
    BEDBOOKING_OAUTH_JWKS_URL: JWKS_URL,
    BEDBOOKING_OAUTH_ALLOWED_SUBJECTS: OWNER,
    ...setup.env,
  });
  const config = parseConfig({
    argv: setup.argv ?? [],
    env: {},
    knownGroups: Object.keys(policy.groups),
    knownTools: policy.operations.map((op) => op.tool),
  });
  const bedbooking = fakeFetch(tokenResponse(TOKEN), ...(setup.responders ?? []));
  const http = routedFetch(() => [key.jwk], bedbooking.fetch);
  const log = captureLogger();
  const store = memoryStore(storedCredentials);
  const tokenManager = createTokenManager({
    getCredentials: () => store.get('default'),
    fetch: http.fetch,
    logger: log.logger,
  });
  handler = createRequestHandler({
    remote,
    config,
    logger: log.logger,
    verifier: createTokenVerifier({
      issuer: remote.issuer,
      audience: remote.audience,
      jwksUrl: (remote.auth.kind === 'external' ? remote.auth.jwksUrl : null) as URL,
      allowedSubjects: remote.auth.kind === 'external' ? remote.auth.allowedSubjects : new Set(),
      accessClaim: remote.auth.kind === 'external' ? remote.auth.accessClaim : 'scope',
      fetch: http.fetch,
    }),
    createMcpServer: (effective, principal) =>
      createServer({
        config: effective,
        policy,
        version: '9.9.9-test',
        api: createApiClient({
          operations: policy.operations,
          config: effective,
          tokenManager,
          fetch: http.fetch,
          logger: log.logger,
        }),
        logger: log.logger,
        authentication: () => describeAuthentication({ store, env: {}, tokenManager }),
        audit: (event) =>
          log.logger.info('audit', { subject: principal.subject, client: principal.clientId, ...event }),
      }),
  });

  const token = (scope = 'bedbooking:read', claims: Record<string, unknown> = {}) =>
    accessToken({ key, audience: `${base}/mcp`, claims: { scope, ...claims } });

  const connect = async (bearer: string) => {
    const client = new Client({ name: 'remote-test', version: '0.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${bearer}` } },
      }),
    );
    clients.push(client);
    return client;
  };

  /** Requests sent to BedBooking proper (not the sign-in, not the identity provider). */
  const apiCalls = () =>
    http.calls.filter(
      (call) => call.url.startsWith('https://api.bed-booking.com') && !call.url.endsWith('/authorize'),
    );

  return { base, port: boundPort(server), token, connect, http, log, apiCalls };
}

interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  json: () => unknown;
}

/** A raw HTTP request; unlike fetch it can set any Host header. */
function raw(
  port: number,
  options: { method?: string; path?: string; headers?: Record<string, string>; body?: string | Buffer } = {},
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: options.method ?? 'POST',
        path: options.path ?? '/mcp',
        headers: { Host: `127.0.0.1:${port}`, ...options.headers },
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

const INITIALIZE = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '0' } },
});
const MCP_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

const toolCall = (name: string, args: Record<string, unknown> = {}) =>
  JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } });

describe('protected resource metadata (RFC 9728)', () => {
  test('is public and names the issuer, the resource and the scopes the server can grant', async () => {
    const remote = await startRemote({ argv: ['--mode', 'read-write'] });
    for (const path of [
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-protected-resource',
    ]) {
      const res = await raw(remote.port, { method: 'GET', path });
      expect(res.status).toBe(200);
      expect(res.json()).toEqual({
        resource: `${remote.base}/mcp`,
        authorization_servers: [ISSUER],
        scopes_supported: ['bedbooking:read', 'bedbooking:write'],
        bearer_methods_supported: ['header'],
        resource_name: 'BedBooking MCP',
      });
    }
  });

  test('a read-only server does not advertise write scopes', async () => {
    const remote = await startRemote();
    const res = await raw(remote.port, { method: 'GET', path: '/.well-known/oauth-protected-resource/mcp' });
    expect((res.json() as { scopes_supported: string[] }).scopes_supported).toEqual(['bedbooking:read']);
  });
});

describe('access level from the permissions claim (WorkOS AuthKit)', () => {
  const PERMISSIONS = { BEDBOOKING_OAUTH_ACCESS_CLAIM: 'permissions' };

  test('advertises no scopes: the provider does not know them and could fail the sign-in', async () => {
    const remote = await startRemote({ argv: ['--mode', 'read-write'], env: PERMISSIONS });
    const metadata = await raw(remote.port, {
      method: 'GET',
      path: '/.well-known/oauth-protected-resource/mcp',
    });
    expect(metadata.json()).toEqual({
      resource: `${remote.base}/mcp`,
      authorization_servers: [ISSUER],
      bearer_methods_supported: ['header'],
      resource_name: 'BedBooking MCP',
    });

    const res = await raw(remote.port, { headers: MCP_HEADERS, body: INITIALIZE });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe(
      `Bearer resource_metadata="${remote.base}/.well-known/oauth-protected-resource/mcp"`,
    );
  });

  test('the permission narrows the tools like a scope does', async () => {
    const remote = await startRemote({
      argv: ['--mode', 'read-write', '--allow-destructive'],
      env: PERMISSIONS,
    });
    const client = await remote.connect(
      await remote.token('openid profile email', { permissions: ['bedbooking:write'] }),
    );
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toContain('bedbooking_amenities_set');
    expect(names).not.toContain('bedbooking_rooms_delete');
  });

  test('no bedbooking permission: 403 access_denied without a step-up challenge', async () => {
    const remote = await startRemote({ env: PERMISSIONS });
    const token = await remote.token('bedbooking:read', { permissions: [] });
    const res = await raw(remote.port, {
      headers: { ...MCP_HEADERS, Authorization: `Bearer ${token}` },
      body: INITIALIZE,
    });
    expect(res.status).toBe(403);
    expect(res.json()).toMatchObject({ error: 'access_denied' });
    expect(res.headers['www-authenticate']).toBeUndefined();
    expect(remote.apiCalls()).toEqual([]);
  });
});

describe('authentication', () => {
  test('without a token: 401 pointing at the metadata, and no work done', async () => {
    const remote = await startRemote();
    const res = await raw(remote.port, { headers: MCP_HEADERS, body: INITIALIZE });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe(
      `Bearer resource_metadata="${remote.base}/.well-known/oauth-protected-resource/mcp", scope="bedbooking:read"`,
    );
    expect(remote.http.calls).toEqual([]);
    expect(remote.log.text()).toMatch(/request rejected.*"status":401/);
  });

  test('a token in the query string is not accepted', async () => {
    const remote = await startRemote();
    const token = await remote.token();
    const res = await raw(remote.port, {
      path: `/mcp?access_token=${token}`,
      headers: MCP_HEADERS,
      body: INITIALIZE,
    });
    expect(res.status).toBe(401);
  });

  test('an invalid token: 401 invalid_token with a description that is safe to quote', async () => {
    const remote = await startRemote();
    const expired = await accessToken({ key, audience: `${remote.base}/mcp`, expiresIn: -120 });
    const res = await raw(remote.port, {
      headers: { ...MCP_HEADERS, Authorization: `Bearer ${expired}` },
      body: INITIALIZE,
    });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toMatch(
      /^Bearer error="invalid_token", error_description="[^"]*expired[^"]*", resource_metadata=/,
    );

    const wrongAudience = await accessToken({ key, audience: 'https://other.example.com/mcp' });
    const res2 = await raw(remote.port, {
      headers: { ...MCP_HEADERS, Authorization: `Bearer ${wrongAudience}` },
      body: INITIALIZE,
    });
    expect(res2.status).toBe(401);
    // The jose message quotes the claim name; the header must stay well-formed.
    expect(res2.headers['www-authenticate']).toMatch(
      /error_description="the access token's 'aud' claim is invalid"/,
    );
    expect(remote.log.text()).not.toContain(expired);
  });

  test('another account of the same provider: 403 and no work done', async () => {
    const remote = await startRemote();
    const token = await accessToken({ key, audience: `${remote.base}/mcp`, subject: 'intruder' });
    const res = await raw(remote.port, {
      headers: { ...MCP_HEADERS, Authorization: `Bearer ${token}` },
      body: INITIALIZE,
    });
    expect(res.status).toBe(403);
    expect(res.json()).toMatchObject({ error: 'access_denied' });
    expect(remote.apiCalls()).toEqual([]);
  });

  test('no bedbooking scope: 403 insufficient_scope naming the scopes to ask for', async () => {
    const remote = await startRemote();
    const token = await remote.token('openid');
    const res = await raw(remote.port, {
      headers: { ...MCP_HEADERS, Authorization: `Bearer ${token}` },
      body: INITIALIZE,
    });
    expect(res.status).toBe(403);
    expect(res.headers['www-authenticate']).toMatch(/error="insufficient_scope".*scope="bedbooking:read"/);
  });
});

describe('request checks', () => {
  test('a foreign Host header is refused before anything else (DNS rebinding)', async () => {
    const remote = await startRemote();
    const token = await remote.token();
    const res = await raw(remote.port, {
      headers: { ...MCP_HEADERS, Host: 'attacker.example', Authorization: `Bearer ${token}` },
      body: INITIALIZE,
    });
    expect(res.status).toBe(403);
    expect(res.json()).toMatchObject({ error_description: 'unexpected Host header' });
    const metadata = await raw(remote.port, {
      method: 'GET',
      path: '/.well-known/oauth-protected-resource',
      headers: { Host: 'attacker.example' },
    });
    expect(metadata.status).toBe(403);
  });

  test('browser requests are refused unless their origin is allowed', async () => {
    const remote = await startRemote({
      env: { BEDBOOKING_HTTP_ALLOWED_ORIGINS: 'https://inspector.example.com' },
    });
    const token = await remote.token();
    const headers = { ...MCP_HEADERS, Authorization: `Bearer ${token}` };

    const evil = await raw(remote.port, {
      headers: { ...headers, Origin: 'https://evil.example.com' },
      body: INITIALIZE,
    });
    expect(evil.status).toBe(403);
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();

    const allowed = await raw(remote.port, {
      headers: { ...headers, Origin: 'https://inspector.example.com' },
      body: INITIALIZE,
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://inspector.example.com');

    const preflight = await raw(remote.port, {
      method: 'OPTIONS',
      headers: { Origin: 'https://inspector.example.com' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-headers']).toMatch(/Authorization/);
  });

  test('stateless: GET and DELETE are 405 for an authenticated client, unknown paths 404', async () => {
    const remote = await startRemote();
    const auth = { Authorization: `Bearer ${await remote.token()}` };
    expect(
      (await raw(remote.port, { method: 'GET', headers: { ...auth, Accept: 'text/event-stream' } })).status,
    ).toBe(405);
    expect((await raw(remote.port, { method: 'DELETE', headers: auth })).status).toBe(405);
    expect((await raw(remote.port, { path: '/other', headers: auth })).status).toBe(404);
  });

  test('the body must be JSON, at most 1 MiB, and well-formed', async () => {
    const remote = await startRemote();
    const auth = { Authorization: `Bearer ${await remote.token()}`, Accept: MCP_HEADERS.Accept };
    expect(
      (await raw(remote.port, { headers: { ...auth, 'Content-Type': 'text/plain' }, body: INITIALIZE }))
        .status,
    ).toBe(415);
    expect(
      (await raw(remote.port, { headers: { ...auth, 'Content-Type': 'application/json' }, body: '{oops' }))
        .status,
    ).toBe(400);
    const huge = Buffer.alloc(MAX_BODY_BYTES + 1, 0x20);
    expect(
      (await raw(remote.port, { headers: { ...auth, 'Content-Type': 'application/json' }, body: huge }))
        .status,
    ).toBe(413);
  });
});

describe('MCP over HTTP', () => {
  // A function: a Response body can be read only once, so each test needs its own.
  const calendars = () => json(200, { messages: [], items: [{ id_calendar: 12, name: 'Kalendarz' }] });

  test('a read token on a read-write server sees only read tools, and the status says read-only', async () => {
    const remote = await startRemote({ argv: ['--mode', 'read-write', '--allow-destructive'] });
    const client = await remote.connect(await remote.token('bedbooking:read'));
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toContain('bedbooking_calendars_list');
    expect(names).not.toContain('bedbooking_amenities_set');
    expect(names).not.toContain('bedbooking_rooms_delete');

    const status = await client.callTool({ name: SERVER_INFO_TOOL, arguments: {} });
    const info = JSON.parse((status.content as { text: string }[])[0]?.text ?? '') as ServerInfo;
    expect(info.mode).toBe('read-only');
    expect(info.allowDestructive).toBe(false);
  });

  test('a write token gets write tools but not destructive ones; a destructive token cannot exceed the server', async () => {
    const remote = await startRemote({ argv: ['--mode', 'read-write'] });
    const writer = await remote.connect(await remote.token('bedbooking:write'));
    const writeNames = (await writer.listTools()).tools.map((tool) => tool.name);
    expect(writeNames).toContain('bedbooking_amenities_set');
    expect(writeNames).not.toContain('bedbooking_rooms_delete');

    // The server does not allow destructive operations, so the scope cannot unlock them.
    const destroyer = await remote.connect(await remote.token('bedbooking:destructive'));
    expect((await destroyer.listTools()).tools.map((tool) => tool.name)).not.toContain(
      'bedbooking_rooms_delete',
    );
  });

  test('a write tool called directly with a read token is refused and nothing reaches BedBooking', async () => {
    const remote = await startRemote({ argv: ['--mode', 'read-write', '--allow-destructive'] });
    const token = await remote.token('bedbooking:read');
    const res = await raw(remote.port, {
      headers: { ...MCP_HEADERS, Authorization: `Bearer ${token}` },
      body: toolCall('bedbooking_rooms_delete', { id_calendar: 12, id_room: 7 }),
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatch(/not found/i);
    expect(remote.apiCalls()).toEqual([]);
  });

  test('tool calls reach BedBooking with the server credentials, never the client token', async () => {
    const remote = await startRemote({ responders: [calendars()] });
    const mcpToken = await remote.token();
    const client = await remote.connect(mcpToken);
    const result = await client.callTool({ name: 'bedbooking_calendars_list', arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result.content)).toContain('Kalendarz');

    const [call] = remote.apiCalls();
    expect(call?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    const bedbookingTraffic = remote.http.calls.filter((c) =>
      c.url.startsWith('https://api.bed-booking.com'),
    );
    expect(JSON.stringify(bedbookingTraffic)).not.toContain(mcpToken);
  });

  test('every tool call is audited with who, which client, what and the outcome — without arguments or data', async () => {
    const remote = await startRemote({
      responders: [calendars(), json(500, { messages: ['boom'] }), json(500, { messages: ['boom'] })],
    });
    const client = await remote.connect(await remote.token('bedbooking:read', { client_id: 'phone' }));
    await client.callTool({ name: 'bedbooking_calendars_list', arguments: {} });
    await client.callTool({ name: 'bedbooking_calendars_get', arguments: { id_calendar: 12 } });

    const audit = remote.log.lines.filter((line) => line.includes('audit'));
    expect(audit).toHaveLength(2);
    expect(audit[0]).toContain(
      `{"subject":"${OWNER}","client":"phone","tool":"bedbooking_calendars_list","access":"read","outcome":"ok"}`,
    );
    expect(audit[1]).toMatch(/"tool":"bedbooking_calendars_get".*"outcome":"error"/);
    expect(audit.join('')).not.toContain('Kalendarz');
    expect(audit.join('')).not.toContain('"id_calendar"');
  });
});
