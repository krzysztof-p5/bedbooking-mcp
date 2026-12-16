import { normalizeLogin } from '../config.js';

/**
 * Failed sign-ins per login and in total. A wrong password is checked against
 * BedBooking, so guessing on this page must stop long before BedBooking itself
 * would lock the account; the total limit also stops guessing across logins.
 *
 * Only logins on the allowed list count towards the total: the others never
 * reach BedBooking, so counting them protects nothing and would let anyone lock
 * every user out with a handful of made-up logins. They are still limited per
 * login, like allowed ones, so the answers do not tell the two apart; and they
 * are tracked apart, so a flood of made-up logins cannot push an allowed
 * login's failures out of memory.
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

export function createLoginLimiter(
  now: () => number = Date.now,
  /** Whether a login is on the allowed list; normalised before the call. */
  isAllowed: (login: string) => boolean = () => true,
): LoginLimiter {
  const allowedLogins = new Map<string, Counter>();
  const otherLogins = new Map<string, Counter>();
  let total: Counter = { count: 0, windowEnds: 0 };

  const current = (counter: Counter | undefined): Counter | undefined =>
    counter !== undefined && counter.windowEnds > now() ? counter : undefined;

  const bump = (counter: Counter | undefined): Counter => {
    const live = current(counter);
    return live ? { ...live, count: live.count + 1 } : { count: 1, windowEnds: now() + WINDOW_MS };
  };

  const mapFor = (key: string) => (isAllowed(key) ? allowedLogins : otherLogins);

  return {
    retryAfter(login) {
      const key = normalizeLogin(login);
      const waits = [0];
      const user = current(mapFor(key).get(key));
      if (user && user.count >= USER_FAILURES) waits.push(user.windowEnds - now());
      const all = current(total);
      if (all && all.count >= TOTAL_FAILURES) waits.push(all.windowEnds - now());
      return Math.max(...waits);
    },
    fail(login) {
      const key = normalizeLogin(login);
      const allowed = isAllowed(key);
      const counters = allowed ? allowedLogins : otherLogins;
      if (counters.size >= MAX_TRACKED) {
        for (const [name, counter] of counters) if (current(counter) === undefined) counters.delete(name);
        // Still full: a flood of made-up logins, which never reach BedBooking anyway.
        if (counters.size >= MAX_TRACKED) counters.clear();
      }
      counters.set(key, bump(counters.get(key)));
      if (allowed) total = bump(total);
    },
    succeed(login) {
      const key = normalizeLogin(login);
      mapFor(key).delete(key);
    },
  };
}
