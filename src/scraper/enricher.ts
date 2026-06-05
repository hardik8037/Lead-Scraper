import { BrowserContext, Page } from "playwright";
import { LeadRecord } from "../types";

const ENRICH_TIMEOUT  = Number(process.env.ENRICH_PAGE_TIMEOUT_MS ?? 10000);
const ENRICH_SETTLE   = Number(process.env.ENRICH_SETTLE_MS ?? 1500);
const GOOGLE_FALLBACK = process.env.ENABLE_GOOGLE_FALLBACK === "true";

const EMAIL_RE = /[\w.+\-]+@[\w\-]+\.[\w.]{2,}/g;
const PHONE_RE = /(?:\+?\d[\d()\-\s]{6,}\d)/g;
const EMAIL_BLACKLIST = [
  "noreply", "no-reply", "donotreply",
  "example", "test", "sample",
  ".png", ".jpg", ".gif", ".svg",
  "sentry", "wixpress", "squarespace",
];

export type EnrichmentOptions = {
  enableEmail: boolean;
  enablePhone: boolean;
};

function isValidEmail(e: string): boolean {
  const lower = e.toLowerCase();
  return !EMAIL_BLACKLIST.some(bad => lower.includes(bad));
}

function normalizePhone(v: string): string {
  const trimmed = v.replace(/\s+/g, " ").trim();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return "";
  return trimmed;
}

function extractEmailsFromText(text: string): string[] {
  const matches = text.match(EMAIL_RE) ?? [];
  return [...new Set(matches.filter(isValidEmail))];
}

function extractPhonesFromText(text: string): string[] {
  const matches = text.match(PHONE_RE) ?? [];
  return [...new Set(matches.map(normalizePhone).filter(Boolean))];
}

async function contactFromPage(page: Page): Promise<{ email: string; phone: string }> {
  const emails: string[] = [];
  const phones: string[] = [];

  try {
    const mailtos = await page.$$eval('a[href^="mailto:"]', links =>
      links.map(a => (a as HTMLAnchorElement).href.replace("mailto:", "").split("?")[0])
    );
    emails.push(...mailtos.filter(Boolean));
  } catch {}

  try {
    const tels = await page.$$eval('a[href^="tel:"]', links =>
      links.map(a => (a as HTMLAnchorElement).href.replace("tel:", "").split("?")[0])
    );
    phones.push(...tels.map(normalizePhone).filter(Boolean));
  } catch {}

  try {
    const body = await page.evaluate(() => document.body.innerText ?? "");
    emails.push(...extractEmailsFromText(body));
    phones.push(...extractPhonesFromText(body));
  } catch {}

  return {
    email: [...new Set(emails.filter(isValidEmail))][0] ?? "",
    phone: [...new Set(phones.map(normalizePhone).filter(Boolean))][0] ?? "",
  };
}

async function scrapeWebsite(ctx: BrowserContext, url: string): Promise<{ email: string; phone: string }> {
  const page = await ctx.newPage();
  try {
    const base = new URL(url).origin;
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: ENRICH_TIMEOUT });
    await page.waitForTimeout(ENRICH_SETTLE);

    let info = await contactFromPage(page);
    if (info.email || info.phone) return info;

    // Gather links from the homepage
    const pageLinks = await page.$$eval("a[href]", (links) => links.map(a => (a as HTMLAnchorElement).href)).catch(() => []);
    const uniqueLinks = [...new Set(pageLinks)].filter(link => {
      try {
        const u = new URL(link);
        if (u.origin !== base) return false;
        const path = u.pathname.toLowerCase();
        return ["contact", "about", "support", "help"].some(term => path.includes(term));
      } catch {
        return false;
      }
    });

    // Fall back to common paths if no matching links found on homepage
    const targetLinks = uniqueLinks.length > 0 
      ? uniqueLinks.slice(0, 2)
      : [`${base}/contact`, `${base}/contact-us`].map(l => l);

    for (const targetLink of targetLinks) {
      try {
        await page.goto(targetLink, { waitUntil: "domcontentloaded", timeout: 8000 });
        await page.waitForTimeout(1000);
        info = await contactFromPage(page);
        if (info.email || info.phone) return info;
      } catch {}
    }

    return { email: "", phone: "" };
  } catch {
    return { email: "", phone: "" };
  } finally {
    await page.close().catch(() => {});
  }
}

async function findWebsiteViaGoogle(ctx: BrowserContext, businessName: string, city: string): Promise<string> {
  const page = await ctx.newPage();
  try {
    const q = encodeURIComponent(`${businessName} ${city} official website contact`);
    await page.goto(`https://www.google.com/search?q=${q}`, { waitUntil: "domcontentloaded", timeout: 12000 });
    await page.waitForTimeout(2000);

    const href = await page
      .$eval('div#search a[href]:not([href^="/search"]):not([href^="https://www.google"])', a => (a as HTMLAnchorElement).href)
      .catch(() => "");

    if (!href) return "";
    if (href.includes("/url?q=")) {
      try { return new URL(href).searchParams.get("q") ?? ""; } catch { return ""; }
    }
    if (href.includes("google.com") || href.includes("youtube.com") || href.includes("facebook.com") || href.startsWith("/")) return "";
    return href;
  } catch {
    return "";
  } finally {
    await page.close().catch(() => {});
  }
}

export async function enrichRows(
  ctx: BrowserContext,
  rows: LeadRecord[],
  options: EnrichmentOptions,
  onProgress?: (done: number, total: number, enriched: number) => void,
  startIndex: number = 0,
  isPaused?: () => boolean,
  isCancelled?: () => boolean,
): Promise<LeadRecord[]> {
  const results: LeadRecord[] = [...rows];
  let enrichedCount = results.slice(0, startIndex).filter(r => r.email).length;

  for (let i = startIndex; i < rows.length; i++) {
    if (isCancelled?.() || isPaused?.()) {
      break;
    }
    const row = rows[i];
    try {
      let siteUrl = row.website;
      if (!siteUrl && GOOGLE_FALLBACK && row.name) {
        siteUrl = await findWebsiteViaGoogle(ctx, row.name, row.city);
        await new Promise(r => setTimeout(r, 3000 + Math.random() * 2000));
      }

      if (siteUrl) {
        const url = siteUrl.startsWith("http") ? siteUrl : `https://${siteUrl}`;
        const info = await scrapeWebsite(ctx, url);
        if (options.enableEmail && info.email) enrichedCount++;
        results[i] = {
          ...row,
          phone: row.phone || (options.enablePhone ? info.phone : ""),
          mapsPhone: row.mapsPhone || row.phone,
          websitePhone: options.enablePhone ? (info.phone || row.websitePhone) : row.websitePhone,
          email: options.enableEmail ? (info.email || row.email) : row.email,
          website: siteUrl || row.website,
        };
      } else {
        results[i] = { ...row, mapsPhone: row.mapsPhone || row.phone };
      }
    } catch {
      results[i] = { ...row, mapsPhone: row.mapsPhone || row.phone };
    }

    onProgress?.(i + 1, rows.length, enrichedCount);
    await new Promise(r => setTimeout(r, 800 + Math.random() * 700));
  }

  return results;
}
