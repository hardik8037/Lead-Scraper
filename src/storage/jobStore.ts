/**
 * src/storage/jobStore.ts
 * Uses shared db singleton — no more per-module Database() call.
 */
import db from "./db";
import { CFG } from "../config";
import { CampaignRequest, JobErrorEntry, PausedJobState, ScrapeJob, ScrapeJobResult } from "../types";
import { toCsv } from "../utils/csv";
import { mergeMasterLeads } from "./masterMerger";

// ── Schema ────────────────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT,
    status TEXT NOT NULL,
    request_json TEXT NOT NULL,
    query TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    progress_json TEXT NOT NULL,
    result_json TEXT,
    error_log_json TEXT NOT NULL,
    error TEXT,
    pause_requested INTEGER NOT NULL DEFAULT 0,
    resume_state_json TEXT,
    skip_requested INTEGER NOT NULL DEFAULT 0
  );
`);

// Migration: add owner_user_id if missing (existing DBs)
const jobCols = db.prepare("PRAGMA table_info(jobs)").all() as Array<{ name: string }>;
if (!jobCols.some(c => c.name === "owner_user_id")) {
  db.exec("ALTER TABLE jobs ADD COLUMN owner_user_id TEXT");
}
if (!jobCols.some(c => c.name === "skip_requested")) {
  db.exec("ALTER TABLE jobs ADD COLUMN skip_requested INTEGER NOT NULL DEFAULT 0");
}
if (!jobCols.some(c => c.name === "cancel_requested")) {
  db.exec("ALTER TABLE jobs ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0");
}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_jobs_updated_at   ON jobs(updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_jobs_status        ON jobs(status);
  CREATE INDEX IF NOT EXISTS idx_jobs_owner_user_id ON jobs(owner_user_id);
`);

// ── Helpers ───────────────────────────────────────────────────────────────
function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

type Row = {
  id: string;
  owner_user_id: string | null;
  status: ScrapeJob["status"];
  request_json: string;
  query: string;
  created_at: string;
  updated_at: string;
  progress_json: string;
  result_json: string | null;
  error_log_json: string;
  error: string | null;
  pause_requested: number;
  resume_state_json: string | null;
  skip_requested: number;
  cancel_requested: number;
};

const requestFallback: CampaignRequest = {
  categories: [],
  cities: [],
  enableEmailEnrichment: false,
  enablePhoneEnrichment: false,
  webhookUrl: null,
};

/**
 * includePayloads=false: list view, never merges or builds CSV (a running job's partial result is just counted).
 * synthesizePartial=false: raw stored result, used by updateJob so progress writes don't re-merge and
 * re-save every collected row (that ran on each progress tick and heated the machine).
 */
