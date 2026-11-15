import { test, describe } from 'vitest';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  SPEC_PATH,
  INDEX_PATH,
  POLICY_PATH,
  CATALOG_PATH,
  readJson,
  listOperations,
  buildIndex,
  serializeIndex,
  operationsOf,
  validatePolicy,
  renderCatalog,
} from '../scripts/api-catalog.mjs';

const groups = { rooms: 'Pokoje', account: 'Konto' };
const specOf = (paths) => ({ info: { version: 'test' }, paths });
const planned = (overrides = {}) => ({
  group: 'rooms',
  access: 'read',
  tool: 'bedbooking_rooms_list',
  status: 'planned',
  ...overrides,
});

describe('listOperations', () => {
  test('flattens paths and ignores non-method keys such as "parameters"', () => {
    const spec = specOf({
      '/a': { get: { summary: ' List ' }, post: {}, parameters: [{ name: 'x' }] },
    });
    assert.deepEqual(listOperations(spec), [
      { key: 'GET /a', method: 'GET', path: '/a', summary: 'List' },
      { key: 'POST /a', method: 'POST', path: '/a', summary: '' },
    ]);
  });
});

describe('validatePolicy', () => {
  const spec = specOf({ '/rooms': { get: {} } });

  test('accepts a complete, consistent policy', () => {
    assert.deepEqual(validatePolicy(spec, { groups, operations: { 'GET /rooms': planned() } }), []);
  });

  test('reports an API operation that has no policy entry', () => {
    const errors = validatePolicy(spec, { groups, operations: {} });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /GET \/rooms: brak wpisu/);
  });

  test('reports a policy entry for an operation that no longer exists in the API', () => {
    const errors = validatePolicy(spec, {
      groups,
      operations: { 'GET /rooms': planned(), 'GET /gone': planned({ tool: 'bedbooking_gone_get' }) },
    });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /GET \/gone: wpis w polityce bez odpowiednika/);
  });

  test('rejects unknown access level, group and status', () => {
    const check = (entry) => validatePolicy(spec, { groups, operations: { 'GET /rooms': entry } });
    assert.match(check(planned({ access: 'admin' }))[0], /nieznany access/);
    assert.match(check(planned({ group: 'nope' }))[0], /nieznana grupa/);
    assert.match(check(planned({ status: 'done' }))[0], /nieznany status/);
  });

  test('rejects a GET classified as anything other than read', () => {
    const errors = validatePolicy(spec, {
      groups,
      operations: { 'GET /rooms': planned({ access: 'write' }) },
    });
    assert.match(errors[0], /GET musi miec access read/);
  });

  test('rejects a DELETE that is not marked destructive', () => {
    const errors = validatePolicy(specOf({ '/rooms': { delete: {} } }), {
      groups,
      operations: { 'DELETE /rooms': planned({ access: 'write' }) },
    });
    assert.match(errors[0], /DELETE musi miec access destructive/);
  });

  test('a non-GET read needs an explicit justification', () => {
    const postSpec = specOf({ '/rooms/free': { post: {} } });
    const policyWith = (entry) => ({ groups, operations: { 'POST /rooms/free': entry } });
    assert.match(validatePolicy(postSpec, policyWith(planned()))[0], /wymaga uzasadnienia/);
    assert.deepEqual(validatePolicy(postSpec, policyWith(planned({ note: 'Odczyt mimo POST' }))), []);
  });

  test('rejects duplicate and malformed tool names', () => {
    const twoOps = specOf({ '/a': { get: {} }, '/b': { get: {} } });
    const duplicate = validatePolicy(twoOps, {
      groups,
      operations: { 'GET /a': planned(), 'GET /b': planned() },
    });
    assert.match(duplicate[0], /uzyta juz przez GET \/a/);

    for (const tool of ['rooms_list', 'bedbooking_Rooms', 'bedbooking_', undefined]) {
      const errors = validatePolicy(spec, { groups, operations: { 'GET /rooms': planned({ tool }) } });
      assert.match(errors[0], /niepoprawna nazwa narzedzia/, `tool=${tool}`);
    }
  });

  test('an excluded operation must say why', () => {
    const errors = validatePolicy(spec, { groups, operations: { 'GET /rooms': { access: 'excluded' } } });
    assert.match(errors[0], /excluded wymaga pola reason/);
  });

  test('credential endpoints cannot be exposed even if the policy tries to', () => {
    const credSpec = specOf({ '/api/v2/user/password/': { post: {} } });
    const errors = validatePolicy(credSpec, {
      groups,
      operations: {
        'POST /api/v2/user/password/': planned({
          group: 'account',
          access: 'write',
          tool: 'bedbooking_account_password',
        }),
      },
    });
    assert.match(errors[0], /musi byc excluded/);
  });
});

