import { chromium, Browser, BrowserContext, Page } from "playwright";
import { browserPool, IBrowserWorker, metricsCollector, ErrorCategory } from "../browser";
import { LeadRecord, SearchRequest, SearchRunProgress } from "../types";
import { formatPhoneNumber, cleanPhone, findPhonesInText, phoneKind, currentCountry } from "../utils/phone";
import { SearchOptions } from "./googleMaps";
import { discoverLinkedInCompanies } from "./linkedinScraper";
import { domainMatchesName, headingMatchesName, mentionsCity, isBusinessPage, listingName } from "./siteMatch";

// Yellow-pages style directories per country (searched with site:). Justdial/Sulekha are India-only.
const YELLOW_SITES: Record<string, string[]> = {
  IN: ["indiamart.com", "tradeindia.com"],
  US: ["yellowpages.com", "manta.com"],
  CA: ["yellowpages.ca"],
  GB: ["yell.com", "thomsonlocal.com"],
  AU: ["yellowpages.com.au", "truelocal.com.au"],
  NZ: ["yellow.co.nz"],
  AE: ["yellowpages-uae.com"],
  SG: ["yellowpages.com.sg"],
  ZA: ["yellosa.co.za"],
  DEFAULT: ["hotfrog.com", "cylex.net"],
};

/** Directory engines that make sense for a country when the user picks "all". */
export function enginesForCountry(iso: string): SourceType[] {
  return iso === "IN" ? ["yellowpages", "yelp", "clutch", "justdial"] : ["yellowpages", "yelp", "clutch"];
}

export type SourceType = "google_maps" | "yellowpages" | "yelp" | "clutch" | "justdial" | "overture" | "custom" | "all";

async function gotoWithTelemetry(page: Page, url: string, timeoutMs: number = 12000) {
  if (!url || !url.startsWith("http")) return;
  let domain = "";
  try { domain = new URL(url).hostname; } catch(e) { return; }
  
  const startMs = Date.now();
  let success = false;
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs }).catch(() => null);
    if (response && response.status() < 400) {
      success = true;
    } else {
      metricsCollector.recordError(domain, ErrorCategory.NETWORK);
    }
  } catch (e) {
    metricsCollector.recordError(domain, ErrorCategory.NETWORK);
  } finally {
    metricsCollector.recordRequest(domain, success, Date.now() - startMs);
  }
}

function cleanBusinessName(rawTitle: string): string {
  if (!rawTitle) return "";
  
  // 1. Instantly reject listicles, rankings, questions, file dumps, and blog guides ("The Best Shopify Companies...", "Is DeoDap Genuine?", "128k-tokens...", "All classifieds...")
  if (/\b((?:the\s+)?(?:\d+\s+)?(?:top[- ]?rated|top|best|leading|ultimate|complete|hire|hiring|how to|why choose|guide|list of|directory of|compare|find|reviews? of|vs|versus|pros & cons|is it genuine|is .* genuine|all classifieds|classifieds|catalog|catalogue|yellow pages|white pages))\b/i.test(rawTitle)) {
    return "";
  }
  if (rawTitle.includes("?") || rawTitle.includes(".txt") || rawTitle.includes(".pdf") || rawTitle.includes("at main") || rawTitle.includes("/o200k_")) {
    return "";
  }
  if (/\b(jobs?|hiring|careers?|vacancies|internships?|openings?|salary|apply now|freelancing jobs?)\b/i.test(rawTitle)) {
    return "";
  }

  // 2. Clean out directory suffixes, separator tags, and location qualifiers from real business brand names
  let name = rawTitle
    .replace(/\s*[\-\|–—:~]\s*(Yellow Pages|Yell|Yelp|LinkedIn|Clutch|Goodfirms|Justdial|Sulekha|IndiaMart|TradeIndia|ExportersIndia|TripAdvisor|Trustpilot|Company Profile|Overview|Reviews(?:\s*\(\d+\))?|Directory|Business Profile|In India|In USA|In UK|In Australia|In Canada|Online Bookings|Home|Official Website|Facebook|YouTube|Instagram|Profile).*$/gi, "")
    .replace(/\s*[\(\[]\s*(?:Yellow Pages|Yell|Yelp|LinkedIn|Clutch|Goodfirms|Justdial|Sulekha|IndiaMart|TradeIndia|TripAdvisor|Trustpilot|Verified|Profile|Review|ID:\s*\d+).*?[\)\]]/gi, "")
    .replace(/\s*[\-\|–—]\s*(?:Helping DTC|Services & Company Info|Shopify Plus.*|Website Design.*|Services|Contact Us.*|Home).*$/i, "")
    .replace(/\s+(?:on|at|by|in)\s+(?:Sulekha|IndiaMart|Justdial|Yellow Pages|Yelp|Clutch|Goodfirms|TradeIndia|Trustpilot|Facebook|LinkedIn|TripAdvisor)$/i, "")
    .replace(/\s+Reviews(?:\s*\(\d+\))?.*$/i, "")
    .replace(/^\d+\.\s*/, "")
    .trim();

  // 3. If after trimming, the entire name is just a portal name or spam directory ("Dealerbaba", "Grotal", "Locanto", "ClickIndia", "FalconeBiz", "ComplaintsBoard"), reject it!
  if (/^(?:Clutch|LinkedIn|Yelp|Justdial|Sulekha|YellowPages|Yellow Pages|IndiaMart|TradeIndia|ExportersIndia|Dealerbaba|Grotal|HelloIndia|Locanto|Yalwa|ClickIndia|ClickedIndia|FalconeBiz|ComplaintsBoard|Dial4Trade|Biz15|Infobal|Social101|WPFolks|Scribd|Aeroleads|DataGemba|Facebook|YouTube|Instagram|Adobe Portfolio|MetaMask|Login|Sign In|Home|Directory|Search|Results|Portfolio|Contact Us|About Us|\(0\)|N\/A|Null|The Landing Page Company)$/i.test(name)) {
    return "";
  }
  if (/\b(dealerbaba|grotal|helloindia|locanto|yalwa|clickindia|clickedindia|falconebiz|complaintsboard|dial4trade|aeroleads|datagemba|biz15|infobal|social101|wpfolks|scribd|quora|reddit|trustpilot|capterra|g2)\b/i.test(name)) {
    return "";
  }

  // 4. Universal check across ALL industries and ALL countries to reject generic service headings lacking an authentic brand name
  if (/^(?:(?:dropshipping|drop shipping|drop shipment|shopify|wordpress|wix|magento|web|website|digital|ecommerce|e-commerce|custom|software|mobile|app|it|ai[- ]powered|ai[- ]first|performance|agro|farming|typewriter|repair|lingerie|clothing|fashion|perfume|food products|valuation|tax|accounting|legal|consulting|marketing|seo|advertising|branding|social media|content)\s+(?:suppliers?|services?|dev|development|design|designer|marketing|agency|company|partner|solutions?|consultants?|experts?|manufacturers?|vendors?|shops?|stores?|producers?|contractors?|builders?|providers?|engineers?|engineering|firm|firms|advisors?|advisory|portal|platform|hub|directory|network|group|associates?))(?:\s+(?:in|near|for|company|agency|services|and|\&|in india|in ahmedabad|in surat|in vadodara|in mumbai|in delhi|in usa|in uk|in canada|in australia|in europe|in uae|llp|pvt|ltd|inc|llc|co|\-|_|\/|\.|with|by|from|at|on|online|offline|near me|2023|2024|2025|2026|list|verified|top|best|trusted|professional|affordable|cheap|custom|fast|expert|leading|premier|award winning))*$/i.test(name)) {
    return "";
  }

  if (name.length < 3) return "";
  return name;
}

