#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import type { Server as HttpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { createApiClient } from './api/client.js';
import { runAuth } from './auth/cli.js';
import { createKeyringStore, resolveCredentials, type CredentialStore } from './auth/credentials.js';
import { describeAuthentication } from './auth/status.js';
import { prompt, promptSecret, readStdin, TerminalError } from './auth/terminal.js';
import { createTokenManager } from './auth/token-manager.js';
import { ConfigError, parseConfig } from './config.js';
import {
  defaultEnvFilePath,
  EnvFileError,
  extractEnvFileArg,
  loadEnvFile,
  mergeEnv,
  type EnvFile,
} from './env-file.js';
import { createLogger } from './logging.js';
import { loadOperationPolicy } from './operation-policy.js';
import { createTokenVerifier, discoverJwksUrl } from './remote/auth.js';
import { isLoopback, parseRemoteConfig } from './remote/config.js';
import { boundPort, createRequestHandler, listen } from './remote/http.js';
import { createServer } from './server.js';

const HELP = `bedbooking-mcp — MCP server for the BedBooking API

Usage:
  bedbooking-mcp [options]      start the server on stdio
  bedbooking-mcp serve [options]
                                start the remote server (Streamable HTTP + OAuth), see docs/REMOTE.md
  bedbooking-mcp auth login     save BedBooking credentials in the system credential store
  bedbooking-mcp auth status    show whether credentials are configured
  bedbooking-mcp auth logout    remove saved credentials

Options (each has an environment variable equivalent):
  --mode <read-only|read-write>   BEDBOOKING_MODE               default: read-only
  --allow-destructive             BEDBOOKING_ALLOW_DESTRUCTIVE  needs --mode read-write
  --groups <list>                 BEDBOOKING_GROUPS             e.g. reservations:rw,prices:ro
  --deny-tools <list>             BEDBOOKING_DENY_TOOLS
  --dry-run                       BEDBOOKING_DRY_RUN            describe writes instead of sending them
  --config-file <path>            read the variables above and the credentials from a file;
                                  default (not on Windows): ~/.config/bedbooking-mcp/.env
  --version
  --help

Remote server settings ("serve"), from the environment or the config file:
  BEDBOOKING_PUBLIC_URL               required, e.g. https://mcp.example.com/mcp
  BEDBOOKING_OAUTH_ISSUER             required, the identity provider issuing access tokens
  BEDBOOKING_OAUTH_ALLOWED_SUBJECTS   required, "sub" values allowed to connect
  BEDBOOKING_OAUTH_AUDIENCE           default: BEDBOOKING_PUBLIC_URL
  BEDBOOKING_OAUTH_JWKS_URL           default: from the issuer's metadata
  BEDBOOKING_HTTP_HOST                default: 127.0.0.1
  BEDBOOKING_HTTP_PORT                default: 8787
  BEDBOOKING_HTTP_ALLOWED_ORIGINS     browser origins allowed to call the server
`;

