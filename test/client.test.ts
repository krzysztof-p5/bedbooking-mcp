import { describe, expect, test } from 'vitest';
import { ApiError, createApiClient, PolicyError, type ApiRequest } from '../src/api/client.js';
import { EncodingError } from '../src/api/encoding.js';
import { AuthError, createTokenManager } from '../src/auth/token-manager.js';
import { parseConfig } from '../src/config.js';
import { loadOperationPolicy } from '../src/operation-policy.js';
import { captureLogger, fakeFetch, json, tokenResponse, type Responder } from './helpers.js';

const policy = loadOperationPolicy();
const TOKEN_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const TOKEN_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const HASH = '5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8';

const LIST_CALENDARS = 'GET /api/v2/calendar/index';
const GET_ROOM = 'GET /api/v2/room/index/id_room/{id_room}/id_calendar/{id_calendar}';
const CREATE_RESERVATION = 'POST /api/v2/reservation/index/';
const DELETE_RESERVATION = 'DELETE /api/v2/reservation/index/id_reservation/{id_reservation}';
const SET_PRICES = 'POST /api/v2/pricemulti/index/id_object/{id_object}/id_calendar/{id_calendar}';
const ADD_DAYS = 'POST /api/v2/calendar/addday/';

/** Builds a client; the first queued response answers the sign-in unless `signIn` is false. */
function setup(argv: string[], responders: Responder[], options: { signIn?: boolean } = {}) {
  const http = fakeFetch(...(options.signIn === false ? [] : [tokenResponse(TOKEN_A)]), ...responders);
  const log = captureLogger();
  const config = parseConfig({
    argv,
    env: {},
    knownGroups: Object.keys(policy.groups),
    knownTools: policy.operations.map((op) => op.tool),
  });
  const tokenManager = createTokenManager({
    getCredentials: () => ({ username: 'owner@example.com', passwordSha1: HASH }),
    fetch: http.fetch,
    logger: log.logger,
  });
  const client = createApiClient({
    operations: policy.operations,
    config,
    tokenManager,
    fetch: http.fetch,
    logger: log.logger,
  });
  /** Requests sent to the API proper, i.e. without sign-ins. */
  const apiCalls = () => http.calls.filter((call) => !call.url.endsWith('/authorize'));
  return { http, log, client, apiCalls };
}

const FULL_ACCESS = ['--mode', 'read-write', '--allow-destructive'];

describe('policy guard', () => {
  test.each([
    ['a write in read-only mode', [], CREATE_RESERVATION, { form: { id_room: 1 } }],
    ['a delete in read-only mode', [], DELETE_RESERVATION, { pathParams: { id_reservation: 1 } }],
    [
      'a delete in read-write mode without the destructive flag',
      ['--mode', 'read-write'],
      DELETE_RESERVATION,
      { pathParams: { id_reservation: 1 } },
    ],
    ['a read in a group that is not enabled', ['--groups', 'rooms'], LIST_CALENDARS, {}],
    [
      'a write in a :ro group',
      ['--mode', 'read-write', '--groups', 'reservations:ro'],
      CREATE_RESERVATION,
      { form: {} },
    ],
    [
      'a denied tool',
      [...FULL_ACCESS, '--deny-tools', 'bedbooking_reservations_delete'],
      DELETE_RESERVATION,
      { pathParams: { id_reservation: 1 } },
    ],
  ])('blocks %s without sending anything, not even a sign-in', async (_name, argv, key, request) => {
    const { http, client } = setup(argv, [], { signIn: false });
    await expect(client.execute(key, request as ApiRequest)).rejects.toBeInstanceOf(PolicyError);
    expect(http.calls).toHaveLength(0);
  });

  test.each([
    'POST /api/v2/user/password/',
    'POST /api/v2/user/register/',
    'PUT /api/v2/user/index/',
    'POST /api/v2/authorize',
    'GET /api/v2/anything/else',
  ])('cannot be used for %s, even with full access', async (key) => {
    const { http, client } = setup(FULL_ACCESS, [], { signIn: false });
    await expect(client.execute(key, { form: { password: 'x' } })).rejects.toThrow(
      /not an operation this server can perform/,
    );
    expect(http.calls).toHaveLength(0);
  });

  test('the denial explains which limit applied', async () => {
    const { client } = setup([], [], { signIn: false });
    await expect(client.execute(CREATE_RESERVATION, { form: {} })).rejects.toThrow(
      /not available in the current mode.*bedbooking_reservations_create.*limited to read/,
    );
  });

  test('allows the same write once the mode permits it', async () => {
    const { client, apiCalls } = setup(
      ['--mode', 'read-write'],
      [json(200, { messages: [], items: { id: 5 } })],
    );
    await client.execute(CREATE_RESERVATION, { form: { id_room: 1 } });
    expect(apiCalls()).toHaveLength(1);
  });
});

