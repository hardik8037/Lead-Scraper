import fs from "node:fs";
import path from "node:path";
import { aiCheckAvailable, askAI } from "./aiRelevance";

/**
 * Google Maps category names that fit a keyword ("gym" -> "Fitness center"), asked from the AI once per keyword
 * and kept in storage/keyword-categories.json. Only widens the relevance filter; [] when the AI is unavailable.
 */
const FILE = path.resolve(process.cwd(), "storage", "keyword-categories.json");
const read = (): Record<string, string[]> => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; } };
const pending = new Map<string, Promise<string[]>>();

async function ask(keyword: string, hint: string, key: string): Promise<string[]> {
  try {
    const { text } = await askAI([
      `Someone searches Google Maps for "${keyword}"${hint ? ` (meaning: ${hint.slice(0, 200)})` : ""} to build a list of those businesses.`,
      "List the exact English Google Maps business category names (as Google shows them, American spelling) that such businesses have.",
      "Only categories where most businesses are that kind of business. Leave out broad ones (Store, Manufacturer, Corporate office) and merely related ones. At most 12.",
      'Reply with only a JSON array, like ["Jewelry store","Jeweler"].',
    ].join("\n"), { think: true });
    const list = (JSON.parse(text.match(/\[[\s\S]*\]/)?.[0] || "[]") as unknown[]).map(c => String(c).trim()).filter(c => c.length > 2 && c.length < 60).slice(0, 12);
    if (list.length) fs.writeFileSync(FILE, JSON.stringify({ ...read(), [key]: list }, null, 1));
    return list;
  } catch { return []; }
}

/** Never throws; gives up waiting after a minute (the answer is still saved for the next search). */
export async function categoriesForKeyword(keyword: string, hint = ""): Promise<string[]> {
  const key = `${keyword}|${hint}`.toLowerCase().trim();
  const saved = read()[key];
  if (saved || !aiCheckAvailable()) return saved || [];
  let p = pending.get(key);
  if (!p) {
    p = ask(keyword, hint, key).finally(() => pending.delete(key));
    pending.set(key, p);
  }
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<string[]>(r => { timer = setTimeout(() => r([]), 60_000); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}
