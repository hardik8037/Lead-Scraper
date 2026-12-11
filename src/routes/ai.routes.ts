import { Express } from "express";
import { requireAuthOrApiKey } from "../middleware/requireAuthOrApiKey";
import { suggestKeywords } from "../utils/aiKeywords";
import { bestCities } from "../utils/aiCities";

export function registerAiRoutes(app: Express): void {
  // Best cities per state for the campaign keywords (New Campaign auto-select).
  app.post("/api/ai/best-cities", requireAuthOrApiKey, async (req, res) => {
    const b = req.body || {};
    const keywords: string[] = (Array.isArray(b.keywords) ? b.keywords : String(b.keywords || "").split(/[\n,]/)).map(String).slice(0, 30);
    const country = String(b.country || "").toUpperCase();
    const states: string[] = (Array.isArray(b.states) ? b.states : []).map(String).slice(0, 40);
    const count = Math.min(60, Math.max(1, Number(b.count) || 30));
    if (!country || !states.length) { res.status(400).json({ error: "country and states are required." }); return; }
    const picks: Record<string, string[]> = {};
    let ai = false;
    await Promise.all(states.map(async st => { // askAI spaces the requests itself
      const r = await bestCities(keywords, country, st, count);
      picks[st] = r.cities;
      ai = ai || r.ai;
    }));
    res.json({ picks, ai });
  });

  // AI keyword suggestions for New Campaign (country/state aware, local languages).
  app.post("/api/ai/suggest-keywords", requireAuthOrApiKey, async (req, res) => {
    const b = req.body || {};
    try {
      const out = await suggestKeywords({
        keywords: Array.isArray(b.keywords) ? b.keywords : String(b.keywords || "").split(/[\n,]/),
        country: b.country,
        states: Array.isArray(b.states) ? b.states : [],
      });
      res.json(out);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : "Failed." });
    }
  });
}
