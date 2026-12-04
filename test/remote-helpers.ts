import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK, type JWTPayload } from 'jose';
import { json, type RecordedCall } from './helpers.js';

export const ISSUER = 'https://auth.example.com/realms/test';
export const JWKS_URL = 'https://auth.example.com/realms/test/certs';
export const OWNER = 'owner-subject-1';

export interface SigningKey {
  privateKey: CryptoKey;
  jwk: JWK;
}

export async function signingKey(kid = 'key-1', alg = 'ES256'): Promise<SigningKey> {
  const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true });
  return { privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg, use: 'sig' } };
}

export interface TokenOptions {
  key: SigningKey;
  audience: string | string[];
  claims?: JWTPayload;
  issuer?: string;
  subject?: string | null;
  /** Seconds from now; negative for an expired token. */
  expiresIn?: number;
  alg?: string;
}

/** A signed access token shaped like the ones an identity provider issues. */
export async function accessToken(options: TokenOptions): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const jwt = new SignJWT({ scope: 'bedbooking:read', client_id: 'claude-ai', ...options.claims })
    .setProtectedHeader({
      alg: options.alg ?? (options.key.jwk.alg as string),
      kid: options.key.jwk.kid as string,
    })
    .setIssuer(options.issuer ?? ISSUER)
    .setAudience(options.audience)
    .setIssuedAt(now - 5)
    .setExpirationTime(now + (options.expiresIn ?? 300));
  if (options.subject !== null) jwt.setSubject(options.subject ?? OWNER);
  return jwt.sign(options.key.privateKey);
}

export type Route = (call: RecordedCall) => Response | Promise<Response> | undefined;

/**
 * A fetch stand-in that answers the identity provider's key set and passes
 * anything else to `fallback` (the BedBooking API stand-in). It records every
 * request so tests can see what left the process.
 */
export function routedFetch(keys: () => JWK[], fallback: typeof fetch) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init: RequestInit = {}) => {
    const url = String(input);
    calls.push({
      url,
      method: init.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body: init.body as string | undefined,
      redirect: init.redirect,
    });
    if (url === JWKS_URL) return json(200, { keys: keys() });
    return fallback(input, init);
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}
