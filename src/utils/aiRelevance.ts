import { LeadRecord } from "../types";

/**
 * AI quality check: asks an NVIDIA-hosted model whether each lead really is the kind of business searched for.
 * Runs once per job at the end (or from the job card). Sends only name, category, website domain,
 * LinkedIn industry and a short piece of About text; never phones or emails.
 * Needs NVIDIA_API_KEY in .env; without it the check is skipped.
 *
 * Pass 1 (thinking off, fast) checks every lead. Pass 2 (thinking on) rechecks only the "no" leads;
 * unless it also says "no", the lead is kept as "unsure".
 * Sets row.aiCheck to "yes", "unsure" or "no: <short reason>". The caller drops "no" leads from the
 * clean export; they stay in the Full Data file.
 */

const API_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const MODEL = process.env.NVIDIA_MODEL || "nvidia/nemotron-3.5-super-vl-120b-a12b";
const BATCH = 25;
const CONCURRENCY = 2;
const MIN_GAP_MS = 1700; // free tier is about 40 requests a minute

export const aiCheckAvailable = () => Boolean(process.env.NVIDIA_API_KEY?.trim());

export type AiCheckSummary = { checked: number; yes: number; no: number; unsure: number; failedBatches: number; inputTokens: number; outputTokens: number; error?: string };

const short = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const domain = (u?: string) => { try { return u ? new URL(u.startsWith("http") ? u : `https://${u}`).hostname.replace(/^www\./, "") : ""; } catch { return ""; } };

function leadLine(r: LeadRecord, i: number): string {
  const parts = [`${i}. ${short(r.name, 120)}`];
  if (r.category) parts.push(`category: ${short(r.category, 80)}`);
  if (r.industry) parts.push(`industry: ${short(r.industry, 80)}`);
  const d = domain(r.website);
  if (d) parts.push(`site: ${d}`);
  if (r.about) parts.push(`about: ${short(r.about, 300)}`);
  return parts.join(" | ");
}

function buildPrompt(keywords: string[], rows: LeadRecord[]): string {
  return [
    `A lead list was built by searching for these business types: ${keywords.map(k => `"${k}"`).join(", ")}.`,
    "For each lead below, decide if the business really is one of those business types (or offers that service as its main business).",
    'Answer "yes" if it clearly is, "no" if it clearly is a different kind of business (for example a hospital found for "roadside recovery", a news site, a directory, a job portal, a government office), and "unsure" if there is not enough information.',
    "The site can belong to the wrong business, so never answer \"no\" because of the site alone when the name or about text fits.",
    "Do not judge location, size or quality. A short or generic name with a matching category is \"yes\". When in doubt, use \"unsure\", not \"no\".",
    'Reply with only a JSON array, one item per lead, like [{"i":0,"v":"yes"},{"i":1,"v":"no","r":"car dealer, not repair"}]. Give "r" (max 8 words) only for "no".',
    "",
    "Leads:",
    ...rows.map((r, i) => leadLine(r, i)),
  ].join("\n");
}

let nextSlot = 0;
async function waitForSlot(): Promise<void> {
  const at = Math.max(Date.now(), nextSlot);
  nextSlot = at + MIN_GAP_MS;
  if (at > Date.now()) await new Promise(r => setTimeout(r, at - Date.now()));
}

