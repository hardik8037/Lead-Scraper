import fs from "node:fs";
import path from "node:path";
import type { Browser, BrowserContext } from "playwright";
import { LeadRecord } from "../types";

/**
 * Optional logged-in LinkedIn lookup, used only for the Phone field (hidden from logged-out visitors).
 * Enabled when LINKEDIN_LI_AT (the `li_at` session cookie of a spare account) is set in .env.
 * Safety: only already-accepted leads are visited, one page at a time, 4-8 s apart,
 * capped per day by LINKEDIN_DAILY_CAP (default 100). On a login/checkpoint page it stops for the run.
 * Page script is a plain string (CLAUDE.md: tsx `__name` gotcha).
 */

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const USAGE_FILE = path.resolve(process.cwd(), "storage", "linkedin-usage.json");

export const ABOUT_JS = `(function () {
  function clean(s) { return (s || "").replace(/\\s+/g, " ").trim(); }
  var out = { phone: "", website: "", about: "", loggedIn: !/authwall|login|checkpoint|signup|uas\\//.test(location.pathname) };
  out.blank = !document.body || document.body.innerText.trim().length < 50;
  var dts = document.querySelectorAll("dt");
  for (var i = 0; i < dts.length; i++) {
    var key = clean(dts[i].textContent).toLowerCase();
    var dd = dts[i].nextElementSibling;
    while (dd && dd.tagName !== "DD") dd = dd.nextElementSibling;
    if (!dd) continue;
    if (key.indexOf("phone") === 0) {
      var tel = dd.querySelector("a[href^='tel:']");
      out.phone = tel ? tel.getAttribute("href").replace(/^tel:/, "") : clean(dd.textContent);
    } else if (key.indexOf("website") === 0) {
      var a = dd.querySelector("a[href]");
      out.website = a ? a.href : clean(dd.textContent);
    }
  }
  var hs = document.querySelectorAll("h2");
  for (var j = 0; j < hs.length; j++) {
    if (/overview/i.test(hs[j].textContent) && hs[j].parentElement) {
      var p = hs[j].parentElement.querySelector("p");
      if (p) out.about = clean(p.textContent);
    }
  }
  return out;
})()`;

// Cookie that LinkedIn rejected this server run; not retried until .env has a different value (needs restart).
let rejectedCookie = "";
// One logged-in lookup at a time across all jobs: parallel use of one session gets it killed by LinkedIn.
let lock: Promise<void> = Promise.resolve();

export function linkedInLoginEnabled(): boolean {
  const v = (process.env.LINKEDIN_LI_AT || "").trim();
  return !!v && v !== rejectedCookie;
}

function dailyCap(): number {
  const n = Number(process.env.LINKEDIN_DAILY_CAP);
  return Number.isFinite(n) && n > 0 ? n : 100;
}

function readUsage(): { date: string; count: number } {
  const today = new Date().toISOString().slice(0, 10);
  try {
    const u = JSON.parse(fs.readFileSync(USAGE_FILE, "utf8"));
    if (u.date === today) return u;
  } catch { /* first run */ }
  return { date: today, count: 0 };
}

function writeUsage(u: { date: string; count: number }) {
  try { fs.writeFileSync(USAGE_FILE, JSON.stringify(u)); } catch { /* non-fatal */ }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * Fills `phone` from the LinkedIn Phone field for leads that have no LinkedIn number yet.
 * `extract` turns raw text into a validated phone (extractPhoneFromText).
 */
export function addLoggedInPhones(
  browser: Browser,
  leads: LeadRecord[],
  extract: (text: string) => string,
  isAborted: () => boolean
): Promise<void> {
  const run = lock.then(() => lookupPhones(browser, leads, extract, isAborted));
  lock = run.catch(() => {});
  return run;
}

async function lookupPhones(
  browser: Browser,
  leads: LeadRecord[],
  extract: (text: string) => string,
  isAborted: () => boolean
): Promise<void> {
  if (!linkedInLoginEnabled()) return;
  const todo = leads.filter(l => !l.phone && l.sourceUrl);
  if (!todo.length) return;

  const usage = readUsage();
  const cap = dailyCap();
  if (usage.count >= cap) {
    console.warn(`[linkedin-login] daily cap ${cap} reached; skipping Phone-field lookup`);
    return;
  }

  let ctx: BrowserContext | null = null;
  let found = 0, visited = 0;
  try {
    ctx = await browser.newContext({ userAgent: UA, locale: "en-IN", viewport: { width: 1366, height: 850 } });
    await ctx.addCookies([{
      name: "li_at",
      value: process.env.LINKEDIN_LI_AT!.trim().replace(/^"|"$/g, ""),
      domain: ".linkedin.com",
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "None",
    }]);
    await ctx.route("**/*", route => {
      const t = route.request().resourceType();
      return ["image", "font", "media"].includes(t) ? route.abort() : route.continue();
    });
    const page = await ctx.newPage();

    for (const lead of todo) {
      if (isAborted() || usage.count >= cap) break;
      const url = lead.sourceUrl!.replace(/\/+$/, "") + "/about/";
      usage.count++; visited++;
      writeUsage(usage);
      try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
        await page.waitForSelector("dt", { timeout: 10000 }).catch(() => {});
        const d: any = await page.evaluate(ABOUT_JS).catch(() => null);
        if (d && d.blank) {
          console.warn("[linkedin-login] LinkedIn returned an empty page to the logged-in session (automation blocked). Stopping lookup for this server run.");
          rejectedCookie = (process.env.LINKEDIN_LI_AT || "").trim();
          break;
        }
        if (!d || !d.loggedIn) {
          console.warn("[linkedin-login] not logged in (cookie expired or account checkpoint). Update LINKEDIN_LI_AT; stopping lookup.");
          rejectedCookie = (process.env.LINKEDIN_LI_AT || "").trim();
          break;
        }
        const phone = extract(`${d.phone || ""}`) || extract(d.about || "");
        if (phone) { lead.phone = phone; found++; }
        if (!lead.website && d.website && !/linkedin\.com/.test(d.website)) lead.website = d.website;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/TOO_MANY_REDIRECTS|authwall|checkpoint/i.test(msg)) {
          console.warn("[linkedin-login] cookie rejected by LinkedIn (redirect loop). Update LINKEDIN_LI_AT; stopping lookup.");
          rejectedCookie = (process.env.LINKEDIN_LI_AT || "").trim();
          break;
        }
        console.warn(`[linkedin-login] ${url}: ${msg.split("\n")[0]}`);
      }
      await sleep(4000 + Math.floor(Math.random() * 4000));
    }
  } finally {
    await ctx?.close().catch(() => {});
  }
  console.log(`[linkedin-login] Phone field: ${found} numbers from ${visited} pages (today ${usage.count}/${cap})`);
}
