import { describe, expect, test, vi } from 'vitest';
import type { Credentials } from '../src/auth/credentials.js';
import { AuthError, createTokenManager, REFRESH_MARGIN_MS } from '../src/auth/token-manager.js';
import { captureLogger, fakeFetch, json, tokenResponse, type Responder } from './helpers.js';

const HASH = '5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8'; // sha1("password")
const credentials: Credentials = { username: 'owner@example.com', passwordSha1: HASH };
const TOKEN_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const TOKEN_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const INVALID = () =>
  json(400, { error: 'invalid_client', error_description: 'The client credentials are invalid' });

function setup(responders: Responder[], current: { value: Credentials | null } = { value: credentials }) {
  const http = fakeFetch(...responders);
  const log = captureLogger();
  const clock = { now: 1_000_000 };
  const manager = createTokenManager({
    getCredentials: () => current.value,
    fetch: http.fetch,
    logger: log.logger,
    now: () => clock.now,
  });
  return { http, log, clock, manager, current };
}

describe('signing in', () => {
  test('sends the request the BedBooking API documents', async () => {
    const { http, manager } = setup([tokenResponse(TOKEN_A)]);
    expect(await manager.getToken()).toBe(TOKEN_A);

    expect(http.calls).toHaveLength(1);
    const call = http.calls[0]!;
    expect(call.url).toBe('https://api.bed-booking.com/api/v2/authorize');
    expect(call.method).toBe('POST');
    expect(call.body).toBe('grant_type=client_credentials');
    expect(call.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    // base64("owner@example.com:" + sha1("password")), computed independently of the implementation
    expect(call.headers.Authorization).toBe(
      'Basic b3duZXJAZXhhbXBsZS5jb206NWJhYTYxZTRjOWI5M2YzZjA2ODIyNTBiNmNmODMzMWI3ZWU2OGZkOA==',
    );
  });

  test('refuses to follow redirects, which would forward the credentials elsewhere', async () => {
    const { http, manager } = setup([tokenResponse(TOKEN_A)]);
    await manager.getToken();
    expect(http.calls[0]!.redirect).toBe('error');
  });

  test('without credentials it fails with instructions and sends nothing', async () => {
    const { http, manager } = setup([], { value: null });
    await expect(manager.getToken()).rejects.toMatchObject({ kind: 'no-credentials', message: /auth login/ });
    expect(http.calls).toHaveLength(0);
  });
});

describe('token lifetime', () => {
  test('reuses the token until shortly before it expires, then signs in again', async () => {
    const { http, clock, manager } = setup([tokenResponse(TOKEN_A, 3600), tokenResponse(TOKEN_B, 3600)]);
    expect(await manager.getToken()).toBe(TOKEN_A);

    clock.now += 3600_000 - REFRESH_MARGIN_MS - 1;
    expect(await manager.getToken()).toBe(TOKEN_A);
    expect(http.calls).toHaveLength(1);

    clock.now += 1; // now inside the refresh margin
    expect(manager.state()).toBe('not-attempted');
    expect(await manager.getToken()).toBe(TOKEN_B);
    expect(http.calls).toHaveLength(2);
  });

  test('assumes one hour when the response gives no usable lifetime', async () => {
    const { http, clock, manager } = setup([
      json(200, { access_token: TOKEN_A, expires_in: 'soon' }),
      tokenResponse(TOKEN_B),
    ]);
    await manager.getToken();
    clock.now += 3600_000 - REFRESH_MARGIN_MS - 1;
    expect(await manager.getToken()).toBe(TOKEN_A);
    clock.now += 2;
    expect(await manager.getToken()).toBe(TOKEN_B);
    expect(http.calls).toHaveLength(2);
  });

  test('concurrent callers share a single sign-in', async () => {
    let release!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => (release = resolve));
    const { http, manager } = setup([() => gate]);
    const all = Promise.all([manager.getToken(), manager.getToken(), manager.getToken()]);
    release(tokenResponse(TOKEN_A));
    expect(await all).toEqual([TOKEN_A, TOKEN_A, TOKEN_A]);
    expect(http.calls).toHaveLength(1);
  });

  test('invalidate drops the current token but ignores a stale one', async () => {
    const { http, manager } = setup([tokenResponse(TOKEN_A), tokenResponse(TOKEN_B)]);
    await manager.getToken();
    manager.invalidate('some-older-token');
    expect(await manager.getToken()).toBe(TOKEN_A);
    manager.invalidate(TOKEN_A);
    expect(await manager.getToken()).toBe(TOKEN_B);
    expect(http.calls).toHaveLength(2);
  });
});

