import fs from "node:fs";
import path from "node:path";
import type { Browser, BrowserContext } from "playwright";
import { LeadRecord, SearchRequest } from "../types";
import { isStrictTopicMatch, SYNONYMS, AMBIGUOUS_TERMS } from "./relevanceFilter";
import { cleanPhone, findPhonesInText, phoneKind } from "../utils/phone";
import { addLoggedInPhones, linkedInLoginEnabled } from "./linkedinAuth";

/**
 * LinkedIn company discovery.
 * 1. Yahoo search `site:linkedin.com/company` (one session; we wait when Yahoo shows a
 *    bot check after the first search in a session). Bing ignores `site:` for bots; DDG/Startpage block.
 * 2. Open each public company page (no login needed) and read name, website, industry, size, HQ, about.
 * Page scripts are plain strings (see CLAUDE.md: tsx `__name` gotcha).
 */

type Ctl = {
  isCancelled?: () => boolean;
  isPaused?: () => boolean;
  isSkipped?: () => boolean;
  onFound?: (lead: LeadRecord, total: number) => void;
};

type Hit = { url: string; title: string; snippet: string };

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_PAGES_PER_QUERY = 8;
const PROFILE_CONCURRENCY = 2;

const YAHOO_RESULTS_JS = `(function () {
  var out = [];
  var algos = document.querySelectorAll("div.algo");
  for (var i = 0; i < algos.length; i++) {
    var a = algos[i].querySelector("a[href*='linkedin.com']");
    if (!a) continue;
    var h3 = algos[i].querySelector("h3");
    var p = algos[i].querySelector(".compText p, p");
    out.push({ url: a.href, title: h3 ? h3.textContent.trim() : "", snippet: p ? p.textContent.trim() : "" });
  }
  return out;
})()`;

const PROFILE_JS = `(function () {
  function t(sel) { var el = document.querySelector(sel); return el ? el.textContent.replace(/\\s+/g, " ").trim() : ""; }
  function field(id, label) { var v = t("[data-test-id='about-us__" + id + "'] dd") || t("[data-test-id='about-us__" + id + "']"); return v.replace(new RegExp("^" + label + "\\\\s*", "i"), "").trim(); }
  var site = document.querySelector("[data-test-id='about-us__website'] a");
  var website = site ? (site.getAttribute("href") || "") : "";
  var m = website.match(/[?&]url=([^&]+)/);
  if (m) { try { website = decodeURIComponent(m[1]); } catch (e) {} }
  if (!website) website = field("website", "Website").replace(/External link.*$/i, "").trim();
  var foll = t(".top-card-layout__first-subline");
  return {
    name: t("h1"),
    website: website,
    industry: field("industry", "Industry"),
    size: field("size", "Company size"),
    hq: field("headquarters", "Headquarters"),
    founded: field("foundedOn", "Founded"),
    phoneField: field("phone", "Phone"),
    specialties: field("specialties", "Specialties"),
    about: t("[data-test-id='about-us__description']"),
    followers: (foll.match(/([\\d,]+)\\s+followers/i) || [])[1] || "",
    authwall: /authwall|login|signup/.test(location.pathname),
    similar: (function () {
      var o = [];
      var li = document.querySelectorAll("[data-test-id='similar-pages'] li, [data-test-id='affiliated-pages'] li");
      for (var i = 0; i < li.length; i++) {
        var a = li[i].querySelector("a[href*='/company/']");
        if (a) o.push({ url: a.href, text: li[i].textContent.replace(/\\s+/g, " ").trim() });
      }
      return o;
    })()
  };
})()`;

const JUNK = /\b(wikipedia|news|jobs?|careers?|recruit\w*|medical|hospital|tourism|wealth|shares?|iepf|legal|real estate)\b/i;


// ---------- Disk cache: company pages 30 days, Yahoo result pages 7 days (storage/linkedin-cache.json) ----------
const CACHE_FILE = path.resolve(process.cwd(), "storage", "linkedin-cache.json");
const PAGE_TTL = 30 * 864e5;
const SEARCH_TTL = 7 * 864e5;
type CacheShape = { pages: Record<string, { at: number; data: any }>; searches: Record<string, { at: number; hits: Hit[] }> };
let cache: CacheShape | null = null;
let saveTimer: NodeJS.Timeout | null = null;

