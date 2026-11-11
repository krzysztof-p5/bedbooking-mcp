import { describe, expect, test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { EXIT_CONFIG_ERROR, EXIT_FAILURE, EXIT_OK, readVersion, run } from '../src/cli.js';

function harness() {
  const out: string[] = [];
  const err: string[] = [];
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  let transportsCreated = 0;
  return {
    out,
    err,
    clientTransport,
    transportsCreated: () => transportsCreated,
    io: {
      out: (text: string) => void out.push(text),
      err: (text: string) => void err.push(text),
      createTransport: () => {
        transportsCreated += 1;
        return serverTransport;
      },
    },
  };
}

describe('run', () => {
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

  test('--version and --help print to stdout without starting a server', async () => {
    const version = harness();
    expect(await run(['--version'], {}, version.io)).toBe(EXIT_OK);
    expect(version.out.join('').trim()).toBe(readVersion());
    expect(version.transportsCreated()).toBe(0);

    const help = harness();
    expect(await run(['--help'], {}, help.io)).toBe(EXIT_OK);
    expect(help.out.join('')).toContain('--allow-destructive');
    expect(help.transportsCreated()).toBe(0);
  });

  test('the auth command reports that it is not implemented rather than starting a server', async () => {
    const h = harness();
    expect(await run(['auth', 'login'], {}, h.io)).toBe(EXIT_FAILURE);
    expect(h.err.join('')).toMatch(/not implemented/);
    expect(h.transportsCreated()).toBe(0);
  });
});