describe('requests', () => {
  test('a read sends the bearer token to the BedBooking host over HTTPS and refuses redirects', async () => {
    const { client, apiCalls } = setup([], [json(200, { messages: [], items: [] })]);
    await client.execute(GET_ROOM, { pathParams: { id_room: 7, id_calendar: 12 } });
    const [call] = apiCalls();
    expect(call).toMatchObject({
      url: 'https://api.bed-booking.com/api/v2/room/index/id_room/7/id_calendar/12',
      method: 'GET',
      body: undefined,
      redirect: 'error',
    });
    expect(call!.headers).toEqual({ Authorization: `Bearer ${TOKEN_A}`, Accept: 'application/json' });
  });

  test('a form body is URL-encoded with array fields', async () => {
    const { client, apiCalls } = setup(['--mode', 'read-write'], [json(200, { messages: [], items: [] })]);
    await client.execute(ADD_DAYS, { form: { id_calendar: 3, days: ['2027-07-01', '2027-07-02'] } });
    const [call] = apiCalls();
    expect(call!.method).toBe('POST');
    expect(call!.url).toBe('https://api.bed-booking.com/api/v2/calendar/addday/');
    expect(call!.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(call!.body).toBe('id_calendar=3&days%5B%5D=2027-07-01&days%5B%5D=2027-07-02');
  });

  test('a JSON body is sent as JSON', async () => {
    const { client, apiCalls } = setup(['--mode', 'read-write'], [json(200, { messages: [], items: [] })]);
    const payload = { rooms: [{ id_room: 1, prices: [{ date: '2027-07-01', price: 250 }] }] };
    await client.execute(SET_PRICES, { pathParams: { id_object: 1, id_calendar: 2 }, json: payload });
    const [call] = apiCalls();
    expect(call!.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(call!.body!)).toEqual(payload);
  });

  test('query parameters are URL-encoded and missing ones are left out', async () => {
    const { client, apiCalls } = setup([], [json(200, { items: [] }), json(200, { items: [] })]);
    await client.execute('GET /api/v2/misc/templates/', {
      query: { lang: 'pt_BR', x: 'a&b=c', none: undefined },
    });
    await client.execute('GET /api/v2/misc/templates/', { query: { none: undefined } });
    expect(apiCalls().map((call) => call.url)).toEqual([
      'https://api.bed-booking.com/api/v2/misc/templates/?lang=pt_BR&x=a%26b%3Dc',
      'https://api.bed-booking.com/api/v2/misc/templates/',
    ]);
  });

  test('blank envelope messages are dropped, real ones kept', async () => {
    const { client } = setup([], [json(200, { messages: ['', '  ', 'Invoice rates', 7], items: [] })]);
    expect((await client.execute(LIST_CALENDARS)).messages).toEqual(['Invoice rates']);
  });

  test('a path value that would change the endpoint is rejected before any request', async () => {
    const { http, client } = setup(FULL_ACCESS, [], { signIn: false });
    await expect(
      client.execute(DELETE_RESERVATION, { pathParams: { id_reservation: '1/../../room/index/id_room/2' } }),
    ).rejects.toBeInstanceOf(EncodingError);
    expect(http.calls).toHaveLength(0);
  });

  test('signs in once and reuses the token for later calls', async () => {
    const { http, client } = setup([], [json(200, { items: [] }), json(200, { items: [] })]);
    await client.execute(LIST_CALENDARS);
    await client.execute(LIST_CALENDARS);
    expect(http.calls.map((call) => call.url.split('/api/v2/')[1])).toEqual([
      'authorize',
      'calendar/index',
      'calendar/index',
    ]);
  });
});

describe('responses', () => {
  test('unwraps the {messages, items} envelope', async () => {
    const { client } = setup([], [json(200, { messages: ['2 calendars'], items: [{ id: 1 }, { id: 2 }] })]);
    expect(await client.execute(LIST_CALENDARS)).toEqual({
      status: 200,
      messages: ['2 calendars'],
      data: [{ id: 1 }, { id: 2 }],
      meta: {},
    });
  });

  test('keeps the other envelope fields, such as pagination, as meta', async () => {
    const { client } = setup(
      [],
      [
        json(200, {
          messages: [],
          next_page: '/api/v2/x/page/2',
          prev_page: false,
          max_page: 7,
          count: 61,
          items: [],
        }),
      ],
    );
    expect((await client.execute(LIST_CALENDARS)).meta).toEqual({
      next_page: '/api/v2/x/page/2',
      prev_page: false,
      max_page: 7,
      count: 61,
    });
  });

  test('returns a body that is not an envelope as it is', async () => {
    const { client } = setup([], [json(200, { price: 420, currency: 'PLN' })]);
    expect(await client.execute(LIST_CALENDARS)).toEqual({
      status: 200,
      messages: [],
      data: { price: 420, currency: 'PLN' },
      meta: {},
    });
  });

  test('an API error carries the status and the messages of the envelope', async () => {
    const { client } = setup(
      [],
      [json(412, { messages: ['id_calendar is required'], items: [], error: 'Precondition failed' })],
    );
    const error = await client.execute(LIST_CALENDARS).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 412,
      messages: ['id_calendar is required', 'Precondition failed'],
    });
    expect((error as Error).message).toBe(
      'BedBooking API error (HTTP 412): id_calendar is required; Precondition failed',
    );
  });

  test('an error without JSON is still reported with its status', async () => {
    const { client } = setup([], [new Response('<html>Bad Gateway</html>', { status: 502 })]);
    await expect(client.execute(LIST_CALENDARS)).rejects.toMatchObject({
      status: 502,
      messages: ['<html>Bad Gateway</html>'],
    });
  });

  test('error messages that echo credentials are redacted before they can reach the model', async () => {
    const { client } = setup([], [json(500, { messages: [`debug: token ${TOKEN_A} for hash ${HASH}`] })]);
    const error = (await client.execute(LIST_CALENDARS).catch((caught: unknown) => caught)) as ApiError;
    expect(error.message).not.toContain(TOKEN_A);
    expect(error.message).not.toContain(HASH);
    expect(error.messages.join()).toContain('[REDACTED]');
  });
});

