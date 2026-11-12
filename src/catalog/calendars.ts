import { asArray, asRecord, calendarId, compact, defineTool, isoDateTime, toUnixSeconds } from './types.js';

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
    description:
      'Returns the days manually marked in the calendar (highlighted days such as holidays or events). These are not reservations.',
    input: { id_calendar: calendarId },
    request: (args) => ({
      pathParams: { id_calendar: args.id_calendar },
      requiredPathParams: ['id_calendar'],
    }),
    output: (result) => ({
      marked_days: asArray(result.data)
        .map((day) => asRecord(day).marked_day)
        .filter((day): day is string => typeof day === 'string')
        .sort(),
    }),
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
