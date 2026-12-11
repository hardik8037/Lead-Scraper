import fs from "node:fs";
import path from "node:path";
import { City } from "country-state-city";
import type { DuckDBConnection } from "@duckdb/node-api";
import { LeadRecord, SearchRequest } from "../types";
import { cleanPhone, phoneKind } from "../utils/phone";
import { aiCheckAvailable, askAI } from "../utils/aiRelevance";
import { domainMatchesName, norm } from "./siteMatch";

/**
 * Overture Maps: open, downloadable database of businesses (Meta, Microsoft, Foursquare...). No browser needed.
 * The businesses around a city are read once from the public files with DuckDB (about 20 s) and kept as a small
 * local file for 30 days; each keyword is then matched against its category and name.
 */

const BUCKET = "overturemaps-us-west-2";
const DIR = path.resolve(process.cwd(), "storage", "overture");
const CATS_FILE = path.join(DIR, "categories.json");
const RADIUS_KM = 18;
const CORE_KM = 6;
const MIN_CONFIDENCE = 0.6; // Overture's own 0-1 score that the place exists
const MAX_AGE_MS = 30 * 24 * 3600_000;
const MAX_CACHE_BYTES = 400 * 1024 * 1024;

let connection: Promise<DuckDBConnection> | null = null;
function db(): Promise<DuckDBConnection> {
  connection ??= (async () => {
    const { DuckDBInstance } = await import("@duckdb/node-api");
    const inst = await DuckDBInstance.create(":memory:", { threads: "2", memory_limit: "700MB" });
    const c = await inst.connect();
    await c.run("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2'");
    return c;
  })().catch(e => { connection = null; throw e; });
  return connection;
}

// One query at a time, so two jobs never double the memory use.
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const p = queue.then(fn, fn);
  queue = p.catch(() => {});
  return p;
}

async function latestRelease(): Promise<string> {
  const res = await fetch(`https://${BUCKET}.s3.us-west-2.amazonaws.com/?list-type=2&prefix=release/&delimiter=/`, { signal: AbortSignal.timeout(20_000) });
  const found = [...(await res.text()).matchAll(/<Prefix>release\/(\d{4}-\d{2}-\d{2}\.\d+)\/<\/Prefix>/g)].map(m => m[1]).sort();
  if (!found.length) throw new Error("no Overture release found");
  return found[found.length - 1];
}

function locate(city: string, country: string, states?: string[]): { lat: number; lon: number } | null {
  const same = (City.getCitiesOfCountry(country) || []).filter(c => norm(c.name) === norm(city) && c.latitude && c.longitude);
  const hits = states?.length ? same.filter(c => states.includes(c.stateCode)) : same;
  if (!hits.length || new Set(hits.map(h => h.stateCode)).size > 1) return null; // unknown, or the same name in several states
  return { lat: Number(hits[0].latitude), lon: Number(hits[0].longitude) };
}

function trimCache(keep: string): void {
  const files = fs.readdirSync(DIR).filter(f => f.endsWith(".parquet"))
    .map(f => { const p = path.join(DIR, f), s = fs.statSync(p); return { p, size: s.size, at: s.mtimeMs }; })
    .sort((a, b) => b.at - a.at);
  let total = 0;
  for (const f of files) {
    total += f.size;
    if (f.p !== keep && (total > MAX_CACHE_BYTES || Date.now() - f.at > MAX_AGE_MS)) fs.rmSync(f.p, { force: true });
  }
}

