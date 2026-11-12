import { asArray, asRecord, calendarId, compact, defineTool, withoutSecrets } from './types.js';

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
];
