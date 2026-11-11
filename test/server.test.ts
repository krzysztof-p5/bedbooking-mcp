import { afterEach, describe, expect, test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { parseConfig } from '../src/config.js';
import { loadOperationPolicy } from '../src/operation-policy.js';
import { createServer, SERVER_INFO_TOOL, type ServerInfo } from '../src/server.js';

const policy = loadOperationPolicy();
const closers: (() => Promise<void>)[] = [];

/** Starts a real server and a real MCP client joined by an in-memory transport. */
async function connect(argv: string[] = []) {
  const config = parseConfig({
    argv,
    env: {},
    knownGroups: Object.keys(policy.groups),
    knownTools: policy.operations.map((op) => op.tool),
  });
  const server = createServer({ config, policy, version: '9.9.9-test' });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  closers.push(() => client.close());
  return client;
}

async function serverInfo(argv: string[] = []): Promise<ServerInfo> {
  const client = await connect(argv);
  const result = await client.callTool({ name: SERVER_INFO_TOOL, arguments: {} });
  expect(result.isError).toBeFalsy();
  const content = result.content as { type: string; text: string }[];
  expect(content).toHaveLength(1);
  return JSON.parse(content[0]!.text) as ServerInfo;
}

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe('MCP server', () => {
  test('identifies itself to the client', async () => {
    const client = await connect();
    expect(client.getServerVersion()).toMatchObject({ name: 'bedbooking-mcp', version: '9.9.9-test' });
  });

  test('exposes no write or destructive tool while nothing is implemented, whatever the mode', async () => {
    for (const argv of [[], ['--mode', 'read-write', '--allow-destructive']]) {
      const client = await connect(argv);
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual([SERVER_INFO_TOOL]);
    }
  });

  test('the info tool is annotated as read-only so clients need not ask for confirmation', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools[0]!.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(tools[0]!.description).toMatch(/read-only or read-write/);
  });
});

describe('bedbooking_server_info', () => {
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

  test('says plainly that signing in is not available yet', async () => {
    const info = await serverInfo();
    expect(info.authentication.state).toBe('not-implemented');
  });

  test('calling an unregistered API tool fails instead of reaching anything', async () => {
    const client = await connect(['--mode', 'read-write', '--allow-destructive']);
    const result = await client
      .callTool({ name: 'bedbooking_reservations_delete', arguments: { id_reservation: 1 } })
      .catch((error: unknown) => ({ isError: true, thrown: error }));
    expect(result.isError).toBe(true);
  });
});
