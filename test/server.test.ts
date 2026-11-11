import { afterEach, describe, expect, test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Credentials, CredentialStore } from '../src/auth/credentials.js';
import { describeAuthentication } from '../src/auth/status.js';
import { createTokenManager } from '../src/auth/token-manager.js';
import { parseConfig } from '../src/config.js';
import { loadOperationPolicy } from '../src/operation-policy.js';
import { createServer, SERVER_INFO_TOOL, type ServerInfo } from '../src/server.js';
import { captureLogger, fakeFetch, json, memoryStore, tokenResponse, type Responder } from './helpers.js';

const policy = loadOperationPolicy();
const closers: (() => Promise<void>)[] = [];
const HASH = '5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8';
const TOKEN = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const stored: Credentials = { username: 'owner@example.com', passwordSha1: HASH };

interface Setup {
  argv?: string[];
  store?: CredentialStore;
  env?: Record<string, string>;
  responders?: Responder[];
}

/** Starts a real server and a real MCP client joined by an in-memory transport. */
async function connect({ argv = [], store = memoryStore(), env = {}, responders = [] }: Setup = {}) {
  const config = parseConfig({
    argv,
    env: {},
    knownGroups: Object.keys(policy.groups),
    knownTools: policy.operations.map((op) => op.tool),
  });
  const http = fakeFetch(...responders);
  const tokenManager = createTokenManager({
    getCredentials: () => store.get('default'),
    fetch: http.fetch,
    logger: captureLogger().logger,
  });
  const server = createServer({
    config,
    policy,
    version: '9.9.9-test',
    authentication: () => describeAuthentication({ store, env, tokenManager }),
  });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  closers.push(() => client.close());

  const info = async () => {
    const result = await client.callTool({ name: SERVER_INFO_TOOL, arguments: {} });
    expect(result.isError).toBeFalsy();
    const content = result.content as { type: string; text: string }[];
    expect(content).toHaveLength(1);
    return { parsed: JSON.parse(content[0]!.text) as ServerInfo, text: content[0]!.text };
  };
  return { client, info, http, tokenManager };
}

const serverInfo = async (argv: string[] = []) => (await (await connect({ argv })).info()).parsed;

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe('MCP server', () => {
  test('identifies itself to the client', async () => {
    const { client } = await connect();
    expect(client.getServerVersion()).toMatchObject({ name: 'bedbooking-mcp', version: '9.9.9-test' });
  });

  test('exposes no write or destructive tool while nothing is implemented, whatever the mode', async () => {
    for (const argv of [[], ['--mode', 'read-write', '--allow-destructive']]) {
      const { client } = await connect({ argv });
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual([SERVER_INFO_TOOL]);
    }
  });

  test('the info tool is annotated as read-only so clients need not ask for confirmation', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools[0]!.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(tools[0]!.description).toMatch(/read-only or read-write/);
  });

  test('calling an unregistered API tool fails instead of reaching anything', async () => {
    const { client, http } = await connect({
      argv: ['--mode', 'read-write', '--allow-destructive'],
      store: memoryStore(stored),
    });
    const result = await client
      .callTool({ name: 'bedbooking_reservations_delete', arguments: { id_reservation: 1 } })
      .catch((error: unknown) => ({ isError: true, thrown: error }));
    expect(result.isError).toBe(true);
    expect(http.calls).toHaveLength(0);
  });
});

describe('bedbooking_server_info: access', () => {
  test('reports the safe defaults of an unconfigured server', async () => {
    const info = await serverInfo();
    expect(info).toMatchObject({
      version: '9.9.9-test',
      mode: 'read-only',
      allowDestructive: false,
      dryRun: false,
      tools: { available: 0, permittedByPolicy: 34 },
    });
    expect(Object.keys(info.groups)).toEqual(Object.keys(policy.groups));
    expect(new Set(Object.values(info.groups))).toEqual(new Set(['read']));
  });

  test('reflects mode, group restrictions and dry-run', async () => {
    const info = await serverInfo([
      '--mode',
      'read-write',
      '--groups',
      'reservations,prices:ro',
      '--dry-run',
    ]);
    expect(info.mode).toBe('read-write');
    expect(info.dryRun).toBe(true);
    expect(info.groups).toEqual({ reservations: 'write', prices: 'read' });
    // reservations: 4 read + 2 write; prices: 4 read
    expect(info.tools.permittedByPolicy).toBe(10);
  });

  test('shows destructive access only when it was explicitly enabled', async () => {
    const info = await serverInfo(['--mode', 'read-write', '--allow-destructive', '--groups', 'rooms']);
    expect(info.groups).toEqual({ rooms: 'destructive' });
    expect(info.allowDestructive).toBe(true);
  });
});

describe('bedbooking_server_info: authentication', () => {
  test('tells the user how to sign in when nothing is configured', async () => {
    const { parsed } = await (await connect()).info();
    expect(parsed.authentication.state).toBe('not-configured');
    expect(parsed.authentication.detail).toMatch(/bedbooking-mcp auth login/);
  });

  test('reports configured credentials and their source without contacting BedBooking', async () => {
    const { info, http } = await connect({ store: memoryStore(stored) });
    expect((await info()).parsed.authentication).toMatchObject({ state: 'configured', source: 'keychain' });
    expect(http.calls).toHaveLength(0);
  });

  test('never reveals the login, the hash or the token', async () => {
    const { info, tokenManager } = await connect({
      store: memoryStore(stored),
      responders: [tokenResponse(TOKEN)],
    });
    await tokenManager.getToken();
    const { parsed, text } = await info();
    expect(parsed.authentication.state).toBe('signed-in');
    for (const secret of [stored.username, 'owner', HASH, TOKEN]) expect(text).not.toContain(secret);
  });

  test('reports a rejected sign-in', async () => {
    const { info, tokenManager } = await connect({
      store: memoryStore(stored),
      responders: [json(400, { error: 'invalid_client' })],
    });
    await tokenManager.getToken().catch(() => undefined);
    expect((await info()).parsed.authentication.state).toBe('rejected');
  });

  test('reports broken environment credentials as an error instead of failing the tool', async () => {
    const { info } = await connect({ env: { BEDBOOKING_USERNAME: 'env@example.com' } });
    const { parsed, text } = await info();
    expect(parsed.authentication.state).toBe('error');
    expect(text).not.toContain('env@example.com');
  });
});
