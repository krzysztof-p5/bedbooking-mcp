import {
  CredentialError,
  resolveCredentials,
  type CredentialSource,
  type CredentialStore,
} from './credentials.js';
import type { TokenManager } from './token-manager.js';

export interface AuthenticationInfo {
  state: 'not-configured' | 'configured' | 'signed-in' | 'rejected' | 'error';
  /** Where the credentials come from. Never the credentials themselves. */
  source?: CredentialSource;
  detail: string;
}

export interface AuthenticationInputs {
  store: CredentialStore;
  env: Readonly<Record<string, string | undefined>>;
  /** Values read from the env file, if any. */
  fileEnv?: Readonly<Record<string, string>>;
  tokenManager: TokenManager;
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
