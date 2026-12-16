import {
  CredentialError,
  resolveCredentials,
  type CredentialSource,
  type CredentialStore,
} from './credentials.js';
import type { TokenManager } from './token-manager.js';

export interface AuthenticationInfo {
  state: 'not-configured' | 'configured' | 'signed-in' | 'rejected' | 'error';
  /**
   * Where the credentials come from. Never the credentials themselves. `remote-login`: the user
   * signed in to the remote server with their own BedBooking login (docs/REMOTE.md).
   */
  source?: CredentialSource | 'remote-login';
  detail: string;
}

export interface AuthenticationInputs {
  store: CredentialStore;
  env: Readonly<Record<string, string | undefined>>;
  /** Values read from the env file, if any. */
  fileEnv?: Readonly<Record<string, string>>;
  tokenManager: TokenManager;
}

/** Sign-in state of a user who signed in to the remote server with their BedBooking login. */
export function describeRemoteLogin(tokenManager: TokenManager): AuthenticationInfo {
  switch (tokenManager.state()) {
    case 'signed-in':
      return { state: 'signed-in', source: 'remote-login', detail: 'Signed in to BedBooking.' };
    case 'rejected':
      return {
        state: 'rejected',
        source: 'remote-login',
        detail: 'BedBooking rejected the login or password. Reconnect the connector and sign in again.',
      };
    default:
      return {
        state: 'configured',
        source: 'remote-login',
        detail: 'Signed in to this server; BedBooking is signed in again when needed.',
      };
  }
}

/** Summarises sign-in readiness for display to the user. Performs no network request. */
export function describeAuthentication({
  store,
  env,
  fileEnv,
  tokenManager,
}: AuthenticationInputs): AuthenticationInfo {
  let resolution;
  try {
    resolution = resolveCredentials({ store, env, fileEnv });
  } catch (error) {
    if (!(error instanceof CredentialError)) throw error;
    return { state: 'error', detail: error.message };
  }
  const { resolved, warnings } = resolution;
  if (resolved === null) {
    return {
      state: 'not-configured',
      detail: ['Run "bedbooking-mcp auth login" in a terminal to sign in.', ...warnings].join(' '),
    };
  }
  const { source } = resolved;
  switch (tokenManager.state()) {
    case 'signed-in':
      return { state: 'signed-in', source, detail: 'Signed in to BedBooking.' };
    case 'rejected':
      return {
        state: 'rejected',
        source,
        detail: 'BedBooking rejected the login or password. Run "bedbooking-mcp auth login" again.',
      };
    default:
      return {
        state: 'configured',
        source,
        detail: 'Credentials are configured; sign-in happens on the first API call.',
      };
  }
}
