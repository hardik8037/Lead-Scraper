import { LeadRecord } from "../types";

// Words that say nothing about the business type.
const STOP = new Set([
  "24/7", "24x7", "24*7", "24", "7", "service", "services", "best", "top", "near", "me", "in", "and", "the",
  "for", "of", "company", "companies", "agency", "agencies", "provider", "providers", "solutions", "solution",
  "pvt", "ltd", "private", "limited", "online", "local", "professional", "affordable", "cheap", "emergency",
  "all", "day", "night", "hour", "hours", "india", "&",
]);

// Related terms per keyword word. A lead matches if its name/category contains
// a keyword word OR one of its related terms.
export const SYNONYMS: Record<string, string[]> = {
  roadside: ["road side", "roadside", "towing", "tow ", "tow-", "breakdown", "break down", "crane", "recovery",
    "car helpline", "bike helpline", "jump start", "jumpstart", "battery", "tyre", "tire", "puncture", "flat tyre",
    "mechanic", "mechanical", "car repair", "auto repair", "vehicle rescue"],
  assistance: ["assist", "helpline", "rescue"],
  towing: ["tow", "crane", "recovery", "breakdown", "roadside", "road side"],
  shopify: ["ecommerce", "e-commerce", "store", "web", "developer", "agency", "software", "tech", "digital", "design"],
  developer: ["software", "programmer", "coder", "tech", "web", "it "],
  doctor: ["clinic", "hospital", "healthcare", "medical", "physician", "health", "dental", "dentist"],
  dentist: ["dental", "orthodont", "teeth", "tooth"],
  jewel: ["goldsmith", "silversmith", "gold dealer", "silver dealer", "diamond dealer", "ornaments", "saraf", "zaveri"],
  gym: ["fitness"],
  salon: ["beauty parlour", "beauty parlor", "hairdresser", "barber", "spa"],
  lawyer: ["advocate", "attorney", "law firm", "legal"],
  restaurant: ["cafe", "dining", "food", "hotel", "kitchen", "bistro", "eatery"],
};

// Pages that are never businesses (media, wikis, OTT, news, generic listing pages).
const JUNK_NAME = /\b(wikipedia|wiki|imdb|tv series|web series|full episodes?|watch|streaming|justwatch|hotstar|jiohotstar|netflix|prime video|disney\+?|zee5|sonyliv|news\d*|breaking news|youtube|season \d|episode|movie|film|songs?|lyrics|cast)\b/i;

function tokens(keyword: string): string[] {
  return keyword
    .toLowerCase()
    .replace(/24\s*[\/x*]\s*7/g, " ")
    .split(/[^a-z0-9+]+/)
    .filter(t => t.length > 2 && !STOP.has(t));
}

