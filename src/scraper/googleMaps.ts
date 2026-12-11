import { chromium, BrowserContext, Page, Route } from "playwright";
import { browserPool, IBrowserWorker, metricsCollector, ErrorCategory } from "../browser";
import { LeadRecord, SearchRequest, SearchRunProgress } from "../types";
import { CFG } from "../config";
import { solveCaptcha } from "./captcha";
import { pickProxy } from "./proxyPool";
import { formatPhoneNumber, currentCountry } from "../utils/phone";

const RESULT_LINK_SELECTOR  = 'a[href*="/maps/place/"], a[href*="/place/"], a.hfpxzc, a[aria-label][href*="place"]';
const PLACE_TITLE_SELECTOR  = "h1.DUwDvf, h1.fontHeadlineLarge, h1";
const RESULT_READY_SELECTOR = 'div[role="feed"], a.hfpxzc, a[href*="/maps/place/"]';

function r(min: number, max: number): number { return Math.floor(min + Math.random() * (max - min)); }
const T = {
  searchSettle:  () => r(400, 1000),
  detailSettle:  () => r(200, 600),
  scrollWait:    () => r(40, 120),
  urlListWait:   () => r(150, 400),
  batchCooldown: () => r(400, 1200),
  placeJitter:   () => r(50, 200),
  thinkingPause: () => r(500, 1500),
  retryBackoff:  (n: number) => r(500 * (n + 1), 1500 * (n + 1)),
};
function sleep(ms: number): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
];
const VIEWPORTS = [
  { width:1440, height:900  }, { width:1366, height:768 },
  { width:1536, height:864  }, { width:1920, height:1080 },
];
const TIMEZONES = ["Asia/Kolkata","Asia/Dubai","Asia/Singapore","America/New_York","Europe/London"];
const BROWSER_ARGS = [
  "--disable-blink-features=AutomationControlled",
  "--no-sandbox","--disable-setuid-sandbox","--disable-dev-shm-usage",
  "--disable-accelerated-2d-canvas","--no-first-run","--disable-gpu",
  "--disable-infobars","--disable-notifications","--disable-extensions",
  "--disable-webrtc","--disable-background-networking","--disable-sync",
  "--metrics-recording-only","--mute-audio",
];
const STEALTH = `(function(){
  // WebDriver override
  Object.defineProperty(navigator, 'webdriver', { get: () => false });

  // Chrome object mocking (crucial for Google pages)
  window.chrome = {
    app: {
      InstallState: { DISABLED: 'DISABLED', INSTALLED: 'INSTALLED', NOT_INSTALLED: 'NOT_INSTALLED' },
      RunningState: { CANNOT_RUN: 'CANNOT_RUN', RUNNING: 'RUNNING', SUGGESTED_LAUNCH: 'SUGGESTED_LAUNCH' },
      getDetails: () => {},
      getIsInstalled: () => false,
      install: () => {},
      isInstalled: false
    },
    csi: () => {},
    loadTimes: () => ({
      requestTime: Date.now() / 1000 - 0.5,
      startLoadTime: Date.now() / 1000 - 0.5,
      commitLoadTime: Date.now() / 1000 - 0.4,
      finishDocumentLoadTime: Date.now() / 1000 - 0.3,
      finishLoadTime: Date.now() / 1000 - 0.2,
      firstPaintTime: Date.now() / 1000 - 0.35,
      firstPaintAfterLoadTime: 0,
      navigationType: 'Other',
      wasAlternateProtocolAvailable: false,
      wasFetchedViaSpdy: false,
      wasNpnNegotiated: false
    }),
    runtime: {}
  };

  // Overwrite hardware concurrency and languages
  Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
  Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });

  // Mock navigator.plugins
  const mockPlugins = [
    { name: 'PDF Viewer', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
    { name: 'Chrome PDF Viewer', filename: 'mhjfbgoockjbbhmfkocggbopfkopmgjq', description: 'Google Chrome PDF Viewer' }
  ];
  Object.defineProperty(navigator, 'plugins', {
    get: () => {
      const pluginsList = mockPlugins.map(p => {
        const pl = Object.create(Plugin.prototype);
        Object.defineProperties(pl, {
          name: { value: p.name },
          filename: { value: p.filename },
          description: { value: p.description }
        });
        return pl;
      });
      Object.defineProperty(pluginsList, 'length', { value: mockPlugins.length });
      return pluginsList;
    }
  });

  // Mock permissions.query
  const originalQuery = window.navigator.permissions.query;
  window.navigator.permissions.query = (parameters) => (
    parameters.name === 'notifications'
      ? Promise.resolve({ state: Notification.permission })
      : originalQuery(parameters)
  );
})();`;