async function cityFile(at: { lat: number; lon: number }): Promise<string> {
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `${at.lat.toFixed(3)}_${at.lon.toFixed(3)}.parquet`);
  if (fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < MAX_AGE_MS) return file;
  const dLat = RADIUS_KM / 111, dLon = RADIUS_KM / (111 * Math.max(0.2, Math.cos(at.lat * Math.PI / 180)));
  const src = `s3://${BUCKET}/release/${await latestRelease()}/theme=places/type=place/*`;
  const tmp = `${file}.${process.pid}.tmp`;
  const c = await db();
  try {
    await c.run(`COPY (
      SELECT id, names.primary AS name, taxonomy.primary AS tax, confidence AS conf, phones, websites, emails, socials,
        addresses[1].freeform AS addr, addresses[1].locality AS loc, addresses[1].region AS reg, addresses[1].postcode AS zip,
        sources[1].dataset AS src, bbox.ymin AS lat, bbox.xmin AS lon
      FROM read_parquet('${src}')
      WHERE bbox.xmin BETWEEN ${at.lon - dLon} AND ${at.lon + dLon} AND bbox.ymin BETWEEN ${at.lat - dLat} AND ${at.lat + dLat}
        AND confidence >= ${MIN_CONFIDENCE} AND coalesce(operating_status, 'open') NOT LIKE '%closed%'
        AND (len(phones) > 0 OR len(emails) > 0)
    ) TO '${tmp.replace(/'/g, "''")}' (FORMAT parquet, COMPRESSION zstd)`);
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  trimCache(file);
  return file;
}

async function query(sql: string): Promise<any[]> {
  return (await (await db()).runAndReadAll(sql)).getRowObjectsJson() as any[];
}

/* ---------- keyword -> Overture categories ---------- */

const STOP = new Set(["service", "services", "best", "top", "near", "me", "in", "and", "the", "for", "of", "company", "companies", "agency", "agencies", "shop", "shops", "store", "center", "centre", "24", "7", "24x7"]);
const stem = (w: string) => w.replace(/(ers|er|ing|ists|ist|ies|es|s|y)$/, "");
const words = (s: string) => norm(s).split(" ").filter(w => w.length > 2 && !STOP.has(w)).map(w => (stem(w).length >= 3 ? stem(w) : w));
const SAME: Record<string, string[]> = { car: ["car", "auto", "automotive", "vehicle", "motor"] };
const fits = (text: string, need: string[]) => {
  const t = norm(text.replace(/_/g, " ")).split(" ");
  return need.length > 0 && need.every(n => (SAME[n] || [n]).some(v => t.some(w => (v.length > 3 ? w.startsWith(v) : w === v || w === `${v}s`))));
};

const readCats = (): Record<string, string[]> => { try { return JSON.parse(fs.readFileSync(CATS_FILE, "utf8")); } catch { return {}; } };

async function categoriesFor(keyword: string, hint: string, available: string[]): Promise<string[]> {
  const key = `${keyword}|${hint}`.toLowerCase().trim();
  const saved = readCats();
  if (saved[key]?.length) return saved[key];
  const byWords = available.filter(c => fits(c, words(keyword)) || (hint && fits(c, words(hint))));
  if (!aiCheckAvailable()) return byWords;
  try {
    const { text } = await askAI([
      `Someone wants a list of businesses for the search "${keyword}"${hint ? ` (meaning: ${hint})` : ""}.`,
      "From the category list below, pick every category whose businesses are mainly that kind of business. Leave out suppliers, dealers and merely related businesses, and very broad categories.",
      'If none fits, reply []. Reply with only a JSON array of categories copied exactly, like ["plumbing"].',
      "", available.join(", "),
    ].join("\n"), { think: true });
    const ok = new Set(available);
    const picked = (JSON.parse(text.match(/\[[\s\S]*\]/)?.[0] || "[]") as unknown[]).map(String).filter(c => ok.has(c)).slice(0, 12);
    if (picked.length) {
      fs.writeFileSync(CATS_FILE, JSON.stringify({ ...readCats(), [key]: picked }, null, 1));
      return picked;
    }
  } catch { /* fall back to word matching */ }
  return byWords;
}

/* ---------- search ---------- */

const km = (a: { lat: number; lon: number }, lat: number, lon: number) => Math.hypot((lat - a.lat) * 111, (lon - a.lon) * 111 * Math.cos(a.lat * Math.PI / 180));
const titled = (s: string) => { const t = s.replace(/_/g, " "); return t ? t[0].toUpperCase() + t.slice(1) : ""; };
const list = (v: any): string[] => (Array.isArray(v) ? v : v?.items || []).filter(Boolean).map(String);
const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

