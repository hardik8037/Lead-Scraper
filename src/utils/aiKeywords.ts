import { askAI, aiCheckAvailable } from "./aiRelevance";

/**
 * AI keyword suggestions for a campaign: related search terms people and businesses actually use
 * in the chosen country / states, in English and in the local language(s) (native script, plus the
 * romanized form where people commonly type it that way, e.g. Hindi/Gujarati in Latin letters).
 */

export type KeywordGroup = { label: string; lang: string; keywords: Array<{ text: string; hint?: string }> };

const clean = (v: unknown, n: number) => String(v ?? "").replace(/[\r\n,]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

export async function suggestKeywords(input: { keywords: string[]; country?: string; states?: string[] }): Promise<{ groups: KeywordGroup[] }> {
  if (!aiCheckAvailable()) throw new Error("Add NVIDIA_API_KEY to .env and restart the server to use keyword suggestions.");
  const seeds = input.keywords.map(k => clean(k, 80)).filter(Boolean).slice(0, 10);
  if (!seeds.length) throw new Error("Type at least one keyword first.");
  const country = clean(input.country, 60) || "India";
  const states = (input.states || []).map(s => clean(s, 60)).filter(Boolean).slice(0, 15);
  const where = states.length ? `${states.join(", ")} (${country})` : country;

  const prompt = [
    `I scrape Google Maps business listings for lead generation in ${where}.`,
    `My keywords: ${seeds.map(s => `"${s}"`).join(", ")}.`,
    "Suggest more Google Maps search terms that find the SAME kind of businesses (synonyms, sub-services, the words owners use in their business names and Maps categories).",
    "Rules:",
    `- First group: English terms as they are actually used in ${where} (local spelling and wording, e.g. "auto garage", "denting painting" in India; "body shop" in the US). 8-12 terms.`,
    `- Then one group per main local language spoken in ${where} (skip if English is the only main language). Use the regional language of the given states first (e.g. Gujarat -> Gujarati, Tamil Nadu -> Tamil, Quebec -> French, Catalonia -> Catalan and Spanish), then the national language if different. 5-10 terms each, written in the native script.`,
    "- For Indian and other languages often typed in Latin letters, also add the common romanized form as its own term (e.g. \"gadi repair\").",
    "- Give EVERY term (English too) a short English hint: what the business is, in the words of its Google Maps category (e.g. \"denting painting\" -> \"auto body shop\", \"gaadi mistri\" -> \"auto repair mechanic\").",
    "- Do not repeat my keywords. No overly broad terms (\"shop\", \"service\", \"store\"), no city names, no brand names.",
    'Reply with only JSON: {"groups":[{"label":"English","lang":"en","keywords":[{"text":"denting painting","hint":"auto body shop"}]},{"label":"Gujarati","lang":"gu","keywords":[{"text":"ગેરેજ","hint":"garage"},{"text":"gadi repair","hint":"auto repair"}]}]}',
  ].join("\n");

  const { text } = await askAI(prompt, { think: true });
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("AI returned no suggestions. Try again.");
  let parsed: any;
  try { parsed = JSON.parse(m[0]); } catch { throw new Error("AI reply could not be read. Try again."); }

  const seen = new Set(seeds.map(s => s.toLowerCase()));
  const groups: KeywordGroup[] = [];
  for (const g of Array.isArray(parsed?.groups) ? parsed.groups.slice(0, 5) : []) {
    const kws: KeywordGroup["keywords"] = [];
    for (const k of Array.isArray(g?.keywords) ? g.keywords.slice(0, 15) : []) {
      const t = clean(typeof k === "string" ? k : k?.text, 60);
      if (!t || seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      kws.push({ text: t, hint: clean(k?.hint, 40) || undefined });
    }
    if (kws.length) groups.push({ label: clean(g?.label, 30) || "Suggestions", lang: clean(g?.lang, 8) || "", keywords: kws });
  }
  if (!groups.length) throw new Error("AI returned no new keywords. Try different keywords.");
  return { groups };
}
