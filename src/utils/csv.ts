import { LeadRecord } from "../types";

const HEADERS: Array<keyof LeadRecord> = [
  "name", "category", "address", "phone", "phone2", "mapsPhone", "websitePhone", "website", "email", "emailStatus",
  "contactName", "contactTitle", "hasWhatsapp", "whatsappUrl", "rating", "reviews", "mapsUrl", "sourceUrl", "city", "source", "industry", "companySize", "linkedinPhone", "linkedinUrl", "aiCheck", "about", "scrapedAt",
];

function esc(v: string): string {
  const n = v.replace(/\r?\n/g, " ").trim();
  return /[",]/.test(n) ? `"${n.replace(/"/g, '""')}"` : n;
}

export function toCsv(rows: LeadRecord[]): string {
  return [
    HEADERS.join(","),
    ...rows.map(r => HEADERS.map(h => esc(String(r[h] ?? ""))).join(",")),
  ].join("\n");
}
