import { api, login, register, logout, getCurrentUser, getSavedAuth } from "./api.js";
import { setLocal } from "../shared/storage.js";
import { injectIcons } from "../shared/icons.js";
import { initTheme, bindThemeButtons } from "../shared/theme.js";

/* ─── State ─────────────────────────────────────────────────────────────── */
const state = {
  jobs: [],
  schedules: [],
  selectedCities: new Set(),
  pollTimer: null,
  autoRefresh: true,
  maxCampaignSearches: 250,
  activityLog: [],       // { time, message, type }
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

function elapsed(startIso) {
  if (!startIso) return "-";
  const ms = Date.now() - new Date(startIso).getTime();
  if (ms < 0) return "-";
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}h ${m % 60}m`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

function estimateEta(job) {
  const p = job.progress || {};
  const total = Number(p.totalRuns ?? p.totalPlaces ?? 0);
  const done = Number(p.processedRuns ?? p.processedPlaces ?? 0);
  if (!total || !done || job.status !== "running") return "";
  const started = new Date(job.createdAt).getTime();
  const now = Date.now();
  const elapsedMs = now - started;
  const rate = done / elapsedMs;
  const remaining = (total - done) / rate;
  const eta = new Date(now + remaining);

  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);

  const isSameDay = (d1, d2) =>
    d1.getDate() === d2.getDate() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getFullYear() === d2.getFullYear();

  let dateStr = "";
  if (isSameDay(eta, today)) {
    dateStr = "Today";
  } else if (isSameDay(eta, tomorrow)) {
    dateStr = "Tomorrow";
  } else {
    dateStr = eta.toLocaleDateString([], { month: "short", day: "numeric" });
    if (eta.getFullYear() !== today.getFullYear()) {
      dateStr += `, ${eta.getFullYear()}`;
    }
  }

  const hours = eta.getHours();
  const minutes = eta.getMinutes();
  const ampm = hours >= 12 ? "pm" : "am";
  const displayHours = hours % 12 || 12;
  const displayMinutes = minutes < 10 ? `0${minutes}` : minutes;
  const timeStr = minutes === 0 ? `${displayHours} ${ampm}` : `${displayHours}:${displayMinutes} ${ampm}`;

  return `ETA: ${dateStr} ${timeStr}`;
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
    "category-input", "country-select", "state-select", "city-search", "city-list", "city-summary",
    "toggle-email", "toggle-phone", "webhook-input", "test-webhook-btn",
    "schedule-toggle", "schedule-config", "schedule-name", "schedule-preset",
    "schedule-timezone", "schedule-time", "weekday-wrap", "schedule-weekday",
    "custom-cron-wrap", "schedule-cron", "cron-preview",
    "search-plan", "run-campaign-btn", "save-schedule-btn",
    "active-jobs-grid", "activity-feed",
    "bulk-pause-btn", "bulk-cancel-btn", "bulk-resume-btn",
    "jobs-loading", "jobs-list", "jobs-status-filter", "jobs-search-input", "export-all-btn",
    "schedule-loading", "schedule-list",
    "logs-feed", "logs-search-input", "logs-job-filter", "copy-logs-btn",
    "toast",
  ];
  ids.forEach(id => { els[id] = $(id); });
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

/* ─── Locations ─────────────────────────────────────────────────────────── */
function locations() { return window.LOCATIONS || { countries: [], states: {} }; }

function currentStateEntry() {
  const states = locations().states?.[els["country-select"].value] || [];
  return states.find(e => e.name === els["state-select"].value) || null;
}

function renderCountries() {
  els["country-select"].innerHTML = [
    '<option value="">Select country</option>',
    ...(locations().countries || []).map(c => `<option value="${esc(c.code)}">${esc(c.flag || "")} ${esc(c.name)}</option>`),
  ].join("");
}

function renderStates() {
  const states = locations().states?.[els["country-select"].value] || [];
  els["state-select"].disabled = !states.length;
  els["state-select"].innerHTML = [
    '<option value="">Select state</option>',
    ...states.map(e => `<option value="${esc(e.name)}">${esc(e.name)}</option>`),
  ].join("");
  state.selectedCities.clear();
  renderCities();
  updatePlan();
}

function renderCities() {
  const se = currentStateEntry();
  if (!se) {
    els["city-list"].innerHTML = '<div class="empty-state">Select a country and state first.</div>';
    els["city-summary"].textContent = "0 selected";
    return;
  }
  const all = se.cities || [];
  const q = els["city-search"].value.trim().toLowerCase();
  const vis = all.filter(c => c.toLowerCase().includes(q));
  const sc = state.selectedCities;
  const stateChecked = sc.has(se.name);

  if (stateChecked) {
    els["city-summary"].textContent = sc.size === 1 ? "Entire State selected" : `Entire State + ${sc.size - 1} cities`;
  } else {
    els["city-summary"].textContent = `${sc.size} of ${all.length} selected`;
  }

  const stateLabel = `Entire State (${se.name})`;
  let stateHtml = "";
  if (!q || stateLabel.toLowerCase().includes(q)) {
    stateHtml = `<label class="city-item" style="border-color:var(--primary);font-weight:bold"><input type="checkbox" data-city="${esc(se.name)}" ${stateChecked ? "checked" : ""}><span>${esc(stateLabel)}</span></label>`;
  }

  if (!vis.length && !stateHtml) {
    els["city-list"].innerHTML = '<div class="empty-state">No cities match your search.</div>';
    return;
  }

  els["city-list"].innerHTML = stateHtml + vis.map(c =>
    `<label class="city-item"><input type="checkbox" data-city="${esc(c)}" ${sc.has(c) ? "checked" : ""}><span>${esc(c)}</span></label>`
  ).join("");
}

function categories() { return els["category-input"].value.split(/[\n,]/).map(v => v.trim()).filter(Boolean); }
function cities() { return [...state.selectedCities]; }

function payload() {
  return {
    categories: categories(),
    cities: cities(),
    enableEmailEnrichment: Boolean(els["toggle-email"].checked),
    enablePhoneEnrichment: Boolean(els["toggle-phone"].checked),
    webhookUrl: els["webhook-input"].value.trim() || undefined,
  };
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

function updatePlan() {
  const cc = categories().length, ci = cities().length;
  const searches = cc * ci;
  const limit = state.maxCampaignSearches || 250;
  els["search-plan"].className = "plan-box";
  if (!searches) { els["search-plan"].textContent = "Fill the campaign details to preview the workload."; return; }
  if (searches > limit) {
    els["search-plan"].classList.add("warn");
    els["search-plan"].textContent = `${numFmt(searches)} searches — exceeds limit of ${numFmt(limit)}.`;
    return;
  }
  if (searches > Math.round(limit * 0.75)) {
    els["search-plan"].classList.add("warn");
    els["search-plan"].textContent = `${numFmt(searches)} searches — large run (limit: ${numFmt(limit)}).`;
    return;
  }
  els["search-plan"].classList.add("ok");
  els["search-plan"].textContent = `${numFmt(searches)} searches across ${cc} categories × ${ci} cities. ${els["schedule-toggle"].checked ? "Will also be saved as a recurring schedule." : "Runs immediately as a one-time campaign."}`;
}

/* ─── Health ────────────────────────────────────────────────────────────── */
async function refreshHealth() {
  try {
    const h = await api.getHealth();
    const px = h.proxyPoolSize ?? h.proxies ?? 0;
    state.maxCampaignSearches = Number(h.maxCampaignSearches || 250);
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

/* ─── Multi-Job Live Dashboard ──────────────────────────────────────────── */
function renderActiveJobs() {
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
    const errors = Number(job.errorLog?.length ?? job.errorCount ?? 0);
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
        <div class="job-heading">
          <div>
            <div class="job-title">${esc(job.query || "Campaign Job")}</div>
            <div class="job-subtitle">${esc(p.message || `Updated ${fmtDate(job.updatedAt)}`)}</div>
          </div>
          <div style="display:flex;gap:6px;align-items:center">
            ${errorBadgeHtml}
            <span class="status-badge ${esc(String(job.status || "").toLowerCase())}">${esc(job.status || "unknown")}</span>
          </div>
        </div>

        <div class="progress-card">
          <div class="progress-meta">
            <span>${total > 0 ? `${numFmt(done)} / ${numFmt(total)} steps` : "Waiting..."}</span>
            <span>${pct}%</span>
          </div>
          <div class="progress-track"><div style="width:${pct}%"></div></div>
          <div style="display:flex;justify-content:space-between;margin-top:6px">
            <span class="job-elapsed">⏱ ${elapsed(job.createdAt)}</span>
            ${eta ? `<span class="job-elapsed">${esc(eta)}</span>` : ""}
          </div>
        </div>

        <div class="job-metrics">
          <div><strong>${numFmt(extracted)}</strong><small>Extracted</small></div>
          <div><strong>${numFmt(saved)}</strong><small>New Leads</small></div>
          <div><strong>${numFmt(emails)}</strong><small>Emails</small></div>
          <div><strong>${numFmt(dupes)}</strong><small>Dupes</small></div>
        </div>

        ${errorDrawerHtml}

        <div class="inline-actions">
          ${job.status === "running" ? `<button class="btn btn-warning btn-sm" data-pause="${esc(job.id)}"><span class="btn-label">Pause</span></button>` : ""}
          ${job.status === "paused" ? `<button class="btn btn-secondary btn-sm" data-resume="${esc(job.id)}"><span class="btn-label">Resume</span></button>` : ""}
          ${job.status === "running" ? `<button class="btn btn-danger-soft btn-sm" data-skip="${esc(job.id)}"><span class="btn-label">Skip</span></button>` : ""}
          ${["running", "queued", "paused"].includes(job.status) ? `<button class="btn btn-danger-soft btn-sm" data-cancel="${esc(job.id)}"><span class="btn-label">Cancel</span></button>` : ""}
        </div>
      </article>
    `;
  }).join("");
}

