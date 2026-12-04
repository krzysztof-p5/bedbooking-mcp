import type { Config } from './config.js';
import { ACCESS_LEVELS, type AccessLevel, type Operation } from './operation-policy.js';

export type Decision = { allowed: true } | { allowed: false; reason: string };

const rank = (level: AccessLevel): number => ACCESS_LEVELS.indexOf(level);

/** Highest access level the configuration grants within a group, or null if the group is disabled. */
export function groupLimit(group: string, config: Config): AccessLevel | null {
  const cap = config.groups.get(group);
  if (cap === undefined) return null;
  if (cap === 'ro' || config.mode === 'read-only') return 'read';
  return config.allowDestructive ? 'destructive' : 'write';
}

/**
 * The single access decision used both when registering tools and again right
 * before an HTTP request is sent (docs/ACCESS-MODES.md).
 */
export function decide(operation: Operation, config: Config): Decision {
  const limit = groupLimit(operation.group, config);
  if (limit === null) {
    return { allowed: false, reason: `group "${operation.group}" is not enabled` };
  }
  if (config.denyTools.has(operation.tool)) {
    return { allowed: false, reason: `tool "${operation.tool}" is on the deny list` };
  }
  if (rank(operation.access) > rank(limit)) {
    return {
      allowed: false,
      reason: `"${operation.tool}" needs ${operation.access} access but group "${operation.group}" is limited to ${limit}`,
    };
  }
  return { allowed: true };
}

/**
 * Narrows a configuration so it grants at most `ceiling` anywhere. Used for
 * remote requests, whose token may grant less than the server is configured
 * for (docs/REMOTE.md). It never widens anything.
 */
export function narrowConfig(config: Config, ceiling: AccessLevel): Config {
  if (ceiling === 'destructive') return config;
  if (ceiling === 'write') return { ...config, allowDestructive: false };
  return {
    ...config,
    mode: 'read-only',
    allowDestructive: false,
    groups: new Map([...config.groups.keys()].map((group) => [group, 'ro' as const])),
  };
}

/** Highest access level the configuration grants in any group, or null if every group is disabled. */
export function configCeiling(config: Config): AccessLevel | null {
  let best: AccessLevel | null = null;
  for (const group of config.groups.keys()) {
    const limit = groupLimit(group, config);
    if (limit !== null && (best === null || rank(limit) > rank(best))) best = limit;
  }
  return best;
}

export function allowedOperations(operations: readonly Operation[], config: Config): Operation[] {
  return operations.filter((operation) => decide(operation, config).allowed);
}
