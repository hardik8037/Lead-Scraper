/**
 * src/modules/auth/auth.store.ts
 * Uses shared db singleton — no more per-module Database() call.
 */
import { createHash, randomUUID } from "node:crypto";
import db from "../../storage/db";
import { AuthRole, AuthUser, RefreshTokenRecord, SessionUser } from "./auth.types";

// ── Schema ────────────────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL,
    is_active     INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS refresh_tokens (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    revoked_at TEXT,
    user_agent TEXT,
    FOREIGN KEY(user_id) REFERENCES users(id)
  );

  CREATE INDEX IF NOT EXISTS idx_users_email         ON users(email);
  CREATE INDEX IF NOT EXISTS idx_refresh_user_id     ON refresh_tokens(user_id);
  CREATE INDEX IF NOT EXISTS idx_refresh_expires_at  ON refresh_tokens(expires_at);
`);

// ── Row types ─────────────────────────────────────────────────────────────
type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  role: AuthRole;
  is_active: number;
  created_at: string;
  updated_at: string;
};

type RefreshRow = {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  created_at: string;
  revoked_at: string | null;
  user_agent: string | null;
};

// ── Mappers ───────────────────────────────────────────────────────────────
function mapUserRow(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRefreshRow(row: RefreshRow): RefreshTokenRecord {
  return {
    id: row.id,
    userId: row.user_id,
    tokenHash: row.token_hash,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
    userAgent: row.user_agent,
  };
}

// ── Public helpers ────────────────────────────────────────────────────────
export function toSessionUser(user: AuthUser): SessionUser {
  return { id: user.id, email: user.email, role: user.role, isActive: user.isActive };
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// ── User CRUD ─────────────────────────────────────────────────────────────
export function countUsers(): number {
  const row = db.prepare("SELECT COUNT(*) as count FROM users").get() as { count: number } | undefined;
  return row?.count ?? 0;
}

export function findUserByEmail(email: string): AuthUser | null {
  const row = db.prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
  return row ? mapUserRow(row) : null;
}

export function findUserById(id: string): AuthUser | null {
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
  return row ? mapUserRow(row) : null;
}

export function createUser(email: string, passwordHash: string, role: AuthRole): AuthUser {
  const now = new Date().toISOString();
  const user: AuthUser = {
    id: randomUUID(),
    email,
    passwordHash,
    role,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(`
    INSERT INTO users (id, email, password_hash, role, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?)
  `).run(user.id, user.email, user.passwordHash, user.role, user.createdAt, user.updatedAt);

  return user;
}

// ── Refresh token CRUD ────────────────────────────────────────────────────
export function storeRefreshToken(
  userId: string,
  rawToken: string,
  expiresAt: string,
  userAgent?: string | null,
): RefreshTokenRecord {
  const record: RefreshTokenRecord = {
    id: randomUUID(),
    userId,
    tokenHash: hashRefreshToken(rawToken),
    expiresAt,
    createdAt: new Date().toISOString(),
    revokedAt: null,
    userAgent: userAgent ?? null,
  };

  db.prepare(`
    INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, created_at, revoked_at, user_agent)
    VALUES (?, ?, ?, ?, ?, NULL, ?)
  `).run(record.id, record.userId, record.tokenHash, record.expiresAt, record.createdAt, record.userAgent);

  return record;
}

export function findRefreshToken(rawToken: string): RefreshTokenRecord | null {
  const row = db
    .prepare("SELECT * FROM refresh_tokens WHERE token_hash = ?")
    .get(hashRefreshToken(rawToken)) as RefreshRow | undefined;
  return row ? mapRefreshRow(row) : null;
}

export function revokeRefreshToken(rawToken: string): void {
  db.prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ?")
    .run(new Date().toISOString(), hashRefreshToken(rawToken));
}

export function revokeAllRefreshTokensForUser(userId: string): void {
  db.prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL")
    .run(new Date().toISOString(), userId);
}
