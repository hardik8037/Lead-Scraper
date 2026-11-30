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

const CITY_STOP = new Set(["central", "north", "south", "east", "west", "new", "old", "city", "district", "greater", "urban", "rural"]);

function inCity(address: string, city: string): boolean {
  if (!address || !city) return true; // no address -> cannot judge, keep
  const cityTokens = city.toLowerCase().split(/[^a-z]+/).filter(t => t.length > 2 && !CITY_STOP.has(t));
  if (!cityTokens.length) return true;
  const a = address.toLowerCase();
  return cityTokens.some(t => a.includes(t));
}

export function isKeywordAccurate(lead: LeadRecord, targetKeyword: string, city?: string): boolean {
  if (!lead || !lead.name) return false;
  if (JUNK_NAME.test(lead.name)) return false;

  // Directory leads have category = the search keyword, so it proves nothing. Only Maps has a real category.
  // LinkedIn leads carry a real industry and About text from the company page.
  const realCategory = lead.source === "Google Maps"
    ? (lead.category || "")
    : lead.source === "LinkedIn"
    ? `${lead.industry || ""} ${lead.about || ""}`
    : "";
  const text = ` ${lead.name} ${realCategory} `.toLowerCase();

  const core = tokens(targetKeyword || "");
  if (core.length) {
    const matched = core.some(tok => has(text, tok) || (SYNONYMS[tok] || []).some(s => has(text, s)));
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
