function bool(v: string | undefined, fallback: boolean): boolean {
  if (v == null || v === "") return fallback;
  return ["1", "true", "yes", "on"].includes(v.toLowerCase());
}

function num(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export const CFG = {
  PORT: num(process.env.PORT, 3030),
  API_KEY: process.env.API_KEY || "",
  CAPTCHA_KEY: process.env.CAPTCHA_KEY || "",
  DB_PATH: process.env.DB_PATH || "./storage/app.db",

  MAX_PER_RUN: num(process.env.MAX_PER_RUN, 500),
  MAX_JOB_HISTORY: num(process.env.MAX_JOB_HISTORY, 100),
  DETAIL_CONCURRENCY: num(process.env.DETAIL_CONCURRENCY, 8),

  HEADLESS: bool(process.env.HEADLESS, true),
  MAX_STAGNANT_ROUNDS: num(process.env.MAX_STAGNANT_ROUNDS, 10),
  BATCH_SIZE: num(process.env.BATCH_SIZE, 15),
  INTER_RUN_DELAY_MS: num(process.env.INTER_RUN_DELAY_MS, 400),

  ENRICH_PAGE_TIMEOUT_MS: num(process.env.ENRICH_PAGE_TIMEOUT_MS, 10000),
  ENRICH_SETTLE_MS: num(process.env.ENRICH_SETTLE_MS, 1500),
  ENABLE_GOOGLE_FALLBACK: bool(process.env.ENABLE_GOOGLE_FALLBACK, false),

  PROXY_POOL: process.env.PROXY_POOL || "",
  PROXY_ROTATE_PER_SEARCH: bool(process.env.PROXY_ROTATE_PER_SEARCH, true),

  DEFAULT_WEBHOOK_URL: process.env.DEFAULT_WEBHOOK_URL || "",
  WEBHOOK_TIMEOUT_MS: num(process.env.WEBHOOK_TIMEOUT_MS, 15000),
  WEBHOOK_RETRY_MAX: num(process.env.WEBHOOK_RETRY_MAX, 3),
  WEBHOOK_RETRY_BASE_MS: num(process.env.WEBHOOK_RETRY_BASE_MS, 2000),

  MAX_CAMPAIGN_SEARCHES: num(process.env.MAX_CAMPAIGN_SEARCHES, 10000),
  DEFAULT_SCHEDULE_TIMEZONE: process.env.DEFAULT_SCHEDULE_TIMEZONE || "UTC",
  DEBUG: bool(process.env.DEBUG, false),

  AUTH_ALLOW_SIGNUP: bool(process.env.AUTH_ALLOW_SIGNUP, true),
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET || "change-me-access-secret",
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || "change-me-refresh-secret",
  JWT_ACCESS_TTL_SECONDS: num(process.env.JWT_ACCESS_TTL_SECONDS, 60 * 60 * 24 * 30), // 30 days
  JWT_REFRESH_TTL_SECONDS: num(process.env.JWT_REFRESH_TTL_SECONDS, 60 * 60 * 24 * 365), // 1 year
  PASSWORD_HASH_ITERATIONS: num(process.env.PASSWORD_HASH_ITERATIONS, 120000),
} as const;
