import { describe, expect, test } from 'vitest';
import { runAuth, type AuthCliIo } from '../src/auth/cli.js';
import { CredentialError, type Credentials } from '../src/auth/credentials.js';
import { fakeFetch, json, memoryStore, tokenResponse, type Responder } from './helpers.js';

const PASSWORD = 'correct horse battery staple';
const PASSWORD_SHA1 = 'abf7aad6438836dbe526aa231abde2d0eef74d42'; // printf '%s' "$PASSWORD" | sha1sum
const TOKEN = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const existing: Credentials = { username: 'old@example.com', passwordSha1: 'c'.repeat(40) };

function harness(
  options: {
    responders?: Responder[];
    initial?: Credentials;
    answers?: string[];
    secret?: string;
    stdin?: string;
    env?: Record<string, string>;
    fileEnv?: Record<string, string>;
  } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const questions: string[] = [];
  const answers = [...(options.answers ?? [])];
  const store = memoryStore(options.initial);
  const http = fakeFetch(...(options.responders ?? []));
  const io: AuthCliIo = {
    out: (text) => void out.push(text),
    err: (text) => void err.push(text),
    env: options.env ?? {},
    fileEnv: options.fileEnv,
    store,
    fetch: http.fetch,
    prompt: async (question) => {
      questions.push(question);
      return answers.shift() ?? '';
    },
    promptSecret: async (question) => {
      questions.push(question);
      return options.secret ?? '';
    },
    readStdin: async () => options.stdin ?? '',
  };
  const everything = () => [...out, ...err, ...questions].join('');
  return { io, out, err, questions, store, http, everything };
}

describe('auth login', () => {
  test('without a usable credential store it fails before asking for the password or contacting BedBooking', async () => {
    const h = harness({ answers: ['owner@example.com'], secret: PASSWORD });
    h.io.store = {
      ...h.io.store,
      probe: () => {
        throw new CredentialError(
          'the system credential store is unavailable: no Secret Service; use an env file',
        );
      },
    };
    expect(await runAuth(['login'], h.io)).toBe(1);
    expect(h.err.join('')).toMatch(/no Secret Service; use an env file/);
    expect(h.questions).toEqual([]);
    expect(h.http.calls).toHaveLength(0);
  });

  test('verifies with BedBooking, then stores the login and the password hash only', async () => {
    const h = harness({
      responders: [tokenResponse(TOKEN)],
      answers: ['owner@example.com'],
      secret: PASSWORD,
    });
    expect(await runAuth(['login'], h.io)).toBe(0);

    expect(h.store.saved()).toEqual({ username: 'owner@example.com', passwordSha1: PASSWORD_SHA1 });
    expect(h.http.calls).toHaveLength(1);
    expect(h.http.calls[0]!.headers.Authorization).toBe(
      `Basic ${Buffer.from(`owner@example.com:${PASSWORD_SHA1}`).toString('base64')}`,
    );
    expect(h.out.join('')).toMatch(/Signed in as ow\*\*\*@example\.com/);
  });

  test('prints neither the password, its hash, the token nor the full login', async () => {
    const h = harness({
      responders: [tokenResponse(TOKEN)],
      answers: ['owner@example.com'],
      secret: PASSWORD,
    });
    await runAuth(['login'], h.io);
    for (const secret of [PASSWORD, PASSWORD_SHA1, TOKEN, 'owner@example.com']) {
      expect(h.everything()).not.toContain(secret);
    }
  });

  test('a rejected password saves nothing and keeps previously stored credentials', async () => {
    const h = harness({
      responders: [json(400, { error: 'invalid_client' })],
      initial: existing,
      answers: ['owner@example.com'],
      secret: 'wrong',
    });
    expect(await runAuth(['login'], h.io)).toBe(1);
    expect(h.store.saved()).toEqual(existing);
    expect(h.err.join('')).toMatch(/rejected the login or password[\s\S]*Nothing was saved/);
  });

  test('an unreachable API saves nothing', async () => {
    const h = harness({
      responders: [new TypeError('fetch failed')],
      answers: ['owner@example.com'],
      secret: PASSWORD,
    });
    expect(await runAuth(['login'], h.io)).toBe(1);
    expect(h.store.saved()).toBeNull();
    expect(h.err.join('')).toMatch(/could not reach BedBooking/);
  });

  test('--username and --password-stdin allow non-interactive use without asking anything', async () => {
    const h = harness({ responders: [tokenResponse(TOKEN)], stdin: `${PASSWORD}\r\n` });
    expect(await runAuth(['login', '--username', 'owner@example.com', '--password-stdin'], h.io)).toBe(0);
    expect(h.questions).toEqual([]);
    expect(h.store.saved()?.passwordSha1).toBe(PASSWORD_SHA1);
  });

  test('only the final line break of piped input is removed; inner and leading spaces are part of the password', async () => {
    const h = harness({ responders: [tokenResponse(TOKEN)], stdin: `  ${PASSWORD} \n` });
    await runAuth(['login', '--username', 'owner@example.com', '--password-stdin'], h.io);
    expect(h.store.saved()?.passwordSha1).not.toBe(PASSWORD_SHA1);
  });

  test.each([
    ['empty login', { answers: [' '], secret: PASSWORD }],
    ['empty password', { answers: ['owner@example.com'], secret: '' }],
  ])('%s is refused before contacting BedBooking', async (_name, options) => {
    const h = harness(options);
    expect(await runAuth(['login'], h.io)).toBe(1);
    expect(h.http.calls).toHaveLength(0);
    expect(h.store.saved()).toBeNull();
  });

  test('there is no way to pass the password as an argument', async () => {
    const h = harness();
    expect(await runAuth(['login', '--username', 'owner@example.com', '--password', PASSWORD], h.io)).toBe(2);
    expect(h.http.calls).toHaveLength(0);
    expect(h.store.saved()).toBeNull();
  });
});

