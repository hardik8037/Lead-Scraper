import { BrowserContext, Page } from "playwright";
import { LeadRecord } from "../types";
import { cleanPhone, phoneKind, findPhonesInText } from "../utils/phone";
import { isOfficialBusinessWebsite } from "./directoryScraper";

const ENRICH_TIMEOUT  = Number(process.env.ENRICH_PAGE_TIMEOUT_MS ?? 8000);
const ENRICH_SETTLE   = Number(process.env.ENRICH_SETTLE_MS ?? 600);

const EMAIL_RE = /[a-z0-9._%+\-]+@[a-z0-9\-]+(?:\.[a-z0-9\-]+)*\.[a-z]{2,10}\b/gi;
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?\(?\d{2,5}\)?[\s.-]?\d{3,5}[\s.-]?\d{3,5}/g;

const EMAIL_BLACKLIST = [
  "sentry", "wix", "schema.org", "example.com", "domain.com", "test@", "no-reply", "noreply", "mailer", "daemon", "postmaster",
  "bootstrap", "webpack", "jquery", "fontawesome", "gravatar", "bug", "logger",
  "support@shopify", "info@indiamart", "info@justdial", "info@sulekha", "contact@facebook", "info@linkedin",
  "gov.in", "nic.in", "aai.ae", "@themanifest", "@clutch", "@yellowpages", "@yelp", "@airbnb", "@airindia",
  "datagemba", "aeroleads", "yalwa", "grotal", "helloindia", "clickindia", "clickedindia", "falconebiz", "ahmedabadcity.gov", "locanto", "dealerbaba", "complaintsboard", "dial4trade", "reachinbox",
  "shopify.com", "wordpress.org", "w3.org", "github.com", "cloudflare.com",
];

const SUBPAGE_TARGET_KEYWORDS = [
  "contact", "contact-us", "contactus", "about", "about-us", "team",
  "our-team", "leadership", "management", "get-in-touch", "reach-us",
  "support", "help", "impressum", "connect",
];

export type EnrichmentOptions = {
  enableEmail: boolean;
  enablePhone: boolean;
};

const FILE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|ico|css|js|json|mp4|webm|pdf|woff2?|ttf)$/i;

function isValidEmail(e: string): boolean {
  if (!e || e.length < 6 || e.length > 80 || !e.includes("@") || !e.includes(".")) return false;
  const lower = e.toLowerCase().trim();
  if (FILE_EXT.test(lower)) return false;                 // logo@2x.png, sprite@3x.webp
  const [local, domain] = lower.split("@");
  if (!local || !domain || /^\d+$/.test(local)) return false;
  if (/\d+x$/.test(local) || /^[a-f0-9]{24,}$/.test(local)) return false; // retina names, hashes
  return !EMAIL_BLACKLIST.some(bad => lower.includes(bad));
}

function normalizePhone(v: string): string {
  return cleanPhone(v);
}

function extractEmailsFromText(text: string): string[] {
  const matches = text.match(EMAIL_RE) ?? [];
  return [...new Set(matches.filter(isValidEmail))];
}

function extractPhonesFromText(text: string): string[] {
  const matches = text.match(PHONE_RE) ?? [];
  return [...new Set(matches.map(normalizePhone).filter(Boolean))];
}

type PhoneCandidate = {
  number: string;          // normalised digits, e.g. 919876543210
  kind: "whatsapp" | "tel" | "text";
  context: string;         // nearby label text, lower-case
  onContactPage: boolean;
  area: "header" | "footer" | "main";
};

type PageScan = { emails: string[]; phones: PhoneCandidate[]; linkedin?: string; owner?: Owner | null };

const FREE_DOMAINS = ["@gmail.", "@yahoo.", "@hotmail.", "@outlook.", "@live.", "@aol.", "@icloud."];

function isTollFree(n: string): boolean {
  return phoneKind(n) === "tollfree";
}

