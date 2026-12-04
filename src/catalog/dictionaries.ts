import { z } from 'zod';
import type { ApiResult } from '../api/client.js';
import {
  asArray,
  asRecord,
  compact,
  defineTool,
  dictionaryLang,
  id,
  InputError,
  isoDateTime,
  toUnixSeconds,
} from './types.js';

const includeDeleted = z
  .boolean()
  .default(false)
  .describe('Also return entries the owner deleted (kept by the API for old reservations)');

const list = (result: { data: unknown }) => compact(asArray(result.data)) as unknown[];

/** Entries marked deleted ("deleted": "1") are hidden unless asked for. */
const withoutDeleted = (entries: unknown[], keepDeleted: boolean) =>
  keepDeleted ? entries : entries.filter((entry) => Number(asRecord(entry).deleted ?? 0) !== 1);

/**
 * modify_date that lists every entry. The list returns entries changed after the given moment, and an update
 * of a reservation source through the API zeroes its create_date and modify_date (seen live, 2026-12-03; payment
 * types keep theirs), so with 0 an edited source would vanish from the list; -1 still returns it.
 */
const EVERY_ENTRY = -1;

const editableListInput = {
  modified_since: isoDateTime('Only entries changed at or after this moment').optional(),
  include_deleted: includeDeleted,
};

/**
 * Write tools of an owner-defined dictionary (reservation sources, payment types). The API has no delete:
 * an entry is hidden with `deleted` = 1 and kept for old reservations. The list is read before every write,
 * so that a name is not added twice and an update sends the whole entry (what the API does with a field
 * left out is not documented).
 */
function dictionaryWriteTools(dictionary: {
  list: string;
  create: string;
  update: string;
  noun: string;
  listTool: string;
}) {
  const listRequest = () => ({
    pathParams: { modify_date: EVERY_ENTRY },
    requiredPathParams: ['modify_date'],
  });
  const entryName = z.string().trim().min(1).max(100).describe(`Name of the ${dictionary.noun}`);
  const entries = (current: ApiResult | undefined) => {
    if (current === undefined || !Array.isArray(current.data)) {
      throw new InputError(`could not read the ${dictionary.noun} list, so nothing was saved`);
    }
    return current.data.map(asRecord);
  };
  const isHidden = (entry: Record<string, unknown>) => Number(entry.deleted ?? 0) === 1;
  const sameName = (a: unknown, b: string) => String(a).trim().toLowerCase() === b.trim().toLowerCase();
  const refuseDuplicate = (list: Record<string, unknown>[], name: string, except?: number) => {
    const twin = list.find(
      (entry) => !isHidden(entry) && String(entry.id) !== String(except) && sameName(entry.name, name),
    );
    if (twin !== undefined) {
      throw new InputError(
        `a visible ${dictionary.noun} named "${String(twin.name)}" already exists (ID ${String(twin.id)}), so nothing was saved`,
      );
    }
  };
  const saved = (result: { data: unknown }) => compact(asArray(result.data)[0] ?? result.data);

  return [
    defineTool({
      operation: dictionary.create,
      title: `Add ${dictionary.noun}`,
      description:
        `Adds a ${dictionary.noun}. It cannot be deleted afterwards, only hidden with the update tool, so check ` +
        `${dictionary.listTool} first; a visible entry with the same name is refused. Returns the new entry with its ID.`,
      input: { name: entryName },
      current: { operation: dictionary.list, request: listRequest },
      request: (args, current) => {
        refuseDuplicate(entries(current), args.name);
        return { form: { name: args.name, deleted: 0 } };
      },
      output: saved,
    }),

    defineTool({
      operation: dictionary.update,
      title: `Update ${dictionary.noun}`,
      description:
        `Renames a ${dictionary.noun}, or hides it (hidden: true) so that it is no longer offered, or shows a hidden ` +
        `one again. Hiding is the only way to remove one: past reservations keep it. The entry is read first and ` +
        `sent back whole. For reservation sources the API resets the change dates to 0, so a modified_since filter ` +
        `no longer finds the entry afterwards. ` +
        `Returns the entry as saved.`,
      input: {
        id: id(`ID of the ${dictionary.noun}, from ${dictionary.listTool}`),
        name: entryName.optional(),
        hidden: z.boolean().optional().describe('true hides the entry, false shows it again'),
      },
      current: {
        operation: dictionary.list,
        // Checked before the read: a call that changes nothing sends no request at all.
        request: (args) => {
          if (args.name === undefined && args.hidden === undefined) {
            throw new InputError('nothing to change: give a new name or hidden');
          }
          return listRequest();
        },
      },
      request: (args, current) => {
        const list = entries(current);
        const entry = list.find((candidate) => String(candidate.id) === String(args.id));
        if (entry === undefined) {
          throw new InputError(`there is no ${dictionary.noun} with ID ${args.id}, so nothing was saved`);
        }
        const name = args.name ?? String(entry.name ?? '');
        const hidden = args.hidden ?? isHidden(entry);
        if (name === String(entry.name ?? '') && hidden === isHidden(entry)) {
          throw new InputError(`nothing to change: the ${dictionary.noun} already looks like this`);
        }
        if (!hidden) refuseDuplicate(list, name, args.id);
        return {
          pathParams: { id: args.id },
          requiredPathParams: ['id'],
          form: { name, deleted: hidden ? 1 : 0 },
        };
      },
      output: saved,
    }),
  ];
}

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
      pathParams: {
        modify_date: args.modified_since === undefined ? EVERY_ENTRY : toUnixSeconds(args.modified_since),
      },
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
      pathParams: {
        modify_date: args.modified_since === undefined ? EVERY_ENTRY : toUnixSeconds(args.modified_since),
      },
      requiredPathParams: ['modify_date'],
    }),
    output: (result, args) => ({ payment_types: withoutDeleted(list(result), args.include_deleted) }),
  }),

  ...dictionaryWriteTools({
    list: 'GET /api/v2/provenances/index/modify_date/{modify_date}',
    create: 'POST /api/v2/provenances/index',
    update: 'POST /api/v2/provenances/update/id/{id}',
    noun: 'reservation source',
    listTool: 'bedbooking_provenances_list',
  }),
  ...dictionaryWriteTools({
    list: 'GET /api/v2/typeofpaymentdictionary/index/modify_date/{modify_date}',
    create: 'POST /api/v2/typeofpaymentdictionary/index',
    update: 'POST /api/v2/typeofpaymentdictionary/update/id/{id}',
    noun: 'payment type',
    listTool: 'bedbooking_payment_types_list',
  }),
];
