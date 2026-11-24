import { z } from 'zod';
import type { ApiResult } from '../api/client.js';
import { objectId, PLAN_NOTE } from './prices.js';
import { asArray, asRecord, calendarId, defineTool, id, InputError } from './types.js';

/*
 * The four settings forms of an object (board, restrictions, prices, taxes). The API saves each form
 * as a whole, so every tool first reads the current settings and sends them back with only the fields
 * the caller gave changed. Fields whose meaning is not known (short/long stay prices, local tax days)
 * and the currency are always sent back as they are. Bodies are JSON in the shape the BedBooking panel
 * itself sends (booleans for switches, amounts as "0.00" strings, lists as objects keyed "0", "1", ...).
 */

type ObjectArgs = { id_object: number; id_calendar: number };

const where = (args: ObjectArgs) => ({
  pathParams: { id_object: args.id_object, id_calendar: args.id_calendar },
  requiredPathParams: ['id_object', 'id_calendar'],
});

const readSettings = {
  operation: 'GET /api/v2/pricemulti/settings/id_object/{id_object}/id_calendar/{id_calendar}',
  request: where,
};

type Settings = Record<string, unknown>;

/** The settings read before the write. Without them nothing is sent: the form would lose its other fields. */
function currentSettings(current: ApiResult | undefined): Settings {
  const settings = asRecord(asArray(current?.data)[0] ?? current?.data);
  if (Object.keys(settings).length === 0) {
    throw new InputError('could not read the current price settings, so nothing was saved');
  }
  return settings;
}

/** A current value the form needs; missing means the response is not what this tool expects. */
function field(settings: Settings, key: string): unknown {
  const value = settings[key];
  if (value === undefined || value === null || value === '') {
    throw new InputError(`the current price settings have no "${key}", so nothing was saved`);
  }
  return value;
}

const isOn = (value: unknown) => value === true || value === 1 || value === '1';

const money = (value: number) => value.toFixed(2);

/** A current amount as the "0.00" string the forms send. */
const currentMoney = (settings: Settings, key: string) => {
  const amount = Number(field(settings, key));
  if (!Number.isFinite(amount)) {
    throw new InputError(`the current price settings have an unreadable "${key}", so nothing was saved`);
  }
  return money(amount);
};

const currentNumber = (settings: Settings, key: string) => {
  const value = Number(field(settings, key));
  if (!Number.isFinite(value)) {
    throw new InputError(`the current price settings have an unreadable "${key}", so nothing was saved`);
  }
  return value;
};

/** The given switch, or the current one. */
const switchValue = (given: boolean | undefined, settings: Settings, key: string) =>
  given ?? isOn(field(settings, key));

/** Rejects a call that changes nothing: it would only re-save the form. */
function requireChange(args: Record<string, unknown>, keys: readonly string[]) {
  if (keys.every((key) => args[key] === undefined)) {
    throw new InputError(`nothing to change: give at least one of ${keys.join(', ')}`);
  }
}

/** A list as the panel sends it: an object keyed "0", "1", ... */
const indexed = <T>(items: readonly T[]) =>
  Object.fromEntries(items.map((item, index) => [String(index), item]));

/** Entries of a list the settings return either as an array or as an object keyed by ID. */
const entries = (value: unknown) =>
  (Array.isArray(value) ? value : Object.values(asRecord(value))).map(asRecord);

const amount = (what: string) => z.number().min(0).max(100_000).describe(`${what} in the calendar currency`);

const age = (what: string) => z.number().int().min(0).max(17).describe(what);

function checkAgeBands(
  bands: readonly { age_from: number; age_to: number; remove?: boolean | undefined }[],
  what: string,
) {
  bands.forEach((band, index) => {
    if (band.age_from > band.age_to) {
      throw new InputError(`${what}[${index}]: age_from is greater than age_to`);
    }
  });
  // A band being removed does not count: a new band may take its ages.
  const sorted = bands.filter((band) => band.remove !== true).sort((a, b) => a.age_from - b.age_from);
  for (let index = 1; index < sorted.length; index++) {
    if (sorted[index]!.age_from <= sorted[index - 1]!.age_to) {
      throw new InputError(`${what}: age bands overlap`);
    }
  }
}

const UNCHANGED = 'Fields left out keep their current values (read just before saving).';

// ---- board (meals) ----

const BOARDS = { breakfast: 'bb', half_board: 'hb', full_board: 'fb' } as const;

