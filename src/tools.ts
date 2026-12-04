import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ApiClient } from './api/client.js';
import type { ToolContent, ToolDefinition } from './catalog/types.js';
import { compact } from './catalog/types.js';
import type { Config } from './config.js';
import type { Logger } from './logging.js';
import type { AccessLevel, Operation } from './operation-policy.js';
import { decide } from './policy.js';

export interface ToolRegistration {
  definitions: readonly ToolDefinition[];
  operations: readonly Operation[];
  config: Config;
  api: ApiClient;
  logger: Logger;
  /** Called once per tool call with its outcome; used for the remote audit log (docs/REMOTE.md). */
  audit?: (event: ToolCallEvent) => void;
}

type ToolResult = { isError?: true; content: ToolContent[] };

export interface ToolCallEvent {
  tool: string;
  access: AccessLevel;
  outcome: 'ok' | 'error';
}

/** MCP hints clients use to decide whether to ask the user before running a tool. */
export function annotationsFor(access: AccessLevel) {
  return {
    readOnlyHint: access === 'read',
    destructiveHint: access === 'destructive',
    // The tools talk to an external service whose data other people also change.
    openWorldHint: true,
  };
}

const DRY_RUN_NOTICE =
  'DRY RUN: this request was NOT sent to BedBooking and nothing was changed. ' +
  'Tell the user it is a preview; do not say the change was made.';

/** Prefix for the description of a write tool when the server runs in dry-run mode. */
export const DRY_RUN_DESCRIPTION =
  '[Dry-run mode: this tool only shows the request it would send; nothing is changed in BedBooking.] ';

/**
 * Pairs every tool definition with its operation and keeps those the access
 * policy allows. A definition without a catalogued operation is a programming
 * error and fails loudly instead of being skipped.
 */
export function selectTools({
  definitions,
  operations,
  config,
}: Pick<ToolRegistration, 'definitions' | 'operations' | 'config'>) {
  const byKey = new Map(operations.map((operation) => [operation.key, operation]));
  const selected: { definition: ToolDefinition; operation: Operation }[] = [];
  for (const definition of definitions) {
    const operation = byKey.get(definition.operation);
    if (operation === undefined) {
      throw new Error(`tool definition refers to an unknown or excluded operation: ${definition.operation}`);
    }
    if (definition.current !== undefined) {
      const read = byKey.get(definition.current.operation);
      if (read === undefined || read.access !== 'read') {
        throw new Error(`${operation.tool} must read its current state with a read operation`);
      }
      // Without the read the tool cannot keep the fields it leaves out, so it is not offered at all.
      if (!decide(read, config).allowed) continue;
    }
    if (decide(operation, config).allowed) selected.push({ definition, operation });
  }
  return selected;
}

/** Registers the permitted tools on the server and returns their names. */
export function registerTools(server: McpServer, registration: ToolRegistration): string[] {
  const { api, logger, config, audit } = registration;
  const names: string[] = [];

  for (const { definition, operation } of selectTools(registration)) {
    names.push(operation.tool);
    const runTool = async (args: Record<string, unknown>): Promise<ToolResult> => {
      try {
        // Sent even in a dry run: it only reads, and the preview then shows the real request.
        const current =
          definition.current === undefined
            ? undefined
            : await api.execute(definition.current.operation, definition.current.request(args as never));
        const result = await api.execute(operation.key, definition.request(args as never, current));
        if (result.dryRun) {
          // The tool's own output shaping expects a real response, so it is skipped.
          const preview = {
            dry_run: true,
            notice: DRY_RUN_NOTICE,
            tool: operation.tool,
            access: operation.access,
            request: result.dryRun,
          };
          return { content: [{ type: 'text' as const, text: JSON.stringify(preview, null, 2) }] };
        }
        let content: ToolContent[];
        if (definition.content) {
          content = definition.content(result, args as never);
        } else {
          const output = definition.output
            ? definition.output(result, args as never, current)
            : compact(result.data);
          const payload = result.messages.length > 0 ? { messages: result.messages, result: output } : output;
          content = [{ type: 'text', text: JSON.stringify(payload, null, 2) }];
        }
        return { content };
      } catch (error) {
        // Whatever went wrong, the text shown to the model passes through redaction.
        const message = logger.redact(error instanceof Error ? error.message : String(error));
        logger.warn('tool failed', {
          tool: operation.tool,
          error: error instanceof Error ? error.name : 'unknown',
        });
        return { isError: true, content: [{ type: 'text' as const, text: message }] };
      }
    };

    server.registerTool(
      operation.tool,
      {
        title: definition.title,
        description:
          config.dryRun && operation.access !== 'read'
            ? DRY_RUN_DESCRIPTION + definition.description
            : definition.description,
        inputSchema: definition.input,
        annotations: annotationsFor(operation.access),
      },
      async (args: Record<string, unknown>) => {
        const result = await runTool(args);
        audit?.({ tool: operation.tool, access: operation.access, outcome: result.isError ? 'error' : 'ok' });
        return result;
      },
    );
  }
  return names;
}