describe('failures', () => {
  test('rejected credentials are not sent again, so a wrong password cannot lock the account', async () => {
    const { http, manager } = setup([INVALID()]);
    await expect(manager.getToken()).rejects.toMatchObject({ kind: 'invalid-credentials' });
    await expect(manager.getToken()).rejects.toMatchObject({ kind: 'invalid-credentials' });
    await expect(manager.getToken()).rejects.toBeInstanceOf(AuthError);
    expect(http.calls).toHaveLength(1);
    expect(manager.state()).toBe('rejected');
  });

  test('new credentials are tried after a rejection', async () => {
    const current = { value: credentials as Credentials | null };
    const { http, manager } = setup([INVALID(), tokenResponse(TOKEN_A)], current);
    await expect(manager.getToken()).rejects.toMatchObject({ kind: 'invalid-credentials' });
    current.value = { username: 'owner@example.com', passwordSha1: 'c'.repeat(40) };
    expect(await manager.getToken()).toBe(TOKEN_A);
    expect(http.calls).toHaveLength(2);
    expect(manager.state()).toBe('signed-in');
  });

  test('a network failure is reported as unavailable and can be retried later', async () => {
    const { http, manager } = setup([new TypeError('fetch failed'), tokenResponse(TOKEN_A)]);
    await expect(manager.getToken()).rejects.toMatchObject({
      kind: 'unavailable',
      message: /could not reach BedBooking/,
    });
    expect(manager.state()).toBe('not-attempted');
    expect(await manager.getToken()).toBe(TOKEN_A);
    expect(http.calls).toHaveLength(2);
  });

  test.each([
    ['server error', json(503, { error: 'maintenance' })],
    ['success without a token', json(200, { expires_in: 3600 })],
    ['success that is not JSON', new Response('<html>ok</html>', { status: 200 })],
  ])('%s is unavailable, not a credential rejection', async (_name, response) => {
    const { manager } = setup([response]);
    await expect(manager.getToken()).rejects.toMatchObject({ kind: 'unavailable' });
    expect(manager.state()).toBe('not-attempted');
  });
});

describe('secrets', () => {
  test('neither the hash, the Basic header nor the token reach the log', async () => {
    const { log, manager } = setup([tokenResponse(TOKEN_A)]);
    await manager.getToken();
    // anything logged afterwards is covered too, because the values were registered
    log.logger.info('debugging', {
      token: TOKEN_A,
      raw: `sent ${HASH}`,
      header: `Basic ${Buffer.from(`owner@example.com:${HASH}`).toString('base64')}`,
    });

    const output = log.text();
    expect(output).toContain('signed in to BedBooking');
    expect(output).not.toContain(TOKEN_A);
    expect(output).not.toContain(HASH);
    expect(output).not.toContain('b3duZXJAZXhhbXBsZS5jb20');
  });

  test('only the two latest tokens stay registered, so the redaction set does not grow forever', async () => {
    const TOKEN_C = 'c'.repeat(40);
    const { log, clock, manager } = setup([
      tokenResponse(TOKEN_A, 3600),
      tokenResponse(TOKEN_B, 3600),
      tokenResponse(TOKEN_C, 3600),
    ]);
    const removed = vi.spyOn(log.logger, 'removeSecret');
    const renew = async () => {
      clock.now += 3600_000;
      await manager.getToken();
    };
    await manager.getToken();
    await renew();
    // The previous token may still be in use for the refresh margin: it stays redacted.
    expect(removed).not.toHaveBeenCalled();
    await renew();
    expect(removed.mock.calls).toEqual([[TOKEN_A]]);
    expect(log.logger.redact(`${TOKEN_B} ${TOKEN_C}`)).not.toMatch(/[bc]{40}/);
    // The credentials themselves are never forgotten.
    expect(log.logger.redact(`sent ${HASH}`)).not.toContain(HASH);
  });

  test('error messages do not carry credentials, even if the transport error quotes the request', async () => {
    const leaky = new TypeError(`request to authorize failed, headers: Authorization: Basic ${HASH}`);
    const { manager, log } = setup([leaky]);
    const error = (await manager.getToken().catch((caught: unknown) => caught)) as Error;
    expect(error).toBeInstanceOf(Error);
    expect(error.message).not.toContain(HASH);
    expect(log.text()).not.toContain(HASH);
  });
});
