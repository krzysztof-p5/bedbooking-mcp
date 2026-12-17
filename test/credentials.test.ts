import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  CredentialError,
  createKeyringStore,
  KEYCHAIN_SERVICE,
  KEYRING_ENTRY_OPTIONS,
  keyringEntryFactory,
  maskUsername,
  resolveCredentials,
  sha1Hex,
  type CredentialStore,
  type KeyringEntry,
} from '../src/auth/credentials.js';
import { memoryStore } from './helpers.js';

const HASH = '5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8'; // sha1("password")
const stored = { username: 'owner@example.com', passwordSha1: HASH };

describe('sha1Hex', () => {
  test('matches the published SHA-1 test vectors', () => {
    expect(sha1Hex('password')).toBe(HASH);
    expect(sha1Hex('')).toBe('da39a3ee5e6b4b0d3255bfef95601890afd80709');
  });

  test('hashes non-ASCII passwords as UTF-8', () => {
    // printf 'zażółć' | sha1sum
    expect(sha1Hex('zażółć')).toBe('92ae8bcb9b2481b38693bd2f3b742bf5729ddc1f');
  });
});

describe('maskUsername', () => {
  test.each([
    ['owner@example.com', 'ow***@example.com'],
    ['ab@example.com', 'a***@example.com'],
    ['a@example.com', 'a***@example.com'],
    ['recepcja', 're***'],
  ])('%s -> %s', (input, expected) => {
    expect(maskUsername(input)).toBe(expected);
  });
});

describe('resolveCredentials', () => {
  test('returns nothing when neither source has credentials', () => {
    expect(resolveCredentials({ store: memoryStore(), env: {} })).toEqual({ resolved: null, warnings: [] });
  });

  test('uses the system credential store', () => {
    const { resolved } = resolveCredentials({ store: memoryStore(stored), env: {} });
    expect(resolved).toEqual({ credentials: stored, source: 'keychain' });
  });

  test('falls back to the environment, preferring the hash and normalising its case', () => {
    const { resolved } = resolveCredentials({
      store: memoryStore(),
      env: {
        BEDBOOKING_USERNAME: ' env@example.com ',
        BEDBOOKING_PASSWORD_SHA1: HASH.toUpperCase(),
        BEDBOOKING_PASSWORD: 'ignored',
      },
    });
    expect(resolved).toEqual({
      credentials: { username: 'env@example.com', passwordSha1: HASH },
      source: 'environment',
    });
  });

  test('hashes a plain password from the environment and does not keep it', () => {
    const { resolved } = resolveCredentials({
      store: memoryStore(),
      env: { BEDBOOKING_USERNAME: 'env@example.com', BEDBOOKING_PASSWORD: 'password' },
    });
    expect(resolved?.credentials.passwordSha1).toBe(HASH);
    expect(JSON.stringify(resolved)).not.toContain('"password"');
  });

  test('the store wins over the environment and says so', () => {
    const { resolved, warnings } = resolveCredentials({
      store: memoryStore(stored),
      env: { BEDBOOKING_USERNAME: 'env@example.com', BEDBOOKING_PASSWORD: 'other' },
    });
    expect(resolved?.source).toBe('keychain');
    expect(warnings).toEqual([expect.stringMatching(/both.*using the store/)]);
  });

  test.each([
    [
      'username without a password',
      { BEDBOOKING_USERNAME: 'env@example.com' },
      /neither BEDBOOKING_PASSWORD_SHA1 nor BEDBOOKING_PASSWORD/,
    ],
    ['password without a username', { BEDBOOKING_PASSWORD: 'x' }, /BEDBOOKING_USERNAME is not set/],
    [
      'malformed hash',
      { BEDBOOKING_USERNAME: 'env@example.com', BEDBOOKING_PASSWORD_SHA1: 'abc123' },
      /40 hexadecimal/,
    ],
  ])('rejects incomplete environment credentials: %s', (_name, env, message) => {
    expect(() => resolveCredentials({ store: memoryStore(), env })).toThrow(message);
    expect(() => resolveCredentials({ store: memoryStore(), env })).toThrow(CredentialError);
  });

  test('error messages about the environment never repeat the secret values', () => {
    const env = { BEDBOOKING_USERNAME: 'env@example.com', BEDBOOKING_PASSWORD_SHA1: 'not-a-hash-s3cret' };
    try {
      resolveCredentials({ store: memoryStore(), env });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain('s3cret');
    }
  });

  test('an unavailable credential store does not prevent using the environment', () => {
    const broken: CredentialStore = {
      get: () => {
        throw new CredentialError('the system credential store is unavailable: no D-Bus session');
      },
      set: () => undefined,
      delete: () => false,
    };
    const result = resolveCredentials({
      store: broken,
      env: { BEDBOOKING_USERNAME: 'env@example.com', BEDBOOKING_PASSWORD_SHA1: HASH },
    });
    expect(result.resolved?.source).toBe('environment');
    expect(result.warnings).toEqual([expect.stringMatching(/unavailable/)]);

    expect(resolveCredentials({ store: broken, env: {} })).toEqual({
      resolved: null,
      warnings: [expect.stringMatching(/unavailable/)],
    });
  });
});

