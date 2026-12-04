import { chmodSync, mkdtempSync, rmSync, writeFileSync, type Stats } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  defaultEnvFilePath,
  EnvFileError,
  extractEnvFileArg,
  loadEnvFile,
  mergeEnv,
  type EnvFileFs,
} from '../src/env-file.js';

const HASH = '5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8';
const PATH = '/home/jan/.config/bedbooking-mcp/.env';

/** A one-file file system: the file has the given content, mode and owner; the process runs as uid 1000. */
function fakeFs(
  content: string,
  { mode = 0o600, uid = 1000, isFile = true, processUid = 1000 as number | null } = {},
): EnvFileFs {
  return {
    stat: (path) => {
      if (path !== PATH) throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
      return { mode: 0o100000 | mode, uid, isFile: () => isFile } as unknown as Stats;
    },
    read: () => content,
    uid: () => processUid ?? undefined,
  };
}

const load = (content: string, options?: Parameters<typeof fakeFs>[1]) =>
  loadEnvFile({ path: PATH, explicit: true }, fakeFs(content, options));

describe('defaultEnvFilePath', () => {
  test('follows XDG_CONFIG_HOME, falling back to ~/.config', () => {
    expect(defaultEnvFilePath({ XDG_CONFIG_HOME: '/cfg' }, 'linux', '/home/jan')).toBe(
      join('/cfg', 'bedbooking-mcp', '.env'),
    );
    expect(defaultEnvFilePath({}, 'linux', '/home/jan')).toBe(
      join('/home/jan', '.config', 'bedbooking-mcp', '.env'),
    );
    expect(defaultEnvFilePath({ XDG_CONFIG_HOME: '  ' }, 'darwin', '/Users/jan')).toBe(
      join('/Users/jan', '.config', 'bedbooking-mcp', '.env'),
    );
  });

  test('has no default on Windows, where the credential store is always available', () => {
    expect(defaultEnvFilePath({ XDG_CONFIG_HOME: 'C:\\cfg' }, 'win32', 'C:\\Users\\jan')).toBeNull();
  });
});

describe('extractEnvFileArg', () => {
  test('takes the path out of the arguments in both spellings', () => {
    expect(extractEnvFileArg(['--mode', 'read-only', '--config-file', '/a/.env', '--dry-run'])).toEqual({
      path: '/a/.env',
      rest: ['--mode', 'read-only', '--dry-run'],
    });
    expect(extractEnvFileArg(['auth', 'status', '--config-file=/b/.env'])).toEqual({
      path: '/b/.env',
      rest: ['auth', 'status'],
    });
    expect(extractEnvFileArg(['--groups', 'rooms'])).toEqual({
      path: undefined,
      rest: ['--groups', 'rooms'],
    });
  });

  test.each([
    [['--config-file']],
    [['--config-file', '--dry-run']],
    [['--config-file=']],
    [['--config-file', '']],
  ])('refuses a missing path: %j', (argv) => {
    expect(() => extractEnvFileArg(argv)).toThrow(EnvFileError);
  });
});

