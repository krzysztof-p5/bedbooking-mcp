import { parseArgs } from 'node:util';
import { createLogger } from '../logging.js';
import {
  CredentialError,
  DEFAULT_PROFILE,
  maskUsername,
  resolveCredentials,
  sha1Hex,
  type CredentialStore,
  type Credentials,
} from './credentials.js';
import { AuthError, createTokenManager } from './token-manager.js';

export interface AuthCliIo {
  out: (text: string) => void;
  err: (text: string) => void;
  env: Readonly<Record<string, string | undefined>>;
  /** Values read from the env file, if any. */
  fileEnv?: Readonly<Record<string, string>>;
  store: CredentialStore;
  fetch: typeof fetch;
  /** Asks a question on the terminal and returns the visible answer. */
  prompt: (question: string) => Promise<string>;
  /** Asks a question on the terminal without echoing the answer. */
  promptSecret: (question: string) => Promise<string>;
  /** Reads all of stdin; used by --password-stdin. */
  readStdin: () => Promise<string>;
}

const USAGE = `Usage:
  bedbooking-mcp auth login [--username <login>] [--password-stdin]
  bedbooking-mcp auth status
  bedbooking-mcp auth logout

"login" asks for the BedBooking login and password, verifies them with
BedBooking and saves the login and a SHA-1 hash of the password in the system
credential store. The password is never written to disk or passed as an argument.
`;

async function login(args: readonly string[], io: AuthCliIo): Promise<number> {
  let flags;
  try {
    flags = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: false,
      options: { username: { type: 'string' }, 'password-stdin': { type: 'boolean' } },
    }).values;
  } catch (error) {
    io.err(`bedbooking-mcp: ${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    return 2;
  }

  // Fail before asking for anything when there is nowhere to save the result.
  io.store.probe?.();

  const username = (flags.username ?? (await io.prompt('BedBooking login (e-mail): '))).trim();
  if (username === '') {
    io.err('bedbooking-mcp: the login is empty.\n');
    return 1;
  }
  // Only the trailing line break of piped input is dropped; a password may contain spaces.
  const password = flags['password-stdin']
    ? (await io.readStdin()).replace(/\r?\n$/, '')
    : await io.promptSecret('BedBooking password: ');
  if (password === '') {
    io.err('bedbooking-mcp: the password is empty.\n');
    return 1;
  }

  const credentials: Credentials = { username, passwordSha1: sha1Hex(password) };
  const logger = createLogger({ write: io.err, level: 'error' });
  logger.addSecret(password);
  const tokens = createTokenManager({ getCredentials: () => credentials, fetch: io.fetch, logger });
  try {
    // Nothing is saved until BedBooking has accepted the credentials.
    await tokens.getToken();
  } catch (error) {
    if (!(error instanceof AuthError)) throw error;
    io.err(`bedbooking-mcp: ${error.message}\nNothing was saved.\n`);
    return 1;
  }

  io.store.set(DEFAULT_PROFILE, credentials);
  io.out(`Signed in as ${maskUsername(username)}. Credentials saved to the system credential store.\n`);
  return 0;
}

function status(io: AuthCliIo): number {
  const { resolved, warnings } = resolveCredentials({ store: io.store, env: io.env, fileEnv: io.fileEnv });
  for (const warning of warnings) io.err(`warning: ${warning}\n`);
  if (resolved === null) {
    io.out('Not configured. Run "bedbooking-mcp auth login".\n');
    return 1;
  }
  const where = {
    keychain: 'system credential store',
    environment: 'environment variables',
    'env-file': 'env file',
  }[resolved.source];
  io.out(`Configured for ${maskUsername(resolved.credentials.username)} (source: ${where}).\n`);
  return 0;
}

function logout(io: AuthCliIo): number {
  const removed = io.store.delete(DEFAULT_PROFILE);
  io.out(
    removed
      ? 'Credentials removed from the system credential store.\n'
      : 'No credentials were stored in the system credential store.\n',
  );
  if (io.env.BEDBOOKING_USERNAME) {
    io.out('Note: BEDBOOKING_USERNAME is still set in the environment and will be used.\n');
  } else if (io.fileEnv?.BEDBOOKING_USERNAME) {
    io.out('Note: BEDBOOKING_USERNAME is still set in the env file and will be used.\n');
  }
  return 0;
}

/** Runs `bedbooking-mcp auth <command>` and resolves with the exit code. */
export async function runAuth(args: readonly string[], io: AuthCliIo): Promise<number> {
  const [command, ...rest] = args;
  try {
    switch (command) {
      case 'login':
        return await login(rest, io);
      case 'status':
        return status(io);
      case 'logout':
        return logout(io);
      default:
        io.err(USAGE);
        return 2;
    }
  } catch (error) {
    if (!(error instanceof CredentialError)) throw error;
    io.err(`bedbooking-mcp: ${error.message}\n`);
    return 1;
  }
}