function loadCache(): CacheShape {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")); } catch { cache = { pages: {}, searches: {} }; }
  const now = Date.now();
  for (const [k, v] of Object.entries(cache!.pages)) if (now - v.at > PAGE_TTL) delete cache!.pages[k];
  for (const [k, v] of Object.entries(cache!.searches)) if (now - v.at > SEARCH_TTL) delete cache!.searches[k];
  return cache!;
}
function saveCacheSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { fs.writeFileSync(CACHE_FILE, JSON.stringify(cache)); } catch { /* non-fatal */ }
  }, 2000);
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const jitter = (min: number, max: number) => min + Math.floor(Math.random() * (max - min));

function checkAbort(ctl: Ctl) {
  if (ctl.isCancelled?.()) throw new Error("CANCELLED");
  if (ctl.isPaused?.()) throw new Error("PAUSED");
  if (ctl.isSkipped?.()) throw new Error("SKIPPED");
}

/** Best phone in LinkedIn text (Phone field, About, Specialties). Mobile beats landline; toll-free only if alone. */
export function extractPhoneFromText(text: string): string {
  // Numbers valid for the job's country (libphonenumber); mobile first, toll-free only if alone.
  const found = findPhonesInText(text || "").map(p => p.number);
  if (!found.length) {
    const one = cleanPhone((text || "").trim());   // the Phone field alone, e.g. "9136208011"
    if (one) found.push(one);
  }
  const unique = [...new Set(found)];
  return unique.find(p => phoneKind(p) === "mobile") || unique.find(p => phoneKind(p) !== "tollfree") || unique[0] || "";
}

