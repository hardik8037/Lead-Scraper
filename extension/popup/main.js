import { api, login, register, logout, getCurrentUser, getSavedAuth } from "./api.js";
import { setLocal } from "../shared/storage.js";
import { injectIcons } from "../shared/icons.js";
import { initTheme, bindThemeButtons } from "../shared/theme.js";
import { runLinkedInPhones } from "./linkedinPhones.js";

/* ─── State ─────────────────────────────────────────────────────────────── */
const state = {
  jobs: [],
  schedules: [],
  selectedStates: new Set(),
  selectedCities: new Set(),
  pollTimer: null,
  autoRefresh: true,
  maxCampaignSearches: 10000,
  activityLog: [],       // { time, message, type }
  renamed: {},           // jobId -> { name, at }
  globalErrorLog: [],    // { jobId, jobName, time, message, url }
  expandedErrors: {},    // jobId → boolean
};

/* ─── Helpers ───────────────────────────────────────────────────────────── */
const $ = id => document.getElementById(id);
const numFmt = v => Number(v || 0).toLocaleString();
const fmtDate = v => (v ? new Date(v).toLocaleString() : "-");
const fmtTime = v => {
  if (!v) return "";
  const d = new Date(v);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
};
const slugify = v => String(v || "leads").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const esc = v => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function elapsed(startIso, endIso) {
  if (!startIso) return "-";
  const ms = (endIso ? new Date(endIso).getTime() : Date.now()) - new Date(startIso).getTime();
  if (ms < 0) return "-";
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}h ${m % 60}m`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

/* Live time-left for a running job.
 * Pace = real seconds per finished search, measured while this dashboard watches the job
 * (kept in localStorage, reset after a pause so paused time is not counted).
 * Before the first search finishes, falls back to the source-based estimate (estimateFor). */
const PACE_KEY = "jobPace.v1";
let paceStore = (() => { try { return JSON.parse(localStorage.getItem(PACE_KEY) || "{}"); } catch { return {}; } })();
function savePace() { try { localStorage.setItem(PACE_KEY, JSON.stringify(paceStore)); } catch {} }

function trackPace(job) {
  const p = job.progress || {};
  const done = Number(p.processedRuns ?? 0);
  const now = Date.now();
  let r = paceStore[job.id];
  if (job.status !== "running") {
    if (r) { r.stale = true; savePace(); }
    return null;
  }
  if (!r || r.stale || done < r.firstDone) {
    r = paceStore[job.id] = { firstAt: now, firstDone: done, lastDone: done, lastAt: now };
    savePace();
  } else if (done !== r.lastDone) {
    r.lastDone = done; r.lastAt = now; savePace();
  }
  return r;
}

/** True while an active job still has website checks (email enrichment) ahead or in progress. */
function canSkipEnrichment(job) {
  if (!["running", "queued", "paused"].includes(job.status) || !job.request || job.request.enableEmailEnrichment === false) return false;
  const p = job.progress || {};
  return p.stage !== "saving-export" && !/^AI quality check/.test(p.message || "");
}
const skipEnrichBtn = job => canSkipEnrichment(job)
  ? `<button class="btn btn-secondary btn-sm" data-skip-enrich="${esc(job.id)}" title="Don't check business websites. Details already found are kept."><span class="btn-label">⏭ Skip enrichment</span></button>` : "";

/** Time the job has actually been running (paused time excluded), from progress.activeMs + time since last save. */
function activeRunMs(job) {
  const p = job.progress || {};
  if (p.activeMs === undefined || p.activeMs === null) return null;
  let ms = Number(p.activeMs) || 0;
  const since = p.activeAt || job.updatedAt;
  if (job.status === "running" && since) ms += Math.min(Math.max(0, Date.now() - new Date(since).getTime()), 15 * 60000);
  return ms;
}
function fmtMs(ms) {
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
  if (h > 0) return `${h}h ${m % 60}m`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

function estimateEta(job) {
  const p = job.progress || {};
  const total = Number(p.totalRuns ?? 0);
  const done = Number(p.processedRuns ?? 0);
  const r = trackPace(job);
  if (!r || !total) return "";
  const remaining = total - done;
  if (remaining <= 0) return "Finishing up (merging & enrichment)...";

  const now = Date.now();
  const finishedSinceWatch = r.lastDone - r.firstDone;
  let perRun, basis;
  if (finishedSinceWatch >= 1) {
    perRun = (r.lastAt - r.firstAt) / finishedSinceWatch / 1000;
    basis = "current pace";
    // Blend with the source-based estimate until a few searches have finished.
    const req = job.request || {};
    const plan = estimateFor({ kws: req.categories || [], ci: 1, srcs: expandSources(req.sources, req.country), maxLeads: req.maxPerSearch || 500, enrich: req.enableEmailEnrichment || req.enablePhoneEnrichment });
    const planPerRun = plan.seconds / Math.max(1, (req.categories || []).length);
    if (finishedSinceWatch < 3 && planPerRun > 0) perRun = (perRun * finishedSinceWatch + planPerRun) / (finishedSinceWatch + 1);
  } else {
    const req = job.request || {};
    const plan = estimateFor({ kws: req.categories || [], ci: 1, srcs: expandSources(req.sources, req.country), maxLeads: req.maxPerSearch || 500, enrich: req.enableEmailEnrichment || req.enablePhoneEnrichment });
    perRun = plan.seconds / Math.max(1, (req.categories || []).length);
    basis = "rough estimate";
  }
  if (!Number.isFinite(perRun) || perRun <= 0) return "";
  const inCurrent = Math.min((now - r.lastAt) / 1000, perRun * 0.9); // time already spent on the running search
  const left = Math.max(30, remaining * perRun - inCurrent);
  return `~${fmtDuration(left)} left (${basis})`;
}

/* ─── Element cache ─────────────────────────────────────────────────────── */
const els = {};
function cacheEls() {
  const ids = [
    "auth-screen", "app-screen", "auth-message",
    "login-form", "register-form", "login-btn", "register-btn",
    "login-email", "login-password", "register-email", "register-password",
    "auth-server-dot", "auth-server-status", "auth-db-status", "auth-proxy-status",
    "server-dot", "server-status",
    "metric-total-leads", "metric-active-jobs", "metric-total-errors",
    "kpi-sqlite", "kpi-scheduler", "kpi-proxies", "kpi-dedup",
    "user-name", "user-email", "user-avatar",
    "auto-refresh-toggle",
    "campaign-name",
    "category-input", "country-picker", "country-trigger", "country-selected-text", "country-dropdown", "country-options-list", "country-search", "country-select", "state-picker", "state-trigger", "state-selected-text", "state-dropdown", "state-search", "state-options-list", "state-summary", "state-select", "city-search", "city-list", "city-summary",
    "toggle-email", "toggle-phone", "webhook-input", "test-webhook-btn", "max-per-city-input", "source-picker", "source-trigger", "source-selected-text", "source-dropdown", "source-options-list", "source-summary", "select-all-sources-btn", "clear-sources-btn", "toggle-email-verify", "toggle-whatsapp", "toggle-whatsapp-only",
    "schedule-toggle", "schedule-config", "schedule-name", "schedule-preset",
    "schedule-timezone", "schedule-time", "weekday-wrap", "schedule-weekday",
    "custom-cron-wrap", "schedule-cron", "cron-preview",
    "search-plan", "run-campaign-btn", "save-schedule-btn",
    "active-jobs-grid", "activity-feed",
    "bulk-pause-btn", "bulk-cancel-btn", "bulk-resume-btn",
    "jobs-loading", "jobs-list", "jobs-select-all", "delete-selected-jobs-btn", "jobs-status-filter", "jobs-search-input", "export-all-btn",
    "schedule-loading", "schedule-list",
    "logs-feed", "logs-search-input", "logs-job-filter", "copy-logs-btn",
    "toast",
  ];
  ids.forEach(id => { els[id] = $(id); });
}

/* ─── Custom UI Prompt ──────────────────────────────────────────────────── */
function uiConfirm(message) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.style = "position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;z-index:9999;backdrop-filter:blur(4px);";
    
    const modal = document.createElement("div");
    modal.style = "background:#1e1e24;border:1px solid rgba(255,255,255,0.1);border-radius:12px;padding:24px;max-width:320px;text-align:center;box-shadow:0 10px 25px rgba(0,0,0,0.5);";
    
    const text = document.createElement("div");
    text.style = "margin-bottom:20px;font-size:15px;color:#fff;";
    text.textContent = message;
    
    const btnRow = document.createElement("div");
    btnRow.style = "display:flex;gap:12px;justify-content:center;";
    
    const btnCancel = document.createElement("button");
    btnCancel.className = "btn btn-secondary";
    btnCancel.textContent = "Cancel";
    
    const btnOk = document.createElement("button");
    btnOk.className = "btn btn-primary";
    btnOk.style = "background:#ef4444;border-color:#ef4444;";
    btnOk.textContent = "Confirm";
    
    const cleanup = () => { if (document.body.contains(overlay)) document.body.removeChild(overlay); };
    
    btnCancel.addEventListener("click", () => { cleanup(); resolve(false); });
    btnOk.addEventListener("click", () => { cleanup(); resolve(true); });
    
    btnRow.appendChild(btnCancel);
    btnRow.appendChild(btnOk);
    modal.appendChild(text);
    modal.appendChild(btnRow);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  });
}

/* ─── Toast ─────────────────────────────────────────────────────────────── */
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove("hidden");
  clearTimeout(showToast.t);
  showToast.t = setTimeout(() => els.toast.classList.add("hidden"), 2800);
}

/* ─── Auth helpers ──────────────────────────────────────────────────────── */
function setAuthMessage(msg = "", kind = "error") {
  if (!msg) { els["auth-message"].className = "inline-message hidden"; return; }
  els["auth-message"].className = `inline-message ${kind}`;
  els["auth-message"].textContent = msg;
}

function setAuthMode(mode) {
  document.querySelectorAll(".auth-tab").forEach(b => b.classList.toggle("active", b.dataset.authMode === mode));
  els["login-form"].classList.toggle("hidden", mode !== "login");
  els["register-form"].classList.toggle("hidden", mode !== "register");
  setAuthMessage("");
}

function setAppVisible(visible) {
  els["auth-screen"].classList.toggle("hidden", visible);
  els["app-screen"].classList.toggle("hidden", !visible);
}

function setTab(tab) {
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === `tab-${tab}`));
}

function setBusy(btn, busy, label) {
  if (!btn) return;
  const l = btn.querySelector(".btn-label");
  const s = btn.querySelector(".btn-spinner");
  if (l && !btn.dataset.label) btn.dataset.label = l.textContent;
  if (l && label) l.textContent = busy ? label : btn.dataset.label;
  if (s) s.classList.toggle("hidden", !busy);
  btn.disabled = busy;
}

/* ─── Activity log ──────────────────────────────────────────────────────── */
function addActivity(msg, type = "info") {
  state.activityLog.unshift({ time: new Date().toISOString(), message: msg, type });
  if (state.activityLog.length > 50) state.activityLog.length = 50;
  renderActivityFeed();
}

function renderActivityFeed() {
  if (!state.activityLog.length) {
    els["activity-feed"].innerHTML = '<div class="empty-state small">Activity will appear here when jobs are running.</div>';
    return;
  }
  els["activity-feed"].innerHTML = state.activityLog.slice(0, 20).map(e => `
    <div class="activity-item">
      <span class="activity-dot ${esc(e.type)}"></span>
      <span class="activity-time">${esc(fmtTime(e.time))}</span>
      <span>${esc(e.message)}</span>
    </div>
  `).join("");
}

/* ─── Dynamic Locations ─────────────────────────────────────────────────── */
const locationCache = {
  countries: null,
  states: {},
  cities: {},
  currentCities: [],
  currentStateName: "",
};

async function fetchCountries() {
  if (locationCache.countries) return locationCache.countries;
  try {
    const res = await api.getCountries();
    locationCache.countries = res.countries || [];
    return locationCache.countries;
  } catch {
    return (window.LOCATIONS?.countries) || [];
  }
}

async function fetchStates(countryCode) {
  if (!countryCode) return [];
  if (locationCache.states[countryCode]) return locationCache.states[countryCode];
  try {
    const res = await api.getStates(countryCode);
    if (res.states?.length) {
      locationCache.states[countryCode] = res.states;
      return locationCache.states[countryCode];
    }
  } catch {}
  
  const localStates = (window.LOCATIONS?.states?.[countryCode] || []).map(s => ({
    code: s.name,
    name: s.name,
  }));
  locationCache.states[countryCode] = localStates;
  return localStates;
}

async function fetchCities(countryCode, stateCode) {
  if (!countryCode) return [];
  const key = `${countryCode}_${stateCode || "ALL"}`;
  if (locationCache.cities[key]) return locationCache.cities[key];

  try {
    const res = await api.getCities(countryCode, stateCode);
    if (res.cities?.length) {
      locationCache.cities[key] = res.cities;
      locationCache.prominent = locationCache.prominent || {};
      locationCache.prominent[key] = res.prominent || [];
      return locationCache.cities[key];
    }
  } catch {}

  const localStates = window.LOCATIONS?.states?.[countryCode] || [];
  const matched = localStates.find(
    s => s.name === stateCode || s.name.toLowerCase() === (stateCode || "").toLowerCase()
  );
  const cities = matched?.cities || (localStates[0]?.cities || []);
  locationCache.cities[key] = cities;
  return cities;
}

async function renderCountries(query = "") {
  const list = await fetchCountries();
  const q = (query || "").trim().toLowerCase();
  const filtered = q ? list.filter(c => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)) : list;

  const currentVal = els["country-select"].value;

  els["country-select"].innerHTML = [
    '<option value="">Select country</option>',
    ...list.map(c => `<option value="${esc(c.code)}" ${c.code === currentVal ? "selected" : ""}>${esc(c.flag || "")} ${esc(c.name)}</option>`),
  ].join("");

  if (els["country-options-list"]) {
    if (!filtered.length) {
      els["country-options-list"].innerHTML = '<div class="empty-state small">No countries match</div>';
    } else {
      els["country-options-list"].innerHTML = filtered.map(c =>
        `<div class="custom-select-option ${c.code === currentVal ? "selected" : ""}" data-code="${esc(c.code)}" data-name="${esc(c.name)}" data-flag="${esc(c.flag || "")}">
          <span>${esc(c.flag || "")}</span>
          <span>${esc(c.name)}</span>
        </div>`
      ).join("");
    }
  }
}

function selectCountry(code, name, flag) {
  els["country-select"].value = code;
  if (els["country-selected-text"]) {
    els["country-selected-text"].innerHTML = code ? `${esc(flag || "")} ${esc(name)}` : "Select country";
  }
  state.selectedStates.clear();
  state.selectedCities.clear();
  locationCache.currentCities = [];
  locationCache.currentStateName = "";
  closeCountryDropdown();
  renderStates();
}

function toggleCountryDropdown() {
  if (!els["country-dropdown"]) return;
  const isHidden = els["country-dropdown"].classList.contains("hidden");
  if (isHidden) {
    els["country-dropdown"].classList.remove("hidden");
    els["country-picker"]?.classList.add("open");
    if (els["country-search"]) {
      els["country-search"].value = "";
      renderCountries("");
      els["country-search"].focus();
    }
  } else {
    closeCountryDropdown();
  }
}

function closeCountryDropdown() {
  els["country-dropdown"]?.classList.add("hidden");
  els["country-picker"]?.classList.remove("open");
}

async function renderStates(query = "") {
  const cc = els["country-select"].value;
  if (!cc) {
    state.selectedStates.clear();
    if (els["state-options-list"]) els["state-options-list"].innerHTML = '<div class="empty-state small">Select a country first</div>';
    if (els["state-selected-text"]) els["state-selected-text"].textContent = "Select states";
    if (els["state-summary"]) els["state-summary"].textContent = "0 selected";
    locationCache.currentCities = [];
    locationCache.currentStateName = "";
    state.selectedCities.clear();
    renderCities();
    updatePlan();
    return;
  }

  const states = await fetchStates(cc);
  const q = (query || "").trim().toLowerCase();
  const filtered = q ? states.filter(s => s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q)) : states;

  if (els["state-options-list"]) {
    if (!filtered.length) {
      els["state-options-list"].innerHTML = '<div class="empty-state small">No states match</div>';
    } else {
      els["state-options-list"].innerHTML = filtered.map(s => {
        const val = s.code || s.name;
        const isChecked = state.selectedStates.has(val);
        return `<div class="custom-select-option ${isChecked ? "selected" : ""}" data-code="${esc(val)}" data-name="${esc(s.name)}">
          <input type="checkbox" ${isChecked ? "checked" : ""}>
          <span>${esc(s.name)}</span>
        </div>`;
      }).join("");
    }
  }

  const selectedCount = state.selectedStates.size;
  if (els["state-summary"]) {
    els["state-summary"].textContent = `${selectedCount} selected`;
  }

  if (els["state-selected-text"]) {
    if (!selectedCount) {
      els["state-selected-text"].textContent = "Select states";
      locationCache.currentCities = [];
      state.selectedCities.clear();
      renderCities();
      updatePlan();
    } else {
      const selectedNames = Array.from(state.selectedStates).map(code => {
        const found = states.find(s => (s.code || s.name) === code);
        return found ? found.name : code;
      });
      els["state-selected-text"].textContent = selectedNames.length <= 2 
        ? selectedNames.join(", ") 
        : `${selectedNames.slice(0, 2).join(", ")} (+${selectedNames.length - 2} more)`;
    }
  }
}

function toggleStateDropdown() {
  if (!els["state-dropdown"]) return;
  const isHidden = els["state-dropdown"].classList.contains("hidden");
  if (isHidden) {
    els["state-dropdown"].classList.remove("hidden");
    els["state-picker"]?.classList.add("open");
    if (els["state-search"]) {
      els["state-search"].value = "";
      renderStates("");
      els["state-search"].focus();
    }
  } else {
    closeStateDropdown();
  }
}

function closeStateDropdown() {
  els["state-dropdown"]?.classList.add("hidden");
  els["state-picker"]?.classList.remove("open");
}

async function toggleSelectState(code, name) {
  if (state.selectedStates.has(code)) {
    state.selectedStates.delete(code);
  } else {
    state.selectedStates.add(code);
  }
  renderStates(els["state-search"]?.value || "");
  await handleStateChange();
}

async function handleStateChange() {
  const cc = els["country-select"].value;
  if (!cc || !state.selectedStates.size) {
    locationCache.currentStateName = "";
    locationCache.currentCities = [];
    state.selectedCities.clear();
    renderCities();
    updatePlan();
    return;
  }

  els["city-list"].innerHTML = '<div class="empty-state">Loading cities...</div>';

  const allStateCodes = Array.from(state.selectedStates);
  const cityPromises = allStateCodes.map(code => fetchCities(cc, code));
  const citiesArray = await Promise.all(cityPromises);

  const combinedCities = [...new Set(citiesArray.flat())];
  locationCache.currentCities = combinedCities;

  // Auto-select major cities sized to the keyword (citiesForKeywords), never the first 30 A-Z.
  userPickedCities = false;
  state.selectedCities = new Set(allStateCodes.flatMap(code => citiesForKeywords((locationCache.prominent || {})[`${cc}_${code}`] || [])));
  renderCities();
  updatePlan();
  scheduleBestCities(); // then swap in the cities that fit the keywords
}

function renderCities() {
  const all = locationCache.currentCities || [];
  const selectedStateCodes = Array.from(state.selectedStates);

  if (!selectedStateCodes.length) {
    els["city-list"].innerHTML = '<div class="empty-state">Select a state to view cities.</div>';
    els["city-summary"].textContent = "0 selected";
    return;
  }

  if (!all.length) {
    els["city-list"].innerHTML = '<div class="empty-state">No cities found for selected state(s).</div>';
    els["city-summary"].textContent = "0 selected";
    return;
  }

  const q = els["city-search"].value.trim().toLowerCase();
  const vis = all.filter(c => c.toLowerCase().includes(q));
  const sc = state.selectedCities;

  els["city-summary"].textContent = `${sc.size} of ${all.length} selected`;

  let stateHeadersHtml = "";
  const cc = els["country-select"].value;
  const statesList = locationCache.states[cc] || [];

  selectedStateCodes.forEach(code => {
    const sObj = statesList.find(s => (s.code || s.name) === code);
    const sName = sObj ? sObj.name : code;
    // "Entire Region" = tick/untick every city of that state (not one state-wide search).
    const stCities = (locationCache.cities || {})[`${cc}_${code}`] || [];
    const nSel = stCities.filter(c => sc.has(c)).length;
    const stateChecked = stCities.length > 0 && nSel === stCities.length;
    const stateLabel = `Entire Region (${sName}) · ${nSel}/${stCities.length}`;

    if (!q || stateLabel.toLowerCase().includes(q)) {
      stateHeadersHtml += `<label class="city-item region-item" style="border-color:var(--primary);font-weight:bold"><input type="checkbox" data-region="${esc(code)}" ${stateChecked ? "checked" : ""} ${nSel && !stateChecked ? 'data-partial="1"' : ""}><span>${esc(stateLabel)}</span></label>`;
    }
  });

  if (!vis.length && !stateHeadersHtml) {
    els["city-list"].innerHTML = '<div class="empty-state">No cities match your search.</div>';
    return;
  }

  els["city-list"].innerHTML = stateHeadersHtml + vis.map(c =>
    `<label class="city-item"><input type="checkbox" data-city="${esc(c)}" ${sc.has(c) ? "checked" : ""}><span>${esc(c)}</span></label>`
  ).join("");
  els["city-list"].querySelectorAll("[data-partial]").forEach(i => { i.indeterminate = true; });
}

/* ─── AI keyword suggestions (country/state aware, local languages) ─── */
function setCategoryList(list) {
  els["category-input"].value = list.join("\n");
  els["category-input"].dispatchEvent(new Event("input", { bubbles: true }));
}
function syncSuggestChips() {
  const have = new Set(categories().map(c => c.toLowerCase()));
  document.querySelectorAll("#kw-suggest-panel [data-kw]").forEach(b => b.classList.toggle("added", have.has(b.dataset.kw.toLowerCase())));
}
// English meaning of each suggested keyword; sent with the job so the relevance filter can match English Maps categories.
let kwHints = (() => { try { return JSON.parse(localStorage.getItem("kwHints.v1") || "{}"); } catch { return {}; } })();
function rememberKwHint(k, hint) { kwHints[k.toLowerCase()] = String(hint).slice(0, 300); try { localStorage.setItem("kwHints.v1", JSON.stringify(kwHints)); } catch {} }
function keywordHintsFor(list) {
  const out = {};
  list.forEach(k => { const h = kwHints[k.toLowerCase()]; if (h) out[k] = h; });
  return out;
}

async function suggestKeywordsUI() {
  const btn = $("kw-suggest-btn"), panel = $("kw-suggest-panel");
  if (!state.aiCheck) { showToast("Keyword suggestions need NVIDIA_API_KEY in .env (restart the server after adding it)."); return; }
  const kws = categories();
  if (!kws.length) { showToast("Type at least one keyword first."); els["category-input"].focus(); return; }
  const cc = els["country-select"]?.value || "";
  const country = cc ? ((locationCache.countries || []).find(c => c.code === cc)?.name || cc) : "";
  const stList = (locationCache.states || {})[cc] || [];
  const states = Array.from(state.selectedStates || []).map(code => stList.find(s => (s.code || s.name) === code)?.name || code);
  btn.disabled = true; btn.textContent = "✨ Thinking... (up to 1 min)";
  try {
    const { groups } = await api.suggestKeywords({ keywords: kws, country, states });
    groups.forEach(g => g.keywords.forEach(k => rememberKwHint(k.text, [k.hint, ...kws].filter(Boolean).join(" "))));
    const where = states.length ? `${states.slice(0, 3).join(", ")}${states.length > 3 ? ` +${states.length - 3}` : ""}, ${country}` : (country || "your area");
    panel.innerHTML = `<div class="kw-suggest-head"><strong>Suggestions for ${esc(where)}</strong><span>Click to add or remove</span></div>` +
      groups.map((g, gi) => `
        <div class="kw-group">
          <div class="kw-group-head"><span>${esc(g.label)}</span><button type="button" class="link-btn" data-kw-all="${gi}">Add all</button></div>
          <div class="kw-chips">${g.keywords.map(k => `<button type="button" class="kw-chip" data-kw="${esc(k.text)}" lang="${esc(g.lang)}" title="${esc(k.hint || "")}">${esc(k.text)}${k.hint && k.hint !== k.text ? `<small>${esc(k.hint)}</small>` : ""}</button>`).join("")}</div>
        </div>`).join("");
    panel.classList.remove("hidden");
    syncSuggestChips();
  } catch (e) {
    showToast(e.message || "Could not get suggestions.");
  } finally {
    btn.disabled = false; btn.textContent = "✨ Suggest keywords";
  }
}

function categories() { return els["category-input"].value.split(/[\n,]/).map(v => v.trim()).filter(Boolean); }

/* Keyword-based city auto-select. Major cities come biggest-first from the server.
 * B2B / niche keywords live in big business hubs -> fewer, larger cities.
 * Everyday local businesses exist in every town -> more cities, including mid-size ones. */
const B2B_RE = /software|\bit\b|saas|web|app develop|digital|marketing|seo|advertis|branding|agency|consult|tech|cloud|data|\bai\b|startup|fintech|staffing|recruit|outsourc|bpo|accounting|chartered|\bca\b|law firm|lawyer|advocate|architect|interior design|real estate developer|builder|manufactur|exporter|importer|wholesale|distributor|logistics|freight|import|export|investment|insurance broker|private equity|venture/i;
const LOCAL_RE = /restaurant|cafe|bakery|salon|spa|barber|gym|fitness|yoga|plumb|electric|carpent|paint|clean|pest|laundry|tailor|repair|mechanic|garage|tyre|tire|towing|roadside|car wash|dentist|dental|doctor|clinic|hospital|pharmacy|chemist|physio|vet|pet|school|tuition|coaching|daycare|grocery|supermarket|store|shop|boutique|jewel|optical|hotel|guest house|florist|caterer|wedding|photograph|driving school|real estate agent|property dealer|travel agent|courier|hardware/i;

function citiesForKeywords(majors) {
  return majors.slice(0, 35); // first fill; the AI then swaps in the 35 best for the keywords (pickBestCities)
}

let userPickedCities = false; // stop auto-select once the user ticks cities by hand

/* Best cities for the keywords: AI picks per state (server caches it), replacing the population list. */
let bestCitiesSeq = 0, bestCitiesTimer = null;
async function pickBestCities(manual = false) {
  const cc = els["country-select"]?.value;
  const codes = Array.from(state.selectedStates || []);
  const kws = categories();
  const note = $("city-ai-note");
  if (!cc || !codes.length) { if (manual) showToast("Pick a country and state first."); return; }
  if (!manual && userPickedCities) return;
  if (!kws.length || !state.aiCheck) {
    if (manual) showToast(!kws.length ? "Type at least one keyword first." : "Needs NVIDIA_API_KEY in .env (then restart the server).");
    note?.classList.add("hidden");
    return;
  }
  const seq = ++bestCitiesSeq;
  if (note) { note.textContent = "✨ Picking the best cities for your keywords (about 20-60 s per new state)..."; note.classList.remove("hidden"); }
  try {
    const r = await api.bestCities({ keywords: kws, country: cc, states: codes, count: 35 });
    if (seq !== bestCitiesSeq || (!manual && userPickedCities)) return;
    state.selectedCities = new Set(codes.flatMap(c => (r.picks || {})[c] || []));
    renderCities();
    updatePlan();
    if (note) note.textContent = r.ai
      ? `✨ ${state.selectedCities.size} cities picked for: ${kws.slice(0, 3).join(", ")}${kws.length > 3 ? ` +${kws.length - 3} more` : ""}`
      : "Biggest cities selected (AI couldn't pick this time).";
  } catch {
    if (seq === bestCitiesSeq && note) note.textContent = "Couldn't pick by keyword; the biggest cities are selected.";
  }
}
function scheduleBestCities() {
  clearTimeout(bestCitiesTimer);
  bestCitiesTimer = setTimeout(() => pickBestCities(false), 1500);
}

function autoSelectCities() {
  if (userPickedCities) return;
  const cc = els["country-select"]?.value;
  const codes = Array.from(state.selectedStates || []);
  if (!cc || !codes.length) return;
  const picked = codes.flatMap(code => citiesForKeywords((locationCache.prominent || {})[`${cc}_${code}`] || []));
  state.selectedCities = new Set(picked);
  renderCities();
  updatePlan();
}
function cities() {
  const selected = Array.from(state.selectedCities);
  const cc = els["country-select"]?.value;
  const statesList = (locationCache.states && cc ? locationCache.states[cc] : null) || (window.LOCATIONS && cc ? window.LOCATIONS.states[cc] : []);

  const expandedCities = new Set();

  selected.forEach(item => {
    const matchedState = statesList.find(s => s.name === item || s.code === item);
    if (matchedState) {
      const cityList = (Array.isArray(matchedState.allCities) && matchedState.allCities.length > 0)
        ? matchedState.allCities
        : matchedState.cities;
      if (Array.isArray(cityList) && cityList.length > 0) {
        cityList.forEach(c => expandedCities.add(c));
      } else {
        expandedCities.add(item);
      }
    } else {
      expandedCities.add(item);
    }
  });

  return Array.from(expandedCities);
}

function payload() {
  const maxVal = Number(els["max-per-city-input"]?.value);
  return {
    campaignName: els["campaign-name"]?.value?.trim() || undefined,
    categories: categories(),
    cities: cities(),
    country: els["country-select"]?.value || undefined,
    states: Array.from(state.selectedStates || []),
    sources: Array.from(document.querySelectorAll('#source-options-list input[type="checkbox"]:checked')).map(cb => cb.value).length ? Array.from(document.querySelectorAll('#source-options-list input[type="checkbox"]:checked')).map(cb => cb.value) : ["google_maps"],
    enableEmailEnrichment: Boolean(els["toggle-email"]?.checked),
    enablePhoneEnrichment: Boolean(els["toggle-phone"]?.checked),
    whatsappOnly: Boolean(els["toggle-whatsapp-only"]?.checked),
    keywordHints: keywordHintsFor(categories()),
    aiQualityCheck: Boolean($("toggle-ai-check")?.checked && state.aiCheck),
    webhookUrl: els["webhook-input"].value.trim() || undefined,
    maxPerSearch: Number.isFinite(maxVal) && maxVal > 0 ? maxVal : 500,
  };
}

/** Re-run: fill the New Campaign form with an old job's settings so it can be edited and started again. */
async function prefillCampaignForm(req) {
  setTab("campaign");
  if (els["campaign-name"]) els["campaign-name"].value = req.campaignName || "";
  els["category-input"].value = (req.categories || []).join("\n");
  Object.entries(req.keywordHints || {}).forEach(([k, h]) => rememberKwHint(k, h));
  if (els["toggle-email"]) els["toggle-email"].checked = req.enableEmailEnrichment !== false;
  if (els["toggle-phone"]) els["toggle-phone"].checked = req.enablePhoneEnrichment !== false;
  if (els["toggle-whatsapp-only"]) els["toggle-whatsapp-only"].checked = Boolean(req.whatsappOnly);
  if ($("toggle-ai-check")) $("toggle-ai-check").checked = Boolean(req.aiQualityCheck) && Boolean(state.aiCheck);
  if (els["webhook-input"]) els["webhook-input"].value = req.webhookUrl || "";
  if (els["max-per-city-input"] && req.maxPerSearch) els["max-per-city-input"].value = req.maxPerSearch;

  const srcs = new Set(req.sources?.length ? req.sources : ["google_maps"]);
  document.querySelectorAll('#source-options-list input[type="checkbox"]').forEach(cb => { cb.checked = srcs.has(cb.value) || srcs.has("all"); });
  els["source-options-list"]?.dispatchEvent(new Event("change", { bubbles: true }));

  const cc = req.country || "";
  const wanted = new Set(req.cities || []);
  if (cc) {
    const country = (await fetchCountries()).find(c => c.code === cc);
    selectCountry(cc, country?.name || cc, country?.flag || "");
    let codes = Array.isArray(req.states) ? req.states : [];
    if (!codes.length && wanted.size) {
      // Older jobs didn't save states: find the states that contain the job's cities.
      const states = await fetchStates(cc);
      if (states.length <= 80) {
        const lists = await Promise.all(states.map(st => fetchCities(cc, st.code || st.name).then(list => ({ code: st.code || st.name, list }))));
        codes = lists.filter(x => x.list.some(c => wanted.has(c))).map(x => x.code);
      }
    }
    codes.forEach(code => state.selectedStates.add(code));
    if (codes.length) await handleStateChange();
  }
  userPickedCities = true; // keep the job's exact cities, don't auto-select
  state.selectedCities = new Set(wanted);
  renderStates(els["state-search"]?.value || "");
  renderCities();
  updatePlan();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function requirePayload() {
  const p = payload();
  if (!p.categories.length) throw new Error("Add at least one category.");
  if (!p.cities.length) throw new Error("Select at least one city.");
  return p;
}

function scheduleConfig() {
  const preset = els["schedule-preset"].value;
  const time = els["schedule-time"].value || "02:00";
  const [hh = "02", mm = "00"] = time.split(":");
  const tz = els["schedule-timezone"].value.trim() || "Asia/Kolkata";
  let cron = `${Number(mm)} ${Number(hh)} * * *`;
  if (preset === "weekdays") cron = `${Number(mm)} ${Number(hh)} * * 1-5`;
  if (preset === "weekly") cron = `${Number(mm)} ${Number(hh)} * * ${Number(els["schedule-weekday"].value)}`;
  if (preset === "custom") cron = els["schedule-cron"].value.trim();
  return { cron, timezone: tz };
}

function updateScheduleUI() {
  els["schedule-config"].classList.toggle("hidden", !els["schedule-toggle"].checked);
  els["weekday-wrap"].classList.toggle("hidden", els["schedule-preset"].value !== "weekly");
  els["custom-cron-wrap"].classList.toggle("hidden", els["schedule-preset"].value !== "custom");
  const cfg = scheduleConfig();
  let summary = `Runs every day at ${els["schedule-time"].value || "02:00"}.`;
  if (els["schedule-preset"].value === "weekdays") summary = `Runs every weekday at ${els["schedule-time"].value || "02:00"}.`;
  if (els["schedule-preset"].value === "weekly") summary = `Runs weekly on the selected weekday at ${els["schedule-time"].value || "02:00"}.`;
  if (els["schedule-preset"].value === "custom") summary = `Runs using custom cron: ${cfg.cron || "-"}.`;
  els["cron-preview"].textContent = `${summary} Timezone: ${cfg.timezone}.`;
  updatePlan();
}

/* Time estimate per search (one keyword x one city), in seconds, calibrated on real jobs
 * (Maps + enrichment: ~3 min/search; Maps+YP+Yelp+Clutch: ~16-18 min/search). Sources run one after another. */
const SOURCE_COST = {
  google_maps: { base: 60, perLead: 0.45, leads: 100 }, // scroll list + detail pages (4 tabs)
  overture:    { base: 20, perLead: 0.05, leads: 120 }, // open data files, no browser
  yellowpages: { base: 75, perLead: 1.5, leads: 25 },
  yelp:        { base: 75, perLead: 1.5, leads: 20 },
  justdial:    { base: 75, perLead: 1.5, leads: 25 },
  custom:      { base: 60, perLead: 1.5, leads: 15 },
  clutch:      { base: 600, perLead: 18, leads: 15 },  // Clutch/GoodFirms + LinkedIn (rate limited); B2B keywords only
};
const ENRICH_PER_LEAD = 0.9; // website visit (home + contact + about), 2 at a time, ~60% of leads have a site

function expandSources(list, country) {
  const v = Array.isArray(list) && list.length ? list : ["google_maps"];
  if (!v.includes("all")) return v;
  return ["google_maps", "overture", "yellowpages", "yelp", "clutch"].concat((country || "IN") === "IN" ? ["justdial"] : []);
}

function selectedSources() {
  const v = Array.from(document.querySelectorAll('#source-options-list input[type="checkbox"]:checked')).map(cb => cb.value);
  return expandSources(v, els["country-select"]?.value || "IN");
}

function fmtDuration(sec) {
  const m = Math.round(sec / 60);
  if (m < 1) return "<1m";
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d) return `${d}d ${h}h`;
  return h ? `${h}h ${mm}m` : `${mm}m`;
}

function estimateFor({ kws, ci, srcs, maxLeads, enrich }) {
  maxLeads = Number(maxLeads) > 0 ? Number(maxLeads) : 500;
  let perCitySec = 0, leads = 0;
  const parts = {};
  for (const kw of kws) {
    for (const s of srcs) {
      const c = SOURCE_COST[s];
      if (!c) continue;
      if (s === "clutch" && !B2B_RE.test(kw)) { perCitySec += 5; continue; } // skipped for local businesses
      const n = Math.min(c.leads, maxLeads);
      const t = c.base + n * c.perLead + (enrich ? n * ENRICH_PER_LEAD : 0);
      perCitySec += t; leads += n;
      parts[s] = (parts[s] || 0) + t * ci;
    }
  }
  return { searches: kws.length * ci, seconds: perCitySec * ci, leads: leads * ci, parts, enrich: Boolean(enrich), srcs };
}

function estimateCampaign() {
  return estimateFor({
    kws: categories(), ci: cities().length, srcs: selectedSources(),
    maxLeads: els["max-per-city-input"]?.value,
    enrich: els["toggle-email"]?.checked || els["toggle-phone"]?.checked,
  });
}

function updatePlan() {
  const cc = categories().length, ci = cities().length;
  const searches = cc * ci;
  const limit = state.maxCampaignSearches || 10000;
  els["search-plan"].className = "plan-box";
  if (!searches) { els["search-plan"].textContent = "Fill the campaign details to preview workload & estimated duration."; return; }

  const est = estimateCampaign();
  const names = { google_maps: "Maps", overture: "Overture", yellowpages: "Yellow Pages", yelp: "Yelp", justdial: "Justdial", custom: "Custom", clutch: "Clutch/LinkedIn" };
  const breakdown = Object.entries(est.parts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${names[k] || k} ${fmtDuration(v)}`).join(", ");
  const timeStr = `${fmtDuration(est.seconds * 0.7)} – ${fmtDuration(est.seconds * 1.4)}`;
  const leadsStr = `up to ~${numFmt(Math.round(est.leads * 0.6))} leads`;
  const skippedClutch = est.srcs.includes("clutch") && !est.parts.clutch ? " Clutch/LinkedIn skipped (local-business keywords)." : "";
  if (searches > limit) {
    els["search-plan"].classList.add("warn");
    els["search-plan"].textContent = `⚠️ ${numFmt(searches)} searches (${cc} categories × ${ci} cities) — exceeds limit of ${numFmt(limit)}.`;
    return;
  }
  if (searches > Math.round(limit * 0.9)) {
    els["search-plan"].classList.add("warn");
    els["search-plan"].textContent = `⚠️ ${numFmt(searches)} searches (${cc} keywords × ${ci} cities) · Est. ${timeStr} · ${leadsStr}. Large campaign run.`;
    return;
  }
  els["search-plan"].classList.add("ok");
  els["search-plan"].textContent = `⏱ ${numFmt(searches)} searches (${cc} keywords × ${ci} cities) · Est. ${timeStr} · ${leadsStr}${est.enrich ? " · website enrichment on" : ""}. Time by source: ${breakdown}.${skippedClutch} ${els["schedule-toggle"].checked ? "Saved as a recurring schedule." : "Runs immediately."}`;
}

