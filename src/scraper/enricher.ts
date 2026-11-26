import { BrowserContext, Page } from "playwright";
import { LeadRecord } from "../types";
import { formatPhoneNumber } from "../utils/phone";
import { isOfficialBusinessWebsite } from "./directoryScraper";

const ENRICH_TIMEOUT  = Number(process.env.ENRICH_PAGE_TIMEOUT_MS ?? 8000);
const ENRICH_SETTLE   = Number(process.env.ENRICH_SETTLE_MS ?? 1000);

const EMAIL_RE = /[\w.+\-]+@[\w\-]+\.[\w.]{2,}/gi;
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?\(?\d{2,5}\)?[\s.-]?\d{3,5}[\s.-]?\d{3,5}/g;

const EMAIL_BLACKLIST = [
  "sentry", "wix", "schema.org", "example.com", "domain.com", "test@", "no-reply", "noreply", "mailer", "daemon", "postmaster",
  "bootstrap", "webpack", "jquery", "fontawesome", "gravatar", "bug", "logger",
  "support@shopify", "info@indiamart", "info@justdial", "info@sulekha", "contact@facebook", "info@linkedin",
  "gov.in", "nic.in", "aai.ae", "@themanifest", "@clutch", "@yellowpages", "@yelp", "@airbnb", "@airindia",
  "datagemba", "aeroleads", "yalwa", "grotal", "helloindia", "clickindia", "clickedindia", "falconebiz", "ahmedabadcity.gov", "locanto", "dealerbaba", "complaintsboard", "dial4trade", "reachinbox",
  "shopify.com", "wordpress.org", "w3.org", "github.com", "cloudflare.com",
];

const SUBPAGE_TARGET_KEYWORDS = [
  "contact", "contact-us", "contactus", "about", "about-us", "team",
  "our-team", "leadership", "management", "get-in-touch", "reach-us",
  "support", "help", "impressum", "connect",
];

export type EnrichmentOptions = {
  enableEmail: boolean;
  enablePhone: boolean;
};

function isValidEmail(e: string): boolean {
  if (!e || e.length < 6 || !e.includes("@") || !e.includes(".")) return false;
  const lower = e.toLowerCase();
  return !EMAIL_BLACKLIST.some(bad => lower.includes(bad));
}

function normalizePhone(v: string): string {
  const formatted = formatPhoneNumber(v);
  if (formatted.length < 7 || formatted.length > 15) return "";
  return formatted;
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
    ).catch(() => []);
    emails.push(...mailtos.filter(isValidEmail));
  } catch {}

  try {
    const tels = await page.$$eval('a[href^="tel:"]', links =>
      links.map(a => (a as HTMLAnchorElement).href.replace("tel:", "").split("?")[0])
    ).catch(() => []);
    phones.push(...tels.map(normalizePhone).filter(Boolean));
  } catch {}

  try {
    const html = await page.content().catch(() => "");
    const body = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
    emails.push(...extractEmailsFromText(html));
    emails.push(...extractEmailsFromText(body));
    phones.push(...extractPhonesFromText(body));
  } catch {}

  // Prioritize business custom domain emails over generic gmail/yahoo fallbacks
  const uniqueEmails = [...new Set(emails.filter(isValidEmail))];
  const freeDomains = ["@gmail.", "@yahoo.", "@hotmail.", "@outlook.", "@live.", "@aol.", "@icloud."];
  uniqueEmails.sort((a, b) => {
    const isFreeA = freeDomains.some(fd => a.toLowerCase().includes(fd));
    const isFreeB = freeDomains.some(fd => b.toLowerCase().includes(fd));
    if (!isFreeA && isFreeB) return -1;
    if (isFreeA && !isFreeB) return 1;
    const prefA = /^(info|contact|hello|sales|support|admin|office|help|business)@/i.test(a) ? -1 : 1;
    const prefB = /^(info|contact|hello|sales|support|admin|office|help|business)@/i.test(b) ? -1 : 1;
    return prefA - prefB;
  });

  return {
    email: uniqueEmails[0] ?? "",
    phone: [...new Set(phones.map(normalizePhone).filter(Boolean))][0] ?? "",
  };
}

