import { readFileSync } from 'node:fs';

/** Access levels in increasing order of risk. */
export const ACCESS_LEVELS = ['read', 'write', 'destructive'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export interface Operation {
  /** "METHOD /path" — unique, unlike the operationId values in the vendor spec. */
  key: string;
  method: string;
  path: string;
  group: string;
  access: AccessLevel;
  tool: string;
  status: 'planned' | 'implemented';
}

export interface OperationPolicy {
  /** Group name -> description, in display order. */
  groups: Readonly<Record<string, string>>;
  /** Every operation that may be exposed. Excluded operations are dropped at load time. */
  operations: readonly Operation[];
}

interface RawEntry {
  group?: string;
  access: string;
  tool?: string;
  status?: string;
}

const POLICY_URL = new URL('../docs/api/operation-policy.json', import.meta.url);

const isAccessLevel = (value: string): value is AccessLevel =>
  (ACCESS_LEVELS as readonly string[]).includes(value);

/**
 * Parses the policy document. Excluded operations never leave this function,
 * so the rest of the server cannot register or call them even by mistake.
 */
export function parseOperationPolicy(raw: unknown): OperationPolicy {
  const document = raw as { groups?: Record<string, string>; operations?: Record<string, RawEntry> };
  if (!document?.groups || !document.operations) {
    throw new Error('operation policy: "groups" and "operations" are required');
  }
  const operations: Operation[] = [];
  for (const [key, entry] of Object.entries(document.operations)) {
    if (entry.access === 'excluded') continue;
    const separator = key.indexOf(' ');
    if (separator <= 0) throw new Error(`operation policy: malformed key "${key}"`);
    if (!isAccessLevel(entry.access)) {
      throw new Error(`operation policy: ${key} has unknown access "${entry.access}"`);
    }
    if (!entry.group || !Object.hasOwn(document.groups, entry.group)) {
      throw new Error(`operation policy: ${key} has unknown group "${entry.group}"`);
    }
    if (!entry.tool) throw new Error(`operation policy: ${key} has no tool name`);
    if (entry.status !== 'planned' && entry.status !== 'implemented') {
      throw new Error(`operation policy: ${key} has unknown status "${entry.status}"`);
    }
    operations.push({
      key,
      method: key.slice(0, separator),
      path: key.slice(separator + 1),
      group: entry.group,
      access: entry.access,
      tool: entry.tool,
      status: entry.status,
    });
  }
  return { groups: document.groups, operations };
}

export function loadOperationPolicy(): OperationPolicy {
  return parseOperationPolicy(JSON.parse(readFileSync(POLICY_URL, 'utf8')));
}