/* ─── Health ────────────────────────────────────────────────────────────── */
async function refreshHealth() {
  try {
    const h = await api.getHealth();
    const px = h.proxyPoolSize ?? h.proxies ?? 0;
    state.maxCampaignSearches = Number(h.maxCampaignSearches || 10000);
    state.aiCheck = Boolean(h.aiCheck);
    const kwHint = $("kw-suggest-hint");
    if (kwHint) kwHint.textContent = state.aiCheck ? "Pick country & states first for local terms and languages." : "Needs NVIDIA_API_KEY in .env (then restart the server).";
    const aiBox = $("toggle-ai-check");
    if (aiBox) {
      aiBox.disabled = !state.aiCheck;
      if (!state.aiCheck) aiBox.checked = false;
      $("ai-check-card")?.classList.toggle("is-disabled", !state.aiCheck);
      const hint = $("ai-check-hint");
      if (hint) hint.textContent = state.aiCheck
        ? "AI removes leads that aren't the business type you searched (kept in Full data)."
        : "Off: add NVIDIA_API_KEY to .env and restart the server to enable. AI removes off-topic leads (kept in Full data).";
    }
    [els["auth-server-dot"], els["server-dot"]].forEach(d => d.classList.remove("off"));
    els["auth-server-status"].textContent = "Server online";
    els["server-status"].textContent = "Server online";
    els["auth-db-status"].textContent = h.sqlite ? "Healthy" : "Offline";
    els["auth-proxy-status"].textContent = numFmt(px);
    els["kpi-sqlite"].textContent = h.sqlite ? "Healthy" : "Offline";
    els["kpi-scheduler"].textContent = h.scheduler ? "Running" : "Offline";
    els["kpi-proxies"].textContent = numFmt(px);
  } catch {
    [els["auth-server-dot"], els["server-dot"]].forEach(d => d.classList.add("off"));
    els["auth-server-status"].textContent = "Server offline";
    els["server-status"].textContent = "Server offline";
    els["auth-db-status"].textContent = "-";
    els["auth-proxy-status"].textContent = "-";
    els["kpi-sqlite"].textContent = "-";
    els["kpi-scheduler"].textContent = "-";
    els["kpi-proxies"].textContent = "-";
  }
  updatePlan();
}

