import { z } from 'zod';
import {
  asArray,
  asRecord,
  board,
  calendarId,
  childrenAges,
  compact,
  defineTool,
  id,
  InputError,
  isoDate,
  isoDateTime,
  page,
  pagination,
  toUnixSeconds,
} from './types.js';

/**
 * Drops fields the model must not see. `ical_token` unlocks the room's public
 * iCal feed, so it is a credential rather than room data.
 */
export function presentRoom(raw: unknown): unknown {
  const room = { ...asRecord(raw) };
  delete room.ical_token;
  return compact(room);
}

export const roomTools = [
  defineTool({
    operation:
      'GET /api/v2/room/index/id_calendar/{id_calendar}/modify_date/{modify_date}/page_size/{page_size}/page/{page}',
    title: 'List rooms',
    description:
      'Lists the rooms (apartments, units) of a calendar with name, capacity, beds, type and channel mappings. Use it to find room IDs.',
    input: {
      id_calendar: calendarId,
      modified_since: isoDateTime('Only rooms changed at or after this moment').optional(),
      page,
      page_size: z.number().int().min(10).max(500).default(100).describe('Rooms per page (10–500)'),
    },
    request: (args) => ({
      pathParams: {
        id_calendar: args.id_calendar,
        modify_date: args.modified_since === undefined ? undefined : toUnixSeconds(args.modified_since),
        page_size: args.page_size,
        page: args.page,
      },
      requiredPathParams: ['id_calendar', 'page_size', 'page'],
    }),
    output: (result, args) => ({
      pagination: pagination(result.meta, args.page),
      rooms: asArray(result.data).map(presentRoom),
    }),
  }),

  defineTool({
    operation: 'GET /api/v2/room/index/id_room/{id_room}/id_calendar/{id_calendar}',
    title: 'Get room',
    description:
      'Returns one room with all its details: name, description, address, capacity, beds, type, cleaning settings and channel mappings.',
    input: { id_room: id('Room ID'), id_calendar: calendarId },
    request: (args) => ({
      pathParams: { id_room: args.id_room, id_calendar: args.id_calendar },
      requiredPathParams: ['id_room', 'id_calendar'],
    }),
    output: (result) => presentRoom(asArray(result.data)[0] ?? result.data),
  }),

  defineTool({
    operation: 'POST /api/v2/room/free',
    title: 'Find free rooms',
    description:
      'Finds rooms that are free for the whole period and fit the party, with the price of the stay. Changes nothing. ' +
      'An empty result means no room is available or no prices are defined for those dates.',
    input: {
      date_from: isoDate('Arrival date'),
      date_to: isoDate('Departure date'),
      adults: z.number().int().min(1).describe('Number of adults'),
      children_ages: childrenAges,
      board,
    },
    request: (args) => {
      if (args.date_from >= args.date_to) throw new InputError('date_to must be after date_from');
      return {
        form: {
          date_from: args.date_from,
          date_to: args.date_to,
          adults: args.adults,
          kids: args.children_ages.length,
          kidsAge: args.children_ages,
          food: args.board,
        },
      };
    },
    output: (result) => ({ rooms: asArray(result.data).map(presentRoom) }),
  }),
];