// Titles of the owner or a senior person (any language the site is likely to use in English).
const OWNER_TITLE = /\b(owner|co-?founder|founder|proprietor|proprietress|managing director|director|ceo|chief executive|md|managing partner|partner|chairman|chairperson|principal|president|head of business)\b/i;
const RECEPTION = /\b(reception|front ?desk|customer (care|service|support)|support desk|office line|switchboard|landline)\b/i;

/** Score one number. Higher = more likely the business's main contact number. */
function scorePhone(c: PhoneCandidate, timesSeen: number): number {
  let score = 0;
  const ctx = c.context;

  // How it is shown
  if (c.kind === "tel") score += 25;
  else if (c.kind === "whatsapp") score += 45;   // WhatsApp button/link: almost always the owner's or main mobile
  else score += 5;

  // Where it is on the site: the contact page's main content is the best signal
  if (c.onContactPage && c.area === "main") score += 40;
  else if (c.onContactPage) score += 10;
  if (c.area === "header") score -= 25;        // header/top-bar numbers are usually sales/call-to-action lines

  // A little credit for appearing more than once (not too much: CTA buttons repeat a lot)
  if (timesSeen > 1) score += Math.min(timesSeen - 1, 3) * 4;

  // Labels next to the number
  if (/(our|official)?\s*contact\s*(no|number|num|details|info|us)|phone\s*(no|number)?\s*:|mobile\s*(no|number)?\s*:|tel\s*:|ph\s*:|call us (at|on)|reach us|get in touch|office|address/.test(ctx)) score += 45;
  if (/whats\s?app/.test(ctx)) score += 25;
  if (OWNER_TITLE.test(ctx)) score += 60;
  if (RECEPTION.test(ctx)) score -= 25;
  if (/\b(helpline|emergency|24\s*[x\/*×]\s*7|enquir|inquir|booking)\b/.test(ctx)) score += 10;
  if (/\bfax\b/.test(ctx)) score -= 200;
  if (/toll[\s-]?free/.test(ctx)) score -= 120;
  if (/\b(complaint|grievance|escalation|nodal|hr|careers?|jobs?|recruit|vendor|accounts?|billing|feedback|tips?)\b/.test(ctx)) score -= 40;

  // Type of number
  const kind = phoneKind(c.number);
  if (kind === "tollfree") score -= 120;
  else if (kind === "mobile") score += 30;   // can have WhatsApp
  else if (kind === "landline") score -= 10;

  return score;
}

/** Pick the main number from everything found on the site. */
export function pickMainPhone(cands: PhoneCandidate[]): string {
  return rankPhones(cands)[0] || "";
}

/** All numbers found on the site, best first. Toll-free only at the end. */
export function rankPhones(cands: PhoneCandidate[]): string[] {
  if (!cands.length) return [];
  const seen = new Map<string, number>();
  for (const c of cands) seen.set(c.number, (seen.get(c.number) ?? 0) + 1);

  const best = new Map<string, number>();
  for (const c of cands) {
    const sc = scorePhone(c, seen.get(c.number) ?? 1);
    best.set(c.number, Math.max(best.get(c.number) ?? -Infinity, sc));
  }
  const ranked = [...best.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  // Never put a toll-free number ahead of a normal one
  return [...ranked.filter(n => !isTollFree(n)), ...ranked.filter(isTollFree)];
}

type Owner = { name: string; title: string; phone: string };
const NAME_STOP = /\b(our|the|team|about|contact|meet|company|services?|pvt|ltd|limited|llc|inc|home|call|us|email|phone|mobile|address|office|welcome|message|from|desk|board|years?|experience|founded|group|india|private)\b/i;

/** Owner/senior person from About/Team text: "Rahul Sharma, Founder", "Founder: Rahul Sharma", name on the line above a title. */
export function extractOwner(body: string): Owner | null {
  const lines = body.split(/\n+/).map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const nameIn = (t: string) => {
    const m = t.replace(OWNER_TITLE, " ").match(/\b((?:Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+)?([A-Z][a-z]+(?:\s+[A-Z]\.)?(?:\s+[A-Z][a-z]+){1,2})\b/);
    if (!m) return "";
    const n = m[2].trim();
    return NAME_STOP.test(n) ? "" : n;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 140) continue;
    const t = line.match(OWNER_TITLE);
    if (!t) continue;
    let name = nameIn(line);
    if (!name && i > 0 && lines[i - 1].length <= 40) name = nameIn(lines[i - 1]);
    if (!name && i + 1 < lines.length && lines[i + 1].length <= 40) name = nameIn(lines[i + 1]);
    if (!name) continue;
    const near = lines.slice(Math.max(0, i - 2), i + 3).join("\n");
    const phone = findPhonesInText(near).map(p => p.number).find(n => !isTollFree(n)) || "";
    const title = t[1].replace(/\b\w/g, ch => ch.toUpperCase()).replace(/\b(Ceo|Md)\b/g, x => x.toUpperCase());
    return { name, title, phone };
  }
  return null;
}

export const SCAN_PAGE_JS = `(() => {
  var clip = function (t) { return (t || "").replace(/\\s+/g, " ").trim().slice(0, 200); };
  var labelOf = function (a) {
    var parts = [a.textContent, a.getAttribute("title"), a.getAttribute("aria-label")];
    var img = a.querySelector("img[alt]"); if (img) parts.push(img.getAttribute("alt"));
    var el = a.parentElement, i = 0;
    while (el && i < 3) { parts.push((el.textContent || "").slice(0, 160)); el = el.parentElement; i++; }
    return (parts.join(" ") || "").replace(/\\s+/g, " ").trim().slice(0, 400);
  };
  var inEdge = function (a) {
    if (a.closest("header, nav, [class*='header' i], [class*='topbar' i], [class*='top-bar' i], [class*='navbar' i]")) return "header";
    if (a.closest("footer, [class*='footer' i]")) return "footer";
    return "";
  };
  var links = [];
  document.querySelectorAll("a[href]").forEach(function (a) {
    var href = a.getAttribute("href") || "";
    if (/^tel:/i.test(href)) {
      var shown = (a.textContent || "").replace(/[^\\d+]/g, ""); var val = decodeURIComponent(href.replace(/^tel:/i, "")); if (shown.replace(/\\D/g, "").length > val.replace(/\\D/g, "").length && shown.replace(/\\D/g, "").length <= 13) val = shown; links.push({ kind: "tel", value: val, ctx: labelOf(a), edge: inEdge(a) });
    } else if (/wa\\.me\\/|api\\.whatsapp\\.com|whatsapp:\\/\\//i.test(href)) {
      var m = href.match(/wa\\.me\\/\\+?(\\d{8,15})/i) || href.match(/phone=\\+?(\\d{8,15})/i);
      if (m) links.push({ kind: "whatsapp", value: m[1], ctx: "whatsapp " + labelOf(a), edge: inEdge(a) });
    }
  });
  var mailtos = Array.prototype.map.call(document.querySelectorAll('a[href^="mailto:"]'), function (a) {
    return (a.getAttribute("href") || "").replace(/^mailto:/i, "").split("?")[0];
  });
  var li = "";
  document.querySelectorAll("a[href*='linkedin.com/company/']").forEach(function (a) {
    if (!li) { var m = (a.getAttribute("href") || "").match(/linkedin\\.com\\/company\\/([^\\/?#]+)/i); if (m) li = "https://www.linkedin.com/company/" + m[1]; }
  });
  return {
    linkedin: li,
    links: links,
    mailtos: mailtos,
    body: document.body ? document.body.innerText : "",
    html: document.documentElement ? document.documentElement.outerHTML : ""
  };
})()`;

async function scanPage(page: Page, onContactPage: boolean): Promise<PageScan> {
  // Passed as a string so dev tooling (tsx/esbuild) cannot inject helpers like __name() that do not exist in the page.
  type Raw = { linkedin?: string; links: Array<{ kind: string; value: string; ctx: string; edge: string }>; mailtos: string[]; body: string; html: string };
  const raw = await page.evaluate(SCAN_PAGE_JS).catch(() => null) as Raw | null
    ?? { links: [], mailtos: [], body: "", html: "" };

  const phones: PhoneCandidate[] = [];
  for (const l of raw.links) {
    const n = cleanPhone(l.kind === "whatsapp" ? "+" + l.value.replace(/^\+/, "") : l.value);
    if (n) phones.push({ number: n, kind: l.kind as PhoneCandidate["kind"], context: l.ctx.toLowerCase(), onContactPage, area: (l.edge || "main") as PhoneCandidate["area"] });
  }
  // Plain-text numbers, with ~60 characters of text around them as the label
  const body = raw.body;
  for (const m of findPhonesInText(body)) {
    const ctx = body.slice(Math.max(0, m.index - 60), m.index + m.length + 20).toLowerCase();
    phones.push({ number: m.number, kind: "text", context: ctx, onContactPage, area: "main" });
  }

  const emails = [...raw.mailtos, ...extractEmailsFromText(raw.html), ...extractEmailsFromText(body)].filter(isValidEmail);
  return { emails, phones, linkedin: raw.linkedin || "", owner: extractOwner(body) };
}

function pickEmail(emails: string[], siteHost: string): string {
  const unique = [...new Set(emails.map(e => e.toLowerCase().trim()).filter(isValidEmail))];
  const score = (e: string) =>
    (siteHost && e.endsWith("@" + siteHost) ? 1000 : 0) +
    (!FREE_DOMAINS.some(fd => e.includes(fd)) ? 100 : 0) +
    (/^(info|contact|hello|sales|support|admin|office|help|business|enquiry|care)@/.test(e) ? 10 : 0);
  unique.sort((a, b) => score(b) - score(a));
  return unique[0] ?? "";
}

type SiteInfo = { email: string; phone: string; phone2: string; linkedinUrl: string; contactName: string; contactTitle: string; ownerPhone: string };
const EMPTY_SITE: SiteInfo = { email: "", phone: "", phone2: "", linkedinUrl: "", contactName: "", contactTitle: "", ownerPhone: "" };

async function scrapeWebsite(ctx: BrowserContext, url: string): Promise<SiteInfo> {
  const page = await ctx.newPage();
  try {
    const base = new URL(url).origin;
    const siteHost = new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: ENRICH_TIMEOUT }).catch(() => {});
    await page.waitForTimeout(ENRICH_SETTLE);

    const scans: PageScan[] = [await scanPage(page, false)];

    // Always check the contact page(s): the main number is usually there.
    const pageLinks = await page.$$eval("a[href]", links => links.map(a => (a as HTMLAnchorElement).href)).catch(() => [] as string[]);
    const contactFirst = (u: string) => (/contact|reach|touch|connect/i.test(u) ? 0 : 1);
    const subLinks = [...new Set(pageLinks)].filter(link => {
      try {
        const u = new URL(link);
        return u.origin === base && SUBPAGE_TARGET_KEYWORDS.some(term => u.pathname.toLowerCase().includes(term));
      } catch { return false; }
    }).sort((a, b) => contactFirst(a) - contactFirst(b));
    // One contact page (main number) + one About/Team page (owner name and number).
    const isAbout = (u: string) => /about|team|leadership|management|founder|our-story|who-we-are|people/i.test(u);
    const contact = subLinks.find(u => /contact|reach|touch|connect/i.test(u)) || `${base}/contact`;
    const about = subLinks.find(isAbout) || subLinks.find(u => u !== contact) || `${base}/contact-us`;
    const targets = [...new Set([contact, about])].filter(u => u !== url).slice(0, 2);

    for (const sub of targets) {
      try {
        const resp = await page.goto(sub, { waitUntil: "domcontentloaded", timeout: 6000 });
        if (resp && resp.status() >= 400) continue;
        await page.waitForTimeout(350);
        scans.push(await scanPage(page, /contact|reach|touch|connect/i.test(sub)));
      } catch {}
    }

    const owner = scans.map(s => s.owner).find(o => o && o.name) || null;
    const cands = scans.flatMap(s => s.phones);
    if (owner?.phone) cands.push({ number: owner.phone, kind: "text", context: `${owner.title} ${owner.name}`.toLowerCase(), onContactPage: true, area: "main" });
    const ranked = rankPhones(cands);
    return {
      email: pickEmail(scans.flatMap(s => s.emails), siteHost),
      phone: ranked[0] || "",
      phone2: ranked[1] || "",
      linkedinUrl: scans.map(s => s.linkedin).find(Boolean) || "",
      contactName: owner?.name || "",
      contactTitle: owner?.name ? owner.title : "",
      ownerPhone: owner?.phone || "",
    };
  } catch {
    return { ...EMPTY_SITE };
  } finally {
    await page.close().catch(() => {});
  }
}

export async function enrichRows(
  ctx: BrowserContext,
  rows: LeadRecord[],
  options: EnrichmentOptions,
  onProgress?: (done: number, total: number, enriched: number) => void,
  startIndex: number = 0,
  isPaused?: () => boolean,
  isCancelled?: () => boolean,
  isSkipRequested?: () => boolean,
): Promise<LeadRecord[]> {
  const results: LeadRecord[] = [...rows];
  let enrichedCount = results.slice(0, startIndex).filter(r => r.email).length;

  // Skip images, fonts, video and CSS: we only need text and links.
  await ctx.route("**/*", route => {
    const t = route.request().resourceType();
    if (t === "image" || t === "media" || t === "font" || t === "stylesheet") return route.abort().catch(() => {});
    return route.continue().catch(() => {});
  }).catch(() => {});

  const abortWatcher = setInterval(() => {
    if (isCancelled?.() || isPaused?.() || isSkipRequested?.()) {
      ctx.close().catch(() => {});
    }
  }, 500);

  try {
    const concurrency = 2;
    for (let i = startIndex; i < rows.length; i += concurrency) {
      if (isCancelled?.()) throw new Error("CANCELLED");
      if (isPaused?.() || isSkipRequested?.()) break; // keep what was found so far

      const chunk = rows.slice(i, i + concurrency);
    await Promise.all(chunk.map(async (row, idx) => {
      const realIdx = i + idx;
      try {
        let siteUrl = row.website;
        const testUrl = siteUrl ? (siteUrl.startsWith("http") ? siteUrl : `https://${siteUrl}`) : "";
        if (testUrl && isOfficialBusinessWebsite(testUrl)) {
          const scrapePromise = scrapeWebsite(ctx, testUrl);
          const timeoutPromise = new Promise<SiteInfo>((_, reject) => 
            setTimeout(() => reject(new Error("Scrape timeout")), 30000)
          );
          
          const info = await Promise.race([scrapePromise, timeoutPromise]);
          if (options.enableEmail && (info.email || row.email)) enrichedCount++;
          results[realIdx] = {
            ...row,
            phone: row.phone || (options.enablePhone ? info.phone : ""),
            mapsPhone: row.mapsPhone || row.phone,
            websitePhone: options.enablePhone ? (info.phone || row.websitePhone) : row.websitePhone,
            email: options.enableEmail ? (info.email || row.email) : row.email,
            website: siteUrl,
            linkedinUrl: row.linkedinUrl || info.linkedinUrl || undefined,
            websitePhone2: info.phone2 || undefined,
            ownerPhone: info.ownerPhone || row.ownerPhone || undefined,
            contactName: row.contactName || info.contactName || undefined,
            contactTitle: row.contactName ? row.contactTitle : (info.contactTitle || undefined),
          };
        } else {
          if (row.email) enrichedCount++;
          results[realIdx] = { ...row, mapsPhone: row.mapsPhone || row.phone, website: isOfficialBusinessWebsite(testUrl) ? siteUrl : "" };
        }
      } catch {
        results[realIdx] = { ...row, website: isOfficialBusinessWebsite(row.website ? (row.website.startsWith("http") ? row.website : `https://${row.website}`) : "") ? row.website : "" };
      }
    }));

    const doneCount = Math.min(i + concurrency, rows.length);
      onProgress?.(doneCount, rows.length, enrichedCount);
    }

    return results;
  } catch (err) {
    if (isCancelled?.()) throw new Error("CANCELLED");
    throw err;
  } finally {
    clearInterval(abortWatcher);
  }
}
