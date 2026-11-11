// Validates docs/api/operation-policy.json against the swagger snapshot and
// renders docs/API-CATALOG.md (scope + progress view of every API operation).
//
//   node scripts/api-catalog.mjs          regenerate docs/API-CATALOG.md
//   node scripts/api-catalog.mjs --check  fail if the policy is invalid or the catalog is stale

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SPEC_PATH = join(ROOT, 'docs', 'api', 'swagger.json');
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

/** Returns a list of human-readable problems; empty list means the policy is valid. */
export function validatePolicy(spec, policy) {
  const errors = [];
  const operations = listOperations(spec);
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
    if (!specKeys.has(key)) errors.push(`${key}: wpis w polityce bez odpowiednika w swagger.json`);
  }
  return errors;
}

const ACCESS_LABEL = { read: 'odczyt', write: 'zapis', destructive: 'destrukcyjne' };
const STATUS_LABEL = { planned: '⬜ planowane', implemented: '✅ gotowe' };
const cell = (text) => String(text ?? '').replaceAll('|', '\\|');

export function renderCatalog(spec, policy) {
  const operations = listOperations(spec).map((op) => ({ ...op, ...policy.operations[op.key] }));
  const active = operations.filter((op) => op.access !== 'excluded');
  const excluded = operations.filter((op) => op.access === 'excluded');
  const done = active.filter((op) => op.status === 'implemented').length;
  const count = (list, access) => list.filter((op) => op.access === access).length;

  const lines = [
    '# Katalog operacji API BedBooking',
    '',
    '> Plik generowany — nie edytuj recznie. Zrodlo: [api/operation-policy.json](api/operation-policy.json)',
    `> i [api/swagger.json](api/swagger.json) (API v${spec.info?.version ?? '?'}). Regeneracja: \`npm run catalog\`.`,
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

function main(argv) {
  const spec = readJson(SPEC_PATH);
  const policy = readJson(POLICY_PATH);
  const errors = validatePolicy(spec, policy);
  if (errors.length > 0) {
    console.error(`Polityka operacji jest niepoprawna:\n- ${errors.join('\n- ')}`);
    return 1;
  }
  const catalog = renderCatalog(spec, policy);
  if (argv.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(CATALOG_PATH, 'utf8').replaceAll('\r\n', '\n');
    } catch {
      // missing file is reported as stale below
    }
    if (current !== catalog) {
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
  process.exitCode = main(process.argv.slice(2));
}
