import { LeadRecord } from "../types";
import { searchGoogleMaps, SearchOptions } from "./googleMaps";
import { mentionsCity } from "./siteMatch";
import { nameKey, similarNames } from "../storage/masterMerger";

const MAX_LOOKUPS = 10; // per search: each one opens Google Maps

/**
 * Yellow Pages and Yelp block direct reading, so their leads are only a name and a link. Looks each one up by
 * name on Google Maps; with a matching name in the same city, the lead gets the real phone, website and address.
 * Call it after the directory scraper has released its browser (the pool has only one).
 */
export async function completeFromMaps(rows: LeadRecord[], known: LeadRecord[], options: SearchOptions): Promise<LeadRecord[]> {
  const out: LeadRecord[] = [];
  let lookups = 0;
  for (const row of rows) {
    const eligible = /yelp|yell/i.test(row.source || "") && !row.phone && !row.email && !row.siteVerified;
    const alreadyHave = eligible && [...known, ...out].some(k => (k.source || "").startsWith("Google Maps") && k.city === row.city && similarNames(nameKey(k.name), nameKey(row.name)));
    if (!eligible || alreadyHave || lookups >= MAX_LOOKUPS) { out.push(row); continue; }
    lookups++;
    let hit: LeadRecord | undefined;
    try {
      const found = await searchGoogleMaps({ category: row.name, city: row.city, maxResults: 2 }, { ...options, onProgress: undefined, skipUrls: undefined });
      hit = found.find(f => similarNames(nameKey(f.name), nameKey(row.name)) && mentionsCity(f.address, row.city));
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (["CANCELLED", "PAUSED", "SKIPPED"].includes(msg)) throw e;
      lookups = MAX_LOOKUPS; // Maps is refusing: stop looking up, keep the rows as they are
    }
    out.push(hit ? { ...hit, city: row.city, source: `Google Maps + ${row.source}` } : row);
  }
  return out;
}