async function refreshDedupStats() {
  try {
    const r = await api.getDedupStats();
    els["kpi-dedup"].textContent = numFmt(r.seenUrlCount ?? r.count ?? 0);
  } catch { els["kpi-dedup"].textContent = "-"; }
}

/* ─── Render functions ────────────────────────────────────────────────────── */
function getJobDisplayTitle(job) {
  const req = job.request || {};
  const spec = req.queries ? `${req.queries.length} queries` : (req.categories ? `${req.categories.length} categories × ${req.cities?.length || 0} cities` : 'Custom search');
  const isNamed = req.campaignName && req.campaignName.trim().length > 0;
  const titleHtml = isNamed ? `${esc(req.campaignName)} <span style="font-size:11px;opacity:0.6;font-weight:normal;margin-left:4px;">(${esc(spec)})</span>` : esc(spec);
  return { titleHtml, plainTitle: isNamed ? req.campaignName : spec };
}

/* ─── Multi-Job Live Dashboard ──────────────────────────────────────────── */
function renderActiveJobs() {
  if (state.editingJobId) return; // don't wipe the name being typed
  const active = state.jobs.filter(j => ["running", "queued", "paused"].includes(j.status));

  // Bulk action visibility
  const hasRunning = active.some(j => j.status === "running");
  const hasPaused = active.some(j => j.status === "paused");
  els["bulk-pause-btn"].classList.toggle("hidden", !hasRunning);
  els["bulk-cancel-btn"].classList.toggle("hidden", !active.length);
  els["bulk-resume-btn"].classList.toggle("hidden", !hasPaused);

  if (!active.length) {
    els["active-jobs-grid"].innerHTML = '<div class="empty-state">No active jobs. Start a campaign to see live progress here.</div>';
    return;
  }

  els["active-jobs-grid"].innerHTML = active.map(job => {
    const p = job.progress || {};
    const total = Number(p.totalRuns ?? p.totalPlaces ?? 0);
    const done = Number(p.processedRuns ?? p.processedPlaces ?? 0);
    const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : (job.status === "completed" ? 100 : 0);
    
    const { extracted, saved, emails, dupes } = getJobMetricsData(job);
    const errors = Number(job.errorCount ?? job.errorLog?.length ?? 0);
    const eta = estimateEta(job);
    const isExpanded = state.expandedErrors[job.id];

    let errorBadgeHtml = "";
    if (errors > 0) {
      errorBadgeHtml = `<span class="error-badge ${errors > (job._prevErrors || 0) ? "pulse" : ""}" data-toggle-errors="${esc(job.id)}">${errors} error${errors > 1 ? "s" : ""}</span>`;
    }

    let errorDrawerHtml = "";
    if (isExpanded && job.errorLog?.length) {
      const recent = job.errorLog.slice(-10).reverse();
      errorDrawerHtml = `<div class="error-drawer">${recent.map(e => `
        <div class="error-entry">
          <span class="error-time">${esc(fmtTime(e.time))}</span>
          <span class="error-msg">${esc(e.message)}</span>
        </div>
        ${e.url ? `<div class="error-url">${esc(e.url)}</div>` : ""}
      `).join("")}</div>`;
    }

    return `
      <article class="active-job-card" data-job-id="${esc(job.id)}">
        <div class="job-heading job-card-head no-check">
          <div class="job-card-titles">
            <div class="job-card-title">
              <span class="job-name" title="${esc(getJobDisplayTitle(job).plainTitle)}">${esc((job.request?.campaignName || "").trim() || job.query || getJobDisplayTitle(job).plainTitle)}</span>
              <button class="icon-ghost" data-rename-job="${esc(job.id)}" title="Rename job" aria-label="Rename job">✏️</button>
            </div>
            <div class="job-card-meta">${esc(job.request?.categories ? `${job.request.categories.length} keyword${job.request.categories.length !== 1 ? "s" : ""} × ${job.request.cities?.length || 0} cities · ` : "")}Updated ${esc(fmtDate(job.updatedAt))}</div>
          </div>
          <div class="job-card-status">
            ${errorBadgeHtml}
            <span class="status-badge ${esc(String(job.status || "").toLowerCase())}">${esc(job.status || "unknown")}</span>
          </div>
        </div>

        <div style="margin: 10px 0 6px 0;">
          <span class="city-progress-pill">
            <span class="status-pulse-dot"></span> 🌆 ${esc(p.message || "Extracting leads...")}
          </span>
        </div>

        <div class="progress-card">
          <div class="progress-meta">
            <span>${total > 0 ? `${numFmt(done)} / ${numFmt(total)} searches` : "Initializing engine..."}</span>
            <span>${pct}%</span>
          </div>
          <div class="progress-track"><div style="width:${pct}%;background:linear-gradient(90deg, #3b82f6, #10b981);"></div></div>
          <div style="display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:6px">
            <span class="job-elapsed" title="Since the job was first started, including paused time">⏱ ${elapsed(job.createdAt)} total</span>
            ${activeRunMs(job) !== null ? `<span class="job-elapsed job-active" title="Time this job has actually been running. Paused time is not counted.">▶ ${fmtMs(activeRunMs(job))} running</span>` : ""}
            ${eta ? `<span class="job-elapsed job-eta" title="Based on how long finished searches took while you watched. Paused time is not counted.">⏳ ${esc(eta)}</span>` : ""}
          </div>
        </div>

        <div class="job-metrics">
          <div><strong>${numFmt(extracted)}</strong><small>Extracted</small></div>
          <div><strong>${numFmt(saved)}</strong><small>New Leads</small></div>
          <div><strong>${numFmt(emails)}</strong><small>Verified Emails</small></div>
          <div><strong>${numFmt(dupes)}</strong><small>Dupes</small></div>
        </div>

        ${errorDrawerHtml}

        <div class="inline-actions">
          <button class="btn btn-ghost btn-sm" data-show-job-details="${esc(job.id)}"><span class="btn-label">Campaign Info ℹ️</span></button>
          ${job.status === "running" ? `<button class="btn btn-warning btn-sm" data-pause="${esc(job.id)}"><span class="btn-label">Pause</span></button>` : ""}
          ${job.status === "paused" ? `<button class="btn btn-secondary btn-sm" data-resume="${esc(job.id)}"><span class="btn-label">Resume</span></button>` : ""}
          ${job.status === "running" && job.progress?.stage !== "enriching" ? `<button class="btn btn-danger-soft btn-sm" data-skip="${esc(job.id)}" title="Skip the current search"><span class="btn-label">Skip search</span></button>` : ""}
          ${skipEnrichBtn(job)}
          ${["running", "queued", "paused"].includes(job.status) ? `<button class="btn btn-danger-soft btn-sm" data-cancel="${esc(job.id)}"><span class="btn-label">Cancel</span></button>` : ""}
        </div>
      </article>
    `;
  }).join("");
}