function rowToJob(row: Row, includePayloads: boolean = true, synthesizePartial: boolean = true): ScrapeJob {
  const request = parseJson<CampaignRequest & { source?: string }>(row.request_json, requestFallback);
  // Backwards compatibility for older jobs
  if (!request.sources && request.source) {
    request.sources = [request.source];
  }
  const resumeState = parseJson<PausedJobState | null>(row.resume_state_json, null);
  let result = parseJson<ScrapeJobResult | null>(row.result_json, null);

  const collectedCount = (resumeState as any)?.collectedCount ?? resumeState?.collectedRows?.length ?? 0;
  if (synthesizePartial && !includePayloads && resumeState && collectedCount > 0 && (!result || ["running", "paused", "queued"].includes(row.status))) {
    result = {
      query: row.query, count: collectedCount, skippedDuplicates: 0, enrichedCount: 0, rows: [], csv: "",
      downloadName: `partial-${row.id.slice(0, 8)}.csv`, runs: resumeState.completedRuns || [],
      files: { csvUrl: "", jsonUrl: "" }, fullCount: collectedCount,
      fullDownloadName: `partial-${row.id.slice(0, 8)}-full.csv`, fullFiles: { csvUrl: "", jsonUrl: "" },
    };
  } else if (synthesizePartial && includePayloads && resumeState && resumeState.collectedRows && resumeState.collectedRows.length > 0) {
    if (!result || row.status === "running" || row.status === "paused" || row.status === "queued" || resumeState.collectedRows.length > (result.rows?.length || 0)) {
      const mergedRows = mergeMasterLeads(resumeState.collectedRows, request.country);
      const dupes = Math.max(0, resumeState.collectedRows.length - mergedRows.length);
      result = {
        query: row.query,
        count: mergedRows.length,
        skippedDuplicates: dupes,
        enrichedCount: mergedRows.filter(r => Boolean(r.email)).length,
        rows: includePayloads ? mergedRows : [],
        csv: includePayloads ? toCsv(mergedRows) : "",
        downloadName: `partial-${row.id.slice(0, 8)}.csv`,
        runs: resumeState.completedRuns || [],
        files: {
          csvUrl: "",
          jsonUrl: "",
        },
        fullCsv: includePayloads ? toCsv(resumeState.collectedRows) : "",
        fullDownloadName: `partial-${row.id.slice(0, 8)}-full.csv`,
        fullCount: resumeState.collectedRows.length,
        fullFiles: {
          csvUrl: "",
          jsonUrl: "",
        },
      };
    }
  }

  return {
    id: row.id,
    ownerUserId: row.owner_user_id ?? null,
    status: row.status,
    request,
    query: row.query,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    progress: parseJson(row.progress_json, {
      stage: "queued" as const,
      message: "Queued.",
      totalPlaces: 0,
      processedPlaces: 0,
      rowsCollected: 0,
    }),
    result,
    errorLog: parseJson<JobErrorEntry[]>(row.error_log_json, []),
    error: row.error,
  };
}

// ── Public API ────────────────────────────────────────────────────────────
export function insertJob(job: ScrapeJob): void {
  db.prepare(`
    INSERT INTO jobs (
      id, owner_user_id, status, request_json, query, created_at, updated_at,
      progress_json, result_json, error_log_json, error, pause_requested, resume_state_json, skip_requested, cancel_requested
    ) VALUES (
      @id, @owner_user_id, @status, @request_json, @query, @created_at, @updated_at,
      @progress_json, @result_json, @error_log_json, @error, 0, NULL, 0, 0
    )
  `).run({
    id: job.id,
    owner_user_id: job.ownerUserId,
    status: job.status,
    request_json: JSON.stringify(job.request),
    query: job.query,
    created_at: job.createdAt,
    updated_at: job.updatedAt,
    progress_json: JSON.stringify(job.progress),
    result_json: job.result ? JSON.stringify(job.result) : null,
    error_log_json: JSON.stringify(job.errorLog),
    error: job.error,
  });
}

export function getJob(id: string, ownerUserId?: string | null): ScrapeJob | null {
  const row = typeof ownerUserId === "string"
    ? db.prepare("SELECT * FROM jobs WHERE id = ? AND owner_user_id = ?").get(id, ownerUserId) as Row | undefined
    : db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as Row | undefined;
  return row ? rowToJob(row) : null;
}

// List query: SQLite strips the big parts (rows, CSV text, collected rows) so they are never sent to Node.
const LIST_SELECT = `SELECT id, owner_user_id, status, request_json, query, created_at, updated_at,
  json_remove(progress_json, '$.latestRows') AS progress_json,
  CASE WHEN result_json IS NULL THEN NULL ELSE json_remove(result_json, '$.rows', '$.csv', '$.fullCsv') END AS result_json,
  error_log_json, error, pause_requested,
  CASE WHEN resume_state_json IS NULL THEN NULL ELSE json_object(
    'completedRuns', json_extract(resume_state_json, '$.completedRuns'),
    'collectedCount', json_array_length(resume_state_json, '$.collectedRows')) END AS resume_state_json,
  skip_requested, cancel_requested FROM jobs`;

export function listJobs(ownerUserId?: string | null): ScrapeJob[] {
  const rows = typeof ownerUserId === "string"
    ? db.prepare(`${LIST_SELECT} WHERE owner_user_id = ? ORDER BY updated_at DESC`).all(ownerUserId) as Row[]
    : db.prepare(`${LIST_SELECT} ORDER BY updated_at DESC`).all() as Row[];
  return rows.map(row => rowToJob(row, false));
}

