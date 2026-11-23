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

/** Rejects a reversed period or one longer than MAX_MATRIX_DAYS (both ends included). */
function checkPeriod(from: string, to: string) {
  if (from > to) throw new InputError('date_from must not be after date_to');
  if (daysBetween(from, to) + 1 > MAX_MATRIX_DAYS) {
    throw new InputError(`the period can span at most ${MAX_MATRIX_DAYS} days; ask for it in parts`);
  }
}

/** Highest guest count a nightly price can be given for. */
export const MAX_PRICED_GUESTS = 30;

const nightlyPrices = z
  // Keys are checked here rather than with a key schema, whose error says only "Invalid key in record".
  .record(z.string(), z.number().max(1_000_000).nullable())
  .superRefine((prices, ctx) => {
    const keys = Object.keys(prices);
    if (keys.length === 0) ctx.addIssue({ code: 'custom', message: 'give at least one price' });
    for (const [guests, price] of Object.entries(prices)) {
      if (!/^[1-9]\d*$/.test(guests) || Number(guests) > MAX_PRICED_GUESTS) {
        ctx.addIssue({
          code: 'custom',
          path: [guests],
          message: `"${guests}" is not a guest count: keys are "1", "2", ... up to "${MAX_PRICED_GUESTS}"`,
        });
      }
      // BedBooking saves 0 as "0.00" and marks those days as an error; null is what removes a price.
      if (price !== null && price <= 0) {
        ctx.addIssue({
          code: 'custom',
          path: [guests],
          message: `price for ${guests} must be above 0; to remove a price pass null`,
        });
      }
    }
  })
  .describe(
    'Nightly price keyed by the number of guests, e.g. {"1": 250, "2": 290}, in the calendar currency. ' +
      'null removes the price for that number of guests, e.g. {"3": null}; 0 is not allowed. ' +
      'Same shape as "standard" in bedbooking_prices_get_matrix.',
  );

/** Prices as the API stores them: amounts as strings with two decimals (null = no price), keys in guest order. */
const asPriceStrings = (prices: Record<string, number | null>) =>
  Object.fromEntries(
    Object.entries(prices)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([guests, price]) => [guests, price === null ? null : price.toFixed(2)]),
  );

/**
 * Restrictions of a period in the own price list. BedBooking keeps only the restriction types switched
 * on in the object's price settings (bedbooking_prices_get_settings, flags restriction_* = "1"); others
 * are accepted and silently dropped (checked on the live API). The three offered here are the ones the
 * owner's object uses. BedBooking copies them to the Booking.com rate plan derived from the own price
 * list, but passes on to Booking.com only "minimum stay through", not the minimum stay on arrival
 * (checked with the owner, 2026-11-23, for writes from the API and from the panel alike).
 * A write replaces all restrictions of the period, so every value is required.
 */
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
type Weekday = (typeof WEEKDAYS)[number];

const nights = (what: string) => z.number().int().min(0).max(365).describe(what);

const periodRestrictions = z
  .object({
    min_stay: nights(
      'Minimum stay on arrival, in nights: a booking arriving on one of these days must be at least this long; ' +
        '0 = no minimum. BedBooking does NOT pass it on to Booking.com — use min_stay_through for that',
    ),
    min_stay_through: nights(
      'Minimum stay through, in nights: a booking that includes even one of these days must be at least this long; ' +
        '0 = none. This is the minimum length of stay Booking.com receives. Kept only when the object has this ' +
        'restriction switched on (restriction_min_stay_thru = "1" in bedbooking_prices_get_settings)',
    ),
    min_days_before_arrival: z
      .number()
      .int()
      .min(0)
      .max(365)
      .describe('Minimum notice: how many days before arrival a booking must be made; 0 = none'),
    weekdays: z
      .array(z.enum(WEEKDAYS))
      .min(1)
      .optional()
      .describe(
        'Days of the week the restrictions apply to, e.g. ["sat", "sun"]; every day when omitted. ' +
          'The other days of the period LOSE their restrictions.',
      ),
  })
  .strict()
  .describe(
    'Restrictions for the period, replacing the current ones on every day of it: give every value ' +
      '(read the current ones with bedbooking_prices_get_matrix)',
  );

/**
 * The API's per-weekday flags: index 0 unused, then Monday to Sunday. Checked on the live API: with
 * Saturday and Sunday set over a whole week, only those two dates got the restriction — and the days
 * left out lost the restrictions they had.
 */