const boardInput = (what: string) =>
  z
    .object({
      price: amount(`Price of ${what}`).optional(),
      included: z.boolean().optional().describe(`true when ${what} is already included in the room price`),
    })
    .strict()
    .optional()
    .describe(`${what}: price and/or whether it is included; omit to keep both`);

const foodInput = {
  id_object: objectId,
  id_calendar: calendarId,
  enabled: z.boolean().optional().describe('Whether guests can choose board at all'),
  breakfast: boardInput('breakfast (BB)'),
  half_board: boardInput('half board (HB)'),
  full_board: boardInput('full board (FB)'),
};

type FoodArgs = z.infer<z.ZodObject<typeof foodInput>>;

function foodForm(args: FoodArgs, settings: Settings) {
  const form: Record<string, unknown> = { food: switchValue(args.enabled, settings, 'food') };
  for (const [name, key] of Object.entries(BOARDS)) {
    const given = args[name as keyof typeof BOARDS];
    form[`food_${key}`] =
      given?.price === undefined ? currentMoney(settings, `food_${key}`) : money(given.price);
    form[`food_${key}_included`] = switchValue(given?.included, settings, `food_${key}_included`);
  }
  return form;
}

// ---- restriction types ----

/** Tool argument → settings field. Values are switches: they make a restriction type available. */
const RESTRICTION_TYPES = {
  min_stay: 'restriction_min_stay',
  min_stay_through: 'restriction_min_stay_thru',
  max_stay: 'restriction_max_stay',
  max_stay_through: 'restriction_max_stay_thru',
  exact_stay: 'restriction_exact_stay',
  closed_to_arrival: 'restriction_close_at_arrival',
  closed_to_departure: 'restriction_close_at_departure',
  min_days_before_arrival: 'restriction_min_before_arrival',
  max_days_before_arrival: 'restriction_max_before_arrival',
} as const;

const restrictionsInput = {
  id_object: objectId,
  id_calendar: calendarId,
  enabled: z.boolean().optional().describe('Whether the object uses restrictions at all (restrictions)'),
  ...Object.fromEntries(
    Object.entries(RESTRICTION_TYPES).map(([name, key]) => [
      name,
      z.boolean().optional().describe(`Switches the type on or off (${key})`),
    ]),
  ),
} as {
  id_object: typeof objectId;
  id_calendar: typeof calendarId;
  enabled: z.ZodOptional<z.ZodBoolean>;
} & Record<keyof typeof RESTRICTION_TYPES, z.ZodOptional<z.ZodBoolean>>;

type RestrictionsArgs = z.infer<z.ZodObject<typeof restrictionsInput>>;

function restrictionsForm(args: RestrictionsArgs, settings: Settings) {
  const form: Record<string, unknown> = {
    restrictions: switchValue(args.enabled, settings, 'restrictions'),
  };
  for (const [name, key] of Object.entries(RESTRICTION_TYPES)) {
    form[key] = switchValue(args[name as keyof typeof RESTRICTION_TYPES], settings, key);
  }
  return form;
}

// ---- child bands (shared by the prices and taxes forms) ----

const REMOVE = z
  .boolean()
  .optional()
  .describe('true removes this current band (needs its id); it is sent marked as deleted, as the panel does');

const bandsNote = (where: string) =>
  `Child ${where} bands: every current band with its id (from bedbooking_prices_get_settings), plus new ones ` +
  'without an id. A band changes only through its id; one sent without an id is added, even next to an ' +
  'identical band. To remove a band, give it with its id and remove: true (a band left out is kept by the API, ' +
  'so a list without one of the current bands is refused).';

// ---- prices (pricing model and child age bands) ----

const childAgeBand = z
  .object({
    id: id(
      'ID of an existing band (key in "kids" of bedbooking_prices_get_settings); omit for a new band',
    ).optional(),
    age_from: age('Youngest age in the band'),
    age_to: age('Oldest age in the band, included'),
    food_discount: z.number().min(0).max(100).describe('Board discount for this band (food_discount)'),
    remove: REMOVE,
  })
  .strict();

const priceSettingsInput = {
  id_object: objectId,
  id_calendar: calendarId,
  price_per_person: z
    .boolean()
    .optional()
    .describe('true = prices depend on the number of guests, false = one price per room'),
  weekend_prices: z.boolean().optional().describe('Whether separate weekend prices are used (weekend_price)'),
  child_prices: z.boolean().optional().describe('Whether separate prices for children are used (kids_price)'),
  child_age_bands: z.array(childAgeBand).max(10).optional().describe(bandsNote('age ("kids")')),
};