/* ─── Jobs Tab (all jobs with filtering) ────────────────────────────────── */
const selectedJobIds = new Set();

/** Delete confirmation with an "also clear dedup" checkbox. Resolves { ok, clearDedup }. */
function confirmDeleteJobs(count, activeCount) {
  return new Promise(resolve => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card glass-modal" style="max-width:440px;">
        <div class="modal-header"><div class="modal-title">Delete ${count} job${count !== 1 ? "s" : ""}?</div></div>
        <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
          <p style="margin:0;">The job${count !== 1 ? "s" : ""} and ${count !== 1 ? "their" : "its"} downloaded data files will be deleted. This cannot be undone.</p>
          ${activeCount ? `<p style="margin:0;color:#b45309;">${activeCount} of them ${activeCount !== 1 ? "are" : "is"} still running or paused and will be cancelled.</p>` : ""}
          <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer;">
            <input type="checkbox" data-del-dedup style="margin-top:3px;">
            <span>Also clear ${count !== 1 ? "these jobs'" : "this job's"} dedup, so ${count !== 1 ? "their" : "its"} leads can be scraped again</span>
          </label>
          <div style="display:flex;justify-content:flex-end;gap:8px;">
            <button type="button" class="btn btn-secondary btn-sm" data-del-cancel>Cancel</button>
            <button type="button" class="btn btn-sm" style="background:#b91c1c;color:#fff;border-color:#b91c1c;" data-del-ok>Delete</button>
          </div>
        </div>
      </div>`;
    const done = ok => { const clearDedup = overlay.querySelector("[data-del-dedup]").checked; overlay.remove(); resolve({ ok, clearDedup }); };
    overlay.addEventListener("click", e => {
      if (e.target === overlay || e.target.closest("[data-del-cancel]")) done(false);
      else if (e.target.closest("[data-del-ok]")) done(true);
    });
    document.body.appendChild(overlay);
  });
}

function updateDeleteSelectedBtn(visibleIds) {
  const btn = els["delete-selected-jobs-btn"];
  if (btn) {
    btn.disabled = selectedJobIds.size === 0;
    btn.textContent = selectedJobIds.size ? `🗑️ Delete selected (${selectedJobIds.size})` : "🗑️ Delete selected";
  }
  const all = els["jobs-select-all"];
  if (all && visibleIds) all.checked = visibleIds.length > 0 && visibleIds.every(id => selectedJobIds.has(id));
}

function renderJobsList() {
  if (state.editingJobId) return;
  const statusFilter = els["jobs-status-filter"].value;
  const searchQuery = els["jobs-search-input"].value.trim().toLowerCase();
  let filtered = state.jobs;

  if (statusFilter !== "all") filtered = filtered.filter(j => j.status === statusFilter);
  if (searchQuery) filtered = filtered.filter(j => (j.query || "").toLowerCase().includes(searchQuery));

  // Forget selections for jobs that no longer exist
  const existing = new Set(state.jobs.map(j => j.id));
  for (const id of [...selectedJobIds]) if (!existing.has(id)) selectedJobIds.delete(id);
  updateDeleteSelectedBtn(filtered.map(j => j.id));

  if (!filtered.length) {
    els["jobs-list"].innerHTML = '<div class="empty-state">No jobs match the current filters.</div>';
    return;
  }

  els["jobs-list"].innerHTML = filtered.map(job => {
    const errors = Number(job.errorCount ?? job.errorLog?.length ?? 0);
    const { extracted, saved, emails, dupes } = getJobMetricsData(job);
    const hasCsv = Boolean(job.result?.csv || job.csvUrl);
    const hasFullCsv = Boolean(job.result?.fullCsv || job.fullCsvUrl);

    const id = esc(job.id);
    const st = String(job.status || "").toLowerCase();
    const req = job.request || {};
    const spec = req.categories ? `${req.categories.length} keyword${req.categories.length !== 1 ? "s" : ""} × ${req.cities?.length || 0} cit${(req.cities?.length || 0) !== 1 ? "ies" : "y"}` : "Custom search";
    const name = (req.campaignName || "").trim() || job.query || spec;
    const active = ["running", "queued", "paused"].includes(st);
    const done = hasCsv && !["running", "queued"].includes(st);

    return `
      <article class="list-card job-card${selectedJobIds.has(job.id) ? " is-selected" : ""}" data-job-card="${id}">
        <div class="job-card-head">
          <input type="checkbox" class="job-check" data-select-job="${id}" ${selectedJobIds.has(job.id) ? "checked" : ""} title="Select job" aria-label="Select job">
          <div class="job-card-titles">
            <div class="job-card-title">
              <span class="job-name" title="${esc(name)}">${esc(name)}</span>
              <button class="icon-ghost" data-rename-job="${id}" title="Rename job" aria-label="Rename job">✏️</button>
            </div>
            <div class="job-card-meta">${esc(spec)} · Updated ${esc(fmtDate(job.updatedAt))} · ${esc(elapsed(job.createdAt, active ? null : job.updatedAt))}${activeRunMs(job) ? ` <span class="job-active" title="Time actually running (paused time not counted)">· ▶ ${esc(fmtMs(activeRunMs(job)))} running</span>` : ""}</div>
            ${st === "running" && Number(job.progress?.totalRuns) ? `<div class="job-card-meta job-eta">⏳ ${numFmt(job.progress.processedRuns || 0)} / ${numFmt(job.progress.totalRuns)} searches${(() => { const e = estimateEta(job); return e ? " · " + esc(e) : ""; })()}</div>` : ""}
          </div>
          <div class="job-card-status">
            ${errors > 0 ? `<span class="error-badge" data-show-job-errors="${id}" title="Show errors">${errors} error${errors !== 1 ? "s" : ""}</span>` : ""}
            <span class="status-badge ${esc(st)}">${esc(job.status || "unknown")}</span>
          </div>
        </div>
        <div class="chip-row">
          <span class="chip">${numFmt(extracted)} extracted</span>
          <span class="chip green">${numFmt(saved)} new</span>
          <span class="chip blue">${numFmt(emails)} emails</span>
          <span class="chip amber">${numFmt(dupes)} dupes</span>
        </div>
        <div class="job-card-actions">
          <button class="btn btn-secondary btn-sm" data-show-job-details="${id}" title="Keywords, cities, sources and settings of this job">ℹ️ Campaign info</button>
          ${hasCsv ? `
            <button class="btn btn-primary btn-sm" data-job-view="${id}">View data</button>
            <button class="btn btn-secondary btn-sm" data-job-download="${id}" title="Download clean data (deduplicated)">⬇ Download</button>` : ""}
          ${st === "paused" ? `<button class="btn btn-secondary btn-sm" data-resume="${id}">▶ Resume</button>` : ""}
          ${st === "running" ? `<button class="btn btn-warning btn-sm" data-pause="${id}">⏸ Pause</button>` : ""}
          ${skipEnrichBtn(job)}
          ${active ? `<button class="btn btn-danger-soft btn-sm" data-cancel="${id}">Cancel</button>` : ""}
          ${job.request && !["running", "queued"].includes(st) ? `<button class="btn btn-secondary btn-sm" data-rerun="${id}" title="Copy this job's settings into New Campaign to edit and run again">↻ Re-run</button>` : ""}
          <details class="more-menu">
            <summary class="btn btn-ghost btn-sm" title="More actions">More ▾</summary>
            <div class="more-menu-pop">
              ${hasFullCsv ? `<button class="menu-item" data-job-download-full="${id}" title="Keeps duplicates">⬇ Download full data</button>` : ""}
              ${done ? `
                <button class="menu-item" data-re-enrich="${id}" title="Visit websites again to fill missing phones and emails">🔄 Re-enrich</button>
                <button class="menu-item" data-ai-check="${id}" title="Ask AI to remove leads that aren't the business type you searched">🤖 AI quality check</button>
                <button class="menu-item" data-li-phones="${id}" title="Read LinkedIn Phone fields in your logged-in Chrome">📞 LinkedIn phones</button>
                <button class="menu-item" data-clear-job-dedup="${id}" title="Forget this job's leads so they can be scraped again">🧹 Clear dedup</button>` : ""}
            </div>
          </details>
        </div>
      </article>
    `;
  }).join("");
}

/* ─── Global Error Logs Tab ─────────────────────────────────────────────── */
function buildGlobalErrorLog() {
  state.globalErrorLog = [];
  for (const job of state.jobs) {
    if (!job.errorLog?.length) continue;
    for (const e of job.errorLog) {
      state.globalErrorLog.push({
        jobId: job.id,
        jobName: job.query || "Campaign Job",
        time: e.time,
        message: e.message,
        url: e.url || "",
      });
    }
  }
  state.globalErrorLog.sort((a, b) => new Date(b.time) - new Date(a.time));
}

function renderLogsTab() {
  const searchQ = els["logs-search-input"].value.trim().toLowerCase();
  const jobFilter = els["logs-job-filter"].value;

  let logs = state.globalErrorLog;
  if (jobFilter !== "all") logs = logs.filter(e => e.jobId === jobFilter);
  if (searchQ) logs = logs.filter(e => e.message.toLowerCase().includes(searchQ) || e.jobName.toLowerCase().includes(searchQ));

  // Populate job filter dropdown
  const jobNames = [...new Map(state.globalErrorLog.map(e => [e.jobId, e.jobName])).entries()];
  const currentVal = els["logs-job-filter"].value;
  els["logs-job-filter"].innerHTML = '<option value="all">All Jobs</option>' +
    jobNames.map(([id, name]) => `<option value="${esc(id)}" ${id === currentVal ? "selected" : ""}>${esc(name)}</option>`).join("");

  if (!logs.length) {
    els["logs-feed"].innerHTML = '<div class="empty-state">No errors recorded yet.</div>';
    return;
  }

  els["logs-feed"].innerHTML = logs.slice(0, 200).map(e => `
    <div class="log-entry">
      <span class="log-job-name">${esc(e.jobName)}</span>
      <span class="log-message">${esc(e.message)}</span>
      <span class="log-time">${esc(fmtTime(e.time))}</span>
      ${e.url ? `<span class="log-url">${esc(e.url)}</span>` : ""}
    </div>
  `).join("");
}

/* ─── Campaign Specs & Keywords Details Modal ────────────────────────────── */
async function showJobDetailsModal(jobId) {
  let job = state.jobs.find(j => j.id === jobId);
  if (!job) {
    try { job = await api.getJob(jobId); } catch {}
  }
  if (!job) return;

  const req = job.request || {};
  const categories = Array.isArray(req.categories) && req.categories.length ? req.categories : [job.query || "Scrape Run"];
  const cities = Array.isArray(req.cities) ? req.cities : [];
  const stateVal = req.state || "";
  const countryVal = req.country || "";
  const regionStr = [stateVal, countryVal].filter(Boolean).join(", ") || "Global / Unspecified";

  const { extracted, saved, emails, dupes } = getJobMetricsData(job);
  const totalSearches = categories.length * Math.max(1, cities.length);

  const sourceLabels = {
    all: "⚡ All Sources Combined",
    google_maps: "🌐 Google Maps Places",
    overture: "🗺️ Overture Maps",
    yellowpages: "🟡 YellowPages / Yell Directory",
    yelp: "🔴 Yelp / TripAdvisor Profiles",
    clutch: "🔵 LinkedIn / Clutch B2B Networks",
    justdial: "🟠 Justdial / Sulekha (India Directory)",
    custom: "🟢 Custom Directory / Web URL"
  };
  const sourceDisplay = (req.sources && req.sources.length > 0)
    ? (req.sources.includes("all") ? "⚡ All Sources Combined" : req.sources.map(s => sourceLabels[s] || s).join("<br>"))
    : (sourceLabels[req.source || "google_maps"] || "🌐 Google Maps Places");

  const modalTitle = document.getElementById("modal-job-title");
  const modalBody = document.getElementById("modal-job-body");
  const modal = document.getElementById("job-details-modal");

  if (modalTitle) {
    modalTitle.textContent = `Campaign Specs: ${job.query || "Job"}`;
  }

  if (modalBody) {
    modalBody.innerHTML = `
      <div>
        <div class="details-section-title">Target Keywords / Categories (${categories.length})</div>
        <div class="tag-cloud">
          ${categories.map((c, i) => `<span class="tag-pill category-pill">${i + 1}. ${esc(c)}</span>`).join("")}
        </div>
      </div>

      <div>
        <div class="details-section-title">Target Cities (${cities.length})</div>
        <div class="tag-cloud">
          ${cities.length ? cities.map(c => `<span class="tag-pill city-pill">${esc(c)}</span>`).join("") : '<span class="tag-pill">Entire Region / All Cities</span>'}
        </div>
      </div>

      <div>
        <div class="details-section-title">Campaign Configuration &amp; Verification Badges</div>
        <div class="details-grid">
          <div class="details-card">
            <div class="details-card-label">Target Region</div>
            <div class="details-card-value">${esc(regionStr)}</div>
          </div>
          <div class="details-card">
            <div class="details-card-label">Total Workload</div>
            <div class="details-card-value">${numFmt(totalSearches)} searches</div>
          </div>
          <div class="details-card">
            <div class="details-card-label">Leads Per City</div>
            <div class="details-card-value">${numFmt(req.maxPerSearch || 500)}</div>
          </div>
          <div class="details-card">
            <div class="details-card-label">AI Email Verification</div>
            <div class="details-card-value"><span class="badge-deliverable">DNS/MX Verified ✅</span></div>
          </div>
          <div class="details-card">
            <div class="details-card-label">WhatsApp Indicator</div>
            <div class="details-card-value"><span class="badge-whatsapp">1-Click wa.me Chat 💬</span></div>
          </div>
          <div class="details-card">
            <div class="details-card-label">Data Source Engine</div>
            <div class="details-card-value" style="color:#60a5fa">${sourceDisplay}</div>
          </div>
          <div class="details-card">
            <div class="details-card-label">Campaign Status</div>
            <div class="details-card-value" style="text-transform:capitalize">${esc(job.status || "Unknown")}</div>
          </div>
          <div class="details-card">
            <div class="details-card-label">Duration / Elapsed</div>
            <div class="details-card-value">${elapsed(job.createdAt, ["running", "queued", "paused"].includes(job.status) ? null : job.updatedAt)}</div>
          </div>
        </div>
      </div>

      <div>
        <div class="details-section-title">Live Performance & Metrics</div>
        <div class="details-grid">
          <div class="details-card">
            <div class="details-card-label">Extracted Places</div>
            <div class="details-card-value">${numFmt(extracted)}</div>
          </div>
          <div class="details-card">
            <div class="details-card-label">New Clean Leads</div>
            <div class="details-card-value" style="color:#60a5fa">${numFmt(saved)}</div>
          </div>
          <div class="details-card">
            <div class="details-card-label">Emails Enriched</div>
            <div class="details-card-value" style="color:#34d399">${numFmt(emails)}</div>
          </div>
          <div class="details-card">
            <div class="details-card-label">Duplicates Skipped</div>
            <div class="details-card-value" style="color:#fbbf24">${numFmt(dupes)}</div>
          </div>
          <div class="details-card">
            <div class="details-card-label">Created At</div>
            <div class="details-card-value">${fmtDate(job.createdAt)}</div>
          </div>
          <div class="details-card">
            <div class="details-card-label">Last Updated</div>
            <div class="details-card-value">${fmtDate(job.updatedAt)}</div>
          </div>
        </div>
      </div>
    `;
  }

  modal?.classList.remove("hidden");
}

function closeJobDetailsModal() {
  document.getElementById("job-details-modal")?.classList.add("hidden");
}

/* ─── Metrics bar ───────────────────────────────────────────────────────── */
function getJobMetricsData(job) {
  const p = job.progress || {};
  const liveExtracted = Number(p.rowsCollected ?? 0);

  const isFinished = job.status === "completed" || job.status === "failed" || job.status === "stopped";
  const finalSaved = Boolean(job.result) ? Number(job.result.count) : null;
  const finalDupes = Boolean(job.result) ? Number(job.result.skippedDuplicates ?? 0) : null;

  const extracted = (isFinished && finalSaved !== null)
    ? Math.max(liveExtracted, finalSaved + (finalDupes || 0))
    : Math.max(liveExtracted, (finalSaved || 0) + (finalDupes || 0));

  const saved = (isFinished && finalSaved !== null)
    ? finalSaved
    : Math.max(finalSaved || 0, liveExtracted - (finalDupes || 0));

  const dupes = finalDupes !== null ? finalDupes : Math.max(0, extracted - saved);
  const emails = Number(p.enrichedCount ?? job.result?.enrichedCount ?? job.enrichedCount ?? 0);

  return { extracted, saved, emails, dupes };
}

function updateMetrics() {
  els["metric-total-leads"].textContent = numFmt(state.jobs.reduce((s, j) => {
    const data = getJobMetricsData(j);
    return s + data.extracted;
  }, 0));
  els["metric-active-jobs"].textContent = numFmt(state.jobs.filter(j => ["running", "queued", "paused"].includes(j.status)).length);
  const totalErrors = state.jobs.reduce((s, j) => s + Number(j.errorCount ?? j.errorLog?.length ?? 0), 0);
  els["metric-total-errors"].textContent = numFmt(totalErrors);
}

/* ─── Load data ─────────────────────────────────────────────────────────── */
function stopPolling() {
  if (state.pollTimer) clearTimeout(state.pollTimer);
  state.pollTimer = null;
}

/** A list requested before a rename finished still has the old name: put the new one back. */
function applyRenames(jobs, requestedAt) {
  for (const j of jobs) {
    const r = state.renamed[j.id];
    if (r && requestedAt <= r.at) { j.query = r.name; j.request = { ...j.request, campaignName: r.name }; }
  }
}

async function loadJobs() {
  const requestedAt = Date.now();
  const resp = await api.getJobs();
  const jobs = resp.jobs || resp || [];

  // Track previous error counts for pulse animation
  const prevMap = {};
  state.jobs.forEach(j => { prevMap[j.id] = j.errorCount ?? j.errorLog?.length ?? 0; });

  // Fetch detailed data for active jobs (includes errorLog)
  const detailed = await Promise.all(jobs.map(async j => {
    if (["running", "queued", "paused"].includes(j.status) || (j.errorCount > 0 && !j.errorLog)) {
      try {
        const full = await api.getJob(j.id);
        full._prevErrors = prevMap[j.id] || 0;
        return full;
      } catch { return j; }
    }
    j._prevErrors = prevMap[j.id] || 0;
    return j;
  }));

  applyRenames(detailed, requestedAt);
  state.jobs = detailed;
  updateMetrics();
  buildGlobalErrorLog();
  renderActiveJobs();
  renderJobsList();
  renderLogsTab();

  // Schedule next poll: 2s if active jobs exist, 60s (1 min) if idle
  stopPolling();
  const hasActive = state.jobs.some(j => ["running", "queued"].includes(j.status));
  if (state.autoRefresh && !state.editingJobId) {
    const delay = hasActive ? 2000 : 60000;
    state.pollTimer = setTimeout(() => loadJobs().catch(() => {}), delay);
  }
}

async function loadSchedules() {
  els["schedule-loading"].classList.remove("hidden");
  els["schedule-list"].classList.add("hidden");
  const resp = await api.getSchedules();
  const schedules = resp.schedules || resp || [];
  state.schedules = schedules;

  if (!schedules.length) {
    els["schedule-loading"].classList.add("hidden");
    els["schedule-list"].classList.remove("hidden");
    els["schedule-list"].innerHTML = '<div class="empty-state">No schedules found. Save a campaign as a schedule from the New Campaign tab.</div>';
    return;
  }

  els["schedule-list"].innerHTML = schedules.map(s => `
    <article class="list-card">
      <div class="list-head">
        <div>
          <div class="list-title">${esc(s.name || "Schedule")}</div>
          <div class="list-sub">${esc(s.cron || "-")} • ${esc(s.timezone || "-")}</div>
        </div>
        <span class="status-badge completed">enabled</span>
      </div>
      <div class="chip-row">
        <span class="chip">${numFmt(s.request?.categories?.length || 0)} categories</span>
        <span class="chip">${numFmt(s.request?.cities?.length || 0)} cities</span>
        ${s.request?.enableEmailEnrichment ? '<span class="chip blue">email</span>' : ""}
        ${s.request?.enablePhoneEnrichment ? '<span class="chip blue">phone</span>' : ""}
        ${s.request?.webhookUrl ? '<span class="chip blue">webhook</span>' : ""}
      </div>
      <div class="inline-actions" style="margin-top:10px">
        <button class="btn btn-danger-soft btn-sm" type="button" data-schedule-delete="${esc(s.id)}">Delete</button>
      </div>
    </article>
  `).join("");

  els["schedule-loading"].classList.add("hidden");
  els["schedule-list"].classList.remove("hidden");
}

/* ─── CSV viewer ────────────────────────────────────────────────────────── */
async function openViewer(csv, filename) {
  if (!csv) throw new Error("No CSV data available for this job.");
  await setLocal({ viewerData: { csv, filename } });
  chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html") });
}

/* ─── Auth ──────────────────────────────────────────────────────────────── */
async function hydrateUser() {
  const auth = await getSavedAuth();
  if (!auth?.accessToken) { setAppVisible(false); return false; }
  try {
    const user = await getCurrentUser();
    const name = user?.name || user?.fullName || user?.email?.split("@")[0] || "User";
    const email = user?.email || auth.user?.email || "-";
    els["user-name"].textContent = name;
    els["user-email"].textContent = email;
    els["user-avatar"].textContent = name.slice(0, 1).toUpperCase();
    setAppVisible(true);
    return true;
  } catch {
    if (auth?.accessToken) {
      const name = auth.user?.name || auth.user?.email?.split("@")[0] || "Workspace User";
      const email = auth.user?.email || "workspace@local";
      els["user-name"].textContent = name;
      els["user-email"].textContent = email;
      els["user-avatar"].textContent = name.slice(0, 1).toUpperCase();
      setAppVisible(true);
      return true;
    }
    setAppVisible(false);
    return false;
  }
}

async function bootWorkspace() {
  await Promise.allSettled([refreshHealth(), refreshDedupStats(), loadJobs(), loadSchedules()]);
  addActivity("Dashboard loaded — workspace ready.", "success");
}

/* ─── Export all CSVs ───────────────────────────────────────────────────── */
async function exportAllCsvs() {
  const completed = state.jobs.filter(j => j.status === "completed" && (j.result?.csv || j.count > 0));
  if (!completed.length) { showToast("No completed jobs with data."); return; }

  let downloaded = 0;
  for (const job of completed) {
    try {
      const full = await api.getJob(job.id);
      const csv = full?.result?.csv;
      if (!csv) continue;
      const filename = full?.result?.downloadName || `${slugify(full?.query || "leads")}.csv`;
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement("a"), { href: url, download: filename }).click();
      URL.revokeObjectURL(url);
      downloaded++;
      await new Promise(r => setTimeout(r, 300)); // small delay between downloads
    } catch {}
  }
  showToast(`Downloaded ${downloaded} CSV file${downloaded !== 1 ? "s" : ""}.`);
}

/* ─── Event bindings ────────────────────────────────────────────────────── */
function bind() {
  // Auth expired
  window.addEventListener("auth:expired", async () => {
    const auth = await getSavedAuth();
    if (!auth?.accessToken) {
      stopPolling();
      setAppVisible(false);
      setAuthMode("login");
      setAuthMessage("Your session expired. Please login again.", "error");
    }
  });

  // Auth tabs
  document.querySelectorAll(".auth-tab").forEach(b => b.addEventListener("click", () => setAuthMode(b.dataset.authMode)));

  // Login
  els["login-form"].addEventListener("submit", async e => {
    e.preventDefault();
    setBusy(els["login-btn"], true, "Logging in...");
    try {
      await login(els["login-email"].value.trim(), els["login-password"].value);
      await hydrateUser();
      await bootWorkspace();
      setAuthMessage("");
      showToast("Logged in successfully.");
    } catch (err) { setAuthMessage(err.message || "Login failed.", "error"); }
    finally { setBusy(els["login-btn"], false); }
  });

  // Register
  els["register-form"].addEventListener("submit", async e => {
    e.preventDefault();
    setBusy(els["register-btn"], true, "Creating account...");
    try {
      await register(els["register-email"].value.trim(), els["register-password"].value);
      await hydrateUser();
      await bootWorkspace();
      setAuthMessage("");
      showToast("Account created successfully.");
    } catch (err) { setAuthMessage(err.message || "Registration failed.", "error"); }
    finally { setBusy(els["register-btn"], false); }
  });

  // Logout
  $("logout-btn").addEventListener("click", async () => {
    stopPolling();
    await logout();
    setAppVisible(false);
    setAuthMode("login");
    showToast("Logged out.");
  });

  const clearDataBtn = $("clear-data-btn");
  if (clearDataBtn) {
    clearDataBtn.addEventListener("click", async () => {
      if (!(await uiConfirm("Are you sure you want to completely clear all jobs, extracted leads, error logs, and cache?"))) return;
      try {
        await api.clearData("all");
        await Promise.allSettled([refreshHealth(), refreshDedupStats(), loadJobs()]);
        showToast("✅ All jobs, leads, and errors cleared!");
      } catch (err) {
        showToast("Error clearing data: " + (err && err.message ? err.message : "Failed"));
      }
    });
  }

  const clearJobsBtn = $("clear-jobs-btn");
  if (clearJobsBtn) {
    clearJobsBtn.addEventListener("click", async () => {
      if (!(await uiConfirm("Are you sure you want to clear all jobs and leads?"))) return;
      try {
        await api.clearData("jobs");
        await Promise.allSettled([refreshHealth(), refreshDedupStats(), loadJobs()]);
        showToast("✅ All jobs and leads cleared!");
      } catch (err) {
        showToast("Error clearing jobs: " + (err && err.message ? err.message : "Failed"));
      }
    });
  }

  const clearErrorsBtn = $("clear-errors-btn");
  if (clearErrorsBtn) {
    clearErrorsBtn.addEventListener("click", async () => {
      if (!(await uiConfirm("Are you sure you want to clear all error logs?"))) return;
      try {
        await api.clearData("errors");
        await loadJobs();
        showToast("✅ All error logs cleared!");
      } catch (err) {
        showToast("Error clearing error logs: " + (err && err.message ? err.message : "Failed"));
      }
    });
  }

  // Nav
  document.querySelectorAll(".nav-btn").forEach(b => b.addEventListener("click", () => setTab(b.dataset.tab)));

  // Auto-refresh toggle
  els["auto-refresh-toggle"].addEventListener("change", () => {
    state.autoRefresh = els["auto-refresh-toggle"].checked;
    if (state.autoRefresh) loadJobs().catch(() => {});
    else stopPolling();
    showToast(state.autoRefresh ? "Live refresh enabled." : "Live refresh paused.");
  });

  // Overview refresh
  $("refresh-overview-btn").addEventListener("click", async () => {
    await Promise.allSettled([refreshHealth(), refreshDedupStats(), loadJobs()]);
    addActivity("Overview refreshed.", "info");
    showToast("Overview refreshed.");
  });

  // Clear dedup
  $("clear-dedup-btn").addEventListener("click", async () => {
    if (!(await uiConfirm("Clear the dedup store? This will allow previously seen listings to be exported again."))) return;
    try { await api.clearDedup(); await refreshDedupStats(); showToast("Dedup store cleared."); addActivity("Dedup store cleared.", "warning"); }
    catch (err) { showToast(err.message || "Could not clear dedup."); }
  });

  // Campaign inputs
  els["country-trigger"]?.addEventListener("click", toggleCountryDropdown);
  els["country-search"]?.addEventListener("input", e => renderCountries(e.target.value));
  els["country-options-list"]?.addEventListener("click", e => {
    const item = e.target.closest(".custom-select-option");
    if (!item) return;
    selectCountry(item.dataset.code, item.dataset.name, item.dataset.flag);
  });
  els["state-trigger"]?.addEventListener("click", toggleStateDropdown);
  els["state-search"]?.addEventListener("input", e => renderStates(e.target.value));
  els["state-options-list"]?.addEventListener("click", e => {
    const item = e.target.closest(".custom-select-option");
    if (!item) return;
    toggleSelectState(item.dataset.code, item.dataset.name);
  });

  $("select-all-states-btn")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    const cc = els["country-select"].value;
    if (!cc) return;
    const states = await fetchStates(cc);
    states.forEach(s => state.selectedStates.add(s.code || s.name));
    renderStates(els["state-search"]?.value || "");
    await handleStateChange();
  });

  $("clear-states-btn")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    state.selectedStates.clear();
    renderStates(els["state-search"]?.value || "");
    await handleStateChange();
  });

  document.addEventListener("click", e => {
    const path = e.composedPath ? e.composedPath() : [];
    if (els["country-picker"] && !path.includes(els["country-picker"]) && !els["country-picker"].contains(e.target)) {
      closeCountryDropdown();
    }
    if (els["state-picker"] && !path.includes(els["state-picker"]) && !els["state-picker"].contains(e.target)) {
      closeStateDropdown();
    }
    if (els["source-picker"] && !path.includes(els["source-picker"]) && !els["source-picker"].contains(e.target)) {
      closeSourceDropdown();
    }
  });

  function closeSourceDropdown() { els["source-dropdown"]?.classList.add("hidden"); }

  els["source-trigger"]?.addEventListener("click", e => {
    e.stopPropagation();
    closeCountryDropdown();
    closeStateDropdown();
    els["source-dropdown"]?.classList.toggle("hidden");
  });

  function updateSourceModeLabel() {
    const checkboxes = document.querySelectorAll('#source-options-list input[type="checkbox"]');
    const checked = Array.from(checkboxes).filter(cb => cb.checked);
    if (els["source-summary"]) els["source-summary"].textContent = `${checked.length} selected`;
    if (els["source-selected-text"]) {
      if (checked.length === 0) els["source-selected-text"].textContent = "Select sources";
      else if (checked.length === 1) els["source-selected-text"].textContent = checked[0].parentElement.textContent.trim();
      else els["source-selected-text"].textContent = `${checked.length} Sources Selected`;
    }
    updatePlan();
  }

  els["source-options-list"]?.addEventListener("change", updateSourceModeLabel);
  els["select-all-sources-btn"]?.addEventListener("click", () => {
    document.querySelectorAll('#source-options-list input[type="checkbox"]').forEach(cb => cb.checked = true);
    updateSourceModeLabel();
  });
  els["clear-sources-btn"]?.addEventListener("click", () => {
    document.querySelectorAll('#source-options-list input[type="checkbox"]').forEach(cb => cb.checked = false);
    updateSourceModeLabel();
  });
  els["city-search"].addEventListener("input", renderCities);
  $("kw-suggest-btn")?.addEventListener("click", suggestKeywordsUI);
  $("kw-suggest-panel")?.addEventListener("click", e => {
    const all = e.target.closest("[data-kw-all]");
    const chip = e.target.closest("[data-kw]");
    const list = categories();
    const lower = new Set(list.map(c => c.toLowerCase()));
    if (all) {
      const group = e.target.closest(".kw-group");
      group.querySelectorAll("[data-kw]").forEach(b => { if (!lower.has(b.dataset.kw.toLowerCase())) { list.push(b.dataset.kw); lower.add(b.dataset.kw.toLowerCase()); } });
      setCategoryList(list);
    } else if (chip) {
      const k = chip.dataset.kw;
      setCategoryList(lower.has(k.toLowerCase()) ? list.filter(c => c.toLowerCase() !== k.toLowerCase()) : [...list, k]);
    } else return;
    syncSuggestChips();
  });
  els["category-input"].addEventListener("input", syncSuggestChips);
  els["category-input"].addEventListener("input", scheduleBestCities);
  $("pick-best-btn").addEventListener("click", () => pickBestCities(true));

  els["city-list"].addEventListener("change", e => {
    const region = e.target.closest("[data-region]");
    if (region) {
      const list = (locationCache.cities || {})[`${els["country-select"].value}_${region.dataset.region}`] || [];
      list.forEach(c => region.checked ? state.selectedCities.add(c) : state.selectedCities.delete(c));
      userPickedCities = true;
      renderCities();
      updatePlan();
      return;
    }
    const input = e.target.closest("[data-city]");
    if (!input) return;
    if (input.checked) state.selectedCities.add(input.dataset.city);
    else state.selectedCities.delete(input.dataset.city);
    userPickedCities = true;
    renderCities();
    updatePlan();
  });

  $("pick-top-btn").addEventListener("click", () => {
    if (categories().length && state.aiCheck) { userPickedCities = false; pickBestCities(true); return; } // best 35 for the keywords
    const cc = els["country-select"].value;
    const majors = Array.from(state.selectedStates).flatMap(code => (locationCache.prominent || {})[`${cc}_${code}`] || []);
    state.selectedCities = new Set(majors.length ? majors.slice(0, 35) : (locationCache.currentCities || []).slice(0, 35));
    renderCities(); updatePlan();
  });

  $("pick-all-btn").addEventListener("click", () => {
    const ccAll = els["country-select"].value;
    const majorsAll = Array.from(state.selectedStates).flatMap(code => (locationCache.prominent || {})[`${ccAll}_${code}`] || []);
    const top30 = majorsAll.length ? majorsAll.slice(0, 35) : (locationCache.currentCities || []).slice(0, 35);
    const stateName = locationCache.currentStateName;
    const items = stateName ? [stateName, ...top30] : top30;
    state.selectedCities = new Set(items);
    renderCities(); updatePlan();
  });

  $("clear-cities-btn").addEventListener("click", () => {
    state.selectedCities.clear();
    renderCities(); updatePlan();
  });

  [els["category-input"], els["webhook-input"], els["max-per-city-input"]].forEach(el => el && el.addEventListener("input", updatePlan));
  let kwTimer = null;
  els["category-input"]?.addEventListener("input", () => { clearTimeout(kwTimer); kwTimer = setTimeout(autoSelectCities, 600); });
  [els["toggle-email"], els["toggle-phone"], els["max-per-city-input"]].forEach(el => el && el.addEventListener("change", updatePlan));
  els["schedule-toggle"].addEventListener("change", updateScheduleUI);
  [els["schedule-preset"], els["schedule-time"], els["schedule-weekday"], els["schedule-cron"], els["schedule-timezone"]].forEach(el => {
    el.addEventListener("input", updateScheduleUI);
    el.addEventListener("change", updateScheduleUI);
  });

  // Webhook test
  els["test-webhook-btn"].addEventListener("click", async () => {
    const url = els["webhook-input"].value.trim();
    if (!url) { showToast("Enter a webhook URL first."); return; }
    try { await api.testWebhook(url); showToast("Webhook test sent."); }
    catch (err) { showToast(err.message || "Webhook test failed."); }
  });

  // Run campaign
  els["run-campaign-btn"].addEventListener("click", async () => {
    try {
      const job = await api.startCampaign(requirePayload());
      setTab("overview");
      await loadJobs();
      addActivity(`Campaign started: ${job.query || "new job"}`, "success");
      showToast("Campaign started.");
    } catch (err) { showToast(err.message || "Could not start campaign."); }
  });

  // Save schedule
  els["save-schedule-btn"].addEventListener("click", async () => {
    try {
      const campaign = requirePayload();
      if (!els["schedule-toggle"].checked) throw new Error("Enable recurring schedule first.");
      if (!els["schedule-name"].value.trim()) throw new Error("Enter a schedule name.");
      const cfg = scheduleConfig();
      if (!cfg.cron) throw new Error("Enter a valid cron expression.");
      await api.saveSchedule({ name: els["schedule-name"].value.trim(), cron: cfg.cron, timezone: cfg.timezone, ...campaign });
      await loadSchedules();
      setTab("schedules");
      addActivity(`Schedule saved: ${els["schedule-name"].value.trim()}`, "success");
      showToast("Schedule saved.");
    } catch (err) { showToast(err.message || "Could not save schedule."); }
  });

  // Refresh buttons
  $("refresh-schedules-btn").addEventListener("click", async () => {
    try { await loadSchedules(); showToast("Schedules refreshed."); }
    catch (err) { showToast(err.message || "Could not refresh schedules."); }
  });

  $("refresh-jobs-btn").addEventListener("click", async () => {
    try { await loadJobs(); showToast("Jobs refreshed."); }
    catch (err) { showToast(err.message || "Could not refresh jobs."); }
  });

  $("refresh-logs-btn")?.addEventListener("click", async () => {
    try { await loadJobs(); showToast("Logs refreshed."); }
    catch (err) { showToast(err.message || "Could not refresh logs."); }
  });

  // Campaign Details Modal close
  $("modal-close-btn")?.addEventListener("click", closeJobDetailsModal);
  document.getElementById("job-details-modal")?.addEventListener("click", e => {
    if (e.target.id === "job-details-modal") closeJobDetailsModal();
  });

  // Jobs filter
  els["jobs-status-filter"].addEventListener("change", renderJobsList);
  els["jobs-search-input"].addEventListener("input", renderJobsList);

  // Logs filter
  els["logs-search-input"].addEventListener("input", renderLogsTab);
  els["logs-job-filter"].addEventListener("change", renderLogsTab);

  // Copy all logs
  $("copy-logs-btn")?.addEventListener("click", () => {
    const text = state.globalErrorLog.map(e => `[${e.jobName}] ${e.time} ${e.message}${e.url ? ` (${e.url})` : ""}`).join("\n");
    navigator.clipboard.writeText(text).then(() => showToast("Errors copied to clipboard.")).catch(() => showToast("Could not copy."));
  });

  // Export all CSVs
  els["export-all-btn"].addEventListener("click", exportAllCsvs);

  // Schedule list delegation
  els["schedule-list"].addEventListener("click", async e => {
    const btn = e.target.closest("[data-schedule-delete]");
    if (!btn) return;
    if (!(await uiConfirm("Delete this schedule?"))) return;
    try { await api.deleteSchedule(btn.dataset.scheduleDelete); await loadSchedules(); showToast("Schedule deleted."); addActivity("Schedule deleted.", "warning"); }
    catch (err) { showToast(err.message || "Could not delete schedule."); }
  });

  // Active jobs grid delegation
  els["active-jobs-grid"].addEventListener("click", async e => {
    const toggleErr = e.target.closest("[data-toggle-errors]");
    if (toggleErr) {
      const id = toggleErr.dataset.toggleErrors;
      state.expandedErrors[id] = !state.expandedErrors[id];
      renderActiveJobs();
      return;
    }
    await handleJobAction(e);
  });

  // Jobs list delegation
  els["jobs-list"].addEventListener("change", e => {
    const box = e.target.closest("[data-select-job]");
    if (!box) return;
    if (box.checked) selectedJobIds.add(box.dataset.selectJob);
    else selectedJobIds.delete(box.dataset.selectJob);
    box.closest(".list-card")?.classList.toggle("is-selected", box.checked);
    updateDeleteSelectedBtn([...els["jobs-list"].querySelectorAll("[data-select-job]")].map(b => b.dataset.selectJob));
  });

  els["jobs-select-all"]?.addEventListener("change", e => {
    const boxes = [...els["jobs-list"].querySelectorAll("[data-select-job]")];
    for (const b of boxes) {
      b.checked = e.target.checked;
      b.closest(".list-card")?.classList.toggle("is-selected", b.checked);
      if (b.checked) selectedJobIds.add(b.dataset.selectJob); else selectedJobIds.delete(b.dataset.selectJob);
    }
    updateDeleteSelectedBtn(boxes.map(b => b.dataset.selectJob));
  });

  els["delete-selected-jobs-btn"]?.addEventListener("click", async () => {
    const ids = [...selectedJobIds];
    if (!ids.length) return;
    const active = state.jobs.filter(j => ids.includes(j.id) && ["running", "queued", "paused"].includes(j.status)).length;
    const { ok, clearDedup } = await confirmDeleteJobs(ids.length, active);
    if (!ok) return;
    try {
      const res = await api.deleteJobs(ids, clearDedup);
      selectedJobIds.clear();
      await loadJobs();
      const n = res?.deleted ?? ids.length;
      showToast(`Deleted ${n} job${n !== 1 ? "s" : ""}.` + (clearDedup ? ` Cleared ${res?.dedupCleared ?? 0} dedup entries.` : ""));
    } catch (err) {
      showToast(`Delete failed: ${err?.message || err}`);
    }
  });

  // "More" menus: one open at a time, close on outside click or after picking an item
  document.addEventListener("click", e => {
    document.querySelectorAll("details.more-menu[open]").forEach(d => {
      if (!d.contains(e.target) || e.target.closest(".menu-item")) d.removeAttribute("open");
    });
  });
  document.addEventListener("toggle", e => {
    if (e.target.matches?.("details.more-menu[open]")) document.querySelectorAll("details.more-menu[open]").forEach(d => { if (d !== e.target) d.removeAttribute("open"); });
  }, true);

  els["jobs-list"].addEventListener("click", async e => {
    if (e.target.closest("[data-select-job]")) return;
    const showErrors = e.target.closest("[data-show-job-errors]");
    if (showErrors) {
      setTab("logs");
      els["logs-job-filter"].value = showErrors.dataset.showJobErrors;
      renderLogsTab();
      return;
    }
    await handleJobAction(e);
  });

  // Bulk actions
  els["bulk-pause-btn"].addEventListener("click", async () => {
    const running = state.jobs.filter(j => j.status === "running");
    for (const j of running) { try { await api.pauseJob(j.id); } catch {} }
    await loadJobs();
    showToast(`Paused ${running.length} job${running.length !== 1 ? "s" : ""}.`);
  });

  els["bulk-cancel-btn"].addEventListener("click", async () => {
    const active = state.jobs.filter(j => ["running", "queued", "paused"].includes(j.status));
    if (!(await uiConfirm(`Cancel ${active.length} active job${active.length !== 1 ? "s" : ""}?`))) return;
    for (const j of active) { try { await api.cancelJob(j.id); } catch {} }
    await loadJobs();
    showToast(`Cancelled ${active.length} job${active.length !== 1 ? "s" : ""}.`);
  });

  els["bulk-resume-btn"].addEventListener("click", async () => {
    const paused = state.jobs.filter(j => j.status === "paused");
    for (const j of paused) { try { await api.resumeJob(j.id); } catch {} }
    await loadJobs();
    showToast(`Resumed ${paused.length} job${paused.length !== 1 ? "s" : ""}.`);
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", e => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT") return;
    if (e.ctrlKey && e.key === "n") { e.preventDefault(); setTab("campaign"); }
    if (e.ctrlKey && e.key === "r") { e.preventDefault(); loadJobs().catch(() => {}); showToast("Refreshing..."); }
    if (e.ctrlKey && e.key === "l") { e.preventDefault(); setTab("logs"); }
  });
}

/* ─── Job action handler (shared between grids) ────────────────────────── */
async function handleJobAction(e) {
  const detailsBtn = e.target.closest("[data-show-job-details]");
  const pauseBtn = e.target.closest("[data-pause]");
  const resumeBtn = e.target.closest("[data-resume]");
  const cancelBtn = e.target.closest("[data-cancel]");
  const skipBtn = e.target.closest("[data-skip]");
  const skipEnrichEl = e.target.closest("[data-skip-enrich]");
  const renameBtn = e.target.closest("[data-rename-job]");
  const viewBtn = e.target.closest("[data-job-view]");
  const dlBtn = e.target.closest("[data-job-download]");
  const dlFullBtn = e.target.closest("[data-job-download-full]");
  const rerunBtn = e.target.closest("[data-rerun]");
  const reEnrichBtn = e.target.closest("[data-re-enrich]");
  const aiCheckBtn = e.target.closest("[data-ai-check]");
  const clearJobDedupBtn = e.target.closest("[data-clear-job-dedup]");
  const liPhonesBtn = e.target.closest("[data-li-phones]");

  try {
    if (liPhonesBtn) {
      const id = liPhonesBtn.dataset.liPhones;
      if (!liPhonesBtn.textContent.includes("stop") && !(await uiConfirm("Open each LinkedIn lead's About page in this Chrome (in the background, one every 8-15 seconds, max 60 a day) and use its Phone field as the main phone? You must be logged in to LinkedIn here. These are automated visits on your account."))) return;
      await runLinkedInPhones(id, liPhonesBtn, { api, showToast, addActivity });
      await loadJobs().catch(() => {});
      return;
    }
    if (clearJobDedupBtn) {
      const id = clearJobDedupBtn.dataset.clearJobDedup;
      if (!(await uiConfirm("Clear dedup entries for this job only? Its leads can then be scraped and exported again. Other jobs are not affected."))) return;
      const r = await api.clearJobDedup(id);
      await refreshDedupStats().catch(() => {});
      showToast(`Removed ${r?.removed ?? 0} dedup entries for this job.`);
      addActivity(`Cleared ${r?.removed ?? 0} dedup entries for one job.`, "warning");
      return;
    }
    if (aiCheckBtn) {
      const id = aiCheckBtn.dataset.aiCheck;
      if (!state.aiCheck) { showToast("AI check is off: add NVIDIA_API_KEY to .env and restart the server."); return; }
      if (!(await uiConfirm("Ask AI to check this job's leads and remove the ones that aren't the business type you searched? Removed leads stay in Full data. Only name, category, website and About text are sent (no phones or emails)."))) return;
      const start = await api.startAiCheck(id);
      showToast(`AI check started for ${start.total} leads...`);
      addActivity(`AI quality check started for ${start.total} leads.`, "info");
      const timer = setInterval(async () => {
        try {
          const st = await api.getAiCheck(id);
          if (st.state === "done" || st.state === "failed") {
            clearInterval(timer);
            const s = st.summary || {};
            if (st.state === "done") {
              const msg = `AI check done: ${s.yes || 0} relevant, ${s.unsure || 0} unsure, ${s.no || 0} removed${s.failedBatches ? ` (${s.failedBatches} batches failed)` : ""}.`;
              showToast(msg); addActivity(msg, "success");
            } else {
              showToast(`AI check failed: ${st.error || "unknown error"}`); addActivity(`AI check failed: ${st.error || "unknown error"}`, "error");
            }
            await loadJobs();
          }
        } catch { /* keep polling */ }
      }, 3000);
      return;
    }
    if (reEnrichBtn) {
      const id = reEnrichBtn.dataset.reEnrich;
      if (!(await uiConfirm("Re-check websites of this job's leads for missing phone numbers and emails? No new Google Maps scraping is done."))) return;
      const start = await api.startReEnrich(id);
      if (start.state === "done" && start.total === 0) { showToast("Nothing to re-enrich: every lead with a website already has a phone and email."); return; }
      reEnrichBtn.disabled = true;
      showToast(`Re-enriching ${start.total} leads...`);
      addActivity(`Re-enrich started for ${start.total} leads.`, "info");
      const timer = setInterval(async () => {
        try {
          const st = await api.getReEnrich(id);
          reEnrichBtn.textContent = `Re-enriching ${st.done}/${st.total}`;
          if (st.state === "done" || st.state === "failed") {
            clearInterval(timer);
            reEnrichBtn.disabled = false;
            reEnrichBtn.textContent = "Re-enrich 🔄";
            if (st.state === "done") {
              showToast(`Re-enrich done: +${st.phonesAdded} phones, +${st.emailsAdded} emails.`);
              addActivity(`Re-enrich done: +${st.phonesAdded} phones, +${st.emailsAdded} emails.`, "success");
            } else {
              showToast(`Re-enrich failed: ${st.error || "unknown error"}`);
            }
            await loadJobs();
          }
        } catch { /* keep polling */ }
      }, 3000);
      return;
    }
    if (detailsBtn) {
      await showJobDetailsModal(detailsBtn.dataset.showJobDetails);
      return;
    }
    if (pauseBtn) {
      await api.pauseJob(pauseBtn.dataset.pause);
      await loadJobs();
      addActivity("Job paused.", "warning");
      showToast("Pause requested.");
      return;
    }
    if (resumeBtn) {
      await api.resumeJob(resumeBtn.dataset.resume);
      await loadJobs();
      addActivity("Job resumed.", "success");
      showToast("Job resumed.");
      return;
    }
    if (cancelBtn) {
      if (!(await uiConfirm("Cancel this job?"))) return;
      await api.cancelJob(cancelBtn.dataset.cancel);
      await loadJobs();
      addActivity("Job cancelled.", "error");
      showToast("Cancel requested.");
      return;
    }
    if (skipEnrichEl) {
      const job = state.jobs.find(j => j.id === skipEnrichEl.dataset.skipEnrich);
      const now = job?.progress?.stage === "enriching";
      if (!(await uiConfirm(now
        ? "Stop checking websites now and finish this job? Emails and phones found so far are kept."
        : "Skip the website checks for this job? Scraping continues as normal, and the job finishes without looking up emails on business websites."))) return;
      await api.skipEnrichment(skipEnrichEl.dataset.skipEnrich);
      await loadJobs();
      addActivity("Enrichment skipped.", "warning");
      showToast(now ? "Skipping enrichment, finishing the job..." : "Enrichment will be skipped for this job.");
      return;
    }
    if (skipBtn) {
      await api.skipJob(skipBtn.dataset.skip);
      await loadJobs();
      addActivity("Search skipped.", "warning");
      showToast("Skip requested.");
      return;
    }
    if (renameBtn) {
      const titleContainer = renameBtn.closest(".job-card-title");
      if (!titleContainer) return;
      state.editingJobId = renameBtn.dataset.renameJob;
      stopPolling();

      const job = state.jobs.find(j => j.id === state.editingJobId);
      const originalHtml = titleContainer.innerHTML;
      
      const { plainTitle } = getJobDisplayTitle(job);

      const input = document.createElement("input");
      input.type = "text";
      input.value = plainTitle;
      input.className = "input";
      input.style = "padding: 2px 6px; font-size: 13px; margin-right: 4px; width: 200px;";
      
      const saveBtn = document.createElement("button");
      saveBtn.textContent = "💾";
      saveBtn.className = "btn btn-ghost btn-sm";
      saveBtn.style = "padding: 2px; font-size: 12px;";
      
      const cancelBtn = document.createElement("button");
      cancelBtn.textContent = "❌";
      cancelBtn.className = "btn btn-ghost btn-sm";
      cancelBtn.style = "padding: 2px; font-size: 12px;";
      
      titleContainer.innerHTML = "";
      titleContainer.appendChild(input);
      titleContainer.appendChild(saveBtn);
      titleContainer.appendChild(cancelBtn);
      input.focus();
      
      const jobId = state.editingJobId;
      let finished = false; // Enter, the buttons and leaving the box can all fire; only the first counts
      const finish = async (save) => {
        if (finished) return;
        finished = true;
        const newName = input.value.trim();
        if (save && newName && newName !== plainTitle) {
          titleContainer.innerHTML = '<span style="opacity:0.5;">Saving...</span>';
          try {
            await api.renameJob(jobId, newName);
            state.renamed[jobId] = { name: newName, at: Date.now() };
            applyRenames(state.jobs, 0);
            showToast("Job renamed.");
          } catch (e) {
            showToast(e.message || "Failed to rename.");
          }
        }
        if (state.editingJobId === jobId) state.editingJobId = null;
        titleContainer.innerHTML = originalHtml;
        renderActiveJobs(); // show the new name in both lists right away
        renderJobsList();
        await loadJobs().catch(() => {}); // restarts polling
      };

      input.addEventListener("keydown", e => { if (e.key === "Enter") finish(true); else if (e.key === "Escape") finish(false); });
      // Clicking anywhere else (another tab, another job) saves; keep focus when pressing the two buttons.
      for (const b of [saveBtn, cancelBtn]) b.addEventListener("mousedown", e => e.preventDefault());
      // Short delay so the click that took the focus still reaches its button before the list is redrawn.
      input.addEventListener("blur", () => setTimeout(() => { if (document.hasFocus()) finish(true); }, 250));
      saveBtn.addEventListener("click", () => finish(true));
      cancelBtn.addEventListener("click", () => finish(false));
      return;
    }
    if (viewBtn) {
      const job = await api.getJob(viewBtn.dataset.jobView);
      await openViewer(job?.result?.csv || "", job?.result?.downloadName || `${slugify(job?.query || "leads")}.csv`);
      return;
    }
    if (dlBtn) {
      const job = await api.getJob(dlBtn.dataset.jobDownload);
      const csv = job?.result?.csv || "";
      if (!csv) throw new Error("No CSV data available.");
      const filename = job?.result?.downloadName || `${slugify(job?.query || "leads")}.csv`;
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement("a"), { href: url, download: filename }).click();
      URL.revokeObjectURL(url);
      return;
    }
    if (dlFullBtn) {
      const job = await api.getJob(dlFullBtn.dataset.jobDownloadFull);
      const csv = job?.result?.fullCsv || "";
      if (!csv) throw new Error("No full CSV data available.");
      const filename = job?.result?.fullDownloadName || `${slugify(job?.query || "leads")}-full.csv`;
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement("a"), { href: url, download: filename }).click();
      URL.revokeObjectURL(url);
      return;
    }
    if (rerunBtn) {
      const job = state.jobs.find(j => j.id === rerunBtn.dataset.rerun);
      if (!job?.request) { showToast("Job data not available for re-run."); return; }
      await prefillCampaignForm(job.request);
      showToast("Settings copied to New Campaign. Edit anything, then click Run.");
      return;
    }
  } catch (err) {
    showToast(err.message || "Job action failed.");
  }
}

/* ─── Init ──────────────────────────────────────────────────────────────── */
async function init() {
  cacheEls();
  await initTheme();
  injectIcons();
  bindThemeButtons();
  bind();
  renderCountries();
  renderStates();
  updateScheduleUI();
  updatePlan();
  await refreshHealth();

  if (await hydrateUser()) {
    await bootWorkspace();
  }
}

init().catch(err => {
  console.error(err);
  const toast = $("toast");
  if (toast) {
    toast.textContent = err.message || "Failed to initialize dashboard.";
    toast.classList.remove("hidden");
  }
});