/** Canonical company URL, or "" if it isn't a company page. */
export function normalizeLinkedInCompanyUrl(raw: string): string {
  let url = raw || "";
  const ru = url.match(/\/RU=([^/]+)\//);
  if (ru) { try { url = decodeURIComponent(ru[1]); } catch { /* keep */ } }
  const m = url.match(/linkedin\.com\/company\/([^/?#]+)/i);
  if (!m) return "";
  const slug = decodeURIComponent(m[1]).toLowerCase();
  if (!slug || /^(login|signup|jobs|search)$/.test(slug)) return "";
  return `https://www.linkedin.com/company/${encodeURIComponent(slug)}`;
}

function nameFromTitle(title: string): string {
  return title
    .replace(/\s*\|\s*LinkedIn.*$/i, "")
    .replace(/\s*[-–|]\s*(Overview|About|Jobs|Posts|People|Life)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cityTokens(city: string): string[] {
  return city.toLowerCase().split(/[^a-z]+/).filter(t => t.length > 2);
}

function mentionsCity(text: string, city: string): boolean {
  const toks = cityTokens(city);
  if (!toks.length) return true;
  const l = (text || "").toLowerCase();
  return toks.some(t => l.includes(t));
}

function cleanKeyword(category: string): string {
  return category
    .replace(/24\s*[\/x*]\s*7/gi, " ")
    .replace(/\b(best|top|near me|in)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim() || category.trim();
}

async function newCtx(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({ userAgent: UA, locale: "en-IN", viewport: { width: 1280, height: 800 } });
  await ctx.route("**/*", route => {
    const t = route.request().resourceType();
    return ["image", "font", "media", "stylesheet"].includes(t) ? route.abort() : route.continue();
  });
  return ctx;
}

/** One Yahoo results page. Uses one session per run (no session switching to dodge Yahoo's bot check).
 *  Returns null when Yahoo blocked us. */
let yahooCtx: { browser: Browser; ctx: BrowserContext } | null = null;
async function yahooPage(browser: Browser, query: string, offset: number): Promise<Hit[] | null> {
  if (yahooCtx && yahooCtx.browser !== browser) { await yahooCtx.ctx.close().catch(() => {}); yahooCtx = null; }
  if (!yahooCtx) yahooCtx = { browser, ctx: await newCtx(browser) };
  const page = await yahooCtx.ctx.newPage();
  try {
    const res = await page.goto(`https://search.yahoo.com/search?p=${encodeURIComponent(query)}&b=${offset}`, {
      waitUntil: "domcontentloaded",
      timeout: 15000,
    });
    if (!res || res.status() >= 400 || /_bv\/|consent\./.test(page.url())) return null;
    await page.waitForSelector("div.algo", { timeout: 4000 }).catch(() => {});
    return ((await page.evaluate(YAHOO_RESULTS_JS).catch(() => [])) as Hit[]) || [];
  } catch {
    return null;
  } finally {
    await page.close().catch(() => {});
  }
}

// Same city under other names (search engines and LinkedIn HQ use either).
const CITY_ALIASES: Record<string, string[]> = {
  delhi: ["New Delhi", "Delhi NCR"],
  "new delhi": ["Delhi"],
  "central delhi": ["Delhi", "New Delhi"],
  gurgaon: ["Gurugram"],
  gurugram: ["Gurgaon"],
  bangalore: ["Bengaluru"],
  bengaluru: ["Bangalore"],
  mumbai: ["Bombay", "Navi Mumbai"],
  kolkata: ["Calcutta"],
  chennai: ["Madras"],
};

function buildQueries(category: string, city: string): string[] {
  const kw = cleanKeyword(category);
  const kwLite = kw.replace(/\b(services?|solutions?|company|companies|agency|agencies|pvt|ltd)\b/gi, " ").replace(/\s+/g, " ").trim() || kw;
  const cities = [city, ...(CITY_ALIASES[city.toLowerCase()] || [])];
  const site = "site:linkedin.com/company";
  const q = new Set<string>();
  for (const c of cities) q.add(`${kwLite} ${c} ${site}`);
  q.add(`${kw} ${city} ${site}`);
  q.add(`${kwLite} 24x7 ${city} ${site}`);
  // Related words for each keyword word (roadside -> towing, breakdown, mechanic...).
  const words = kwLite.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 2);
  const related = new Set<string>();
  for (const w of words) for (const s of SYNONYMS[w] || []) { const t = s.trim(); if (t.length > 3 && !AMBIGUOUS_TERMS.has(t) && !/-$/.test(t) && !kwLite.toLowerCase().includes(t)) related.add(t); }
  [...related].slice(0, 4).forEach(r => q.add(`${r} ${city} ${site}`));
  return [...q];
}

async function cachedYahooPage(browser: Browser, query: string, offset: number): Promise<Hit[] | null> {
  const c = loadCache();
  const key = `${query.toLowerCase()}|${offset}`;
  const hit = c.searches[key];
  if (hit) return hit.hits;
  const hits = await yahooPage(browser, query, offset);
  if (hits) { c.searches[key] = { at: Date.now(), hits }; saveCacheSoon(); }
  return hits;
}

async function collectCompanyUrls(browser: Browser, request: SearchRequest, want: number, ctl: Ctl): Promise<Hit[]> {
  const city = request.city.trim();
  const queries = buildQueries(request.category, city);
  const found = new Map<string, Hit>();
  let yahooWaited = false, searchStopped = false;
  for (const [qi, q] of queries.entries()) {
    if (searchStopped) {
      // Still use cached pages for the remaining queries.
      for (let pg = 0; pg < MAX_PAGES_PER_QUERY; pg++) {
        const c = loadCache().searches[`${q.toLowerCase()}|${pg * 7 + 1}`];
        if (!c) break;
        for (const h of c.hits) { const url = normalizeLinkedInCompanyUrl(h.url); if (url && !found.has(url)) found.set(url, { ...h, url }); }
      }
      continue;
    }
    // Main queries go deep; related-word queries only 2 pages (results degrade fast).
    const maxPages = qi < 3 ? MAX_PAGES_PER_QUERY : 1;
    for (let pg = 0; pg < maxPages && found.size < want; pg++) {
      checkAbort(ctl);
      let hits = await cachedYahooPage(browser, q, pg * 7 + 1);
      const fromCache = !!loadCache().searches[`${q.toLowerCase()}|${pg * 7 + 1}`] && hits !== null;
      if (hits === null) {
        if (yahooWaited) { searchStopped = true; console.warn("[linkedin] Yahoo still blocking; stopping searches (cached results and similar pages still used)"); break; }
        yahooWaited = true;
        console.warn(`[linkedin] Yahoo asked us to slow down on "${q}" page ${pg + 1}; waiting 60s`);
        await sleep(60000);
        hits = await cachedYahooPage(browser, q, pg * 7 + 1);
        if (hits === null) { searchStopped = true; console.warn("[linkedin] Yahoo still blocking; stopping searches (cached results and similar pages still used)"); break; }
      }
      let added = 0;
      for (const h of hits) {
        const url = normalizeLinkedInCompanyUrl(h.url);
        if (!url || found.has(url)) continue;
        found.set(url, { ...h, url });
        added++;
      }
      if (hits.length === 0 || added === 0) break;
      if (!fromCache) await sleep(jitter(1500, 3000));
    }
    if (found.size >= want) break;
  }
  console.log(`[linkedin] ${found.size} company URLs from ${queries.length} queries in ${city}`);
  // Results that mention the city first.
  const cityNames = [city, ...(CITY_ALIASES[city.toLowerCase()] || [])].join(" ");
  return [...found.values()].sort((a, b) =>
    Number(mentionsCity(`${b.title} ${b.snippet}`, cityNames)) - Number(mentionsCity(`${a.title} ${a.snippet}`, cityNames)));
}

// One logged-out session for company pages. When LinkedIn rate-limits it (999/429/sign-in wall) we wait;
// we never switch sessions to get around the limit.
let sharedCtx: { browser: Browser; ctx: BrowserContext } | null = null;
async function getSharedCtx(browser: Browser): Promise<BrowserContext> {
  if (sharedCtx && sharedCtx.browser !== browser) { await sharedCtx.ctx.close().catch(() => {}); sharedCtx = null; }
  if (!sharedCtx) sharedCtx = { browser, ctx: await newCtx(browser) };
  return sharedCtx.ctx;
}

async function fetchProfile(browser: Browser, url: string): Promise<any | "wall" | null> {
  const ctx = await getSharedCtx(browser);
  const page = await ctx.newPage();
  try {
    const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15000 });
    if (!res) return null;
    if (res.status() === 999 || res.status() === 429 || /authwall|login|signup/.test(page.url())) return "wall";
    if (res.status() >= 400) return null;
    const data: any = await page.evaluate(PROFILE_JS).catch(() => null);
    if (data?.authwall) return "wall";
    return data && data.name ? data : null;
  } catch {
    return null;
  } finally {
    await page.close().catch(() => {});
  }
}

let profileStats = { cached: 0, fetched: 0, limited: 0 };
// Rate-limit handling: wait BACKOFF_MS once per hit; after MAX_BACKOFFS in one run, stop opening pages
// (remaining leads keep their search-result details).
const BACKOFF_MS = 90_000;
const MAX_BACKOFFS = 2;
let backoffs = 0;
let limitedUntilEnd = false;
let waiting: Promise<void> | null = null;
async function readProfile(browser: Browser, url: string): Promise<any | null> {
  const c = loadCache();
  const hit = c.pages[url];
  if (hit) { profileStats.cached++; return hit.data; }
  if (limitedUntilEnd) { profileStats.limited++; return null; }
  if (waiting) await waiting;
  let data = await fetchProfile(browser, url);
  if (data === "wall") {
    if (backoffs >= MAX_BACKOFFS) {
      limitedUntilEnd = true;
      console.warn("[linkedin] still rate-limited after waiting; using search-result details for the rest of this run");
      profileStats.limited++;
      return null;
    }
    if (!waiting) {
      backoffs++;
      console.warn(`[linkedin] LinkedIn asked us to slow down; waiting ${BACKOFF_MS / 1000}s (${backoffs}/${MAX_BACKOFFS})`);
      waiting = sleep(BACKOFF_MS).then(() => { waiting = null; });
    }
    await waiting;
    data = await fetchProfile(browser, url);
    if (data === "wall") { profileStats.limited++; data = null; }
  }
  profileStats.fetched++;
  if (data) { c.pages[url] = { at: Date.now(), data }; saveCacheSoon(); }
  return data;
}

export async function discoverLinkedInCompanies(
  browser: Browser,
  request: SearchRequest,
  maxLeads: number,
  existingNames: Set<string>,
  ctl: Ctl = {}
): Promise<LeadRecord[]> {
  profileStats = { cached: 0, fetched: 0, limited: 0 };
  backoffs = 0; limitedUntilEnd = false;
  const city = request.city.trim();
  const cityNames = [city, ...(CITY_ALIASES[city.toLowerCase()] || [])].join(" ");
  const searchHits = await collectCompanyUrls(browser, request, maxLeads * 3, ctl);

  // Queue: "Similar pages" in the same city jump ahead of search hits.
  const similarQueue: Hit[] = [];
  // Visit a search hit only if it is in the city or on-topic (on-topic ones elsewhere still seed similar pages).
  const searchQueue = searchHits.filter(h => mentionsCity(`${h.title} ${h.snippet}`, cityNames) || isStrictTopicMatch(`${h.title} ${h.snippet}`, request.category));
  const seen = new Set(searchHits.map(h => h.url));
  const maxVisits = Math.max(50, Math.ceil(maxLeads * 2.5));
  const leads: LeadRecord[] = [];
  let visits = 0, skippedCity = 0, skippedOffTopic = 0, fromSimilar = 0;

  while ((similarQueue.length || searchQueue.length) && leads.length < maxLeads && visits < maxVisits) {
    checkAbort(ctl);
    const chunk: Array<Hit & { similar?: boolean }> = [];
    while (chunk.length < PROFILE_CONCURRENCY && (similarQueue.length || searchQueue.length)) {
      chunk.push(similarQueue.length ? { ...similarQueue.shift()!, similar: true } : searchQueue.shift()!);
    }
    visits += chunk.length;
    const fetchedBefore = profileStats.fetched;
    const profiles = await Promise.all(chunk.map((h, idx) => sleep(loadCache().pages[h.url] ? 0 : idx * 400).then(() => readProfile(browser, h.url))));

    chunk.forEach((hit, idx) => {
      const p = profiles[idx];
      const name = (p?.name || nameFromTitle(hit.title)).trim();
      if (!name || name.length < 2 || existingNames.has(name.toLowerCase())) return;

      const linkedinPhone = p ? extractPhoneFromText(`${p.phoneField || ""} \n ${p.about || ""} \n ${p.specialties || ""}`) : "";
      const lead: LeadRecord = {
        name,
        category: request.category,
        address: p?.hq || "",
        phone: linkedinPhone,
        mapsPhone: "",
        websitePhone: "",
        website: p?.website || "",
        email: "",
        contactName: "",
        contactTitle: "Founder / Owner",
        rating: "",
        reviews: "",
        mapsUrl: hit.url,
        sourceUrl: hit.url,
        city: request.city,
        source: "LinkedIn",
        industry: p?.industry || "",
        companySize: p?.size || "",
        about: (p?.about || hit.snippet || "").slice(0, 400),
        scrapedAt: new Date().toISOString(),
      };
      const onTopic = !JUNK.test(name) && isStrictTopicMatch(`${name} ${lead.industry} ${lead.about}`, request.category);

      // Snowball: an on-topic company's similar pages in the same city.
      if (onTopic && p?.similar) {
        for (const s of p.similar as Array<{ url: string; text: string }>) {
          const url = normalizeLinkedInCompanyUrl(s.url);
          if (!url || seen.has(url) || !mentionsCity(s.text || "", cityNames)) continue;
          seen.add(url);
          similarQueue.push({ url, title: (s as any).text || "", snippet: (s as any).text || "" });
        }
      }

      if (leads.length >= maxLeads) return;
      const where = p?.hq || `${hit.title} ${hit.snippet}`;
      if (!mentionsCity(where, cityNames)) { skippedCity++; return; }
      if (!onTopic) { skippedOffTopic++; return; }

      existingNames.add(name.toLowerCase());
      if (hit.similar) fromSimilar++;
      leads.push(lead);
      ctl.onFound?.(lead, leads.length);
    });
    if (profileStats.fetched > fetchedBefore) await sleep(jitter(800, 1600));
  }

  // Optional: Phone field via a logged-in session (LINKEDIN_LI_AT), only for kept leads without a LinkedIn number.
  if (linkedInLoginEnabled() && leads.length) {
    try {
      await addLoggedInPhones(browser, leads, extractPhoneFromText, () => !!(ctl.isCancelled?.() || ctl.isPaused?.() || ctl.isSkipped?.()));
    } catch (e) { console.warn("[linkedin-login] failed:", e instanceof Error ? e.message : String(e)); }
  }

  console.log(`[linkedin] ${leads.length} leads kept from ${visits} pages, ${profileStats.cached} from cache, ${profileStats.limited} rate-limited (${fromSimilar} via similar pages; skipped ${skippedCity} outside ${city}, ${skippedOffTopic} off-topic)`);
  return leads;
}