function weekdayFlags(weekdays: readonly Weekday[] | undefined): boolean[] {
  const chosen = new Set(weekdays ?? WEEKDAYS);
  return [false, ...WEEKDAYS.map((day) => chosen.has(day))];
}

const HOURS_PER_DAY = 24;

const RATE_PLANS_NOTE =
  'For a room linked to Booking.com, BedBooking derives the active rate plan from the own price list (prices with ' +
  'the markup set for the room, the same restrictions — but only min_stay_through reaches Booking.com, not min_stay); ' +
  'a derived plan is never written directly. An independent plan (in bedbooking_prices_get_room listed under ' +
  'integrations.booking with active "0"; names in bedbooking_prices_get_settings) is set with booking_rate_plan_id.';

const bookingRatePlanId = id(
  'ID of an independent Booking.com rate plan to write instead of the own price list (external_pricing_id; ' +
    'booking_id_pricing in bedbooking_prices_get_room, with active "0"). Never a plan with active "1": BedBooking ' +
    'recalculates that one from the own price list. Omit for the own BedBooking price list.',
).optional();

/** The price list a write goes to: the own one, or a Booking.com rate plan by its ID. */
const priceList = (bookingRatePlanId: number | undefined) =>
  bookingRatePlanId === undefined
    ? { pricelist: 'bedbooking' }
    : { pricelist: 'booking', external_pricing_id: bookingRatePlanId };

const boardPrice = (what: string) =>
  z
    .object({
      price: z.number().min(0).max(100_000).describe(`Price of ${what} in the calendar currency`),
      included: z.boolean().describe(`true when ${what} is already included in the room price`),
    })
    .strict();

/** Settings fields of one form, as the API returns them after a save. */
const settingsFields = (data: unknown, prefix: string) =>
  Object.fromEntries(
    Object.entries(asRecord(asArray(data)[0] ?? data)).filter(([key]) => key.startsWith(prefix)),
  );

const flag = (value: boolean) => (value ? 1 : 0);

/** Most price writes one batch call takes. */
export const MAX_BATCH_ITEMS = 50;

const roomIds = z.array(id('Room ID')).min(1).max(100).describe('Rooms to change');

const batchItem = z
  .object({
    id_rooms: roomIds,
    date_from: isoDate('First night of the period'),
    date_to: isoDate('Last night of the period, included'),
    prices: nightlyPrices,
    restrictions: periodRestrictions.optional(),
  })
  .strict();

type BatchItem = z.infer<typeof batchItem>;

/**
 * Checks a batch as a whole: each period, the batch-wide restrictions switch, and that no night of a
 * room is written twice — the API groups items by room, so which of two overlapping items wins is unknown.
 */
function checkBatch(items: readonly BatchItem[]) {
  items.forEach((item, index) => {
    try {
      checkPeriod(item.date_from, item.date_to);
    } catch (error) {
      throw new InputError(`items[${index}]: ${(error as Error).message}`);
    }
  });
  const withRestrictions = items.filter((item) => item.restrictions !== undefined).length;
  if (withRestrictions !== 0 && withRestrictions !== items.length) {
    // ignore_restrictions applies to the whole batch: an item without restrictions would have them cleared.
    throw new InputError(
      'give restrictions in every item or in none: the API decides for the whole batch whether restrictions change. ' +
        'Split the change into two calls',
    );
  }
  for (let a = 0; a < items.length; a++) {
    for (let b = a + 1; b < items.length; b++) {
      const [first, second] = [items[a]!, items[b]!];
      const shared = first.id_rooms.find((room) => second.id_rooms.includes(room));
      const overlap = first.date_from <= second.date_to && second.date_from <= first.date_to;
      if (shared !== undefined && overlap) {
        throw new InputError(
          `items[${a}] and items[${b}] both set room ${shared} on the same nights; ` +
            'give each night of a room in one item only',
        );
      }
    }
  }
}

/** Per-item status of a batch response: "saved" or "already_set"; undefined when the API does not say. */
function batchStatuses(data: unknown): Map<number, string> {
  const statuses = new Map<number, string>();
  for (const entry of asArray(data)) {
    const { index, status } = asRecord(entry);
    if (typeof status === 'string' && Number.isInteger(Number(index))) statuses.set(Number(index), status);
  }
  return statuses;
}

