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
- Verify on a live run that Road Mech 24x7 (roadmech24x7.com) gets 919929983644 (contact page "OUR CONTACT NUMBER"), not 917678670468 (call-to-action buttons). This was only tested on a mock of the page.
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
- Possible duplicates when the same business comes from Google Maps and a directory under a slightly different name.
- "Download (Full Data)" file isn't updated by Re-enrich.
- Hosting: deploy files are in `deploy/` (Docker + Caddy, Oracle ARM A1.Flex). Oracle had no ARM capacity in Mumbai. Alternatives discussed: Codespaces, Hugging Face Spaces, Hetzner.
- The extension API URL is hardcoded to `http://127.0.0.1:3030` in `extension/popup.js` and `manifest.json`.