function has(text: string, term: string): boolean {
  const t = term.trim();
  if (!t) return false;
  // word-start match so "road" does not match "roadside", but "assist" matches "assistance"
  return new RegExp(`(^|[^a-z])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(text);
}

/* ---------- spelling and word forms ---------- */

const SPELLING: Array<[RegExp, string]> = [
  [/^jewel.*/, "jewel"], [/^tyre/, "tire"], [/^centre/, "center"], [/^theatre/, "theater"], [/^fibre/, "fiber"],
  [/^colour/, "color"], [/^aluminium/, "aluminum"], [/^mould/, "mold"], [/^parlour/, "parlor"], [/^grey/, "gray"],
  [/^licen[cs]e/, "license"], [/^catalogue/, "catalog"], [/^organis/, "organiz"],
];
const american = (w: string) => { for (const [re, to] of SPELLING) if (re.test(w)) return w.replace(re, to); return w; };
/** Common start of a word's forms: jewellery/jewelry/jeweller -> jewel, plumber/plumbing -> plumb, tyres -> tire. */
function root(word: string): string {
  let w = american(word.toLowerCase());
  if (/ies$/.test(w) && w.length > 5) w = w.slice(0, -3) + "y";
  else if (/[^s]s$/.test(w) && w.length > 4) w = w.slice(0, -1);
  if (/(graphy|grapher)$/.test(w)) return w.replace(/(y|er)$/, "");
  for (const [suffix, min] of [["ing", 4], ["er", 5], ["or", 5], ["ist", 4]] as Array<[string, number]>) {
    if (w.endsWith(suffix) && w.length - suffix.length >= min) return w.slice(0, -suffix.length);
  }
  return w;
}
const inOneSpelling = (text: string) => text.replace(/[a-z]+/g, american);

// Say what kind of outlet it is, not what it sells: "store" in "jewellery store" must not let in a clothing store.
const GENERIC = new Set(["store", "shop", "showroom", "brand", "manufacturer", "manufacturing", "maker", "designer", "design", "wholesaler",
  "wholesale", "retailer", "retail", "dealer", "merchant", "supplier", "distributor", "exporter", "center", "centre", "expert", "specialist", "contractor",
  "consultant", "consulting", "studio", "outlet", "mall", "market", "house", "firm", "business", "office", "industry", "factory", "trader", "seller"]);
// Only narrow the main word ("gold jewellery"); ignored when a main word is left.
const QUALIFIER = new Set(["gold", "silver", "diamond", "bridal", "fashion", "imitation", "artificial", "temple", "luxury", "designer", "custom", "handmade", "antique", "organic", "kids", "men", "women", "lab", "grown", "traditional", "wedding", "premium"]);
const singular = (w: string) => (/[^s]s$/.test(w) ? w.slice(0, -1) : w);
function mainWords(words: string[]): string[] {
  const noGeneric = words.filter(w => !GENERIC.has(w) && !GENERIC.has(singular(w)));
  const main = noGeneric.filter(w => !QUALIFIER.has(w) && !QUALIFIER.has(singular(w)));
  return main.length ? main : noGeneric.length ? noGeneric : words;
}

const VAGUE = new Set(["digital", "web", "online", "social", "media", "full", "general", "home", "commercial", "residential"]);

const CITY_STOP = new Set(["central", "north", "south", "east", "west", "new", "old", "city", "district", "greater", "urban", "rural"]);

// Renamed cities: Google may show either name.
const RENAMED = [["ahmednagar", "ahmadnagar", "ahilyanagar", "ahilya nagar"], ["sambhajinagar", "aurangabad", "sambhaji nagar"], ["osmanabad", "dharashiv"],
  ["bangalore", "bengaluru"], ["gurgaon", "gurugram"], ["mysore", "mysuru"], ["mangalore", "mangaluru"], ["belgaum", "belagavi"], ["allahabad", "prayagraj"],
  ["baroda", "vadodara"], ["calicut", "kozhikode"], ["cochin", "kochi"], ["trivandrum", "thiruvananthapuram"], ["pondicherry", "puducherry"], ["nashik", "nasik"]];

function inCity(address: string, city: string): boolean {
  if (!address || !city) return true; // no address -> cannot judge, keep
  const cityTokens = city.toLowerCase().split(/[^a-z]+/).filter(t => t.length > 2 && !CITY_STOP.has(t));
  if (!cityTokens.length) return true;
  const a = address.toLowerCase();
  return cityTokens.some(t => a.includes(t) || (RENAMED.find(g => g.includes(t)) || []).some(n => a.includes(n)));
}

// Too generic to prove anything when they come from a keyword's English meaning.
const HINT_STOP = new Set(["shop", "shops", "store", "stores", "center", "centre", "place", "business", "office", "work", "works", "romanized"]);

/** `categories` = Google Maps category names that fit the keyword (from aiTerms.ts). `hint` = English meaning of a local-language or AI-suggested keyword (Maps categories are in English). */
export function isKeywordAccurate(lead: LeadRecord, targetKeyword: string, city?: string, hint?: string, categories: string[] = []): boolean {
  if (!lead || !lead.name) return false;
  if (JUNK_NAME.test(lead.name)) return false;
  if (lead.source === "Overture Maps") return true; // overture.ts already matched the category and city

  // Directory leads have category = the search keyword, so it proves nothing. Only Maps has a real category.
  // LinkedIn leads carry a real industry and About text from the company page.
  const realCategory = (lead.source || "").startsWith("Google Maps")
    ? (lead.category || "")
    : lead.source === "LinkedIn"
    ? `${lead.industry || ""} ${lead.about || ""}`
    : "";
  const text = inOneSpelling(` ${lead.name} ${realCategory} `.toLowerCase());

  const core = [...new Set([...mainWords(tokens(targetKeyword || "")), ...mainWords(tokens(hint || "").filter(t => !HINT_STOP.has(t)))])];
  const knownCategory = Boolean(realCategory) && lead.source !== "LinkedIn" && categories.some(c => c.toLowerCase() === realCategory.trim().toLowerCase());
  // Directory leads are judged by name alone, so vague words ("digital" in "Digital City Printing") are not enough.
  const strong = realCategory ? core : core.filter(t => !VAGUE.has(t));
  if (core.length && !knownCategory) {
    const matched = (strong.length ? strong : core).some(tok => has(text, tok) || has(text, root(tok)) || (SYNONYMS[tok] || SYNONYMS[root(tok)] || []).some(s => has(text, american(s))));
    if (!matched) return false;
  }

  // Address must be in the searched city (address is real only for Maps / profile leads).
  if (city && lead.address && lead.address.trim().toLowerCase() !== city.trim().toLowerCase()) {
    if (!inCity(lead.address, city)) return false;
  }
  return true;
}

// Words too vague to prove the business type on their own ("assistance", "recovery").
const WEAK_TOKENS = new Set(["assistance", "assist", "support", "help", "helpline", "care", "solutions", "repair", "maintenance", "consultant", "consulting"]);
export const AMBIGUOUS_TERMS = new Set(["break down", "recovery", "crane", "battery", "tyre", "tire", "mechanical", "assist", "helpline", "rescue", "store", "web", "tech", "design", "digital", "agency", "health", "medical", "food", "hotel"]);

/**
 * Strict topic check for long free text (LinkedIn industry + about), where the loose check
 * matches almost anything. Passes when the text has the keyword phrase, a strong keyword word,
 * a non-ambiguous related term, or hits from two different keyword words.
 */
// Whole-word match (plural "s" allowed): "tow" must not match "towards".
function hasWord(text: string, term: string): boolean {
  const t = term.trim().replace(/-$/, "");
  if (!t) return false;
  return new RegExp(`(^|[^a-z])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?($|[^a-z])`, "i").test(text);
}

export function isStrictTopicMatch(text: string, targetKeyword: string): boolean {
  const t = ` ${text} `.toLowerCase();
  const core = tokens(targetKeyword || "");
  if (!core.length) return true;
  if (core.length > 1 && hasWord(t, core.join(" "))) return true;
  let tokenHits = 0;
  for (const tok of core) {
    const strongSelf = !WEAK_TOKENS.has(tok) && hasWord(t, tok);
    const strongSyn = (SYNONYMS[tok] || []).some(s => !AMBIGUOUS_TERMS.has(s.trim()) && hasWord(t, s));
    if (strongSelf || strongSyn) return true;
    if (hasWord(t, tok) || (SYNONYMS[tok] || []).some(s => hasWord(t, s))) tokenHits++;
  }
  return tokenHits >= 2;
}
