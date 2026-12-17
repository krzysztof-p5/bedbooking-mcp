import type { Logger } from '../logging.js';
import type { Credentials } from './credentials.js';

export const API_BASE_URL = 'https://api.bed-booking.com';
const AUTHORIZE_PATH = '/api/v2/authorize';
const DEFAULT_LIFETIME_SECONDS = 3600;
/** Tokens are replaced this long before they expire, so a request never carries a dying token. */
export const REFRESH_MARGIN_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 15_000;

export type AuthErrorKind = 'no-credentials' | 'invalid-credentials' | 'unavailable';

/** Signing in failed. Messages never include credentials. */
export class AuthError extends Error {
  override name = 'AuthError';
  constructor(
    readonly kind: AuthErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export type AuthState = 'not-attempted' | 'signed-in' | 'rejected';

export interface TokenManager {
  /** Returns a valid access token, signing in or refreshing when needed. */
  getToken(): Promise<string>;
  /** Drops `token` if it is still the current one — call after the API answered 401. */
  invalidate(token: string): void;
  state(): AuthState;
}

export interface TokenManagerOptions {
  /** Read on every sign-in, so credentials saved while the server runs are picked up. */
  getCredentials: () => Credentials | null;
  fetch: typeof fetch;
  logger: Logger;
  now?: () => number;
  timeoutMs?: number;
  /** What to do after BedBooking refuses the credentials; defaults to running "auth login" again. */
  reauthHint?: string;
}

const fingerprint = (credentials: Credentials) => `${credentials.username}\n${credentials.passwordSha1}`;

export function createTokenManager(options: TokenManagerOptions): TokenManager {
  const { getCredentials, logger } = options;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const reauthHint = options.reauthHint ?? 'Run "bedbooking-mcp auth login" again.';

  let current: { token: string; refreshAt: number } | null = null;
  let pending: Promise<string> | null = null;
  /** Credentials the API has refused. They are not sent again: repeated failures could lock the account. */
  let rejected: string | null = null;
  /**
   * The two most recent tokens, both still redacted from the log: the one before the current
   * one may be in use for up to REFRESH_MARGIN_MS. Anything older has expired and is forgotten,
   * so a long-running server does not search its log lines for every token it ever had.
   */
  const recentTokens: string[] = [];

  async function signIn(): Promise<string> {
    const credentials = getCredentials();
    if (credentials === null) {
      throw new AuthError(
        'no-credentials',
        'BedBooking credentials are not configured. Run "bedbooking-mcp auth login" in a terminal.',
      );
    }
    if (rejected === fingerprint(credentials)) {
      throw new AuthError(
        'invalid-credentials',
        `BedBooking rejected the stored login and password. ${reauthHint}`,
      );
    }

    const basic = Buffer.from(`${credentials.username}:${credentials.passwordSha1}`, 'utf8').toString(
      'base64',
    );
    logger.addSecret(credentials.passwordSha1);
    logger.addSecret(basic);

    let response: Response;
    try {
      response = await options.fetch(`${API_BASE_URL}${AUTHORIZE_PATH}`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: 'grant_type=client_credentials',
        // A redirect would forward the Authorization header to another location.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new AuthError(
        'unavailable',
        logger.redact(
          `could not reach BedBooking to sign in: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }

    const body = (await response.json().catch(() => null)) as {
      access_token?: unknown;
      expires_in?: unknown;
      error?: unknown;
    } | null;

    if (response.status === 400 || response.status === 401) {
      rejected = fingerprint(credentials);
      logger.warn('sign-in rejected by BedBooking', { status: response.status, error: body?.error });
      throw new AuthError('invalid-credentials', `BedBooking rejected the login or password. ${reauthHint}`);
    }
    if (!response.ok || typeof body?.access_token !== 'string' || body.access_token === '') {
      throw new AuthError('unavailable', `BedBooking sign-in failed (HTTP ${response.status})`);
    }

    const token = body.access_token;
    logger.addSecret(token);
    if (!recentTokens.includes(token)) {
      recentTokens.push(token);
      if (recentTokens.length > 2) logger.removeSecret(recentTokens.shift() as string);
    }
    const lifetimeSeconds =
      typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : DEFAULT_LIFETIME_SECONDS;
    current = { token, refreshAt: now() + Math.max(0, lifetimeSeconds * 1000 - REFRESH_MARGIN_MS) };
    rejected = null;
    logger.info('signed in to BedBooking', { expiresInSeconds: lifetimeSeconds });
    return token;
  }

  return {
    getToken() {
      if (current !== null && now() < current.refreshAt) return Promise.resolve(current.token);
      current = null;
      // Concurrent callers share one sign-in instead of each starting their own.
      pending ??= signIn().finally(() => {
        pending = null;
      });
      return pending;
    },
    invalidate(token) {
      if (current?.token === token) current = null;
    },
    state() {
      if (current !== null && now() < current.refreshAt) return 'signed-in';
      return rejected !== null ? 'rejected' : 'not-attempted';
    },
  };
}
