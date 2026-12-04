/**
 * Live, read-only tests against the real BedBooking API (the owner's
 * production account). Run with `npm run test:live` after `bedbooking-mcp
 * auth login`; never part of `npm test` or CI. See docs/TESTING.md.
 *
 * Safety:
 * - the server runs in read-only mode, so its policy refuses every write;
 * - fetch is wrapped by readOnlyFetch, which refuses any request that is not
 *   unambiguously a read operation before it leaves the process;
 * - assertions compare shapes (keys and types), so failures print no data.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createApiClient } from '../../src/api/client.js';
import { createKeyringStore, resolveCredentials } from '../../src/auth/credentials.js';
import { describeAuthentication } from '../../src/auth/status.js';
import { createTokenManager } from '../../src/auth/token-manager.js';
import { toolDefinitions } from '../../src/catalog/index.js';
import { parseConfig } from '../../src/config.js';
import { createLogger } from '../../src/logging.js';
import { loadOperationPolicy } from '../../src/operation-policy.js';
import { createServer } from '../../src/server.js';
import { readOnlyFetch } from './read-only-fetch.js';
import { allKeys, shapeProblems, typeName, type Shape } from './shape.js';

const enabled = process.env.BEDBOOKING_LIVE_TESTS === '1';
const policy = loadOperationPolicy();

const SECRET_KEY = /secret|token|password|passwd|api_?key|signature|posauth|^payu_|^link$/i;

interface Outcome {
  isError: boolean;
  text: string;
  /** Tool result with the { messages, result } wrapper removed. */
  data: unknown;
}

const called = new Set<string>();
let client: Client;

async function call(name: string, args: Record<string, unknown> = {}): Promise<Outcome> {
  called.add(name);
  const result = await client.callTool({ name, arguments: args });
  const text = ((result.content ?? []) as { type: string; text?: string }[])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('\n');
  let data: unknown;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    data =
      parsed !== null && typeof parsed === 'object' && 'messages' in parsed && 'result' in parsed
        ? parsed.result
        : parsed;
  } catch {
    data = undefined;
  }
  return { isError: result.isError === true, text, data };
}

/** Calls a tool that must succeed and checks the result's shape and that it carries no secret-looking field. */
async function expectShape(name: string, args: Record<string, unknown>, shape: Shape): Promise<unknown> {
  const outcome = await call(name, args);
  // On failure only the first line of the error is shown: API messages, no data.
  expect(outcome.isError, outcome.isError ? outcome.text.split('\n')[0] : '').toBe(false);
  expect(shapeProblems(outcome.data, shape)).toEqual([]);
  expect(allKeys(outcome.data).filter((key) => SECRET_KEY.test(key))).toEqual([]);
  return outcome.data;
}