export async function askAI(prompt: string, opts: { think?: boolean; maxTokens?: number } = {}): Promise<{ text: string; inTok: number; outTok: number }> {
  let lastErr = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    await waitForSlot();
    try {
      const res = await fetch(API_URL, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${process.env.NVIDIA_API_KEY!.trim()}` },
        body: JSON.stringify({
          model: MODEL, temperature: 0.1, max_tokens: opts.maxTokens ?? (opts.think ? 12000 : 3000),
          messages: [{ role: "user", content: prompt }],
          chat_template_kwargs: { enable_thinking: Boolean(opts.think) },
        }),
        signal: AbortSignal.timeout(120_000),
      });
      const body = await res.text();
      if (res.ok) {
        const j: any = JSON.parse(body);
        const text = String(j.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
        if (text) return { text, inTok: j.usage?.prompt_tokens || 0, outTok: j.usage?.completion_tokens || 0 };
        lastErr = "empty reply";
      } else {
        lastErr = `HTTP ${res.status} ${body.slice(0, 200)}`;
        if ([400, 401, 402, 403, 404].includes(res.status)) break; // bad key, no access or bad model: retrying won't help
      }
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
    if (attempt < 2) await new Promise(r => setTimeout(r, 5000 * (attempt + 1) ** 2)); // 429 / 5xx / network: back off
  }
  throw new Error(`AI request failed: ${lastErr}`);
}

function parseVerdicts(text: string, n: number): Array<string | null> {
  const out: Array<string | null> = new Array(n).fill(null);
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) return out;
  try {
    const arr = JSON.parse(m[0]);
    for (const it of Array.isArray(arr) ? arr : []) {
      const i = Number(it?.i);
      if (!Number.isInteger(i) || i < 0 || i >= n) continue;
      const v = String(it?.v || "").toLowerCase();
      out[i] = v === "yes" ? "yes" : v === "no" ? `no: ${short(it?.r || "different business", 60)}` : "unsure";
    }
  } catch { /* unparsable batch: leads stay unchecked */ }
  return out;
}

/** Labels rows in place (returns new objects). Never throws; on failure the rows come back unlabelled. */
export async function aiCheckRows(
  rows: LeadRecord[],
  keywords: string[],
  onProgress?: (done: number, total: number) => void,
): Promise<{ rows: LeadRecord[]; summary: AiCheckSummary }> {
  const summary: AiCheckSummary = { checked: 0, yes: 0, no: 0, unsure: 0, failedBatches: 0, inputTokens: 0, outputTokens: 0 };
  if (!aiCheckAvailable()) { summary.error = "NVIDIA_API_KEY is not set in .env"; return { rows, summary }; }
  const kws = keywords.map(k => k.trim()).filter(Boolean).slice(0, 30);
  if (!rows.length || !kws.length) return { rows, summary };

  const out: LeadRecord[] = rows.map(r => ({ ...r, aiCheck: undefined }));
  let stop = false;

  // Returns one verdict per index (null = no answer).
  const judge = async (indexes: number[], think: boolean, onBatch?: (n: number) => void): Promise<Map<number, string | null>> => {
    const verdicts = new Map<number, string | null>();
    const batches: number[][] = [];
    for (let i = 0; i < indexes.length; i += BATCH) batches.push(indexes.slice(i, i + BATCH));
    let next = 0;
    const worker = async () => {
      while (!stop && next < batches.length) {
        const idx = batches[next++];
        try {
          const { text, inTok, outTok } = await askAI(buildPrompt(kws, idx.map(i => out[i])), { think });
          summary.inputTokens += inTok; summary.outputTokens += outTok;
          parseVerdicts(text, idx.length).forEach((v, k) => verdicts.set(idx[k], v));
        } catch (e) {
          summary.failedBatches++;
          summary.error = e instanceof Error ? e.message : String(e);
          if (/HTTP 40[0-4]/.test(summary.error)) stop = true; // stop instead of failing every batch
        }
        onBatch?.(idx.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batches.length) }, worker));
    return verdicts;
  };

  let done = 0;
  const first = await judge(out.map((_, i) => i), false, n => { done += n; onProgress?.(done, out.length); });
  first.forEach((v, i) => { if (v) out[i].aiCheck = v; });

  const rejected = out.map((r, i) => (isAiRejected(r) ? i : -1)).filter(i => i >= 0);
  const second = await judge(rejected, true);
  for (const i of rejected) out[i].aiCheck = second.get(i)?.startsWith("no") ? second.get(i)! : "unsure";

  for (const r of out) {
    if (!r.aiCheck) continue;
    summary.checked++;
    if (r.aiCheck === "yes") summary.yes++;
    else if (r.aiCheck.startsWith("no")) summary.no++;
    else summary.unsure++;
  }
  return { rows: out, summary };
}

export const isAiRejected = (r: LeadRecord) => String(r.aiCheck || "").startsWith("no");
