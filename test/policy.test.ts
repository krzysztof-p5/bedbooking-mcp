import { describe, expect, test } from 'vitest';
import { parseConfig, type Config, type GroupCap } from '../src/config.js';
import {
  loadOperationPolicy,
  parseOperationPolicy,
  type AccessLevel,
  type Operation,
} from '../src/operation-policy.js';
import { allowedOperations, configCeiling, decide, groupLimit, narrowConfig } from '../src/policy.js';

const operation = (
  access: AccessLevel,
  group = 'rooms',
  tool = `bedbooking_${group}_${access}`,
): Operation => ({
  key: `POST /${group}/${access}`,
  method: 'POST',
  path: `/${group}/${access}`,
  group,
  access,
  tool,
  status: 'planned',
});

type ConfigOverrides = Partial<Omit<Config, 'groups'>> & { groups?: Record<string, GroupCap> };

const config = (overrides: ConfigOverrides = {}): Config => ({
  mode: 'read-only',
  allowDestructive: false,
  dryRun: false,
  denyTools: new Set(),
  ...overrides,
  groups: new Map(Object.entries(overrides.groups ?? { rooms: 'ro' })),
});

describe('decide: mode x group cap x operation level', () => {
  const R = true;
  const cases: [
    Config['mode'],
    boolean,
    GroupCap,
    { read: boolean; write: boolean; destructive: boolean },
  ][] = [
    ['read-only', false, 'ro', { read: R, write: false, destructive: false }],
    ['read-write', false, 'rw', { read: R, write: true, destructive: false }],
    ['read-write', true, 'rw', { read: R, write: true, destructive: true }],
    // a :ro group stays read-only whatever the global mode allows
    ['read-write', false, 'ro', { read: R, write: false, destructive: false }],
    ['read-write', true, 'ro', { read: R, write: false, destructive: false }],
    // defence in depth: an inconsistent config (rw cap under read-only) must still deny writes
    ['read-only', false, 'rw', { read: R, write: false, destructive: false }],
    ['read-only', true, 'rw', { read: R, write: false, destructive: false }],
  ];

  test.each(cases)('mode=%s destructive=%s cap=%s', (mode, allowDestructive, cap, expected) => {
    const cfg = config({ mode, allowDestructive, groups: { rooms: cap } });
    for (const level of ['read', 'write', 'destructive'] as const) {
      expect(decide(operation(level), cfg).allowed, level).toBe(expected[level]);
    }
  });
});

describe('decide: groups and deny list', () => {
  test('an operation in a group that is not enabled is denied, even a read', () => {
    const decision = decide(operation('read', 'prices'), config({ groups: { rooms: 'ro' } }));
    expect(decision).toEqual({ allowed: false, reason: 'group "prices" is not enabled' });
  });

  test('a denied tool stays denied even with full access', () => {
    const cfg = config({
      mode: 'read-write',
      allowDestructive: true,
      groups: { rooms: 'rw' },
      denyTools: new Set(['bedbooking_rooms_read']),
    });
    expect(decide(operation('read'), cfg).allowed).toBe(false);
    expect(decide(operation('write'), cfg).allowed).toBe(true);
  });

  test('the denial reason names the tool and the limit, to be shown to the user', () => {
    const decision = decide(operation('write'), config());
    expect(decision.allowed).toBe(false);
    expect(decision).toHaveProperty(
      'reason',
      expect.stringMatching(/bedbooking_rooms_write.*write.*limited to read/),
    );
  });

  test('groupLimit reports null for disabled groups', () => {
    expect(groupLimit('prices', config())).toBeNull();
    expect(groupLimit('rooms', config())).toBe('read');
  });
});

describe('parseOperationPolicy', () => {
  const groups = { rooms: 'Rooms' };
  const entry = { group: 'rooms', access: 'read', tool: 'bedbooking_rooms_list', status: 'planned' };

  test('drops excluded operations so they cannot reach the rest of the server', () => {
    const policy = parseOperationPolicy({
      groups,
      operations: { 'GET /rooms': entry, 'POST /user/password/': { access: 'excluded', reason: 'never' } },
    });
    expect(policy.operations.map((op) => op.key)).toEqual(['GET /rooms']);
    expect(policy.operations[0]).toMatchObject({ method: 'GET', path: '/rooms' });
  });

  test.each([
    ['unknown access', { ...entry, access: 'admin' }],
    ['unknown group', { ...entry, group: 'nope' }],
    ['missing tool', { ...entry, tool: undefined }],
    ['unknown status', { ...entry, status: 'done' }],
  ])('rejects an entry with %s', (_name, bad) => {
    expect(() => parseOperationPolicy({ groups, operations: { 'GET /rooms': bad } })).toThrow(
      /operation policy/,
    );
  });
});

