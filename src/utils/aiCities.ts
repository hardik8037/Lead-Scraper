import fs from "node:fs";
import path from "node:path";
import { State, Country } from "country-state-city";
import { aiCheckAvailable, askAI } from "./aiRelevance";
import { cityListFor } from "../routes/locations.routes";

/**
 * Best cities of a state for the campaign keywords ("diamond merchant" -> Mumbai, Jalgaon, Surat...), picked by the
 * NVIDIA AI from the state's real city list and cached in storage/best-cities.json. Falls back to population order.
 */
const FILE = path.resolve(process.cwd(), "storage", "best-cities.json");
const read = (): Record<string, string[]> => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; } };
const pending = new Map<string, Promise<string[] | null>>();

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(city|town)\b/g, "").replace(/[^a-z0-9]/g, "");

async function ask(keywords: string[], country: string, stateName: string, ranked: string[], all: string[], count: number, key: string): Promise<string[] | null> {
  try {
    const { text } = await askAI([
      `A lead list is being built from Google Maps for these business keywords: ${keywords.join(", ")}.`,
      `Region: ${stateName}, ${country}. Choose the ${count} cities of this region with the MOST businesses of exactly this kind, best first.`,
      "Think about this specific trade, not just population:",
      "- towns famous for it (industry clusters, wholesale markets, manufacturing hubs, trade or tourist centres) rank high even if smaller;",
      "- big cities rank high only when this trade is common there; skip big cities where it is rare;",
      "- for everyday local services (repair, salons, clinics...) the size of the local market matters most;",
      "- skip villages, suburbs with few businesses of this kind, and places outside this region.",
      `Biggest places of the region, by population: ${ranked.join(", ")}`,
      "You may also name a smaller place not listed if it is a known hub for this trade in this region (exact official spelling).",
      `Reply with only JSON: {"cities": [${count} city names, best first]}`,
    ].filter(Boolean).join("\n"), { think: true });
    const canon = new Map<string, string>();
    for (const c of [...all].reverse()) canon.set(norm(c), c); // first (most prominent) spelling wins
    const j = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] || "{}");
    const names: unknown[] = Array.isArray(j.cities) ? j.cities : [];
    const list: string[] = [...new Set(names.map(c => canon.get(norm(String(c).replace(/\(.*\)|,.*$/g, "")))).filter((c): c is string => Boolean(c)))].slice(0, count);
    if (list.length < Math.min(8, count)) return null;
    fs.writeFileSync(FILE, JSON.stringify({ ...read(), [key]: list }, null, 1));
    return list;
  } catch { return null; }
}

/** Never throws. `ai` = false means the population fallback was used. */
export async function bestCities(keywords: string[], countryCode: string, stateCode: string, count = 35): Promise<{ cities: string[]; ai: boolean }> {
  const { cities, ranked } = cityListFor(countryCode, stateCode);
  // Population order (up to 100 per state), then the rest A-Z: enough to fill `count`.
  const fallback = [...new Set([...ranked, ...cities])].slice(0, count);
  const kws = [...new Set(keywords.map(k => k.trim().toLowerCase()).filter(Boolean))].sort();
  if (!kws.length || !aiCheckAvailable() || cities.length <= count) return { cities: fallback, ai: false };
  const key = `v6|${kws.join(",")}|${countryCode}_${stateCode}|${count}`.toUpperCase();
  const saved = read()[key];
  if (saved) return { cities: [...new Set([...saved, ...fallback])].slice(0, count), ai: true };
  const stateName = State.getStateByCodeAndCountry(stateCode, countryCode)?.name || stateCode;
  const country = Country.getCountryByCode(countryCode)?.name || countryCode;
  let p = pending.get(key);
  if (!p) {
    p = ask(kws, country, stateName, ranked.slice(0, 120), cities, count, key).finally(() => pending.delete(key));
    pending.set(key, p);
  }
  const list = await p;
  if (!list) return { cities: fallback, ai: false };
  // The AI's order; topped up with the biggest cities if it named fewer than `count` real places.
  return { cities: [...new Set([...list, ...fallback])].slice(0, count), ai: true };
}
