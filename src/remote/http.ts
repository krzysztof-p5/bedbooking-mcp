import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Config } from '../config.js';
import type { Logger } from '../logging.js';
import { configCeiling, narrowConfig } from '../policy.js';
import { scopesUpTo, TokenError, type Principal, type TokenVerifier } from './auth.js';
import type { RemoteConfig } from './config.js';

export const MAX_BODY_BYTES = 1024 * 1024;
const HEADERS_TIMEOUT_MS = 10_000;
// A tool may read the current state and then write, 30 s each, after signing in.
const REQUEST_TIMEOUT_MS = 120_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;

const WELL_KNOWN = '/.well-known/oauth-protected-resource';

/** The built-in authorization server's endpoints (docs/REMOTE.md, "Logowanie przez BedBooking"). */
export interface AuthorizationServer {
  /** Answers the request and returns true when the path is one of its endpoints. */
  handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean>;
}

export interface HttpHandlerOptions {
  remote: RemoteConfig;
  /** The server's own configuration: the most any token can be granted. */
  config: Config;
  verifier: TokenVerifier;
  /** Builds the MCP server for one request, already narrowed to what the token allows. */
  createMcpServer: (config: Config, principal: Principal) => McpServer;
  logger: Logger;
  authorizationServer?: AuthorizationServer;
}

export type RequestHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

/** Where clients find the protected resource metadata (RFC 9728, section 3.1). */
export function metadataPath(remote: RemoteConfig): string {
  const path = remote.publicUrl.pathname.replace(/\/+$/, '');
  return `${WELL_KNOWN}${path}`;
}

export function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(text);
}

/** Reads the whole body as UTF-8, refusing more than `limit` bytes. */
export async function readText(req: IncomingMessage, limit: number): Promise<string> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > limit) throw new HttpError(413, 'payload_too_large', 'the request body is too large');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, 'payload_too_large', 'the request body is too large');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const text = await readText(req, MAX_BODY_BYTES);
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'invalid_request', 'the request body is not valid JSON');
  }
}