describe('resolveCredentials with an env file', () => {
  const fileCreds = { BEDBOOKING_USERNAME: 'file@example.com', BEDBOOKING_PASSWORD_SHA1: HASH };

  test('uses the env file when nothing else is configured and names it as the source', () => {
    expect(resolveCredentials({ store: memoryStore(), env: {}, fileEnv: fileCreds }).resolved).toEqual({
      credentials: { username: 'file@example.com', passwordSha1: HASH },
      source: 'env-file',
    });
  });

  test('process variables win over the file', () => {
    const { resolved } = resolveCredentials({
      store: memoryStore(),
      env: { BEDBOOKING_USERNAME: 'env@example.com', BEDBOOKING_PASSWORD_SHA1: 'b'.repeat(40) },
      fileEnv: fileCreds,
    });
    expect(resolved).toEqual({
      credentials: { username: 'env@example.com', passwordSha1: 'b'.repeat(40) },
      source: 'environment',
    });
  });

  test('a variable that is present but unset does not hide the file value', () => {
    const { resolved } = resolveCredentials({
      store: memoryStore(),
      env: { BEDBOOKING_USERNAME: undefined },
      fileEnv: fileCreds,
    });
    expect(resolved?.source).toBe('env-file');
  });

  test('the system store still wins over the file, with a warning', () => {
    const { resolved, warnings } = resolveCredentials({
      store: memoryStore(stored),
      env: {},
      fileEnv: fileCreds,
    });
    expect(resolved?.source).toBe('keychain');
    expect(warnings).toEqual([expect.stringMatching(/env file; using the store/)]);
  });
});

describe('keyringEntryFactory', () => {
  test('requires Secret Service on Linux instead of the silent kernel-keyring fallback', () => {
    expect(KEYRING_ENTRY_OPTIONS).toEqual({ linux: { store: 'secret-service' } });
    const created: unknown[][] = [];
    class FakeEntry {
      constructor(...args: unknown[]) {
        created.push(args);
      }
      getPassword = () => null;
      setPassword = () => undefined;
      deletePassword = () => false;
    }
    keyringEntryFactory(FakeEntry)('bedbooking-mcp', 'default');
    expect(created).toEqual([['bedbooking-mcp', 'default', { linux: { store: 'secret-service' } }]]);
  });
});

describe('createKeyringStore', () => {
  function fakeKeyring() {
    const values = new Map<string, string>();
    const factory = (service: string, account: string): KeyringEntry => {
      const key = `${service}/${account}`;
      return {
        getPassword: () => values.get(key) ?? null,
        setPassword: (value) => void values.set(key, value),
        deletePassword: () => values.delete(key),
      };
    };
    return { values, factory };
  }

  test('round-trips credentials under the bedbooking-mcp service and the profile name', () => {
    const { values, factory } = fakeKeyring();
    const store = createKeyringStore(factory);
    store.set('default', stored);
    expect([...values.keys()]).toEqual([`${KEYCHAIN_SERVICE}/default`]);
    expect(store.get('default')).toEqual(stored);
    expect(store.get('other')).toBeNull();
  });

  test('stores only the login and the hash, even if handed more', () => {
    const { values, factory } = fakeKeyring();
    createKeyringStore(factory).set('default', { ...stored, password: 'plain' } as typeof stored);
    expect(JSON.parse([...values.values()][0]!)).toEqual(stored);
  });

  test('delete reports whether anything was removed', () => {
    const store = createKeyringStore(fakeKeyring().factory);
    store.set('default', stored);
    expect(store.delete('default')).toBe(true);
    expect(store.delete('default')).toBe(false);
    expect(store.get('default')).toBeNull();
  });

  test.each([
    ['not JSON', 'hunter2-plain-secret'],
    ['missing hash', JSON.stringify({ username: 'owner@example.com' })],
    [
      'hash of wrong shape',
      JSON.stringify({ username: 'owner@example.com', passwordSha1: 'hunter2-plain-secret' }),
    ],
    ['empty username', JSON.stringify({ username: '', passwordSha1: HASH })],
  ])('reports a corrupted entry (%s) without echoing its content', (_name, value) => {
    const { values, factory } = fakeKeyring();
    values.set(`${KEYCHAIN_SERVICE}/default`, value);
    try {
      createKeyringStore(factory).get('default');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(CredentialError);
      expect((error as Error).message).toMatch(/auth login/);
      expect((error as Error).message).not.toContain('hunter2');
    }
  });

  test('turns a failing backend into a CredentialError', () => {
    const store = createKeyringStore(() => {
      throw new Error('Platform secure storage failure');
    });
    expect(() => store.get('default')).toThrow(CredentialError);
    expect(() => store.set('default', stored)).toThrow(/credential store is unavailable/);
  });

  test('an unavailable store points to the env file, and probe reports it without touching an entry', () => {
    const store = createKeyringStore(() => {
      throw new Error('Secret Service is not available');
    });
    expect(() => store.probe?.()).toThrow(CredentialError);
    expect(() => store.probe?.()).toThrow(/Secret Service is not available; .*env file.*INSTALL.md/);
  });

  test('the hint names a section that exists in docs/INSTALL.md', () => {
    const store = createKeyringStore(() => {
      throw new Error('Secret Service is not available');
    });
    let message = '';
    try {
      store.probe?.();
    } catch (error) {
      message = (error as Error).message;
    }
    const section = /docs\/INSTALL\.md, "([^"]+)"/.exec(message)?.[1];
    expect(section).toBeDefined();
    const headings = readFileSync(new URL('../docs/INSTALL.md', import.meta.url), 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('#'))
      .map((line) => line.replace(/^#+\s*/, '').trim());
    expect(headings).toContain(section);
  });

  test('probe passes when the store works', () => {
    const { factory } = fakeKeyring();
    expect(() => createKeyringStore(factory).probe?.()).not.toThrow();
  });
});
