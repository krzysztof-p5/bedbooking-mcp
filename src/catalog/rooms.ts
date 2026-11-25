import { z } from 'zod';
import type { ApiResult } from '../api/client.js';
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

/** A current value as the form sends it; a missing one is left out rather than sent empty. */
function sendBack(value: unknown): string | number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return value;
  return undefined;
}

/** Room kinds as the API numbers them (`type`). */
export const ROOM_TYPES = {
  room: 1,
  apartment: 2,
  house: 3,
  studio: 4,
  bungalow: 5,
  camper: 6,
  villa: 7,
  tent: 8,
  lodge: 9,
  bed: 10,
  boat: 11,
  large_house: 12,
} as const;
const roomType = z.enum(Object.keys(ROOM_TYPES) as [keyof typeof ROOM_TYPES, ...(keyof typeof ROOM_TYPES)[]]);

/** Housekeeping state (`room_service_cleaning_stage`). */
export const CLEANING_STATUS = { waiting: 0, in_progress: 1, cleaned: 2 } as const;
const cleaningStatus = z.enum(['waiting', 'in_progress', 'cleaned']);

/** Tool argument → form field, for the fields the tool can change. */
const CHANGEABLE = {
  name: 'name',
  description: 'description',
  capacity: 'capacity',
  type: 'type',
  single_beds: 'singleBed',
  double_beds: 'doubleBed',
  additional_beds: 'additional_beds',
  show_in_search: 'show_in_search',
  cleaning_status: 'room_service_cleaning_stage',
  size: 'size',
  additional_equipment: 'additional_equipment',
} as const;

/**
 * Form fields of `room/update` that the tool never changes but sends back as they are, so that the
 * save cannot reset them even if the API replaces the whole record: display position (bedbooking_rooms_sort
 * is meant for it), housekeeping timestamps, colour and `fixed_price`, whose meaning is not known.
 * `size` and `additional_equipment` are not in the documented form, yet a save without them clears both
 * and the API does accept them (seen on the live API, 2026-11-25): they are changeable, and always sent.
 */
const KEPT = [
  'position',
  'room_service_cleaning',
  'room_service_bedding',
  'room_service_towels',
  'custom_color',
  'fixed_price',
] as const;

/** Form fields the save cannot go without: a room always has them. */
const REQUIRED = ['name', 'capacity', 'type'] as const;

const beds = (what: string) => z.number().int().min(0).max(50).describe(what);
const roomName = z.string().trim().min(1).max(100).describe('Room name shown in the calendar');
const roomDescription = z
  .string()
  .max(5000)
  .describe('Room description for the booking widget; "" clears it');
const roomCapacity = z.number().int().min(1).max(50).describe('Number of people the room sleeps');
const showInSearch = z.boolean().describe('Whether the booking widget search offers this room to guests');

const ROOM_LIST =
  'GET /api/v2/room/index/id_calendar/{id_calendar}/modify_date/{modify_date}/page_size/{page_size}/page/{page}';
/** Largest page the room list gives; a calendar with more rooms cannot be sorted by this tool. */
const ROOM_LIST_MAX = 500;

/** Days ahead in which a reservation stops a room from being deleted. */
export const DELETE_LOOKAHEAD_DAYS = 3 * 366;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** Rooms of the calendar from the list read before the save, without deleted ones. */
function calendarRooms(current: ApiResult | undefined): Room[] {
  const rooms = asArray(current?.data).map(asRecord);
  if (rooms.length === 0) {
    throw new InputError('could not read the rooms of the calendar, so nothing was saved');
  }
  if (Number(current?.meta.count ?? rooms.length) > rooms.length) {
    throw new InputError(`the calendar has more than ${ROOM_LIST_MAX} rooms; this tool cannot sort them`);
  }
  return rooms.filter((room) => String(room.deleted ?? '0') !== '1');
}

type Room = Record<string, unknown>;

/** The room read before the save. Without it nothing is sent: the form could lose the fields left out. */
function currentRoom(current: ApiResult | undefined, id_room: number): Room {
  const room = asRecord(asArray(current?.data)[0] ?? current?.data);
  if (Object.keys(room).length === 0) {
    throw new InputError(`could not read room ${id_room}, so nothing was saved`);
  }
  if (String(room.id) !== String(id_room)) {
    throw new InputError(`the API returned a different room than ${id_room}, so nothing was saved`);
  }
  if (String(room.deleted) === '1') {
    throw new InputError(`room ${id_room} is deleted, so nothing was saved`);
  }
  for (const key of REQUIRED) {
    if (room[key] === undefined || room[key] === null || room[key] === '') {
      throw new InputError(`the current room has no "${key}", so nothing was saved`);
    }
  }
  return room;
}