describe('auth status', () => {
  test('reports missing configuration with a non-zero exit code', async () => {
    const h = harness();
    expect(await runAuth(['status'], h.io)).toBe(1);
    expect(h.out.join('')).toMatch(/Not configured/);
  });

  test('shows the source and a masked login, without contacting BedBooking', async () => {
    const h = harness({ initial: { username: 'owner@example.com', passwordSha1: PASSWORD_SHA1 } });
    expect(await runAuth(['status'], h.io)).toBe(0);
    expect(h.out.join('')).toBe('Configured for ow***@example.com (source: system credential store).\n');
    expect(h.everything()).not.toContain(PASSWORD_SHA1);
    expect(h.http.calls).toHaveLength(0);
  });

  test('names the environment as the source when that is where credentials come from', async () => {
    const h = harness({ env: { BEDBOOKING_USERNAME: 'env@example.com', BEDBOOKING_PASSWORD: PASSWORD } });
    expect(await runAuth(['status'], h.io)).toBe(0);
    expect(h.out.join('')).toMatch(/en\*\*\*@example\.com \(source: environment variables\)/);
    expect(h.everything()).not.toContain(PASSWORD);
  });

  test('names the env file as the source when that is where credentials come from', async () => {
    const h = harness({
      fileEnv: { BEDBOOKING_USERNAME: 'file@example.com', BEDBOOKING_PASSWORD_SHA1: PASSWORD_SHA1 },
    });
    expect(await runAuth(['status'], h.io)).toBe(0);
    expect(h.out.join('')).toBe('Configured for fi***@example.com (source: env file).\n');
    expect(h.everything()).not.toContain(PASSWORD_SHA1);
  });

  test('a credential problem is an error message, not a crash', async () => {
    const h = harness({ env: { BEDBOOKING_USERNAME: 'env@example.com' } });
    expect(await runAuth(['status'], h.io)).toBe(1);
    expect(h.err.join('')).toMatch(/BEDBOOKING_USERNAME is set but neither/);
  });
});

describe('auth logout', () => {
  test('removes stored credentials', async () => {
    const h = harness({ initial: existing });
    expect(await runAuth(['logout'], h.io)).toBe(0);
    expect(h.store.saved()).toBeNull();
    expect(h.out.join('')).toMatch(/removed/);
  });

  test('says so when there was nothing to remove, and warns about environment credentials', async () => {
    const h = harness({ env: { BEDBOOKING_USERNAME: 'env@example.com', BEDBOOKING_PASSWORD: 'x' } });
    expect(await runAuth(['logout'], h.io)).toBe(0);
    expect(h.out.join('')).toMatch(/No credentials were stored[\s\S]*BEDBOOKING_USERNAME is still set/);
  });

  test('warns that credentials in the env file remain in use', async () => {
    const h = harness({
      initial: existing,
      fileEnv: { BEDBOOKING_USERNAME: 'file@example.com', BEDBOOKING_PASSWORD_SHA1: PASSWORD_SHA1 },
    });
    expect(await runAuth(['logout'], h.io)).toBe(0);
    expect(h.out.join('')).toMatch(/removed[\s\S]*still set in the env file/);
  });

  test('a failing credential store is reported cleanly', async () => {
    const h = harness();
    h.io.store = {
      ...h.io.store,
      delete: () => {
        throw new CredentialError('the system credential store failed: access denied');
      },
    };
    expect(await runAuth(['logout'], h.io)).toBe(1);
    expect(h.err.join('')).toMatch(/access denied/);
  });
});

test('an unknown subcommand prints usage and touches nothing', async () => {
  const h = harness({ initial: existing });
  expect(await runAuth(['wipe'], h.io)).toBe(2);
  expect(h.err.join('')).toMatch(/Usage:/);
  expect(h.store.saved()).toEqual(existing);
});
