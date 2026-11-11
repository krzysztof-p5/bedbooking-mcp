#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { ConfigError, parseConfig } from './config.js';
import { createLogger } from './logging.js';
import { loadOperationPolicy } from './operation-policy.js';
import { createServer } from './server.js';

const HELP = `bedbooking-mcp — MCP server for the BedBooking API

Usage:
  bedbooking-mcp [options]      start the server on stdio

Options (each has an environment variable equivalent):
  --mode <read-only|read-write>   BEDBOOKING_MODE               default: read-only
  --allow-destructive             BEDBOOKING_ALLOW_DESTRUCTIVE  needs --mode read-write
  --groups <list>                 BEDBOOKING_GROUPS             e.g. reservations:rw,prices:ro
  --deny-tools <list>             BEDBOOKING_DENY_TOOLS
  --dry-run                       BEDBOOKING_DRY_RUN            describe writes instead of sending them
  --version
  --help
`;

export interface CliIo {
  /** stdout. Reserved for the MCP protocol once the server runs. */
  out: (text: string) => void;
  /** stderr. All diagnostics go here. */
  err: (text: string) => void;
  createTransport: () => Transport;
}

export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_CONFIG_ERROR = 2;

export function readVersion(): string {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  };
  return manifest.version;
}

/**
 * Runs the CLI. Resolves with an exit code when the process should end, or
 * with `null` when the server is running and owns the process from now on.
 */
export async function run(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  io: CliIo,
): Promise<number | null> {
  if (argv.includes('--help') || argv.includes('-h')) {
    io.out(HELP);
    return EXIT_OK;
  }
  if (argv.includes('--version')) {
    io.out(`${readVersion()}\n`);
    return EXIT_OK;
  }
  if (argv[0] === 'auth') {
    io.err('bedbooking-mcp: the "auth" command is not implemented yet.\n');
    return EXIT_FAILURE;
  }

  const logger = createLogger({ write: io.err });
  const policy = loadOperationPolicy();
  let config;
  try {
    config = parseConfig({
      argv,
      env,
      knownGroups: Object.keys(policy.groups),
      knownTools: policy.operations.map((operation) => operation.tool),
    });
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    io.err(`bedbooking-mcp: configuration error: ${error.message}\n`);
    return EXIT_CONFIG_ERROR;
  }

  const server = createServer({ config, policy, version: readVersion() });
  await server.connect(io.createTransport());
  logger.info('server started', {
    mode: config.mode,
    allowDestructive: config.allowDestructive,
    dryRun: config.dryRun,
    groups: [...config.groups.keys()],
  });
  return null;
}

const isMain = (() => {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isMain) {
  run(process.argv.slice(2), process.env, {
    out: (text) => void process.stdout.write(text),
    err: (text) => void process.stderr.write(text),
    createTransport: () => new StdioServerTransport(),
  }).then(
    (code) => {
      if (code !== null) process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`bedbooking-mcp: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = EXIT_FAILURE;
    },
  );
}
