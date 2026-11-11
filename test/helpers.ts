import type { CredentialStore, Credentials } from '../src/auth/credentials.js';
import { createLogger } from '../src/logging.js';

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  redirect: RequestInit['redirect'];
}

export type Responder = Response | Error | ((call: RecordedCall) => Response | Promise<Response>);

export const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const tokenResponse = (token: string, expiresIn = 3600): Response =>
  json(200, { access_token: token, expires_in: expiresIn, token_type: 'bearer', scope: null });

/**
 * A fetch stand-in that plays back queued responses in order and records what
 * it was asked. A request with nothing queued fails the test: no code under
 * test may reach the network unexpectedly.
 */
export function fakeFetch(...responders: Responder[]) {
  const queue = [...responders];
  const calls: RecordedCall[] = [];
  const fetch = (async (input: Parameters<typeof globalThis.fetch>[0], init: RequestInit = {}) => {
    const call: RecordedCall = {
      url: String(input),
      method: init.method ?? 'GET',
      headers: { ...(init.headers as Record<string, string>) },
      body: init.body as string | undefined,
      redirect: init.redirect,
    };
    calls.push(call);
    const next = queue.shift();
    if (next === undefined) throw new Error(`unexpected request: ${call.method} ${call.url}`);
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next(call) : next;
  }) as typeof globalThis.fetch;
  return {
    fetch,
    calls,
    push: (...more: Responder[]) => void queue.push(...more),
    pending: () => queue.length,
  };
}

export function memoryStore(initial?: Credentials): CredentialStore & { saved: () => Credentials | null } {
  const entries = new Map<string, Credentials>();
  if (initial) entries.set('default', initial);
  return {
    get: (profile) => entries.get(profile) ?? null,
    set: (profile, credentials) => void entries.set(profile, credentials),
    delete: (profile) => entries.delete(profile),
    saved: () => entries.get('default') ?? null,
  };
}

/** A logger that keeps its output so tests can assert that nothing secret was written. */
export function captureLogger() {
  const lines: string[] = [];
  return {
    lines,
    logger: createLogger({ write: (line) => lines.push(line), level: 'debug' }),
    text: () => lines.join(''),
  };
}