export function updateJob(
  id: string,
  update: Partial<Omit<ScrapeJob, "id" | "ownerUserId" | "createdAt" | "request" | "query">>,
): ScrapeJob | null {
  const raw = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as Row | undefined;
  const existing = raw ? rowToJob(raw, true, false) : null;
  if (!existing) return null;
  // Active running time: add the gap since the last save only while the job was running
  // (paused/queued time is not counted). Gaps are capped so a crash/restart doesn't add hours.
  const nowMs = Date.now();
  let activeMs = Number(existing.progress?.activeMs) || 0;
  // Measure from activeAt (last time running time was counted), not updatedAt: other small writes
  // (resume state, pause/skip flags) bump updatedAt and would otherwise drop that time.
  const lastCounted = existing.progress?.activeAt || existing.updatedAt;
  if (update.progress?.activeMs === undefined && existing.status === "running") {
    const gap = nowMs - new Date(lastCounted).getTime();
    if (gap > 0) activeMs += Math.min(gap, 15 * 60_000);
  }
  const mergedProgress = update.progress ? { ...existing.progress, ...update.progress } : { ...existing.progress };
  if (update.progress?.activeMs === undefined) mergedProgress.activeMs = activeMs;
  mergedProgress.activeAt = new Date(nowMs).toISOString();
  const next: ScrapeJob = {
    ...existing,
    ...update,
    progress: mergedProgress,
    errorLog: update.errorLog ?? existing.errorLog,
    updatedAt: new Date().toISOString(),
  };

  db.prepare(`
    UPDATE jobs SET
      status         = @status,
      progress_json  = @progress_json,
      result_json    = @result_json,
      error_log_json = @error_log_json,
      error          = @error,
      updated_at     = @updated_at
    WHERE id = @id
  `).run({
    id,
    status: next.status,
    progress_json: JSON.stringify(next.progress),
    result_json: next.result ? JSON.stringify(next.result) : null,
    error_log_json: JSON.stringify(next.errorLog),
    error: next.error,
    updated_at: next.updatedAt,
  });

  return next;
}

/** Small SQL update only: getJob() re-merges all leads on a running job, which is slow.
 *  updated_at stays as it is: the job list is sorted by it, so a rename must not move the job to the top. */
export function renameJob(id: string, newName: string): void {
  db.prepare(`UPDATE jobs SET query = ?, request_json = json_set(request_json, '$.campaignName', ?) WHERE id = ?`)
    .run(newName, newName, id);
  // Finished job: downloads use the new name too.
  const slug = newName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "leads";
  db.prepare(`UPDATE jobs SET result_json = json_replace(result_json, '$.query', ?, '$.downloadName', ?, '$.fullDownloadName', ?)
    WHERE id = ? AND result_json IS NOT NULL`).run(newName, `${slug}.csv`, `${slug}-full.csv`, id);
}

/** Current campaign name (it can be renamed while the job runs). */
export function getCampaignName(id: string): string | undefined {
  const row = db.prepare("SELECT json_extract(request_json, '$.campaignName') AS n FROM jobs WHERE id = ?").get(id) as { n: string | null } | undefined;
  return row?.n || undefined;
}

export function addJobError(id: string, message: string, url?: string): void {
  const job = getJob(id);
  if (!job) return;
  const entry: JobErrorEntry = { time: new Date().toISOString(), message, url };
  const errorLog = [...job.errorLog.slice(-49), entry];
  updateJob(id, { errorLog });
}

export function setPauseRequested(id: string, value: boolean): void {
  db.prepare("UPDATE jobs SET pause_requested = ?, updated_at = ? WHERE id = ?")
    .run(value ? 1 : 0, new Date().toISOString(), id);
}

export function isPauseRequested(id: string): boolean {
  const row = db.prepare("SELECT pause_requested FROM jobs WHERE id = ?")
    .get(id) as { pause_requested: number } | undefined;
  return Boolean(row?.pause_requested);
}

export function setSkipRequested(id: string, value: boolean): void {
  db.prepare("UPDATE jobs SET skip_requested = ?, updated_at = ? WHERE id = ?")
    .run(value ? 1 : 0, new Date().toISOString(), id);
}

