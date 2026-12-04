import { z } from 'zod';
import type { ApiResult } from '../api/client.js';
import { objectId } from './prices.js';
import { asArray, asRecord, defineTool, id, InputError } from './types.js';

/**
 * Amenities of an object as the save needs them: amenity ID → the values the read returned, where "0"
 * means the whole object and any other value is a room the amenity is limited to. The panel saves the
 * whole map at once (object and room assignments together), so the tool reads it, changes the given
 * entries and sends the rest back untouched.
 */
type AmenityMap = Map<string, string[]>;

function currentAmenities(current: ApiResult | undefined): AmenityMap {
  const unreadable = 'could not read the current amenities, so nothing was saved';
  const unexpected = 'the current amenities are not in the expected shape, so nothing was saved';
  if (current === undefined) throw new InputError(unreadable);
  const data = current.data;
  // An object without amenities is returned as an empty array instead of a map.
  if (Array.isArray(data)) {
    if (data.length > 0) throw new InputError(unexpected);
    return new Map();
  }
  if (data === null || typeof data !== 'object') throw new InputError(unreadable);
  const amenities: AmenityMap = new Map();
  for (const [amenity, raw] of Object.entries(data)) {
    const values = asArray(raw).map(String);
    if (!/^\d+$/.test(amenity) || values.length === 0 || values.some((value) => !/^\d+$/.test(value))) {
      throw new InputError(unexpected);
    }
    amenities.set(amenity, values);
  }
  return amenities;
}

type AmenityChange = { id_amenity: number; rooms?: number[] };
type AmenityChanges = { set?: AmenityChange[]; remove?: number[] };

/** The map after the changes, and the amenities whose assignment actually changes. */
function applyChanges(before: AmenityMap, changes: AmenityChanges): { after: AmenityMap; changed: string[] } {
  const remove = (changes.remove ?? []).map(String);
  const notSet = remove.filter((amenity) => !before.has(amenity));
  if (notSet.length > 0) {
    throw new InputError(`the object does not have amenities ${notSet.join(', ')}, so nothing was saved`);
  }
  const after: AmenityMap = new Map(before);
  for (const amenity of remove) after.delete(amenity);
  for (const change of changes.set ?? []) {
    const values = change.rooms === undefined ? ['0'] : [...new Set(change.rooms.map(String))];
    after.set(String(change.id_amenity), values);
  }
  const amenities = new Set([...before.keys(), ...after.keys()]);
  const changed = [...amenities].filter((amenity) => !sameValues(before.get(amenity), after.get(amenity)));
  if (changed.length === 0) {
    throw new InputError('nothing to change: the amenities are already set this way');
  }
  if (after.size === 0) {
    // The API requires the list; what an empty one does is not known.
    throw new InputError('removing every amenity is not supported, so nothing was saved');
  }
  return { after, changed: changed.sort((a, b) => Number(a) - Number(b)) };
}

const sameValues = (a: string[] | undefined, b: string[] | undefined) =>
  a !== undefined && b !== undefined && a.length === b.length && a.every((value) => b.includes(value));

/**
 * The map in the shape the panel sends (captured from it): each amenity's values as an object keyed by
 * position, the whole object as the number 0 and rooms as their ID strings —
 * { "1": { "0": 0 }, "14": { "0": "920072", "1": "920074" } }.
 */
function wireAmenities(amenities: AmenityMap): Record<string, Record<string, string | number>> {
  return Object.fromEntries(
    [...amenities].map(([amenity, values]) => [
      amenity,
      Object.fromEntries(values.map((value, index) => [String(index), value === '0' ? 0 : value])),
    ]),
  );
}

/** One amenity's assignment for the tool output; null when the amenity is not set. */
const assignment = (values: string[] | undefined) =>
  values === undefined
    ? null
    : { whole_object: values.includes('0'), rooms: values.filter((value) => value !== '0') };
/**
 * The amenity dictionary comes grouped by category name:
 * { "general": [{ id, name, category, deleted, ... }], "kitchen": [...] }.
 * It is flattened to one list; entries marked deleted are dropped unless asked for.
 */
export function presentAmenityDictionary(data: unknown, includeDeleted: boolean): unknown[] {
  const entries = Array.isArray(data) ? data : Object.values(asRecord(data)).flatMap(asArray);
  return entries
    .map(asRecord)
    .filter((entry) => includeDeleted || Number(entry.deleted ?? 0) !== 1)
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      category: entry.category,
      ...(includeDeleted ? { deleted: Number(entry.deleted ?? 0) === 1 } : {}),
    }));
}

