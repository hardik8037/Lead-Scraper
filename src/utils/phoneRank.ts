import { LeadRecord } from "../types";
import { formatPhoneNumber, phoneKind } from "./phone";

/**
 * Picks `phone` (best number for WhatsApp outreach, owner first) and `phone2` (backup)
 * from every number a lead has from every source. No labels are exported.
 * Order of trust: owner number on the site > LinkedIn Phone field > website best number >
 * Maps / directory listing. Mobiles beat landlines, toll-free comes last, and a number
 * found on two or more sources gets a big boost.
 */
export function rankLeadPhones(row: LeadRecord): LeadRecord {
  const found = new Map<string, { w: number; srcs: Set<string> }>();
  const put = (raw: string | undefined, w: number, src: string | null) => {
    if (!raw || raw === "none") return;
    const n = formatPhoneNumber(raw);
    if (!n) return;
    const e = found.get(n);
    if (!e) { found.set(n, { w, srcs: new Set(src ? [src] : []) }); return; }
    e.w = Math.max(e.w, w);
    if (src) e.srcs.add(src);
  };

  put(row.ownerPhone, 100, "site");
  put(row.linkedinPhone, 60, "linkedin");
  put(row.websitePhone, 50, "site");
  put(row.mapsPhone, 45, "listing:" + (row.source || "").split(" + ")[0]);
  for (const o of (row.otherPhones || "").split(",")) put(o, 45, "listing:" + o);
  put(row.websitePhone2, 20, "site");
  // Already-chosen numbers: kept as candidates, but they are not a new source.
  put(row.phone, 30, null);
  put(row.phone2, 15, null);

  const score = (n: string, e: { w: number; srcs: Set<string> }) => {
    const kind = phoneKind(n);
    return e.w
      + (kind === "mobile" ? 30 : kind === "tollfree" ? -100 : kind === "unknown" ? -5 : 0)
      + Math.max(0, e.srcs.size - 1) * 40;
  };
  const ranked = [...found.entries()].map(([n, e]) => ({ n, s: score(n, e) })).sort((a, b) => b.s - a.s);
  return { ...row, phone: ranked[0]?.n || "", phone2: ranked[1]?.n || "" };
}
