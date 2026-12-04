import { z } from 'zod';
import {
  asArray,
  asRecord,
  calendarId,
  compact,
  defineTool,
  isoDate,
  isoDateTime,
  NOT_VERIFIED_LIVE,
  toUnixSeconds,
} from './types.js';

/** Marked days from an API list of { marked_day } records, sorted. */
const markedDays = (data: unknown): string[] =>
  asArray(data)
    .map((day) => asRecord(day).marked_day)
    .filter((day): day is string => typeof day === 'string')
    .sort();

const days = (what: string) =>
  z.array(isoDate('Day')).min(1).max(366).describe(`${what} (YYYY-MM-DD each, at most 366)`);

/** The days as sent: duplicates removed, in date order. */
const uniqueSorted = (list: readonly string[]) => [...new Set(list)].sort();

const MARKED_DAYS_NOTE =
  'Marked days are days highlighted in the BedBooking calendar view, for the whole calendar (not per room). ' +
  'BedBooking does not document what they are for; they are not reservations. If the user asks to mark a day for one room, explain this.';

export const calendarTools = [
  defineTool({
    operation: 'GET /api/v2/calendar/index',
    title: 'List calendars',
    description:
      'Lists the calendars of the account. Most other tools need a calendar ID (id_calendar) — call this first to get it.',
    input: {},
    request: () => ({}),
    output: (result) => ({ calendars: compact(asArray(result.data)) }),
  }),

  defineTool({
    operation: 'GET /api/v2/calendar/index/id_calendar/{id_calendar}',
    title: 'Get calendar',
    description: 'Returns one calendar: its owner, role of the signed-in user and expiry date.',
    input: { id_calendar: calendarId },
    request: (args) => ({
      pathParams: { id_calendar: args.id_calendar },
      requiredPathParams: ['id_calendar'],
    }),
    output: (result) => compact(asArray(result.data)[0] ?? result.data),
  }),

  defineTool({
    operation: 'GET /api/v2/calendar/days/id_calendar/{id_calendar}',
    title: 'Get marked days',
    description: `Returns the days marked in the calendar. ${MARKED_DAYS_NOTE}`,
    input: { id_calendar: calendarId },
    request: (args) => ({
      pathParams: { id_calendar: args.id_calendar },
      requiredPathParams: ['id_calendar'],
    }),
    output: (result) => ({ marked_days: markedDays(result.data) }),
  }),

  defineTool({
    operation: 'POST /api/v2/calendar/addday/',
    title: 'Mark days',
    description: `Marks the given days in the calendar, keeping the days already marked. ${MARKED_DAYS_NOTE}`,
    input: { id_calendar: calendarId, days: days('Days to mark') },
    request: (args) => ({ form: { id_calendar: args.id_calendar, 'days[]': uniqueSorted(args.days) } }),
    output: (_result, args) => ({ id_calendar: args.id_calendar, marked: uniqueSorted(args.days) }),
  }),

  defineTool({
    operation: 'POST /api/v2/calendar/delday/',
    title: 'Unmark days',
    description: `Removes the mark from the given days; other marked days stay. Days that are not marked are ignored. ${MARKED_DAYS_NOTE} ${NOT_VERIFIED_LIVE}`,
    input: { id_calendar: calendarId, days: days('Days to unmark') },
    request: (args) => ({ form: { id_calendar: args.id_calendar, 'days[]': uniqueSorted(args.days) } }),
    output: (_result, args) => ({ id_calendar: args.id_calendar, unmarked: uniqueSorted(args.days) }),
  }),

  defineTool({
    operation: 'POST /api/v2/calendar/days/',
    title: 'Replace marked days',
    description:
      'Replaces ALL marked days of the calendar with the given list: every day not on the list loses its mark. ' +
      'To add or remove a few days use bedbooking_calendar_days_add or bedbooking_calendar_days_remove instead. ' +
      `Read the current list with bedbooking_calendar_days_get and confirm with the user first. ${MARKED_DAYS_NOTE} ${NOT_VERIFIED_LIVE}`,
    input: { id_calendar: calendarId, days: days('The complete new set of marked days') },
    request: (args) => ({ form: { id_calendar: args.id_calendar, 'days[]': uniqueSorted(args.days) } }),
    output: (result) => ({ marked_days: markedDays(result.data) }),
  }),

  defineTool({
    operation: 'GET /api/v2/misc/changeinfo/last_sync_date/{last_sync_date}/id_calendar/{id_calendar}/',
    title: 'Check calendar for changes',
    description:
      'Tells whether anything in the calendar changed since a given moment. Returns { modified: true|false }.',
    input: { id_calendar: calendarId, since: isoDateTime('Moment to compare against') },
    request: (args) => ({
      pathParams: { last_sync_date: toUnixSeconds(args.since), id_calendar: args.id_calendar },
      requiredPathParams: ['last_sync_date', 'id_calendar'],
    }),
    output: (result) => ({ modified: asRecord(result.data).modified === true }),
  }),
];
