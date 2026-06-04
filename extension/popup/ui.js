import { el, panels, tabButtons } from "./dom.js";
import { state } from "./state.js";
import { esc, fmt, getLocations, numFmt } from "./helpers.js";

function pillClass(status) {
  return {
    running: "running",
    completed: "completed",
    paused: "paused",
    failed: "failed",
  }[status] || "muted";
}

export function setWorkspaceAlert(message = "", tone = "soft") {
  el["workspace-alert"].hidden = !message;
  el["workspace-alert"].textContent = message;
  el["workspace-alert"].className = `alert ${tone}`;
}

export function setAuthAlert(message = "") {
  el["auth-alert"].hidden = !message;
  el["auth-alert"].textContent = message;
}

export function renderHealth() {
  const badge = el["server-badge"];
  badge.textContent = state.health.ok ? "Server online" : "Server offline";
  badge.className = `status-pill ${state.health.ok ? "success" : "idle"}`;

  el["hs-sqlite"].textContent = state.health.sqlite ? "On" : "Off";
  el["hs-scheduler"].textContent = state.health.scheduler ? "On" : "Off";
  el["hs-proxies"].textContent = numFmt(state.health.proxyPoolSize);
  el["hs-max-searches"].textContent = numFmt(state.health.maxCampaignSearches);
}

export function renderAuthGate() {
  const isAuthed = Boolean(state.auth.user && state.auth.accessToken);
  el["login-shell"].hidden = isAuthed;
  el["product-shell"].hidden = !isAuthed;
  el["user-badge"].textContent = isAuthed ? `${state.auth.user.email}` : "Signed out";
  el["user-badge"].className = `status-pill ${isAuthed ? "success" : "muted"}`;
  el["sum-user-email"].textContent = isAuthed ? state.auth.user.email : "—";
}

export function renderTabs() {
  tabButtons().forEach(btn => btn.classList.toggle("active", btn.dataset.tab === state.ui.activeTab));
  panels().forEach(panel => {
    panel.hidden = panel.id !== `panel-${state.ui.activeTab}`;
    panel.classList.toggle("active", panel.id === `panel-${state.ui.activeTab}`);
  });
}

export function renderCountries() {
  const locations = getLocations();
  el["sel-country"].innerHTML = `<option value="">Select country</option>` + (locations.countries || []).map(country => `<option value="${esc(country.code)}">${esc((country.flag ? `${country.flag} ` : "") + country.name)}</option>`).join("");
}

export function renderStates(countryCode) {
  const states = getLocations().states?.[countryCode] || [];
  el["sel-state"].disabled = !states.length;
  el["sel-state"].innerHTML = `<option value="">Select state</option>` + states.map(item => `<option value="${esc(item.name)}">${esc(item.name)}</option>`).join("");
}

export function renderCities() {
  const cities = state.currentStateCities || [];
  el["city-picker-card"].hidden = !cities.length;
  if (!cities.length) {
    el["city-checklist"].innerHTML = "";
    el["city-mode-label"].textContent = "No cities";
    return;
  }

  const query = el["city-filter"].value.trim().toLowerCase();
  const visible = query ? cities.filter(city => city.toLowerCase().includes(query)) : cities;
  const selected = state.selectedCities;
  const topCount = Math.min(25, cities.length);
  const selectedCount = [...selected].length;
  const topSlice = cities.slice(0, topCount);
  const isTop = selectedCount === topSlice.length && topSlice.every(city => selected.has(city));

  el["city-mode-label"].textContent = !selectedCount ? "No cities selected" : selectedCount === cities.length ? "All cities selected" : isTop ? `Top ${topCount} selected` : `${selectedCount} cities selected`;

  el["city-checklist"].innerHTML = visible.length
    ? visible.map(city => `<label class="city-option"><input type="checkbox" data-city="${esc(city)}" ${selected.has(city) ? "checked" : ""}><span>${esc(city)}</span></label>`).join("")
    : `<div class="empty-state">No cities match that filter.</div>`;
}

export function renderSearchPlan(categories, cities) {
  const total = categories.length * cities.length;
  if (!categories.length || !cities.length) {
    el["search-plan"].hidden = true;
    el["search-plan-badge"].textContent = "Ready";
    el["search-plan-badge"].className = "status-pill muted";
    return;
  }

  const over = total > state.health.maxCampaignSearches;
  const warn = !over && total >= Math.max(100, Math.floor(state.health.maxCampaignSearches * 0.7));
  el["search-plan"].hidden = false;
  el["search-plan"].className = `hint-box ${over ? "" : "success"}`;
  el["search-plan"].textContent = `${numFmt(total)} searches across ${categories.length} categories and ${cities.length} cities.` + (over ? ` Reduce size to stay under ${state.health.maxCampaignSearches}.` : warn ? " Large run warning: this may take a while." : " This plan is ready to run.");
  el["search-plan-badge"].textContent = over ? "Too Large" : warn ? "Large Run" : "Ready";
  el["search-plan-badge"].className = `status-pill ${over ? "failed" : warn ? "paused" : "success"}`;
}

export function renderScheduleBox(show, previewText) {
  el["schedule-box"].hidden = !show;
  el["save-schedule-btn"].hidden = !show;
  el["cron-preview"].textContent = previewText;
}

