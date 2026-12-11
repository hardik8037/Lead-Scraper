import fs from "node:fs/promises";
import path from "node:path";
import { browserPool, metricsCollector } from "../../browser";
import { enrichRows } from "../../scraper/enricher";
import { getJob, updateJob, setCancelRequested, saveResumeState, deleteJobRows } from "../../storage/jobStore";
import { deleteJobState } from "../../storage/jobPersist";
import { unmarkRowsSeen } from "../../storage/dedupStore";
import { toCsv } from "../../utils/csv";
import { LeadRecord, ScrapeJob } from "../../types";
import { rankLeadPhones } from "../../utils/phoneRank";
import { runWithCountry } from "../../utils/phone";
import { verifyWhatsappNumber } from "../../utils/whatsappVerifier";
import { aiCheckRows, aiCheckAvailable, isAiRejected, AiCheckSummary } from "../../utils/aiRelevance";

const exportsDir = path.resolve(process.cwd(), "storage", "exports");

function fileFromUrl(u?: string | null): string | null {
  if (!u) return null;
  try { return path.basename(new URL(u).pathname); } catch { return path.basename(u); }
}

const rowKey = (r: LeadRecord) => (r.mapsUrl || r.sourceUrl || `${r.name}|${r.city}`).replace(/\/+$/, "").toLowerCase();

/** Re-ranks phones and refreshes WhatsApp fields after a row changed. */
function finishRow(r: LeadRecord, country?: string): LeadRecord {
  const ranked = runWithCountry(country, () => rankLeadPhones(r));
  const wa = runWithCountry(country, () => verifyWhatsappNumber(ranked.phone, country));
  return { ...ranked, hasWhatsapp: wa.hasWhatsapp, whatsappUrl: wa.whatsappUrl };
}

