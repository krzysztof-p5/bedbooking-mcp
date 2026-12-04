import { readFileSync, statSync, type Stats } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { REMOTE_ENV_KEYS } from './remote/config.js';

/**
 * Keys an env file may set: the credentials and the server options, local and remote. Anything
 * else is refused so that a typo does not silently leave a setting at its default.
 */
export const ENV_FILE_KEYS: readonly string[] = [
  'BEDBOOKING_USERNAME',
  'BEDBOOKING_PASSWORD_SHA1',
  'BEDBOOKING_MODE',
  'BEDBOOKING_ALLOW_DESTRUCTIVE',
  'BEDBOOKING_GROUPS',
  'BEDBOOKING_DENY_TOOLS',
  'BEDBOOKING_DRY_RUN',
  // Settings of "serve" (docs/REMOTE.md)
  ...REMOTE_ENV_KEYS,
];

/** An env file that cannot be used. Messages name keys and paths, never values. */
export class EnvFileError extends Error {
  override name = 'EnvFileError';
}

export interface EnvFile {
  path: string;
  values: Readonly<Record<string, string>>;
}

export interface EnvFileFs {
  stat: (path: string) => Stats;
  read: (path: string) => string;
  /** Effective user ID, or undefined where there is none (Windows). */
  uid: () => number | undefined;
}

const nodeFs: EnvFileFs = {
  stat: (path) => statSync(path),
  read: (path) => readFileSync(path, 'utf8'),
  uid: () => process.getuid?.(),
};

/**
 * Where the server looks for an env file when none is given:
 * $XDG_CONFIG_HOME/bedbooking-mcp/.env, by default ~/.config/bedbooking-mcp/.env.
 * Windows has none, because its credential store always works there.
 */
export function defaultEnvFilePath(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string | null {
  if (platform === 'win32') return null;
  const configHome = env.XDG_CONFIG_HOME?.trim() || join(home, '.config');
  return join(configHome, 'bedbooking-mcp', '.env');
}

/**
 * Removes `--config-file <path>` / `--config-file=<path>` from the arguments.
 * Not `--env-file`: Node.js claims that flag even after the script name, loads
 * the file itself without any of the checks below and exits when it is missing.
 */
export function extractEnvFileArg(argv: readonly string[]): { path?: string; rest: string[] } {
  const rest: string[] = [];
  let path: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--config-file') {
      const value = argv[i + 1];
      if (value === undefined || value === '' || value.startsWith('--')) {
        throw new EnvFileError('--config-file needs a path');
      }
      path = value;
      i += 1;
    } else if (arg.startsWith('--config-file=')) {
      path = arg.slice('--config-file='.length);
      if (path === '') throw new EnvFileError('--config-file needs a path');
    } else {
      rest.push(arg);
    }
  }
  return { path, rest };
}

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

/**
 * Reads an env file. A missing file is an error only when its path was given
 * explicitly. On systems with file modes the file must belong to the current
 * user and be closed to everyone else, as ssh requires of private keys.
 */
export function loadEnvFile(
  { path, explicit }: { path: string; explicit: boolean },
  fs: EnvFileFs = nodeFs,
): EnvFile | null {
  let stats: Stats;
  try {
    stats = fs.stat(path);
  } catch (error) {
    if (isMissing(error) && !explicit) return null;
    throw new EnvFileError(
      isMissing(error) ? `env file ${path} does not exist` : `cannot read env file ${path}`,
    );
  }
  if (!stats.isFile()) throw new EnvFileError(`env file ${path} is not a regular file`);

  const uid = fs.uid();
  if (uid !== undefined) {
    if (stats.uid !== uid) throw new EnvFileError(`env file ${path} must belong to the current user`);
    if ((stats.mode & 0o077) !== 0) {
      throw new EnvFileError(
        `env file ${path} can be read by other users; restrict it with: chmod 600 ${path}`,
      );
    }
  }

  let parsed: Record<string, string | undefined>;
  try {
    parsed = parseEnv(fs.read(path)) as Record<string, string | undefined>;
  } catch {
    throw new EnvFileError(`cannot read env file ${path}`);
  }

  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key === 'BEDBOOKING_PASSWORD') {
      throw new EnvFileError(
        `env file ${path} must not hold the plain password (BEDBOOKING_PASSWORD); store its SHA-1 hash as BEDBOOKING_PASSWORD_SHA1`,
      );
    }
    if (!ENV_FILE_KEYS.includes(key)) {
      throw new EnvFileError(`env file ${path} sets an unknown key ${JSON.stringify(key)}`);
    }
    if (value !== undefined) values[key] = value;
  }
  return { path, values };
}

/** Variables already set in the process win over the file, as with dotenv. */
export function mergeEnv(
  env: Readonly<Record<string, string | undefined>>,
  file: EnvFile | null,
): Record<string, string | undefined> {
  const merged: Record<string, string | undefined> = { ...(file?.values ?? {}) };
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}
