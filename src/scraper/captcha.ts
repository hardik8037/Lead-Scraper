// src/scraper/captcha.ts
// ─────────────────────────────────────────────────────────────────────────────
// Solves Google's "unusual traffic" reCAPTCHA page using the 2captcha service.
// Skipped silently when CFG.CAPTCHA_KEY is empty.
// ─────────────────────────────────────────────────────────────────────────────
import { Page } from "playwright";
import { CFG } from "../config";

const SUBMIT_URL = "https://2captcha.com/in.php";
const RESULT_URL = "https://2captcha.com/res.php";
const POLL_INTERVAL = 5000;  // ms between result polls
const MAX_POLLS     = 36;    // 36 × 5s = 3 minutes max

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

/** Extract the reCAPTCHA sitekey from the page if present */
async function getSiteKey(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el =
      document.querySelector('[data-sitekey]')             ||
      document.querySelector('.g-recaptcha')               ||
      document.querySelector('iframe[src*="recaptcha"]');

    if (el) {
      const key = (el as HTMLElement).dataset?.sitekey ||
        (el as HTMLIFrameElement).src?.match(/[?&]k=([^&]+)/)?.[1] || "";
      return key;
    }
    return "";
  }).catch(() => "");
}

/**
 * Attempts to solve the CAPTCHA on the current page.
 * Returns true if solved and the page navigated past the CAPTCHA,
 * false if skipped (no key configured / unsolvable).
 */
export async function solveCaptcha(page: Page, isPaused?: () => boolean): Promise<boolean> {
  if (!CFG.CAPTCHA_KEY) return false;

  const pageUrl  = page.url();
  const siteKey  = await getSiteKey(page);

  if (!siteKey) {
    console.warn("[captcha] No sitekey found — cannot auto-solve");
    return false;
  }

  console.log("[captcha] Submitting to 2captcha…");

  // ── Step 1: submit task ────────────────────────────────────────────────────
  let taskId = "";
  try {
    const params = new URLSearchParams({
      key:        CFG.CAPTCHA_KEY,
      method:     "userrecaptcha",
      googlekey:  siteKey,
      pageurl:    pageUrl,
      json:       "1",
    });
    const res = await fetch(`${SUBMIT_URL}?${params.toString()}`);
    const body = await res.json() as { status: number; request: string };
    if (body.status !== 1) {
      console.warn("[captcha] Submit failed:", body.request);
      return false;
    }
    taskId = body.request;
  } catch (e) {
    console.warn("[captcha] Submit error:", e);
    return false;
  }

  // ── Step 2: poll for solution ──────────────────────────────────────────────
  let token = "";
  for (let i = 0; i < MAX_POLLS; i++) {
    if (isPaused?.()) throw new Error("PAUSED");
    await sleep(POLL_INTERVAL);
    try {
      const params = new URLSearchParams({
        key:    CFG.CAPTCHA_KEY,
        action: "get",
        id:     taskId,
        json:   "1",
      });
      const res  = await fetch(`${RESULT_URL}?${params.toString()}`);
      const body = await res.json() as { status: number; request: string };
      if (body.request === "CAPCHA_NOT_READY") continue;
      if (body.status === 1) { token = body.request; break; }
      console.warn("[captcha] Poll error:", body.request);
      return false;
    } catch { continue; }
  }

  if (!token) {
    console.warn("[captcha] Timed out waiting for solution");
    return false;
  }

  // ── Step 3: inject solution into page ─────────────────────────────────────
  console.log("[captcha] Injecting solution…");
  try {
    await page.evaluate((t: string) => {
      // Set the g-recaptcha-response textarea
      const el = document.getElementById("g-recaptcha-response") as HTMLTextAreaElement | null;
      if (el) { el.style.display = "block"; el.value = t; }

      // Call the recaptcha callback if available
      const gr = (window as any).___grecaptcha_cfg;
      if (gr) {
        const clients = gr.clients || {};
        for (const key of Object.keys(clients)) {
          const client = clients[key];
          for (const subKey of Object.keys(client)) {
            const cb = client[subKey]?.callback;
            if (typeof cb === "function") { cb(t); break; }
          }
        }
      }

      // Generic submit approach
      const form = document.querySelector("form");
      if (form) form.submit();
    }, token);

    await page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 15000 })
      .catch(() => {});

    console.log("[captcha] Solution injected. New URL:", page.url());
    return true;
  } catch (e) {
    console.warn("[captcha] Injection error:", e);
    return false;
  }
}