export const roomTools = [
  defineTool({
    operation: ROOM_LIST,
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
    operation: 'POST /api/v2/room/update/',
    title: 'Update room',
    description:
      'Changes a room: name, description, capacity, kind, beds, floor area, extra equipment, visibility in the ' +
      'booking widget search, or housekeeping status. Fields left out keep their current values (the room is read just before saving). ' +
      'Address, title and channel mappings cannot be changed here. Whether Booking.com or Airbnb listings follow ' +
      'the change has not been verified. Returns the room as saved.',
    input: {
      id_room: id('Room ID'),
      id_calendar: calendarId,
      name: roomName.optional(),
      description: roomDescription.optional(),
      capacity: roomCapacity.optional(),
      type: roomType.optional().describe('Kind of accommodation'),
      single_beds: beds('Number of single beds').optional(),
      double_beds: beds('Number of double beds').optional(),
      additional_beds: beds('Number of extra beds').optional(),
      show_in_search: showInSearch.optional(),
      size: z.number().min(0).max(10_000).optional().describe('Floor area in square metres'),
      additional_equipment: z
        .string()
        .max(2000)
        .optional()
        .describe('Extra equipment of the room, as free text; "" clears it'),
      cleaning_status: cleaningStatus
        .optional()
        .describe('Housekeeping status: waiting, in_progress or cleaned'),
    },
    current: {
      operation: 'GET /api/v2/room/index/id_room/{id_room}/id_calendar/{id_calendar}',
      // Checked before the read: a call that changes nothing sends no request at all.
      request: (args) => {
        const { id_room, id_calendar, ...changes } = args;
        if (Object.values(changes).every((value) => value === undefined)) {
          throw new InputError(
            `nothing to change: give at least one of ${Object.keys(CHANGEABLE).join(', ')}`,
          );
        }
        return { pathParams: { id_room, id_calendar }, requiredPathParams: ['id_room', 'id_calendar'] };
      },
    },
    request: (args, current) => {
      const { id_room, id_calendar, ...changes } = args;
      const room = currentRoom(current, id_room);
      const given: Record<keyof typeof CHANGEABLE, string | number | undefined> = {
        name: changes.name,
        description: changes.description,
        capacity: changes.capacity,
        type: changes.type === undefined ? undefined : ROOM_TYPES[changes.type],
        single_beds: changes.single_beds,
        double_beds: changes.double_beds,
        additional_beds: changes.additional_beds,
        show_in_search: changes.show_in_search === undefined ? undefined : changes.show_in_search ? 1 : 0,
        cleaning_status:
          changes.cleaning_status === undefined ? undefined : CLEANING_STATUS[changes.cleaning_status],
        size: changes.size,
        additional_equipment: changes.additional_equipment,
      };
      const form: Record<string, string | number | undefined> = { id_room, id_calendar };
      for (const [name, key] of Object.entries(CHANGEABLE)) {
        form[key] = given[name as keyof typeof CHANGEABLE] ?? sendBack(room[key]);
      }
      for (const key of KEPT) form[key] = sendBack(room[key]);
      return { form };
    },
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

  defineTool({
    operation: 'POST /api/v2/room/index/',
    title: 'Create room',
    description:
      'Adds a room to a calendar. The new room has no prices and no Booking.com, Airbnb or iCal connection; set prices ' +
      'with bedbooking_prices_set and floor area or extra equipment with bedbooking_rooms_update. Adding a room may ' +
      'change the BedBooking subscription fee, so confirm with the user first. Returns the created room with its ID.',
    input: {
      id_calendar: calendarId,
      name: roomName,
      capacity: roomCapacity,
      type: roomType.describe('Kind of accommodation'),
      description: roomDescription.optional(),
      single_beds: beds('Number of single beds').optional(),
      double_beds: beds('Number of double beds').optional(),
      additional_beds: beds('Number of extra beds').optional(),
      show_in_search: showInSearch.optional(),
    },
    request: (args) => ({
      form: {
        id_calendar: args.id_calendar,
        name: args.name,
        capacity: args.capacity,
        type: ROOM_TYPES[args.type],
        description: args.description,
        singleBed: args.single_beds,
        doubleBed: args.double_beds,
        additional_beds: args.additional_beds,
        show_in_search: args.show_in_search === undefined ? undefined : args.show_in_search ? 1 : 0,
      },
    }),
    output: (result) => presentRoom(asArray(result.data)[0] ?? result.data),
  }),

  defineTool({
    operation: 'POST /api/v2/room/sort',
    title: 'Sort rooms',
    description:
      'Sets the order of rooms in the calendar. Give every room of the calendar, each once, in the new order ' +
      '(the current rooms are read first and a list missing any of them is refused). Returns the new order with names.',
    input: {
      id_calendar: calendarId,
      room_ids: z
        .array(id('Room ID'))
        .min(1)
        .max(ROOM_LIST_MAX)
        .describe('IDs of all rooms of the calendar in the new order, first one on top'),
    },
    current: {
      operation: ROOM_LIST,
      // Checked before the read: a list with a duplicate sends no request at all.
      request: (args) => {
        if (new Set(args.room_ids).size !== args.room_ids.length) {
          throw new InputError('room_ids lists a room more than once');
        }
        return {
          pathParams: { id_calendar: args.id_calendar, page_size: ROOM_LIST_MAX, page: 1 },
          requiredPathParams: ['id_calendar', 'page_size', 'page'],
        };
      },
    },
    request: (args, current) => {
      const known = new Set(calendarRooms(current).map((room) => String(room.id)));
      const given = new Set(args.room_ids.map(String));
      const unknown = [...given].filter((roomId) => !known.has(roomId));
      if (unknown.length > 0) {
        throw new InputError(
          `not rooms of calendar ${args.id_calendar}: ${unknown.join(', ')}; nothing was saved`,
        );
      }
      const missing = [...known].filter((roomId) => !given.has(roomId));
      if (missing.length > 0) {
        throw new InputError(`every room must be listed; missing: ${missing.join(', ')}; nothing was saved`);
      }
      return { form: { rooms: args.room_ids } };
    },
    output: (_result, args, current) => {
      const names = new Map(calendarRooms(current).map((room) => [String(room.id), room.name]));
      return { order: args.room_ids.map((roomId) => ({ id: roomId, name: names.get(String(roomId)) })) };
    },
  }),

  defineTool({
    operation: 'DELETE /api/v2/room/index/id_room/{id_room}',
    title: 'Delete room',
    description:
      'Deletes a room from the calendar. It cannot be restored through this server. Refused while the room has any ' +
      'reservation from today on (cancel or move those first). What happens to its past reservations, prices and a ' +
      'Booking.com or Airbnb connection has not been verified: check the room with bedbooking_rooms_get first, and ' +
      'always confirm with the user, naming the room, before deleting.',
    input: { id_room: id('Room ID'), id_calendar: calendarId },
    current: {
      operation:
        'GET /api/v2/reservation/list/id_calendar/{id_calendar}/modify_date/{modify_date}/page_size/{page_size}/page/{page}',
      request: (args) => {
        const today = new Date();
        return {
          pathParams: { id_calendar: args.id_calendar, modify_date: 0, page_size: 10, page: 1 },
          requiredPathParams: ['id_calendar', 'modify_date', 'page_size', 'page'],
          extraPathParams: {
            date_from: isoDay(today),
            date_to: isoDay(new Date(today.getTime() + DELETE_LOOKAHEAD_DAYS * 86_400_000)),
            id_room: args.id_room,
          },
        };
      },
    },
    request: (args, current) => {
      if (current === undefined || !Array.isArray(current.data)) {
        throw new InputError(
          `could not check the reservations of room ${args.id_room}, so nothing was deleted`,
        );
      }
      const upcoming = current.data.map(asRecord);
      const total = Math.max(upcoming.length, Number(current.meta.count ?? 0) || 0);
      if (total > 0) {
        const examples = upcoming.slice(0, 3).map((reservation) => reservation.id);
        throw new InputError(
          `room ${args.id_room} has ${total} reservation(s) from today on` +
            (examples.length > 0 ? ` (e.g. ${examples.join(', ')})` : '') +
            '; cancel or move them first. Nothing was deleted',
        );
      }
      return { pathParams: { id_room: args.id_room }, requiredPathParams: ['id_room'] };
    },
    output: (result, args) => {
      const deleted = asRecord(asArray(result.data)[0] ?? result.data);
      // The API answers with the ID of the deleted room; anything else is not a confirmation.
      if (String(deleted.id_room) !== String(args.id_room)) {
        throw new Error(
          `BedBooking did not confirm that room ${args.id_room} was deleted; check it with bedbooking_rooms_list`,
        );
      }
      return { deleted: true, id_room: args.id_room };
    },
  }),
];
