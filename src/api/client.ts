import { API_BASE_URL, type TokenManager } from '../auth/token-manager.js';
import type { Config } from '../config.js';
import type { Logger } from '../logging.js';
import type { Operation } from '../operation-policy.js';
import { decide } from '../policy.js';
import { buildPath, encodeForm, type FormBody, type PathParams } from './encoding.js';

const DEFAULT_TIMEOUT_MS = 30_000;

/** The operation is not available under the current configuration. No request was sent. */
export class PolicyError extends Error {
  override name = 'PolicyError';
}

/** BedBooking answered with an error. */
export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    readonly status: number,
    /** Messages from the API's response envelope, already stripped of secrets. */
    readonly messages: readonly string[],
  ) {
    super(`BedBooking API error (HTTP ${status})${messages.length > 0 ? `: ${messages.join('; ')}` : ''}`);
  }
}

export interface ApiRequest {
  pathParams?: PathParams;
  /** Path placeholders that must be present; the rest are optional. */
  requiredPathParams?: readonly string[];
  /** Filters appended to the path as "/key/value" pairs. */
  extraPathParams?: PathParams;
  /** Query string parameters, encoded like a form (arrays as key[]); missing values are left out. */
  query?: FormBody;
  /** Sent as application/x-www-form-urlencoded. */
  form?: FormBody;
  /** Sent as application/json. Mutually exclusive with `form`. */
  json?: unknown;
}

export interface ApiResult {
  status: number;
  /** Informational messages from the response envelope. */
  messages: string[];
  /** `items` of the envelope, or the whole body when the response is not an envelope. */
  data: unknown;
  /** Other top-level fields of the envelope, e.g. next_page, max_page and count of paginated lists. */
  meta: Record<string, unknown>;
  /**
   * Present only in dry-run mode, for a write or destructive operation: the
   * request that would have been sent. Nothing was sent and `data` is null.
   */
  dryRun?: DryRunRequest;
}

/** A request described instead of sent (docs/ACCESS-MODES.md, "Tryb na sucho"). */
export interface DryRunRequest {
  method: string;
  /** Full URL including the query string. */
  url: string;
  contentType?: 'application/x-www-form-urlencoded' | 'application/json';
  /**
   * The body as it would go over the wire: form fields keyed exactly as encoded
   * (arrays under "key[]"), or the JSON value.
   */
  body?: unknown;
}

export interface ApiClient {
  /** Executes one catalogued operation, identified by its "METHOD /path" key. */
  execute(operationKey: string, request?: ApiRequest): Promise<ApiResult>;
}

export interface ApiClientOptions {
  operations: readonly Operation[];
  config: Config;
  tokenManager: TokenManager;
  fetch: typeof fetch;
  logger: Logger;
  timeoutMs?: number;
}

function parseJson(text: string): unknown {
  try {
    return text === '' ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/** String messages of an envelope; blank ones (the API sends [""] for "nothing to say") are dropped. */
const asMessages = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    : [];

function errorMessages(body: unknown, fallbackText: string): string[] {
  if (body !== null && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    const messages = asMessages(record.messages);
    for (const key of ['error_description', 'error']) {
      const value = record[key];
      if (typeof value === 'string' && value !== '' && !messages.includes(value)) messages.push(value);
    }
    return messages;
  }
  const text = fallbackText.trim();
  return text === '' ? [] : [text.slice(0, 300)];
}

/** Form fields as they would be encoded, so a dry run shows the real field names and values. */
function formFields(form: FormBody): Record<string, string | string[]> {
  const params = new URLSearchParams(encodeForm(form));
  const fields: Record<string, string | string[]> = {};
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    fields[key] = key.endsWith('[]') || values.length > 1 ? values : values[0]!;
  }
  return fields;
}

function describeRequest(operation: Operation, path: string, request: ApiRequest): DryRunRequest {
  const description: DryRunRequest = { method: operation.method, url: `${API_BASE_URL}${path}` };
  if (request.json !== undefined) {
    description.contentType = 'application/json';
    // Round-trip so the description holds exactly what JSON.stringify would send.
    description.body = JSON.parse(JSON.stringify(request.json)) as unknown;
  } else if (request.form !== undefined) {
    description.contentType = 'application/x-www-form-urlencoded';
    description.body = formFields(request.form);
  }
  return description;
}

/**
 * The only way to reach the BedBooking API. It accepts catalogued operations
 * only and re-checks the access policy before every request, so a mistake in
 * tool registration cannot turn into a write in read-only mode.
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const { config, tokenManager, logger } = options;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const byKey = new Map(options.operations.map((operation) => [operation.key, operation]));

  async function send(operation: Operation, path: string, request: ApiRequest, token: string) {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
    let body: string | undefined;
    if (request.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(request.json);
    } else if (request.form !== undefined) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = encodeForm(request.form);
    }
    return options.fetch(`${API_BASE_URL}${path}`, {
      method: operation.method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  return {
    async execute(operationKey, request = {}) {
      const operation = byKey.get(operationKey);
      if (operation === undefined) {
        throw new PolicyError(`"${operationKey}" is not an operation this server can perform`);
      }
      const decision = decide(operation, config);
      if (!decision.allowed) {
        throw new PolicyError(`operation not available in the current mode: ${decision.reason}`);
      }
      if (request.form !== undefined && request.json !== undefined) {
        throw new TypeError('a request cannot have both a form and a JSON body');
      }
      const query = request.query === undefined ? '' : encodeForm(request.query);
      const path =
        buildPath(operation.path, request.pathParams, {
          required: request.requiredPathParams,
          extra: request.extraPathParams,
        }) + (query === '' ? '' : `?${query}`);

      if (config.dryRun && operation.access !== 'read') {
        // Checked after the policy and after the request is built, so a dry run
        // reports the same refusals and invalid arguments a real call would. No
        // sign-in either: nothing at all goes to the network.
        logger.info('api call not sent (dry run)', { operation: operation.key });
        return {
          status: 0,
          messages: [],
          data: null,
          meta: {},
          dryRun: describeRequest(operation, path, request),
        };
      }

      const startedAt = Date.now();
      let token = await tokenManager.getToken();
      let response = await send(operation, path, request, token);
      if (response.status === 401) {
        // A 401 means the request was not processed, so one retry with a fresh
        // token is safe even for writes. Nothing else is ever retried.
        tokenManager.invalidate(token);
        token = await tokenManager.getToken();
        response = await send(operation, path, request, token);
      }

      const text = await response.text();
      const body = parseJson(text);
      // The path template is logged, not the filled path or any payload.
      logger.info('api call', {
        operation: operation.key,
        status: response.status,
        ms: Date.now() - startedAt,
      });

      if (!response.ok) {
        throw new ApiError(
          response.status,
          errorMessages(body, text).map((message) => logger.redact(message)),
        );
      }
      if (body !== null && typeof body === 'object' && !Array.isArray(body) && 'items' in body) {
        const { items, messages, ...meta } = body as Record<string, unknown>;
        return { status: response.status, messages: asMessages(messages), data: items, meta };
      }
      return { status: response.status, messages: [], data: body ?? text, meta: {} };
    },
  };
}