describe('expired token', () => {
  const UNAUTHORIZED = () => json(401, { messages: ['Unauthorized'], items: [], error: 'Unauthorized' });

  test('a 401 triggers one fresh sign-in and one retry with the new token', async () => {
    const { http, client, apiCalls } = setup(
      [],
      [UNAUTHORIZED(), tokenResponse(TOKEN_B), json(200, { items: ['ok'] })],
    );
    expect((await client.execute(LIST_CALENDARS)).data).toEqual(['ok']);
    expect(apiCalls().map((call) => call.headers.Authorization)).toEqual([
      `Bearer ${TOKEN_A}`,
      `Bearer ${TOKEN_B}`,
    ]);
    expect(http.calls).toHaveLength(4);
  });

  test('a second 401 is an error; there is no retry loop', async () => {
    const { http, client } = setup([], [UNAUTHORIZED(), tokenResponse(TOKEN_B), UNAUTHORIZED()]);
    await expect(client.execute(LIST_CALENDARS)).rejects.toMatchObject({ status: 401 });
    expect(http.calls).toHaveLength(4);
    expect(http.pending()).toBe(0);
  });

  test('if the fresh sign-in is rejected the call fails with an auth error', async () => {
    const { client, apiCalls } = setup([], [UNAUTHORIZED(), json(400, { error: 'invalid_client' })]);
    await expect(client.execute(LIST_CALENDARS)).rejects.toBeInstanceOf(AuthError);
    expect(apiCalls()).toHaveLength(1);
  });
});

describe('no automatic retries', () => {
  test('a failed write is not repeated, so a reservation cannot be created twice', async () => {
    const { client, apiCalls } = setup(
      ['--mode', 'read-write'],
      [json(500, { messages: ['Internal error'] })],
    );
    await expect(client.execute(CREATE_RESERVATION, { form: { id_room: 1 } })).rejects.toMatchObject({
      status: 500,
    });
    expect(apiCalls()).toHaveLength(1);
  });

  test('a network failure during a write is not repeated either', async () => {
    const { client, apiCalls } = setup(['--mode', 'read-write'], [new TypeError('socket hang up')]);
    await expect(client.execute(CREATE_RESERVATION, { form: { id_room: 1 } })).rejects.toThrow(
      'socket hang up',
    );
    expect(apiCalls()).toHaveLength(1);
  });
});

describe('logging', () => {
  test('records the operation and status but no token, payload or guest data', async () => {
    const { client, log } = setup(
      ['--mode', 'read-write'],
      [json(200, { messages: [], items: { client_name: 'Jan Kowalski' } })],
    );
    await client.execute(CREATE_RESERVATION, {
      form: { client_name: 'Jan Kowalski', client_email: 'jan@example.com' },
    });
    const output = log.text();
    expect(output).toMatch(/api call.*"operation":"POST \/api\/v2\/reservation\/index\/".*"status":200/);
    expect(output).not.toContain('Kowalski');
    expect(output).not.toContain('jan@example.com');
    expect(output).not.toContain(TOKEN_A);
  });
});

