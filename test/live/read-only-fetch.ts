import type { Operation } from '../../src/operation-policy.js';

const AUTHORIZE = 'POST /api/v2/authorize';

/**
 * Regular expression for the concrete paths an operation can produce: literal
 * segments in order, every "/key/{value}" pair optional (the path builder drops
 * missing ones), any number of extra "/key/value" filters after the template,
 * an optional trailing slash and any query string.
 */
export function pathPattern(template: string): RegExp {
  const segments = template.split('/').filter((part) => part !== '');
  let pattern = '';
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]!;
    const next = segments[index + 1];
    if (next !== undefined && /^\{\w+\}$/.test(next)) {
      pattern += `(?:/${escape(segment)}/[^/?#]+)?`;
      index++;
    } else if (/^\{\w+\}$/.test(segment)) {
      pattern += '/[^/?#]+';
    } else {
      pattern += `/${escape(segment)}`;
    }
  }
  return new RegExp(`^${pattern}(?:/\\w+/[^/?#]+)*/?(?:\\?.*)?$`);
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export class BlockedRequestError extends Error {
  override name = 'BlockedRequestError';
}

/**
 * Wraps fetch so that only sign-in and requests of `read` operations can leave
 * the process. A request that could also belong to any other operation is
 * refused too: the live tests run on the owner's production account, and this
 * is the second barrier after the server's own access policy.
 */
export function readOnlyFetch(inner: typeof fetch, operations: readonly Operation[]): typeof fetch {
  const compiled = operations.map((operation) => ({ operation, pattern: pathPattern(operation.path) }));
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const target = `${url.pathname}${url.search}`;
    if (url.origin !== 'https://api.bed-booking.com') {
      throw new BlockedRequestError(`live tests may only call the BedBooking API, not ${url.origin}`);
    }
    if (`${method} ${url.pathname}` !== AUTHORIZE) {
      const matches = compiled.filter(
        (entry) => entry.operation.method === method && entry.pattern.test(target),
      );
      const reads = matches.filter((entry) => entry.operation.access === 'read');
      const others = matches.filter((entry) => entry.operation.access !== 'read');
      if (reads.length === 0 || others.length > 0) {
        throw new BlockedRequestError(
          `blocked ${method} ${url.pathname}: not unambiguously a read operation` +
            (others.length > 0 ? ` (could be ${others.map((entry) => entry.operation.key).join(', ')})` : ''),
        );
      }
    }
    return inner(input, init);
  }) as typeof fetch;
}
