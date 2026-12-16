import { createHmac, timingSafeEqual } from 'node:crypto';

/** RFC 6238 parameters understood by every authenticator app: SHA-1, 6 digits, 30 s. */
const STEP_SECONDS = 30;
const DIGITS = 6;
/** Codes from one step before or after are accepted, for clock drift and typing time. */
const WINDOW = 1;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32 without padding, the format authenticator apps expect. */
export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/** The HOTP value (RFC 4226) for one counter. */
export function hotp(secret: Uint8Array, counter: number, digits = DIGITS): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', secret).update(message).digest();
  const offset = (mac[mac.length - 1] as number) & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export const totpCounter = (nowMs: number): number => Math.floor(nowMs / 1000 / STEP_SECONDS);

/**
 * Checks a code and returns the time step it matched, or null. The caller
 * rejects a step it has already accepted, so an observed code cannot be replayed.
 */
export function verifyTotp(secret: Uint8Array, code: string, nowMs: number): number | null {
  const digits = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(digits)) return null;
  const current = totpCounter(nowMs);
  let matched: number | null = null;
  // Every candidate is computed and compared, so timing does not reveal which one matched.
  for (let counter = current - WINDOW; counter <= current + WINDOW; counter++) {
    const expected = Buffer.from(hotp(secret, counter));
    if (timingSafeEqual(expected, Buffer.from(digits)) && matched === null) matched = counter;
  }
  return matched;
}

/** The otpauth:// URI an authenticator app imports (from a QR code or pasted). */
export function otpauthUri(secret: Uint8Array, account: string, issuer: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret: base32(secret),
    issuer,
    algorithm: 'SHA1',
    digits: String(DIGITS),
    period: String(STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
