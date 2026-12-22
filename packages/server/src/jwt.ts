import { SignJWT, errors, jwtVerify } from 'jose';

export interface SessionClaims {
  iss: string;
  /** G..., M..., C..., or G...:memo */
  sub: string;
  iat: number;
  exp: number;
  jti: string;
  sid: string;
  sep: '10' | '45';
  home_domain: string;
  client_domain?: string;
}

export type VerifyResult =
  | { ok: true; claims: SessionClaims }
  | { ok: false; reason: 'missing' | 'invalid' | 'expired'; claims?: Partial<SessionClaims> };

export class Jwt {
  private readonly key: Uint8Array;
  constructor(secret: string) {
    this.key = new TextEncoder().encode(secret);
  }

  async sign(
    claims: Omit<SessionClaims, 'iat' | 'exp'>,
    ttlSeconds: number,
    now = Date.now(),
  ): Promise<{ token: string; exp: number }> {
    const iat = Math.floor(now / 1000);
    const exp = iat + ttlSeconds;
    const { iss, sub, jti, ...rest } = claims;
    const token = await new SignJWT({ ...rest })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(iss)
      .setSubject(sub)
      .setJti(jti)
      .setIssuedAt(iat)
      .setExpirationTime(exp)
      .sign(this.key);
    return { token, exp };
  }

  async verify(authorization: string | undefined): Promise<VerifyResult> {
    if (!authorization) return { ok: false, reason: 'missing' };
    const m = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (!m) return { ok: false, reason: 'invalid' };
    try {
      const { payload } = await jwtVerify(m[1]!, this.key, { algorithms: ['HS256'] });
      return { ok: true, claims: payload as unknown as SessionClaims };
    } catch (e) {
      if (e instanceof errors.JWTExpired)
        return { ok: false, reason: 'expired', claims: e.payload as Partial<SessionClaims> };
      return { ok: false, reason: 'invalid' };
    }
  }
}

/** Split a JWT subject into the account (G/M/C) and optional memo. */
export function parseSubject(sub: string): { account: string; memo?: string } {
  const i = sub.indexOf(':');
  if (i === -1) return { account: sub };
  return { account: sub.slice(0, i), memo: sub.slice(i + 1) };
}
