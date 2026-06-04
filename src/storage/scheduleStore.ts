/**
 * src/storage/scheduleStore.ts
 * Uses shared db singleton — no more per-module Database() call.
 */
import { randomUUID } from "node:crypto";
import db from "./db";
import { CFG } from "../config";
import { CampaignRequest, ScheduleRecord } from "../types";

// ── Schema ────────────────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS schedules (
    id           TEXT PRIMARY KEY,
    owner_user_id TEXT,
    name         TEXT NOT NULL,
    cron         TEXT NOT NULL,
    timezone     TEXT NOT NULL,
    request_json TEXT NOT NULL,
    enabled      INTEGER NOT NULL DEFAULT 1,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    last_run_at  TEXT
  );
`);

// Migration: add owner_user_id if missing
const schedCols = db.prepare("PRAGMA table_info(schedules)").all() as Array<{ name: string }>;
if (!schedCols.some(c => c.name === "owner_user_id")) {
  db.exec("ALTER TABLE schedules ADD COLUMN owner_user_id TEXT");
}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_schedules_enabled       ON schedules(enabled);
  CREATE INDEX IF NOT EXISTS idx_schedules_owner_user_id ON schedules(owner_user_id);
`);

// ── Types ─────────────────────────────────────────────────────────────────
type Row = {
  id: string;
  owner_user_id: string | null;
  name: string;
  cron: string;
  timezone: string;
  request_json: string;
  enabled: number;
  created_at: string;
  updated_at: string;
  last_run_at: string | null;
};

function rowToSchedule(row: Row): ScheduleRecord {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id ?? null,
    name: row.name,
    cron: row.cron,
    timezone: row.timezone,
    request: JSON.parse(row.request_json) as CampaignRequest,
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastRunAt: row.last_run_at,
  };
}

// ── Public API ────────────────────────────────────────────────────────────
export function listSchedules(ownerUserId?: string | null): ScheduleRecord[] {
  const rows = typeof ownerUserId === "string"
    ? db.prepare("SELECT * FROM schedules WHERE owner_user_id = ? ORDER BY updated_at DESC").all(ownerUserId) as Row[]
    : db.prepare("SELECT * FROM schedules ORDER BY updated_at DESC").all() as Row[];
  return rows.map(rowToSchedule);
}

export function listEnabledSchedules(): ScheduleRecord[] {
  return (
    db.prepare("SELECT * FROM schedules WHERE enabled = 1 ORDER BY updated_at DESC").all() as Row[]
  ).map(rowToSchedule);
}

export function getSchedule(id: string, ownerUserId?: string | null): ScheduleRecord | null {
  const row = typeof ownerUserId === "string"
    ? db.prepare("SELECT * FROM schedules WHERE id = ? AND owner_user_id = ?").get(id, ownerUserId) as Row | undefined
    : db.prepare("SELECT * FROM schedules WHERE id = ?").get(id) as Row | undefined;
  return row ? rowToSchedule(row) : null;
}

export function createSchedule(
  input: { name: string; cron: string; timezone: string; request: CampaignRequest; enabled?: boolean },
  ownerUserId: string | null = null,
): ScheduleRecord {
  const now = new Date().toISOString();
  const record: ScheduleRecord = {
    id: randomUUID(),
    ownerUserId,
    name: input.name,
    cron: input.cron,
    timezone: input.timezone,
    request: input.request,
    enabled: input.enabled !== false,
    createdAt: now,
    updatedAt: now,
    lastRunAt: null,
  };

  db.prepare(`
    INSERT INTO schedules
      (id, owner_user_id, name, cron, timezone, request_json, enabled, created_at, updated_at, last_run_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    record.id,
    record.ownerUserId,
    record.name,
    record.cron,
    record.timezone,
    JSON.stringify(record.request),
    record.enabled ? 1 : 0,
    record.createdAt,
    record.updatedAt,
  );

  return record;
}

export function deleteSchedule(id: string, ownerUserId?: string | null): boolean {
  const result = typeof ownerUserId === "string"
    ? db.prepare("DELETE FROM schedules WHERE id = ? AND owner_user_id = ?").run(id, ownerUserId)
    : db.prepare("DELETE FROM schedules WHERE id = ?").run(id);
  return result.changes > 0;
}

export function touchScheduleRun(id: string): void {
  const now = new Date().toISOString();
  db.prepare("UPDATE schedules SET last_run_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
}