type PriceSettingsArgs = z.infer<z.ZodObject<typeof priceSettingsInput>>;

type ChildAgeBand = z.infer<typeof childAgeBand>;

const currentChildAgeBands = (settings: Settings): ChildAgeBand[] =>
  entries(settings.kids).map((band) => ({
    id: Number(band.id),
    age_from: Number(band.age_from),
    age_to: Number(band.age_to),
    food_discount: Number(band.food_discount ?? 0),
  }));

type Band = { id?: number | undefined; remove?: boolean | undefined };

/**
 * Checks the ids of given bands against the current ones. Seen on the live API (2026-11-24): a band is
 * changed only through its id, a band sent without one is added even next to an identical band, a band
 * left out is kept, and a band is removed by sending it with "deleted": 1 (as the panel does). So every
 * current band must be given; a list that leaves one out is refused rather than appearing to remove it.
 */
function checkBandIds(
  given: readonly Band[] | undefined,
  current: readonly { id?: number | undefined }[],
  what: string,
) {
  if (given === undefined) return;
  const known = new Set(current.map((band) => band.id));
  const seen = new Set<number>();
  given.forEach((band, index) => {
    if (band.remove === true && band.id === undefined) {
      throw new InputError(`${what}[${index}]: only a current band can be removed; give its id`);
    }
    if (band.id === undefined) return;
    if (!known.has(band.id)) {
      throw new InputError(`${what}[${index}]: ${band.id} is not a current band; omit the id for a new band`);
    }
    if (seen.has(band.id)) throw new InputError(`${what}: band ${band.id} is given twice`);
    seen.add(band.id);
  });
  const missing = current.filter((band) => band.id !== undefined && !seen.has(band.id));
  if (missing.length > 0) {
    throw new InputError(
      `${what}: current band ${missing.map((band) => band.id).join(', ')} is missing. Give every current band ` +
        'with its id; to remove one, give it with remove: true (left out, the API would keep it)',
    );
  }
}

const withId = (band: Band) => (band.id === undefined ? {} : { id: String(band.id) });

/** The deletion mark the panel sends on a band it removes. */
const deletedMark = (band: Band) => (band.remove === true ? { deleted: 1 } : {});

function priceSettingsForm(args: PriceSettingsArgs, settings: Settings) {
  const current = currentChildAgeBands(settings);
  checkBandIds(args.child_age_bands, current, 'child_age_bands');
  const bands = args.child_age_bands ?? current;
  return {
    // Never changed by this tool: a different currency would reprice the whole object.
    currency: currentNumber(settings, 'currency'),
    short_stay_price: currentNumber(settings, 'short_stay_price'),
    long_stay_price: currentNumber(settings, 'long_stay_price'),
    weekend_price: switchValue(args.weekend_prices, settings, 'weekend_price'),
    kids_price: switchValue(args.child_prices, settings, 'kids_price'),
    price_per_person: switchValue(args.price_per_person, settings, 'price_per_person'),
    kids: indexed(
      bands.map((band) => ({
        ageFrom: band.age_from,
        ageTo: band.age_to,
        foodDiscount: band.food_discount,
        ...withId(band),
        ...deletedMark(band),
        age_from: band.age_from,
        age_to: band.age_to,
      })),
    ),
  };
}

// ---- local tourist tax ----

const childTaxBand = z
  .object({
    id: id(
      'ID of an existing band (key in "kids_taxes" of bedbooking_prices_get_settings); omit for a new band',
    ).optional(),
    age_from: age('Youngest age in the band'),
    age_to: age('Oldest age in the band, included'),
    price: amount('Tax per child per night'),
    remove: REMOVE,
  })
  .strict();

const taxesInput = {
  id_object: objectId,
  id_calendar: calendarId,
  enabled: z.boolean().optional().describe('Whether the local tourist tax is charged at all (localtax)'),
  adult_price: amount('Tax per adult per night (localtax_adults)').optional(),
  included: z
    .boolean()
    .optional()
    .describe('true when the tax is already included in the room price (localtax_included)'),
  child_bands: z.array(childTaxBand).max(10).optional().describe(bandsNote('tax ("kids_taxes")')),
};

type TaxesArgs = z.infer<z.ZodObject<typeof taxesInput>>;

const currentChildTaxBands = (settings: Settings): z.infer<typeof childTaxBand>[] =>
  entries(settings.kids_taxes).map((band) => ({
    id: Number(band.id),
    age_from: Number(band.age_from),
    age_to: Number(band.age_to),
    price: Number(band.taxes),
  }));

