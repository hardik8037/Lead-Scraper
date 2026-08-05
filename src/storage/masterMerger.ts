import { LeadRecord } from "../types";
import { formatPhoneNumber } from "../utils/phone";
import { verifyWhatsappNumber } from "../utils/whatsappVerifier";

function cleanCompanyName(name: string): string {
  if (!name) return "";
  let cleaned = name.toLowerCase().trim();
  // Remove common business entity legal suffixes
  const suffixRegex = /\b(private\s+limited|pvt\s*ltd|pvt|limited|ltd|llc|inc|incorporated|corporation|corp|co|llp|pllc|gmbh)\b\.?/gi;
  cleaned = cleaned.replace(suffixRegex, "").replace(/[^a-z0-9]/g, "").trim();
  return cleaned || name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function mergeMasterLeads(rows: LeadRecord[], countryIso?: string): LeadRecord[] {
  const map = new Map<string, LeadRecord>();

  for (const r of rows) {
    const row: LeadRecord = {
      ...r,
      phone: formatPhoneNumber(r.phone, countryIso),
      mapsPhone: formatPhoneNumber(r.mapsPhone, countryIso),
      websitePhone: formatPhoneNumber(r.websitePhone, countryIso),
    };

    const normalizedName = cleanCompanyName(row.name);
    if (!normalizedName) continue;

    const normalizedCity = (row.city || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const primaryPhone = row.phone || row.mapsPhone || row.websitePhone || "";
    const key = normalizedCity ? `${normalizedName}|${normalizedCity}` : `${normalizedName}|${primaryPhone}`;

    const wa = verifyWhatsappNumber(primaryPhone, countryIso);
    const emStatus = row.emailStatus || (row.email ? "valid" : "");

    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        ...row,
        phone: primaryPhone,
        hasWhatsapp: row.hasWhatsapp || wa.hasWhatsapp,
        whatsappUrl: row.whatsappUrl || wa.whatsappUrl,
        emailStatus: emStatus,
        source: (row.source === "scraper" ? "Google Maps" : (row.source || "Google Maps")),
        sourceUrl: row.sourceUrl || row.mapsUrl || "",
      });
      continue;
    }

    // Merge duplicate into a single highest-authority master record without losing enrichment data
    const mergedPhone = existing.phone || formatPhoneNumber(row.phone, countryIso) || primaryPhone;
    const mergedWa = verifyWhatsappNumber(mergedPhone, countryIso);

    const merged: LeadRecord = {
      name: (existing.name && existing.name.length > row.name.length) ? existing.name : row.name,
      category: existing.category || row.category,
      address: (existing.address && existing.address.length > row.address.length) ? existing.address : (row.address || existing.address),
      phone: mergedPhone,
      mapsPhone: existing.mapsPhone || formatPhoneNumber(row.mapsPhone, countryIso),
      websitePhone: existing.websitePhone || formatPhoneNumber(row.websitePhone, countryIso),
      website: existing.website || row.website,
      email: existing.email || row.email,
      emailStatus: existing.emailStatus || emStatus,
      contactName: existing.contactName || row.contactName || "",
      contactTitle: existing.contactTitle || row.contactTitle || "Business Owner",
      hasWhatsapp: existing.hasWhatsapp || row.hasWhatsapp || mergedWa.hasWhatsapp,
      whatsappUrl: existing.whatsappUrl || row.whatsappUrl || mergedWa.whatsappUrl,
      rating: existing.rating || row.rating,
      reviews: existing.reviews || row.reviews,
      mapsUrl: existing.mapsUrl || row.mapsUrl,
      sourceUrl: existing.sourceUrl || row.sourceUrl || existing.mapsUrl,
      city: existing.city || row.city,
      source: existing.source.includes(row.source) ? existing.source : `${existing.source} + ${row.source || "Web"}`,
      scrapedAt: existing.scrapedAt || row.scrapedAt,
    };

    map.set(key, merged);
  }

  return Array.from(map.values());
}