describe('loadEnvFile', () => {
  test('reads credentials and server options, with quotes and comments', () => {
    const file = load(
      [
        '# BedBooking',
        'BEDBOOKING_USERNAME=owner@example.com',
        `BEDBOOKING_PASSWORD_SHA1="${HASH}"`,
        "BEDBOOKING_GROUPS='reservations,rooms'",
        'BEDBOOKING_DRY_RUN=true',
        '',
      ].join('\n'),
    );
    expect(file).toEqual({
      path: PATH,
      values: {
        BEDBOOKING_USERNAME: 'owner@example.com',
        BEDBOOKING_PASSWORD_SHA1: HASH,
        BEDBOOKING_GROUPS: 'reservations,rooms',
        BEDBOOKING_DRY_RUN: 'true',
      },
    });
  });

  test('an absent default file is not an error, an absent explicit one is', () => {
    const fs = fakeFs('');
    expect(loadEnvFile({ path: '/elsewhere/.env', explicit: false }, fs)).toBeNull();
    expect(() => loadEnvFile({ path: '/elsewhere/.env', explicit: true }, fs)).toThrow(/does not exist/);
  });

  test('an unreadable default file is still an error, not silently skipped', () => {
    const fs: EnvFileFs = {
      ...fakeFs(''),
      stat: () => {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      },
    };
    expect(() => loadEnvFile({ path: PATH, explicit: false }, fs)).toThrow(/cannot read env file/);
  });

  test.each([0o644, 0o640, 0o604, 0o660, 0o666])(
    'refuses a file other users can read or write (mode %o)',
    (mode) => {
      expect(() => load(`BEDBOOKING_PASSWORD_SHA1=${HASH}`, { mode })).toThrow(/chmod 600/);
    },
  );

  test('accepts owner-only modes', () => {
    expect(load('BEDBOOKING_MODE=read-only', { mode: 0o400 })?.values).toEqual({
      BEDBOOKING_MODE: 'read-only',
    });
    expect(load('BEDBOOKING_MODE=read-only', { mode: 0o600 })?.values).toEqual({
      BEDBOOKING_MODE: 'read-only',
    });
  });

  test('refuses a file that belongs to someone else', () => {
    expect(() => load('BEDBOOKING_MODE=read-only', { uid: 0 })).toThrow(/must belong to the current user/);
  });

  test('skips the ownership and mode checks where there are no POSIX modes (Windows)', () => {
    expect(load('BEDBOOKING_MODE=read-only', { mode: 0o666, uid: 0, processUid: null })?.values).toEqual({
      BEDBOOKING_MODE: 'read-only',
    });
  });

  test('refuses a directory', () => {
    expect(() => load('', { isFile: false })).toThrow(/not a regular file/);
  });

  test('refuses the plain password and does not echo it', () => {
    try {
      load('BEDBOOKING_USERNAME=owner@example.com\nBEDBOOKING_PASSWORD=hunter2-plain');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvFileError);
      expect((error as Error).message).toMatch(/BEDBOOKING_PASSWORD_SHA1/);
      expect((error as Error).message).not.toContain('hunter2');
    }
  });

  test('accepts the remote server settings', () => {
    const file = load(
      [
        'BEDBOOKING_PUBLIC_URL=https://mcp.example.com/mcp',
        'BEDBOOKING_OAUTH_ISSUER=https://auth.example.com',
        'BEDBOOKING_OAUTH_ALLOWED_SUBJECTS=owner-1',
        'BEDBOOKING_HTTP_PORT=9000',
      ].join('\n'),
    );
    expect(file?.values).toMatchObject({
      BEDBOOKING_OAUTH_ALLOWED_SUBJECTS: 'owner-1',
      BEDBOOKING_HTTP_PORT: '9000',
    });
    expect(() => load('BEDBOOKING_OAUTH_ISUER=https://auth.example.com')).toThrow(/unknown key/);
  });

  test('refuses unknown keys, so a typo does not leave a setting at its default', () => {
    expect(() => load('BEDBOOKING_GRUOPS=rooms')).toThrow(/unknown key "BEDBOOKING_GRUOPS"/);
    expect(() => load('NODE_OPTIONS=--require /tmp/x.js')).toThrow(/unknown key "NODE_OPTIONS"/);
  });

  describe('on the real file system', () => {
    let dir: string | undefined;
    afterEach(() => {
      if (dir) rmSync(dir, { recursive: true, force: true });
      dir = undefined;
    });

    test.skipIf(process.platform === 'win32')('checks the actual mode of the file', () => {
      dir = mkdtempSync(join(tmpdir(), 'bedbooking-env-'));
      const path = join(dir, '.env');
      writeFileSync(path, 'BEDBOOKING_MODE=read-only\n');
      chmodSync(path, 0o644); // explicit, so a strict umask does not decide the outcome
      expect(() => loadEnvFile({ path, explicit: true })).toThrow(/chmod 600/);
      chmodSync(path, 0o600);
      expect(loadEnvFile({ path, explicit: true })?.values).toEqual({ BEDBOOKING_MODE: 'read-only' });
    });
  });
});

describe('mergeEnv', () => {
  test('process variables win over the file; unset ones do not erase file values', () => {
    const file = { path: PATH, values: { BEDBOOKING_MODE: 'read-write', BEDBOOKING_GROUPS: 'rooms' } };
    expect(
      mergeEnv({ BEDBOOKING_MODE: 'read-only', BEDBOOKING_GROUPS: undefined, HOME: '/h' }, file),
    ).toEqual({
      BEDBOOKING_MODE: 'read-only',
      BEDBOOKING_GROUPS: 'rooms',
      HOME: '/h',
    });
    expect(mergeEnv({ HOME: '/h' }, null)).toEqual({ HOME: '/h' });
  });
});
