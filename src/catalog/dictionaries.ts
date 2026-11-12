import { z } from 'zod';
import { asArray, asRecord, compact, defineTool, isoDateTime, toUnixSeconds } from './types.js';

/** Translation language of a dictionary: "pl", "en", "de" or a regional variant such as "pt_BR". */
export const dictionaryLang = z
  .string()
  .regex(/^[a-z]{2}(_[A-Z]{2})?$/, 'expected a language code such as "pl", "en" or "pt_BR"')
  .default('pl')
  .describe('Language of the names: "pl", "en", "de", or a regional variant such as "pt_BR"');

const includeDeleted = z
  .boolean()
  .default(false)
  .describe('Also return entries the owner deleted (kept by the API for old reservations)');

const list = (result: { data: unknown }) => compact(asArray(result.data)) as unknown[];

/** Entries marked deleted ("deleted": "1") are hidden unless asked for. */
const withoutDeleted = (entries: unknown[], keepDeleted: boolean) =>
  keepDeleted ? entries : entries.filter((entry) => Number(asRecord(entry).deleted ?? 0) !== 1);

const editableListInput = {
  modified_since: isoDateTime('Only entries changed at or after this moment').optional(),
  include_deleted: includeDeleted,
};

export const dictionaryTools = [
  defineTool({
    operation: 'GET /api/v2/misc/currency/',
    title: 'List currencies',
    description: 'Lists the currencies the API knows, with their IDs (id_currency in objects and prices).',
    input: {},
    request: () => ({}),
    output: (result) => ({ currencies: list(result) }),
  }),

  defineTool({
    operation: 'GET /api/v2/misc/country/lang/{lang}',
    title: 'List countries',
    description:
      'Lists countries with their IDs and ISO codes, translated. Country fields of rooms and objects hold these IDs.',
    input: { lang: dictionaryLang },
    request: (args) => ({ pathParams: { lang: args.lang }, requiredPathParams: ['lang'] }),
    output: (result) => ({ countries: list(result) }),
  }),

  defineTool({
    operation: 'GET /api/v2/misc/objecttype/lang/{lang}',
    title: 'List object types',
    description:
      'Lists the kinds of accommodation property (hotel, guest house, apartment…) with their IDs, translated. The "type" field of an object holds one of these IDs.',
    input: { lang: dictionaryLang },
    request: (args) => ({ pathParams: { lang: args.lang }, requiredPathParams: ['lang'] }),
    output: (result) => ({ object_types: list(result) }),
  }),

  defineTool({
    operation: 'GET /api/v2/misc/roomtypes/lang/{lang}/',
    title: 'List room types',
    description:
      'Lists the kinds of room (single, double, apartment…) with their IDs, translated. The "type" field of a room holds one of these IDs.',
    input: { lang: dictionaryLang },
    request: (args) => ({ pathParams: { lang: args.lang }, requiredPathParams: ['lang'] }),
    output: (result) => ({ room_types: list(result) }),
  }),

  defineTool({
    operation: 'GET /api/v2/service/index/lang/{lang}',
    title: 'List additional services',
    description:
      'Lists the additional services the owner offers (e.g. parking, pet, late check-out) with price, unit and whether they are obligatory or free. ' +
      'Reservations refer to them in additional_services.',
    input: { lang: dictionaryLang, include_deleted: includeDeleted },
    request: (args) => ({ pathParams: { lang: args.lang }, requiredPathParams: ['lang'] }),
    output: (result, args) => ({ services: withoutDeleted(list(result), args.include_deleted) }),
  }),

  defineTool({
    operation: 'GET /api/v2/provenances/index/modify_date/{modify_date}',
    title: 'List reservation sources',
    description:
      'Lists the reservation sources defined by the owner (e.g. booking.com, phone, returning guest) with their IDs. ' +
      'The id_provenance field of a reservation holds one of these IDs.',
    input: editableListInput,
    request: (args) => ({
      pathParams: { modify_date: args.modified_since === undefined ? 0 : toUnixSeconds(args.modified_since) },
      requiredPathParams: ['modify_date'],
    }),
    output: (result, args) => ({ sources: withoutDeleted(list(result), args.include_deleted) }),
  }),

  defineTool({
    operation: 'GET /api/v2/typeofpaymentdictionary/index/modify_date/{modify_date}',
    title: 'List payment types',
    description:
      'Lists the payment types defined by the owner (e.g. cash, transfer, card) with their IDs, as used for reservation payments.',
    input: editableListInput,
    request: (args) => ({
      pathParams: { modify_date: args.modified_since === undefined ? 0 : toUnixSeconds(args.modified_since) },
      requiredPathParams: ['modify_date'],
    }),
    output: (result, args) => ({ payment_types: withoutDeleted(list(result), args.include_deleted) }),
  }),
];
