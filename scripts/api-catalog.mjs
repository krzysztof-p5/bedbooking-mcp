// Validates docs/api/operation-policy.json against the list of API operations
// and renders docs/API-CATALOG.md (scope + progress view of every API operation).
//
// The vendor's specification is not kept in the repository (it belongs to
// BedBooking). The repository holds docs/api/operations-index.json instead:
// method, path and summary of each operation. A local copy of the full
// specification (docs/api/swagger.json, ignored by git) refreshes the index.
//
//   node scripts/api-catalog.mjs          regenerate the index (when the spec is present) and the catalog
//   node scripts/api-catalog.mjs --check  fail if the policy is invalid, or the index or the catalog is stale
//   node scripts/api-catalog.mjs --fetch  download the current specification to docs/api/swagger.json

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SPEC_URL = 'https://api.bed-booking.com/docs/swagger/swagger.json';
export const SPEC_PATH = join(ROOT, 'docs', 'api', 'swagger.json');
export const INDEX_PATH = join(ROOT, 'docs', 'api', 'operations-index.json');
export const POLICY_PATH = join(ROOT, 'docs', 'api', 'operation-policy.json');
export const CATALOG_PATH = join(ROOT, 'docs', 'API-CATALOG.md');

export const ACCESS_LEVELS = ['read', 'write', 'destructive', 'excluded'];
export const STATUSES = ['planned', 'implemented'];
const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const TOOL_NAME = /^bedbooking_[a-z]+(_[a-z]+)*$/;
const MAX_TOOL_NAME_LENGTH = 64;

// Endpoints that touch account credentials or create accounts. They must stay
// excluded no matter what the policy file says.
export const FORBIDDEN_PATHS = [
  '/api/v2/authorize',
  '/api/v2/user/register/',
  '/api/v2/user/reset/',
  '/api/v2/user/password/',
  '/api/v2/user/index/',
];

export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** Flattens swagger paths into [{ key: "GET /path", method, path, summary }]. */
export function listOperations(spec) {
  const operations = [];
  for (const [path, methods] of Object.entries(spec.paths ?? {})) {
    for (const [method, operation] of Object.entries(methods)) {
      if (!HTTP_METHODS.includes(method)) continue;
      operations.push({
        key: `${method.toUpperCase()} ${path}`,
        method: method.toUpperCase(),
        path,
        summary: (operation.summary ?? '').trim(),
      });
    }
  }
  return operations;
}

/** The repository's stand-in for the specification: only what the policy and the catalog need. */
export function buildIndex(spec) {
  return {
    $comment:
      'Generowany przez `npm run catalog` z lokalnej kopii specyfikacji (`npm run spec:fetch`). Nie edytuj recznie.',
    source: SPEC_URL,
    version: spec.info?.version ?? '?',
    operations: listOperations(spec).map(({ method, path, summary }) => ({ method, path, summary })),
  };
}

export const serializeIndex = (index) => `${JSON.stringify(index, null, 2)}\n`;

/** Operations of either a full specification or an index, as [{ key, method, path, summary }]. */
export function operationsOf(source) {
  if (source.paths) return listOperations(source);
  return (source.operations ?? []).map((op) => ({ key: `${op.method} ${op.path}`, ...op }));
}

const versionOf = (source) => source.info?.version ?? source.version ?? '?';

/** Returns a list of human-readable problems; empty list means the policy is valid. */
export function validatePolicy(source, policy) {
  const errors = [];
  const operations = operationsOf(source);
  const specKeys = new Set(operations.map((op) => op.key));
  const entries = policy.operations ?? {};
  const groups = policy.groups ?? {};
  const toolOwners = new Map();

  for (const op of operations) {
    const entry = entries[op.key];
    if (!entry) {
      errors.push(`${op.key}: brak wpisu w operation-policy.json`);
      continue;
    }
    if (!ACCESS_LEVELS.includes(entry.access)) {
      errors.push(`${op.key}: nieznany access "${entry.access}"`);
      continue;
    }

    const isForbidden = FORBIDDEN_PATHS.includes(op.path) && op.method !== 'GET';
    if (isForbidden && entry.access !== 'excluded') {
      errors.push(`${op.key}: endpoint dotyka danych logowania i musi byc excluded`);
    }

    if (entry.access === 'excluded') {
      if (!entry.reason) errors.push(`${op.key}: excluded wymaga pola reason`);
      continue;
    }

    if (!Object.hasOwn(groups, entry.group)) {
      errors.push(`${op.key}: nieznana grupa "${entry.group}"`);
    }
    if (!STATUSES.includes(entry.status)) {
      errors.push(`${op.key}: nieznany status "${entry.status}"`);
    }
    if (typeof entry.tool !== 'string' || !TOOL_NAME.test(entry.tool)) {
      errors.push(`${op.key}: niepoprawna nazwa narzedzia "${entry.tool}"`);
    } else {
      if (entry.tool.length > MAX_TOOL_NAME_LENGTH) {
        errors.push(`${op.key}: nazwa narzedzia dluzsza niz ${MAX_TOOL_NAME_LENGTH} znakow`);
      }
      if (toolOwners.has(entry.tool)) {
        errors.push(
          `${op.key}: nazwa narzedzia "${entry.tool}" uzyta juz przez ${toolOwners.get(entry.tool)}`,
        );
      }
      toolOwners.set(entry.tool, op.key);
    }

    // The HTTP method is not trusted to tell reads from writes (the API has
    // POST endpoints that only read), but some combinations are never right.
    if (op.method === 'GET' && entry.access !== 'read') {
      errors.push(`${op.key}: GET musi miec access read (jest "${entry.access}")`);
    }
    if (op.method === 'DELETE' && entry.access !== 'destructive') {
      errors.push(`${op.key}: DELETE musi miec access destructive (jest "${entry.access}")`);
    }
    if (op.method !== 'GET' && entry.access === 'read' && !entry.note) {
      errors.push(`${op.key}: odczyt przez ${op.method} wymaga uzasadnienia w polu note`);
    }
  }

  for (const key of Object.keys(entries)) {
    if (!specKeys.has(key)) errors.push(`${key}: wpis w polityce bez odpowiednika w API`);
  }
  return errors;
}