function pick<T>(a: T[]): T { return a[Math.floor(Math.random() * a.length)]; }
function clamp(v: number, lo: number, hi: number): number { return Math.max(lo, Math.min(hi, v)); }
function dbg(...p: unknown[]): void { if (CFG.DEBUG) console.log("[scraper]", ...p); }
function nw(v: string): string { return v.replace(/\s+/g, " ").trim(); }
function clean(v: string): string { return nw(v.replace(/^[^\p{L}\p{N}]+/gu, "").replace(/^(Address|Phone|Website|Plus code):\s*/i, "")); }
function normUrl(u: string): string { try { const p = new URL(u); p.search = ""; return p.toString(); } catch { return u; } }

async function isBlocked(page: Page): Promise<boolean> {
  const url   = page.url();
  const title = (await page.title().catch(() => "")).toLowerCase();
  return url.includes("sorry/index") || url.includes("/sorry?") || url.includes("captcha") ||
    title.includes("unusual traffic") || title.includes("captcha") ||
    title.includes("verify you") || title.includes("not a robot");
}

async function hasNoResults(page: Page): Promise<boolean> {
  const b = (await page.evaluate(() => document.body.innerText).catch(() => "")).toLowerCase();
  return b.includes("no results found") || b.includes("couldn't find any results");
}

async function handleBlockIfNeeded(page: Page, options?: SearchOptions): Promise<boolean> {
  if (!(await isBlocked(page))) return false;
  if (CFG.CAPTCHA_KEY) {
    console.log("[scraper] CAPTCHA detected — attempting auto-solve…");
    const solved = await solveCaptcha(page, options?.isPaused);
    if (solved && !(await isBlocked(page))) return false;
  }
  return true;
}

async function firstText(page: Page, sels: string[]): Promise<string> {
  for (const s of sels) {
    const h = await page.$(s);
    if (!h) continue;
    const t = nw((await h.textContent().catch(() => "")) ?? "");
    if (t) return t;
  }
  return "";
}

async function dataItem(page: Page, id: string): Promise<string> {
  const h = await page.$(`[data-item-id="${id}"], [data-item-id^="${id}:"]`);
  if (!h) return "";
  const a = nw((await h.getAttribute("aria-label").catch(() => "")) ?? "");
  if (a) return clean(a);
  return clean(nw((await h.textContent().catch(() => "")) ?? ""));
}

async function websiteHref(page: Page): Promise<string> {
  const h = await page.$('a[data-item-id="authority"]');
  if (!h) return "";
  return nw((await h.getAttribute("href").catch(() => "")) ?? "");
}

async function getPageTitle(page: Page): Promise<string> {
  return nw((await page.title().catch(() => "")).replace(/\s*-\s*Google Maps\s*$/i, ""));
}

function parseRating(v: string):  string { return v.match(/\d+(\.\d+)?/)?.[0] ?? ""; }
function parseReviews(v: string): string { return v.match(/[\d,]+/)?.[0] ?? ""; }

async function humanMove(page: Page): Promise<void> {
  const vp = page.viewportSize() ?? { width: 1440, height: 900 };
  await page.mouse.move(80 + Math.random() * (vp.width - 160), 80 + Math.random() * (vp.height - 160),
    { steps: 4 + Math.floor(Math.random() * 10) }).catch(() => {});
  await sleep(r(50, 200));
}

async function humanScroll(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const feed = document.querySelector('div[role="feed"]');
    if (feed) {
      const step = 600;
      for (let i = 0; i < 4; i++) {
        feed.scrollTop += step;
        await new Promise(r => setTimeout(r, 100));
      }
      feed.scrollTop = feed.scrollHeight;
      feed.dispatchEvent(new WheelEvent('wheel', { deltaY: 800, bubbles: true }));
    } else {
      window.scrollBy(0, 1200);
    }
  }).catch(() => {});
  try {
    await page.keyboard.press("PageDown").catch(() => {});
  } catch(e) {}
  await sleep(T.scrollWait());
}

async function acceptConsent(page: Page): Promise<void> {
  for (const name of [/accept all/i, /i agree/i, /accept/i]) {
    const btn = page.getByRole("button", { name }).first();
    if (await btn.isVisible().catch(() => false)) {
      await btn.click().catch(() => {});
      await sleep(r(800, 1500));
      return;
    }
  }
}

