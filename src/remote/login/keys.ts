import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { normalizeLogin } from '../config.js';

/**
 * Independent keys derived from BEDBOOKING_SERVER_SECRET (HKDF-SHA256), one per
 * purpose, so a weakness in one use never exposes another. Changing the secret
 * signs every device out and invalidates every authenticator app enrolment.
 */
export interface LoginKeys {
  /** A256GCM key for authorization codes, access and refresh tokens (they carry the password hash). */
  tokens: Uint8Array;
  /** Signs client registrations and derives client secrets. */
  clients: Buffer;
  /** The authenticator app secret of one BedBooking login. */
  totpSecret(login: string): Buffer;
}

const derive = (secret: Buffer, info: string, length: number) =>
  Buffer.from(hkdfSync('sha256', secret, 'bedbooking-mcp', info, length));

export function deriveKeys(secret: Buffer): LoginKeys {
  return {
    tokens: new Uint8Array(derive(secret, 'tokens', 32)),
    clients: derive(secret, 'clients', 32),
    // 20 bytes: the length RFC 4226 recommends for HMAC-SHA1.
    totpSecret: (login) => derive(secret, `totp:${normalizeLogin(login)}`, 20),
  };
}

export const mac = (key: Buffer, data: string): string =>
  createHmac('sha256', key).update(data).digest('base64url');

/** Compares two strings without revealing where they differ. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
