import { describe, expect, test } from 'vitest';
import { createLogger, redact, REDACTED } from '../src/logging.js';

const TOKEN = 'f22484158bed66c0f64288efe52de0b7614a83b7';
const BASIC = Buffer.from(`owner@example.com:${TOKEN}`).toString('base64');

describe('redact', () => {
  test.each([
    ['bearer header', `Authorization: Bearer ${TOKEN}`],
    ['basic header', `Authorization: Basic ${BASIC}`],
    ['lowercase scheme', `authorization: bearer ${TOKEN}`],
    ['JSON token response', `{"access_token":"${TOKEN}","expires_in":3600}`],
    ['JSON with spaces', `{ "password": "${TOKEN}" }`],
    ['stored credential', `{"username":"owner@example.com","passwordSha1":"${TOKEN}"}`],
    ['form body', `email=owner%40example.com&password=${TOKEN}&lang=pl`],
    ['env style', `BEDBOOKING_PASSWORD_SHA1=${TOKEN}`],
    ['server secret', `BEDBOOKING_SERVER_SECRET=${TOKEN}`],
    ['OAuth client secret', `{"client_id":"bbm_x","client_secret":"${TOKEN}"}`],
    ['token request', `grant_type=refresh_token&refresh_token=${TOKEN}&client_secret=${TOKEN}`],
    ['prose', `login failed, token: ${TOKEN}`],
    ['headers object', JSON.stringify({ headers: { Authorization: `Bearer ${TOKEN}` } })],
  ])('removes the secret from a %s', (_name, input) => {
    const output = redact(input);
    expect(output).not.toContain(TOKEN);
    expect(output).not.toContain(BASIC);
    expect(output).toContain(REDACTED);
  });

  test('keeps the non-secret parts of the message readable', () => {
    expect(redact(`{"access_token":"${TOKEN}","expires_in":3600}`)).toBe(
      `{"access_token":"${REDACTED}","expires_in":3600}`,
    );
    expect(redact(`email=a%40b.pl&password=${TOKEN}&lang=pl`)).toBe(
      `email=a%40b.pl&password=${REDACTED}&lang=pl`,
    );
  });

  test('redacts an Authorization header even when the value is short or uses an unknown scheme', () => {
    expect(redact('Authorization: Basic abc')).toBe(`Authorization: ${REDACTED}`);
    expect(redact('authorization=Token xyz')).toBe(`authorization=${REDACTED}`);
  });

  test('redacts prefixed and upper-case key names', () => {
    expect(redact('BEDBOOKING_PASSWORD=hunter2 BEDBOOKING_MODE=read-only')).toBe(
      `BEDBOOKING_PASSWORD=${REDACTED} BEDBOOKING_MODE=read-only`,
    );
    expect(redact('my_token=abc')).toBe(`my_token=${REDACTED}`);
  });

  test('leaves ordinary text alone', () => {
    const text = 'GET /api/v2/reservation/list/id_calendar/12 -> 200 in 180 ms (basic plan, 3 items)';
    expect(redact(text)).toBe(text);
  });

  test('removes registered literal secrets in any surrounding format', () => {
    const output = redact(`unexpected body <<${TOKEN}>> and again ${TOKEN}`, [TOKEN]);
    expect(output).toBe(`unexpected body <<${REDACTED}>> and again ${REDACTED}`);
  });

  test('ignores an empty registered secret instead of corrupting the text', () => {
    expect(redact('hello', [''])).toBe('hello');
  });
});

describe('createLogger', () => {
  const capture = (level?: 'debug' | 'info' | 'warn' | 'error') => {
    const lines: string[] = [];
    return { lines, logger: createLogger({ write: (line) => lines.push(line), level }) };
  };

  test('writes one prefixed line per call', () => {
    const { lines, logger } = capture();
    logger.info('server started', { mode: 'read-only' });
    expect(lines).toEqual(['[bedbooking-mcp] info: server started {"mode":"read-only"}\n']);
  });

  test('never emits a secret passed in the message, the metadata or an error', () => {
    const { lines, logger } = capture('debug');
    logger.addSecret(TOKEN);
    logger.debug(`sending Authorization: Bearer ${TOKEN}`);
    logger.info('response', { body: { access_token: TOKEN }, raw: `<<${TOKEN}>>` });
    logger.warn('nested', { request: { headers: { Authorization: `Basic ${BASIC}` } } });
    logger.error('request failed', new Error(`401 for token ${TOKEN}`));
    logger.error('wrapped', { cause: new Error(`bad password=${TOKEN}`) });

    expect(lines).toHaveLength(5);
    const output = lines.join('');
    expect(output).not.toContain(TOKEN);
    expect(output).not.toContain(BASIC);
    expect(output).toContain('request failed');
  });

  test('redact() applies registered secrets to text bound for the MCP client', () => {
    const { logger } = capture();
    logger.addSecret(TOKEN);
    expect(logger.redact(`upstream said ${TOKEN}`)).toBe(`upstream said ${REDACTED}`);
  });

  test('removeSecret forgets only the value it is given', () => {
    const { logger } = capture();
    const expired = 'e'.repeat(40);
    logger.addSecret(TOKEN);
    logger.addSecret(expired);
    logger.removeSecret(expired);
    expect(logger.redact(`old ${expired} current ${TOKEN}`)).toBe(`old ${expired} current ${REDACTED}`);
  });

  test('suppresses messages below the configured level', () => {
    const { lines, logger } = capture('warn');
    logger.debug('a');
    logger.info('b');
    logger.warn('c');
    logger.error('d');
    expect(lines.map((line) => line.trim().slice(-1))).toEqual(['c', 'd']);
  });

  test('keeps a multi-line message on one line so log entries cannot be forged', () => {
    const { lines, logger } = capture();
    logger.info('guest note: hi\n[bedbooking-mcp] error: fake entry');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.match(/\n/g)).toHaveLength(1);
  });

  test('survives metadata that cannot be serialized', () => {
    const { lines, logger } = capture();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    logger.info('odd', circular);
    expect(lines[0]).toContain('[unserializable]');
  });
});