async function scrapeWebsite(ctx: BrowserContext, url: string): Promise<{ email: string; phone: string }> {
  const page = await ctx.newPage();
  try {
    const base = new URL(url).origin;
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: ENRICH_TIMEOUT }).catch(() => {});
    await page.waitForTimeout(ENRICH_SETTLE);

    let info = await contactFromPage(page);
    if (info.email && info.phone) return info;

    // Gather links from the homepage
    const pageLinks = await page.$$eval("a[href]", (links) => links.map(a => (a as HTMLAnchorElement).href)).catch(() => []);
    const uniqueSubLinks = [...new Set(pageLinks)].filter(link => {
      try {
        const u = new URL(link);
        if (u.origin !== base) return false;
        const path = u.pathname.toLowerCase();
        return SUBPAGE_TARGET_KEYWORDS.some(term => path.includes(term));
      } catch {
        return false;
      }
    });

    const fallbackPaths = [`${base}/contact`, `${base}/contact-us`, `${base}/about`, `${base}/about-us`];
    const targetLinks = [...new Set([...uniqueSubLinks, ...fallbackPaths])].slice(0, 4);

    // Parallel Sub-Page Crawler: Scan /contact, /about, /team in parallel Playwright tabs
    const subPageResults = await Promise.all(
      targetLinks.map(async subLink => {
        if (subLink === url) return { email: "", phone: "" };
        const subPage = await ctx.newPage().catch(() => null);
        if (!subPage) return { email: "", phone: "" };
        try {
          await subPage.goto(subLink, { waitUntil: "domcontentloaded", timeout: 6000 }).catch(() => {});
          await subPage.waitForTimeout(800);
          return await contactFromPage(subPage);
        } catch {
          return { email: "", phone: "" };
        } finally {
          await subPage.close().catch(() => {});
        }
      })
    );

    for (const res of subPageResults) {
      if (res.email && !info.email) info.email = res.email;
      if (res.phone && !info.phone) info.phone = res.phone;
      if (info.email && info.phone) break;
    }

    return info;
  } catch {
    return { email: "", phone: "" };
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
  isSkipRequested?: () => boolean,
): Promise<LeadRecord[]> {
  const results: LeadRecord[] = [...rows];
  let enrichedCount = results.slice(0, startIndex).filter(r => r.email).length;

  const abortWatcher = setInterval(() => {
    if (isCancelled?.() || isPaused?.() || isSkipRequested?.()) {
      ctx.close().catch(() => {});
    }
  }, 500);

  try {
    const concurrency = 5;
    for (let i = startIndex; i < rows.length; i += concurrency) {
      if (isCancelled?.()) throw new Error("CANCELLED");
      if (isPaused?.()) throw new Error("PAUSED");
      if (isSkipRequested?.()) throw new Error("SKIPPED");

      const chunk = rows.slice(i, i + concurrency);
    await Promise.all(chunk.map(async (row, idx) => {
      const realIdx = i + idx;
      try {
        let siteUrl = row.website;
        const testUrl = siteUrl ? (siteUrl.startsWith("http") ? siteUrl : `https://${siteUrl}`) : "";
        if (testUrl && isOfficialBusinessWebsite(testUrl)) {
          const scrapePromise = scrapeWebsite(ctx, testUrl);
          const timeoutPromise = new Promise<{email:string, phone:string}>((_, reject) => 
            setTimeout(() => reject(new Error("Scrape timeout")), 30000)
          );
          
          const info = await Promise.race([scrapePromise, timeoutPromise]);
          if (options.enableEmail && (info.email || row.email)) enrichedCount++;
          results[realIdx] = {
            ...row,
            phone: row.phone || (options.enablePhone ? info.phone : ""),
            mapsPhone: row.mapsPhone || row.phone,
            websitePhone: options.enablePhone ? (info.phone || row.websitePhone) : row.websitePhone,
            email: options.enableEmail ? (info.email || row.email) : row.email,
            website: siteUrl,
          };
        } else {
          if (row.email) enrichedCount++;
          results[realIdx] = { ...row, mapsPhone: row.mapsPhone || row.phone, website: isOfficialBusinessWebsite(testUrl) ? siteUrl : "" };
        }
      } catch {
        results[realIdx] = { ...row, website: isOfficialBusinessWebsite(row.website ? (row.website.startsWith("http") ? row.website : `https://${row.website}`) : "") ? row.website : "" };
      }
    }));

    const doneCount = Math.min(i + concurrency, rows.length);
      onProgress?.(doneCount, rows.length, enrichedCount);
    }

    return results;
  } catch (err) {
    if (isCancelled?.()) throw new Error("CANCELLED");
    if (isPaused?.()) throw new Error("PAUSED");
    if (isSkipRequested?.()) throw new Error("SKIPPED");
    throw err;
  } finally {
    clearInterval(abortWatcher);
  }
}