describe('repository policy under real configurations', () => {
  const policy = loadOperationPolicy();
  const knownGroups = Object.keys(policy.groups);
  const knownTools = policy.operations.map((op) => op.tool);
  const allowed = (argv: string[]) =>
    allowedOperations(policy.operations, parseConfig({ argv, env: {}, knownGroups, knownTools }));
  const levels = (ops: Operation[]) => new Set(ops.map((op) => op.access));

  test('no excluded or credential operation is loaded', () => {
    expect(policy.operations).toHaveLength(59);
    const paths = policy.operations.map((op) => `${op.method} ${op.path}`);
    for (const forbidden of ['/user/register', '/user/reset', '/user/password', '/authorize']) {
      expect(paths.filter((path) => path.includes(forbidden))).toEqual([]);
    }
    expect(paths).not.toContain('PUT /api/v2/user/index/');
    // Out of scope by the owner's decision: a calendar cannot be deleted through the API.
    expect(paths).not.toContain('POST /api/v2/calendar/index/');
    // Likewise an object: the account has one and the API cannot delete one.
    expect(paths).not.toContain('POST /api/v2/object/index/');
    // Room amenities are saved through amentity/index, as the panel does; these two formats are unknown.
    expect(paths).not.toContain('POST /api/v2/amentity/room');
    expect(paths).not.toContain('POST /api/v2/amentity/batch');
    // Answers 401 even with a fresh token; rooms are reordered through room/update instead.
    expect(paths).not.toContain('POST /api/v2/room/sort');
    // Owner's decisions: an invoice cannot be undone, account settings and a reset of every template are not needed.
    expect(paths).not.toContain('POST /api/v2/invoice/index/id_reservation/{id_reservation}');
    expect(paths).not.toContain('PUT /api/v2/user/update');
    expect(paths).not.toContain('POST /api/v2/template/reset');
  });

  test('an unconfigured server permits reads only', () => {
    const ops = allowed([]);
    expect(levels(ops)).toEqual(new Set(['read']));
    expect(ops).toHaveLength(34);
    expect(ops.some((op) => op.method === 'DELETE')).toBe(false);
  });

  test('read-write adds writes but nothing destructive', () => {
    const ops = allowed(['--mode', 'read-write']);
    expect(levels(ops)).toEqual(new Set(['read', 'write']));
    expect(ops).toHaveLength(55);
    expect(ops.map((op) => op.tool)).not.toContain('bedbooking_reservations_delete');
  });

  test('destructive operations need the explicit flag', () => {
    const ops = allowed(['--mode', 'read-write', '--allow-destructive']);
    expect(ops).toHaveLength(59);
    expect(ops.map((op) => op.tool)).toContain('bedbooking_reservations_delete');
  });

  test('a front-desk setup can change reservations but only read rooms, and sees nothing else', () => {
    const ops = allowed(['--mode', 'read-write', '--groups', 'reservations,rooms:ro']);
    expect(new Set(ops.map((op) => op.group))).toEqual(new Set(['reservations', 'rooms']));
    expect(levels(ops.filter((op) => op.group === 'rooms'))).toEqual(new Set(['read']));
    expect(ops.map((op) => op.tool)).toContain('bedbooking_reservations_create');
    expect(ops.map((op) => op.tool)).not.toContain('bedbooking_rooms_update');
    expect(ops.map((op) => op.tool)).not.toContain('bedbooking_prices_get_matrix');
  });
});

describe('narrowConfig: remote token scopes (docs/REMOTE.md)', () => {
  const full = config({ mode: 'read-write', allowDestructive: true, groups: { rooms: 'rw', prices: 'ro' } });
  const ops = [operation('read'), operation('write'), operation('destructive'), operation('write', 'prices')];
  const permitted = (cfg: Config) => allowedOperations(ops, cfg).map((op) => op.tool);

  test('a read ceiling leaves only reads, in every group', () => {
    const narrowed = narrowConfig(full, 'read');
    expect(permitted(narrowed)).toEqual(['bedbooking_rooms_read']);
    expect(narrowed.mode).toBe('read-only');
    expect(narrowed.allowDestructive).toBe(false);
    expect([...narrowed.groups]).toEqual([
      ['rooms', 'ro'],
      ['prices', 'ro'],
    ]);
  });

  test('a write ceiling removes destructive operations only', () => {
    expect(permitted(narrowConfig(full, 'write'))).toEqual([
      'bedbooking_rooms_read',
      'bedbooking_rooms_write',
    ]);
  });

  test('a destructive ceiling changes nothing', () => {
    expect(narrowConfig(full, 'destructive')).toBe(full);
  });

  test('never widens: a token cannot unlock what the server does not allow', () => {
    const readOnly = config({ groups: { rooms: 'ro' } });
    for (const ceiling of ['read', 'write', 'destructive'] as const) {
      expect(permitted(narrowConfig(readOnly, ceiling))).toEqual(['bedbooking_rooms_read']);
    }
    const noDestructive = config({ mode: 'read-write', groups: { rooms: 'rw' } });
    expect(permitted(narrowConfig(noDestructive, 'destructive'))).not.toContain(
      'bedbooking_rooms_destructive',
    );
  });

  test('keeps the deny list and the set of enabled groups', () => {
    const cfg = config({
      mode: 'read-write',
      groups: { rooms: 'rw' },
      denyTools: new Set(['bedbooking_rooms_read']),
    });
    const narrowed = narrowConfig(cfg, 'read');
    expect(narrowed.denyTools).toBe(cfg.denyTools);
    expect(permitted(narrowed)).toEqual([]);
  });
});

describe('configCeiling', () => {
  test('is the highest level any enabled group allows', () => {
    expect(configCeiling(config())).toBe('read');
    expect(configCeiling(config({ mode: 'read-write', groups: { rooms: 'ro', prices: 'rw' } }))).toBe(
      'write',
    );
    expect(
      configCeiling(config({ mode: 'read-write', allowDestructive: true, groups: { rooms: 'rw' } })),
    ).toBe('destructive');
    // Every group capped at ro: the global mode does not matter.
    expect(
      configCeiling(config({ mode: 'read-write', allowDestructive: true, groups: { rooms: 'ro' } })),
    ).toBe('read');
    expect(configCeiling(config({ groups: {} }))).toBeNull();
  });
});
