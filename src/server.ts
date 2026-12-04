import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ApiClient } from './api/client.js';
import type { AuthenticationInfo } from './auth/status.js';
import { toolDefinitions } from './catalog/index.js';
import type { ToolDefinition } from './catalog/types.js';
import type { Config } from './config.js';
import type { Logger } from './logging.js';
import type { OperationPolicy } from './operation-policy.js';
import { allowedOperations, groupLimit } from './policy.js';
import { registerTools, selectTools, type ToolCallEvent } from './tools.js';

export const SERVER_INFO_TOOL = 'bedbooking_server_info';

export interface ServerOptions {
  config: Config;
  policy: OperationPolicy;
  version: string;
  api: ApiClient;
  logger: Logger;
  /** Reports sign-in readiness. Called on demand, must not perform network requests. */
  authentication: () => AuthenticationInfo;
  /** Tool definitions to offer; defaults to the full catalog. */
  definitions?: readonly ToolDefinition[];
  /** Receives every tool call's outcome (remote audit log). */
  audit?: (event: ToolCallEvent) => void;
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
export function describeServer(options: ServerOptions): ServerInfo {
  const { config, policy, version, authentication } = options;
  const definitions = options.definitions ?? toolDefinitions;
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
      available: selectTools({ definitions, operations: policy.operations, config }).length,
      permittedByPolicy: allowedOperations(policy.operations, config).length,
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
        'enabled tool groups, whether dry-run is on, how many tools are available and whether it is signed in. ' +
        'Use it to explain why a BedBooking operation is unavailable.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    () => ({ content: [{ type: 'text', text: JSON.stringify(describeServer(options), null, 2) }] }),
  );

  registerTools(server, {
    definitions: options.definitions ?? toolDefinitions,
    operations: options.policy.operations,
    config: options.config,
    api: options.api,
    logger: options.logger,
    audit: options.audit,
  });

  return server;
}
