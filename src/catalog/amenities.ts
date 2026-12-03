import { z } from 'zod';
import type { ApiResult } from '../api/client.js';
import { objectId } from './prices.js';
import { asArray, asRecord, defineTool, id, InputError } from './types.js';

const amenityIds = (what: string) =>
  z
    .array(id('Amenity ID'))
    .max(200)
    .optional()
    .describe(`${what} (IDs from bedbooking_amenities_list_available)`);

/**
 * The amenities of the whole object, read before the save. The API takes the object's list as a whole,
 * so the tool sends the current list with the changes applied. Amenities limited to some rooms are
 * stored in the same map; what an object save does to them is not known yet (the room format is still
 * to be confirmed from the panel), so while any exist the tool saves nothing rather than risk them.
 */
function wholeObjectAmenities(current: ApiResult | undefined): Set<string> {
  if (current === undefined)
    throw new InputError('could not read the current amenities, so nothing was saved');
  // An object without amenities is returned as an empty array instead of a map.
  const data = current.data;
  if (Array.isArray(data)) {
    if (data.length > 0)
      throw new InputError('the current amenities are not in the expected shape, so nothing was saved');
    return new Set();
  }
  if (data === null || typeof data !== 'object') {
    throw new InputError('could not read the current amenities, so nothing was saved');
  }
  const assignments = presentAmenityAssignments(data) as {
    id_amenity: string;
    whole_object: boolean;
    rooms: string[];
  }[];
  const limited = assignments.filter((entry) => entry.rooms.length > 0).map((entry) => entry.id_amenity);
  if (limited.length > 0) {
    throw new InputError(
      `amenities ${limited.join(', ')} are limited to some rooms; how an object save treats them is not verified yet, ` +
        'so nothing was saved',
    );
  }
  return new Set(assignments.filter((entry) => entry.whole_object).map((entry) => entry.id_amenity));
}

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
    title: 'Set amenities of an object',
    description:
      'Adds and/or removes amenities of the whole object (property). The current amenities are read first and ' +
      'sent back with the changes, since the API saves the list as a whole. Refused while the object has amenities ' +
      'limited to some rooms (that case is not verified yet). Returns the list that was sent, with what was added ' +
      'and removed; check it with bedbooking_amenities_get.',
    input: {
      id_object: objectId,
      add: amenityIds('Amenities to add'),
      remove: amenityIds('Amenities to remove'),
    },
    current: {
      operation: 'GET /api/v2/amentity/index/id_object/{id_object}/id_room/{id_room}',
      // Checked before the read: a call that changes nothing sends no request at all.
      request: (args) => {
        const add = args.add ?? [];
        const remove = args.remove ?? [];
        if (add.length === 0 && remove.length === 0) {
          throw new InputError('nothing to change: give amenities to add or to remove');
        }
        const both = add.filter((amenity) => remove.includes(amenity));
        if (both.length > 0) throw new InputError(`amenities both added and removed: ${both.join(', ')}`);
        return { pathParams: { id_object: args.id_object }, requiredPathParams: ['id_object'] };
      },
    },
    request: (args, current) => {
      const amenities = wholeObjectAmenities(current);
      const notSet = (args.remove ?? []).map(String).filter((amenity) => !amenities.has(amenity));
      if (notSet.length > 0) {
        throw new InputError(`the object does not have amenities ${notSet.join(', ')}, so nothing was saved`);
      }
      const saved = new Set(amenities);
      for (const amenity of args.add ?? []) saved.add(String(amenity));
      for (const amenity of args.remove ?? []) saved.delete(String(amenity));
      if (saved.size === amenities.size && [...saved].every((amenity) => amenities.has(amenity))) {
        throw new InputError('nothing to change: the object already has exactly these amenities');
      }
      if (saved.size === 0) {
        // The API requires the list; what an empty one does is not known.
        throw new InputError('removing every amenity is not supported, so nothing was saved');
      }
      return { form: { id_object: args.id_object, amentities: sortedIds(saved) } };
    },
    output: (_result, args, current) => {
      const before = wholeObjectAmenities(current);
      const after = new Set(before);
      for (const amenity of args.add ?? []) after.add(String(amenity));
      for (const amenity of args.remove ?? []) after.delete(String(amenity));
      return {
        amenities: sortedIds(after),
        added: sortedIds(new Set([...after].filter((amenity) => !before.has(amenity)))),
        removed: sortedIds(new Set([...before].filter((amenity) => !after.has(amenity)))),
      };
    },
  }),
];

const sortedIds = (ids: Set<string>) => [...ids].map(Number).sort((a, b) => a - b);
