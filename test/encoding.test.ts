import { describe, expect, test } from 'vitest';
import { buildPath, encodeForm, EncodingError } from '../src/api/encoding.js';

describe('buildPath', () => {
  test('fills placeholders and keeps the template shape', () => {
    expect(
      buildPath('/api/v2/room/index/id_room/{id_room}/id_calendar/{id_calendar}', {
        id_room: 7,
        id_calendar: 12,
      }),
    ).toBe('/api/v2/room/index/id_room/7/id_calendar/12');
  });

  test('preserves a trailing slash, which some endpoints have and some do not', () => {
    expect(buildPath('/api/v2/misc/roomtypes/lang/{lang}/', { lang: 'pl' })).toBe(
      '/api/v2/misc/roomtypes/lang/pl/',
    );
    expect(buildPath('/api/v2/misc/currency/')).toBe('/api/v2/misc/currency/');
    expect(buildPath('/api/v2/calendar/index')).toBe('/api/v2/calendar/index');
  });

  test('drops an optional placeholder together with its key segment', () => {
    const template =
      '/api/v2/pricemulti/index/id_object/{id_object}/id_calendar/{id_calendar}/start/{start}/end/{end}/id_room/{id_room}/';
    expect(
      buildPath(template, { id_object: 1, id_calendar: 2, start: '2027-07-01', end: '2027-07-31' }),
    ).toBe('/api/v2/pricemulti/index/id_object/1/id_calendar/2/start/2027-07-01/end/2027-07-31/');
    expect(buildPath(template, { id_object: 1, id_calendar: 2, id_room: null })).toBe(
      '/api/v2/pricemulti/index/id_object/1/id_calendar/2/',
    );
  });

  test('a missing required parameter is an error, not a silently shorter path', () => {
    expect(() =>
      buildPath('/api/v2/calendar/index/id_calendar/{id_calendar}', {}, { required: ['id_calendar'] }),
    ).toThrow(/"id_calendar" is required/);
  });

  test('appends extra filters as key/value segments, skipping absent ones', () => {
    expect(
      buildPath(
        '/api/v2/reservation/list/id_calendar/{id_calendar}/page/{page}',
        { id_calendar: 3, page: 1 },
        { extra: { date_from: '2027-01-01', stage: undefined, id_room: 9 } },
      ),
    ).toBe('/api/v2/reservation/list/id_calendar/3/page/1/date_from/2027-01-01/id_room/9');
  });

  test('rejects a parameter the template does not have, instead of ignoring a typo', () => {
    expect(() => buildPath('/api/v2/room/index/id_room/{id_room}', { id_rom: 1 })).toThrow(
      /"id_rom" is not part of/,
    );
  });

  test('percent-encodes values', () => {
    expect(buildPath('/x/kids_age/{kids_age}', { kids_age: '5,7' })).toBe('/x/kids_age/5%2C7');
    expect(buildPath('/x/q/{q}', { q: 'a b&c=d' })).toBe('/x/q/a%20b%26c%3Dd');
  });

  test('encodes booleans the way the API expects flags', () => {
    expect(buildPath('/x/flag/{flag}', { flag: true })).toBe('/x/flag/1');
  });

  test.each([
    ['slash', '1/../../user/password'],
    ['backslash', '1\\2'],
    ['parent directory', '..'],
    ['current directory', '.'],
    ['empty', ''],
    ['query separator', '1?delete_all=1'],
    ['fragment', '1#x'],
    ['line break', '1\n2'],
    ['NUL', '1\u00002'],
  ])('refuses a value that could change which endpoint is called: %s', (_name, value) => {
    expect(() => buildPath('/api/v2/room/index/id_room/{id_room}', { id_room: value })).toThrow(
      EncodingError,
    );
    expect(() => buildPath('/api/v2/room/index', {}, { extra: { id_room: value } })).toThrow(EncodingError);
  });

  test('refuses non-finite numbers and malformed extra names', () => {
    expect(() => buildPath('/x/id/{id}', { id: Number.NaN })).toThrow(EncodingError);
    expect(() => buildPath('/x', {}, { extra: { 'a/b': 1 } })).toThrow(/invalid path parameter name/);
  });
});

describe('encodeForm', () => {
  const decode = (body: string) => [...new URLSearchParams(body).entries()];

  test('encodes scalars and skips absent values', () => {
    expect(decode(encodeForm({ id_calendar: 5, name: 'Pokój 1', note: undefined, extra: null }))).toEqual([
      ['id_calendar', '5'],
      ['name', 'Pokój 1'],
    ]);
  });

  test('keeps zero, false and empty strings, which are meaningful values', () => {
    expect(decode(encodeForm({ kids: 0, deleted: false, description: '' }))).toEqual([
      ['kids', '0'],
      ['deleted', '0'],
      ['description', ''],
    ]);
  });

  test('repeats array values under key[], without doubling existing brackets', () => {
    expect(decode(encodeForm({ days: ['2027-07-01', '2027-07-02'], 'rooms[]': [3, 4] }))).toEqual([
      ['days[]', '2027-07-01'],
      ['days[]', '2027-07-02'],
      ['rooms[]', '3'],
      ['rooms[]', '4'],
    ]);
  });

  test('escapes separators so a value cannot inject another field', () => {
    const body = encodeForm({ client_name: 'Jan&id_room=99', description: 'a=b' });
    expect(body).not.toContain('&id_room=99');
    expect(decode(body)).toEqual([
      ['client_name', 'Jan&id_room=99'],
      ['description', 'a=b'],
    ]);
  });

  test('rejects nested objects rather than sending "[object Object]"', () => {
    expect(() => encodeForm({ prices: { a: 1 } as never })).toThrow(EncodingError);
  });
});
