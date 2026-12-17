export const REDACTED = '[REDACTED]';

// Key names whose values are secrets: password, passwordSha1, BEDBOOKING_PASSWORD_SHA1, access_token, token,
// client_secret, BEDBOOKING_SERVER_SECRET…
const SECRET_KEY = String.raw`(?:[a-z0-9_]*password\w*|[a-z0-9_]*secret\w*|access_token|refresh_token|token)`;
// A word boundary is not enough here: an underscore is a word character, so
// it would miss X_PASSWORD=….
const KEY_START = String.raw`(?<![A-Za-z0-9])`;
const PATTERNS: readonly [RegExp, string][] = [
  // The whole value of an Authorization header, whatever its length or scheme
  [/(authorization["']?\s*[:=]\s*["']?)[^"'\r\n,}]+/gi, `$1${REDACTED}`],
  // A scheme followed by something token-shaped, outside a header. The length
  // floor keeps prose such as "basic plan" intact.
  [/\b(bearer|basic)\s+[A-Za-z0-9+/=._~-]{16,}/gi, `$1 ${REDACTED}`],
  // JSON-ish pairs: "password": "x", 'access_token':'x'
  [new RegExp(String.raw`(["']${SECRET_KEY}["']\s*:\s*)(?:"[^"]*"|'[^']*')`, 'gi'), `$1"${REDACTED}"`],
  // Form/query/env/log pairs: password=x, BEDBOOKING_PASSWORD_SHA1=x, token: x
  [new RegExp(String.raw`(${KEY_START}${SECRET_KEY}\s*[=:]\s*)[^\s&,;"'}]+`, 'gi'), `$1${REDACTED}`],
];

/**
 * Removes credentials from text that is about to leave the process.
 * `secrets` are known literal values (password hash, current token) and are
 * removed wherever they occur, regardless of the surrounding format.
 */
export function redact(text: string, secrets: Iterable<string> = []): string {
  let result = text;
  for (const secret of secrets) {
    if (secret !== '') result = result.split(secret).join(REDACTED);
  }
  for (const [pattern, replacement] of PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

const LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LEVELS)[number];

export interface Logger {
  debug(message: string, meta?: unknown): void;
  info(message: string, meta?: unknown): void;
  warn(message: string, meta?: unknown): void;
  error(message: string, meta?: unknown): void;
  /** Registers a literal value that must never appear in output from now on. */
  addSecret(value: string): void;
  /**
   * Forgets a value registered with addSecret, once it no longer grants anything (an expired
   * token). Every registered value is searched for in every line, so the set must not only grow.
   */
  removeSecret(value: string): void;
  /** Applies the logger's redaction to arbitrary text, e.g. an error returned to the MCP client. */
  redact(text: string): string;
}

export interface LoggerOptions {
  /** Destination for finished lines. Defaults to stderr: stdout carries the MCP protocol. */
  write?: (line: string) => void;
  level?: LogLevel;
}

function serializeMeta(meta: unknown): string {
  if (meta instanceof Error) return `${meta.name}: ${meta.message}`;
  try {
    return JSON.stringify(meta, (_key, value: unknown) =>
      value instanceof Error ? { name: value.name, message: value.message } : value,
    );
  } catch {
    return '[unserializable]';
  }
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const write = options.write ?? ((line: string) => void process.stderr.write(line));
  const threshold = LEVELS.indexOf(options.level ?? 'info');
  const secrets = new Set<string>();
  const clean = (text: string) => redact(text, secrets);

  const log = (level: LogLevel) => (message: string, meta?: unknown) => {
    if (LEVELS.indexOf(level) < threshold) return;
    const suffix = meta === undefined ? '' : ` ${serializeMeta(meta)}`;
    // Redaction runs on the fully assembled line so nothing can bypass it.
    write(`${clean(`[bedbooking-mcp] ${level}: ${message}${suffix}`).replace(/[\r\n]+/g, ' ')}\n`);
  };

  return {
    debug: log('debug'),
    info: log('info'),
    warn: log('warn'),
    error: log('error'),
    addSecret: (value) => void secrets.add(value),
    removeSecret: (value) => void secrets.delete(value),
    redact: clean,
  };
}
