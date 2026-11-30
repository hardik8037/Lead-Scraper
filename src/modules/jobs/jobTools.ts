import fs from "node:fs/promises";
import path from "node:path";
import { browserPool, metricsCollector } from "../../browser";
import { enrichRows } from "../../scraper/enricher";
import { getJob, updateJob } from "../../storage/jobStore";
import { unmarkRowsSeen } from "../../storage/dedupStore";
import { toCsv } from "../../utils/csv";
import { LeadRecord, ScrapeJob } from "../../types";

const exportsDir = path.resolve(process.cwd(), "storage", "exports");

function fileFromUrl(u?: string | null): string | null {
  if (!u) return null;
  try { return path.basename(new URL(u).pathname); } catch { return path.basename(u); }
}

/* ---------- Clear dedup for one job ---------- */

export async function clearJobDedup(job: ScrapeJob): Promise<number> {
  const rows = job.result?.rows ?? [];
  return unmarkRowsSeen(rows);
}

/* ---------- Re-enrich an existing job's leads from their websites ---------- */

export type ReEnrichStatus = {
  state: "idle" | "running" | "done" | "failed";
  total: number;
  done: number;
  phonesAdded: number;
  emailsAdded: number;
  error?: string;
  finishedAt?: string;
};

const statuses = new Map<string, ReEnrichStatus>();

export function getReEnrichStatus(jobId: string): ReEnrichStatus {
  return statuses.get(jobId) ?? { state: "idle", total: 0, done: 0, phonesAdded: 0, emailsAdded: 0 };
}

const needsWork = (r: LeadRecord) => Boolean(r.website) && (!r.phone || !r.email);

export function startReEnrich(jobId: string): ReEnrichStatus {
  const job = getJob(jobId);
  if (!job?.result) throw new Error("Job has no results to re-enrich.");
  const current = statuses.get(jobId);
  if (current?.state === "running") return current;

  const rows = job.result.rows ?? [];
  const idx = rows.map((r, i) => (needsWork(r) ? i : -1)).filter(i => i >= 0);
  const status: ReEnrichStatus = { state: "running", total: idx.length, done: 0, phonesAdded: 0, emailsAdded: 0 };
  statuses.set(jobId, status);

  if (!idx.length) {
    status.state = "done";
    status.finishedAt = new Date().toISOString();
    return status;
  }

  void (async () => {
    let worker: Awaited<ReturnType<typeof browserPool.acquire>> | null = null;
    try {
      worker = await browserPool.acquire("enrichment");
      const ctx = await worker.browser.newContext();
      metricsCollector.attachNetworkTracker(ctx);
      try {
        const target = idx.map(i => rows[i]);
        const enriched = await enrichRows(ctx, target, { enableEmail: true, enablePhone: true }, done => { status.done = done; });

        const fresh = getJob(jobId);
        if (!fresh?.result) throw new Error("Job disappeared.");
        const out = [...fresh.result.rows];
        idx.forEach((rowIdx, k) => {
          const before = out[rowIdx];
          const after = enriched[k];
          if (!before || !after) return;
          if (!before.phone && after.phone) status.phonesAdded++;
          if (!before.email && after.email) status.emailsAdded++;
          out[rowIdx] = { ...before, phone: before.phone || after.phone, websitePhone: after.websitePhone || before.websitePhone, email: before.email || after.email };
        });

        const csv = toCsv(out);
        // Overwrite the job's own export files so the viewer and downloads show the new data.
        const csvName = fileFromUrl(fresh.result.files?.csvUrl);
        const jsonName = fileFromUrl(fresh.result.files?.jsonUrl);
        if (csvName) await fs.writeFile(path.join(exportsDir, csvName), csv, "utf8").catch(() => {});
        if (jsonName) await fs.writeFile(path.join(exportsDir, jsonName), JSON.stringify(out, null, 2), "utf8").catch(() => {});

        updateJob(jobId, {
          result: { ...fresh.result, rows: out, csv, enrichedCount: out.filter(r => r.email).length },
        });
        status.state = "done";
      } finally {
        await ctx.close().catch(() => {});
      }
    } catch (e) {
      status.state = "failed";
      status.error = e instanceof Error ? e.message : String(e);
    } finally {
      worker?.release();
      status.finishedAt = new Date().toISOString();
    }
  })();

  return status;
}

/* ---------- LinkedIn Phone field, read by the extension in the user's own Chrome ---------- */

const isLinkedInRow = (r: LeadRecord) => /linkedin\.com\/company\//i.test(r.sourceUrl || r.mapsUrl || "");

export function getLinkedInTargets(job: ScrapeJob) {
  const rows = job.result?.rows ?? [];
  return rows
    .map((r, index) => ({ index, name: r.name, url: (r.sourceUrl || r.mapsUrl || "").replace(/\/+$/, ""), checked: Boolean(r.linkedinPhone) }))
    .filter((t, i) => isLinkedInRow(rows[i]));
}

/** Save one LinkedIn phone. It becomes the main phone; the old main phone moves to websitePhone if that was empty. */
export async function saveLinkedInPhone(jobId: string, index: number, url: string, rawPhone: string, clean: (t: string) => string) {
  const job = getJob(jobId);
  if (!job?.result) throw new Error("Job has no results.");
  const out = [...job.result.rows];
  const row = out[index];
  if (!row || (row.sourceUrl || row.mapsUrl || "").replace(/\/+$/, "") !== url.replace(/\/+$/, "")) throw new Error("Lead not found.");
  const phone = clean(rawPhone || "");
  if (phone) {
    out[index] = {
      ...row,
      phone,
      websitePhone: row.websitePhone || (row.phone !== phone ? row.phone : ""),
      linkedinPhone: phone,
    };
  } else {
    out[index] = { ...row, linkedinPhone: "none" };
  }
  const csv = toCsv(out);
  const csvName = fileFromUrl(job.result.files?.csvUrl);
  const jsonName = fileFromUrl(job.result.files?.jsonUrl);
  if (csvName) await fs.writeFile(path.join(exportsDir, csvName), csv, "utf8").catch(() => {});
  if (jsonName) await fs.writeFile(path.join(exportsDir, jsonName), JSON.stringify(out, null, 2), "utf8").catch(() => {});
  updateJob(jobId, { result: { ...job.result, rows: out, csv } });
  return { phone, updated: Boolean(phone) };
}
