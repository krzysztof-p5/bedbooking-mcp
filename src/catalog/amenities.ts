import { objectId } from './prices.js';
import { asArray, compact, defineTool, id } from './types.js';

export const amenityTools = [
  defineTool({
    operation: 'GET /api/v2/amentity/list/',
    title: 'List available amenities',
    description: 'Lists every amenity BedBooking knows (Wi-Fi, parking, kitchen…) with its ID.',
    input: {},
    request: () => ({}),
    output: (result) => ({ amenities: compact(asArray(result.data)) }),
  }),

  defineTool({
    operation: 'GET /api/v2/amentity/index/id_object/{id_object}/id_room/{id_room}',
    title: 'Get amenities of an object or room',
    description:
      'Returns the amenities set for an object (property) or, when id_room is given, for one of its rooms.',
    input: { id_object: objectId, id_room: id('Room ID; the object itself when omitted').optional() },
    request: (args) => ({
      pathParams: { id_object: args.id_object, id_room: args.id_room },
      requiredPathParams: ['id_object'],
    }),
    output: (result) => ({ amenities: compact(asArray(result.data)) }),
  }),
];