describe('dry run', () => {
  const DRY_WRITE = ['--mode', 'read-write', '--dry-run'];

  test('a write is described instead of sent, with no sign-in and no request at all', async () => {
    const { http, client } = setup(DRY_WRITE, [], { signIn: false });
    const result = await client.execute(ADD_DAYS, {
      form: { id_calendar: 3, days: ['2027-07-01', '2027-07-02'], note: undefined, paid: true },
    });
    expect(http.calls).toHaveLength(0);
    expect(result.data).toBeNull();
    // The same fields the real request encodes in 'a form body is URL-encoded with array fields'.
    expect(result.dryRun).toEqual({
      method: 'POST',
      url: 'https://api.bed-booking.com/api/v2/calendar/addday/',
      contentType: 'application/x-www-form-urlencoded',
      body: { id_calendar: '3', 'days[]': ['2027-07-01', '2027-07-02'], paid: '1' },
    });
  });

  test('a single-element array keeps its array form', async () => {
    const { client } = setup(DRY_WRITE, [], { signIn: false });
    const result = await client.execute(ADD_DAYS, { form: { days: ['2027-07-01'] } });
    expect(result.dryRun?.body).toEqual({ 'days[]': ['2027-07-01'] });
  });

  test('a JSON body is described as the JSON that would be sent, with the filled path and query', async () => {
    const { http, client } = setup(DRY_WRITE, [], { signIn: false });
    const when = new Date('2027-07-01T00:00:00Z');
    const result = await client.execute(SET_PRICES, {
      pathParams: { id_object: 1, id_calendar: 2 },
      query: { lang: 'pl' },
      json: { rooms: [{ id_room: 1, price: 250, from: when, skipped: undefined }] },
    });
    expect(http.calls).toHaveLength(0);
    expect(result.dryRun).toEqual({
      method: 'POST',
      url: 'https://api.bed-booking.com/api/v2/pricemulti/index/id_object/1/id_calendar/2?lang=pl',
      contentType: 'application/json',
      body: { rooms: [{ id_room: 1, price: 250, from: '2027-07-01T00:00:00.000Z' }] },
    });
  });

  test('a destructive operation is described too, without a body', async () => {
    const { http, client } = setup([...FULL_ACCESS, '--dry-run'], [], { signIn: false });
    const result = await client.execute(DELETE_RESERVATION, { pathParams: { id_reservation: 42 } });
    expect(http.calls).toHaveLength(0);
    expect(result.dryRun).toEqual({
      method: 'DELETE',
      url: 'https://api.bed-booking.com/api/v2/reservation/index/id_reservation/42',
    });
  });

  test('reads are still sent', async () => {
    const { client, apiCalls } = setup(DRY_WRITE, [json(200, { messages: [], items: [{ id: 1 }] })]);
    const result = await client.execute(LIST_CALENDARS);
    expect(apiCalls()).toHaveLength(1);
    expect(result.dryRun).toBeUndefined();
    expect(result.data).toEqual([{ id: 1 }]);
  });

  test('does not bypass the access policy', async () => {
    const readOnly = setup(['--dry-run'], [], { signIn: false });
    await expect(
      readOnly.client.execute(CREATE_RESERVATION, { form: { id_room: 1 } }),
    ).rejects.toBeInstanceOf(PolicyError);
    const noDestructive = setup(DRY_WRITE, [], { signIn: false });
    await expect(
      noDestructive.client.execute(DELETE_RESERVATION, { pathParams: { id_reservation: 1 } }),
    ).rejects.toBeInstanceOf(PolicyError);
    expect(readOnly.http.calls).toHaveLength(0);
    expect(noDestructive.http.calls).toHaveLength(0);
  });

  test('rejects invalid requests just like a real call would', async () => {
    const { client } = setup([...FULL_ACCESS, '--dry-run'], [], { signIn: false });
    await expect(
      client.execute(DELETE_RESERVATION, { pathParams: { id_reservation: '1/../../room' } }),
    ).rejects.toBeInstanceOf(EncodingError);
    await expect(client.execute(CREATE_RESERVATION, { form: {}, json: {} })).rejects.toBeInstanceOf(
      TypeError,
    );
  });

  test('logs that the call was not sent, without the payload', async () => {
    const { client, log } = setup(DRY_WRITE, [], { signIn: false });
    await client.execute(CREATE_RESERVATION, {
      form: { client_name: 'Jan Kowalski', client_email: 'jan@example.com' },
    });
    const output = log.text();
    expect(output).toMatch(/not sent \(dry run\).*"operation":"POST \/api\/v2\/reservation\/index\/"/);
    expect(output).not.toContain('Kowalski');
    expect(output).not.toContain('jan@example.com');
  });
});
