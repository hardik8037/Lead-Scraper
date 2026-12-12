# Maps Lead Scraper: project notes for Claude Code

Node + TypeScript + Express API, Playwright scraping, SQLite (`storage/app.db`), Chrome extension in `extension/` (dashboard UI: `extension/popup/main.js`, API client: `extension/popup/api.js`).
Run: `npm run dev` (tsx watch) or `npm run build && npm start`. Port 3030.

## Owner preferences
- Keep token/credit use low: read only the files needed, short replies, confirm only what changed.
- Owner's Mac is low on RAM and disk; scraping heats the laptop. Keep concurrency low.

## Critical gotcha (caused a silent total failure once)
`npm run dev` uses tsx/esbuild, which wraps named inner functions in `__name()`.
Code passed to `page.evaluate` / `$$eval` runs in the browser where `__name` does not exist, so it throws and gets swallowed.
**Rule:** pass page scripts as plain strings with `var` + `function () {}` (see `SCAN_PAGE_JS` in `src/scraper/enricher.ts` and the rating script in `src/scraper/googleMaps.ts`).
Inside those template strings, regex backslashes must be doubled (`\\s`, `\\d`), or `\s` silently becomes `s`.

## Changes made (Nov 2026)
- `src/scraper/relevanceFilter.ts`: rewritten. Matches the keyword or related words against name plus the real Maps category (directory leads: name only). Junk filter blocks wiki, TV, OTT, news. Drops leads whose address is outside the searched city. Called as `isKeywordAccurate(row, category, city)`.
- `src/utils/phone.ts`: added `isValidPhone` and `cleanPhone` (strict Indian check; rejects dates, IDs, repeated digits, sequences; fixes `+` followed by 10 digits with no country code).
- `src/scraper/enricher.ts`: the website enricher checks the homepage plus up to 2 contact/about pages, collects every number with a label and area (header/footer/main), and `pickMainPhone()` scores them:
  - contact-page main content and labels like "our contact number" / "phone:" score high
  - header numbers score lower; repetition is capped
  - toll-free, fax, complaints, careers and tips numbers are penalised
  - toll-free is only kept if it's the only number
  - Images, fonts and CSS are blocked. Concurrency is 2. `DEBUG_PHONES=true` in `.env` prints a scoring table per site.
- `src/scraper/directoryScraper.ts`:
  - "24/7" is stripped from search queries (search engines read it as the TV show "24"); only site-specific queries are used
  - directory profile URLs are whitelisted per engine; listing-page titles are rejected
  - no phone or email is taken from search result pages or snippets
  - fake ratings, review counts and city-as-address values removed
  - concurrency is 3
- `src/scraper/googleMaps.ts`: rating read from several selectors; junk emails filtered.
- `src/modules/jobs/job.service.ts`: the enrichment stage also runs phone-only when email enrichment is off; `enablePhone: true`.
- Per-job tools: `src/modules/jobs/jobTools.ts` + routes in `src/routes/jobs.routes.ts`:
  - `DELETE /api/jobs/:id/dedup`: clears dedup entries for one job only (`unmarkRowsSeen` in `src/storage/dedupStore.ts`)
  - `POST` / `GET /api/jobs/:id/re-enrich`: re-checks the websites of an existing job's leads and rewrites that job's CSV and JSON. It replaces phones that came from a website (empty `mapsPhone`) but never Google Maps phones.
  - Extension job cards have "Re-enrich 🔄" and "Clear Dedup 🧹" buttons.

