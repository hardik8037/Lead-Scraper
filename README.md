# Maps Lead Scraper

Production-oriented local Google Maps lead scraping system built with:

- **Node.js + TypeScript + Express** local API
- **Playwright** scraping and website enrichment
- **SQLite** for jobs and schedules
- **Chrome Extension (Manifest V3)** for campaign control
- **CSV / JSON exports** for lead delivery
- **Webhooks, pause/resume, dedup, schedules, proxy support**

---

## What this project is now

This project  includes:

- campaign execution across multiple categories and cities
- pause / resume support for long-running jobs
- SQLite-backed job history
- recurring schedules via cron
- webhook notifications
- website email / phone enrichment
- export viewer UI inside the extension
- proxy rotation and optional CAPTCHA solving
- deduplication across runs and within a run

The extension acts as the operator console. The local API does the heavy lifting. Scraping continues even after the popup closes because the browser extension is only the client; the local API owns the job lifecycle.

---

## Current project structure

```text
maps-lead-scraper/
├─ extension/
│  ├─ manifest.json
│  ├─ locations.js
│  ├─ popup.html
│  ├─ popup.css
│  ├─ popup.js
│  ├─ viewer.html
│  └─ viewer.js
├─ src/
│  ├─ scraper/
│  │  ├─ googleMaps.ts
│  │  ├─ enricher.ts
│  │  ├─ proxyPool.ts
│  │  └─ captcha.ts
│  ├─ services/
│  │  └─ webhook.ts
│  ├─ storage/
│  │  ├─ fileStore.ts
│  │  ├─ jobStore.ts
│  │  ├─ jobPersist.ts
│  │  ├─ scheduleStore.ts
│  │  └─ dedupStore.ts
│  ├─ utils/
│  │  └─ csv.ts
│  ├─ config.ts
│  ├─ scheduler.ts
│  ├─ server.ts
│  └─ types.ts
├─ storage/
│  ├─ exports/
│  ├─ jobs/
│  ├─ app.db
│  └─ seen-urls.json
├─ dist/
├─ .env.example
├─ .gitignore
├─ docker-compose.yml
├─ Dockerfile
├─ package.json
├─ README.md
└─ tsconfig.json
```

---

## Runtime architecture

### 1) Chrome Extension

The extension provides:

- campaign builder UI
- country / state / city selection
- schedule creation
- webhook testing
- live job status polling
- completed job history
- CSV viewer and CSV download

### 2) Local API

The local API:

- validates input
- creates jobs
- orchestrates multi-search campaigns
- supports pause / resume
- performs enrichment
- saves exports
- exposes health and history APIs
- triggers schedules
- posts completion webhooks

### 3) Scraper engine

The scraper layer:

- launches Playwright with stealth-ish browser settings
- searches Google Maps
- scrolls result feeds
- collects place URLs
- extracts place details
- optionally rotates proxies
- optionally attempts CAPTCHA solving

### 4) Persistence layer

Persistence is split across:

- **SQLite** for jobs and schedules
- **filesystem exports** for CSV and JSON results
- **filesystem dedup state** for seen URLs
- **optional filesystem paused-job snapshots**

---

## Current API surface

### Health
- `GET /api/health`

### Jobs
- `GET /api/jobs`
- `GET /api/jobs/:id`
- `GET /api/jobs/:id/errors`
- `POST /api/jobs/maps`
- `POST /api/jobs/:id/pause`
- `POST /api/jobs/:id/resume`

### Schedules
- `GET /api/schedules`
- `POST /api/schedules`
- `DELETE /api/schedules/:id`

### Webhooks
- `POST /api/webhook/test`

### Dedup tools
- `GET /api/dedup/stats`
- `DELETE /api/dedup`

---

## Environment variables

Copy `.env.example` to `.env`.