async function collectPlaceUrls(page: Page, maxResults: number, options: SearchOptions = {}): Promise<string[]> {
  const seen = new Set<string>();
  let stagnant = 0;

  await page.waitForSelector(RESULT_READY_SELECTOR, { timeout: 15000 }).catch(() => {});
  if (await hasNoResults(page)) return [];

  while (seen.size < maxResults && stagnant < CFG.MAX_STAGNANT_ROUNDS) {
    if (options.isCancelled?.()) throw new Error("CANCELLED");
    if (options.isPaused?.()) throw new Error("PAUSED");
    if (options.isSkipped?.()) throw new Error("SKIPPED");
    if (await isBlocked(page)) {
      if (CFG.CAPTCHA_KEY) {
        console.log("[scraper] CAPTCHA detected during scroll — attempting auto-solve…");
        const solved = await solveCaptcha(page, options.isPaused);
        if (!solved || (await isBlocked(page))) throw new Error("CAPTCHA_OR_BLOCK");
      } else {
        throw new Error("CAPTCHA_OR_BLOCK");
      }
    }
    const urls = await page.$$eval(RESULT_LINK_SELECTOR, as => as.map(a => (a as HTMLAnchorElement).href).filter(Boolean));
    const before = seen.size;
    for (const u of urls) {
      if (!u.includes("/maps/place/")) continue;
      seen.add(u.split("?")[0]);
      if (seen.size >= maxResults) break;
    }
    stagnant = seen.size === before ? stagnant + 1 : 0;
    if (seen.size < maxResults) {
      if (options.isCancelled?.()) throw new Error("CANCELLED");
      if (options.isPaused?.()) throw new Error("PAUSED");
      if (options.isSkipped?.()) throw new Error("SKIPPED");
      if (stagnant > 0 && stagnant % 3 === 0) {
        await page.evaluate(() => {
          const feed = document.querySelector('div[role="feed"]');
          if (feed) {
            feed.scrollTop = Math.max(0, feed.scrollHeight - 1500);
            setTimeout(() => { feed.scrollTop = feed.scrollHeight; }, 300);
          }
        }).catch(() => {});
        await sleep(r(1000, 2000));
      } else {
        await humanScroll(page);
      }
      await sleep(T.urlListWait());
    }
  }

  return [...seen].slice(0, maxResults).map(normUrl);
}

