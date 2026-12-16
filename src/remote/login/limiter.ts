import { normalizeLogin } from '../config.js';

/**
 * Failed sign-ins per login and in total. A wrong password is checked against
 * BedBooking, so guessing on this page must stop long before BedBooking itself
 * would lock the account; the total limit also stops guessing across logins.
 */
export interface LoginLimiter {
  /** Milliseconds until another attempt is allowed for this login, or 0. */
  retryAfter(login: string): number;
  fail(login: string): void;
  succeed(login: string): void;
}

export const USER_FAILURES = 5;
export const TOTAL_FAILURES = 30;
export const WINDOW_MS = 15 * 60 * 1000;
const MAX_TRACKED = 1000;

interface Counter {
  count: number;
  windowEnds: number;
}

export function createLoginLimiter(now: () => number = Date.now): LoginLimiter {
  const perLogin = new Map<string, Counter>();
  let total: Counter = { count: 0, windowEnds: 0 };

  const current = (counter: Counter | undefined): Counter | undefined =>
    counter !== undefined && counter.windowEnds > now() ? counter : undefined;

  const bump = (counter: Counter | undefined): Counter => {
    const live = current(counter);
    return live ? { ...live, count: live.count + 1 } : { count: 1, windowEnds: now() + WINDOW_MS };
  };

  return {
    retryAfter(login) {
      const waits = [0];
      const user = current(perLogin.get(normalizeLogin(login)));
      if (user && user.count >= USER_FAILURES) waits.push(user.windowEnds - now());
      const all = current(total);
      if (all && all.count >= TOTAL_FAILURES) waits.push(all.windowEnds - now());
      return Math.max(...waits);
    },
    fail(login) {
      const key = normalizeLogin(login);
      if (perLogin.size >= MAX_TRACKED) {
        for (const [name, counter] of perLogin) if (current(counter) === undefined) perLogin.delete(name);
        // Still full: guessing across many logins, which the total limit already covers.
        if (perLogin.size >= MAX_TRACKED) perLogin.clear();
      }
      perLogin.set(key, bump(perLogin.get(key)));
      total = bump(total);
    },
    succeed(login) {
      perLogin.delete(normalizeLogin(login));
    },
  };
}
