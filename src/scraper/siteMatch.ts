import { LeadRecord } from "../types";

/**
 * Proof that a website / listing really belongs to a directory lead (Yellow Pages, Yelp, Justdial...).
 * Websites for those leads are found with a web search, so without proof we would save another company's phone.
 */

const GENERIC = new Set(["pvt", "ltd", "llp", "llc", "inc", "corp", "co", "company", "limited", "private", "the", "and", "of", "for", "in", "at", "by", "a", "with",
  "agency", "agencies", "service", "services", "solution", "solutions", "group", "digital", "marketing", "media", "web", "online", "internet", "design", "seo",
  "software", "technology", "technologies", "tech", "consulting", "consultants", "studio", "shop", "store", "center", "centre", "trusted", "best", "top", "pro",
  "professional", "local", "home", "auto", "car", "repair", "plumbing", "plumber", "plumbers", "electric", "electrical", "cleaning", "dental", "dentist", "clinic",
  "restaurant", "cafe", "law", "legal", "insurance", "real", "estate", "realty", "construction", "contractors", "roofing", "heating", "cooling", "printing"]);

export const norm = (s: string) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/['’]/g, "").replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const squash = (s: string) => norm(s).replace(/ and /g, " ").replace(/ /g, "");
const LEGAL = /\b(pvt|ltd|llp|llc|inc|corp|co|company|limited|private)\b/g;

/** Business name without legal words: "Joe & Sons Plumbing, LLC" -> "joe and sons plumbing". */
export const brandOf = (name: string) => norm(name).replace(LEGAL, " ").replace(/\s+/g, " ").trim();

function hostLabel(url: string): string {
  try {
    const parts = new URL(url.startsWith("http") ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, "").split(".");
    const drop = parts.length > 2 && parts[parts.length - 2].length <= 3 && parts[parts.length - 1].length === 2 ? 2 : 1; // .co.uk, .com.au
    return (parts[parts.length - 1 - drop] || parts[0]).replace(/[^a-z0-9]/g, "");
  } catch { return ""; }
}

/** The domain carries the business's own name. City and generic words ("brooklyn", "marketing") never count as proof. */
export function domainMatchesName(url: string, name: string, city = ""): boolean {
  const label = hostLabel(url);
  if (!label) return false;
  const brand = brandOf(name), full = squash(brand);
  const cityWords = new Set(norm(city).split(" "));
  const own = brand.split(" ").filter(t => t.length > 2 && !GENERIC.has(t) && !cityWords.has(t));
  if (own.length && [full, brand.replace(/ /g, "")].some(f => f.length >= 6 && label.includes(f))) return true;
  if (!own.length) return full.length >= 8 && label === full; // fully generic name: exact domain only
  const joined = own.join("");
  if (joined.length < 5) return label === joined || label.startsWith(full.slice(0, Math.max(6, joined.length + 3)));
  return label.includes(joined);
}

const phrase = (text: string, p: string) => p.length >= 4 && ` ${norm(text)} `.includes(` ${p} `);

/** Page evidence: the business name in the title / site name / h1 / copyright line (a body mention can be a list or blog). */
export function headingMatchesName(headings: string, name: string): boolean {
  return phrase(headings.replace(LEGAL, " "), brandOf(name));
}

const BOROUGHS = ["manhattan", "brooklyn", "queens", "bronx", "staten island", "new york"];
/** Names a city is also written as in addresses. */
export function cityNames(city: string): string[] {
  const c = norm(city).replace(/ city$/, "");
  if (!c) return [];
  return BOROUGHS.includes(c) ? (c === "new york" ? ["new york", "nyc", "manhattan", "brooklyn"] : [c, "new york", "nyc"]) : [...new Set([c, norm(city)])];
}
export const mentionsCity = (text: string, city: string) => { const t = ` ${norm(text)} `; const n = cityNames(city); return !n.length || n.some(c => t.includes(` ${c} `)); };

/* ---------- Yellow Pages / Yelp search results ---------- */

// Hosts whose business pages have a known URL shape. Anything else on these hosts is a category, ad or help page.
const PROFILE_RULES: Array<[RegExp, RegExp]> = [
  [/^(www\.)?yellowpages\.com$/, /^\/[^/]+\/mip\/[^/]+/],
  [/(^|\.)yellowpages\.ca$/, /\/bus\//],
  [/(^|\.)yell\.com$/, /^\/biz\//],
  [/(^|\.)yelp\.[a-z.]+$/, /^\/biz\/[^/]+/],
  [/(^|\.)tripadvisor\.[a-z.]+$/, /_Review-/],
  [/(^|\.)manta\.com$/, /^\/c\//],
  [/(^|\.)truelocal\.com\.au$/, /^\/business\//],
  [/(^|\.)hotfrog\.[a-z.]+$/, /^\/company\//],
];
export function isBusinessPage(url: string): boolean {
  try {
    const u = new URL(url);
    for (const [host, path] of PROFILE_RULES) if (host.test(u.hostname)) return path.test(u.pathname);
    if (/(^|\.)(yellowpages|yelp|yell|manta)\./.test(u.hostname)) return /\/(biz|mip|bus|company|business|listing)/.test(u.pathname);
    if (/^(dir|help|seller|buyer|m|my)\.indiamart\.com$/.test(u.hostname) || (/indiamart|tradeindia/.test(u.hostname) && /\/(proddetail|impcat|products?|manufacturers|suppliers|city)\b/.test(u.pathname))) return false;
    return u.pathname.length > 1;
  } catch { return false; }
}

const titleCase = (s: string) => s.split("-").filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(" ");

/** Real business name from a Yellow Pages / Yelp result title; the URL slug is used when the title is cut off. Null = not one of those sites. */
export function listingName(title: string, url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const isYp = /(^|\.)yellowpages\.com$/.test(u.hostname), isYelp = /(^|\.)yelp\./.test(u.hostname);
  if (!isYp && !isYelp) return null;
  const name = title
    .replace(/\s*[-–|]\s*(The Real Yellow.*|Yelp.*|YP\.com.*|YellowPages.*|Yellow Pages.*)$/i, "")
    .replace(/\s*[-–|]\s*(Updated|CLOSED|Request a Quote|\d+ (Photos|Reviews)|Phone Number|Menu|Photos?\b).*$/i, "")
    .replace(/(\s+[-–|]\s+|,\s+)[A-Z][\w .']*,\s*[A-Z]{2}(\s+\d{5})?\b.*$/, "")
    .replace(/\s+[-–]\s+[A-Z][\w .'-]*,\s*(New York|California|Texas|Florida|[A-Z][a-z]+)\b.*$/, "")
    .trim();
  if (name.length >= 3 && !/\.\.\.|…/.test(name)) return name;
  const slug = isYp ? u.pathname.match(/\/mip\/(.+?)-\d+/)?.[1] : null;
  return slug ? titleCase(slug) : name.replace(/\s*(\.\.\.|…).*$/, "");
}

/* ---------- Clean-up of already collected rows ---------- */

const isDirectoryOnly = (r: LeadRecord) => Boolean(r.source) && !/google maps|linkedin|overture|custom|scraper/i.test(r.source || "");

/**
 * Removes contact details that came from an unproven website (rows saved before websites were verified).
 * The lead itself then has no phone or email and is dropped by the final "no contact" step.
 */
export function dropUnprovenSite(row: LeadRecord): LeadRecord {
  const name = isDirectoryOnly(row) ? listingName(row.name, row.sourceUrl || "") : null;
  const r = name && name !== row.name ? { ...row, name } : row; // old rows: "X - Brooklyn, NY 11236 - The Real Yellow ..."
  if (!isDirectoryOnly(r) || !r.website || r.siteVerified) return r;
  const mail = (r.email || "").split("@")[1] || "";
  if (domainMatchesName(r.website, r.name, r.city) || (mail && domainMatchesName(mail, r.name, r.city))) return r;
  const keepListing = r.mapsPhone && r.mapsPhone !== r.websitePhone ? r.mapsPhone : "";
  return { ...r, website: "", email: "", emailStatus: "", phone: keepListing, phone2: "", mapsPhone: keepListing, websitePhone: "", websitePhone2: "", ownerPhone: "", contactName: "", contactTitle: "", linkedinUrl: "", hasWhatsapp: "", whatsappUrl: "" };
}
