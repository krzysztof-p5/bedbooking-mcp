import { afterEach, describe, expect, test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { TerminalError } from '../src/auth/terminal.js';
import { EXIT_CONFIG_ERROR, EXIT_FAILURE, EXIT_OK, readVersion, run, type CliIo } from '../src/cli.js';
import { EnvFileError, type EnvFile } from '../src/env-file.js';
import type { Server } from 'node:http';
import { request as httpRequest } from 'node:http';
import { boundPort } from '../src/remote/http.js';
import { fakeFetch, json, memoryStore } from './helpers.js';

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
    // Hermetic by default: never read a real ~/.config/bedbooking-mcp/.env.
    loadEnvFile: () => null,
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
    expect(help.out.join('')).toContain('bedbooking-mcp serve');
    expect(help.out.join('')).toContain('BEDBOOKING_OAUTH_ALLOWED_SUBJECTS');
    expect(help.transportsCreated()).toBe(0);
  });
});

describe('run: serve', () => {
  const REMOTE = {
    BEDBOOKING_PUBLIC_URL: 'https://mcp.example.com/mcp',
    BEDBOOKING_OAUTH_ISSUER: 'https://auth.example.com',
    BEDBOOKING_OAUTH_ALLOWED_SUBJECTS: 'owner-1',
    BEDBOOKING_HTTP_PORT: '0',
  };
  const started: Server[] = [];
  afterEach(async () => {
    await Promise.all(started.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
  });
  const serveHarness = (...responses: Response[]) => {
    const http = fakeFetch(...responses);
    const h = harness({ fetch: http.fetch, onHttpServer: (server) => void started.push(server) });
    return { ...h, http };
  };

  test('missing remote settings stop startup before anything listens', async () => {
    const h = serveHarness();
    expect(await run(['serve'], { BEDBOOKING_PUBLIC_URL: REMOTE.BEDBOOKING_PUBLIC_URL }, h.io)).toBe(
      EXIT_CONFIG_ERROR,
    );
    // Without an external identity provider "serve" uses the built-in sign-in, which needs its own settings.
    expect(h.err.join('')).toMatch(/configuration error: BEDBOOKING_ALLOWED_USERS .* is required/);
    expect(started).toHaveLength(0);
    expect(h.http.calls).toHaveLength(0);
  });

  test('the remote settings are not required without "serve"', async () => {
    const h = serveHarness();
    expect(await run([], {}, h.io)).toBeNull();
    expect(h.transportsCreated()).toBe(1);
    expect(started).toHaveLength(0);
  });

  test('issuer metadata naming another issuer stops startup', async () => {
    const h = serveHarness(
      json(200, { issuer: 'https://evil.example.com', jwks_uri: 'https://evil.example.com/k' }),
    );
    expect(await run(['serve'], REMOTE, h.io)).toBe(EXIT_CONFIG_ERROR);
    expect(h.err.join('')).toMatch(/configuration error: .*names issuer "https:\/\/evil\.example\.com"/);
    expect(started).toHaveLength(0);
  });

  test('discovers the key set, listens over HTTP instead of stdio and serves the resource metadata', async () => {
    const h = serveHarness(
      json(200, { issuer: 'https://auth.example.com', jwks_uri: 'https://auth.example.com/jwks' }),
    );
    expect(await run(['serve', '--mode', 'read-write'], REMOTE, h.io)).toBeNull();
    expect(h.transportsCreated()).toBe(0);
    expect(h.out).toEqual([]);
    expect(h.http.calls.map((call) => call.url)).toEqual([
      'https://auth.example.com/.well-known/oauth-authorization-server',
    ]);
    expect(started).toHaveLength(1);
    const port = boundPort(started[0] as Server);
    expect(h.err.join('')).toContain(
      `remote server started {"host":"127.0.0.1","port":${port},"publicUrl":"https://mcp.example.com/mcp"`,
    );

    const body = await new Promise<string>((resolve, reject) => {
      httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: '/.well-known/oauth-protected-resource/mcp',
          headers: { Host: 'mcp.example.com' },
        },
        (res) => {
          let text = '';
          res.on('data', (chunk: Buffer) => (text += chunk.toString()));
          res.on('end', () => resolve(text));
        },
      )
        .on('error', reject)
        .end();
    });
    expect(JSON.parse(body)).toMatchObject({
      resource: 'https://mcp.example.com/mcp',
      authorization_servers: ['https://auth.example.com'],
      scopes_supported: ['bedbooking:read', 'bedbooking:write'],
    });
  });

  test('an explicit JWKS address skips discovery, and serve takes the usual mode options', async () => {
    const h = serveHarness();
    const env = { ...REMOTE, BEDBOOKING_OAUTH_JWKS_URL: 'https://auth.example.com/jwks' };
    expect(await run(['serve', '--mode', 'read-only', '--allow-destructive'], env, h.io)).toBe(
      EXIT_CONFIG_ERROR,
    );
    expect(await run(['serve'], env, h.io)).toBeNull();
    expect(h.http.calls).toHaveLength(0);
    expect(started).toHaveLength(1);
  });
});

