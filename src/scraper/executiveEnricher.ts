import { BrowserContext } from "playwright";
import { LeadRecord } from "../types";

const EXECUTIVE_TITLE_PATTERNS = [
  { role: "Founder / CEO", regex: /(?:founder|ceo|chief executive officer|co-founder)/i },
  { role: "Owner / Proprietor", regex: /(?:owner|proprietor|president)/i },
  { role: "Director / MD", regex: /(?:managing director|director|executive director)/i },
  { role: "VP / Head", regex: /(?:vice president|vp|head of|lead)/i },
  { role: "Manager", regex: /(?:general manager|manager|branch manager)/i },
];

export async function enrichExecutiveDetails(
  ctx: BrowserContext,
  lead: LeadRecord
): Promise<{ contactName: string; contactTitle: string; contactEmail: string; linkedinUrl: string }> {
  let contactName = lead.contactName || "";
  let contactTitle = lead.contactTitle || "";
  let contactEmail = lead.email || "";
  let linkedinUrl = lead.sourceUrl || "";

  if (!lead.website) {
    return { contactName, contactTitle, contactEmail, linkedinUrl };
  }

  const page = await ctx.newPage().catch(() => null);
  if (!page) return { contactName, contactTitle, contactEmail, linkedinUrl };

  try {
    const url = lead.website.startsWith("http") ? lead.website : `https://${lead.website}`;
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 8000 }).catch(() => {});

    // Check homepage text and team links
    const bodyText = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
    const htmlContent = await page.content().catch(() => "");

    // Search for LinkedIn profile link on page
    const linkedinHref = await page
      .$eval('a[href*="linkedin.com/in/"], a[href*="linkedin.com/company/"]', a => (a as HTMLAnchorElement).href)
      .catch(() => "");
    if (linkedinHref) linkedinUrl = linkedinHref;

    // Scan text for executive titles
    for (const item of EXECUTIVE_TITLE_PATTERNS) {
      if (item.regex.test(bodyText) || item.regex.test(htmlContent)) {
        contactTitle = item.role;
        break;
      }
    }

    // Extract potential person name adjacent to title
    const nameMatch = bodyText.match(/(?:Founder|CEO|Owner|Director|President|Manager)\s*[:-]?\s*([A-Z][a-z]+\s+[A-Z][a-z]+)/i);
    if (nameMatch && nameMatch[1]) {
      contactName = nameMatch[1];
    }
  } catch {
  } finally {
    await page.close().catch(() => {});
  }

  return { contactName, contactTitle, contactEmail, linkedinUrl };
}
