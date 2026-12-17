import { randomUUID } from 'node:crypto';
import { EncryptJWT, jwtDecrypt, type JWTPayload } from 'jose';
import type { Credentials } from '../../auth/credentials.js';
import { ACCESS_LEVELS, type AccessLevel } from '../../operation-policy.js';

/**
 * Authorization codes, access tokens and refresh tokens of the built-in
 * sign-in. Each is an encrypted JWT (JWE, "dir" + A256GCM): it carries the
 * BedBooking login and password hash, so the server keeps no session store,
 * and the client holding it can neither read nor alter it. The `typ` header
 * and the audience keep the three kinds from standing in for one another.
 *
 * Access and refresh tokens also carry a family: the id of the sign-in they
 * descend from, kept through every refresh, so that the server can revoke the
 * whole chain when a spent refresh token comes back, and the time of that
 * sign-in: no token of a family outlives SIGN_IN_LIFETIME_S from it, however
 * often it is refreshed. The server keeps spent and revoked tokens in memory
 * only, so after a restart an old refresh token is honoured again; this bound
 * keeps such a token from opening access that never ends.
 */

export const CODE_LIFETIME_S = 60;
export const ACCESS_LIFETIME_S = 3600;
export const REFRESH_LIFETIME_S = 30 * 24 * 3600;
/** How long one sign-in lasts, refreshes included; then the user signs in again. */
export const SIGN_IN_LIFETIME_S = 30 * 24 * 3600;

export type TokenKind = 'code' | 'access' | 'refresh';
const TYP: Record<TokenKind, string> = {
  code: 'bbm-code+jwt',
  access: 'at+jwt',
  refresh: 'bbm-refresh+jwt',
};

export interface Grant {
  credentials: Credentials;
  level: AccessLevel;
  clientId: string;
  clientName: string;
  /** The sign-in this token descends from; access and refresh tokens only. */
  family?: string;
  /** When that sign-in happened (ms); access and refresh tokens end SIGN_IN_LIFETIME_S after it. */
  signedInAt?: number;
}

export interface CodeGrant extends Grant {
  redirectUri: string;
  codeChallenge: string;
}

export interface TokenCodec {
  issue(kind: 'code', grant: CodeGrant): Promise<string>;
  issue(kind: 'access' | 'refresh', grant: Grant): Promise<string>;
  /** Throws for anything that is not a current token of this kind. */
  open(kind: 'code', token: string): Promise<CodeGrant & { id: string; expiresAt: number }>;
  /**
   * `family` falls back to the token's own id, and `signedInAt` to its issue time, for
   * tokens issued before those claims existed.
   */
  open(
    kind: 'access' | 'refresh',
    token: string,
  ): Promise<Grant & { id: string; expiresAt: number; family: string; signedInAt: number }>;
}

export class InvalidTokenError extends Error {
  override name = 'InvalidTokenError';
}

const LIFETIME: Record<TokenKind, number> = {
  code: CODE_LIFETIME_S,
  access: ACCESS_LIFETIME_S,
  refresh: REFRESH_LIFETIME_S,
};

export function createTokenCodec(options: {
  key: Uint8Array;
  issuer: string;
  /** The MCP resource: the audience of access tokens. Codes and refresh tokens are for the issuer. */
  resource: string;
  now?: () => number;
}): TokenCodec {
  const now = options.now ?? Date.now;
  const audience = (kind: TokenKind) => (kind === 'access' ? options.resource : options.issuer);

  const issue = async (kind: TokenKind, grant: Grant | CodeGrant) => {
    const issuedAt = Math.floor(now() / 1000);
    const claims: JWTPayload = {
      u: grant.credentials.username,
      p: grant.credentials.passwordSha1,
      lvl: grant.level,
      client_id: grant.clientId,
      cn: grant.clientName,
    };
    let expiresAt = issuedAt + LIFETIME[kind];
    if (kind !== 'code' && grant.family !== undefined) claims.fam = grant.family;
    if (kind !== 'code' && grant.signedInAt !== undefined) {
      const signedIn = Math.floor(grant.signedInAt / 1000);
      claims.sia = signedIn;
      expiresAt = Math.min(expiresAt, signedIn + SIGN_IN_LIFETIME_S);
    }
    if (kind === 'code' && 'redirectUri' in grant) {
      claims.ru = grant.redirectUri;
      claims.cc = grant.codeChallenge;
    }
    return new EncryptJWT(claims)
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: TYP[kind] })
      .setIssuer(options.issuer)
      .setAudience(audience(kind))
      .setSubject(grant.credentials.username)
      .setJti(randomUUID())
      .setIssuedAt(issuedAt)
      .setExpirationTime(expiresAt)
      .encrypt(options.key);
  };

  const open = async (kind: TokenKind, token: string) => {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtDecrypt(token, options.key, {
        issuer: options.issuer,
        audience: audience(kind),
        typ: TYP[kind],
        keyManagementAlgorithms: ['dir'],
        contentEncryptionAlgorithms: ['A256GCM'],
        requiredClaims: ['exp', 'jti', 'sub'],
        currentDate: new Date(now()),
      }));
    } catch (error) {
      throw new InvalidTokenError(`not a valid ${kind}`, { cause: error });
    }
    const { u, p, lvl, client_id: clientId, cn, ru, cc, fam, sia } = payload;
    if (
      typeof u !== 'string' ||
      typeof p !== 'string' ||
      typeof clientId !== 'string' ||
      !(ACCESS_LEVELS as readonly unknown[]).includes(lvl)
    ) {
      throw new InvalidTokenError(`not a valid ${kind}`);
    }
    const grant = {
      credentials: { username: u, passwordSha1: p },
      level: lvl as AccessLevel,
      clientId,
      clientName: typeof cn === 'string' ? cn : '',
      id: payload.jti as string,
      expiresAt: (payload.exp as number) * 1000,
    };
    if (kind !== 'code') {
      return {
        ...grant,
        family: typeof fam === 'string' ? fam : grant.id,
        signedInAt: (typeof sia === 'number' ? sia : (payload.iat ?? 0)) * 1000,
      };
    }
    if (typeof ru !== 'string' || typeof cc !== 'string') throw new InvalidTokenError('not a valid code');
    return { ...grant, redirectUri: ru, codeChallenge: cc };
  };

  return { issue, open } as TokenCodec;
}
