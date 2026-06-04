import { createHmac, timingSafeEqual } from "node:crypto";
import { CFG } from "../../config";
import { AccessTokenPayload, AuthRole, RefreshTokenPayload } from "./auth.types";

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

function sign(payload: Record<string, unknown>, secret: string): string {
  const header = { alg: "HS256", typ: "JWT" };
  const headerPart = base64UrlEncode(JSON.stringify(header));
  const payloadPart = base64UrlEncode(JSON.stringify(payload));
  const data = `${headerPart}.${payloadPart}`;
  const signature = createHmac("sha256", secret).update(data).digest();
  return `${data}.${base64UrlEncode(signature)}`;
}

function verify<T>(token: string, secret: string): T {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid token format.");

  const [headerPart, payloadPart, signaturePart] = parts;
  const data = `${headerPart}.${payloadPart}`;
  const expected = createHmac("sha256", secret).update(data).digest();
  const actual = base64UrlDecode(signaturePart);

  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new Error("Invalid token signature.");
  }

  const payload = JSON.parse(base64UrlDecode(payloadPart).toString("utf8")) as T & { exp?: number };
  if (!payload || typeof payload !== "object") throw new Error("Invalid token payload.");
  if (typeof payload.exp !== "number" || payload.exp <= Math.floor(Date.now() / 1000)) {
    throw new Error("Token expired.");
  }

  return payload;
}

export function signAccessToken(user: { id: string; email: string; role: AuthRole }): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: AccessTokenPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    typ: "access",
    iat: now,
    exp: now + CFG.JWT_ACCESS_TTL_SECONDS,
  };
  return sign(payload, CFG.JWT_ACCESS_SECRET);
}

export function signRefreshToken(userId: string): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: RefreshTokenPayload = {
    sub: userId,
    typ: "refresh",
    iat: now,
    exp: now + CFG.JWT_REFRESH_TTL_SECONDS,
  };
  return sign(payload, CFG.JWT_REFRESH_SECRET);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const payload = verify<AccessTokenPayload>(token, CFG.JWT_ACCESS_SECRET);
  if (payload.typ !== "access") throw new Error("Invalid access token.");
  return payload;
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  const payload = verify<RefreshTokenPayload>(token, CFG.JWT_REFRESH_SECRET);
  if (payload.typ !== "refresh") throw new Error("Invalid refresh token.");
  return payload;
}