function extractPhone(text: string, countryIso?: string): string {
  if (!text) return "";
  const all = findPhonesInText(text, countryIso).map(p => p.number);
  return all.find(p => phoneKind(p) === "mobile") || all.find(p => phoneKind(p) !== "tollfree") || all[0] || cleanPhone(text.trim(), countryIso);
}

function extractEmail(text: string, websiteUrl?: string): string {
  if (!text) return "";
  const matches = (text.match(/[\w.+\-]+@[\w\-]+(?:\.[\w\-]+)*\.[a-zA-Z]{2,10}\b/gi) || []).filter(e => !/\.(png|jpe?g|gif|webp|svg|css|js)$/i.test(e));
  if (!matches || matches.length === 0) return "";
  
  const badEmails = [
    "sentry", "wix", "example", "domain", "test@", "no-reply", "noreply", "mailer", "daemon",
    "support@shopify", "info@indiamart", "info@justdial", "info@sulekha", "contact@facebook", "info@linkedin",
    "gov.in", "nic.in", "aai.ae", "@themanifest", "@clutch", "@yellowpages", "@yelp", "@airbnb", "@airindia",
    "datagemba", "aeroleads", "yalwa", "grotal", "helloindia", "clickindia", "clickedindia", "falconebiz", "ahmedabadcity.gov", "locanto", "dealerbaba", "complaintsboard", "dial4trade", "reachinbox",
    "webpack", "bootstrap", "schema.org", "jquery", "fontawesome", "gravatar", "w3.org", "github.com", "cloudflare.com", "postmaster"
  ];

  const valid = [...new Set(matches)].filter(em => {
    const l = em.toLowerCase();
    return !badEmails.some(bad => l.includes(bad));
  });

  if (valid.length === 0) return "";

  const freeDomains = ["@gmail.", "@yahoo.", "@hotmail.", "@outlook.", "@live.", "@aol.", "@icloud."];
  
  let bestEmail = valid[0];
  let maxScore = -1;

  let webDomain = "";
  if (websiteUrl) {
    try { webDomain = new URL(websiteUrl).hostname.replace(/^www\./i, "").toLowerCase(); } catch {}
  }

  for (const em of valid) {
    const lower = em.toLowerCase();
    let score = 100; // Base valid email (including gmail/yahoo fallback)
    
    if (webDomain && lower.endsWith("@" + webDomain)) {
      score += 10000; // Exact official domain match!
    } else if (!freeDomains.some(fd => lower.includes(fd))) {
      score += 5000; // Custom corporate business domain email!
    }

    if (/^(info|contact|hello|sales|support|admin|office|help|business)@/i.test(lower)) {
      score += 1000; // Preferred executive / corporate inbox prefix
    }

    if (score > maxScore) {
      maxScore = score;
      bestEmail = lower;
    }
  }

  return bestEmail;
}

