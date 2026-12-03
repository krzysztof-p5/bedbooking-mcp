import { z } from 'zod';
import type { ApiRequest, ApiResult } from '../api/client.js';

export type ToolContent =
  | { type: 'text'; text: string }
  | { type: 'resource'; resource: { uri: string; mimeType: string; blob: string } };

/**
 * One MCP tool, bound to one catalogued API operation. The tool's name, group
 * and access level are not stated here: they come from operation-policy.json.
 */
export interface ToolDefinition {
  /** "METHOD /path" key of the operation in operation-policy.json. */
  operation: string;
  title: string;
  /** Written for the model: what the tool returns and when to use it. */
  description: string;
  input: z.ZodRawShape;
  /**
   * A read sent before the request, whose result `request` receives: for forms the API saves as a
   * whole, so that fields the caller leaves out keep their current values. Must be a read operation.
   */
  current?: { operation: string; request: (args: never) => ApiRequest };
  /** Turns validated arguments into an API request. May throw InputError. */
  request: (args: never, current: ApiResult | undefined) => ApiRequest;
  /** Shapes the API result for the model. Defaults to the compacted data. */
  output?: (result: ApiResult, args: never, current: ApiResult | undefined) => unknown;
  /** Replaces the default JSON text content, e.g. to return a file. */
  content?: (result: ApiResult, args: never) => ToolContent[];
}

/** Arguments passed validation of individual fields but are inconsistent as a whole. */
export class InputError extends Error {
  override name = 'InputError';
}

/** Declares a tool with arguments typed from its input shape. */
export function defineTool<Shape extends z.ZodRawShape>(definition: {
  operation: string;
  title: string;
  description: string;
  input: Shape;
  current?: { operation: string; request: (args: z.infer<z.ZodObject<Shape>>) => ApiRequest };
  request: (args: z.infer<z.ZodObject<Shape>>, current: ApiResult | undefined) => ApiRequest;
  output?: (result: ApiResult, args: z.infer<z.ZodObject<Shape>>, current: ApiResult | undefined) => unknown;
  content?: (result: ApiResult, args: z.infer<z.ZodObject<Shape>>) => ToolContent[];
}): ToolDefinition {
  return definition as unknown as ToolDefinition;
}

// ---- shared input fields ----

/**
 * Appended to the description of a write tool that has only contract tests: its request follows the
 * specification but was never sent to the live API (docs/TESTING.md lists them).
 */
export const NOT_VERIFIED_LIVE =
  'Not yet verified on the live BedBooking API: check the outcome with the matching read tool.';

export const id = (what: string) => z.number().int().positive().describe(what);

export const calendarId = id(
  'Calendar ID (id_calendar). An account usually has one; get it from bedbooking_calendars_list.',
);

const isRealDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export const isoDate = (what: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'expected a date as YYYY-MM-DD')
    .refine(isRealDate, 'not a real calendar date')
    .describe(`${what} (YYYY-MM-DD)`);

export const isoDateTime = (what: string) =>
  z
    .string()
    .refine((value) => !Number.isNaN(Date.parse(value)), 'expected an ISO 8601 date or date-time')
    .describe(`${what} (ISO 8601, e.g. 2027-03-01 or 2027-03-01T12:00:00Z)`);

export const toUnixSeconds = (isoDateOrDateTime: string): number =>
  Math.floor(Date.parse(isoDateOrDateTime) / 1000);

export const BOARD = ['OV', 'BB', 'HB', 'FB'] as const;
export const board = z
  .enum(BOARD)
  .default('OV')
  .describe('Board: OV = room only, BB = breakfast, HB = half board, FB = full board');

export const childrenAges = z
  .array(z.number().int().min(0).max(17))
  .max(4)
  .default([])
  .describe('Age of each child, at most 4. Empty when there are no children.');

/** Language code: "pl", "en", "de" or a regional variant such as "pt_BR". No default. */
export const languageCode = z
  .string()
  .regex(/^[a-z]{2}(_[A-Z]{2})?$/, 'expected a language code such as "pl", "en" or "pt_BR"');

/** Language of translated names and texts, Polish when omitted. */
export const dictionaryLang = languageCode
  .default('pl')
  .describe('Language of the names: "pl", "en", "de", or a regional variant such as "pt_BR"');

export const page = z.number().int().min(1).default(1).describe('Page number, starting at 1');

// ---- shared output helpers ----

/**
 * Removes null, empty-string and empty-collection fields. API objects have
 * dozens of unused fields; dropping them keeps responses small for the model.
 */
export function compact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compact);
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(value)) {
      const item = compact(raw);
      const isEmpty =
        item === null ||
        item === undefined ||
        item === '' ||
        (Array.isArray(item) && item.length === 0) ||
        (typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length === 0);
      if (!isEmpty) result[key] = item;
    }
    return result;
  }
  return value;
}

/** Field names that hold credentials (tokens, keys, secrets) wherever they appear. */
const SECRET_FIELD = /secret|token|password|passwd|api_?key|signature|posauth/i;

/**
 * Removes credential-like fields at every depth. Used where the API returns
 * integration settings whose exact shape is not documented, so that a channel
 * or payment key never reaches the model even if it shows up in a new field.
 */
export function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecrets);
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (!SECRET_FIELD.test(key)) result[key] = withoutSecrets(item);
    }
    return result;
  }
  return value;
}

/** The API marks dates as UTC-midnight timestamps; this turns one back into YYYY-MM-DD. */
export function timestampToDate(value: unknown): string | undefined {
  const seconds = Number(value);
  if (value === null || value === '' || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

export const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Pagination summary from the envelope of a list response. */
export function pagination(meta: Record<string, unknown>, currentPage: number) {
  return compact({
    page: currentPage,
    pages: meta.max_page,
    total: meta.count,
    has_next: typeof meta.next_page === 'string' && meta.next_page !== '',
  });
}
