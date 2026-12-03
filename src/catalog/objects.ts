import { z } from 'zod';
import type { ApiResult } from '../api/client.js';
import { asArray, asRecord, calendarId, compact, defineTool, InputError, withoutSecrets } from './types.js';

/** Languages of the object description the API accepts, as tool keys; `default` is the main description. */
const DESCRIPTION_LANGUAGES = [
  'default',
  'en',
  'de',
  'it',
  'es',
  'ru',
  'cz',
  'se',
  'hu',
  'bg',
  'tr',
  'pt',
  'pt_BR',
] as const;
const descriptionField = (language: (typeof DESCRIPTION_LANGUAGES)[number]) =>
  language === 'default' ? 'description' : `description_${language}`;

/** Tool argument → form field, for the plain fields the tool can change. */
const OBJECT_FIELDS = {
  name: 'name',
  street: 'street',
  post_code: 'post_code',
  city: 'city',
  country_id: 'country',
  latitude: 'lat',
  longitude: 'lon',
  email: 'email',
  phone: 'phone',
  phone2: 'phone2',
  website: 'www',
  facebook: 'facebook',
  check_in_time: 'daynightFrom',
  check_out_time: 'daynightTo',
  additional_info: 'additional',
  reservation_email: 'send_mail_reservation',
  reservation_sms: 'send_sms_reservation',
  guest_reservation_email: 'send_mail_client_reservation',
} as const;

/**
 * Fields the specification marks as required for this PUT. Whether the API keeps the fields a save leaves
 * out is not verified, so these are always sent, with their current values unless the caller changes them.
 * The bank account goes back exactly as read; PayU keys and every other field are never sent.
 */
const OBJECT_REQUIRED = [
  'name',
  'post_code',
  'city',
  'street',
  'email',
  'phone',
  'account_number',
  'daynightFrom',
  'daynightTo',
  'id_currency',
] as const;

const time = (what: string) =>
  z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected a time as HH:MM')
    .optional()
    .describe(`${what} (HH:MM)`);
const text = (max: number, what: string) => z.string().max(max).optional().describe(what);
const required = (max: number, what: string) => z.string().trim().min(1).max(max).optional().describe(what);
const notice = (what: string) => z.boolean().optional().describe(what);

const objectUpdateInput = {
  id_calendar: calendarId,
  name: required(200, 'Name of the property'),
  street: required(200, 'Street and number'),
  post_code: required(20, 'Post code'),
  city: required(100, 'City'),
  country_id: z.number().int().positive().optional().describe('Country ID from bedbooking_dict_countries'),
  latitude: z.number().min(-90).max(90).optional().describe('Latitude of the property'),
  longitude: z.number().min(-180).max(180).optional().describe('Longitude of the property'),
  email: z.email().optional().describe('Contact e-mail address of the property'),
  phone: required(30, 'Contact phone number'),
  phone2: text(30, 'Second phone number; "" clears it'),
  website: text(200, 'Website address; "" clears it'),
  facebook: text(200, 'Facebook page address; "" clears it'),
  check_in_time: time('Check-in from'),
  check_out_time: time('Check-out until'),
  additional_info: text(5000, 'Additional information for guests; "" clears it'),
  descriptions: z
    .object(
      Object.fromEntries(
        DESCRIPTION_LANGUAGES.map((language) => [
          language,
          text(10_000, language === 'default' ? 'Main description' : `Description in ${language}`),
        ]),
      ) as Record<(typeof DESCRIPTION_LANGUAGES)[number], z.ZodOptional<z.ZodString>>,
    )
    .strict()
    .optional()
    .describe('Property descriptions by language; only the languages given change, "" clears one'),
  reservation_email: notice(
    'Whether BedBooking sends an e-mail about each reservation (send_mail_reservation)',
  ),
  reservation_sms: notice('Whether BedBooking sends an SMS about each reservation (send_sms_reservation)'),
  guest_reservation_email: notice(
    'Whether BedBooking e-mails the guest about their reservation (send_mail_client_reservation)',
  ),
};

/** The object read before the save; without it nothing is sent. */
function currentObject(current: ApiResult | undefined, id_calendar: number): Record<string, unknown> {
  const object = asRecord(asArray(current?.data)[0] ?? current?.data);
  if (Object.keys(object).length === 0) {
    throw new InputError(`could not read the object of calendar ${id_calendar}, so nothing was saved`);
  }
  if (object.id_calendar !== undefined && String(object.id_calendar) !== String(id_calendar)) {
    throw new InputError(
      `the API returned the object of another calendar than ${id_calendar}, so nothing was saved`,
    );
  }
  for (const key of OBJECT_REQUIRED) {
    if (typeof object[key] !== 'string' && typeof object[key] !== 'number') {
      throw new InputError(`the current object has no "${key}", so nothing was saved`);
    }
  }
  return object;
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
      'Changes the property profile: name, address, coordinates, contact details, check-in and check-out times, ' +
      'descriptions, additional information, and whether BedBooking sends e-mails or SMS about reservations ' +
      '(the guest e-mail is something guests receive, so confirm that change with the user). Only the given fields ' +
      'change. Bank account, online payments, invoicing and the other settings cannot be changed here. ' +
      'Returns the object as saved.',
    input: objectUpdateInput,
    current: {
      operation: 'GET /api/v2/object/index/id_calendar/{id_calendar}',
      // Checked before the read: a call that changes nothing sends no request at all.
      request: (args) => {
        const { id_calendar, descriptions, ...fields } = args;
        const describes =
          descriptions !== undefined && Object.values(descriptions).some((value) => value !== undefined);
        if (!describes && Object.values(fields).every((value) => value === undefined)) {
          throw new InputError('nothing to change: give at least one field besides id_calendar');
        }
        return { pathParams: { id_calendar }, requiredPathParams: ['id_calendar'] };
      },
    },
    request: (args, current) => {
      const object = currentObject(current, args.id_calendar);
      const form: Record<string, string | number | undefined> = { id_calendar: args.id_calendar };
      for (const key of OBJECT_REQUIRED) form[key] = object[key] as string | number;
      for (const [name, key] of Object.entries(OBJECT_FIELDS)) {
        const value = args[name as keyof typeof OBJECT_FIELDS];
        if (value === undefined) continue;
        form[key] =
          typeof value === 'boolean' ? (value ? 1 : 0) : typeof value === 'number' ? String(value) : value;
      }
      for (const language of DESCRIPTION_LANGUAGES) {
        const value = args.descriptions?.[language];
        if (value !== undefined) form[descriptionField(language)] = value;
      }
      return { form };
    },
    output: (result) => presentObject(asArray(result.data)[0] ?? result.data),
  }),
];
