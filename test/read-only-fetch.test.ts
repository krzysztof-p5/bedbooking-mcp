import { describe, expect, test } from 'vitest';
import { loadOperationPolicy } from '../src/operation-policy.js';
import { BlockedRequestError, pathPattern, readOnlyFetch } from './live/read-only-fetch.js';

const policy = loadOperationPolicy();
const API = 'https://api.bed-booking.com';

function guarded() {
  const sent: string[] = [];
  const inner = (async (input: string | URL | Request, init?: RequestInit) => {
    sent.push(`${init?.method ?? 'GET'} ${String(input)}`);
    return new Response('{}');
  }) as typeof fetch;
  return { fetch: readOnlyFetch(inner, policy.operations), sent };
}

describe('pathPattern', () => {
  const pattern = pathPattern('/api/v2/room/index/id_room/{id_room}/id_calendar/{id_calendar}');

  test('matches the filled template, with optional pairs left out and extra filters added', () => {
    expect(pattern.test('/api/v2/room/index/id_room/7/id_calendar/12')).toBe(true);
    expect(pattern.test('/api/v2/room/index/id_calendar/12')).toBe(true);
    expect(pattern.test('/api/v2/room/index/id_room/7/id_calendar/12/stage/1/')).toBe(true);
    expect(pattern.test('/api/v2/room/index/id_room/7?lang=pl')).toBe(true);
  });

  test('does not match another endpoint, a longer name or a dangling key', () => {
    expect(pattern.test('/api/v2/room/free')).toBe(false);
    expect(pattern.test('/api/v2/room/indexx/id_room/7')).toBe(false);
    expect(pattern.test('/api/v2/room/index/id_room')).toBe(false);
    expect(pattern.test('/api/v2/room')).toBe(false);
  });
});

describe('readOnlyFetch', () => {
  test.each([
    ['GET', '/api/v2/calendar/index'],
    ['GET', '/api/v2/room/index/id_room/7/id_calendar/12'],
    ['GET', '/api/v2/misc/templates/?lang=pl'],
    ['POST', '/api/v2/room/free'],
    ['POST', '/api/v2/notification/index/lang/pl/page/1/modify_date/0'],
    ['POST', '/api/v2/authorize'],
  ])('lets a read through: %s %s', async (method, path) => {
    const { fetch, sent } = guarded();
    await fetch(`${API}${path}`, { method });
    expect(sent).toEqual([`${method} ${API}${path}`]);
  });

  test.each([
    ['POST', '/api/v2/reservation/index/'],
    ['PUT', '/api/v2/reservation/index'],
    ['DELETE', '/api/v2/reservation/index/id_reservation/9001'],
    ['POST', '/api/v2/calendar/addday/'],
    ['POST', '/api/v2/pricemulti/index/id_object/3/id_calendar/12'],
    ['POST', '/api/v2/user/password/'],
    ['GET', '/api/v2/not/in/the/policy'],
    ['DELETE', '/api/v2/calendar/index'],
  ])('refuses anything else without sending it: %s %s', async (method, path) => {
    const { fetch, sent } = guarded();
    await expect(fetch(`${API}${path}`, { method })).rejects.toBeInstanceOf(BlockedRequestError);
    expect(sent).toEqual([]);
  });

  test('refuses other hosts', async () => {
    const { fetch, sent } = guarded();
    await expect(fetch('https://example.com/api/v2/calendar/index')).rejects.toThrow(
      /only call the BedBooking API/,
    );
    expect(sent).toEqual([]);
  });

  test('every write and destructive operation of the policy is refused when filled in', async () => {
    const { fetch, sent } = guarded();
    for (const operation of policy.operations.filter((op) => op.access !== 'read')) {
      const path = operation.path.replace(/\{\w+\}/g, '1');
      await expect(
        fetch(`${API}${path}`, { method: operation.method }),
        operation.key,
      ).rejects.toBeInstanceOf(BlockedRequestError);
    }
    expect(sent).toEqual([]);
  });
});