function taxesForm(args: TaxesArgs, settings: Settings) {
  const current = currentChildTaxBands(settings);
  checkBandIds(args.child_bands, current, 'child_bands');
  const bands = args.child_bands ?? current;
  return {
    localtax: switchValue(args.enabled, settings, 'localtax'),
    localtax_adults:
      args.adult_price === undefined ? currentMoney(settings, 'localtax_adults') : money(args.adult_price),
    localtax_included: switchValue(args.included, settings, 'localtax_included'),
    localtax_days: currentNumber(settings, 'localtax_days'),
    taxes: indexed(
      bands.map((band) => ({
        price: money(band.price),
        ageFrom: band.age_from,
        ageTo: band.age_to,
        ...withId(band),
        ...deletedMark(band),
        age_from: band.age_from,
        age_to: band.age_to,
        taxes: money(band.price),
      })),
    ),
  };
}

// ---- tools ----

/** Binds a settings form to its tool: read the current settings, change the given fields, save. */
function settingsTool<
  Shape extends z.ZodRawShape & { id_object: typeof objectId; id_calendar: typeof calendarId },
>(definition: {
  form: string;
  title: string;
  description: string;
  input: Shape;
  /** Checks that need no current settings; they run before anything is sent. */
  check?: (args: z.infer<z.ZodObject<Shape>>) => void;
  build: (args: z.infer<z.ZodObject<Shape>>, settings: Settings) => Record<string, unknown>;
}) {
  const changeable = Object.keys(definition.input).filter(
    (key) => key !== 'id_object' && key !== 'id_calendar',
  );
  return defineTool({
    operation: `POST /api/v2/pricemulti/${definition.form}/id_object/{id_object}/id_calendar/{id_calendar}`,
    title: definition.title,
    description: `${definition.description} ${UNCHANGED} Confirm the change with the user first. ${PLAN_NOTE}`,
    input: definition.input,
    current: {
      operation: readSettings.operation,
      request: (args) => {
        requireChange(args as Record<string, unknown>, changeable);
        definition.check?.(args);
        return readSettings.request(args as unknown as ObjectArgs);
      },
    },
    request: (args, current) => {
      const { id_object, id_calendar } = args as unknown as ObjectArgs;
      const ids = { id_object, id_calendar };
      return { ...where(ids), json: { ...ids, ...definition.build(args, currentSettings(current)) } };
    },
    // What was saved: the whole form, so the model sees the fields it did not touch as well.
    output: (_result, args, current) => ({ saved: definition.build(args, currentSettings(current)) }),
  });
}

export const priceSettingsTools = [
  settingsTool({
    form: 'food',
    title: 'Set board (meal) prices',
    description:
      'Sets the board (meal) settings of an object: whether guests can choose board, and the price of ' +
      'breakfast (BB), half board (HB) and full board (FB), each possibly included in the room price. ' +
      'Guests booking online see these prices.',
    input: foodInput,
    build: foodForm,
  }),
  settingsTool({
    form: 'restrictions',
    title: 'Switch restriction types on or off',
    description:
      'Switches which restriction types an object uses (panel configuration: restrictions). These are ' +
      'switches, not values: the values are set per period with bedbooking_prices_set. Only switched-on ' +
      'types are kept when restrictions are written to the own price list. WARNING: switching a type off ' +
      'erases every value of that type already set, in all rooms and periods, and switching it on again does ' +
      'not bring them back (checked on the live API). Before switching a type off, check with ' +
      'bedbooking_prices_get_matrix whether it is in use and tell the user what would be lost.',
    input: restrictionsInput,
    build: restrictionsForm,
  }),
  settingsTool({
    form: 'prices',
    title: 'Set the pricing model and child age bands',
    description:
      'Sets how an object is priced: per person or per room, separate weekend and child prices, and ' +
      'the child age bands with their board discount. The currency is never changed by this tool.',
    input: priceSettingsInput,
    check: (args) => args.child_age_bands && checkAgeBands(args.child_age_bands, 'child_age_bands'),
    build: priceSettingsForm,
  }),
  settingsTool({
    form: 'taxes',
    title: 'Set the local tourist tax',
    description:
      'Sets the local tourist tax of an object: whether it is charged, the amount per adult per night, ' +
      'whether it is included in the room price, and the amounts for children by age band.',
    input: taxesInput,
    check: (args) => args.child_bands && checkAgeBands(args.child_bands, 'child_bands'),
    build: taxesForm,
  }),
];