const field = (data: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((value, key) => (value as Record<string | number, unknown> | undefined)?.[key], data);
const iso = (date: Date) => date.toISOString().slice(0, 10);
const daysFromNow = (days: number) => iso(new Date(Date.now() + days * 86_400_000));

const ID = 'string|number';

describe.skipIf(!enabled)('live read tools (production account, read-only)', () => {
  let id_calendar: number;
  let id_object: number;
  let id_room: number;
  let id_room2: number | undefined;
  let id_reservation: number | undefined;

  beforeAll(async () => {
    const config = parseConfig({
      argv: [],
      env: {},
      knownGroups: Object.keys(policy.groups),
      knownTools: policy.operations.map((op) => op.tool),
    });
    expect(config.mode).toBe('read-only');
    expect(config.allowDestructive).toBe(false);

    const store = createKeyringStore();
    const fetch = readOnlyFetch(globalThis.fetch, policy.operations);
    const logger = createLogger({ write: () => {} });
    const tokenManager = createTokenManager({
      getCredentials: () => resolveCredentials({ store, env: process.env }).resolved?.credentials ?? null,
      fetch,
      logger,
    });
    const api = createApiClient({ operations: policy.operations, config, tokenManager, fetch, logger });
    const server = createServer({
      config,
      policy,
      version: 'live-test',
      api,
      logger,
      authentication: () => describeAuthentication({ store, env: process.env, tokenManager }),
    });
    client = new Client({ name: 'live-test', version: '0.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const calendars = await expectShape('bedbooking_calendars_list', {}, { calendars: [{ id: ID }] });
    id_calendar = Number(field(calendars, 'calendars', 0, 'id'));
    expect(id_calendar).toBeGreaterThan(0);
  }, 60_000);

  afterAll(async () => {
    await client?.close();
  });

  describe('calendars', () => {
    test('get', async () => {
      await expectShape('bedbooking_calendars_get', { id_calendar }, { id: ID });
    });
    test('marked days', async () => {
      await expectShape('bedbooking_calendar_days_get', { id_calendar }, { marked_days: ['string'] });
    });
    test('change check', async () => {
      await expectShape(
        'bedbooking_calendars_has_changes',
        { id_calendar, since: new Date(Date.now() - 86_400_000).toISOString() },
        { modified: 'boolean' },
      );
    });
  });

  describe('objects and rooms', () => {
    test('objects list and object of the calendar', async () => {
      await expectShape(
        'bedbooking_objects_list',
        {},
        { objects: [{ id: ID, id_calendar: ID, name: 'string' }] },
      );
      const object = await expectShape('bedbooking_objects_get', { id_calendar }, { id: ID, name: 'string' });
      id_object = Number(field(object, 'id'));
      expect(id_object).toBeGreaterThan(0);
    });

    test('rooms list and one room', async () => {
      const rooms = await expectShape(
        'bedbooking_rooms_list',
        { id_calendar, page_size: 10 },
        {
          pagination: { page: 'number', has_next: 'boolean' },
          rooms: [{ id: ID, id_calendar: ID, name: 'string' }],
        },
      );
      id_room = Number(field(rooms, 'rooms', 0, 'id'));
      const second = field(rooms, 'rooms', 1, 'id');
      id_room2 = second === undefined ? undefined : Number(second);
      expect(id_room).toBeGreaterThan(0);
      await expectShape('bedbooking_rooms_get', { id_room, id_calendar }, { id: ID, name: 'string' });
    });

    test('free rooms (a search; changes nothing)', async () => {
      await expectShape(
        'bedbooking_rooms_find_free',
        { date_from: daysFromNow(200), date_to: daysFromNow(202), adults: 2 },
        { rooms: [{ id: ID }] },
      );
    });
  });

  describe('reservations', () => {
    test('list of the coming months, details and PDF', async () => {
      const list = await expectShape(
        'bedbooking_reservations_list',
        { id_calendar, date_from: daysFromNow(-30), date_to: daysFromNow(90), page_size: 10 },
        {
          pagination: { page: 'number', has_next: 'boolean' },
          reservations: [{ id: ID, id_room: ID, status: 'string', start_date: 'string', end_date: 'string' }],
        },
      );
      const first = field(list, 'reservations', 0, 'id');
      if (first === undefined) return; // no reservation in the period: details cannot be checked
      id_reservation = Number(first);
      await expectShape(
        'bedbooking_reservations_get',
        { id_reservation },
        { id: ID, status: 'string', start_date: 'string', end_date: 'string' },
      );
      const pdf = await call('bedbooking_reservations_get_pdf', { id_reservation });
      expect(pdf.isError, pdf.text.split('\n')[0]).toBe(false);
    });

    test('price quote: a price or "no price defined", never another error', async () => {
      const outcome = await call('bedbooking_reservations_quote_price', {
        id_room,
        date_from: daysFromNow(200),
        date_to: daysFromNow(202),
        adults: 2,
      });
      if (outcome.isError) expect(outcome.text).toMatch(/HTTP 404/);
      else expect(typeName(outcome.data)).toBe('object');
    });
  });

  describe('prices', () => {
    const integrations = { 'integrations?': 'object' };
    test('rooms with price settings and one room', async () => {
      await expectShape(
        'bedbooking_prices_list_rooms',
        { id_calendar },
        { rooms: [{ id: ID, ...integrations }] },
      );
      await expectShape('bedbooking_prices_get_room', { id_calendar, id_room }, { id: ID, ...integrations });
    });

    test('price matrix: periods per room and channel', async () => {
      // A period can have no standard price (only an external pricing ID), so "standard" is optional.
      const period = { 'standard?': 'object', price_day_from: 'string', price_day_to: 'string' };
      const data = await expectShape(
        'bedbooking_prices_get_matrix',
        { id_object, id_calendar, date_from: daysFromNow(0), date_to: daysFromNow(30) },
        {
          rooms: [
            { id_room: ID, prices: { 'bedbooking?': [period], 'booking?': [period], 'airbnb?': [period] } },
          ],
        },
      );
      expect((field(data, 'rooms') as unknown[]).length).toBeGreaterThan(0);
      const roomIds = async (id_rooms: number[]) =>
        (
          field(
            await expectShape(
              'bedbooking_prices_get_matrix',
              { id_object, id_calendar, date_from: daysFromNow(0), date_to: daysFromNow(2), id_rooms },
              { rooms: [{ id_room: ID }] },
            ),
            'rooms',
          ) as { id_room: unknown }[]
        )
          .map((room) => Number(room.id_room))
          .sort();
      // The room filter returns exactly the rooms asked for: one through the path, several through the query.
      expect(await roomIds([id_room])).toEqual([id_room]);
      if (id_room2 !== undefined)
        expect(await roomIds([id_room, id_room2])).toEqual([id_room, id_room2].sort());
    });

    test('price settings are one object', async () => {
      await expectShape('bedbooking_prices_get_settings', { id_object, id_calendar }, { id_object: ID });
    });
  });

  describe('account and dictionaries', () => {
    test('account', async () => {
      const account = await expectShape('bedbooking_account_get', {}, { id: ID, email: 'string' });
      // Marketing attribution and UI flags are left out.
      expect(allKeys(account).filter((key) => /^utm_|referr|cookies|beta_/.test(key))).toEqual([]);
    });

    test.each<[string, Record<string, unknown>, Shape]>([
      ['bedbooking_dict_currencies', {}, { currencies: [{ id: ID, name: 'string' }] }],
      [
        'bedbooking_dict_countries',
        { lang: 'en' },
        { countries: [{ id: ID, name: 'string', code: 'string' }] },
      ],
      ['bedbooking_dict_object_types', { lang: 'pl' }, { object_types: [{ id: ID, name: 'string' }] }],
      ['bedbooking_dict_room_types', { lang: 'pl' }, { room_types: [{ id: ID, name: 'string' }] }],
      ['bedbooking_dict_services', {}, { services: [{ id: ID, service_name: 'string' }] }],
      ['bedbooking_provenances_list', {}, { sources: [{ id: ID, name: 'string' }] }],
      ['bedbooking_payment_types_list', {}, { payment_types: [{ id: ID, name: 'string' }] }],
    ])('%s', async (name, args, shape) => {
      await expectShape(name, args, shape);
    });

    test('deleted reservation sources are hidden by default', async () => {
      const active = (await call('bedbooking_provenances_list')).data;
      const all = (await call('bedbooking_provenances_list', { include_deleted: true })).data;
      const deletedFlags = (data: unknown) =>
        (field(data, 'sources') as { deleted?: unknown }[]).map((s) => Number(s.deleted ?? 0));
      expect(deletedFlags(active).every((flag) => flag === 0)).toBe(true);
      expect(deletedFlags(all).length).toBeGreaterThanOrEqual(deletedFlags(active).length);
    });

    test('a translated dictionary differs between languages', async () => {
      const names = async (lang: string) =>
        (
          field((await call('bedbooking_dict_room_types', { lang })).data, 'room_types') as { name: string }[]
        ).map((entry) => entry.name);
      expect(await names('pl')).not.toEqual(await names('en'));
    });
  });

  describe('invoices, notifications, templates, amenities', () => {
    test('invoice rates', async () => {
      await expectShape(
        'bedbooking_invoices_list_rates',
        {},
        { rates: [{ id: ID, id_object: ID, rate: 'string' }] },
      );
    });

    test('invoice of a reservation: the invoice, or "no invoice"', async () => {
      if (id_reservation === undefined) return;
      const outcome = await call('bedbooking_invoices_get', { id_reservation });
      if (outcome.isError) expect(outcome.text).toMatch(/No invoice for this reservation/);
      else expect(allKeys(outcome.data)).not.toContain('link');
    });

    // A reservation known to have an invoice, given by the owner outside the repository.
    const invoiceReservation = Number(process.env.BEDBOOKING_LIVE_INVOICE_RESERVATION ?? 0);
    test.skipIf(!(invoiceReservation > 0))('an issued invoice: its data without the login link', async () => {
      const data = await expectShape(
        'bedbooking_invoices_get',
        { id_reservation: invoiceReservation },
        {
          number: 'string',
          price: 'string',
          price_gross: 'string',
          currency: 'string',
          buyer_name: 'string',
          issue_date: 'string',
        },
      );
      expect(allKeys(data)).not.toContain('link');
    });

    test('notifications', async () => {
      await expectShape(
        'bedbooking_notifications_count',
        {},
        { success: 'number', warning: 'number', failed: 'number' },
      );
      const list = await expectShape(
        'bedbooking_notifications_list',
        {},
        {
          pagination: { page: 'number', 'total?': 'number' },
          'unread?': 'number',
          notifications: [{ id: ID, type: 'string', read: 'boolean', seen: 'boolean' }],
        },
      );
      // An empty first page while the API reports notifications means the page numbering is off.
      const total = Number(field(list, 'pagination', 'total') ?? 0);
      const listed = (field(list, 'notifications') as unknown[]).length;
      expect(listed > 0, `total ${total}, first page ${listed}`).toBe(total > 0);
    });

    test('templates: list, default ones, and get by ID (404 for a default template)', async () => {
      const template = { id: ID, language: 'string', title: 'string', content: 'string' };
      const list = await expectShape('bedbooking_templates_list', {}, { templates: [template] });
      await expectShape('bedbooking_templates_list', { lang: 'pl' }, { templates: [template] });
      await expectShape('bedbooking_templates_get_default', { lang: 'pl' }, { templates: [template] });
      const id = Number(field(list, 'templates', 0, 'id'));
      if (!(id > 0)) return;
      const one = await call('bedbooking_templates_get', { id });
      if (one.isError) expect(one.text).toMatch(/template not found/);
      else expect(shapeProblems(one.data, template)).toEqual([]);
    });

    test('amenities: the dictionary and the assignments of the object and a room', async () => {
      const dictionary = await expectShape(
        'bedbooking_amenities_list_available',
        {},
        { amenities: [{ id: ID, name: 'string', category: 'string' }] },
      );
      expect((field(dictionary, 'amenities') as unknown[]).length).toBeGreaterThan(0);
      const known = new Set((field(dictionary, 'amenities') as { id: unknown }[]).map((a) => String(a.id)));
      const assignment = {
        amenities: [{ id_amenity: 'string', whole_object: 'boolean', rooms: ['string'] }],
      };
      for (const args of [{ id_object }, { id_object, id_room }]) {
        const data = await expectShape('bedbooking_amenities_get', args, assignment);
        const ids = (field(data, 'amenities') as { id_amenity: string }[]).map((a) => a.id_amenity);
        // Every assigned amenity can be named from the dictionary.
        expect(ids.filter((amenityId) => !known.has(amenityId))).toEqual([]);
      }
    });
  });

  test('every implemented read tool was called', () => {
    // Without a reservation in the period these cannot be called; the list test says so.
    const needReservation = [
      'bedbooking_reservations_get',
      'bedbooking_reservations_get_pdf',
      'bedbooking_invoices_get',
    ];
    const readTools = toolDefinitions
      .map((definition) => policy.operations.find((op) => op.key === definition.operation)!)
      .filter((operation) => operation.access === 'read')
      .map((operation) => operation.tool)
      .filter((tool) => id_reservation !== undefined || !needReservation.includes(tool));
    expect(readTools.filter((tool) => !called.has(tool)).sort()).toEqual([]);
  });
});