function asApiRestrictions(restrictions: z.infer<typeof periodRestrictions>) {
  const days = weekdayFlags(restrictions.weekdays);
  return {
    restriction_min_stay: restrictions.min_stay,
    restriction_min_stay_days: days,
    restriction_min_stay_thru: restrictions.min_stay_through,
    restriction_min_stay_thru_days: days,
    // The API counts hours; the panel shows whole days (24 is shown as 1 day — checked with the owner).
    restriction_min_before_arrival: restrictions.min_days_before_arrival * HOURS_PER_DAY,
    restriction_min_before_arrival_days: days,
  };
}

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
      'Each room also has "restrictions" per channel: periods (restriction_day_from, restriction_day_to) with ' +
      'restriction_min_stay and other limits, 0 = not set; a day without a period uses the defaults from bedbooking_prices_get_settings. ' +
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
      checkPeriod(args.date_from, args.date_to);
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

  defineTool({
    operation: 'POST /api/v2/pricemulti/index/id_object/{id_object}/id_calendar/{id_calendar}',
    title: 'Set prices and restrictions',
    description:
      'Sets the nightly prices and/or the restrictions (minimum stay on arrival, minimum stay through, minimum days of ' +
      'notice before arrival) for one period and one or more rooms, in the own BedBooking price list or, with ' +
      `booking_rate_plan_id, in an independent Booking.com rate plan. ${RATE_PLANS_NOTE} ` +
      'Prices are stored per night: only the nights in the period and the guest counts given change, so prices for ' +
      'other guest counts stay as they were, and a period partly covered is split. ' +
      'To remove prices (e.g. to take a room out of sale) pass null for each guest count; a price of 0 is refused, ' +
      'because BedBooking marks such days as an error. ' +
      'Restrictions are replaced as a whole on every day of the period, so give every value (0 = none); ' +
      'with "weekdays" they apply only on those days and the other days of the period are left without restrictions ' +
      '(to keep different weekday and weekend rules, make two calls over the right dates). Without "restrictions" ' +
      'they stay as they are, and without "prices" the prices stay as they are. ' +
      'Read the current prices and restrictions with bedbooking_prices_get_matrix first and confirm the change with ' +
      'the user: guests booking online see them. ' +
      `Periods are limited to ${MAX_MATRIX_DAYS} days. ${PLAN_NOTE}`,
    input: {
      id_object: objectId,
      id_calendar: calendarId,
      id_rooms: roomIds,
      date_from: isoDate('First night of the period'),
      date_to: isoDate('Last night of the period, included (the stay checks out the next day)'),
      prices: nightlyPrices.optional(),
      restrictions: periodRestrictions.optional(),
      booking_rate_plan_id: bookingRatePlanId,
    },
    request: (args) => {
      checkPeriod(args.date_from, args.date_to);
      if (args.prices === undefined && args.restrictions === undefined) {
        throw new InputError('nothing to change: give prices, restrictions or both');
      }
      return {
        pathParams: { id_object: args.id_object, id_calendar: args.id_calendar },
        requiredPathParams: ['id_object', 'id_calendar'],
        json: {
          ...priceList(args.booking_rate_plan_id),
          id_calendar: args.id_calendar,
          id_object: args.id_object,
          rooms: [...new Set(args.id_rooms)],
          periods: [{ start: args.date_from, end: args.date_to }],
          // Left out, the prices of the period stay as they are (checked on the live API).
          prices: args.prices === undefined ? undefined : { standard: asPriceStrings(args.prices) },
          restrictions: args.restrictions === undefined ? undefined : asApiRestrictions(args.restrictions),
          // 1 saves the prices without touching the restrictions of the period.
          ignore_restrictions: args.restrictions === undefined ? 1 : 0,
        },
      };
    },
    output: (result, args) => ({
      // "Prices already set" means the same values were there already: nothing changed.
      changed: !result.messages.some((message) => /already set/i.test(message)),
      booking_rate_plan_id: args.booking_rate_plan_id,
      id_rooms: [...new Set(args.id_rooms)],
      date_from: args.date_from,
      date_to: args.date_to,
      prices: args.prices === undefined ? undefined : asPriceStrings(args.prices),
      restrictions: args.restrictions,
    }),
  }),

  defineTool({
    operation: 'POST /api/v2/pricemulti/batch/id_object/{id_object}/id_calendar/{id_calendar}',
    title: 'Set prices for several periods',
    description:
      'Sets the nightly prices of the own BedBooking price list or, with booking_rate_plan_id, of an independent ' +
      'Booking.com rate plan for several periods and rooms in one request, e.g. a whole season with different prices ' +
      `per month. ${RATE_PLANS_NOTE} Each item works like ` +
      'bedbooking_prices_set: only its nights and guest counts change, null removes a price, 0 is refused. ' +
      'Every item needs prices; restrictions (minimum stay, minimum stay through and days of notice, replacing the ' +
      'current ones in the item period) ' +
      'must be given in every item or in none, because the API decides that for the whole batch — without them ' +
      'restrictions stay as they are. Items must not set the same night of a room twice. ' +
      'For one period use bedbooking_prices_set. Read the current prices with bedbooking_prices_get_matrix first and ' +
      'confirm the whole list with the user: guests booking online see the prices. ' +
      `At most ${MAX_BATCH_ITEMS} items, each period up to ${MAX_MATRIX_DAYS} days. ${PLAN_NOTE}`,
    input: {
      id_object: objectId,
      id_calendar: calendarId,
      items: z
        .array(batchItem)
        .min(1)
        .max(MAX_BATCH_ITEMS)
        .describe('Price writes: rooms, period (both ends are nights in the price) and prices for each'),
      booking_rate_plan_id: bookingRatePlanId,
    },
    request: (args) => {
      checkBatch(args.items);
      const withRestrictions = args.items[0]!.restrictions !== undefined;
      return {
        pathParams: { id_object: args.id_object, id_calendar: args.id_calendar },
        requiredPathParams: ['id_object', 'id_calendar'],
        json: {
          ...priceList(args.booking_rate_plan_id),
          id_calendar: args.id_calendar,
          id_object: args.id_object,
          items: args.items.map((item) => ({
            rooms: [...new Set(item.id_rooms)],
            periods: [{ start: item.date_from, end: item.date_to }],
            prices: { standard: asPriceStrings(item.prices) },
            restrictions: item.restrictions === undefined ? undefined : asApiRestrictions(item.restrictions),
          })),
          ignore_restrictions: withRestrictions ? 0 : 1,
        },
      };
    },
    output: (result, args) => {
      const statuses = batchStatuses(result.data);
      return {
        booking_rate_plan_id: args.booking_rate_plan_id,
        items: args.items.map((item, index) => {
          const status = statuses.get(index);
          return {
            // "already_set" means the same values were there already: nothing changed for this item.
            changed: status === undefined ? undefined : status !== 'already_set',
            id_rooms: [...new Set(item.id_rooms)],
            date_from: item.date_from,
            date_to: item.date_to,
            prices: asPriceStrings(item.prices),
            restrictions: item.restrictions,
          };
        }),
      };
    },
  }),

  defineTool({
    operation: 'POST /api/v2/pricemulti/food/id_object/{id_object}/id_calendar/{id_calendar}',
    title: 'Set board (meal) prices',
    description:
      'Sets the board (meal) settings of an object: whether guests can choose board, and the price of breakfast (BB), ' +
      'half board (HB) and full board (FB), each possibly included in the room price. The form is saved as a whole, ' +
      'so every value is required: read the current ones with bedbooking_prices_get_settings (food, food_bb, ' +
      'food_bb_included, ...), change only what the user asked for and confirm it with them. ' +
      `Guests booking online see these prices. ${PLAN_NOTE}`,
    input: {
      id_object: objectId,
      id_calendar: calendarId,
      enabled: z
        .boolean()
        .describe('Whether board can be chosen at all (food in bedbooking_prices_get_settings)'),
      breakfast: boardPrice('breakfast (BB)'),
      half_board: boardPrice('half board (HB)'),
      full_board: boardPrice('full board (FB)'),
    },
    request: (args) => ({
      pathParams: { id_object: args.id_object, id_calendar: args.id_calendar },
      requiredPathParams: ['id_object', 'id_calendar'],
      form: {
        food: flag(args.enabled),
        food_bb: args.breakfast.price.toFixed(2),
        food_bb_included: flag(args.breakfast.included),
        food_hb: args.half_board.price.toFixed(2),
        food_hb_included: flag(args.half_board.included),
        food_fb: args.full_board.price.toFixed(2),
        food_fb_included: flag(args.full_board.included),
      },
    }),
    output: (result, args) => {
      const saved = settingsFields(result.data, 'food');
      // Without the saved settings in the response, repeat what was sent rather than claim nothing.
      return Object.keys(saved).length > 0
        ? { settings: saved }
        : {
            enabled: args.enabled,
            breakfast: args.breakfast,
            half_board: args.half_board,
            full_board: args.full_board,
          };
    },
  }),
];