```env
PORT=3030
API_KEY=
CAPTCHA_KEY=
DB_PATH=./storage/app.db
HEADLESS=true
MAX_PER_RUN=120
MAX_JOB_HISTORY=100
DETAIL_CONCURRENCY=2
MAX_STAGNANT_ROUNDS=14
BATCH_SIZE=10
INTER_RUN_DELAY_MS=9000
ENRICH_PAGE_TIMEOUT_MS=10000
ENRICH_SETTLE_MS=1500
ENABLE_GOOGLE_FALLBACK=false
DEBUG=false

PROXY_POOL=
PROXY_ROTATE_PER_SEARCH=true

DEFAULT_WEBHOOK_URL=
WEBHOOK_TIMEOUT_MS=15000
WEBHOOK_RETRY_MAX=3
WEBHOOK_RETRY_BASE_MS=2000

DEFAULT_SCHEDULE_TIMEZONE=UTC
MAX_CAMPAIGN_SEARCHES=250
```

---

## AI setup (optional, free)

The AI features use NVIDIA's free API. Each user needs their own key, and `.env` is never committed.

1. Go to [build.nvidia.com](https://build.nvidia.com), sign in, open any model and click **Get API Key**.
2. In your `.env`, paste it after `NVIDIA_API_KEY=` (no quotes, no spaces).
3. Restart the server (`npm run dev` or `npm start`).
4. Check: `http://127.0.0.1:3030/api/health` shows `"aiCheck": true`.

Optional: `NVIDIA_MODEL=` picks another model (default `nvidia/nemotron-3.5-super-vl-120b-a12b`).

What the key turns on:
- **Best cities**: picks the 35 best cities per state for your keywords (without a key: biggest cities by population).
- **✨ Suggest keywords**: local terms and local-language keywords.
- **🤖 AI quality check**: removes leads that aren't the searched business type. Only name, category, website domain and About text are sent, never phones or emails.
- **Overture categories**: matches keywords to business categories (without a key: word matching).

The free tier is meant for prototyping and allows about 40 requests a minute; the app spaces its requests to stay under that.

---

## Local development

### Install

```bash
npm install
npx playwright install chromium
```

### Run in development

```bash
npm run dev
```

### Build and run

```bash
npm run build
npm start
```

### Health check

Open:

```text
http://127.0.0.1:3030/api/health
```

### Load the Chrome extension

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select the `extension` folder

---

## Production-ready refactor plan

The current code works, but the next step is to refactor it around clearer module boundaries.

### Current pain points

1. **`server.ts` owns too much**
   - HTTP routes
   - validation
   - campaign orchestration
   - pause / resume state transitions
   - scheduler startup
   - webhook triggering
   - app bootstrap

2. **`popup.js` owns too much**
   - DOM references
   - UI rendering
   - payload building
   - cron preset logic
   - history rendering
   - schedule rendering
   - API client calls
   - polling lifecycle

3. **Domain logic is spread by file type, not by feature**
   The code is grouped as `scraper/`, `storage/`, `services/`, `utils/`, but production maintenance will be easier if it is grouped by business capability such as `jobs`, `campaigns`, `schedules`, `exports`, `webhooks`, `scraping`, `enrichment`.

4. **Persistence strategy is mixed**
   Jobs and schedules live in SQLite, exports live in files, dedup state lives in JSON, and paused-job file persistence exists in a parallel module.

5. **The extension has a hardcoded API URL and API key placeholder**
   This is acceptable for local use, but production-friendly deployments should centralize client config.

6. **The README was written for the earlier MVP**
   It no longer describes the actual structure, features, or operating model.

---

## Recommended target architecture

### Repo layout

```text
maps-lead-scraper/
├─ extension/
│  ├─ manifest.json
│  ├─ shared/
│  │  ├─ api-client.js
│  │  ├─ config.js
│  │  └─ locations.js
│  ├─ popup/
│  │  ├─ popup.html
│  │  ├─ popup.css
│  │  ├─ popup-app.js
│  │  ├─ popup-state.js
│  │  ├─ popup-render.js
│  │  ├─ popup-actions.js
│  │  └─ schedule-builder.js
│  └─ viewer/
│     ├─ viewer.html
│     ├─ viewer-app.js
│     ├─ csv-parser.js
│     └─ table-view.js
├─ src/
│  ├─ app/
│  │  ├─ createApp.ts
│  │  ├─ http.ts
│  │  └─ middleware/
│  │     ├─ apiKey.ts
│  │     ├─ rateLimit.ts
│  │     ├─ securityHeaders.ts
│  │     └─ errorHandler.ts
│  ├─ config/
│  │  ├─ env.ts
│  │  └─ constants.ts
│  ├─ modules/
│  │  ├─ campaigns/
│  │  │  ├─ campaignRunner.ts
│  │  │  ├─ campaignFactory.ts
│  │  │  └─ campaignTypes.ts
│  │  ├─ jobs/
│  │  │  ├─ jobService.ts
│  │  │  ├─ jobRepository.ts
│  │  │  ├─ jobRoutes.ts
│  │  │  └─ jobMapper.ts
│  │  ├─ schedules/
│  │  │  ├─ scheduleService.ts
│  │  │  ├─ scheduleRepository.ts
│  │  │  ├─ scheduleRoutes.ts
│  │  │  └─ schedulerRuntime.ts
│  │  ├─ scraping/
│  │  │  ├─ mapsScraper.ts
│  │  │  ├─ browserFactory.ts
│  │  │  ├─ selectors.ts
│  │  │  ├─ captchaSolver.ts
│  │  │  └─ proxyService.ts
│  │  ├─ enrichment/
│  │  │  ├─ enrichmentService.ts
│  │  │  ├─ websiteExtractor.ts
│  │  │  └─ contactParser.ts
│  │  ├─ exports/
│  │  │  ├─ exportService.ts
│  │  │  ├─ csvWriter.ts
│  │  │  └─ exportRoutes.ts
│  │  ├─ dedup/
│  │  │  ├─ dedupService.ts
│  │  │  ├─ dedupRepository.ts
│  │  │  └─ dedupRoutes.ts
│  │  └─ webhooks/
│  │     ├─ webhookService.ts
│  │     └─ webhookRoutes.ts
│  ├─ shared/
│  │  ├─ types/
│  │  ├─ utils/
│  │  └─ errors/
│  ├─ index.ts
│  └─ worker.ts
├─ storage/
│  ├─ exports/
│  └─ app.db
├─ tests/
│  ├─ unit/
│  ├─ integration/
│  └─ fixtures/
└─ README.md
```

### Design rules for the refactor

- **routes should only parse request/response concerns**
- **services should own business rules**
- **repositories should own persistence**
- **scraper code should not know about Express**
- **extension UI should not know raw endpoint strings**
- **shared DTOs should be versioned and explicit**
- **every module should expose one clean public surface**

---

## Step-by-step migration order

### Phase 1 — Documentation and naming cleanup

Goal: make the project understandable without changing behavior.

Tasks:
- update README to match the real codebase
- rename project from “starter” language to current production direction
- normalize naming: `MAX_PER_RUN` vs `MAX_RESULTS_PER_RUN`, feature labels, folder descriptions
- create a short `docs/architecture.md` later if needed

### Phase 2 — Split the backend bootstrap from feature logic

Goal: shrink `server.ts`.

Tasks:
- create `src/index.ts` for process startup only
- create `src/app/createApp.ts` for Express wiring
- move middleware to dedicated files
- move all route definitions into feature route files
- keep existing endpoints unchanged during this phase

Outcome:
- no behavior change
- smaller entrypoint
- easier testing and ownership

### Phase 3 — Extract campaign/job orchestration into services

Goal: isolate long-running job logic.

Tasks:
- move `runCampaign`, `runJob`, `buildResult`, `checkpointState`, and job creation helpers into job/campaign services
- separate `JobService` from `CampaignRunner`
- keep repositories thin and pure
- formalize state transitions for `queued`, `running`, `paused`, `completed`, `failed`

Outcome:
- easier resume logic
- clearer pause/resume lifecycle
- less risk when changing job behavior

### Phase 4 — Refactor scraper internals

Goal: make Playwright logic more maintainable.

Tasks:
- extract browser/context factory from `googleMaps.ts`
- isolate selectors and parsing helpers
- isolate block detection / CAPTCHA handling
- isolate scroll and collection strategy
- isolate place-detail extraction

Outcome:
- selectors become easier to maintain
- scraper failures become easier to debug
- future Google Maps changes affect fewer files

### Phase 5 — Normalize persistence and state management

Goal: reduce storage fragmentation.

Tasks:
- keep jobs and schedules in SQLite
- decide whether paused-job filesystem snapshots are still needed
- either remove `jobPersist.ts` or integrate it deliberately as recovery backup
- consider moving dedup state into SQLite instead of JSON for auditability and simpler backups
- create repository interfaces for jobs, schedules, dedup, and exports

Outcome:
- fewer persistence patterns
- easier backup/restore story
- more predictable production operations

### Phase 6 — Refactor the extension into modules

Goal: shrink `popup.js` and improve UI maintainability.

Tasks:
- create a shared API client file
- split popup rendering, popup actions, polling, schedule builder, and state helpers
- move viewer CSV parsing/table logic into smaller modules
- centralize extension config like API base URL

Outcome:
- easier UI changes
- fewer regression risks in popup behavior
- cleaner viewer implementation

### Phase 7 — Harden configuration and contracts

Goal: prepare for more reliable deployments.

Tasks:
- validate env vars at startup
- centralize all config parsing in `config/env.ts`
- define explicit request/response DTOs for the extension API
- stop depending on loose body parsing conventions where possible
- document stable API payload shapes

Outcome:
- fewer configuration surprises
- easier extension/backend compatibility management

### Phase 8 — Add observability and tests

Goal: support production operations.

Tasks:
- add structured logging
- add request IDs / job IDs to logs consistently
- add unit tests for CSV, dedup, payload parsing, cron generation
- add integration tests for routes and repositories
- add scraper smoke tests with fixtures or mocks where possible

Outcome:
- safer releases
- faster debugging
- more confidence in refactors

---

## Recommended first refactor PRs

If this were my project, I would do these pull requests in order:

### PR 1
- update README
- create `src/index.ts`
- move Express app creation into `src/app/createApp.ts`

### PR 2
- extract route files: jobs, schedules, health, webhook, dedup
- keep all service logic unchanged

### PR 3
- extract `JobService` and `CampaignRunner`
- reduce `server.ts` to route wiring only

### PR 4
- split `popup.js` into API client + render + actions + schedule logic

### PR 5
- split `googleMaps.ts` into browser factory, selectors, parser, collector, extractor

### PR 6
- decide the future of `jobPersist.ts`
- move dedup state to SQLite if you want one primary persistence engine

---

## Immediate cleanup recommendations

These are the highest-value improvements right now:

1. **Update README**
2. **Split `server.ts` first**
3. **Split `popup.js` second**
4. **Move config parsing into its own module namespace**
5. **Normalize storage strategy**
6. **Add structured logs before deeper scraper changes**

---

## Docker

Current compose file exposes the API on port `3030` and mounts `./storage` into the container:

```yaml
version: "3.9"
services:
  scraper:
    build: .
    ports:
      - "3030:3030"
    env_file:
      - .env
    volumes:
      - ./storage:/app/storage
    restart: unless-stopped
```

This is fine for local self-hosting. For stronger production deployment, add:

- container healthcheck
- non-root user
- secret injection strategy
- log forwarding
- persistent volume policy

---

## Known next decisions

Before deeper refactoring, decide these architectural choices:

1. Should the extension remain the main UI, or should a web dashboard replace it later?
2. Should dedup state move fully into SQLite?
3. Should exports remain file-based, or also be indexed in SQLite?
4. Should scraping run in the API process, or in a separate worker process?
5. Should proxy and CAPTCHA providers become pluggable adapters?

---

## Summary

This project already has a strong functional base. The next step is not “add more features first”; it is to **separate responsibilities cleanly** so that adding features later becomes safer.

Best next move:

- **first refactor the backend entrypoint and routes**
- **then split popup.js**
- **then modularize the scraper internals**
- **then normalize persistence and configuration**

That order gives the best balance of low risk and long-term payoff.
