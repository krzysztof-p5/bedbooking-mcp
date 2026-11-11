import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

/** What the BedBooking API needs to sign in. The plain password is never kept. */
export interface Credentials {
  username: string;
  /** Lower-case hex SHA-1 of the account password. Sufficient to sign in, so still a secret. */
  passwordSha1: string;
}

export interface CredentialStore {
  get(profile: string): Credentials | null;
  set(profile: string, credentials: Credentials): void;
  /** Returns false when there was nothing to delete. */
  delete(profile: string): boolean;
}

export type CredentialSource = 'keychain' | 'environment';

export interface ResolvedCredentials {
  credentials: Credentials;
  source: CredentialSource;
}

export interface CredentialResolution {
  /** null when no credentials are configured anywhere. */
  resolved: ResolvedCredentials | null;
  /** Non-fatal findings worth showing to the operator. Never contain secret values. */
  warnings: string[];
}

/** A problem with stored or supplied credentials. Messages never include secret values. */
export class CredentialError extends Error {
  override name = 'CredentialError';
}

export const KEYCHAIN_SERVICE = 'bedbooking-mcp';
export const DEFAULT_PROFILE = 'default';

const SHA1_HEX = /^[0-9a-f]{40}$/;

export const sha1Hex = (text: string): string => createHash('sha1').update(text, 'utf8').digest('hex');

/** "owner@example.com" -> "ow***@example.com". Enough to recognise the account, not to copy it. */
export function maskUsername(username: string): string {
  const at = username.lastIndexOf('@');
  const local = at > 0 ? username.slice(0, at) : username;
  const domain = at > 0 ? username.slice(at) : '';
  return `${local.slice(0, Math.min(2, Math.max(1, local.length - 1)))}***${domain}`;
}

function parseStored(value: string): Credentials {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    parsed = null;
  }
  const candidate = parsed as Partial<Credentials> | null;
  if (
    !candidate ||
    typeof candidate.username !== 'string' ||
    candidate.username === '' ||
    typeof candidate.passwordSha1 !== 'string' ||
    !SHA1_HEX.test(candidate.passwordSha1)
  ) {
    // The stored value is deliberately not echoed.
    throw new CredentialError(
      'the stored BedBooking credentials are unreadable; run "bedbooking-mcp auth login" again',
    );
  }
  return { username: candidate.username, passwordSha1: candidate.passwordSha1 };
}

/** The subset of @napi-rs/keyring's Entry that the store uses. */
export interface KeyringEntry {
  getPassword(): string | null;
  setPassword(value: string): void;
  deletePassword(): boolean;
}
export type KeyringEntryFactory = (service: string, account: string) => KeyringEntry;

function loadKeyring(): KeyringEntryFactory {
  // Loaded on first use so that a platform without a credential store can
  // still run the server with credentials from the environment.
  const require = createRequire(import.meta.url);
  const { Entry } = require('@napi-rs/keyring') as {
    Entry: new (service: string, account: string) => KeyringEntry;
  };
  return (service, account) => new Entry(service, account);
}

/** Credential store backed by the operating system (Credential Manager, Keychain, Secret Service). */
export function createKeyringStore(entryFactory?: KeyringEntryFactory): CredentialStore {
  let factory = entryFactory;
  const entry = (profile: string): KeyringEntry => {
    try {
      factory ??= loadKeyring();
      return factory(KEYCHAIN_SERVICE, profile);
    } catch (error) {
      throw new CredentialError(`the system credential store is unavailable: ${describe(error)}`);
    }
  };
  const guard = <T>(action: () => T): T => {
    try {
      return action();
    } catch (error) {
      if (error instanceof CredentialError) throw error;
      throw new CredentialError(`the system credential store failed: ${describe(error)}`);
    }
  };
  return {
    get: (profile) =>
      guard(() => {
        const value = entry(profile).getPassword();
        return value === null ? null : parseStored(value);
      }),
    set: (profile, credentials) =>
      guard(() =>
        entry(profile).setPassword(
          JSON.stringify({ username: credentials.username, passwordSha1: credentials.passwordSha1 }),
        ),
      ),
    delete: (profile) => guard(() => entry(profile).deletePassword()),
  };
}

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function fromEnvironment(env: Readonly<Record<string, string | undefined>>): Credentials | null {
  const username = env.BEDBOOKING_USERNAME?.trim() ?? '';
  const sha1 = env.BEDBOOKING_PASSWORD_SHA1?.trim().toLowerCase() ?? '';
  const password = env.BEDBOOKING_PASSWORD ?? '';
  const hasSecret = sha1 !== '' || password !== '';
  if (username === '' && !hasSecret) return null;
  if (username === '') throw new CredentialError('BEDBOOKING_USERNAME is not set but a password is');
  if (!hasSecret) {
    throw new CredentialError(
      'BEDBOOKING_USERNAME is set but neither BEDBOOKING_PASSWORD_SHA1 nor BEDBOOKING_PASSWORD is',
    );
  }
  if (sha1 !== '') {
    if (!SHA1_HEX.test(sha1)) {
      throw new CredentialError('BEDBOOKING_PASSWORD_SHA1 must be 40 hexadecimal characters');
    }
    return { username, passwordSha1: sha1 };
  }
  return { username, passwordSha1: sha1Hex(password) };
}

export interface ResolveOptions {
  store: CredentialStore;
  env: Readonly<Record<string, string | undefined>>;
  profile?: string;
}

/**
 * Finds credentials: system credential store first, environment second
 * (docs/SECURITY.md). Never throws for a missing or unavailable store, so the
 * server can still start and report the problem.
 */
export function resolveCredentials({
  store,
  env,
  profile = DEFAULT_PROFILE,
}: ResolveOptions): CredentialResolution {
  const warnings: string[] = [];
  let stored: Credentials | null = null;
  try {
    stored = store.get(profile);
  } catch (error) {
    warnings.push(describe(error));
  }

  let fromEnv: Credentials | null = null;
  try {
    fromEnv = fromEnvironment(env);
  } catch (error) {
    if (stored === null) throw error;
    warnings.push(`ignoring credentials from the environment: ${describe(error)}`);
  }

  if (stored !== null) {
    if (fromEnv !== null) {
      warnings.push(
        'credentials are set both in the system credential store and in the environment; using the store',
      );
    }
    return { resolved: { credentials: stored, source: 'keychain' }, warnings };
  }
  if (fromEnv !== null) return { resolved: { credentials: fromEnv, source: 'environment' }, warnings };
  return { resolved: null, warnings };
}