describe('renderCatalog', () => {
  test('counts progress and lists excluded operations separately', () => {
    const spec = specOf({ '/a': { get: {} }, '/b': { post: {} }, '/c': { post: {} } });
    const catalog = renderCatalog(spec, {
      groups,
      operations: {
        'GET /a': planned({ status: 'implemented' }),
        'POST /b': planned({ access: 'write', tool: 'bedbooking_rooms_create' }),
        'POST /c': { access: 'excluded', reason: 'Poza zakresem' },
      },
    });
    assert.match(catalog, /w zakresie MCP: \*\*2\*\*, wykluczone: \*\*1\*\*/);
    assert.match(catalog, /Postep implementacji: \*\*1 \/ 2\*\*/);
    assert.match(catalog, /\| `rooms` \| Pokoje \| 1 \| 1 \| 0 \| 1\/2 \|/);
    assert.match(catalog, /\| `POST \/c` \| Poza zakresem \|/);
    assert.doesNotMatch(catalog, /## account/, 'empty groups get no section');
  });

  test('escapes pipes so a path or note cannot break the table', () => {
    const catalog = renderCatalog(specOf({ '/a': { get: { summary: 'x | y' } } }), {
      groups,
      operations: { 'GET /a': planned() },
    });
    assert.match(catalog, /x \\\| y/);
  });
});

describe('operations index', () => {
  const spec = {
    info: { version: '9.9' },
    paths: {
      '/rooms': { get: { summary: ' List rooms ', description: 'long vendor text', parameters: [] } },
      '/rooms/{id}': { delete: { summary: 'Delete' }, parameters: [] },
    },
  };
  const policy = {
    groups,
    operations: {
      'GET /rooms': planned(),
      'DELETE /rooms/{id}': planned({ access: 'destructive', tool: 'bedbooking_rooms_delete' }),
    },
  };

  test('keeps only method, path and summary of each operation, not the rest of the specification', () => {
    const index = buildIndex(spec);
    assert.equal(index.version, '9.9');
    assert.deepEqual(index.operations, [
      { method: 'GET', path: '/rooms', summary: 'List rooms' },
      { method: 'DELETE', path: '/rooms/{id}', summary: 'Delete' },
    ]);
    assert.doesNotMatch(serializeIndex(index), /long vendor text/);
  });

  test('validates and renders exactly as the full specification does', () => {
    const index = JSON.parse(serializeIndex(buildIndex(spec)));
    assert.deepEqual(operationsOf(index), listOperations(spec));
    assert.deepEqual(validatePolicy(index, policy), validatePolicy(spec, policy));
    assert.equal(renderCatalog(index, policy), renderCatalog(spec, policy));
    assert.match(validatePolicy(index, { groups, operations: {} })[0], /GET \/rooms: brak wpisu/);
  });
});

describe('repository policy (docs/api)', () => {
  const spec = readJson(INDEX_PATH);
  const policy = readJson(POLICY_PATH);

  test.skipIf(!existsSync(SPEC_PATH))(
    'the committed index matches the local copy of the specification',
    () => {
      assert.equal(
        readFileSync(INDEX_PATH, 'utf8').replaceAll('\r\n', '\n'),
        serializeIndex(buildIndex(readJson(SPEC_PATH))),
        'uruchom `npm run catalog`',
      );
    },
  );

  test('classifies every operation of the BedBooking API snapshot', () => {
    assert.deepEqual(validatePolicy(spec, policy), []);
  });

  test('only the known read-style POST endpoints are treated as reads', () => {
    const nonGetReads = Object.entries(policy.operations)
      .filter(([key, entry]) => entry.access === 'read' && !key.startsWith('GET '))
      .map(([key]) => key)
      .sort();
    assert.deepEqual(nonGetReads, [
      'POST /api/v2/notification/index/lang/{lang}/page/{page}/modify_date/{modify_date}',
      'POST /api/v2/room/free',
    ]);
  });

  test('every group has at least one read operation, so read-only mode is never empty for a group', () => {
    for (const group of Object.keys(policy.groups)) {
      const reads = Object.values(policy.operations).filter((e) => e.group === group && e.access === 'read');
      assert.ok(reads.length > 0, `grupa ${group} nie ma operacji odczytu`);
    }
  });

  test('docs/API-CATALOG.md is up to date with the policy', () => {
    const onDisk = readFileSync(CATALOG_PATH, 'utf8').replaceAll('\r\n', '\n');
    assert.equal(onDisk, renderCatalog(spec, policy), 'uruchom `npm run catalog`');
  });
});