export function isOfficialBusinessWebsite(url: string): boolean {
  if (!url || !url.startsWith("http")) return false;
  const lurl = url.toLowerCase();
  const badDomains = [
    // 1. Social Media Networks
    "facebook.", "instagram.", "twitter.", "x.com", "tiktok.", "youtube.", "youtu.be", "pinterest.", "snapchat.", "threads.", "discord.", "tumblr.", "reddit.", "quora.",
    // 2. Directories, Manifests, Local Guides, Classifieds & Spam
    "manifest.com", "themanifest.", "indianbusinessdirectory.", "businessdirectory.", "swipez.in", "green-cubes.co", "appcosoftware.com", "ahmedabadwebsitedesign.com", "websitedevelopmentahmedabad.in", "emergedigital.co",
    "solfru.com", "dial4trade.com", "complaintsboard.com", "locanto.", "grotal.com", "yalwa.com", "helloindia.co", "scribd.com", "dealerbaba.com", "clickindia.", "clickedindia.", "falconebiz.com", "wpfolks.org", "ppc4.com", "infobal.in", "biz15.co", "social101.in", "ekaasha.com", "ahmedabadcity.gov", "datagemba.com", "reachinbox.ai", "aeroleads.com",
    // 3. Government & Huge Unrelated Portals
    "gov.in", ".gov", "airindia.", "nic.in", "irctc.", "shopify.dev",
    // 4. Lead Scraper & Email Aggregators
    "hunter.io", "skrapp.io", "contactout.com", "apollo.io", "rocketreach.", "zoominfo.", "lusha.com", "seamless.ai", "snov.io", "anymailfinder", "voila-norbert", "findthatlead.", "email-format.com", "leadiq.com", "clearbit.com", "signalhire.com", "getprospect.com", "cognism.com", "kaspr.io", "uplead.com", "adapt.io", "leadfuze.com", "slintel.com", "salesql.com", "gem.com", "email-finder.", "bracket.email",
    // 5. Agency Review, Directory & Ranking Platforms
    "designrush.com", "clutch.co", "goodfirms.co", "techbehemoths.com", "sortlist.com", "bark.com", "topdevelopers.co", "wadline.com", "agencyvista.com", "upcity.com", "softwareworld.co", "g2.com", "capterra.com", "trustpilot.com", "sitejabber.com", "mouthshut.com", "justdial.", "sulekha.", "buzinessglobe.", "businessglobe.", "indiacom.", "nearbuy.", "magicpin.", "quikr.", "olx.", "storeboard.", "brownbook.", "tuugo.", "cybo.", "hotfrog.", "fyple.", "yellowpages.", "listing", "directory", "indiamart.", "tradeindia.", "yelp.", "tripadvisor.", "yellowpages.", "yell.", "exportersindia.", "asklaila.", "superpages.", "manta.", "cylex.", "hotfrog.", "urbancompany.", "trustradius.", "getapp.", "crozdesk.",
    // 6. Job Portals & Company Registries
    "glassdoor.", "ambitionbox.", "naukri.", "indeed.", "monster.", "timesjobs.", "linkedin.", "zaubacorp.", "tofler.in", "instamart.", "companycheck.", "opencorporates.", "crunchbase.", "pitchbook.", "dnb.com", "bloomberg.", "forbes.",
    // 7. Freelance, E-commerce Platforms & Partner Directories
    "upwork.com", "fiverr.com", "freelancer.com", "toptal.com", "truelancer.com", "peopleperhour.com", "guru.com", "99designs.", "workana.", "hubstaff.",
    "shopify.com", "shopify.in", "wordpress.org", "wordpress.com", "wix.com", "weebly.com", "squarespace.com", "webflow.com", "godaddy.com", "hostinger.", "bluehost.", "bigcommerce.", "magento.com", "adobe.com", "salesforce.com", "hubspot.com", "zoho.com",
    // 8. Reference, News & Wikis
    "wikipedia.", "wiktionary.", "wikimedia.", "medium.", "stackexchange.", "stackoverflow.", "github.", "gitlab.", "npmjs.", "dev.to", "hackernews.", "techcrunch.", "ndtv.", "timesofindia.", "economictimes.", "livemint.", "moneycontrol.", "business-standard.", "thehindu.", "hindustantimes.",
    // 9. Games, Stock Graphics, Cloud, Military / Government & Spam
    "poki.com", "geometrydash.", "roblox.", "steampowered.", "flaticon.", "freepik.", "shutterstock.", "istockphoto.", "unsplash.", "pexels.", "canva.com", "webmail.", "apps.mil", "office.com", "office365.", "microsoft.", "icloud.", "apple.", "outlook.", "live.", "hotmail.", "gmail.", "googlemail.", "spotify.", "amazon.", "aws.", "azure.", "cloudflare.", "sentry.io", "vimeo.", "dailymotion.", "telegram.", "whatsapp.", "metamask.io", "linktr.ee",
    // 10. Search Engines
    "yahoo.", "bing.", "google.", "duckduckgo.", "ecosia.", "msn.", "aol.", "baidu.", "yandex.", "daum.", "naver.", "seznam.",
    // 11. URL Path block patterns
    "/search", "/login", "/account", "/find", "/partners/directory", "/reviews", "/directory", "/company/", "/profile/", "/agency/"
  ];
  return !badDomains.some(bad => lurl.includes(bad));
}

const ENGINE_DOMAINS: Record<string, string[]> = {
  yellowpages: ["indiamart.com", "tradeindia.com", "exportersindia.com", "yellowpages.", "yell.com", "yell.co", "manta.com", "thomsonlocal.com", "truelocal.com.au", "yellowpages-uae.com", "yellosa.co.za", "hotfrog.", "cylex"],
  yelp: ["yelp.", "tripadvisor."],
  clutch: ["clutch.co", "goodfirms.co", "linkedin.com/company", "zaubacorp.com"],
  justdial: ["justdial.com", "sulekha.com", "indiamart.com"],
};

