import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createApiClient } from '../src/api/client.js';
import type { Credentials, CredentialStore } from '../src/auth/credentials.js';
import { describeAuthentication } from '../src/auth/status.js';
import { createTokenManager } from '../src/auth/token-manager.js';
import type { ToolDefinition } from '../src/catalog/types.js';
import { parseConfig } from '../src/config.js';
import { loadOperationPolicy } from '../src/operation-policy.js';
import { createServer, SERVER_INFO_TOOL, type ServerInfo } from '../src/server.js';
import { captureLogger, fakeFetch, memoryStore, tokenResponse, type Responder } from './helpers.js';

export const policy = loadOperationPolicy();
export const HASH = '5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8'; // sha1("password")
export const TOKEN = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
export const storedCredentials: Credentials = { username: 'owner@example.com', passwordSha1: HASH };

export interface ServerSetup {
  argv?: string[];
  store?: CredentialStore;
  env?: Record<string, string>;
  /** Responses for API calls. A successful sign-in is queued in front unless `signIn` is false. */
  responders?: Responder[];
  signIn?: boolean;
  definitions?: readonly ToolDefinition[];
}

export interface ToolOutcome {
  isError: boolean;
  /** Text of all text blocks, joined. */
  text: string;
  /** Parsed JSON of the first text block, when it is JSON. */
  json: unknown;
  content: { type: string; text?: string; resource?: { uri: string; mimeType: string; blob: string } }[];
}

const closers: (() => Promise<void>)[] = [];

/** Closes every client opened by startServer; call from afterEach. */
export async function closeServers() {
  await Promise.all(closers.splice(0).map((close) => close()));
}

/**
 * Starts the real server with the real API client and connects a real MCP
 * client to it in memory. Only the network (fetch) and the credential store
 * are replaced.
 */
export async function startServer(setup: ServerSetup = {}) {
  const { argv = [], store = memoryStore(storedCredentials), env = {}, responders = [] } = setup;
  const config = parseConfig({
    argv,
    env: {},
    knownGroups: Object.keys(policy.groups),
    knownTools: policy.operations.map((op) => op.tool),
  });
  const http = fakeFetch(...(setup.signIn === false ? [] : [tokenResponse(TOKEN)]), ...responders);
  const log = captureLogger();
  const tokenManager = createTokenManager({
    getCredentials: () => store.get('default'),
    fetch: http.fetch,
    logger: log.logger,
  });
  const api = createApiClient({
    operations: policy.operations,
    config,
    tokenManager,
    fetch: http.fetch,
    logger: log.logger,
  });
  const server = createServer({
    config,
    policy,
    version: '9.9.9-test',
    api,
    logger: log.logger,
    authentication: () => describeAuthentication({ store, env, tokenManager }),
    definitions: setup.definitions,
  });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  closers.push(() => client.close());

  /** Calls a tool; protocol-level failures (unknown tool, invalid arguments) are reported as errors too. */
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome> => {
    try {
      const result = await client.callTool({ name, arguments: args });
      const content = (result.content ?? []) as ToolOutcome['content'];
      const texts = content.filter((block) => block.type === 'text').map((block) => block.text ?? '');
      let json: unknown;
      try {
        json = JSON.parse(texts[0] ?? '');
      } catch {
        json = undefined;
      }
      return { isError: result.isError === true, text: texts.join('\n'), json, content };
    } catch (error) {
      return {
        isError: true,
        text: error instanceof Error ? error.message : String(error),
        json: undefined,
        content: [],
      };
    }
  };

  const info = async () => {
    const outcome = await call(SERVER_INFO_TOOL);
    return { parsed: outcome.json as ServerInfo, text: outcome.text };
  };

  /** Requests sent to the API proper, i.e. without sign-ins. */
  const apiCalls = () => http.calls.filter((entry) => !entry.url.endsWith('/authorize'));
  const toolNames = async () => (await client.listTools()).tools.map((tool) => tool.name);

  return { client, call, info, http, apiCalls, toolNames, tokenManager, log };
}