async function extractDetails(page: Page, url: string, city: string, options: SearchOptions): Promise<LeadRecord> {
  if (options.isPaused?.()) throw new Error("PAUSED");
  if (options.isCancelled?.()) throw new Error("CANCELLED");

  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});
  
  if (options.isPaused?.()) throw new Error("PAUSED");
  if (options.isCancelled?.()) throw new Error("CANCELLED");

  if (await handleBlockIfNeeded(page, options)) throw new Error("CAPTCHA_OR_BLOCK");

  await page.waitForSelector(PLACE_TITLE_SELECTOR, { timeout: 12000 }).catch(() => {});
  await sleep(T.detailSettle());

  const title    = await getPageTitle(page);
  let   name     = await firstText(page, ["h1.DUwDvf", "h1.fontHeadlineLarge", "h1"]);
  let   category = await firstText(page, [
    'button[jsaction*="pane.rating.category"]', "button.DkEaL", ".DkEaL",
    'div[class*="fontBodyMedium"] button', 'span[class*="fontBodyMedium"] button',
  ]);

  if (!name && title.includes("·"))     name     = nw(title.split("·")[0]);
  // Closed businesses are wasted leads. Page script as a plain string (CLAUDE.md: tsx __name gotcha).
  const topText = String(await page.evaluate("(document.querySelector('div[role=main]') || document.body || {innerText:''}).innerText.slice(0, 1500)").catch(() => ""));
  if (/permanently closed/i.test(topText)) throw new Error("CLOSED");
  if (!name)                            name     = title;
  if (!category && title.includes("·")) category = nw(title.split("·").slice(1).join("·"));

  // Try several places Google shows the rating; keep the first value that is a real 1.0–5.0 rating.
  // String script: tsx/esbuild cannot inject __name() helpers into it (they don't exist inside the page).
  const ratingCandidates = ((await page.evaluate(`(() => {
    var out = [];
    var push = function (v) { if (v) out.push(v); };
    document.querySelectorAll('div.F7nice span[aria-hidden="true"]').forEach(function (e) { push(e.textContent); });
    document.querySelectorAll('span[role="img"][aria-label*="star" i], [aria-label*="stars" i]').forEach(function (e) { push(e.getAttribute("aria-label")); });
    document.querySelectorAll("span.ceNzKf, div.fontDisplayLarge").forEach(function (e) { push(e.getAttribute("aria-label") || e.textContent); });
    return out.slice(0, 15);
  })()`).catch(() => [])) as string[]) || [];
  const ratingLabel = ratingCandidates
    .map(v => (v.replace(",", ".").match(/\b([1-5](?:[.,]\d)?)\b/) || [])[1] || "")
    .find(v => v && Number(v) >= 1 && Number(v) <= 5) || "";

  const reviewsLabel =
    nw((await page.$eval('[aria-label*="reviews"]', el => el.getAttribute("aria-label") ?? "").catch(() => "")) ?? "") ||
    nw((await page.$eval('button[jsaction*="pane.reviewChart.moreReviews"]', el => el.textContent ?? "").catch(() => "")) ?? "");

  const htmlContent = await page.content().catch(() => "");
  const mapsEmail = (htmlContent.match(/[\w.+\-]+@[\w\-]+(?:\.[\w\-]+)*\.[a-zA-Z]{2,10}\b/g) || [])
    .filter(e => !/\.(png|jpe?g|gif|webp|svg|css|js)$/i.test(e))
    .find(e => !["noreply", "wixpress", "sentry", "google", "gstatic", "example", "schema.org"].some(bad => e.toLowerCase().includes(bad))) || "";

  const rawPhone = nw(await dataItem(page, "phone"));
  const cleanPhone = formatPhoneNumber(rawPhone);

  return {
    name: nw(name),
    category: nw(category),
    address: nw(await dataItem(page, "address")),
    phone: cleanPhone,
    mapsPhone: cleanPhone,
    websitePhone: "",
    website: await websiteHref(page),
    email: mapsEmail,
    rating: nw(parseRating(ratingLabel)),
    reviews: nw(parseReviews(reviewsLabel)),
    mapsUrl: url,
    sourceUrl: url,
    city,
    source: "Google Maps",
    scrapedAt: new Date().toISOString(),
  };
}

async function extractWithRetry(browser: any, url: string, city: string, options: SearchOptions, proxySeed?: string, shared?: BrowserContext): Promise<LeadRecord | null> {
  const domain = new URL(url).hostname;
  const startMs = Date.now();
  let success = false;

  for (let attempt = 0; attempt <= 2; attempt++) {
    if (options.isPaused?.()) throw new Error("PAUSED");
    if (options.isCancelled?.()) throw new Error("CANCELLED");

    // One shared context per run: Maps scripts stay cached, so each place loads much faster.
    const context = shared ?? await createSingleContext(browser, proxySeed);
    const page = await context.newPage();

    const abortWatcher = setInterval(() => {
      if (options.isCancelled?.() || options.isPaused?.() || options.isSkipped?.()) {
        (shared ? page : context).close().catch(() => {});
      }
    }, 500);

    try {
      const row = await extractDetails(page, url, city, options);
      if (row?.name) {
        success = true;
        metricsCollector.recordRequest(domain, success, Date.now() - startMs);
        return row;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "CANCELLED") throw err;
      if (msg === "PAUSED") throw err;
      if (msg === "SKIPPED") throw err;
      if (msg === "CLOSED") return null;
      if (msg === "CAPTCHA_OR_BLOCK") {
        metricsCollector.recordError(domain, ErrorCategory.CAPTCHA);
        throw err;
      }
      
      metricsCollector.recordError(domain, ErrorCategory.NETWORK);
      if (attempt < 2) await sleep(T.retryBackoff(attempt));
    } finally {
      clearInterval(abortWatcher);
      await page.close().catch(() => {});
      if (!shared) await context.close().catch(() => {});
    }
  }
  
  metricsCollector.recordRequest(domain, success, Date.now() - startMs);
  return null;
}

