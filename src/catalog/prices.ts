import { z } from 'zod';
import {
  asArray,
  asRecord,
  calendarId,
  compact,
  defineTool,
  id,
  InputError,
  isoDate,
  withoutSecrets,
} from './types.js';

export const objectId = id('Object (property) ID (id_object); get it from bedbooking_objects_list.');

const PLAN_NOTE =
  'Price tools depend on the subscription plan: HTTP 403 means the plan does not include them, not that prices are missing.';

/** Longest period the matrix tool asks for at once (one year). */
export const MAX_MATRIX_DAYS = 366;

/**
 * One room of the price matrix. A room without prices in the period keeps an
 * empty "prices" object, so the model sees "no price list" instead of a room
 * whose prices are simply absent.
 */
export function presentMatrixRoom(raw: unknown): unknown {
  const room = asRecord(withoutSecrets(raw));
  return { ...asRecord(compact(room)), prices: compact(asRecord(room.prices)) };
}

const daysBetween = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

export const priceTools = [
  defineTool({
    operation: 'GET /api/v2/pricemulti/rooms/id_calendar/{id_calendar}',
    title: 'List rooms with price settings',
    description: `Lists the rooms of a calendar together with their price settings (pricing model, channel price integration). ${PLAN_NOTE}`,
    input: { id_calendar: calendarId },
    request: (args) => ({
      pathParams: { id_calendar: args.id_calendar },
      requiredPathParams: ['id_calendar'],
    }),
    output: (result) => ({ rooms: compact(withoutSecrets(asArray(result.data))) }),
  }),

  defineTool({
    operation: 'GET /api/v2/pricemulti/room/id_calendar/{id_calendar}/id_room/{id_room}',
    title: 'Get room price settings',
    description: `Returns one room with its price settings (pricing model, channel price integration). ${PLAN_NOTE}`,
    input: { id_calendar: calendarId, id_room: id('Room ID') },
    request: (args) => ({
      pathParams: { id_calendar: args.id_calendar, id_room: args.id_room },
      requiredPathParams: ['id_calendar', 'id_room'],
    }),
    output: (result) => compact(withoutSecrets(asArray(result.data)[0] ?? result.data)),
  }),

  defineTool({
    operation:
      'GET /api/v2/pricemulti/index/id_object/{id_object}/id_calendar/{id_calendar}/start/{start}/end/{end}/id_room/{id_room}/',
    title: 'Get price matrix',
    description:
      'Returns the price periods that overlap the given dates, per room and per sales channel ' +
      '(bedbooking = own price list, booking = Booking.com rate plans, airbnb). ' +
      'Each period has price_day_from, price_day_to and "standard": the nightly price keyed by the number of guests. ' +
      'An empty "prices" means the room has no price list for those dates. ' +
      'Restrictions (minimum stay etc.) are not here — see bedbooking_prices_get_settings. ' +
      `For the total of a specific stay use bedbooking_reservations_quote_price. ` +
      `Periods are limited to ${MAX_MATRIX_DAYS} days. ${PLAN_NOTE}`,
    input: {
      id_object: objectId,
      id_calendar: calendarId,
      date_from: isoDate('First day of the period'),
      date_to: isoDate('Last day of the period'),
      id_rooms: z
        .array(id('Room ID'))
        .min(1)
        .max(100)
        .optional()
        .describe('Only these rooms; all rooms when omitted'),
    },
    request: (args) => {
      if (args.date_from > args.date_to) throw new InputError('date_from must not be after date_to');
      if (daysBetween(args.date_from, args.date_to) + 1 > MAX_MATRIX_DAYS) {
        throw new InputError(`the period can span at most ${MAX_MATRIX_DAYS} days; ask for it in parts`);
      }
      const rooms = [...new Set(args.id_rooms ?? [])];
      return {
        pathParams: {
          id_object: args.id_object,
          id_calendar: args.id_calendar,
          start: args.date_from,
          end: args.date_to,
          // The path takes one room; with "1,2" or similar it silently uses the first.
          // Several rooms work only as a repeated query parameter (checked on the live API).
          id_room: rooms.length === 1 ? rooms[0] : undefined,
        },
        requiredPathParams: ['id_object', 'id_calendar', 'start', 'end'],
        query: rooms.length > 1 ? { id_room: rooms } : undefined,
      };
    },
    output: (result) => ({ rooms: asArray(result.data).map(presentMatrixRoom) }),
  }),

  defineTool({
    operation: 'GET /api/v2/pricemulti/settings/id_object/{id_object}/id_calendar/{id_calendar}',
    title: 'Get price settings',
    description: `Returns the price settings of an object: default restrictions, taxes (e.g. local tourist tax) and board (meal) prices, child age bands and channel rate plans. Flags such as restrictions or localtax_included are "1"/"0". ${PLAN_NOTE}`,
    input: { id_object: objectId, id_calendar: calendarId },
    request: (args) => ({
      pathParams: { id_object: args.id_object, id_calendar: args.id_calendar },
      requiredPathParams: ['id_object', 'id_calendar'],
    }),
    output: (result) => compact(withoutSecrets(asArray(result.data)[0] ?? result.data)),
  }),
];