/* ─── Jobs Tab (all jobs with filtering) ────────────────────────────────── */
function renderJobsList() {
  const statusFilter = els["jobs-status-filter"].value;
  const searchQuery = els["jobs-search-input"].value.trim().toLowerCase();
  let filtered = state.jobs;

  if (statusFilter !== "all") filtered = filtered.filter(j => j.status === statusFilter);
  if (searchQuery) filtered = filtered.filter(j => (j.query || "").toLowerCase().includes(searchQuery));

  if (!filtered.length) {
    els["jobs-list"].innerHTML = '<div class="empty-state">No jobs match the current filters.</div>';
    return;
  }

  els["jobs-list"].innerHTML = filtered.map(job => {
    const errors = Number(job.errorLog?.length ?? job.errorCount ?? 0);
    const { extracted, saved, emails, dupes } = getJobMetricsData(job);
    const hasCsv = Boolean(job.result?.csv || job.csvUrl);
    const hasFullCsv = Boolean(job.result?.fullCsv || job.fullCsvUrl);

    return `
      <article class="list-card">
        <div class="list-head">
          <div>
            <div class="list-title">${esc(job.query || "Campaign Job")}</div>
            <div class="list-sub">${esc(`Updated ${fmtDate(job.updatedAt)}`)} · Duration: ${elapsed(job.createdAt)}</div>
          </div>
          <div style="display:flex;gap:6px;align-items:center">
            ${errors > 0 ? `<span class="error-badge" data-show-job-errors="${esc(job.id)}">${errors} errors</span>` : ""}
            <span class="status-badge ${esc(String(job.status || "").toLowerCase())}">${esc(job.status || "unknown")}</span>
          </div>
        </div>
        <div class="chip-row">
          <span class="chip">${numFmt(extracted)} extracted</span>
          <span class="chip green">${numFmt(saved)} new</span>
          <span class="chip blue">${numFmt(emails)} emails</span>
          <span class="chip amber">${numFmt(dupes)} dupes</span>
          ${errors > 0 ? `<span class="chip red">${numFmt(errors)} errors</span>` : ""}
        </div>
        <div class="inline-actions" style="margin-top:10px">
          ${job.status === "paused" ? `<button class="btn btn-secondary btn-sm" data-resume="${esc(job.id)}">Resume</button>` : ""}
          ${job.status === "running" ? `<button class="btn btn-warning btn-sm" data-pause="${esc(job.id)}">Pause</button>` : ""}
          ${["running", "queued", "paused"].includes(job.status) ? `<button class="btn btn-danger-soft btn-sm" data-cancel="${esc(job.id)}">Cancel</button>` : ""}
          ${hasCsv ? `
            <button class="btn btn-ghost btn-sm" data-job-view="${esc(job.id)}">View Data</button>
            <button class="btn btn-ghost btn-sm" data-job-download="${esc(job.id)}" title="Download clean data (deduplicated)">Download</button>
            ${hasFullCsv ? `<button class="btn btn-secondary btn-sm" data-job-download-full="${esc(job.id)}" title="Download full data (keeps duplicates)">Download (Full Data)</button>` : ""}
          ` : ""}
          ${job.status === "completed" ? `<button class="btn btn-ghost btn-sm" data-rerun="${esc(job.id)}">Re-run</button>` : ""}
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

/* ─── Metrics bar ───────────────────────────────────────────────────────── */
function getJobMetricsData(job) {
  const p = job.progress || {};
  const live = Number(p.rowsCollected ?? 0);
  const final = job.result
    ? (Number(job.result.count) + Number(job.result.skippedDuplicates ?? 0))
    : Number(job.count ?? 0);
  const extracted = Math.max(live, final);

  const saved = job.result ? Number(job.result.count) : live;
  const emails = Number(p.enrichedCount ?? job.result?.enrichedCount ?? job.enrichedCount ?? 0);
  const dupes = Number(job.result?.skippedDuplicates ?? job.skippedDuplicates ?? 0);

  return { extracted, saved, emails, dupes };
}

function updateMetrics() {
  els["metric-total-leads"].textContent = numFmt(state.jobs.reduce((s, j) => {
    const data = getJobMetricsData(j);
    return s + data.extracted;
  }, 0));
  els["metric-active-jobs"].textContent = numFmt(state.jobs.filter(j => ["running", "queued", "paused"].includes(j.status)).length);
  const totalErrors = state.jobs.reduce((s, j) => s + Number(j.errorLog?.length ?? j.errorCount ?? 0), 0);
  els["metric-total-errors"].textContent = numFmt(totalErrors);
}

/* ─── Load data ─────────────────────────────────────────────────────────── */
function stopPolling() {
  if (state.pollTimer) clearTimeout(state.pollTimer);
  state.pollTimer = null;
}

async function loadJobs() {
  const resp = await api.getJobs();
  const jobs = resp.jobs || resp || [];

  // Track previous error counts for pulse animation
  const prevMap = {};
  state.jobs.forEach(j => { prevMap[j.id] = j.errorLog?.length ?? j.errorCount ?? 0; });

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

  state.jobs = detailed;
  updateMetrics();
  buildGlobalErrorLog();
  renderActiveJobs();
  renderJobsList();
  renderLogsTab();

  // Schedule next poll: 2s if active jobs exist, 60s (1 min) if idle
  stopPolling();
  const hasActive = state.jobs.some(j => ["running", "queued"].includes(j.status));
  if (state.autoRefresh) {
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
  } catch { setAppVisible(false); return false; }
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
  window.addEventListener("auth:expired", () => {
    stopPolling();
    setAppVisible(false);
    setAuthMode("login");
    setAuthMessage("Your session expired. Please login again.", "error");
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
    if (!confirm("Clear the dedup store? This will allow previously seen listings to be exported again.")) return;
    try { await api.clearDedup(); await refreshDedupStats(); showToast("Dedup store cleared."); addActivity("Dedup store cleared.", "warning"); }
    catch (err) { showToast(err.message || "Could not clear dedup."); }
  });

  // Campaign inputs
  els["country-select"].addEventListener("change", renderStates);
  els["state-select"].addEventListener("change", () => {
    const se = currentStateEntry();
    state.selectedCities = new Set((se?.cities || []).slice(0, 25));
    renderCities();
    updatePlan();
  });
  els["city-search"].addEventListener("input", renderCities);

  els["city-list"].addEventListener("change", e => {
    const input = e.target.closest("[data-city]");
    if (!input) return;
    if (input.checked) state.selectedCities.add(input.dataset.city);
    else state.selectedCities.delete(input.dataset.city);
    renderCities();
    updatePlan();
  });

  $("pick-top-btn").addEventListener("click", () => {
    const se = currentStateEntry();
    state.selectedCities = new Set((se?.cities || []).slice(0, 25));
    renderCities(); updatePlan();
  });

  $("pick-all-btn").addEventListener("click", () => {
    const se = currentStateEntry();
    state.selectedCities = new Set(se?.cities || []);
    renderCities(); updatePlan();
  });

  $("clear-cities-btn").addEventListener("click", () => {
    state.selectedCities.clear();
    renderCities(); updatePlan();
  });

  [els["category-input"], els["webhook-input"]].forEach(el => el.addEventListener("input", updatePlan));
  [els["toggle-email"], els["toggle-phone"]].forEach(el => el.addEventListener("change", updatePlan));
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
    if (!confirm("Delete this schedule?")) return;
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
  els["jobs-list"].addEventListener("click", async e => {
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
    if (!confirm(`Cancel ${active.length} active job${active.length !== 1 ? "s" : ""}?`)) return;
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
  const pauseBtn = e.target.closest("[data-pause]");
  const resumeBtn = e.target.closest("[data-resume]");
  const cancelBtn = e.target.closest("[data-cancel]");
  const skipBtn = e.target.closest("[data-skip]");
  const viewBtn = e.target.closest("[data-job-view]");
  const dlBtn = e.target.closest("[data-job-download]");
  const dlFullBtn = e.target.closest("[data-job-download-full]");
  const rerunBtn = e.target.closest("[data-rerun]");

  try {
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
      if (!confirm("Cancel this job?")) return;
      await api.cancelJob(cancelBtn.dataset.cancel);
      await loadJobs();
      addActivity("Job cancelled.", "error");
      showToast("Cancel requested.");
      return;
    }
    if (skipBtn) {
      await api.skipJob(skipBtn.dataset.skip);
      await loadJobs();
      addActivity("Search skipped.", "warning");
      showToast("Skip requested.");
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
      const newJob = await api.startCampaign(job.request);
      setTab("overview");
      await loadJobs();
      addActivity(`Re-run started: ${newJob.query || "campaign"}`, "success");
      showToast("Campaign re-run started.");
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