/** Writes the job's rows to its CSV/JSON files and applies the same rows to the "Full Data" files. */
async function writeJobFiles(job: ScrapeJob, out: LeadRecord[], fullUpdates: LeadRecord[] = out): Promise<string> {
  const r = job.result!;
  const csv = toCsv(out);
  const csvName = fileFromUrl(r.files?.csvUrl);
  const jsonName = fileFromUrl(r.files?.jsonUrl);
  if (csvName) await fs.writeFile(path.join(exportsDir, csvName), csv, "utf8").catch(() => {});
  if (jsonName) await fs.writeFile(path.join(exportsDir, jsonName), JSON.stringify(out, null, 2), "utf8").catch(() => {});

  const fullJson = fileFromUrl(r.fullFiles?.jsonUrl);
  const fullCsvName = fileFromUrl(r.fullFiles?.csvUrl);
  if (fullJson) {
    try {
      const full: LeadRecord[] = JSON.parse(await fs.readFile(path.join(exportsDir, fullJson), "utf8"));
      const byKey = new Map(fullUpdates.map(x => [rowKey(x), x]));
      const merged = full.map(x => byKey.get(rowKey(x)) ?? x);
      const fullCsv = toCsv(merged);
      await fs.writeFile(path.join(exportsDir, fullJson), JSON.stringify(merged, null, 2), "utf8");
      if (fullCsvName) await fs.writeFile(path.join(exportsDir, fullCsvName), fullCsv, "utf8");
      r.fullCsv = fullCsv;
    } catch { /* full file missing: main files are still updated */ }
  }
  return csv;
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

const needsWork = (r: LeadRecord) => Boolean(r.website) && (!r.websitePhone || !r.email || !r.linkedinUrl);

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
        const enriched = await runWithCountry(job.request.country, () => enrichRows(ctx, target, { enableEmail: true, enablePhone: true }, done => { status.done = done; }));

        const fresh = getJob(jobId);
        if (!fresh?.result) throw new Error("Job disappeared.");
        const out = [...fresh.result.rows];
        idx.forEach((rowIdx, k) => {
          const before = out[rowIdx];
          const after = enriched[k];
          if (!before || !after) return;
          if (!before.phone && after.phone) status.phonesAdded++;
          if (!before.email && after.email) status.emailsAdded++;
          out[rowIdx] = finishRow({
            ...before,
            websitePhone: after.websitePhone || before.websitePhone,
            websitePhone2: after.websitePhone2 || before.websitePhone2,
            ownerPhone: after.ownerPhone || before.ownerPhone,
            contactName: before.contactName || after.contactName,
            contactTitle: before.contactName ? before.contactTitle : after.contactTitle,
            email: before.email || after.email,
            linkedinUrl: before.linkedinUrl || after.linkedinUrl,
          }, fresh.request.country);
        });

        // Overwrite the job's own export files (and Full Data) so the viewer and downloads show the new data.
        const csv = await writeJobFiles(fresh, out);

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

// LinkedIn page of a lead: the LinkedIn source URL, or the company link found on the lead's website (Maps leads).
const liUrlOf = (r: LeadRecord) => {
  const u = /linkedin\.com\/company\//i.test(r.sourceUrl || "") ? r.sourceUrl! : (r.linkedinUrl || "");
  return u.replace(/\/+$/, "");
};

export function getLinkedInTargets(job: ScrapeJob) {
  const rows = job.result?.rows ?? [];
  return rows
    .map((r, index) => ({ index, name: r.name, url: liUrlOf(r), checked: Boolean(r.linkedinPhone) }))
    .filter(t => t.url);
}

/** Save one LinkedIn phone. It becomes the main phone; the old main phone moves to websitePhone if that was empty. */
export async function saveLinkedInPhone(jobId: string, index: number, url: string, rawPhone: string, clean: (t: string) => string) {
  const job = getJob(jobId);
  if (!job?.result) throw new Error("Job has no results.");
  const out = [...job.result.rows];
  const row = out[index];
  if (!row || liUrlOf(row) !== url.replace(/\/+$/, "")) throw new Error("Lead not found.");
  const phone = runWithCountry(job.request.country, () => clean(rawPhone || ""));
  out[index] = phone ? finishRow({ ...row, linkedinPhone: phone }, job.request.country) : { ...row, linkedinPhone: "none" };
  const csv = await writeJobFiles(job, out);
  updateJob(jobId, { result: { ...job.result, rows: out, csv } });
  return { phone, updated: Boolean(phone) };
}

/* ---------- Delete selected jobs ---------- */

/** Deletes jobs and their export files (optionally their dedup entries too) (CSV/JSON, clean + full). Running jobs are cancelled first. */
export async function deleteJobs(ids: string[], ownerUserId?: string | null, clearDedup = false): Promise<{ deleted: number; dedupCleared: number }> {
  const jobs = ids.map(id => getJob(id, ownerUserId)).filter((j): j is ScrapeJob => Boolean(j));
  let dedupCleared = 0;
  for (const job of jobs) {
    // Optional: forget this job's new leads so a later search can collect them again (same as Clear Dedup).
    if (clearDedup) dedupCleared += await clearJobDedup(job).catch(() => 0);
    if (["running", "queued", "paused"].includes(job.status)) setCancelRequested(job.id, true);
    saveResumeState(job.id, null);
    await deleteJobState(job.id).catch(() => {});
    const r = job.result;
    const files = [r?.files?.csvUrl, r?.files?.jsonUrl, r?.fullFiles?.csvUrl, r?.fullFiles?.jsonUrl].map(fileFromUrl).filter(Boolean) as string[];
    for (const f of files) await fs.rm(path.join(exportsDir, f), { force: true }).catch(() => {});
  }
  return { deleted: deleteJobRows(jobs.map(j => j.id)), dedupCleared };
}

/* ---------- AI quality check on an existing job ---------- */

export type AiCheckStatus = { state: "idle" | "running" | "done" | "failed"; total: number; done: number; summary?: AiCheckSummary; error?: string; finishedAt?: string };
const aiStatuses = new Map<string, AiCheckStatus>();

export function getAiCheckStatus(jobId: string): AiCheckStatus {
  return aiStatuses.get(jobId) ?? { state: "idle", total: 0, done: 0 };
}

/** Labels the job's leads with AI, removes "no" leads from the clean files (kept in Full Data). */
export function startAiCheck(jobId: string): AiCheckStatus {
  const job = getJob(jobId);
  if (!job?.result) throw new Error("Job has no results to check.");
  if (!aiCheckAvailable()) throw new Error("Add NVIDIA_API_KEY to .env and restart the server to use the AI check.");
  const current = aiStatuses.get(jobId);
  if (current?.state === "running") return current;

  const rows = job.result.rows ?? [];
  const status: AiCheckStatus = { state: "running", total: rows.length, done: 0 };
  aiStatuses.set(jobId, status);

  void (async () => {
    try {
      const { rows: labelled, summary } = await aiCheckRows(rows, job.request.categories || [], done => { status.done = done; });
      status.summary = summary;
      if (!summary.checked && summary.error) throw new Error(summary.error);
      const fresh = getJob(jobId);
      if (!fresh?.result) throw new Error("Job disappeared.");
      const kept = labelled.filter(r => !isAiRejected(r));
      const csv = await writeJobFiles(fresh, kept, labelled);
      updateJob(jobId, { result: { ...fresh.result, rows: kept, csv, count: kept.length, enrichedCount: kept.filter(r => r.email).length } });
      status.state = "done";
    } catch (e) {
      status.state = "failed";
      status.error = e instanceof Error ? e.message : String(e);
    } finally {
      status.finishedAt = new Date().toISOString();
    }
  })();
  return status;
}
