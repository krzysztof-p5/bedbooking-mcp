import { parseArgs } from 'node:util';

export type Mode = 'read-only' | 'read-write';
/** Per-group ceiling: `ro` allows reads only, `rw` allows whatever the global mode allows. */
export type GroupCap = 'ro' | 'rw';

export interface Config {
  mode: Mode;
  allowDestructive: boolean;
  dryRun: boolean;
  /** Enabled groups with their resolved ceiling. A group that is absent is disabled. */
  groups: ReadonlyMap<string, GroupCap>;
  denyTools: ReadonlySet<string>;
}

export interface ConfigInput {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  knownGroups: readonly string[];
  knownTools: readonly string[];
}

/** Invalid configuration. The server must refuse to start rather than guess. */
export class ConfigError extends Error {
  override name = 'ConfigError';
}

const MODES: readonly Mode[] = ['read-only', 'read-write'];

function parseFlags(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        mode: { type: 'string' },
        groups: { type: 'string' },
        'deny-tools': { type: 'string' },
        'allow-destructive': { type: 'boolean' },
        'dry-run': { type: 'boolean' },
      },
    }).values;
  } catch (error) {
    throw new ConfigError(error instanceof Error ? error.message : String(error));
  }
}

function parseBoolean(name: string, value: string | undefined): boolean {
  const normalized = (value ?? '').trim().toLowerCase();
  if (normalized === '' || normalized === 'false' || normalized === '0') return false;
  if (normalized === 'true' || normalized === '1') return true;
  throw new ConfigError(`${name} must be "true" or "false", got "${value}"`);
}

const splitList = (value: string): string[] =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');

function parseMode(value: string | undefined): Mode {
  const normalized = (value ?? '').trim();
  if (normalized === '') return 'read-only';
  if (!(MODES as readonly string[]).includes(normalized)) {
    throw new ConfigError(`unknown mode "${value}"; expected one of: ${MODES.join(', ')}`);
  }
  return normalized as Mode;
}

function parseGroups(
  value: string | undefined,
  mode: Mode,
  knownGroups: readonly string[],
): Map<string, GroupCap> {
  const defaultCap: GroupCap = mode === 'read-write' ? 'rw' : 'ro';
  if (value === undefined) return new Map(knownGroups.map((group) => [group, defaultCap]));

  // An explicitly empty list would otherwise fall back to "all groups", the
  // most permissive setting, so it is rejected instead.
  const items = splitList(value);
  if (items.length === 0) throw new ConfigError('the group list is empty');

  const groups = new Map<string, GroupCap>();
  for (const item of items) {
    const [name = '', suffix, ...rest] = item.split(':');
    if (rest.length > 0 || (suffix !== undefined && suffix !== 'ro' && suffix !== 'rw')) {
      throw new ConfigError(`invalid group entry "${item}"; expected "group", "group:ro" or "group:rw"`);
    }
    if (!knownGroups.includes(name)) {
      throw new ConfigError(`unknown group "${name}"; available groups: ${knownGroups.join(', ')}`);
    }
    if (groups.has(name)) throw new ConfigError(`group "${name}" is listed more than once`);
    if (suffix === 'rw' && mode === 'read-only') {
      throw new ConfigError(`group "${name}" requests write access (:rw) but the mode is read-only`);
    }
    groups.set(name, suffix ?? defaultCap);
  }
  return groups;
}

function parseDenyTools(value: string | undefined, knownTools: readonly string[]): Set<string> {
  const tools = new Set(splitList(value ?? ''));
  for (const tool of tools) {
    // A typo here would silently leave a tool enabled, so unknown names are fatal.
    if (!knownTools.includes(tool)) throw new ConfigError(`unknown tool "${tool}" in the deny list`);
  }
  return tools;
}

/** Builds the configuration from CLI flags and environment; flags win. */
export function parseConfig({ argv, env, knownGroups, knownTools }: ConfigInput): Config {
  const flags = parseFlags(argv);

  const mode = parseMode(flags.mode ?? env.BEDBOOKING_MODE);
  const allowDestructive =
    flags['allow-destructive'] === true ||
    parseBoolean('BEDBOOKING_ALLOW_DESTRUCTIVE', env.BEDBOOKING_ALLOW_DESTRUCTIVE);
  const dryRun = flags['dry-run'] === true || parseBoolean('BEDBOOKING_DRY_RUN', env.BEDBOOKING_DRY_RUN);

  if (allowDestructive && mode !== 'read-write') {
    throw new ConfigError('destructive operations require the read-write mode');
  }

  return {
    mode,
    allowDestructive,
    dryRun,
    groups: parseGroups(flags.groups ?? env.BEDBOOKING_GROUPS, mode, knownGroups),
    denyTools: parseDenyTools(flags['deny-tools'] ?? env.BEDBOOKING_DENY_TOOLS, knownTools),
  };
}