export interface CliIo {
  /** stdout. Reserved for the MCP protocol once the server runs. */
  out: (text: string) => void;
  /** stderr. All diagnostics go here. */
  err: (text: string) => void;
  createTransport: () => Transport;
  store: CredentialStore;
  fetch: typeof fetch;
  prompt: (question: string) => Promise<string>;
  promptSecret: (question: string) => Promise<string>;
  readStdin: () => Promise<string>;
  /** Replaces the env file reader in tests. */
  loadEnvFile?: typeof loadEnvFile;
  /** Receives the listening HTTP server of "serve" (tests close it). */
  onHttpServer?: (server: HttpServer) => void;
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
  rawArgv: readonly string[],
  processEnv: Readonly<Record<string, string | undefined>>,
  io: CliIo,
): Promise<number | null> {
  let argv: string[];
  let envFile: EnvFile | null;
  try {
    const extracted = extractEnvFileArg(rawArgv);
    argv = extracted.rest;
    const path = extracted.path ?? defaultEnvFilePath(processEnv);
    envFile =
      path === null
        ? null
        : (io.loadEnvFile ?? loadEnvFile)({ path, explicit: extracted.path !== undefined });
  } catch (error) {
    if (!(error instanceof EnvFileError)) throw error;
    io.err(`bedbooking-mcp: configuration error: ${error.message}\n`);
    return EXIT_CONFIG_ERROR;
  }
  const fileEnv = envFile?.values ?? {};
  // Server options come from both; credentials are resolved with the two kept apart to name the source.
  const env = mergeEnv(processEnv, envFile);

  const serve = argv[0] === 'serve';
  if (serve) argv = argv.slice(1);

  if (argv[0] === 'auth') {
    try {
      return await runAuth(argv.slice(1), { ...io, env: processEnv, fileEnv });
    } catch (error) {
      if (!(error instanceof TerminalError)) throw error;
      io.err(`bedbooking-mcp: ${error.message}\n`);
      return EXIT_FAILURE;
    }
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    io.out(HELP);
    return EXIT_OK;
  }
  if (argv.includes('--version')) {
    io.out(`${readVersion()}\n`);
    return EXIT_OK;
  }

  const logger = createLogger({ write: io.err });
  const policy = loadOperationPolicy();
  let config;
  let remote;
  try {
    config = parseConfig({
      argv,
      env,
      knownGroups: Object.keys(policy.groups),
      knownTools: policy.operations.map((operation) => operation.tool),
    });
    remote = serve ? parseRemoteConfig(env) : null;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    io.err(`bedbooking-mcp: configuration error: ${error.message}\n`);
    return EXIT_CONFIG_ERROR;
  }

  const tokenManager = createTokenManager({
    // Read on demand, so "auth login" run while the server is up takes effect without a restart.
    getCredentials: () =>
      resolveCredentials({ store: io.store, env: processEnv, fileEnv }).resolved?.credentials ?? null,
    fetch: io.fetch,
    logger,
  });
  const authentication = () =>
    describeAuthentication({ store: io.store, env: processEnv, fileEnv, tokenManager });

  const apiFor = (effective: typeof config) =>
    createApiClient({
      operations: policy.operations,
      config: effective,
      tokenManager,
      fetch: io.fetch,
      logger,
    });

  if (remote !== null) {
    let jwksUrl = remote.jwksUrl;
    try {
      jwksUrl ??= await discoverJwksUrl(remote.issuer, io.fetch);
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      io.err(`bedbooking-mcp: configuration error: ${error.message}
`);
      return EXIT_CONFIG_ERROR;
    }
    const verifier = createTokenVerifier({
      issuer: remote.issuer,
      audience: remote.audience,
      jwksUrl,
      allowedSubjects: remote.allowedSubjects,
      fetch: io.fetch,
    });
    const version = readVersion();
    const handler = createRequestHandler({
      remote,
      config,
      verifier,
      logger,
      // One MCP server per request, built for that token's scopes; the BedBooking sign-in is shared.
      createMcpServer: (effective, principal) =>
        createServer({
          config: effective,
          policy,
          version,
          api: apiFor(effective),
          logger,
          authentication,
          audit: (event) =>
            logger.info('audit', { subject: principal.subject, client: principal.clientId, ...event }),
        }),
    });
    const httpServer = await listen(handler, remote.listenHost, remote.listenPort);
    io.onHttpServer?.(httpServer);
    if (!isLoopback(remote.listenHost)) {
      logger.warn('listening on a non-loopback address; put a TLS reverse proxy in front', {
        host: remote.listenHost,
      });
    }
    logger.info('remote server started', {
      host: remote.listenHost,
      port: boundPort(httpServer),
      publicUrl: remote.resource,
      issuer: remote.issuer,
      mode: config.mode,
      allowDestructive: config.allowDestructive,
      dryRun: config.dryRun,
    });
  } else {
    const server = createServer({
      config,
      policy,
      version: readVersion(),
      api: apiFor(config),
      logger,
      authentication,
    });
    await server.connect(io.createTransport());
  }
  logger.info('server started', {
    mode: config.mode,
    allowDestructive: config.allowDestructive,
    dryRun: config.dryRun,
    groups: [...config.groups.keys()],
  });
  const auth = authentication();
  if (envFile !== null) logger.info('env file loaded', { path: envFile.path, keys: Object.keys(fileEnv) });
  logger.info('credentials', { state: auth.state, source: auth.source });
  if (auth.state === 'not-configured' || auth.state === 'error') logger.warn(auth.detail);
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
    store: createKeyringStore(),
    fetch: globalThis.fetch,
    prompt,
    promptSecret,
    readStdin,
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