function sameCity(loc: string, city: string): boolean {
  const c = norm(city).replace(/ city$/, "");
  const names = c === "manhattan" ? ["manhattan", "new york"]
    : c === "new york" ? ["new york", "manhattan", "brooklyn", "queens", "bronx", "staten island"] : [c];
  return names.some(n => ` ${norm(loc)} `.includes(` ${n} `));
}

export async function searchOverture(request: SearchRequest, opts: { country: string; states?: string[]; hint?: string }): Promise<LeadRecord[]> {
  const at = locate(request.city, opts.country, opts.states);
  if (!at) throw new Error(`"${request.city}" was not found, or exists in several states. Pick its state on New Campaign.`);

  return oneAtATime(async () => {
    const from = `read_parquet(${quote(await cityFile(at))})`;
    const available = (await query(`SELECT tax FROM ${from} WHERE tax IS NOT NULL GROUP BY tax ORDER BY count(*) DESC`)).map(r => String(r.tax));
    const cats = await categoriesFor(request.category, opts.hint || "", available);
    const need = words(request.category);
    const nameTest = need.map(n => `(${(SAME[n] || [n]).map(v => `lower(name) LIKE ${quote(`%${v}%`)}`).join(" OR ")})`).join(" AND ");
    const where = [cats.length ? `tax IN (${cats.map(quote).join(",")})` : "", nameTest].filter(Boolean).join(" OR ");
    if (!where) return [];
    const inCats = new Set(cats);
    const rows = (await query(`SELECT * FROM ${from} WHERE ${where} ORDER BY conf DESC LIMIT 6000`))
      // Matched by name only: not a supplier or shop ("Plumbing Supply").
      .filter(r => inCats.has(r.tax) || (fits(r.name || "", need) && !/store|shop|dealer|suppl|school|club|association|government/i.test(`${r.tax} ${r.name}`)));

    const wantsSupply = /suppl|wholesale|distribut/i.test(request.category);
    const near = rows.filter(r => wantsSupply || !/\b(supply|supplies|suppliers?|wholesalers?)\b/i.test(r.name || ""))
      // Brooklyn and Queens places often give "New York" as their city; Manhattan zip codes start with 100-102.
      .filter(r => norm(request.city) !== "manhattan" || !r.zip || /^10[0-2]/.test(r.zip))
      .map(r => ({ r, d: km(at, r.lat, r.lon) }));
    const core = near.filter(x => x.d <= CORE_KM);
    // Usually the address names the city. For areas it doesn't name ("Central Delhi"), take what is within 6 km.
    const named = core.length > 0 && core.filter(x => sameCity(x.r.loc || "", request.city)).length >= core.length * 0.2;
    const inCity = near.filter(x => (named && x.r.loc ? sameCity(x.r.loc, request.city) : x.d <= CORE_KM));

    const seen = new Set<string>();
    const out: LeadRecord[] = [];
    for (const { r } of inCity) {
      if (out.length >= (request.maxResults || 500)) break;
      const nums = list(r.phones).map(p => cleanPhone(p, opts.country)).filter(Boolean);
      const phone = nums.find(p => phoneKind(p) === "mobile") || nums.find(p => phoneKind(p) !== "tollfree") || nums[0] || "";
      const email = list(r.emails).find(e => /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(e)) || "";
      const name = String(r.name || "").trim();
      const key = phone || email.toLowerCase();
      if (!name || !key || seen.has(key)) continue;
      seen.add(key);
      let website = list(r.websites).find(w => /^https?:/i.test(w)) || "";
      // Company-registry data often carries another firm's site.
      if (r.src === "BrightQuery" && website && !domainMatchesName(website, name, request.city)) website = "";
      const address = [r.addr, r.loc, [String(r.reg || "").replace(/^[A-Z]{2}-/, ""), r.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
      out.push({
        name, category: titled(String(r.tax || "")) || request.category, address,
        phone, mapsPhone: phone, websitePhone: "", website, email,
        contactName: "", contactTitle: "", rating: "", reviews: "", mapsUrl: "",
        sourceUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${address || request.city}`)}`,
        linkedinUrl: list(r.socials).find(s => /linkedin\.com\/company\//i.test(s)),
        city: request.city, source: "Overture Maps", scrapedAt: new Date().toISOString(),
      } as LeadRecord);
    }
    return out;
  });
}
