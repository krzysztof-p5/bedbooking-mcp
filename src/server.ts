import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AuthenticationInfo } from './auth/status.js';
import type { Config } from './config.js';
import type { OperationPolicy } from './operation-policy.js';
import { allowedOperations, groupLimit } from './policy.js';

export const SERVER_INFO_TOOL = 'bedbooking_server_info';

export interface ServerOptions {
  config: Config;
  policy: OperationPolicy;
  version: string;
  /** Reports sign-in readiness. Called on demand, must not perform network requests. */
  authentication: () => AuthenticationInfo;
}

export interface ServerInfo {
  version: string;
  mode: Config['mode'];
  allowDestructive: boolean;
  dryRun: boolean;
  /** Enabled groups and the highest access level granted in each. */
  groups: Record<string, string>;
  tools: {
    /** API tools that are implemented and permitted by the current configuration. */
    available: number;
    /** Operations the configuration permits, including ones not implemented yet. */
    permittedByPolicy: number;
  };
  authentication: AuthenticationInfo;
}

/** Describes the running server. Must never contain credentials or account data. */
export function describeServer({ config, policy, version, authentication }: ServerOptions): ServerInfo {
  const permitted = allowedOperations(policy.operations, config);
  const groups: Record<string, string> = {};
  for (const group of Object.keys(policy.groups)) {
    const limit = groupLimit(group, config);
    if (limit !== null) groups[group] = limit;
  }
  return {
    version,
    mode: config.mode,
    allowDestructive: config.allowDestructive,
    dryRun: config.dryRun,
    groups,
    tools: {
      available: permitted.filter((operation) => operation.status === 'implemented').length,
      permittedByPolicy: permitted.length,
    },
    authentication: authentication(),
  };
}

export function createServer(options: ServerOptions): McpServer {
  const server = new McpServer({ name: 'bedbooking-mcp', version: options.version });

  server.registerTool(
    SERVER_INFO_TOOL,
    {
      title: 'BedBooking server status',
      description:
        'Shows how this BedBooking MCP server is configured: access mode (read-only or read-write), ' +
        'enabled tool groups, whether dry-run is on, and how many tools are available. ' +
        'Use it to explain why a BedBooking operation is unavailable.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    () => ({ content: [{ type: 'text', text: JSON.stringify(describeServer(options), null, 2) }] }),
  );

  return server;
}
