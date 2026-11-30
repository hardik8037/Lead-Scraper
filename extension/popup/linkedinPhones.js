/* linkedinPhones.js: reads the LinkedIn "Phone" field of a job's LinkedIn leads in the user's own
 * logged-in Chrome. Each About page opens in a background tab, one at a time, with random 8-15 s pauses
 * and a daily cap. The number is saved to the job as the main phone (server: /api/jobs/:id/linkedin-phone).
 * Risk: these are still automated visits on the user's LinkedIn account. Keep DAILY_CAP low.
 */

const DAILY_CAP = 60;
const PAUSE_MIN_MS = 8000;
const PAUSE_MAX_MS = 15000;
const running = new Map(); // jobId -> { stop: boolean }

const sleep = ms => new Promise(r => setTimeout(r, ms));
const todayKey = () => `li-phone-count-${new Date().toISOString().slice(0, 10)}`;

function usedToday() {
  try { return Number(localStorage.getItem(todayKey()) || 0); } catch { return 0; }
}
function addUsed() {
  try { localStorage.setItem(todayKey(), String(usedToday() + 1)); } catch { /* ignore */ }
}

function waitForTabLoad(tabId, timeoutMs) {
  return new Promise(resolve => {
    const done = () => { chrome.tabs.onUpdated.removeListener(listener); clearTimeout(t); resolve(); };
    const listener = (id, info) => { if (id === tabId && info.status === "complete") done(); };
    const t = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
  });
}

// Runs inside the LinkedIn tab. Waits up to 12 s for the page, then finds the "Phone" label
// (any element whose own text is exactly "Phone") and takes the first phone-like text after it.
// Falls back to tel: links. Returns a reason when nothing is found, for the activity log.
async function readLinkedInPhone() {
  const clean = s => (s || "").replace(/\s+/g, " ").trim();
  const PHONE_RE = /\+?\d[\d\s().-]{7,17}\d/;
  if (/authwall|login|checkpoint|signup|uas\//.test(location.pathname)) return { blocked: "login" };

  const findLabel = () => {
    const els = document.querySelectorAll("main dt, main h3, main span, main div, main p, dt, h3");
    for (const el of els) {
      if (el.children.length > 2) continue;
      if (/^phone$/i.test(clean(el.textContent))) return el;
    }
    return null;
  };

  let label = null;
  for (let i = 0; i < 24 && !label; i++) {
    label = findLabel();
    if (!label) {
      // scroll a little: the About details can load lazily
      window.scrollBy(0, 600);
      await new Promise(r => setTimeout(r, 500));
    }
  }

  if (label) {
    // Walk forward through the document from the label and take the first phone-like text.
    const start = label.closest("dt") || label;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    walker.currentNode = start;
    let steps = 0, node;
    while ((node = walker.nextNode()) && steps++ < 40) {
      if (start.contains(node)) continue;
      const m = clean(node.textContent).match(PHONE_RE);
      if (m) return { phone: m[0], via: "label" };
    }
    return { phone: "", reason: "label without number" };
  }

  const tel = document.querySelector("main a[href^='tel:'], a[href^='tel:']");
  if (tel) return { phone: tel.getAttribute("href").replace(/^tel:/, ""), via: "tel" };

  const mainText = clean((document.querySelector("main") || document.body).innerText);
  if (mainText.length < 200) return { phone: "", noDetails: true, reason: "page not loaded" };
  return { phone: "", reason: "no Phone field" };
}

export function isLinkedInRunActive(jobId) {
  return running.has(jobId);
}

export async function runLinkedInPhones(jobId, btn, { api, showToast, addActivity }) {
  // Second click while running = stop.
  if (running.has(jobId)) {
    running.get(jobId).stop = true;
    btn.textContent = "Stopping...";
    return;
  }
  if (!chrome?.scripting || !chrome?.tabs) {
    showToast("Reload the extension: it needs the new 'scripting' permission.");
    return;
  }

  const { targets } = await api.getLinkedInTargets(jobId);
  const todo = (targets || []).filter(t => !t.checked);
  if (!todo.length) { showToast("No unchecked LinkedIn leads in this job."); return; }

  const left = DAILY_CAP - usedToday();
  if (left <= 0) { showToast(`Daily LinkedIn limit (${DAILY_CAP}) reached. Try again tomorrow.`); return; }
  const batch = todo.slice(0, left);

  const ctl = { stop: false };
  running.set(jobId, ctl);
  const label = btn.textContent;
  let found = 0, done = 0;
  const reasons = {};
  addActivity(`LinkedIn phones: checking ${batch.length} leads in your Chrome (one at a time).`, "info");
  showToast(`Checking ${batch.length} LinkedIn pages. Click the button again to stop.`);

  try {
    for (const t of batch) {
      if (ctl.stop) break;
      btn.textContent = `LinkedIn ${done}/${batch.length} (stop)`;
      let tab;
      let result = { phone: "" };
      try {
        tab = await chrome.tabs.create({ url: `${t.url}/about/`, active: false });
        await waitForTabLoad(tab.id, 25000);
        const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readLinkedInPhone });
        result = res?.result || { phone: "" };
      } catch (e) {
        console.warn("[linkedin-phones]", t.url, e);
      } finally {
        if (tab?.id != null) chrome.tabs.remove(tab.id).catch(() => {});
      }
      addUsed();
      done++;

      if (result.blocked === "login") {
        showToast("You're not logged in to LinkedIn in this Chrome. Log in and try again.");
        addActivity("LinkedIn phones stopped: not logged in.", "warning");
        break;
      }
      const why = result.phone ? `found (${result.via})` : (result.reason || "error");
      reasons[why] = (reasons[why] || 0) + 1;
      console.log("[linkedin-phones]", t.name, "->", result.phone || "-", why);
      if (!result.noDetails) {
        const saved = await api.saveLinkedInPhone(jobId, { index: t.index, url: t.url, phone: result.phone || "" }).catch(() => null);
        if (saved?.updated) found++;
      }
      if (usedToday() >= DAILY_CAP) { showToast(`Daily LinkedIn limit (${DAILY_CAP}) reached.`); break; }
      if (!ctl.stop) await sleep(PAUSE_MIN_MS + Math.random() * (PAUSE_MAX_MS - PAUSE_MIN_MS));
    }
  } finally {
    running.delete(jobId);
    btn.textContent = label;
    showToast(`LinkedIn phones: ${found} numbers from ${done} pages.`);
    const summary = Object.entries(reasons).map(([k, v]) => `${k}: ${v}`).join(", ");
    addActivity(`LinkedIn phones done: ${found} numbers from ${done} pages (today ${usedToday()}/${DAILY_CAP}). ${summary}`, "success");
  }
}
export { readLinkedInPhone };