export function isSkipRequested(id: string): boolean {
  const row = db.prepare("SELECT skip_requested FROM jobs WHERE id = ?")
    .get(id) as { skip_requested: number } | undefined;
  return Boolean(row?.skip_requested);
}

export function setCancelRequested(id: string, value: boolean): void {
  db.prepare("UPDATE jobs SET cancel_requested = ?, updated_at = ? WHERE id = ?")
    .run(value ? 1 : 0, new Date().toISOString(), id);
}

export function isCancelRequested(id: string): boolean {
  const row = db.prepare("SELECT cancel_requested FROM jobs WHERE id = ?")
    .get(id) as { cancel_requested: number } | undefined;
  return Boolean(row?.cancel_requested);
}

export function saveResumeState(id: string, state: PausedJobState | null): void {
  db.prepare("UPDATE jobs SET resume_state_json = ?, updated_at = ? WHERE id = ?")
    .run(state ? JSON.stringify(state) : null, new Date().toISOString(), id);
}

export function getResumeState(id: string): PausedJobState | null {
  const row = db.prepare("SELECT resume_state_json FROM jobs WHERE id = ?")
    .get(id) as { resume_state_json: string | null } | undefined;
  return row ? parseJson<PausedJobState | null>(row.resume_state_json, null) : null;
}

export function listRecoverableJobs(): Array<{ job: ScrapeJob; resumeState: PausedJobState | null }> {
  return (
    db.prepare("SELECT * FROM jobs WHERE status IN ('queued','running','paused') ORDER BY updated_at DESC")
      .all() as Row[]
  ).map(row => ({
    job: rowToJob(row),
    resumeState: parseJson<PausedJobState | null>(row.resume_state_json, null),
  }));
}

export function pruneJobs(maxJobs: number): void {
  const { count } = db.prepare("SELECT COUNT(*) as count FROM jobs").get() as { count: number };
  if (count <= maxJobs) return;

  const doomed = db.prepare(`
    SELECT id FROM jobs
    WHERE status IN ('completed','failed')
    ORDER BY updated_at ASC
    LIMIT ?
  `).all(count - maxJobs) as Array<{ id: string }>;

  if (!doomed.length) return;

  const del = db.prepare("DELETE FROM jobs WHERE id = ?");
  const tx  = db.transaction((ids: Array<{ id: string }>) => {
    for (const row of ids) del.run(row.id);
  });
  tx(doomed);
}

export function clearAllJobs(ownerUserId?: string | null): void {
  if (typeof ownerUserId === "string") {
    db.prepare("DELETE FROM jobs WHERE owner_user_id = ?").run(ownerUserId);
  } else {
    db.prepare("DELETE FROM jobs").run();
  }
}

export function deleteJobRows(ids: string[]): number {
  if (!ids.length) return 0;
  const stmt = db.prepare("DELETE FROM jobs WHERE id = ?");
  let n = 0;
  for (const id of ids) n += stmt.run(id).changes;
  return n;
}

export function clearAllErrorLogs(ownerUserId?: string | null): void {
  if (typeof ownerUserId === "string") {
    db.prepare("UPDATE jobs SET error_log_json = '[]', error = NULL WHERE owner_user_id = ?").run(ownerUserId);
  } else {
    db.prepare("UPDATE jobs SET error_log_json = '[]', error = NULL").run();
  }
}

/** Cheap check for polling: getJob() re-merges every collected lead (over 1 s on big jobs), which froze the server during enrichment. */
export function isEnrichmentSkipped(id: string): boolean {
  const row = db.prepare("SELECT json_extract(request_json, '$.enableEmailEnrichment') AS v, skip_requested AS s FROM jobs WHERE id = ?")
    .get(id) as { v: number | null; s: number } | undefined;
  return row?.v === 0 || Boolean(row?.s);
}

export function skipEmailEnrichment(id: string): boolean {
  const existing = getJob(id);
  if (!existing) return false;
  
  existing.request.enableEmailEnrichment = false;
  db.prepare(`UPDATE jobs SET request_json = @request_json, updated_at = @updated_at WHERE id = @id`).run({
    id,
    request_json: JSON.stringify(existing.request),
    updated_at: new Date().toISOString()
  });
  return true;
}
