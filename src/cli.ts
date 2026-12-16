#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import type { Server as HttpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { createApiClient } from './api/client.js';
import { runAuth } from './auth/cli.js';
import { createKeyringStore, resolveCredentials, type CredentialStore } from './auth/credentials.js';
import { describeAuthentication, describeRemoteLogin } from './auth/status.js';
import { prompt, promptSecret, readStdin, TerminalError } from './auth/terminal.js';
import { createTokenManager, type TokenManager } from './auth/token-manager.js';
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
import { configCeiling } from './policy.js';
import { createTokenVerifier, discoverJwksUrl, type TokenVerifier } from './remote/auth.js';
import { isLoopback, parseRemoteConfig, type BuiltinAuthConfig, type RemoteConfig } from './remote/config.js';
import { boundPort, createRequestHandler, listen, type AuthorizationServer } from './remote/http.js';
import { deriveKeys } from './remote/login/keys.js';
import { createBuiltinLogin } from './remote/login/server.js';
import { otpauthUri, base32 } from './remote/login/totp.js';
import { createServer } from './server.js';

const HELP = `bedbooking-mcp — MCP server for the BedBooking API

Usage:
  bedbooking-mcp [options]      start the server on stdio
  bedbooking-mcp serve [options]
                                start the remote server (Streamable HTTP + OAuth), see docs/REMOTE.md
  bedbooking-mcp auth login     save BedBooking credentials in the system credential store
  bedbooking-mcp auth status    show whether credentials are configured
  bedbooking-mcp auth logout    remove saved credentials
  bedbooking-mcp totp <login>   show the authenticator app key of a login (built-in sign-in)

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
  BEDBOOKING_HTTP_HOST                default: 127.0.0.1
  BEDBOOKING_HTTP_PORT                default: 8787
  BEDBOOKING_HTTP_ALLOWED_ORIGINS     browser origins allowed to call the server
 Built-in sign-in with BedBooking logins (default):
  BEDBOOKING_SERVER_SECRET            required, e.g. from: openssl rand -base64 32
  BEDBOOKING_ALLOWED_USERS            required, BedBooking logins allowed to sign in
  BEDBOOKING_TOTP_REQUIRED            true: also ask for an authenticator app code
  BEDBOOKING_OAUTH_REDIRECT_HOSTS     default: claude.ai,claude.com
 External identity provider (instead of the above):
  BEDBOOKING_OAUTH_ISSUER             the identity provider issuing access tokens
  BEDBOOKING_OAUTH_ALLOWED_SUBJECTS   required with it, "sub" values allowed to connect
  BEDBOOKING_OAUTH_AUDIENCE           default: BEDBOOKING_PUBLIC_URL
  BEDBOOKING_OAUTH_JWKS_URL           default: from the issuer's metadata
  BEDBOOKING_OAUTH_ACCESS_CLAIM       scope (default) or permissions (WorkOS AuthKit)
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
  if (argv[0] === 'totp') return showTotp(argv.slice(1), env, io);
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

  const apiFor = (effective: typeof config, manager: TokenManager = tokenManager) =>
    createApiClient({
      operations: policy.operations,
      config: effective,
      tokenManager: manager,
      fetch: io.fetch,
      logger,
    });

  const builtin = remote?.auth.kind === 'builtin';
  if (remote !== null) {
    let verifier: TokenVerifier;
    let authorizationServer: AuthorizationServer | undefined;
    // The BedBooking sign-in of whoever signed in to the server (built-in sign-in only).
    let tokenManagerFor:
      ((principal: { credentials?: { username: string; passwordSha1: string } }) => TokenManager) | null =
      null;
    if (remote.auth.kind === 'builtin') {
      const login = createBuiltinLogin({
        remote: remote as RemoteConfig & { auth: BuiltinAuthConfig },
        ceiling: configCeiling(config),
        fetch: io.fetch,
        logger,
      });
      verifier = login.verifier;
      authorizationServer = login.authorizationServer;
      tokenManagerFor = (principal) => {
        // The verifier always sets them; without them nothing may fall back to other credentials.
        if (principal.credentials === undefined) throw new Error('signed-in user without credentials');
        return login.tokenManagerFor(principal.credentials);
      };
    } else {
      let jwksUrl = remote.auth.jwksUrl;
      try {
        jwksUrl ??= await discoverJwksUrl(remote.issuer, io.fetch);
      } catch (error) {
        if (!(error instanceof ConfigError)) throw error;
        io.err(`bedbooking-mcp: configuration error: ${error.message}\n`);
        return EXIT_CONFIG_ERROR;
      }
      verifier = createTokenVerifier({
        issuer: remote.issuer,
        audience: remote.audience,
        jwksUrl,
        allowedSubjects: remote.auth.allowedSubjects,
        accessClaim: remote.auth.accessClaim,
        fetch: io.fetch,
      });
    }
    const version = readVersion();
    const handler = createRequestHandler({
      remote,
      config,
      verifier,
      logger,
      authorizationServer,
      // One MCP server per request, built for that token's scopes. With an external provider the
      // server's own BedBooking sign-in is shared; with the built-in one each user has their own.
      createMcpServer: (effective, principal) => {
        const manager = tokenManagerFor?.(principal) ?? tokenManager;
        return createServer({
          config: effective,
          policy,
          version,
          api: apiFor(effective, manager),
          logger,
          authentication: tokenManagerFor === null ? authentication : () => describeRemoteLogin(manager),
          audit: (event) =>
            logger.info('audit', { subject: principal.subject, client: principal.clientId, ...event }),
        });
      },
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
      signIn: remote.auth.kind === 'builtin' ? 'bedbooking' : 'external',
      ...(remote.auth.kind === 'builtin'
        ? { allowedUsers: remote.auth.allowedUsers.size, totpRequired: remote.auth.totpRequired }
        : { accessClaim: remote.auth.accessClaim }),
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
  if (envFile !== null) logger.info('env file loaded', { path: envFile.path, keys: Object.keys(fileEnv) });
  // With the built-in sign-in the server has no credentials of its own: each user brings theirs.
  if (!builtin) {
    const auth = authentication();
    logger.info('credentials', { state: auth.state, source: auth.source });
    if (auth.state === 'not-configured' || auth.state === 'error') logger.warn(auth.detail);
  }
  return null;
}

/**
 * Prints the authenticator app key of one login. The key is derived from
 * BEDBOOKING_SERVER_SECRET, so nothing is stored; it goes to stdout only,
 * for the owner to scan or type into the app.
 */
function showTotp(args: string[], env: Readonly<Record<string, string | undefined>>, io: CliIo): number {
  const login = args[0]?.trim() ?? '';
  if (login === '' || args.length > 1) {
    io.err('bedbooking-mcp: usage: bedbooking-mcp totp <BedBooking login>\n');
    return EXIT_CONFIG_ERROR;
  }
  let remote;
  try {
    remote = parseRemoteConfig(env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    io.err(`bedbooking-mcp: configuration error: ${error.message}\n`);
    return EXIT_CONFIG_ERROR;
  }
  if (remote.auth.kind !== 'builtin') {
    io.err('bedbooking-mcp: "totp" applies to the built-in sign-in, not to an external identity provider\n');
    return EXIT_CONFIG_ERROR;
  }
  if (!remote.auth.allowedUsers.has(login.toLowerCase())) {
    io.err(`bedbooking-mcp: "${login}" is not in BEDBOOKING_ALLOWED_USERS\n`);
    return EXIT_CONFIG_ERROR;
  }
  const secret = deriveKeys(remote.auth.secret).totpSecret(login);
  const issuer = `BedBooking MCP (${remote.publicUrl.hostname})`;
  io.out(
    [
      `Authenticator app key for ${login} — keep it private, like a password.`,
      '',
      `Key (type it in):  ${base32(secret)
        .replace(/(.{4})/g, '$1 ')
        .trim()}`,
      `URI (or QR code):  ${otpauthUri(secret, login, issuer)}`,
      '',
      'On Linux, a QR code for the terminal: qrencode -t ansiutf8 "<URI>"',
      remote.auth.totpRequired
        ? 'BEDBOOKING_TOTP_REQUIRED is on: the code is asked for at every sign-in.'
        : 'Set BEDBOOKING_TOTP_REQUIRED=true to ask for the code at every sign-in.',
      'Changing BEDBOOKING_SERVER_SECRET changes this key.',
      '',
    ].join('\n'),
  );
  return EXIT_OK;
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
