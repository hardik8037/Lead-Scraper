import { chromium, Browser, BrowserContext, Page } from "playwright";
import { browserPool, IBrowserWorker, metricsCollector, ErrorCategory } from "../browser";
import { LeadRecord, SearchRequest, SearchRunProgress } from "../types";
import { formatPhoneNumber, cleanPhone } from "../utils/phone";
import { SearchOptions } from "./googleMaps";
import { discoverLinkedInCompanies } from "./linkedinScraper";

export type SourceType = "google_maps" | "yellowpages" | "yelp" | "clutch" | "justdial" | "custom" | "all";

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
  const matches = text.match(/(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{4,5}/g) || [];
  for (const m of matches) {
    const p = cleanPhone(m, countryIso);
    if (p) return p;
  }
  return "";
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

function selectBestOfficialWebsite(hrefs: string[], businessName: string): string {
  const valid = hrefs
    .map(h => h.split("#")[0].split("?")[0].trim())
    .filter(h => isOfficialBusinessWebsite(h));
  if (valid.length === 0) return "";

  const stopWords = ["pvt", "ltd", "llp", "llc", "inc", "company", "agency", "partner", "premier", "services", "solutions", "technolabs", "infotech", "technologies", "software", "developers", "digital", "marketing", "ecommerce", "wordpress", "shopify", "and", "the", "for", "near", "ahmedabad", "india"];
  const nameTokens = businessName
    .toLowerCase()
    .replace(/[^a-z0-9]/g, " ")
    .split(/\s+/)
    .filter(t => t.length >= 3 && !stopWords.includes(t));

  let bestUrl = valid[0];
  let maxScore = -1;

  for (let idx = 0; idx < valid.length; idx++) {
    const u = valid[idx].toLowerCase();
    let score = (valid.length - idx); // Prioritize higher organic rank
    for (const token of nameTokens) {
      if (u.includes(token)) {
        score += 500;
      }
    }
    if (score > maxScore) {
      maxScore = score;
      bestUrl = valid[idx];
    }
  }

  return bestUrl || "";
}

const ENGINE_DOMAINS: Record<string, string[]> = {
  yellowpages: ["indiamart.com", "tradeindia.com", "exportersindia.com", "yellowpages.", "yell.com"],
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

async function deepEnrichLeadContact(ctx: BrowserContext, lead: LeadRecord): Promise<LeadRecord> {
  if (lead.phone && lead.phone.length > 6 && lead.email && lead.website && isOfficialBusinessWebsite(lead.website)) return lead;

  let foundPhone = lead.phone || "";
  let foundEmail = lead.email || "";
  let foundWebsite = (lead.website && isOfficialBusinessWebsite(lead.website)) ? lead.website : "";

    const page = await ctx.newPage();
    await page.route("**/*", route => {
      const type = route.request().resourceType();
      if (["image", "media", "font", "stylesheet"].includes(type)) {
        route.abort().catch(() => {});
      } else {
        route.continue().catch(() => {});
      }
    });

    try {
      const cleanBrand = getSearchableBrandName(lead.name);
      const query = `${cleanBrand} ${lead.city} official website contact phone email`;
      const searchUrls = [
        `https://search.yahoo.com/search?p=${encodeURIComponent(query)}`,
        `https://www.bing.com/search?q=${encodeURIComponent(query)}`,
        `https://www.ecosia.org/search?q=${encodeURIComponent(query)}`
      ];

      for (const sUrl of searchUrls) {
        if (foundWebsite) break;
    try {
      await gotoWithTelemetry(page, sUrl, 8000);
      await page.waitForTimeout(800);

      const pageText = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
      // Phone/email on a search results page usually belong to ads or other businesses: only find the website here.
      void pageText;
      if (!foundWebsite) {
        const hrefs = await page.$$eval(
          "h2 a[href^='http'], h3 a[href^='http'], div[class*='result'] a[href^='http'], div[class*='algo'] a[href^='http'], div[class*='title'] a[href^='http'], li a[href^='http'], .algo a[href^='http'], .b_algo a[href^='http']",
          links => links.map(l => (l as HTMLAnchorElement).href)
        ).catch(() => []);

        const selected = selectBestOfficialWebsite(hrefs, lead.name);
        if (selected) {
          foundWebsite = selected;
        }
      }
    } catch (e) {
      // Continue to next engine if timeout
    }
  }

  // Crawl official website (both Homepage AND Contact/About page) for numbers and emails!
  if (foundWebsite && (!foundPhone || !foundEmail)) {
    try {
      await gotoWithTelemetry(page, foundWebsite, 8000);
      await page.waitForTimeout(1000);
      const siteText = await page.evaluate(() => document.body?.innerText || "").catch(() => "");

      if (!foundPhone) {
        const telHref = await page.$eval("a[href^='tel:']", (el: Element) => (el as HTMLAnchorElement).href).catch(() => "");
        if (telHref) {
          foundPhone = cleanPhone(telHref.replace(/^tel:\s*/i, "")) || foundPhone;
        } else {
          const phoneMatches = siteText.match(/(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{4,5}/g);
          if (phoneMatches) {
            for (const match of phoneMatches) {
              const digits = match.replace(/\D/g, "");
              const ok = cleanPhone(match.trim());
              if (ok) { foundPhone = ok; break; }
            }
          }
        }
      }

      if (!foundEmail) {
        const mailHref = await page.$eval("a[href^='mailto:']", (el: Element) => (el as HTMLAnchorElement).href).catch(() => "");
        if (mailHref) {
          foundEmail = mailHref.replace(/^mailto:\s*/i, "").split("?")[0].trim().toLowerCase();
        } else {
          const em = extractEmail(siteText, foundWebsite);
          if (em) foundEmail = em;
        }
      }

      // If home page did not yield phone or email, automatically check Contact Us / About subpage!
      if (!foundPhone || !foundEmail) {
        try {
          const contactHref = await page.$eval(
            "a[href*='contact'], a[href*='about'], a[href*='reach'], a[href*='support'], a[href*='touch']",
            (el: Element) => (el as HTMLAnchorElement).href
          ).catch(() => "");

          const targetUrl = contactHref || (new URL(foundWebsite).origin + "/contact");
          await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 7000 }).catch(() => {});
          await page.waitForTimeout(800);

          const contactText = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
          if (!foundPhone) {
            const telHref2 = await page.$eval("a[href^='tel:']", (el: Element) => (el as HTMLAnchorElement).href).catch(() => "");
            if (telHref2) {
              foundPhone = cleanPhone(telHref2.replace(/^tel:\s*/i, "")) || foundPhone;
            } else {
              const matches2 = contactText.match(/(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{4,5}/g);
              if (matches2) {
                for (const match of matches2) {
                  const digits = match.replace(/\D/g, "");
                  const ok = cleanPhone(match.trim());
                  if (ok) { foundPhone = ok; break; }
                }
              }
            }
          }

          if (!foundEmail) {
            const mailHref2 = await page.$eval("a[href^='mailto:']", (el: Element) => (el as HTMLAnchorElement).href).catch(() => "");
            if (mailHref2) {
              foundEmail = mailHref2.replace(/^mailto:\s*/i, "").split("?")[0].trim().toLowerCase();
            } else {
              const em2 = extractEmail(contactText, foundWebsite);
              if (em2) foundEmail = em2;
            }
          }
        } catch (e) {
          // Ignore sub-page timeout
        }
      }
    } catch (e) {
      // Ignore website timeout
    }
  }
  } catch (e) {
    // Ignore outer errors
  } finally {
    await page.close().catch(() => {});
  }

  // A number from the LinkedIn About/Phone field has priority over website numbers.
  const linkedinPhone = lead.source === "LinkedIn" ? (lead.phone || "") : "";
  return {
    ...lead,
    // Toll-free numbers are never the main contact: leave empty so the website enricher picks the main number.
    phone: linkedinPhone || (/^(91)?(1800|1860)\d{6,7}$/.test(foundPhone) ? "" : foundPhone) || lead.phone || "",
    mapsPhone: linkedinPhone ? (lead.mapsPhone || "") : (foundPhone || lead.mapsPhone || ""),
    websitePhone: (foundPhone !== linkedinPhone ? foundPhone : "") || lead.websitePhone || "",
    website: foundWebsite,
    email: foundEmail || lead.email || ""
  };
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

  if (engine === "yellowpages") {
    queries.push(`${cat} ${city} site:indiamart.com`);
    queries.push(`${cat} ${city} site:tradeindia.com`);
  } else if (engine === "yelp") {
    queries.push(`${cat} ${city} site:yelp.com`);
    queries.push(`${cat} ${city} site:tripadvisor.com`);
  } else if (engine === "clutch") {
    // Clutch/GoodFirms only list B2B agencies; for local services, search LinkedIn company pages only.
    const isB2B = /software|\bit\b|web|app|digital|marketing|seo|design|develop|agency|consult|tech|cloud|data|ai\b|advertis|branding|media|saas|ecommerce|e-commerce|staffing|recruit|outsourc|bpo|accounting|legal|law firm/i.test(request.category);
    if (isB2B) {
      queries.push(`${cat} ${city} site:clutch.co`);
      queries.push(`${cat} ${city} site:goodfirms.co`);
    }
    // LinkedIn is handled by discoverLinkedInCompanies (linkedinScraper.ts).
  } else if (engine === "justdial") {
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
        await page.goto(sUrl, { waitUntil: "domcontentloaded", timeout: 10000 }).catch(() => {});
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
          console.warn(`[directory:${engine}] ${blocked ? "BLOCKED" : "no results"} on ${new URL(sUrl).hostname} for "${query}" (page ${pageNum + 1})`);
          continue;
        }

        for (const item of items) {
          item.url = unwrapSearchUrl(item.url);
          if (!item.url || !isValidProfileUrl(item.url, engine)) continue;
          if (isListingTitle(item.title, request.category, request.city)) continue;
          const cleanName = cleanBusinessName(item.title);
          if (!cleanName || cleanName.length < 3 || existingNames.has(cleanName.toLowerCase())) continue;

          existingNames.add(cleanName.toLowerCase());
          const phone = "";
          const email = "";

          let contactTitle = "Business Owner";
          let sourceName = sourceDisplayName;
          const lowerUrl = item.url.toLowerCase();
          if (engine === "clutch") {
            contactTitle = "Founder / Managing Partner";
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
    ? ["yellowpages", "yelp", "clutch", "justdial"]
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
        if (currentEngine === "yellowpages") {
          const url = `https://www.yellowpages.com/search?search_terms=${encodeURIComponent(request.category)}&geo_location_terms=${encodeURIComponent(request.city)}`;
          await gotoWithTelemetry(page, url, 12000);
          await page.waitForTimeout(1000);
          const items = await page.$$eval(".result, .info, .v-card, div[class*='result']", (cards: Element[]) =>
            cards.map(c => ({
              name: c.querySelector(".business-name, h2, a")?.textContent?.trim() || "",
              phone: c.querySelector(".phone, .phones, div[class*='phone']")?.textContent?.trim() || "",
              address: c.querySelector(".street-address, .adr, .locality, div[class*='address']")?.textContent?.trim() || "",
              website: (c.querySelector("a.track-visit-website, a[href*='http']") as HTMLAnchorElement)?.href || "",
              sourceUrl: (c.querySelector(".business-name, h2, a[href*='/mip/'], a") as HTMLAnchorElement)?.href || "",
            }))
          ).catch(() => []);

          for (const item of items) {
            const cleanName = cleanBusinessName(item.name);
            if (!cleanName || cleanName.length < 2 || existingNames.has(cleanName.toLowerCase())) continue;
            existingNames.add(cleanName.toLowerCase());
            const profileUrl = item.sourceUrl || url;
            if (profileUrl.includes("/search")) continue;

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
              contactTitle: "Business Owner",
              rating: "",
              reviews: "",
              mapsUrl: profileUrl,
              sourceUrl: profileUrl,
              city: request.city,
              source: "YellowPages",
              scrapedAt: new Date().toISOString(),
            });
          }
        } else if (currentEngine === "yelp") {
          const url = `https://www.yelp.com/search?find_desc=${encodeURIComponent(request.category)}&find_loc=${encodeURIComponent(request.city)}`;
          await gotoWithTelemetry(page, url, 12000);
          await page.waitForTimeout(1000);
          const items = await page.$$eval("li div[class*='container'], .y-css-1qxtz39, div[data-testid='serp-ia-card']", (cards: Element[]) =>
            cards.map(c => ({
              name: c.querySelector("a[href*='/biz/'], h3, h4")?.textContent?.trim() || "",
              phone: c.querySelector("p, span")?.textContent?.trim() || "",
              sourceUrl: (c.querySelector("a[href*='/biz/']") as HTMLAnchorElement)?.href || "",
            }))
          ).catch(() => []);

          for (const item of items) {
            const cleanName = cleanBusinessName(item.name);
            if (!cleanName || cleanName.length < 2 || existingNames.has(cleanName.toLowerCase())) continue;
            if (!item.sourceUrl || !item.sourceUrl.includes("/biz/")) continue;
            existingNames.add(cleanName.toLowerCase());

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
              contactTitle: "Business Profile",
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
              contactTitle: "Founder / CEO",
              rating: "",
              reviews: "",
              mapsUrl: profileUrl,
              sourceUrl: profileUrl,
              city: request.city,
              source: "LinkedIn / Clutch B2B",
              scrapedAt: new Date().toISOString(),
            });
          }
        } else if (currentEngine === "justdial") {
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
              contactTitle: "Managing Partner",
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

      const CONCURRENCY = 3;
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
            if (!lead.phone || lead.phone.length < 6 || !lead.email) {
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
