import { z } from 'zod';
import type { ApiResult } from '../api/client.js';
import {
  asArray,
  asRecord,
  calendarId,
  compact,
  defineTool,
  id,
  InputError,
  withoutSecrets,
} from './types.js';

/**
 * The object-data section exactly as the panel saves it (request captured by the owner, 2026-12-03): JSON
 * with `id` and these fields, all of them in every save. The bank account goes as `ta_account_number`; the
 * API sets `account_number` from it, so a save without it clears the account (that happened in the first
 * live test, which followed the specification). Numbers go as numbers, the rest as strings.
 */
const PANEL_FIELDS = [
  'id',
  'id_currency',
  'name',
  'country',
  'street',
  'post_code',
  'city',
  'type',
  'phone',
  'email',
  'www',
  'facebook',
  'company_name',
  'company_country',
  'company_street',
  'company_post_code',
  'company_city',
  'company_vat_number',
  'ta_account_number',
  'swift',
] as const;
const NUMERIC_FIELDS = new Set(['id', 'id_currency', 'country', 'type', 'company_country']);
/** Fields a save cannot go without; the bank account among them, so that it can never be cleared. */
const MUST_READ = [
  'id',
  'id_currency',
  'name',
  'country',
  'street',
  'post_code',
  'city',
  'type',
  'phone',
  'email',
  'ta_account_number',
];

/** Tool argument → panel field, for the fields the tool can change. */
const CHANGEABLE = {
  name: 'name',
  street: 'street',
  post_code: 'post_code',
  city: 'city',
  country_id: 'country',
  phone: 'phone',
  email: 'email',
  website: 'www',
  facebook: 'facebook',
} as const;

const required = (max: number, what: string) => z.string().trim().min(1).max(max).optional().describe(what);
const clearable = (max: number, what: string) =>
  z.string().trim().max(max).optional().describe(`${what}; "" clears it`);

/** The object read before the save, as the panel's section; without it nothing is sent. */
function panelSection(current: ApiResult | undefined, id_calendar: number): Record<string, string | number> {
  const object = asRecord(asArray(current?.data)[0] ?? current?.data);
  if (Object.keys(object).length === 0) {
    throw new InputError(`could not read the object of calendar ${id_calendar}, so nothing was saved`);
  }
  if (object.id_calendar !== undefined && String(object.id_calendar) !== String(id_calendar)) {
    throw new InputError(
      `the API returned the object of another calendar than ${id_calendar}, so nothing was saved`,
    );
  }
  const section: Record<string, string | number> = {};
  for (const key of PANEL_FIELDS) {
    const value = object[key];
    if (typeof value !== 'string' && typeof value !== 'number') {
      if (MUST_READ.includes(key)) {
        throw new InputError(`the current object has no "${key}", so nothing was saved`);
      }
      section[key] = '';
      continue;
    }
    if (NUMERIC_FIELDS.has(key)) {
      const number = Number(value);
      if (!Number.isInteger(number) || (value === '' && MUST_READ.includes(key))) {
        throw new InputError(`the current object has an unexpected "${key}", so nothing was saved`);
      }
      section[key] = value === '' ? '' : number;
    } else {
      section[key] = String(value);
    }
  }
  return section;
}

/**
 * Object fields that are credentials, not property data: the PayU online
 * payment keys let anyone take or refund payments on the owner's behalf.
 */
export const OBJECT_SECRET_FIELDS = [
  'payu_posid',
  'payu_posauth',
  'payu_clientid',
  'payu_secret',
  'payu_signature',
] as const;

/** Drops credential fields and empty values from a raw object (property profile). */
export function presentObject(raw: unknown): unknown {
  const object = { ...asRecord(raw) };
  for (const field of OBJECT_SECRET_FIELDS) delete object[field];
  return compact(withoutSecrets(object));
}

export const objectTools = [
  defineTool({
    operation: 'GET /api/v2/object/index/',
    title: 'List objects',
    description:
      'Lists the objects (accommodation properties) of the account with name, address, contact details, currency and settings. ' +
      'Price tools need an object ID (id_object) — call this to get it.',
    input: {},
    request: () => ({}),
    output: (result) => ({ objects: asArray(result.data).map(presentObject) }),
  }),

  defineTool({
    operation: 'GET /api/v2/object/index/id_calendar/{id_calendar}',
    title: 'Get object of a calendar',
    description:
      'Returns the object (accommodation property) of a calendar: name, address, contact details, descriptions, ' +
      'cancellation rules, payment and invoicing settings.',
    input: { id_calendar: calendarId },
    request: (args) => ({
      pathParams: { id_calendar: args.id_calendar },
      requiredPathParams: ['id_calendar'],
    }),
    output: (result) => presentObject(asArray(result.data)[0] ?? result.data),
  }),
  defineTool({
    operation: 'PUT /api/v2/object/index/',
    title: 'Update object',
    description:
      'Changes the property name, address, country, phone, e-mail, website or Facebook page. Only the given fields ' +
      'change: the object is read first and sent back as the BedBooking panel saves it, with the company details ' +
      'and bank account exactly as they are (they cannot be changed here). Descriptions, check-in hours and ' +
      'notification settings are not supported. Returns the object as saved; check it with bedbooking_objects_get.',
    input: {
      id_calendar: calendarId,
      name: required(200, 'Name of the property'),
      street: required(200, 'Street and number'),
      post_code: required(20, 'Post code'),
      city: required(100, 'City'),
      country_id: id('Country ID from bedbooking_dict_countries').optional(),
      phone: required(30, 'Contact phone number'),
      email: z.email().optional().describe('Contact e-mail address of the property'),
      website: clearable(200, 'Website address'),
      facebook: clearable(200, 'Facebook page address'),
    },
    current: {
      operation: 'GET /api/v2/object/index/id_calendar/{id_calendar}',
      // Checked before the read: a call that changes nothing sends no request at all.
      request: (args) => {
        const { id_calendar, ...fields } = args;
        if (Object.values(fields).every((value) => value === undefined)) {
          throw new InputError('nothing to change: give at least one field besides id_calendar');
        }
        return { pathParams: { id_calendar }, requiredPathParams: ['id_calendar'] };
      },
    },
    request: (args, current) => {
      const section = panelSection(current, args.id_calendar);
      const before = { ...section };
      for (const [name, key] of Object.entries(CHANGEABLE)) {
        const value = args[name as keyof typeof CHANGEABLE];
        if (value !== undefined) section[key] = value;
      }
      if (Object.keys(section).every((key) => section[key] === before[key])) {
        throw new InputError('nothing to change: the object already has these values');
      }
      return { json: section };
    },
    output: (result) => presentObject(asArray(result.data)[0] ?? result.data),
  }),
];