// Yahoo and Bing wrap result links in redirects; return the real target URL.
function unwrapSearchUrl(url: string): string {
  if (!url) return url;
  try {
    const yahoo = url.match(/\/RU=([^/]+)\//);
    if (/yahoo\./i.test(url) && yahoo) return decodeURIComponent(yahoo[1]);
    if (/bing\.com\/ck\//i.test(url)) {
      const u = new URL(url).searchParams.get("u") || "";
      if (u.startsWith("a1")) {
        const decoded = Buffer.from(u.slice(2).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
        if (decoded.startsWith("http")) return decoded;
      }
    }
  } catch { /* keep original */ }
  return url;
}

function isValidProfileUrl(url: string, engine: SourceType): boolean {
  if (!url || !url.startsWith("http")) return false;
  const lurl = url.toLowerCase();
  if (/\/search|\/find|\/login|\/account|google\.|bing\.|yahoo\.|duckduckgo|ecosia\.|youtube|youtu\.be|instagram\.com\/explore/.test(lurl)) return false;
  const allowed = ENGINE_DOMAINS[engine];
  if (allowed && !allowed.some(d => lurl.includes(d))) return false; // drops Wikipedia, IMDb, OTT, news, blogs
  return true;
}

// Search-result titles that describe a list of businesses, not one business.
function isListingTitle(title: string, keyword: string, city: string): boolean {
  const t = title.toLowerCase();
  if (/\b(in|near|around)\s+(me|[a-z ]*\b(india|delhi|mumbai|surat|ahmedabad|bangalore|bengaluru|pune|chennai|hyderabad|kolkata|ncr)\b)/.test(t) && !/pvt|ltd|llp|\binc\b/.test(t)) return true;
  if (city && t.includes(` in ${city.toLowerCase()}`)) return true;
  if (/\b\d+\+?\s+(results|listings|companies|businesses|dealers|providers)\b/.test(t)) return true;
  const kw = keyword.toLowerCase().replace(/24\s*[\/x*]\s*7/g, "").trim();
  if (kw && t.replace(/24\s*[\/x*]\s*7/g, "").trim().startsWith(kw)) return true; // title is just the keyword
  return false;
}

function getSearchableBrandName(name: string): string {
  if (!name) return "";
  let brand = name
    .split(/[\-\|–—:~]/)[0]
    .replace(/\s*(?:\||\-|–|—|:|\(|\[|Reviews|Shopify|WordPress|Digital Marketing|Web Design).*$/im, "")
    .trim();
  return brand || name;
}

// Page scripts are plain strings (see CLAUDE.md: tsx __name gotcha).
const SITE_INFO_JS = `(function () {
  var q = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
  var og = document.querySelector('meta[property="og:site_name"]');
  var body = document.body ? document.body.innerText : "";
  var copy = (body.match(/(©|\\(c\\)|copyright)[^\\n]{0,120}/gi) || []).join(" | ");
  var ld = q('script[type="application/ld+json"]').map(function (e) { return e.textContent || ""; }).join(" ").slice(0, 20000);
  return {
    headings: [document.title, og ? og.content : "", q("h1").slice(0, 3).map(function (e) { return e.innerText; }).join(" | "), copy].join(" | "),
    text: body.slice(0, 60000) + " " + ld,
    tels: q("a[href^='tel:']").map(function (e) { return e.getAttribute("href").slice(4); }).slice(0, 10),
    mails: q("a[href^='mailto:']").map(function (e) { return e.getAttribute("href").slice(7).split("?")[0]; }).slice(0, 10),
    contact: (q("a[href*='contact']")[0] || q("a[href*='about']")[0] || {}).href || ""
  };
})()`;
type SiteInfo = { headings: string; text: string; tels: string[]; mails: string[]; contact: string };

async function readSite(page: Page, url: string): Promise<SiteInfo | null> {
  let ok = false;
  try { const r = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 9000 }); ok = Boolean(r && r.status() < 400); } catch { /* unreachable */ }
  if (!ok) return null;
  await page.waitForTimeout(700);
  return (await page.evaluate(SITE_INFO_JS).catch(() => null)) as SiteInfo | null;
}

/** Reads home + contact page. With `prove`, returns null unless the site shows this business's name and its city. */
async function readBusinessSite(page: Page, url: string, lead: LeadRecord, prove: boolean): Promise<{ phone: string; email: string } | null> {
  const home = await readSite(page, url);
  if (!home) return null;
  if (prove && !domainMatchesName(page.url(), lead.name, lead.city) && !headingMatchesName(home.headings, lead.name)) return null;
  const sameHost = home.contact && new URL(home.contact).hostname === new URL(page.url()).hostname;
  const contact = sameHost ? await readSite(page, home.contact) : null;
  const pages = [contact, home].filter(Boolean) as SiteInfo[];
  if (prove && !mentionsCity(pages.map(p => p.text).join(" "), lead.city)) return null; // same name, other city
  let phone = "", email = "";
  for (const p of pages) {
    if (!phone) phone = p.tels.map(t => { try { return cleanPhone(decodeURIComponent(t)); } catch { return cleanPhone(t); } }).find(Boolean) || extractPhone(p.text.slice(0, 20000));
    if (!email) email = extractEmail(p.mails.join(" "), url) || extractEmail(p.text.slice(0, 60000), url);
  }
  return { phone, email };
}

export async function deepEnrichLeadContact(ctx: BrowserContext, lead: LeadRecord): Promise<LeadRecord> {
  const listed = lead.website && isOfficialBusinessWebsite(lead.website) ? lead.website : ""; // given by the directory itself
  if (lead.phone && lead.email && listed) return { ...lead, siteVerified: true };

  let website = listed;
  let site: { phone: string; email: string } | null = null;
  const page = await ctx.newPage();
  try {
    await page.route("**/*", route => {
      if (["image", "media", "font", "stylesheet"].includes(route.request().resourceType())) route.abort().catch(() => {});
      else route.continue().catch(() => {});
    });
    if (listed) {
      site = await readBusinessSite(page, listed, lead, false);
    } else {
      const q = encodeURIComponent(`${getSearchableBrandName(lead.name)} ${lead.city}`);
      for (const sUrl of [`https://search.yahoo.com/search?p=${q}`, `https://www.bing.com/search?q=${q}`]) {
        const host = new URL(sUrl).hostname;
        if ((refused.get(host) || 0) > Date.now()) continue;
        const res = await page.goto(sUrl, { waitUntil: "domcontentloaded", timeout: 8000 }).catch(() => null);
        if (res && res.status() >= 400) { refused.set(host, Date.now() + 30 * 60_000); continue; }
        await page.waitForTimeout(800);
        const hrefs = (await page.evaluate(`Array.prototype.slice.call(document.querySelectorAll(".algo h3 a, .algo .compTitle a, li.b_algo h2 a")).map(function (e) { return e.href; })`).catch(() => [])) as string[];
        const found = [...new Set(hrefs.map(h => unwrapSearchUrl(h).split("#")[0]))].filter(isOfficialBusinessWebsite);
        if (!found.length) continue;
        // Sites carrying the business's own name first; at most 3 are opened, and one is used only with proof.
        const ranked = found.sort((x, y) => Number(domainMatchesName(y, lead.name, lead.city)) - Number(domainMatchesName(x, lead.name, lead.city)));
        for (const cand of ranked.slice(0, 3)) {
          site = await readBusinessSite(page, cand, lead, true);
          if (site) { website = cand; break; }
        }
        break;
      }
    }
  } catch { /* keep what we have */ } finally {
    await page.close().catch(() => {});
  }

  // `phone`/`mapsPhone` from the listing stay as they are; a number read on the site is only a website number
  // (rankLeadPhones picks the main phone at the end; storing it twice made one number look like two sources).
  const sitePhone = site?.phone || "";
  return {
    ...lead,
    websitePhone: lead.websitePhone || (sitePhone !== lead.phone ? sitePhone : ""),
    website,
    siteVerified: Boolean(website) || undefined,
    email: lead.email || site?.email || "",
  };
}

// Sites that refused automated access (403/429): left alone for 6 hours instead of being retried on every search.
const refused = new Map<string, number>();
async function openListing(page: Page, url: string, label: string, onError?: (m: string, u?: string) => void): Promise<boolean> {
  const host = new URL(url).hostname;
  if ((refused.get(host) || 0) > Date.now()) return false;
  const start = Date.now();
  const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 12000 }).catch(() => null);
  metricsCollector.recordRequest(host, Boolean(res && res.status() < 400), Date.now() - start);
  if (res && [401, 403, 429, 503].includes(res.status())) {
    refused.set(host, Date.now() + 6 * 3600_000);
    onError?.(`${label} refused automated access (HTTP ${res.status()}). Using search results only for the next 6 hours, so expect few ${label} leads.`, url);
    return false;
  }
  return Boolean(res && res.status() < 400);
}