export function createRequestHandler(options: HttpHandlerOptions): RequestHandler {
  const { remote, config, verifier, logger } = options;
  const expectedHost = remote.publicUrl.host.toLowerCase();
  const endpointPath = remote.publicUrl.pathname;
  const resourceMetadataUrl = `${remote.publicUrl.origin}${metadataPath(remote)}`;
  // With the access level in "permissions" the provider knows no bedbooking scopes; asking for
  // them could fail the sign-in (invalid_scope), so none are advertised.
  const advertisedScopes =
    remote.auth.kind === 'external' && remote.auth.accessClaim === 'permissions'
      ? []
      : scopesUpTo(configCeiling(config) ?? 'read');
  const metadataPaths = new Set([metadataPath(remote), WELL_KNOWN]);
  const metadata = {
    resource: remote.resource,
    authorization_servers: [remote.issuer],
    ...(advertisedScopes.length > 0 ? { scopes_supported: advertisedScopes } : {}),
    bearer_methods_supported: ['header'],
    resource_name: 'BedBooking MCP',
  };

  const challenge = (error?: { code: string; description: string }) => {
    const parts = [`resource_metadata="${resourceMetadataUrl}"`];
    if (advertisedScopes.length > 0) parts.push(`scope="${advertisedScopes.join(' ')}"`);
    if (error) {
      // A quote or backslash would end the quoted-string early (RFC 9110, section 5.6.4).
      const description = error.description.replace(/["\\]/g, "'");
      parts.unshift(`error="${error.code}"`, `error_description="${description}"`);
    }
    return `Bearer ${parts.join(', ')}`;
  };

  const authenticate = async (req: IncomingMessage): Promise<Principal> => {
    const header = req.headers.authorization ?? '';
    const match = /^Bearer\s+([A-Za-z0-9\-._~+/]+=*)\s*$/i.exec(header);
    if (!match) {
      throw new HttpError(401, 'unauthorized', 'a bearer access token is required', {
        'WWW-Authenticate': challenge(),
      });
    }
    try {
      return await verifier.verify(match[1] as string);
    } catch (error) {
      if (!(error instanceof TokenError)) throw error;
      if (error.cause !== undefined) {
        const cause =
          error.cause instanceof Error ? `${error.cause.name}: ${error.cause.message}` : 'unknown';
        logger.warn('token verification failed', { cause });
      }
      if (error.kind === 'invalid_token') {
        throw new HttpError(401, 'invalid_token', error.message, {
          'WWW-Authenticate': challenge({ code: 'invalid_token', description: error.message }),
        });
      }
      if (error.kind === 'insufficient_scope') {
        throw new HttpError(403, 'insufficient_scope', error.message, {
          'WWW-Authenticate': challenge({ code: 'insufficient_scope', description: error.message }),
        });
      }
      throw new HttpError(403, 'access_denied', error.message);
    }
  };

  const handleMcp = async (req: IncomingMessage, res: ServerResponse, cors: Record<string, string>) => {
    // Authentication comes first: nothing about the endpoint is revealed, and no body is read, without a token.
    const principal = await authenticate(req);
    if (req.method !== 'POST') {
      // Stateless server: no SSE stream to open (GET) and no session to end (DELETE).
      throw new HttpError(405, 'method_not_allowed', 'only POST is supported', { Allow: 'POST' });
    }
    const contentType = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
    if (contentType !== 'application/json') {
      throw new HttpError(415, 'unsupported_media_type', 'the request body must be application/json');
    }
    const body = await readBody(req);

    const server = options.createMcpServer(narrowConfig(config, principal.ceiling), principal);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    for (const [name, value] of Object.entries(cors)) res.setHeader(name, value);
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  };

  return async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://placeholder');
    let cors: Record<string, string> = {};
    try {
      // DNS rebinding: a browser tricked into resolving another name to this server still sends that name.
      if ((req.headers.host ?? '').toLowerCase() !== expectedHost) {
        throw new HttpError(403, 'forbidden', 'unexpected Host header');
      }
      const origin = req.headers.origin;
      if (origin !== undefined) {
        // The server's own origin is its sign-in page posting the form.
        if (!remote.allowedOrigins.has(origin) && origin !== remote.publicUrl.origin) {
          throw new HttpError(403, 'forbidden', 'origin not allowed');
        }
        cors = {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Expose-Headers': 'WWW-Authenticate',
          Vary: 'Origin',
        };
      }
      if (req.method === 'OPTIONS' && origin !== undefined) {
        res.writeHead(204, {
          ...cors,
          'Access-Control-Allow-Methods': 'GET, POST',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version',
          'Access-Control-Max-Age': '600',
        });
        res.end();
        return;
      }
      if (metadataPaths.has(url.pathname)) {
        if (req.method !== 'GET')
          throw new HttpError(405, 'method_not_allowed', 'only GET is supported', { Allow: 'GET' });
        send(res, 200, metadata, cors);
        return;
      }
      if (url.pathname !== endpointPath) {
        if (await options.authorizationServer?.handle(req, res, url)) return;
        throw new HttpError(404, 'not_found', 'not found');
      }
      await handleMcp(req, res, cors);
    } catch (error) {
      if (error instanceof HttpError) {
        logger.warn('request rejected', {
          status: error.status,
          reason: error.code,
          method: req.method,
          path: url.pathname,
        });
        if (!res.headersSent) {
          send(
            res,
            error.status,
            { error: error.code, error_description: error.message },
            { ...cors, ...error.headers },
          );
        }
        return;
      }
      logger.error('request failed', error instanceof Error ? { error: error.name } : undefined);
      if (!res.headersSent)
        send(res, 500, { error: 'server_error', error_description: 'internal error' }, cors);
      else res.destroy();
    }
  };
}

/** Starts listening; resolves once the port is bound. */
export async function listen(handler: RequestHandler, host: string, port: number): Promise<Server> {
  const server = createHttpServer((req, res) => void handler(req, res));
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server;
}

export function boundPort(server: Server): number {
  return (server.address() as AddressInfo).port;
}
