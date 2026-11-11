import { describe, expect, test } from 'vitest';
import { ConfigError, parseConfig } from '../src/config.js';

const knownGroups = ['reservations', 'rooms', 'prices'];
const knownTools = ['bedbooking_rooms_list', 'bedbooking_rooms_delete'];
const parse = (argv: string[] = [], env: Record<string, string> = {}) =>
  parseConfig({ argv, env, knownGroups, knownTools });

describe('defaults', () => {
  test('with no configuration the server is read-only, non-destructive, all groups capped at read', () => {
    const config = parse();
    expect(config.mode).toBe('read-only');
    expect(config.allowDestructive).toBe(false);
    expect(config.dryRun).toBe(false);
    expect([...config.groups]).toEqual([
      ['reservations', 'ro'],
      ['rooms', 'ro'],
      ['prices', 'ro'],
    ]);
    expect(config.denyTools.size).toBe(0);
  });

  test('empty boolean and mode variables fall back to the safe defaults', () => {
    const config = parse([], {
      BEDBOOKING_MODE: '',
      BEDBOOKING_ALLOW_DESTRUCTIVE: '',
      BEDBOOKING_DRY_RUN: ' ',
    });
    expect(config).toMatchObject({ mode: 'read-only', allowDestructive: false, dryRun: false });
  });
});

describe('mode', () => {
  test('read-write lifts the default group cap to rw', () => {
    const config = parse([], { BEDBOOKING_MODE: 'read-write' });
    expect(config.mode).toBe('read-write');
    expect(new Set(config.groups.values())).toEqual(new Set(['rw']));
  });

  test('a flag overrides the environment variable', () => {
    expect(parse(['--mode', 'read-only'], { BEDBOOKING_MODE: 'read-write' }).mode).toBe('read-only');
    expect(parse(['--mode=read-write'], { BEDBOOKING_MODE: 'read-only' }).mode).toBe('read-write');
  });

  test.each(['readwrite', 'rw', 'READ-WRITE', 'admin'])('rejects unknown mode %j', (mode) => {
    expect(() => parse([], { BEDBOOKING_MODE: mode })).toThrow(ConfigError);
  });
});

describe('destructive operations', () => {
  test('can be enabled together with read-write, by flag or variable', () => {
    expect(parse(['--mode', 'read-write', '--allow-destructive']).allowDestructive).toBe(true);
    expect(
      parse([], { BEDBOOKING_MODE: 'read-write', BEDBOOKING_ALLOW_DESTRUCTIVE: 'true' }).allowDestructive,
    ).toBe(true);
  });

  test('are a configuration error in read-only mode instead of being silently ignored', () => {
    expect(() => parse(['--allow-destructive'])).toThrow(/require the read-write mode/);
    expect(() => parse([], { BEDBOOKING_ALLOW_DESTRUCTIVE: '1' })).toThrow(ConfigError);
  });

  test('reject values that are not clearly true or false', () => {
    expect(() => parse([], { BEDBOOKING_MODE: 'read-write', BEDBOOKING_ALLOW_DESTRUCTIVE: 'yes' })).toThrow(
      /BEDBOOKING_ALLOW_DESTRUCTIVE must be/,
    );
  });
});

describe('groups', () => {
  test('only listed groups are enabled', () => {
    const config = parse(['--groups', 'rooms, reservations']);
    expect([...config.groups.keys()]).toEqual(['rooms', 'reservations']);
  });

  test('suffixes set a per-group cap; groups without one follow the mode', () => {
    const config = parse(['--mode', 'read-write', '--groups', 'reservations:rw,prices:ro,rooms']);
    expect(Object.fromEntries(config.groups)).toEqual({ reservations: 'rw', prices: 'ro', rooms: 'rw' });
  });

  test(':rw cannot raise a group above a read-only mode', () => {
    expect(() => parse(['--groups', 'reservations:rw'])).toThrow(/mode is read-only/);
  });

  test('a flag overrides the environment variable', () => {
    const config = parse(['--groups', 'rooms'], { BEDBOOKING_GROUPS: 'prices' });
    expect([...config.groups.keys()]).toEqual(['rooms']);
  });

  test.each([
    ['unknown group', 'reservations,invoicez', /unknown group "invoicez"/],
    ['unknown suffix', 'rooms:admin', /invalid group entry/],
    ['double suffix', 'rooms:ro:rw', /invalid group entry/],
    ['duplicate', 'rooms,rooms:ro', /more than once/],
  ])('rejects %s', (_name, value, message) => {
    expect(() => parse([], { BEDBOOKING_MODE: 'read-write', BEDBOOKING_GROUPS: value })).toThrow(message);
  });

  test('an explicitly empty list is an error, not "all groups"', () => {
    expect(() => parse([], { BEDBOOKING_GROUPS: '' })).toThrow(/group list is empty/);
    expect(() => parse([], { BEDBOOKING_GROUPS: ' , ' })).toThrow(/group list is empty/);
  });
});

describe('deny list', () => {
  test('collects tool names from flag or variable', () => {
    expect([...parse(['--deny-tools', 'bedbooking_rooms_delete']).denyTools]).toEqual([
      'bedbooking_rooms_delete',
    ]);
    expect(
      parse([], { BEDBOOKING_DENY_TOOLS: 'bedbooking_rooms_list, bedbooking_rooms_delete' }).denyTools.size,
    ).toBe(2);
  });

  test('a misspelled tool name is fatal, because it would leave the real tool enabled', () => {
    expect(() => parse(['--deny-tools', 'bedbooking_room_delete'])).toThrow(
      /unknown tool "bedbooking_room_delete"/,
    );
  });
});

describe('command line', () => {
  test('dry-run can be set by flag or variable', () => {
    expect(parse(['--dry-run']).dryRun).toBe(true);
    expect(parse([], { BEDBOOKING_DRY_RUN: 'true' }).dryRun).toBe(true);
  });

  test('unknown flags and stray arguments are rejected', () => {
    expect(() => parse(['--mod', 'read-write'])).toThrow(ConfigError);
    expect(() => parse(['read-write'])).toThrow(ConfigError);
    expect(() => parse(['--mode'])).toThrow(ConfigError);
  });
});