async function mapConcurrent<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let abortError: Error | null = null;
  async function worker(): Promise<void> {
    while (next < items.length && !abortError) {
      const i = next++;
      try {
        results[i] = await fn(items[i], i);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        if (msg === "CANCELLED" || msg === "PAUSED" || msg === "SKIPPED") {
          abortError = err as Error;
          return;
        }
        throw err;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  if (abortError) throw abortError;
  return results;
}

export type SearchOptions = {
  onProgress?: (p: SearchRunProgress) => void;
  isPaused?: () => boolean;
  isSkipped?: () => boolean;
  isCancelled?: () => boolean;
  onError?: (msg: string, url?: string) => void;
  proxySeed?: string;
  skipUrls?: Set<string>;
};

function launchOptions(proxySeed?: string) {
  const proxy = pickProxy(proxySeed);
  return {
    headless: CFG.HEADLESS,
    args: BROWSER_ARGS,
    proxy: proxy ? {
      server: proxy.server,
      username: proxy.username,
      password: proxy.password,
    } : undefined,
  };
}

export async function searchGoogleMaps(request: SearchRequest, options: SearchOptions = {}): Promise<LeadRecord[]> {
  const worker = await browserPool.acquire("google.com");
  const browser = worker.browser;

  const searchContext = await createSingleContext(browser, options.proxySeed);
  const page = await searchContext.newPage();
  // Country name stops look-alike cities (Hyderabad IN/PK, London GB/CA); gl/hl = local results, English labels.
  const iso = currentCountry();
  let countryName = "";
  try { countryName = new Intl.DisplayNames(["en"], { type: "region" }).of(iso) || ""; } catch { /* keep empty */ }
  const withCountry = countryName && !request.city.toLowerCase().includes(countryName.toLowerCase()) ? `${request.city}, ${countryName}` : request.city;
  const query = `${request.category} in ${withCountry}`;
  const searchUrl = `https://www.google.com/maps/search/${encodeURIComponent(query)}?hl=en&gl=${iso.toLowerCase()}`;

  const abortWatcher = setInterval(() => {
    if (options.isCancelled?.() || options.isPaused?.() || options.isSkipped?.()) {
      searchContext.close().catch(() => {});
    }
  }, 500);

  try {
    dbg("start", query);
    if (options.isCancelled?.()) throw new Error("CANCELLED");
    if (options.isPaused?.()) throw new Error("PAUSED");
    if (options.isSkipped?.()) throw new Error("SKIPPED");
    await page.goto(searchUrl, { waitUntil: "domcontentloaded" });
    if (options.isCancelled?.()) throw new Error("CANCELLED");
    if (options.isPaused?.()) throw new Error("PAUSED");
    if (options.isSkipped?.()) throw new Error("SKIPPED");
    await acceptConsent(page);
    if (options.isCancelled?.()) throw new Error("CANCELLED");
    if (options.isPaused?.()) throw new Error("PAUSED");
    if (options.isSkipped?.()) throw new Error("SKIPPED");

    if (await handleBlockIfNeeded(page, options)) {
      throw new Error(`Blocked searching for "${query}". Rotate proxy, increase cooldown, or reduce concurrency.`);
    }

    if (options.isCancelled?.()) throw new Error("CANCELLED");
    if (options.isPaused?.()) throw new Error("PAUSED");
    if (options.isSkipped?.()) throw new Error("SKIPPED");
    await sleep(T.searchSettle());
    if (options.isCancelled?.()) throw new Error("CANCELLED");
    if (options.isPaused?.()) throw new Error("PAUSED");
    // A search with one exact hit opens that business's page directly instead of a results list.
    await Promise.race([
      page.waitForSelector('div[role="feed"]', { timeout: 8000 }),
      page.waitForURL(/\/maps\/place\//, { timeout: 8000 }),
    ]).catch(() => {});
    const collectedRawUrls = /\/maps\/place\//.test(page.url()) ? [page.url()] : await collectPlaceUrls(page, request.maxResults, options);
    let placeUrls = [...new Set(collectedRawUrls.map(normUrl))];
    
    if (options.skipUrls && options.skipUrls.size > 0) {
      placeUrls = placeUrls.filter(url => !options.skipUrls!.has(url));
      console.log(`[scraper] Resuming search: skipped ${collectedRawUrls.length - placeUrls.length} already collected places.`);
    }

    options.onProgress?.({ stage: "extracting-details", message: `Found ${placeUrls.length} places. Extracting…`, totalPlaces: placeUrls.length, processedPlaces: 0, rowsCollected: 0 });

    let processed = 0;
    let collected = 0;
    let captchaHit = false;
    const liveRows: LeadRecord[] = [];

    const detailCtx = await createSingleContext(browser, options.proxySeed);
    const rows = await mapConcurrent(placeUrls, clamp(CFG.DETAIL_CONCURRENCY, 1, 8), async (placeUrl, index) => {
      if (captchaHit) return null;
      if (options.isCancelled?.()) throw new Error("CANCELLED");
      if (options.isPaused?.()) throw new Error("PAUSED");
      if (options.isSkipped?.()) throw new Error("SKIPPED");

      let row: LeadRecord | null = null;
      const workerSeed = `${options.proxySeed || "seed"}-${index}`;
      try {
        row = await extractWithRetry(browser, placeUrl, request.city, options, workerSeed, detailCtx);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        if (msg === "CANCELLED") throw err;
        if (msg === "PAUSED") throw err;
        if (msg === "SKIPPED") throw err;
        if (msg === "CAPTCHA_OR_BLOCK") { captchaHit = true; return null; }
        options.onError?.(msg, placeUrl);
      }

      processed++;
      if (row?.name) {
        collected++;
        liveRows.push(row);
      }
      options.onProgress?.({ stage: "extracting-details", message: `Processed ${processed}/${placeUrls.length}.`, totalPlaces: placeUrls.length, processedPlaces: processed, rowsCollected: collected, latestRows: [...liveRows] });

      if (processed % CFG.BATCH_SIZE === 0 && processed < placeUrls.length) {
        if (options.isCancelled?.()) throw new Error("CANCELLED");
        if (options.isPaused?.()) throw new Error("PAUSED");
        if (options.isSkipped?.()) throw new Error("SKIPPED");
        await sleep(T.batchCooldown());
      }
      if (options.isCancelled?.()) throw new Error("CANCELLED");
      if (options.isPaused?.()) throw new Error("PAUSED");
      if (options.isSkipped?.()) throw new Error("SKIPPED");
      await sleep(T.placeJitter());
      return row;
    }).finally(() => detailCtx.close().catch(() => {}));

    const valid = rows.filter((r): r is LeadRecord => Boolean(r?.name));
    if (captchaHit) console.warn(`[scraper] CAPTCHA mid-run for "${query}". Partial: ${valid.length}`);
    return valid;
  } catch (err) {
    if (options.isCancelled?.()) throw new Error("CANCELLED");
    if (options.isPaused?.()) throw new Error("PAUSED");
    if (options.isSkipped?.()) throw new Error("SKIPPED");
    throw err;
  } finally {
    clearInterval(abortWatcher);
    await searchContext.close().catch(() => {});
    worker.release();
  }
}

export async function createSingleContext(browser: any, proxySeed?: string): Promise<BrowserContext> {
  const proxy = pickProxy(proxySeed);
  const context = await browser.newContext({
    userAgent: pick(USER_AGENTS),
    viewport: pick(VIEWPORTS),
    locale: "en-US",
    timezoneId: pick(TIMEZONES),
    extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" },
    proxy: proxy ? {
      server: proxy.server,
      username: proxy.username,
      password: proxy.password,
    } : undefined,
  });
  await context.addInitScript(STEALTH);

  // Setup request routing to intercept heavy assets (images, media, fonts) and trackers
  await context.route("**/*", (route: Route) => {
    const type = route.request().resourceType();
    const url = route.request().url().toLowerCase();
    
    const isTracker = [
      "google-analytics",
      "googletagmanager",
      "googleadservices",
      "doubleclick",
      "facebook.net",
      "analytics.js",
      "gtm.js",
    ].some(term => url.includes(term));

    const isHeavy = ["image", "media", "font"].includes(type)
      // Map tiles, street view and static maps: never needed for the business details
      || /\/maps\/vt|\/maps\/api\/js\/staticmap|streetviewpixels|\/kh\/v=|\/vt\?|geo[0-9]\.ggpht|maps\.gstatic\.com\/mapfiles\/.*\.(png|svg)|\/maps\/preview\/(log|photo)|\/gen_204|\/log\?/.test(url);

    // Block stylesheets from non-Google domains to speed up page loads
    const isExternalCss = type === "stylesheet" && !url.includes("google") && !url.includes("gstatic");

    if (isTracker || isHeavy || isExternalCss) {
      route.abort().catch(() => {});
    } else {
      route.continue().catch(() => {});
    }
  });

  return context;
}

export async function createBrowserContext(proxySeed?: string): Promise<{ worker: IBrowserWorker; context: BrowserContext; }> {
  const worker = await browserPool.acquire("google.com");
  const context = await createSingleContext(worker.browser, proxySeed);
  return { worker, context };
}
