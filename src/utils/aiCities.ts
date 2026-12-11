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

async function ask(keywords: string[], country: string, stateName: string, candidates: string[], count: number, key: string): Promise<string[] | null> {
  try {
    const { text } = await askAI([
      `A lead list is being built from Google Maps for these business keywords: ${keywords.join(", ")}.`,
      `Region: ${stateName}, ${country}. Choose the ${count} cities of this region where the most such businesses are, best first.`,
      "Put known hubs and markets for exactly this trade first (a town famous for that product or industry), then the big cities where these businesses are common. For everyday local services, rank by size of the local market.",
      "Skip small villages. Use only names from this list, spelled exactly as written:",
      candidates.join(", "),
      `Reply with only JSON: {"cities": [${count} city names]}`,
    ].join("\n"), { think: true });
    const canon = new Map(candidates.map(c => [c.toLowerCase(), c]));
    const j = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] || "{}");
    const names: unknown[] = Array.isArray(j.cities) ? j.cities : [];
    const list: string[] = [...new Set(names.map(c => canon.get(String(c).replace(/\*$/, "").trim().toLowerCase())).filter((c): c is string => Boolean(c)))].slice(0, count);
    if (list.length < Math.min(5, count)) return null;
    fs.writeFileSync(FILE, JSON.stringify({ ...read(), [key]: list }, null, 1));
    return list;
  } catch { return null; }
}

/** Never throws. `ai` = false means the population fallback was used. */
export async function bestCities(keywords: string[], countryCode: string, stateCode: string, count = 30): Promise<{ cities: string[]; ai: boolean }> {
  const { cities, prominent } = cityListFor(countryCode, stateCode);
  const fallback = (prominent.length ? prominent : cities).slice(0, count);
  const kws = [...new Set(keywords.map(k => k.trim().toLowerCase()).filter(Boolean))].sort();
  if (!kws.length || !aiCheckAvailable() || cities.length <= count) return { cities: fallback, ai: false };
  const key = `v5|${kws.join(",")}|${countryCode}_${stateCode}|${count}`.toUpperCase();
  const saved = read()[key];
  if (saved) return { cities: saved, ai: true };
  const stateName = State.getStateByCodeAndCountry(stateCode, countryCode)?.name || stateCode;
  const country = Country.getCountryByCode(countryCode)?.name || countryCode;
  let p = pending.get(key);
  if (!p) {
    p = ask(kws, country, stateName, cities.slice(0, 600), count, key).finally(() => pending.delete(key));
    pending.set(key, p);
  }
  const list = await p;
  if (!list) return { cities: fallback, ai: false };
  // Businesses of any kind are most numerous in the biggest cities: always keep the 12 biggest, then the AI's order.
  const big = fallback.slice(0, Math.min(12, Math.floor(count / 2)));
  const rest = list.filter(c => !big.includes(c)).slice(0, count - big.length);
  const merged = [...list.filter(c => big.includes(c) || rest.includes(c)), ...big.filter(c => !list.includes(c))];
  return { cities: [...new Set([...merged, ...fallback])].slice(0, count), ai: true };
}
