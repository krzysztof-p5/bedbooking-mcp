import { afterEach, describe, expect, test } from 'vitest';
import { SERVER_INFO_TOOL } from '../src/server.js';
import { json, memoryStore, tokenResponse } from './helpers.js';
import { closeServers, HASH, policy, startServer, storedCredentials, TOKEN } from './harness.js';

afterEach(closeServers);

const serverInfo = async (argv: string[] = []) => (await (await startServer({ argv })).info()).parsed;

describe('MCP server', () => {
  test('identifies itself to the client', async () => {
    const { client } = await startServer();
    expect(client.getServerVersion()).toMatchObject({ name: 'bedbooking-mcp', version: '9.9.9-test' });
  });

  test('the info tool is always present and annotated as read-only', async () => {
    const { client } = await startServer({ argv: ['--groups', 'account'] });
    const { tools } = await client.listTools();
    const info = tools.find((tool) => tool.name === SERVER_INFO_TOOL);
    expect(info?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(info?.description).toMatch(/read-only or read-write/);
  });

  test('calling a tool that is not registered fails without reaching BedBooking', async () => {
    const { call, http } = await startServer({
      argv: ['--mode', 'read-write', '--allow-destructive'],
      signIn: false,
    });
    // Even with every access level allowed, a name the server never registered reaches nothing.
    const outcome = await call('bedbooking_rooms_teleport', { id_room: 1, id_calendar: 1 });
    expect(outcome.isError).toBe(true);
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
    });
    expect(info.tools.permittedByPolicy).toBe(34);
    expect(Object.keys(info.groups)).toEqual(Object.keys(policy.groups));
    expect(new Set(Object.values(info.groups))).toEqual(new Set(['read']));
  });

  test('counts as available exactly the API tools the client can list', async () => {
    for (const argv of [
      [],
      ['--groups', 'rooms'],
      ['--groups', 'reservations,prices:ro', '--mode', 'read-write'],
    ]) {
      const { info, toolNames } = await startServer({ argv });
      const apiTools = (await toolNames()).filter((name) => name !== SERVER_INFO_TOOL);
      expect((await info()).parsed.tools.available, argv.join(' ')).toBe(apiTools.length);
    }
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
    const { parsed } = await (await startServer({ store: memoryStore() })).info();
    expect(parsed.authentication.state).toBe('not-configured');
    expect(parsed.authentication.detail).toMatch(/bedbooking-mcp auth login/);
  });

  test('reports configured credentials and their source without contacting BedBooking', async () => {
    const { info, http } = await startServer({ signIn: false });
    expect((await info()).parsed.authentication).toMatchObject({ state: 'configured', source: 'keychain' });
    expect(http.calls).toHaveLength(0);
  });

  test('never reveals the login, the hash or the token', async () => {
    const { info, tokenManager } = await startServer();
    await tokenManager.getToken();
    const { parsed, text } = await info();
    expect(parsed.authentication.state).toBe('signed-in');
    for (const secret of [storedCredentials.username, 'owner', HASH, TOKEN])
      expect(text).not.toContain(secret);
  });

  test('reports a rejected sign-in', async () => {
    const { info, tokenManager } = await startServer({
      signIn: false,
      responders: [json(400, { error: 'invalid_client' })],
    });
    await tokenManager.getToken().catch(() => undefined);
    expect((await info()).parsed.authentication.state).toBe('rejected');
  });

  test('reports broken environment credentials as an error instead of failing the tool', async () => {
    const { info } = await startServer({
      store: memoryStore(),
      env: { BEDBOOKING_USERNAME: 'env@example.com' },
    });
    const { parsed, text } = await info();
    expect(parsed.authentication.state).toBe('error');
    expect(text).not.toContain('env@example.com');
  });

  test('signing in happens lazily: listing tools and reading the status send nothing', async () => {
    const { info, toolNames, http } = await startServer({
      signIn: false,
      responders: [tokenResponse(TOKEN)],
    });
    await toolNames();
    await info();
    expect(http.calls).toHaveLength(0);
  });
});