## Open items
- LinkedIn / Clutch returned 0 leads. Fixed in `directoryScraper.ts` (Nov 29, 2026), not yet tested on a live job:
  - Cause: Yahoo and Bing result links are redirect URLs, which `isValidProfileUrl` rejected. `unwrapSearchUrl()` now extracts the real URL. This affects every directory engine.
  - Queries have no quotes, and generic words (best, top, services, near me, company, agency) are removed.
  - An empty search page logs `[directory:<engine>] BLOCKED` or `no results`.
  - Clutch and GoodFirms are searched only for B2B categories (`isB2B` regex).
  - New `src/scraper/linkedinScraper.ts` (`discoverLinkedInCompanies`), called from the clutch engine. It runs a Yahoo `site:linkedin.com/company` search, up to 4 query variants x 8 pages. It needs a fresh browser context per request, because Yahoo shows a bot check (`_bv/v.gif`, 500) after the first search; Bing ignores `site:`, and DDG, Startpage and Ecosia block. It then opens each public company page (no login) to read name, website, industry, size, HQ and about. Leads outside the city are dropped by HQ, and off-topic leads are dropped inside the scraper. Profile concurrency is 2.
  - Leads have `source: "LinkedIn"`, with `industry`, `companySize` and `about` (new optional `LeadRecord` fields, also CSV columns). The relevance filter matches LinkedIn leads against industry plus about.
  - Live test, car repair in Jaipur: 60 URLs, 15 relevant leads, about 2 minutes (it was 2 leads before).
  - Yahoo misses many real companies; Road Mech 24x7 never ranks for "roadside assistance Delhi". Added a similar-pages snowball: each on-topic company page's "Similar pages" entries that are in the same city go ahead of search hits in the queue.
  - Queries add city aliases (`CITY_ALIASES`, e.g. Delhi and New Delhi), a 24x7 variant, and related words from `SYNONYMS` (now exported), except vague ones (`AMBIGUOUS_TERMS`: recovery, crane, assist...).
  - LinkedIn leads use `isStrictTopicMatch()` (relevanceFilter.ts), because the loose check matched "assistance" and "recovery" in About text and let in medical, share-recovery and legal companies. A name `JUNK` regex is also applied.
  - Live test, 24/7 Roadside Assistance Services in Delhi: 18 leads including Road Mech 24x7, about 8.5 minutes (100 page visits). A few off-topic leads still get through (e.g. Breakthrough, getsdeready). The main remaining issue is speed.
  - Phone from LinkedIn: `extractPhoneFromText()` reads the page Phone field, About and Specialties (mobile first, then landline, toll-free only if alone, validated by `cleanPhone`) and sets `lead.phone`. `deepEnrichLeadContact` keeps a LinkedIn phone as `phone` and puts any different website number in `websitePhone`. Live test, car repair in Jaipur: 1 of 10 pages had a number in About.
  - The company "Phone" field is only shown to logged-in users. Optional login lookup is in `src/scraper/linkedinAuth.ts`, enabled by `LINKEDIN_LI_AT` (the spare account's `li_at` cookie) in `.env`. It visits `/company/<slug>/about/` only for kept leads with no LinkedIn number, one page at a time, 4 to 8 s apart, with a daily cap of `LINKEDIN_DAILY_CAP` (default 100) counted in `storage/linkedin-usage.json`. On an expired or rejected cookie (redirect loop, authwall) it stops for that run. Tested with a real login: Road Mech 24x7 returns 919136208011.
  - `extractPhoneFromText` adds +91 to 10-digit numbers that start with 6 to 9, because `formatPhoneNumber` read 9136208011 as country code 91.
  - Nov 30, 2026: two jobs ran at the same time and LinkedIn ended the shared session (redirect loop), so that cookie is dead. `addLoggedInPhones` now runs one lookup at a time across all jobs, and a rejected cookie is not retried until `.env` has a new value and the server restarts. It waits for `dt` before reading.
  - `isStrictTopicMatch` uses whole-word matching (`hasWord`), because "tow" matched "towards" (Breakthrough). "break down" is in `AMBIGUOUS_TERMS` (getsdeready).
  - `job.service.ts` drops leads already collected by an earlier search in the same job, keyed by profile URL (Delhi and Central Delhi returned the same companies).
  - Nov 30, 2026 retest: the new cookie is accepted, but LinkedIn now returns an empty page (body length 0) to the automated logged-in session, so the Phone-field lookup finds nothing (Road Mech still gets the website number 917678670468). The lookup now stops on an empty page. Getting past this would mean evading LinkedIn's bot detection, which was declined. Treat the login option as not working.
  - Replacement (option A): the extension reads the Phone field in the user's own logged-in Chrome. "LinkedIn Phones 📞" button on job cards (`extension/popup/linkedinPhones.js`). It opens `<company>/about/` in a background tab, one at a time, 8 to 15 s apart, with a cap of 60 a day (localStorage). It reads `dt`/`dd` "Phone" via `chrome.scripting`, then calls `POST /api/jobs/:id/linkedin-phone` (`saveLinkedInPhone` in jobTools.ts). The number becomes the main `phone`, the old phone moves to `websitePhone`, `linkedinPhone` is set (`"none"` when the page has no number), and the job CSV and JSON are rewritten. `GET /api/jobs/:id/linkedin-targets` lists a job's leads. Click the button again to stop. Manifest has `scripting` plus linkedin.com host permissions (reload the extension). Server side tested; the extension loop has not been tested in Chrome. First real run (job 07707025) saved nothing: the real logged-in page does not use `dt`/`dd`. The reader now finds any element whose text is exactly "Phone" and takes the first phone-like text after it, falls back to `tel:` links, and logs a reason per lead (dashboard console and the Activity summary). Real run on job 07707025: 8 of 13 leads got a LinkedIn number (Road Mech 919136208011); 5 had no Phone field.
- Hosting: deploy files are in `deploy/` (Docker + Caddy, Oracle ARM A1.Flex). Oracle had no ARM capacity in Mumbai. Alternatives discussed: Codespaces, Hugging Face Spaces, Hetzner.
- The extension API URL is hardcoded to `http://127.0.0.1:3030` in `extension/popup.js` and `manifest.json`.

## LinkedIn rate limits (Dec 6, 2026)
- Decision: respect LinkedIn and Yahoo rate limits; never switch sessions or contexts to get around them (the classifier blocked rotation, and the owner agreed).
- `linkedinScraper.ts` now uses one Yahoo session and one LinkedIn session per run, plus a disk cache (`storage/linkedin-cache.json`: company pages 30 days, Yahoo pages 7 days). On Yahoo block it waits 60 s once, then stops searching. On LinkedIn 999/429/authwall it waits 90 s, at most twice, then uses search-result details only.
- Cold live test, Delhi roadside: 2 leads in 271 s. Yahoo blocked after a few searches and LinkedIn after a few pages. The earlier 15-18 leads relied on a fresh context per page, which is what got around the limits. Logged-out LinkedIn discovery at volume is not feasible within the limits.

## Maps first + LinkedIn (Dec 6, 2026)
- Owner chose Google Maps as the main source, with LinkedIn used for enrichment.
- The website enricher (`SCAN_PAGE_JS`) also reads the site's `linkedin.com/company/<slug>` link and stores it as `lead.linkedinUrl` (new field and CSV column). Re-enrich fills it for old jobs too.
- `getLinkedInTargets` / `saveLinkedInPhone` (jobTools.ts) use `liUrlOf()`: the LinkedIn source URL, or `linkedinUrl` for Maps leads. So the "LinkedIn Phones 📞" button now works on Maps jobs. `mapsPhone` is never overwritten.

## Heat / RAM fix (Dec 6, 2026)
- The browser pool launched 5 Chrome instances at startup; now `BROWSER_POOL_SIZE` (default 1). With 1, jobs and Re-enrich queue for the browser instead of running in parallel.
- Maps detail pages now share one browser context per run (was a new context per place, which reloaded all Maps scripts every time: slow and CPU-heavy). `DETAIL_CONCURRENCY` default 4 (tabs in that context). Directory profile concurrency 3 → 2.

## Phones, countries, data quality (Dec 6, 2026)
- `src/utils/phone.ts` now uses `libphonenumber-js/max` for every country. The job's country (ISO from the dashboard, default IN) is set once in `runJob` via `runWithCountry()` (AsyncLocalStorage); `cleanPhone`/`formatPhoneNumber`/`findPhonesInText` use it when no country is passed. `phoneKind()` = mobile/landline/tollfree (US/CA count as mobile). No more hardcoded +91. `formatPhoneNumber` returns "" for invalid numbers.
- `hasWhatsapp` = number is a mobile for its country (not a live check).
- Website enricher: one contact page + one About/Team page. Scoring puts WhatsApp links, owner titles (founder, owner, proprietor, director, CEO...) and mobiles first; reception/customer-care and landlines lower; toll-free last. `extractOwner()` fills `contactName`/`contactTitle` and an internal `ownerPhone`. Settle wait 600 ms, sub-page wait 350 ms. Live check: roadmech24x7.com -> 919929983644 (contact page), 3 s.
- `src/utils/phoneRank.ts` `rankLeadPhones()` picks exported `phone` and `phone2` (CSV) from owner > LinkedIn > website > Maps/directory, +30 mobile, -100 toll-free, +40 per extra source with the same number. Internal fields (`ownerPhone`, `websitePhone2`, `otherPhones`) stay in JSON only. Re-run after Re-enrich and LinkedIn Phones.
- `masterMerger.ts` rewritten: same business = shared mobile number, same website domain + city, same LinkedIn URL, or similar name in the same city (legal suffixes ignored). Google Maps fields lead. No fake "Business Owner" title.
- Final job step drops leads with no phone, no email and no LinkedIn page. Maps skips "Permanently closed" places.
- Re-enrich and LinkedIn Phones also rewrite the "Full Data" files (`writeJobFiles` in jobTools.ts).
- Countries: Maps query adds the country name and `?hl=en&gl=<iso>`. "All" sources = `enginesForCountry()` (Justdial/Sulekha India only; yellow-pages sites per country in `YELLOW_SITES`; Yelp direct page outside India; yellowpages.com direct only for US).
- Chrome restarts after `BROWSER_RECYCLE_PAGES` (default 200) pages, at the next release. Maps blocks map tiles, street view and Google log calls.
- Not yet tested on a full live job; other-country directory sites are untested.

## City picker (Dec 6, 2026)
- `/api/locations/cities` returns all cities (major first, then A-Z, max 3000) plus `prominent`. Major cities: the curated `src/routes/prominentCities.ts` (all US states, main states of IN, CA, AU, GB, AE), else `src/data/topCities.json` (top 30 by population for 3,569 countries/states; key `<CC>_<STATE>`, `<CC>_` = whole country).
- `topCities.json` is generated by `node scripts/buildTopCities.js` from `all-the-cities` (devDependency, GeoNames population), matched to country-state-city names by name + coordinates (within ~50 km). Read at runtime from `src/data` (Docker copies `src`).
- Curated city lists are topped up from `topCities.json` to 30 (most had 12-15). Dashboard auto-selects the 30 biggest cities per state for every keyword (`citiesForKeywords` in main.js; owner chose 25 for all). It stops auto-selecting once the user ticks a city by hand; changing state resets it.
- Dec 12, 2026: 35 cities everywhere (auto-select, Top 35, AI). `topCities.json` now has up to 100 per state by population (`TOP=100` in the builder); `cityListFor` returns `prominent` (35) and `ranked` (all of them). The AI (`src/utils/aiCities.ts`, `POST /api/ai/best-cities`, thinking on) gets the ranked list, is told to rank by this trade (hubs first, skip big cities where it's rare), may name unlisted hub towns (matched to the state's full list by normalized name), no forced biggest cities; topped up by population. Cache `storage/best-cities.json`, key `V6|...`. Don't send the full A-Z city list: the long prompt made thinking time out (120 s). 15-60 s per new state, sometimes ~3 min. Runs 1.5 s after a keyword or state change unless the user ticked cities by hand; "✨ Best for keywords" button runs it on demand. Without `NVIDIA_API_KEY`: population list.

## Delete selected jobs (Dec 6, 2026)
- `POST /api/jobs/delete` `{ ids, clearDedup? }` -> `deleteJobs()` in jobTools.ts: cancels running/paused jobs, clears resume state, deletes the job's export files (clean + full CSV/JSON) and the DB rows (`deleteJobRows` in jobStore.ts). Dedup entries are kept unless `clearDedup` (then same as Clear Dedup per job).
- Jobs tab: checkbox per job card, "Select all" (visible jobs), "🗑️ Delete selected (n)" with a dialog (`confirmDeleteJobs`) that has an "Also clear dedup" checkbox (off by default).

## Re-run fills the form (Dec 6, 2026)
- "Re-run ✏️" (any job not running/queued) calls `prefillCampaignForm(job.request)` in main.js: opens New Campaign with name, keywords, sources, toggles, webhook, max per city, country, states and the job's exact cities. Nothing starts until the user clicks Run.
- Campaigns now save `states` (state codes) in `CampaignRequest`. Older jobs without `states`: the form finds the states that contain the job's cities (only for countries with 80 states or fewer).

## UI v2 + job list speed (Dec 6, 2026)
- Dashboard redesign is a "UI v2" block at the end of `extension/popup.css`. Breakpoints: ≤1280 metrics move to a second top-bar row; ≤960 the sidebar becomes a bottom tab bar and layouts go single column; ≤640 phone layout (theme switch moves into the user menu, nav labels use `data-short`).
- The user pill is a `details.more-menu.user-menu` holding Theme, the clear buttons (same ids) and Logout. Job cards use `job-card-head` / `job-card-actions` with rare actions in a "More" dropdown (`details.more-menu`).
- `GET /api/jobs` list was 81 MB (csv + latestRows per job). The list now strips csv, fullCsv and latestRows (`job.presenter.ts`) and the SQL uses `json_remove` (`LIST_SELECT` in jobStore.ts): about 128 KB, 1.8 s.

## Estimates, viewer filters, Entire Region (Dec 6, 2026)
- New Campaign estimate: `SOURCE_COST` / `estimateFor()` in main.js (per keyword x source x city, Clutch only for `B2B_RE` keywords, enrichment per lead). Shown as a 0.7x-1.4x range plus time per source. Calibrated on real jobs.
- Running jobs show time left (`estimateEta`): pace measured by the dashboard in localStorage `jobPace.v1` (reset after a pause), blended with `estimateFor` until 3 searches finish; before that "rough estimate".
- "Entire Region (state)" in the city list ticks/unticks every city of that state (`data-region`), it no longer adds the state name as a city.
- Lead viewer (`extension/viewer.html`, `viewer/main.js`): filter chips (WhatsApp, phone, owner, email, website, LinkedIn), min rating/reviews, source, city. Copy/Download use the filtered rows (`-filtered-N.csv`).

## AI quality check (Dec 6, 2026)
- `src/utils/aiRelevance.ts` `aiCheckRows(rows, keywords)`: Claude (`AI_MODEL`, default `claude-haiku-5-5`) via plain `fetch`, batches of 40, 2 at a time, retries 429/5xx, stops on 400/401/403/404. Sends name, category, industry, site domain, 300 chars of About; never phones/emails. Sets `aiCheck` = "yes" / "unsure" / "no: reason" (CSV column). Topic only, no location judgment.
- Enabled by `ANTHROPIC_API_KEY` in `.env` (owner pastes it). `/api/health` returns `aiCheck: true/false`; the New Campaign checkbox (`toggle-ai-check`, request `aiQualityCheck`) is disabled without a key.
- Job end: runs after the WhatsApp filter; `buildResult` drops "no" leads from the clean files only (kept in Full). Existing jobs: More → "🤖 AI quality check" (`POST/GET /api/jobs/:id/ai-check`, `startAiCheck` in jobTools.ts). Viewer has an "AI check" filter.
- Tested with a mocked API and a bad key (graceful). Not yet tested with a real key.
- Running time: `updateJob` (jobStore.ts) adds the gap since the last save to `progress.activeMs` only while status is "running" (gaps capped at 15 min; `recoverJobs` passes `activeMs` so server downtime isn't counted). Dashboard shows "▶ Xh Ym running" (`activeRunMs` in main.js) next to "⏱ total". Jobs from before Dec 6 only count from their next resume. Dec 11: counted from `progress.activeAt` (not `updatedAt`), because resume-state and flag writes bump `updated_at` and made the counter jump back.

## AI keyword suggestions (Dec 6, 2026)
- New Campaign "✨ Suggest keywords": `POST /api/ai/suggest-keywords` (`src/routes/ai.routes.ts`, `src/utils/aiKeywords.ts`). Uses keywords + country + selected states; returns English local terms plus local-language groups (native script and romanized). Needs `ANTHROPIC_API_KEY`.
- Each suggestion carries its English meaning. The dashboard keeps it (localStorage `kwHints.v1`) and sends `keywordHints` with the job; `isKeywordAccurate(..., hint)` ORs those words in. Without it, local-language keywords lose nearly all leads, because Maps categories are read in English. A romanized keyword typed by hand has no hint.
- Tested with a mocked AI reply only, not with a real key.

## AI runs on NVIDIA, not Claude (Dec 6, 2026; replaces the Claude details above)
- Owner does not want paid credits. Both AI features use `askAI()` in `src/utils/aiRelevance.ts`: NVIDIA's free endpoint, `NVIDIA_API_KEY` in `.env`, model `nvidia/nemotron-3.5-super-vl-120b-a12b` (override: `NVIDIA_MODEL`). Requests start at least 1.7 s apart (about 40 a minute allowed). Free access is for prototyping.
- Quality check: pass 1 thinking off, batches of 25; pass 2 thinking on rechecks only the "no" leads, and anything it doesn't confirm becomes "unsure". Keywords use thinking on: thinking off gave unreadable or weak replies.
- Live test on the NY marketing job: 314 leads in 52 s, 8 removed, 21 unsure. Keywords took 35-44 s. `mistral-large-4` timed out at 90 s twice.

## Yellow Pages / Yelp lead quality (Dec 6, 2026)
- yellowpages.com and yelp.com return 403 to the scraper (not bypassed). Leads come only from search-result titles; Bing returns unrelated results and Yahoo refuses often, so volume is low. A site that refuses is left alone for 6 h, a search engine for 30 min (`refused` in directoryScraper.ts).
- Cause of wrong phones: the website lookup didn't unwrap Yahoo/Bing links and took any remaining link without checking (AcesRank got an insurance school's phone and email).
- `src/scraper/siteMatch.ts`: a searched website counts only if the business name is in its domain or title/h1/copyright, and the site mentions the city (`siteVerified`). Also real names (`listingName`), business pages only (`isBusinessPage`), and `dropUnprovenSite` (job end) clears unproven contacts on rows collected earlier, including paused jobs.
- `src/scraper/mapsLookup.ts` `completeFromMaps`: Yellow Pages/Yelp leads with no contact are looked up by name on Google Maps (max 10 per search); a similar name in the same city gives the real phone, website, address and category. Not found = no contact = dropped at job end.
- A number read from a website is only `websitePhone` (it used to be copied to `mapsPhone`, so one number counted as two sources). No made-up contact titles.
- `googleMaps.ts`: a search with one exact hit opens the place page directly; this used to return 0 results.
- Directory names must match a non-vague keyword word (`VAGUE` in relevanceFilter.ts).
- Tested live on 7 listings (3 found on Maps, all correct); not yet on a full job.

## Overture Maps source (Dec 7, 2026)
- `src/scraper/overture.ts` `searchOverture()`: free open business data, read with DuckDB (`@duckdb/node-api`) from Overture's public S3 files; no browser. Source value `overture`, also part of "all". Runs after Maps and before directories; leads whose phone or similar name is already collected are dropped.
- Each city (18 km box, confidence >= 0.6, not closed, has phone or email) is cached 30 days in `storage/overture/` (max 400 MB). Keyword -> categories is picked by the NVIDIA AI once and cached in `categories.json` (delete it to re-pick; picks vary between runs); without a key, word matching.
- A city name found in several states needs its state picked on New Campaign. The relevance filter accepts Overture leads as they are.
- Live test: car repair Surat 121, plumber Brooklyn 197, digital marketing Manhattan 500 (cap), roadside Central Delhi 1; 12-90 s for a new city, 5-20 s cached, ~160 MB RAM. Not yet run as a full job; phone accuracy not checked.

## Keyword filter for all spellings (Dec 7, 2026)
- `relevanceFilter.ts`: word roots and one spelling (`root`, `american`: jewellery/jewelry/jeweller, tyre/tire). Outlet words (`GENERIC`: store, brand, designer) and `QUALIFIER` words (gold, bridal) don't count when a main word is left. Renamed cities (`RENAMED`: Ahmednagar/Ahilyanagar...). LinkedIn's `isStrictTopicMatch` is unchanged.
- `src/utils/aiTerms.ts` `categoriesForKeyword()`: the AI lists fitting Google Maps categories once per keyword (cached in `storage/keyword-categories.json`); a Maps lead with one of them is kept. Runs alongside the search, waits at most 60 s, only widens the filter.

## Website enrichment froze on big jobs (Dec 7, 2026)
- Cause: the enrichment stage polled `getJob()` every 500 ms. On a running job that re-merges all collected leads (1.2 s at 4,217 leads), so the server was always busy and every site timed out. Never call `getJob()` in a polling loop; use a small SQL check like `isEnrichmentSkipped()` (jobStore.ts).
- During enrichment, Pause or Skip now ends the stage, keeps what was found so far, and finishes the job (WhatsApp filter, AI check, export).
- Active jobs have "⏭ Skip enrichment" (`POST /api/jobs/:id/skip-enrichment`): works before or during enrichment; also turns the email toggle off for a later Re-run.

## Renaming a job (Dec 12, 2026)
- The name box saves on Enter, 💾 or clicking away (Esc/❌ cancels). Before, leaving it open saved nothing and froze both job lists (`state.editingJobId`). `applyRenames` in main.js keeps the new name if an older list reply arrives late.
- `renameJob` (jobStore.ts) is a small SQL update and also renames a finished job's download files; a job renamed while running exports under the new name (`getCampaignName`).