const ACCESS_LABEL = { read: 'odczyt', write: 'zapis', destructive: 'destrukcyjne' };
const STATUS_LABEL = { planned: '⬜ planowane', implemented: '✅ gotowe' };
const cell = (text) => String(text ?? '').replaceAll('|', '\\|');

export function renderCatalog(source, policy) {
  const operations = operationsOf(source).map((op) => ({ ...op, ...policy.operations[op.key] }));
  const active = operations.filter((op) => op.access !== 'excluded');
  const excluded = operations.filter((op) => op.access === 'excluded');
  const done = active.filter((op) => op.status === 'implemented').length;
  const count = (list, access) => list.filter((op) => op.access === access).length;

  const lines = [
    '# Katalog operacji API BedBooking',
    '',
    '> Plik generowany — nie edytuj recznie. Zrodlo: [api/operation-policy.json](api/operation-policy.json)',
    `> i [api/operations-index.json](api/operations-index.json) (operacje API v${versionOf(source)}). Regeneracja: \`npm run catalog\`.`,
    '',
    '## Podsumowanie',
    '',
    `- Operacje w API: **${operations.length}**, w zakresie MCP: **${active.length}**, wykluczone: **${excluded.length}**`,
    `- Postep implementacji: **${done} / ${active.length}**`,
    `- Poziomy dostepu: odczyt ${count(active, 'read')}, zapis ${count(active, 'write')}, destrukcyjne ${count(active, 'destructive')}`,
    '',
    '| Grupa | Opis | Odczyt | Zapis | Destrukcyjne | Gotowe |',
    '|---|---|---:|---:|---:|---:|',
  ];
  for (const [group, description] of Object.entries(policy.groups)) {
    const members = active.filter((op) => op.group === group);
    const ready = members.filter((op) => op.status === 'implemented').length;
    lines.push(
      `| \`${group}\` | ${cell(description)} | ${count(members, 'read')} | ${count(members, 'write')} | ${count(members, 'destructive')} | ${ready}/${members.length} |`,
    );
  }

  for (const group of Object.keys(policy.groups)) {
    const members = active.filter((op) => op.group === group);
    if (members.length === 0) continue;
    lines.push(
      '',
      `## ${group}`,
      '',
      '| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |',
      '|---|---|---|---|---|',
    );
    for (const op of members) {
      lines.push(
        `| \`${op.tool}\` | ${ACCESS_LABEL[op.access]} | \`${op.method} ${cell(op.path)}\` | ${STATUS_LABEL[op.status]} | ${cell(op.note ?? op.summary)} |`,
      );
    }
  }

  lines.push('', '## Wykluczone', '', '| Endpoint | Powod |', '|---|---|');
  for (const op of excluded) lines.push(`| \`${op.method} ${cell(op.path)}\` | ${cell(op.reason)} |`);
  return `${lines.join('\n')}\n`;
}

const readText = (path) => {
  try {
    return readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  } catch {
    return ''; // a missing file is reported as stale
  }
};

async function fetchSpec() {
  const response = await globalThis.fetch(SPEC_URL);
  if (!response.ok) throw new Error(`${SPEC_URL}: HTTP ${response.status}`);
  const spec = await response.json();
  if (!spec || typeof spec.paths !== 'object')
    throw new Error(`${SPEC_URL}: to nie jest specyfikacja Swagger`);
  writeFileSync(SPEC_PATH, `${JSON.stringify(spec, null, 4)}\n`);
  console.log(`Zapisano ${SPEC_PATH} (API v${versionOf(spec)}, operacji: ${listOperations(spec).length})`);
  return 0;
}

async function main(argv) {
  if (argv.includes('--fetch')) return fetchSpec();
  const check = argv.includes('--check');

  // Without a local specification the committed index is taken as it is (CI).
  if (existsSync(SPEC_PATH)) {
    const fresh = serializeIndex(buildIndex(readJson(SPEC_PATH)));
    if (check && readText(INDEX_PATH) !== fresh) {
      console.error(
        'docs/api/operations-index.json nie zgadza sie z docs/api/swagger.json — uruchom `npm run catalog`.',
      );
      return 1;
    }
    if (!check) writeFileSync(INDEX_PATH, fresh);
  }

  const index = readJson(INDEX_PATH);
  const policy = readJson(POLICY_PATH);
  const errors = validatePolicy(index, policy);
  if (errors.length > 0) {
    console.error(`Polityka operacji jest niepoprawna:\n- ${errors.join('\n- ')}`);
    return 1;
  }
  const catalog = renderCatalog(index, policy);
  if (check) {
    if (readText(CATALOG_PATH) !== catalog) {
      console.error('docs/API-CATALOG.md jest nieaktualny — uruchom `npm run catalog`.');
      return 1;
    }
    return 0;
  }
  writeFileSync(CATALOG_PATH, catalog);
  console.log(`Zapisano ${CATALOG_PATH}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