/**
 * Amenities of an object or room come as a map from amenity ID to a list of
 * values: "0" means the whole object, any other value is the ID of a room the
 * amenity is limited to (confirmed on the live API). An account without
 * amenities gets an empty array instead of a map.
 */
export function presentAmenityAssignments(data: unknown): unknown[] {
  return Object.entries(Array.isArray(data) ? {} : asRecord(data)).map(([amenityId, rawValues]) => {
    const values = asArray(rawValues).map(String);
    return {
      id_amenity: amenityId,
      whole_object: values.includes('0'),
      rooms: values.filter((value) => value !== '0'),
    };
  });
}

export const amenityTools = [
  defineTool({
    operation: 'GET /api/v2/amentity/list/',
    title: 'List available amenities',
    description:
      'Lists every amenity BedBooking knows (parking, free WiFi, fridge…) with its ID, English name and category. ' +
      'Use it to name the IDs returned by bedbooking_amenities_get.',
    input: {
      include_deleted: z.boolean().default(false).describe('Also return amenities BedBooking has retired'),
    },
    request: () => ({}),
    output: (result, args) => ({ amenities: presentAmenityDictionary(result.data, args.include_deleted) }),
  }),

  defineTool({
    operation: 'GET /api/v2/amentity/index/id_object/{id_object}/id_room/{id_room}',
    title: 'Get amenities of an object or room',
    description:
      'Returns the amenities set for an object (property), or for one room when id_room is given. ' +
      'Each entry has id_amenity, whole_object (true when the whole property has it) and rooms (IDs of the rooms it is limited to). ' +
      'Names are in bedbooking_amenities_list_available.',
    input: { id_object: objectId, id_room: id('Room ID; the whole object when omitted').optional() },
    request: (args) => ({
      pathParams: { id_object: args.id_object, id_room: args.id_room },
      requiredPathParams: ['id_object'],
    }),
    output: (result) => ({ amenities: presentAmenityAssignments(result.data) }),
  }),

  defineTool({
    operation: 'POST /api/v2/amentity/index',
    title: 'Set amenities of an object and its rooms',
    description:
      'Sets which amenities the object (property) has and where: each amenity in `set` applies either to the ' +
      'whole object (no rooms given) or only to the listed rooms, replacing what it applied to before; amenities ' +
      'in `remove` are taken off entirely. Amenities not mentioned stay as they are: the current amenities are ' +
      'read first and sent back with the changes, since the API saves them all at once. Amenity IDs come from ' +
      'bedbooking_amenities_list_available, room IDs from bedbooking_rooms_list. Returns every amenity as sent ' +
      'and, for each changed one, what it applied to before and after; check it with bedbooking_amenities_get.',
    input: {
      id_object: objectId,
      set: z
        .array(
          z
            .object({
              id_amenity: id('Amenity ID'),
              rooms: z
                .array(id('Room ID'))
                .min(1)
                .max(500)
                .optional()
                .describe('Rooms the amenity is limited to; the whole object when omitted'),
            })
            .strict(),
        )
        .max(200)
        .optional()
        .describe('Amenities to add or change, each for the whole object or for the given rooms'),
      remove: z.array(id('Amenity ID')).max(200).optional().describe('Amenities to take off entirely'),
    },
    current: {
      operation: 'GET /api/v2/amentity/index/id_object/{id_object}/id_room/{id_room}',
      // Checked before the read: a call that changes nothing sends no request at all.
      request: (args) => {
        const set = (args.set ?? []).map((change) => change.id_amenity);
        const remove = args.remove ?? [];
        if (set.length === 0 && remove.length === 0) {
          throw new InputError('nothing to change: give amenities to set or to remove');
        }
        const twice = set.filter((amenity, index) => set.indexOf(amenity) !== index);
        if (twice.length > 0) throw new InputError(`amenities set more than once: ${twice.join(', ')}`);
        const both = set.filter((amenity) => remove.includes(amenity));
        if (both.length > 0) throw new InputError(`amenities both set and removed: ${both.join(', ')}`);
        return { pathParams: { id_object: args.id_object }, requiredPathParams: ['id_object'] };
      },
    },
    request: (args, current) => {
      const { after } = applyChanges(currentAmenities(current), args);
      return { json: { id_object: args.id_object, amentities: wireAmenities(after) } };
    },
    output: (_result, args, current) => {
      const before = currentAmenities(current);
      const { after, changed } = applyChanges(before, args);
      return {
        amenities: presentAmenityAssignments(Object.fromEntries(after)),
        changed: changed.map((amenity) => ({
          id_amenity: amenity,
          before: assignment(before.get(amenity)),
          after: assignment(after.get(amenity)),
        })),
      };
    },
  }),
];
