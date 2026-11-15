import { z } from 'zod';
import { objectId } from './prices.js';
import { asArray, asRecord, defineTool, id } from './types.js';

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
];
