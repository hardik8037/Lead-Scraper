import { LeadRecord } from "../types";
import { formatPhoneNumber, phoneKind } from "../utils/phone";
import { verifyWhatsappNumber } from "../utils/whatsappVerifier";

/**
 * Merges the same business found on several sources (Maps, directories, LinkedIn) into one lead.
 * Two leads are the same business when they share a phone number (not toll-free), the same
 * website domain in the same city, or a very similar name in the same city.
 */

const LEGAL = /\b(private\s+limited|pvt\.?\s*ltd|pvt|limited|ltd|llc|llp|pllc|inc|incorporated|corporation|corp|co|company|gmbh|plc|pty|sa|srl|bv)\b\.?/gi;
const SHARED_HOSTS = /(facebook|instagram|linkedin|twitter|x\.com|youtube|wa\.me|whatsapp|linktr\.ee|google\.|business\.site|sites\.google|wixsite|blogspot|wordpress\.com|justdial|indiamart|sulekha|yelp|yellowpages|clutch|goodfirms)/i;

export function nameKey(name: string): string {
  const n = (name || "").toLowerCase().replace(LEGAL, " ").replace(/[^a-z0-9À-￿]+/g, " ").trim();
  return n || (name || "").toLowerCase().trim();
}
const cityKey = (c: string) => (c || "").toLowerCase().replace(/[^a-z0-9À-￿]/g, "");

function domainOf(url: string): string {
  if (!url) return "";
  try {
    const h = new URL(url.startsWith("http") ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase();
    return SHARED_HOSTS.test(h) ? "" : h;
  } catch { return ""; }
}

export function similarNames(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const ca = a.replace(/ /g, ""), cb = b.replace(/ /g, "");
  if (Math.min(ca.length, cb.length) >= 6 && (ca.includes(cb) || cb.includes(ca))) return true;
  const ta = new Set(a.split(" ").filter(t => t.length > 1)), tb = new Set(b.split(" ").filter(t => t.length > 1));
  if (ta.size < 2 || tb.size < 2) return false;
  let inter = 0;
  ta.forEach(t => { if (tb.has(t)) inter++; });
  return inter / (ta.size + tb.size - inter) >= 0.75;
}

function phonesOf(r: LeadRecord): string[] {
  return [r.phone, r.mapsPhone, r.websitePhone, r.linkedinPhone, r.ownerPhone]
    .map(p => (p && p !== "none" ? formatPhoneNumber(p) : ""))
    .filter(p => p && phoneKind(p) === "mobile"); // shared landlines/virtual numbers can belong to many businesses
}

function keysOf(r: LeadRecord): string[] {
  const city = cityKey(r.city);
  const keys = phonesOf(r).map(p => `p:${p}`);
  const d = domainOf(r.website);
  if (d) keys.push(`w:${d}|${city}`);
  const li = (r.linkedinUrl || (/linkedin\.com\/company\//.test(r.sourceUrl || "") ? r.sourceUrl! : "")).toLowerCase().replace(/^https?:\/\/[a-z]+\.linkedin/, "linkedin").replace(/\/+$/, "");
  if (li) keys.push(`l:${li}`);
  keys.push(`n:${nameKey(r.name)}|${city}`);
  return keys;
}

const pick = (a?: string, b?: string) => (a && a.trim() ? a : b || "");
const longer = (a?: string, b?: string) => ((a || "").length >= (b || "").length ? a || "" : b || "");

function mergeTwo(a: LeadRecord, b: LeadRecord): LeadRecord {
  // Google Maps has the most reliable address, category and rating, so it leads.
  const [m, o] = b.source === "Google Maps" && a.source !== "Google Maps" ? [b, a] : [a, b];
  const others = new Set((m.otherPhones || "").split(",").concat((o.otherPhones || "").split(",")).filter(Boolean));
  const mp = formatPhoneNumber(m.mapsPhone), op = formatPhoneNumber(o.mapsPhone) || formatPhoneNumber(o.phone);
  if (op && op !== mp) others.add(op);
  const sources = new Set([...(m.source || "").split(" + "), ...(o.source || "").split(" + ")].filter(Boolean));
  return {
    ...o,
    ...m,
    name: pick(m.name, o.name),
    category: pick(m.category, o.category),
    address: m.source === "Google Maps" ? pick(m.address, o.address) : longer(m.address, o.address),
    phone: pick(m.phone, o.phone),
    mapsPhone: mp || op,
    websitePhone: pick(m.websitePhone, o.websitePhone),
    websitePhone2: pick(m.websitePhone2, o.websitePhone2),
    ownerPhone: pick(m.ownerPhone, o.ownerPhone),
    otherPhones: [...others].filter(p => p !== (mp || op)).join(",") || undefined,
    linkedinPhone: m.linkedinPhone && m.linkedinPhone !== "none" ? m.linkedinPhone : pick(o.linkedinPhone, m.linkedinPhone),
    linkedinUrl: pick(m.linkedinUrl, o.linkedinUrl) || (/linkedin\.com\/company\//.test(o.sourceUrl || "") ? o.sourceUrl : undefined),
    website: pick(m.website, o.website),
    email: pick(m.email, o.email),
    emailStatus: pick(m.emailStatus, o.emailStatus),
    contactName: pick(m.contactName, o.contactName),
    contactTitle: m.contactName ? m.contactTitle : o.contactTitle,
    rating: pick(m.rating, o.rating),
    reviews: pick(m.reviews, o.reviews),
    mapsUrl: pick(m.mapsUrl, o.mapsUrl),
    sourceUrl: pick(m.sourceUrl, o.sourceUrl),
    city: pick(m.city, o.city),
    industry: pick(m.industry, o.industry),
    companySize: pick(m.companySize, o.companySize),
    about: longer(m.about, o.about),
    source: [...sources].join(" + "),
    scrapedAt: pick(m.scrapedAt, o.scrapedAt),
  };
}

export function mergeMasterLeads(rows: LeadRecord[], countryIso?: string): LeadRecord[] {
  const out: LeadRecord[] = [];
  const byKey = new Map<string, number>();

  for (const r of rows) {
    if (!r?.name || !nameKey(r.name)) continue;
    const row: LeadRecord = {
      ...r,
      phone: formatPhoneNumber(r.phone, countryIso),
      mapsPhone: formatPhoneNumber(r.mapsPhone, countryIso),
      websitePhone: formatPhoneNumber(r.websitePhone, countryIso),
      source: r.source === "scraper" ? "Google Maps" : (r.source || "Google Maps"),
      sourceUrl: r.sourceUrl || r.mapsUrl || "",
    };

    const keys = keysOf(row);
    let idx = keys.map(k => byKey.get(k)).find(i => i !== undefined);
    if (idx === undefined) {
      const nk = nameKey(row.name), ck = cityKey(row.city);
      idx = out.findIndex(e => cityKey(e.city) === ck && similarNames(nameKey(e.name), nk));
      if (idx < 0) idx = undefined;
    }

    if (idx === undefined) {
      out.push(row);
      idx = out.length - 1;
    } else {
      out[idx] = mergeTwo(out[idx], row);
    }
    for (const k of keysOf(out[idx])) if (!byKey.has(k)) byKey.set(k, idx);
  }

  return out.map(r => {
    const wa = verifyWhatsappNumber(r.phone || r.mapsPhone || r.websitePhone, countryIso);
    return { ...r, hasWhatsapp: r.hasWhatsapp || wa.hasWhatsapp, whatsappUrl: r.whatsappUrl || wa.whatsappUrl, emailStatus: r.emailStatus || (r.email ? "valid" : "") };
  });
}
