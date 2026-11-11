import { describe, expect, test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { TerminalError } from '../src/auth/terminal.js';
import { EXIT_CONFIG_ERROR, EXIT_FAILURE, EXIT_OK, readVersion, run, type CliIo } from '../src/cli.js';
import { fakeFetch, memoryStore } from './helpers.js';

const HASH = '5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8';

function harness(overrides: Partial<CliIo> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const http = fakeFetch();
  let transportsCreated = 0;
  const io: CliIo = {
    out: (text) => void out.push(text),
    err: (text) => void err.push(text),
    createTransport: () => {
      transportsCreated += 1;
      return serverTransport;
    },
    store: memoryStore(),
    fetch: http.fetch,
    prompt: async () => '',
    promptSecret: async () => '',
    readStdin: async () => '',
    ...overrides,
  };
  return { out, err, clientTransport, http, transportsCreated: () => transportsCreated, io };
}

describe('run: server', () => {
  test('a configuration error stops startup, explains itself on stderr and keeps stdout clean', async () => {
    const h = harness();
    const code = await run(['--mode', 'read-only', '--allow-destructive'], {}, h.io);
    expect(code).toBe(EXIT_CONFIG_ERROR);
    expect(h.err.join('')).toMatch(/configuration error: destructive operations require the read-write mode/);
    expect(h.out).toEqual([]);
    expect(h.transportsCreated()).toBe(0);
  });

  test('configuration errors from the environment are fatal too', async () => {
    const h = harness();
    expect(await run([], { BEDBOOKING_GROUPS: 'reservations,typo' }, h.io)).toBe(EXIT_CONFIG_ERROR);
    expect(h.err.join('')).toMatch(/unknown group "typo"/);
    expect(h.transportsCreated()).toBe(0);
  });

  test('starts a working server and writes diagnostics only to stderr', async () => {
    const h = harness();
    const code = await run(['--mode', 'read-write'], {}, h.io);
    expect(code).toBeNull();
    expect(h.out).toEqual([]);
    expect(h.err.join('')).toMatch(/server started.*"mode":"read-write"/);

    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(h.clientTransport);
    expect(client.getServerVersion()?.version).toBe(readVersion());
    await client.close();
  });

  test('starts without credentials, warns how to sign in, and does not contact BedBooking', async () => {
    const h = harness();
    expect(await run([], {}, h.io)).toBeNull();
    expect(h.err.join('')).toMatch(/"state":"not-configured"/);
    expect(h.err.join('')).toMatch(/warn: Run "bedbooking-mcp auth login"/);
    expect(h.http.calls).toHaveLength(0);
  });

  test('logs where credentials come from but never the credentials, and does not sign in at startup', async () => {
    const h = harness({ store: memoryStore({ username: 'owner@example.com', passwordSha1: HASH }) });
    expect(await run([], {}, h.io)).toBeNull();
    const log = h.err.join('');
    expect(log).toMatch(/credentials \{"state":"configured","source":"keychain"\}/);
    expect(log).not.toContain('owner@example.com');
    expect(log).not.toContain(HASH);
    expect(h.http.calls).toHaveLength(0);
  });

  test('--version and --help print to stdout without starting a server', async () => {
    const version = harness();
    expect(await run(['--version'], {}, version.io)).toBe(EXIT_OK);
    expect(version.out.join('').trim()).toBe(readVersion());
    expect(version.transportsCreated()).toBe(0);

    const help = harness();
    expect(await run(['--help'], {}, help.io)).toBe(EXIT_OK);
    expect(help.out.join('')).toContain('--allow-destructive');
    expect(help.out.join('')).toContain('auth login');
    expect(help.transportsCreated()).toBe(0);
  });
});

describe('run: auth', () => {
  test('dispatches to the auth command with the same store and environment, without starting a server', async () => {
    const h = harness({ store: memoryStore({ username: 'owner@example.com', passwordSha1: HASH }) });
    expect(await run(['auth', 'status'], {}, h.io)).toBe(EXIT_OK);
    expect(h.out.join('')).toMatch(/Configured for ow\*\*\*@example\.com/);
    expect(h.transportsCreated()).toBe(0);
  });

  test('without a terminal the password prompt fails with advice instead of hanging or crashing', async () => {
    const h = harness({
      promptSecret: () =>
        Promise.reject(
          new TerminalError('no terminal available to ask for the password; use --password-stdin'),
        ),
    });
    expect(await run(['auth', 'login', '--username', 'owner@example.com'], {}, h.io)).toBe(EXIT_FAILURE);
    expect(h.err.join('')).toMatch(/use --password-stdin/);
    expect(h.http.calls).toHaveLength(0);
  });
});
