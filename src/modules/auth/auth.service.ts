import { CFG } from "../../config";
import { AuthTokens, SessionUser } from "./auth.types";
import {
  countUsers,
  createUser,
  findRefreshToken,
  findUserByEmail,
  findUserById,
  revokeAllRefreshTokensForUser,
  revokeRefreshToken,
  storeRefreshToken,
  toSessionUser,
} from "./auth.store";
import { signAccessToken, signRefreshToken, verifyRefreshToken } from "./jwt";
import { hashPassword, verifyPassword } from "./passwords";

function refreshExpiryIso(): string {
  return new Date(Date.now() + (CFG.JWT_REFRESH_TTL_SECONDS * 1000)).toISOString();
}

function validateEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validatePassword(password: string): boolean {
  return password.length >= 8;
}

function issueTokens(user: SessionUser, userAgent?: string | null): AuthTokens {
  const accessToken = signAccessToken({ id: user.id, email: user.email, role: user.role });
  const refreshToken = signRefreshToken(user.id);
  storeRefreshToken(user.id, refreshToken, refreshExpiryIso(), userAgent);
  return {
    accessToken,
    refreshToken,
    expiresInSeconds: CFG.JWT_ACCESS_TTL_SECONDS,
  };
}

export function registerUser(email: string, password: string, userAgent?: string | null): { user: SessionUser; tokens: AuthTokens } {
  const normalizedEmail = email.trim().toLowerCase();
  if (!validateEmail(normalizedEmail)) throw new Error("Valid email required.");
  if (!validatePassword(password)) throw new Error("Password must be at least 8 characters.");
  if (!CFG.AUTH_ALLOW_SIGNUP && countUsers() > 0) throw new Error("Signup is disabled.");
  if (findUserByEmail(normalizedEmail)) throw new Error("User already exists.");

  const role = countUsers() === 0 ? "admin" : "user";
  const user = createUser(normalizedEmail, hashPassword(password), role);
  const sessionUser = toSessionUser(user);
  return { user: sessionUser, tokens: issueTokens(sessionUser, userAgent) };
}

export function loginUser(email: string, password: string, userAgent?: string | null): { user: SessionUser; tokens: AuthTokens } {
  const normalizedEmail = email.trim().toLowerCase();
  const user = findUserByEmail(normalizedEmail);
  if (!user || !verifyPassword(password, user.passwordHash)) throw new Error("Invalid email or password.");
  if (!user.isActive) throw new Error("User is inactive.");

  const sessionUser = toSessionUser(user);
  return { user: sessionUser, tokens: issueTokens(sessionUser, userAgent) };
}

export function refreshUserSession(rawRefreshToken: string, userAgent?: string | null): { user: SessionUser; tokens: AuthTokens } {
  const payload = verifyRefreshToken(rawRefreshToken);
  const tokenRecord = findRefreshToken(rawRefreshToken);
  if (!tokenRecord) throw new Error("Refresh token is invalid.");

  if (tokenRecord.revokedAt) {
    // Grace period of 20 seconds to allow concurrent requests/tabs to refresh safely
    const revokedTime = new Date(tokenRecord.revokedAt).getTime();
    const now = Date.now();
    if (now - revokedTime > 20000) {
      throw new Error("Refresh token is invalid.");
    }
  }

  if (tokenRecord.expiresAt <= new Date().toISOString()) throw new Error("Refresh token expired.");
  if (tokenRecord.userId !== payload.sub) throw new Error("Refresh token mismatch.");

  const user = findUserById(payload.sub);
  if (!user || !user.isActive) throw new Error("User not available.");

  // Only revoke if not already revoked (to preserve the original revocation timestamp)
  if (!tokenRecord.revokedAt) {
    revokeRefreshToken(rawRefreshToken);
  }
  const sessionUser = toSessionUser(user);
  return { user: sessionUser, tokens: issueTokens(sessionUser, userAgent) };
}

export function logoutUser(rawRefreshToken: string): void {
  revokeRefreshToken(rawRefreshToken);
}

export function logoutAllSessions(userId: string): void {
  revokeAllRefreshTokensForUser(userId);
}

export function getCurrentUser(userId: string): SessionUser {
  const user = findUserById(userId);
  if (!user || !user.isActive) throw new Error("User not found.");
  return toSessionUser(user);
}