async function scrapeWebIndexDiscovery(
  page: Page,
  engine: SourceType,
  request: SearchRequest,
  sourceDisplayName: string,
  existingNames: Set<string>,
  maxTarget: number,
  options?: SearchOptions
): Promise<LeadRecord[]> {
  const discovered: LeadRecord[] = [];
  const queries: string[] = [];
  const cat = request.category
    .replace(/24\s*[\/x*]\s*7/gi, " ")
    .replace(/\b(best|top|services?|near me|company|companies|agency|agencies)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim() || request.category.trim();
  const city = request.city.trim();

  const iso = currentCountry();
  if (engine === "yellowpages") {
    for (const site of YELLOW_SITES[iso] || YELLOW_SITES.DEFAULT) queries.push(`${cat} ${city} site:${site}`);
  } else if (engine === "yelp") {
    if (iso !== "IN") queries.push(`${cat} ${city} site:yelp.com`);
    // TripAdvisor only lists hospitality businesses.
    if (/restaurant|cafe|coffee|hotel|resort|hostel|food|bar\b|pub\b|bakery|travel|tour|attraction|spa\b|guest house/i.test(request.category)) queries.push(`${cat} ${city} site:${iso === "IN" ? "tripadvisor.in" : "tripadvisor.com"}`);
  } else if (engine === "clutch") {
    // Clutch/GoodFirms only list B2B agencies; for local services, search LinkedIn company pages only.
    const isB2B = /software|\bit\b|web|app|digital|marketing|seo|design|develop|agency|consult|tech|cloud|data|ai\b|advertis|branding|media|saas|ecommerce|e-commerce|staffing|recruit|outsourc|bpo|accounting|legal|law firm/i.test(request.category);
    if (isB2B) {
      queries.push(`${cat} ${city} site:clutch.co`);
      queries.push(`${cat} ${city} site:goodfirms.co`);
    }
    // LinkedIn is handled by discoverLinkedInCompanies (linkedinScraper.ts).
  } else if (engine === "justdial" && iso === "IN") {
    queries.push(`${cat} ${city} site:justdial.com`);
    queries.push(`${cat} ${city} site:sulekha.com`);
  }

  for (const query of queries) {
    if (options?.isCancelled?.()) throw new Error("CANCELLED");
    if (options?.isPaused?.()) throw new Error("PAUSED");
    if (options?.isSkipped?.()) throw new Error("SKIPPED");
    if (discovered.length >= maxTarget) break;

    for (let pageNum = 0; pageNum < 5; pageNum++) {
      if (discovered.length >= maxTarget) break;
      const yahooOffset = pageNum * 10 + 1;
      const ecosiaOffset = pageNum * 10 + 1;

      const searchUrls = [
        `https://search.yahoo.com/search?p=${encodeURIComponent(query)}&b=${yahooOffset}`,
        `https://www.ecosia.org/search?q=${encodeURIComponent(query)}&first=${ecosiaOffset}`,
        `https://www.bing.com/search?q=${encodeURIComponent(query)}&first=${ecosiaOffset}`
      ];

      for (const sUrl of searchUrls) {
        if (options?.isCancelled?.()) throw new Error("CANCELLED");
        if (options?.isPaused?.()) throw new Error("PAUSED");
        if (options?.isSkipped?.()) throw new Error("SKIPPED");
        if (discovered.length >= maxTarget) break;
        const engineHost = new URL(sUrl).hostname;
        if ((refused.get(engineHost) || 0) > Date.now()) continue;
        const sRes = await page.goto(sUrl, { waitUntil: "domcontentloaded", timeout: 10000 }).catch(() => null);
        if (sRes && sRes.status() >= 400) {
          // The search engine is refusing us: leave it alone for 30 minutes instead of retrying every page.
          refused.set(engineHost, Date.now() + 30 * 60_000);
          console.warn(`[directory:${engine}] ${engineHost} refused (HTTP ${sRes.status()}), not used for 30 minutes`);
          continue;
        }
        await page.waitForTimeout(1000);

        const items = await page.$$eval(
          ".algo, div[class*='s-item'], li.s-item, li.b_algo, div.result, .web-result, div.g, article",
          (elements: Element[]) =>
            elements.map(el => {
              const anchor = el.querySelector("h3 a, h2 a, a[href*='http'], .result__title a") as HTMLAnchorElement;
              const title = el.querySelector("h3, h2, .result__title, a.result__a")?.textContent?.trim() || "";
              const snippet = el.querySelector("div.compText, .result__snippet, .b_caption, p, .VwiC3b, span[class*='snippet'], span")?.textContent?.trim() || "";
              return {
                title,
                url: anchor ? anchor.href : "",
                snippet,
              };
            })
        ).catch(() => []);

        if (items.length === 0) {
          const bodyText = (await page.textContent("body").catch(() => "")) || "";
          const blocked = /captcha|unusual traffic|are you a robot|verify you are human|access denied/i.test(bodyText);
          if (blocked) refused.set(engineHost, Date.now() + 30 * 60_000);
          console.warn(`[directory:${engine}] ${blocked ? "BLOCKED" : "no results"} on ${new URL(sUrl).hostname} for "${query}" (page ${pageNum + 1})`);
          continue;
        }

        for (const item of items) {
          item.url = unwrapSearchUrl(item.url);
          if (!item.url || !isValidProfileUrl(item.url, engine)) continue;
          if ((engine === "yellowpages" || engine === "yelp") && !isBusinessPage(item.url)) continue; // category, ad or help page
          const fromListing = listingName(item.title, item.url); // Yellow Pages / Yelp business page: name without "- Brooklyn, NY 11236 - The Real Yellow ..."
          if (fromListing !== null) {
            if (!mentionsCity(`${item.title} ${decodeURIComponent(item.url)}`, request.city)) continue; // another city
          } else if (isListingTitle(item.title, request.category, request.city)) continue;
          const cleanName = fromListing ?? cleanBusinessName(item.title);
          if (!cleanName || cleanName.length < 3 || existingNames.has(cleanName.toLowerCase())) continue;

          existingNames.add(cleanName.toLowerCase());
          const phone = "";
          const email = "";

          const contactTitle = "";
          let sourceName = sourceDisplayName;
          const lowerUrl = item.url.toLowerCase();
          if (engine === "clutch") {
            sourceName = lowerUrl.includes("linkedin.com") ? "LinkedIn / Clutch B2B" : "Clutch B2B Network";
          } else if (engine === "yellowpages") {
            sourceName = lowerUrl.includes("indiamart") ? "IndiaMart / YellowPages" : lowerUrl.includes("yell.com") ? "Yell UK / YellowPages" : "YellowPages & Trade Directory";
          } else if (engine === "yelp") {
            sourceName = "Yelp / Review Network";
          } else if (engine === "justdial") {
            sourceName = "Justdial / Local Directory";
          }

          discovered.push({
            name: cleanName,
            category: request.category,
            address: "",
            phone: phone || "",
            mapsPhone: phone || "",
            websitePhone: "",
            website: "",
            email: email || "",
            contactName: "",
            contactTitle,
            rating: "",
            reviews: "",
            mapsUrl: item.url,
            sourceUrl: item.url,
            city: request.city,
            source: sourceName,
            scrapedAt: new Date().toISOString(),
          });
        }
      }
    }
  }

  return discovered;
}

export async function searchDirectorySource(
  sources: SourceType[],
  request: SearchRequest,
  options?: {
    onProgress?: (p: SearchRunProgress) => void;
    isPaused?: () => boolean;
    isSkipped?: () => boolean;
    isCancelled?: () => boolean;
    onError?: (message: string, url?: string) => void;
    proxySeed?: string;
  },
  customUrl?: string
): Promise<LeadRecord[]> {
  if (sources.length === 1 && sources[0] === "google_maps") {
    return []; // Handled directly by Google Maps engine in job.service.ts
  }

  if (options?.isCancelled?.()) throw new Error("CANCELLED");
  if (options?.isPaused?.()) throw new Error("PAUSED");
  if (options?.isSkipped?.()) throw new Error("SKIPPED");

  const enginesToRun: SourceType[] = sources.includes("all")
    ? enginesForCountry(currentCountry())
    : sources.filter(s => s !== "google_maps");

  const allCollectedLeads: LeadRecord[] = [];
  const existingNames = new Set<string>();
  const targetPerEngine = Math.max(35, Math.ceil((request.maxResults || 150) / enginesToRun.length));

  let worker: IBrowserWorker | null = null;
  let browser: Browser | null = null;
  let ctx: BrowserContext | null = null;
  let abortWatcher: NodeJS.Timeout | undefined;

  try {
    worker = await browserPool.acquire("directories");
    browser = worker.browser;
    ctx = await browser.newContext({
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
      viewport: { width: 1280, height: 800 },
      locale: "en-US",
    });
    metricsCollector.attachNetworkTracker(ctx);
    
    abortWatcher = setInterval(() => {
      if (options?.isCancelled?.() || options?.isPaused?.() || options?.isSkipped?.()) {
        ctx?.close().catch(() => {});
      }
    }, 500);

    const page = await ctx.newPage();

    for (const currentEngine of enginesToRun) {
      if (options?.isCancelled?.()) throw new Error("CANCELLED");
      if (options?.isPaused?.()) throw new Error("PAUSED");
      if (options?.isSkipped?.()) throw new Error("SKIPPED");

      const engineDisplayName =
        currentEngine === "clutch"
          ? "LinkedIn / Clutch B2B"
          : currentEngine === "justdial"
          ? "Justdial / Sulekha"
          : currentEngine === "yellowpages"
          ? "YellowPages"
          : currentEngine === "yelp"
          ? "Yelp / TripAdvisor"
          : currentEngine === "custom"
          ? "Custom Directory"
          : "B2B Directory";

      options?.onProgress?.({
        stage: "collecting-results",
        message: `Scanning ${engineDisplayName} for real profile listings in ${request.city}...`,
        totalPlaces: request.maxResults,
        processedPlaces: allCollectedLeads.length,
        rowsCollected: allCollectedLeads.length,
        latestRows: [...allCollectedLeads],
      });

      const engineLeads: LeadRecord[] = [];

      // 1. Direct Platform Navigation
      try {
        if (currentEngine === "yellowpages" && currentCountry() === "US") {
          const url = `https://www.yellowpages.com/search?search_terms=${encodeURIComponent(request.category)}&geo_location_terms=${encodeURIComponent(request.city)}`;
          const open = await openListing(page, url, "Yellow Pages", options?.onError);
          if (open) await page.waitForTimeout(1000);
          const items = open ? ((await page.evaluate(`Array.prototype.slice.call(document.querySelectorAll(".search-results.organic .result")).map(function (c) {
            var t = function (sel) { var e = c.querySelector(sel); return e ? e.textContent.trim() : ""; };
            var h = function (sel) { var e = c.querySelector(sel); return e ? e.href : ""; };
            return { name: t(".business-name"), phone: t(".phones"), address: [t(".street-address"), t(".locality")].filter(Boolean).join(", "), website: h("a.track-visit-website"), sourceUrl: h("a.business-name") };
          })`).catch(() => [])) as Array<{ name: string; phone: string; address: string; website: string; sourceUrl: string }>) : [];

          for (const item of items) {
            const cleanName = item.name.replace(/^\d+\.\s*/, "").trim();
            if (cleanName.length < 2 || existingNames.has(cleanName.toLowerCase()) || !isBusinessPage(item.sourceUrl)) continue;
            existingNames.add(cleanName.toLowerCase());
            const profileUrl = item.sourceUrl;

            engineLeads.push({
              name: cleanName,
              category: request.category,
              address: item.address || "",
              phone: extractPhone(item.phone),
              mapsPhone: extractPhone(item.phone),
              websitePhone: "",
              website: item.website,
              email: "",
              contactName: "",
              contactTitle: "",
              rating: "",
              reviews: "",
              mapsUrl: profileUrl,
              sourceUrl: profileUrl,
              city: request.city,
              source: "YellowPages",
              scrapedAt: new Date().toISOString(),
            });
          }
        } else if (currentEngine === "yelp" && currentCountry() !== "IN") {
          const url = `https://www.yelp.com/search?find_desc=${encodeURIComponent(request.category)}&find_loc=${encodeURIComponent(request.city)}`;
          const open = await openListing(page, url, "Yelp", options?.onError);
          if (open) await page.waitForTimeout(1000);
          const items = open ? ((await page.evaluate(`Array.prototype.slice.call(document.querySelectorAll("div[data-testid='serp-ia-card']")).map(function (c) {
            var a = c.querySelector("h3 a[href*='/biz/']");
            return { name: a ? a.textContent.trim() : "", sourceUrl: a ? a.href.split("?")[0] : "" };
          })`).catch(() => [])) as Array<{ name: string; sourceUrl: string }>) : [];

          for (const item of items) {
            const cleanName = item.name.replace(/^\d+\.\s*/, "").trim();
            if (!cleanName || cleanName.length < 2 || existingNames.has(cleanName.toLowerCase())) continue;
            if (!item.sourceUrl || !item.sourceUrl.includes("/biz/")) continue;
            existingNames.add(cleanName.toLowerCase());

            engineLeads.push({
              name: cleanName,
              category: request.category,
              address: "",
              phone: "",
              mapsPhone: "",
              websitePhone: "",
              website: "",
              email: "",
              contactName: "",
              contactTitle: "",
              rating: "",
              reviews: "",
              mapsUrl: item.sourceUrl,
              sourceUrl: item.sourceUrl,
              city: request.city,
              source: "Yelp / TripAdvisor",
              scrapedAt: new Date().toISOString(),
            });
          }
        } else if (currentEngine === "clutch") {
          // Dedicated LinkedIn company discovery (Yahoo site: search + public company pages).
          if (browser) {
            try {
              const li = await discoverLinkedInCompanies(browser, request, targetPerEngine, existingNames, {
                isCancelled: options?.isCancelled,
                isPaused: options?.isPaused,
                isSkipped: options?.isSkipped,
                onFound: (_lead, total) => options?.onProgress?.({
                  stage: "collecting-results",
                  message: `Found ${total} LinkedIn companies in ${request.city}...`,
                  totalPlaces: request.maxResults,
                  processedPlaces: allCollectedLeads.length,
                  rowsCollected: allCollectedLeads.length + engineLeads.length + 1,
                  latestRows: [...allCollectedLeads, ...engineLeads, _lead],
                }),
              });
              engineLeads.push(...li);
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              if (["CANCELLED", "PAUSED", "SKIPPED"].includes(msg)) throw e;
              console.warn("[linkedin] discovery failed:", msg);
              options?.onError?.(`LinkedIn discovery failed: ${msg}`);
            }
          }
          const url = `https://clutch.co/search?q=${encodeURIComponent(request.category + " " + request.city)}`;
          await gotoWithTelemetry(page, url, 12000);
          await page.waitForTimeout(1000);
          const items = await page.$$eval(".provider-row, .company_info, li.provider-card", (cards: Element[]) =>
            cards.map(c => ({
              name: c.querySelector(".company_title, h3, a[href*='profile'], a.company_title_link")?.textContent?.trim() || "",
              website: (c.querySelector("a.website-link, a[href*='http']") as HTMLAnchorElement)?.href || "",
              sourceUrl: (c.querySelector(".company_title a, a[href*='profile']") as HTMLAnchorElement)?.href || "",
            }))
          ).catch(() => []);

          for (const item of items) {
            const cleanName = cleanBusinessName(item.name);
            if (!cleanName || cleanName.length < 2 || existingNames.has(cleanName.toLowerCase())) continue;
            existingNames.add(cleanName.toLowerCase());
            const profileUrl = item.sourceUrl || url;

            engineLeads.push({
              name: cleanName,
              category: request.category,
              address: "",
              phone: "",
              mapsPhone: "",
              websitePhone: "",
              website: item.website,
              email: "",
              contactName: "",
              contactTitle: "",
              rating: "",
              reviews: "",
              mapsUrl: profileUrl,
              sourceUrl: profileUrl,
              city: request.city,
              source: "LinkedIn / Clutch B2B",
              scrapedAt: new Date().toISOString(),
            });
          }
        } else if (currentEngine === "justdial" && currentCountry() === "IN") {
          const url = `https://www.justdial.com/${encodeURIComponent(request.city)}/${encodeURIComponent(request.category)}`;
          await gotoWithTelemetry(page, url, 12000);
          await page.waitForTimeout(1000);
          for (let s = 0; s < 3; s++) {
            await page.evaluate(() => window.scrollBy(0, 1000)).catch(() => {});
            await page.waitForTimeout(600);
          }
          const items = await page.$$eval(".resultbox, .cntanr, .j-col, .result-box, div[class*='card']", (cards: Element[]) =>
            cards.map(c => ({
              name: c.querySelector(".lng_cont_name, h2, h3, a.resultbox_title")?.textContent?.trim() || "",
              phone: c.querySelector(".contact-info, .mobilesv, p, div[class*='contact']")?.textContent?.trim() || "",
              sourceUrl: (c.querySelector("a[href*='justdial.com/'], a") as HTMLAnchorElement)?.href || "",
            }))
          ).catch(() => []);

          for (const item of items) {
            const cleanName = cleanBusinessName(item.name);
            if (!cleanName || cleanName.length < 2 || existingNames.has(cleanName.toLowerCase())) continue;
            existingNames.add(cleanName.toLowerCase());
            const profileUrl = item.sourceUrl || url;

            engineLeads.push({
              name: cleanName,
              category: request.category,
              address: "",
              phone: extractPhone(item.phone),
              mapsPhone: extractPhone(item.phone),
              websitePhone: "",
              website: "",
              email: "",
              contactName: "",
              contactTitle: "",
              rating: "",
              reviews: "",
              mapsUrl: profileUrl,
              sourceUrl: profileUrl,
              city: request.city,
              source: "Justdial / Sulekha",
              scrapedAt: new Date().toISOString(),
            });
          }
        } else if (currentEngine === "custom" && customUrl) {
          await gotoWithTelemetry(page, customUrl, 12000);
          await page.waitForTimeout(1200);
          const pageTitle = await page.title().catch(() => "Directory");
          const text = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
          const emails = text.match(/[\w.+\-]+@[\w\-]+\.[\w.]{2,}/g) || [];
          const phone = extractPhone(text);

          engineLeads.push({
            name: pageTitle.slice(0, 50),
            category: request.category,
            address: "",
            phone: phone || "",
            mapsPhone: phone || "",
            websitePhone: "",
            website: customUrl,
            email: emails[0] || "",
            contactName: "",
            contactTitle: "Directory Lead",
            rating: "",
            reviews: "",
            mapsUrl: customUrl,
            sourceUrl: customUrl,
            city: request.city,
            source: "Custom Directory",
            scrapedAt: new Date().toISOString(),
          });
        }
      } catch (e) {
        console.warn(`Direct scraping note for ${currentEngine}:`, e instanceof Error ? e.message : String(e));
      }

      // 2. Real Web Index Discovery (Multi-Page Deep Scan)
      if (engineLeads.length < targetPerEngine && currentEngine !== "custom") {
        try {
          const discovered = await scrapeWebIndexDiscovery(
            page,
            currentEngine,
            request,
            engineDisplayName,
            existingNames,
            targetPerEngine - engineLeads.length,
            options
          );
          engineLeads.push(...discovered);
        } catch (e) {
          console.warn(`Index discovery note for ${currentEngine}:`, e instanceof Error ? e.message : String(e));
        }
      }

      // 3. Deep Phone & Email Recovery Engine (Concurrent multi-tab scraping for blazing fast speed!)
      options?.onProgress?.({
        stage: "extracting-details",
        message: `Hunting for phone numbers & crawling websites concurrently for ${engineLeads.length} profiles from ${engineDisplayName}...`,
        totalPlaces: request.maxResults,
        processedPlaces: allCollectedLeads.length,
        rowsCollected: allCollectedLeads.length + engineLeads.length,
        latestRows: [...allCollectedLeads, ...engineLeads],
      });

      const CONCURRENCY = 2;
      for (let i = 0; i < engineLeads.length; i += CONCURRENCY) {
        if (options?.isCancelled?.()) throw new Error("CANCELLED");
        if (options?.isPaused?.()) throw new Error("PAUSED");
        if (options?.isSkipped?.()) throw new Error("SKIPPED");
        
        const chunk = engineLeads.slice(i, i + CONCURRENCY);
        await Promise.all(
          chunk.map(async (lead, idx) => {
            if (options?.isCancelled?.()) throw new Error("CANCELLED");
            if (options?.isPaused?.()) throw new Error("PAUSED");
            if (options?.isSkipped?.()) throw new Error("SKIPPED");
            if (!lead.phone || lead.phone.length < 6 || !lead.email || !lead.website) {
              try {
                // Micro-stagger tab launches to prevent search engine rate-limits (HTTP 429) and preserve 100% extraction quality
                await new Promise(r => setTimeout(r, idx * 250));
                if (ctx) engineLeads[i + idx] = await deepEnrichLeadContact(ctx, lead);
              } catch (err) {
                // Retain existing lead if enrichment throws
              }
            }
          })
        );
        
        // Live stream progress as chunks complete!
        options?.onProgress?.({
          stage: "extracting-details",
          message: `Enriched ${Math.min(i + CONCURRENCY, engineLeads.length)} of ${engineLeads.length} profiles from ${engineDisplayName}...`,
          totalPlaces: request.maxResults,
          processedPlaces: allCollectedLeads.length,
          rowsCollected: allCollectedLeads.length + engineLeads.length,
          latestRows: [...allCollectedLeads, ...engineLeads],
        });
      }

      allCollectedLeads.push(...engineLeads);

      options?.onProgress?.({
        stage: "collecting-results",
        message: `Completed ${engineLeads.length} genuine enriched profiles from ${engineDisplayName}.`,
        totalPlaces: request.maxResults,
        processedPlaces: allCollectedLeads.length,
        rowsCollected: allCollectedLeads.length,
        latestRows: [...engineLeads],
      });
    }
  } catch (e) {
    if (options?.isCancelled?.()) throw new Error("CANCELLED");
    if (options?.isPaused?.()) throw new Error("PAUSED");
    if (options?.isSkipped?.()) throw new Error("SKIPPED");
    
    console.error("Directory scraper error:", e);
    const msg = e instanceof Error ? e.message : String(e);
    if (msg === "CANCELLED" || msg === "PAUSED" || msg === "SKIPPED") {
      throw e;
    }
  } finally {
    if (typeof abortWatcher !== "undefined") clearInterval(abortWatcher);
    if (ctx) await ctx.close().catch(() => {});
    if (worker) worker.release();
  }

  const validLeads = allCollectedLeads.filter(r => Boolean(r?.name));
  return validLeads;
}