export function renderJobDetail() {
  const job = state.jobDetail;
  const errors = state.jobErrors || [];
  const selected = Boolean(job);
  el["job-empty"].hidden = selected;
  el["job-card"].hidden = !selected;
  if (!selected) {
    el["export-state"].textContent = "Select a completed job to open the viewer or download CSV.";
    return;
  }

  const progress = job.progress || {};
  const result = job.result || {};
  const rows = Number(result.count || 0);
  const dupes = Number(result.skippedDuplicates || 0);
  const emails = Number(result.enrichedCount || 0);
  const pct = progress.totalPlaces ? Math.min(100, Math.round((progress.processedPlaces / progress.totalPlaces) * 100)) : 0;

  el["jc-title"].textContent = job.query || "Lead job";
  el["jc-message"].textContent = progress.message || `${rows} leads`;
  el["jc-badge"].textContent = job.status || "queued";
  el["jc-badge"].className = `status-pill ${pillClass(job.status)}`;

  el["jc-progress"].hidden = !progress.totalPlaces || ["completed", "failed"].includes(job.status);
  el["progress-fill"].style.width = `${pct}%`;
  el["progress-label"].textContent = `${numFmt(progress.processedPlaces || 0)} / ${numFmt(progress.totalPlaces || 0)} places`;
  el["progress-pct"].textContent = `${pct}%`;

  el["s-rows"].textContent = numFmt(rows);
  el["s-emails"].textContent = numFmt(emails);
  el["s-dupes"].textContent = numFmt(dupes);
  el["s-errors"].textContent = numFmt(errors.length);

  el["pause-btn"].hidden = job.status !== "running";
  el["resume-btn"].hidden = job.status !== "paused";
  const canExport = Boolean(result.csv || result.files?.csvUrl || result.downloadName);
  el["view-btn"].hidden = !canExport;
  el["dl-btn"].hidden = !canExport;

  el["job-errors-box"].hidden = !errors.length;
  el["err-toggle-btn"].textContent = state.ui.errOpen ? `Hide Errors (${errors.length})` : `Show Errors (${errors.length})`;
  el["err-log-panel"].hidden = !state.ui.errOpen;
  el["err-log-panel"].innerHTML = errors.map(item => `<div class="err-entry"><span class="err-time">${esc(fmt(item.time))}</span>${esc(item.message)}${item.url ? `<div class="err-time">${esc(item.url)}</div>` : ""}</div>`).join("");

  el["export-state"].textContent = canExport ? `Selected job: ${job.query}` : "This job does not have an export yet.";
}

export function renderJobHistory() {
  const jobs = state.jobs || [];
  el["history-list"].innerHTML = jobs.length ? jobs.map(job => {
    const active = state.activeJobId === job.id;
    return `<button class="history-item ${active ? "active" : ""}" data-job-id="${esc(job.id)}" type="button">
      <div class="history-top">
        <div>
          <div class="history-title">${esc(job.query)}</div>
          <div class="history-meta">${esc(fmt(job.updatedAt))}</div>
        </div>
        <span class="status-pill ${pillClass(job.status)}">${esc(job.status)}</span>
      </div>
      <div class="chip-row">
        <span class="chip">${numFmt(job.count)} rows</span>
        <span class="chip blue">${numFmt(job.enrichedCount)} emails</span>
        <span class="chip amber">${numFmt(job.skippedDuplicates)} dupes</span>
        <span class="chip red">${numFmt(job.errorCount)} errors</span>
      </div>
    </button>`;
  }).join("") : `<div class="empty-state">No jobs yet.</div>`;

  const total = jobs.reduce((sum, job) => sum + Number(job.count || 0), 0);
  el["sum-total-leads"].textContent = numFmt(total);
}

export function renderSchedules() {
  const schedules = state.schedules || [];
  el["schedule-list"].innerHTML = schedules.length ? schedules.map(schedule => `<div class="schedule-item">
    <div class="schedule-top">
      <div>
        <div class="schedule-title">${esc(schedule.name)}</div>
        <div class="schedule-meta">${esc(schedule.timezone)} · ${esc(schedule.cron)}</div>
      </div>
      <span class="status-pill ${schedule.enabled ? "success" : "muted"}">${schedule.enabled ? "enabled" : "disabled"}</span>
    </div>
    <div class="chip-row">
      <span class="chip">${(schedule.request?.categories || []).length} categories</span>
      <span class="chip blue">${(schedule.request?.cities || []).length} cities</span>
      <span class="chip">Last run: ${esc(schedule.lastRunAt ? fmt(schedule.lastRunAt) : "Never")}</span>
    </div>
    <div class="action-row wrap" style="margin-top:10px;">
      <button class="btn danger small" data-delete-schedule="${esc(schedule.id)}" type="button">Delete</button>
    </div>
  </div>`).join("") : `<div class="empty-state">No schedules saved yet. Create one from the Campaign tab.</div>`;
  el["sum-schedules"].textContent = numFmt(schedules.length);
}

export function renderDedup() {
  el["dedup-count"].textContent = numFmt(state.dedup.seenUrlCount || 0);
  el["sum-seen-urls"].textContent = numFmt(state.dedup.seenUrlCount || 0);
}