describe('run: env file', () => {
  const file = (values: Record<string, string>) => {
    const requests: { path: string; explicit: boolean }[] = [];
    const loadEnvFile = (request: { path: string; explicit: boolean }): EnvFile => {
      requests.push(request);
      return { path: request.path, values };
    };
    return { requests, loadEnvFile };
  };

  test('an explicit --config-file is read, taken out of the options, and feeds credentials and settings', async () => {
    const f = file({
      BEDBOOKING_USERNAME: 'file@example.com',
      BEDBOOKING_PASSWORD_SHA1: HASH,
      BEDBOOKING_MODE: 'read-write',
    });
    const h = harness({ loadEnvFile: f.loadEnvFile });
    expect(await run(['--config-file', '/srv/bb.env', '--dry-run'], {}, h.io)).toBeNull();
    expect(f.requests).toEqual([{ path: '/srv/bb.env', explicit: true }]);
    const log = h.err.join('');
    expect(log).toMatch(/"mode":"read-write"/);
    expect(log).toMatch(/"dryRun":true/);
    expect(log).toMatch(
      /env file loaded \{"path":"\/srv\/bb\.env","keys":\["BEDBOOKING_USERNAME","BEDBOOKING_PASSWORD_SHA1","BEDBOOKING_MODE"\]\}/,
    );
    expect(log).toMatch(/credentials \{"state":"configured","source":"env-file"\}/);
    expect(log).not.toContain('file@example.com');
    expect(log).not.toContain(HASH);
  });

  test('without --config-file the default location is tried, and a missing file there is fine', async () => {
    const requests: { explicit: boolean }[] = [];
    const h = harness({
      loadEnvFile: (request) => {
        requests.push(request);
        return null;
      },
    });
    expect(await run([], { XDG_CONFIG_HOME: '/cfg' }, h.io)).toBeNull();
    expect(requests).toEqual(
      process.platform === 'win32'
        ? []
        : [{ path: expect.stringContaining('bedbooking-mcp'), explicit: false }],
    );
  });

  test('process variables win over the file', async () => {
    const h = harness({ loadEnvFile: file({ BEDBOOKING_MODE: 'read-write' }).loadEnvFile });
    expect(await run(['--config-file', '/x'], { BEDBOOKING_MODE: 'read-only' }, h.io)).toBeNull();
    expect(h.err.join('')).toMatch(/"mode":"read-only"/);
  });

  test('a bad setting in the file stops startup like one in the environment', async () => {
    const h = harness({ loadEnvFile: file({ BEDBOOKING_GROUPS: 'reservations,typo' }).loadEnvFile });
    expect(await run(['--config-file', '/x'], {}, h.io)).toBe(EXIT_CONFIG_ERROR);
    expect(h.err.join('')).toMatch(/unknown group "typo"/);
    expect(h.transportsCreated()).toBe(0);
  });

  test('an unusable env file stops startup and auth commands with a configuration error', async () => {
    for (const argv of [[], ['auth', 'status']]) {
      const h = harness({
        loadEnvFile: () => {
          throw new EnvFileError('env file /x can be read by other users; restrict it with: chmod 600 /x');
        },
      });
      expect(await run([...argv, '--config-file', '/x'], {}, h.io)).toBe(EXIT_CONFIG_ERROR);
      expect(h.err.join('')).toMatch(/configuration error: env file \/x can be read by other users/);
      expect(h.out).toEqual([]);
      expect(h.transportsCreated()).toBe(0);
    }
  });

  test('--env-file is not ours (Node.js would load it unchecked), so it is refused, not read', async () => {
    const paths: string[] = [];
    const h = harness({
      loadEnvFile: ({ path }) => {
        paths.push(path);
        return null;
      },
    });
    expect(await run(['--env-file', '/x'], {}, h.io)).toBe(EXIT_CONFIG_ERROR);
    expect(h.err.join('')).toMatch(/configuration error: .*env-file/);
    expect(h.transportsCreated()).toBe(0);
    expect(paths).not.toContain('/x');
  });

  test('--config-file without a path is a configuration error', async () => {
    const h = harness();
    expect(await run(['--config-file'], {}, h.io)).toBe(EXIT_CONFIG_ERROR);
    expect(h.err.join('')).toMatch(/--config-file needs a path/);
  });

  test('auth status sees credentials from the env file', async () => {
    const h = harness({
      loadEnvFile: file({ BEDBOOKING_USERNAME: 'file@example.com', BEDBOOKING_PASSWORD_SHA1: HASH })
        .loadEnvFile,
    });
    expect(await run(['auth', 'status', '--config-file', '/x'], {}, h.io)).toBe(EXIT_OK);
    expect(h.out.join('')).toMatch(/fi\*\*\*@example\.com \(source: env file\)/);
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
