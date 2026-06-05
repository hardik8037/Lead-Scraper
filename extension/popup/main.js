import { api, login, register, logout, getCurrentUser, getSavedAuth } from "./api.js";
import { setLocal } from "../shared/storage.js";
import { injectIcons } from "../shared/icons.js";
import { initTheme, bindThemeButtons } from "../shared/theme.js";

const state = {
  jobs: [],
  schedules: [],
  currentJobId: "",
  selectedCities: new Set(),
  lastCsv: "",
  lastFilename: "leads.csv",
  pollTimer: null,
  maxCampaignSearches: 250,
};

const $ = id => document.getElementById(id);

const els = {
  authScreen: $("auth-screen"),
  appScreen: $("app-screen"),
  authMessage: $("auth-message"),
  loginForm: $("login-form"),
  registerForm: $("register-form"),
  loginBtn: $("login-btn"),
  registerBtn: $("register-btn"),
  loginEmail: $("login-email"),
  loginPassword: $("login-password"),
  registerEmail: $("register-email"),
  registerPassword: $("register-password"),
  authTabs: [...document.querySelectorAll(".auth-tab")],
  navButtons: [...document.querySelectorAll(".nav-btn")],
  tabPanels: [...document.querySelectorAll(".tab-panel")],
  authServerDot: $("auth-server-dot"),
  authServerStatus: $("auth-server-status"),
  authDbStatus: $("auth-db-status"),
  authProxyStatus: $("auth-proxy-status"),
  serverDot: $("server-dot"),
  serverStatus: $("server-status"),
  metricTotalLeads: $("metric-total-leads"),
  metricActiveJobs: $("metric-active-jobs"),
  kpiSqlite: $("kpi-sqlite"),
  kpiScheduler: $("kpi-scheduler"),
  kpiProxies: $("kpi-proxies"),
  kpiDedup: $("kpi-dedup"),
  userName: $("user-name"),
  userEmail: $("user-email"),
  userAvatar: $("user-avatar"),
  categoryInput: $("category-input"),
  countrySelect: $("country-select"),
  stateSelect: $("state-select"),
  citySearch: $("city-search"),
  cityList: $("city-list"),
  citySummary: $("city-summary"),
  toggleEmail: $("toggle-email"),
  togglePhone: $("toggle-phone"),
  webhookInput: $("webhook-input"),
  testWebhookBtn: $("test-webhook-btn"),
  scheduleToggle: $("schedule-toggle"),
  scheduleConfig: $("schedule-config"),
  scheduleName: $("schedule-name"),
  schedulePreset: $("schedule-preset"),
  scheduleTimezone: $("schedule-timezone"),
  scheduleTime: $("schedule-time"),
  weekdayWrap: $("weekday-wrap"),
  scheduleWeekday: $("schedule-weekday"),
  customCronWrap: $("custom-cron-wrap"),
  scheduleCron: $("schedule-cron"),
  cronPreview: $("cron-preview"),
  searchPlan: $("search-plan"),
  runCampaignBtn: $("run-campaign-btn"),
  saveScheduleBtn: $("save-schedule-btn"),
  currentJobSkeleton: $("current-job-skeleton"),
  currentJobEmpty: $("current-job-empty"),
  currentJobCard: $("current-job-card"),
  currentJobTitle: $("current-job-title"),
  currentJobMessage: $("current-job-message"),
  currentJobStatus: $("current-job-status"),
  currentJobProgressLabel: $("current-job-progress-label"),
  currentJobProgressPct: $("current-job-progress-pct"),
  currentJobProgressFill: $("current-job-progress-fill"),
  currentJobRows: $("current-job-rows"),
  currentJobEmails: $("current-job-emails"),
  currentJobDupes: $("current-job-dupes"),
  currentJobErrors: $("current-job-errors"),
  pauseJobBtn: $("pause-job-btn"),
  cancelJobBtn: $("cancel-job-btn"),
  resumeJobBtn: $("resume-job-btn"),
  skipJobBtn: $("skip-job-btn"),
  viewJobBtn: $("view-job-btn"),
  downloadJobBtn: $("download-job-btn"),
  jobsLoading: $("jobs-loading"),
  jobsList: $("jobs-list"),
  scheduleLoading: $("schedule-loading"),
  scheduleList: $("schedule-list"),
  toast: $("toast"),
};

const numFmt = value => Number(value || 0).toLocaleString();
const fmtDate = value => (value ? new Date(value).toLocaleString() : "-");
const slugify = value => String(value || "leads").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const esc = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove("hidden");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => els.toast.classList.add("hidden"), 2600);
}

function setAuthMessage(message = "", kind = "error") {
  if (!message) {
    els.authMessage.className = "inline-message hidden";
    els.authMessage.textContent = "";
    return;
  }

  els.authMessage.className = `inline-message ${kind}`;
  els.authMessage.textContent = message;
}

function setAuthMode(mode) {
  els.authTabs.forEach(button => {
    button.classList.toggle("active", button.dataset.authMode === mode);
  });

  els.loginForm.classList.toggle("hidden", mode !== "login");
  els.registerForm.classList.toggle("hidden", mode !== "register");
  setAuthMessage("");
}

function setAppVisible(isVisible) {
  els.authScreen.classList.toggle("hidden", isVisible);
  els.appScreen.classList.toggle("hidden", !isVisible);
}

function setTab(tab) {
  els.navButtons.forEach(button => {
    button.classList.toggle("active", button.dataset.tab === tab);
  });

  els.tabPanels.forEach(panel => {
    panel.classList.toggle("active", panel.id === `tab-${tab}`);
  });
}

function setBusy(button, busy, busyLabel) {
  if (!button) return;

  const label = button.querySelector(".btn-label");
  const spinner = button.querySelector(".btn-spinner");

  if (label && !button.dataset.label) {
    button.dataset.label = label.textContent;
  }

  if (label && busyLabel) {
    label.textContent = busy ? busyLabel : button.dataset.label;
  }

  if (spinner) {
    spinner.classList.toggle("hidden", !busy);
  }

  button.disabled = busy;
}

function locations() {
  return window.LOCATIONS || { countries: [], states: {} };
}

function currentStateEntry() {
  const states = locations().states?.[els.countrySelect.value] || [];
  return states.find(entry => entry.name === els.stateSelect.value) || null;
}

function renderCountries() {
  els.countrySelect.innerHTML = [
    '<option value="">Select country</option>',
    ...(locations().countries || []).map(country =>
      `<option value="${esc(country.code)}">${esc(country.flag || "")} ${esc(country.name)}</option>`
    ),
  ].join("");
}

function renderStates() {
  const states = locations().states?.[els.countrySelect.value] || [];
  els.stateSelect.disabled = !states.length;
  els.stateSelect.innerHTML = [
    '<option value="">Select state</option>',
    ...states.map(entry => `<option value="${esc(entry.name)}">${esc(entry.name)}</option>`),
  ].join("");

  state.selectedCities.clear();
  renderCities();
  updatePlan();
}

function renderCities() {
  const selectedState = currentStateEntry();
  if (!selectedState) {
    els.cityList.innerHTML = '<div class="empty-state">Select a country and state first.</div>';
    els.citySummary.textContent = "0 selected";
    return;
  }

  const allCities = selectedState.cities || [];
  const query = els.citySearch.value.trim().toLowerCase();
  const cities = allCities.filter(city => city.toLowerCase().includes(query));

  const stateChecked = state.selectedCities.has(selectedState.name);
  const selectedCount = state.selectedCities.size;
  if (stateChecked) {
    els.citySummary.textContent = selectedCount === 1 
      ? "Entire State selected" 
      : `Entire State + ${selectedCount - 1} cities`;
  } else {
    els.citySummary.textContent = `${selectedCount} of ${allCities.length} selected`;
  }

  const stateLabel = `Entire State (${selectedState.name})`;
  let stateItemHtml = "";
  if (!query || stateLabel.toLowerCase().includes(query)) {
    stateItemHtml = `<label class="city-item" style="border-color: var(--primary); font-weight: bold;"><input type="checkbox" data-city="${esc(selectedState.name)}" ${stateChecked ? "checked" : ""}><span>${esc(stateLabel)}</span></label>`;
  }

  if (!cities.length && !stateItemHtml) {
    els.cityList.innerHTML = '<div class="empty-state">No cities match your search.</div>';
    return;
  }

  els.cityList.innerHTML = stateItemHtml + cities
    .map(city =>
      `<label class="city-item"><input type="checkbox" data-city="${esc(city)}" ${state.selectedCities.has(city) ? "checked" : ""}><span>${esc(city)}</span></label>`
    )
    .join("");
}

function categories() {
  return els.categoryInput.value
    .split(/[\n,]/)
    .map(value => value.trim())
    .filter(Boolean);
}

function cities() {
  return [...state.selectedCities];
}

function payload() {
  return {
    categories: categories(),
    cities: cities(),
    enableEmailEnrichment: Boolean(els.toggleEmail.checked),
    enablePhoneEnrichment: Boolean(els.togglePhone.checked),
    webhookUrl: els.webhookInput.value.trim() || undefined,
  };
}

function requirePayload() {
  const campaign = payload();
  if (!campaign.categories.length) throw new Error("Add at least one category.");
  if (!campaign.cities.length) throw new Error("Select at least one city.");
  return campaign;
}

function scheduleConfig() {
  const preset = els.schedulePreset.value;
  const time = els.scheduleTime.value || "02:00";
  const [hours = "02", minutes = "00"] = time.split(":");
  const timezone = els.scheduleTimezone.value.trim() || "Asia/Kolkata";

  let cron = `${Number(minutes)} ${Number(hours)} * * *`;

  if (preset === "weekdays") cron = `${Number(minutes)} ${Number(hours)} * * 1-5`;
  if (preset === "weekly") cron = `${Number(minutes)} ${Number(hours)} * * ${Number(els.scheduleWeekday.value)}`;
  if (preset === "custom") cron = els.scheduleCron.value.trim();

  return { cron, timezone };
}

function updateScheduleUI() {
  els.scheduleConfig.classList.toggle("hidden", !els.scheduleToggle.checked);
  els.weekdayWrap.classList.toggle("hidden", els.schedulePreset.value !== "weekly");
  els.customCronWrap.classList.toggle("hidden", els.schedulePreset.value !== "custom");

  const config = scheduleConfig();
  let summary = `Runs every day at ${els.scheduleTime.value || "02:00"}.`;
  if (els.schedulePreset.value === "weekdays") summary = `Runs every weekday at ${els.scheduleTime.value || "02:00"}.`;
  if (els.schedulePreset.value === "weekly") summary = `Runs weekly on the selected weekday at ${els.scheduleTime.value || "02:00"}.`;
  if (els.schedulePreset.value === "custom") summary = `Runs using custom cron: ${config.cron || "-"}.`;

  els.cronPreview.textContent = `${summary} Timezone: ${config.timezone}.`;
  updatePlan();
}

function updatePlan() {
  const categoryCount = categories().length;
  const cityCount = cities().length;
  const searches = categoryCount * cityCount;
  const limit = state.maxCampaignSearches || 250;

  els.searchPlan.className = "plan-box";

  if (!searches) {
    els.searchPlan.textContent = "Fill the campaign details to preview the workload.";
    return;
  }

  if (searches > limit) {
    els.searchPlan.classList.add("warn");
    els.searchPlan.textContent = `${numFmt(searches)} searches planned across ${categoryCount} categories and ${cityCount} cities. This exceeds the current workspace limit of ${numFmt(limit)} searches.`;
    return;
  }

  if (searches > Math.round(limit * 0.75)) {
    els.searchPlan.classList.add("warn");
    els.searchPlan.textContent = `${numFmt(searches)} searches planned across ${categoryCount} categories and ${cityCount} cities. This is allowed, but it is a large run for the current workspace limit of ${numFmt(limit)}.`;
    return;
  }

  els.searchPlan.classList.add("ok");
  els.searchPlan.textContent = `${numFmt(searches)} searches planned across ${categoryCount} categories and ${cityCount} cities. ${els.scheduleToggle.checked ? "This setup will also be saved as a recurring schedule." : "This will run immediately as a one-time campaign."}`;
}

async function refreshHealth() {
  try {
    const health = await api.getHealth();
    const proxies = health.proxyPoolSize ?? health.proxies ?? 0;
    state.maxCampaignSearches = Number(health.maxCampaignSearches || 250);

    [els.authServerDot, els.serverDot].forEach(dot => dot.classList.remove("off"));
    els.authServerStatus.textContent = "Server online";
    els.serverStatus.textContent = "Server online";
    els.authDbStatus.textContent = health.sqlite ? "Healthy" : "Offline";
    els.authProxyStatus.textContent = numFmt(proxies);
    els.kpiSqlite.textContent = health.sqlite ? "Healthy" : "Offline";
    els.kpiScheduler.textContent = health.scheduler ? "Running" : "Offline";
    els.kpiProxies.textContent = numFmt(proxies);
  } catch {
    [els.authServerDot, els.serverDot].forEach(dot => dot.classList.add("off"));
    els.authServerStatus.textContent = "Server offline";
    els.serverStatus.textContent = "Server offline";
    els.authDbStatus.textContent = "-";
    els.authProxyStatus.textContent = "-";
    els.kpiSqlite.textContent = "-";
    els.kpiScheduler.textContent = "-";
    els.kpiProxies.textContent = "-";
  }

  updatePlan();
}

async function refreshDedupStats() {
  try {
    const response = await api.getDedupStats();
    els.kpiDedup.textContent = numFmt(response.seenUrlCount ?? response.count ?? 0);
  } catch {
    els.kpiDedup.textContent = "-";
  }
}

function renderCurrentJob(job) {
  if (!job) {
    els.currentJobSkeleton.classList.add("hidden");
    els.currentJobEmpty.classList.remove("hidden");
    els.currentJobCard.classList.add("hidden");
    return;
  }

  const progress = job.progress || {};
  const total = Number(progress.totalRuns ?? progress.totalPlaces ?? 0);
  const done = Number(progress.processedRuns ?? progress.processedPlaces ?? 0);
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : (job.status === "completed" ? 100 : 0);
  const rows = Number(progress.rowsCollected ?? job.result?.count ?? job.count ?? 0);
  const emails = Number(progress.enrichedCount ?? job.result?.enrichedCount ?? job.enrichedCount ?? 0);
  const dupes = Number(job.result?.skippedDuplicates ?? job.skippedDuplicates ?? 0);
  const errors = Number(job.errorLog?.length ?? job.errorCount ?? 0);

  state.lastCsv = job?.result?.csv || "";
  state.lastFilename = job?.result?.downloadName || `${slugify(job.query || "leads")}.csv`;

  els.currentJobSkeleton.classList.add("hidden");
  els.currentJobEmpty.classList.add("hidden");
  els.currentJobCard.classList.remove("hidden");
  els.currentJobTitle.textContent = job.query || "Campaign Job";
  els.currentJobMessage.textContent = progress.message || `Updated ${fmtDate(job.updatedAt)}`;
  els.currentJobStatus.textContent = job.status || "unknown";
  els.currentJobStatus.className = `status-badge ${String(job.status || "").toLowerCase()}`;
  els.currentJobProgressLabel.textContent = total > 0 ? `${numFmt(done)} / ${numFmt(total)} steps` : "Waiting for progress...";
  els.currentJobProgressPct.textContent = `${pct}%`;
  els.currentJobProgressFill.style.width = `${pct}%`;
  els.currentJobRows.textContent = numFmt(rows);
  els.currentJobEmails.textContent = numFmt(emails);
  els.currentJobDupes.textContent = numFmt(dupes);
  els.currentJobErrors.textContent = numFmt(errors);

  els.pauseJobBtn.classList.toggle("hidden", !["running", "queued"].includes(job.status));
  els.cancelJobBtn.classList.toggle("hidden", !["running", "queued", "paused"].includes(job.status));
  els.resumeJobBtn.classList.toggle("hidden", job.status !== "paused");
  els.skipJobBtn.classList.toggle("hidden", job.status !== "running");

  const hasCsv = Boolean(state.lastCsv);
  els.viewJobBtn.classList.toggle("hidden", !hasCsv);
  els.downloadJobBtn.classList.toggle("hidden", !hasCsv);
}

function stopPolling() {
  if (state.pollTimer) clearTimeout(state.pollTimer);
  state.pollTimer = null;
}

async function refreshCurrentJob() {
  if (!state.currentJobId) {
    renderCurrentJob(null);
    return;
  }

  els.currentJobSkeleton.classList.remove("hidden");

  try {
    const job = await api.getJob(state.currentJobId);
    renderCurrentJob(job);
    stopPolling();

    if (["running", "queued"].includes(job.status)) {
      state.pollTimer = setTimeout(() => refreshCurrentJob().catch(() => {}), 3500);
    }
  } catch {
    els.currentJobSkeleton.classList.add("hidden");
    state.currentJobId = "";
    renderCurrentJob(null);
  }
}

function jobMetaLine(job) {
  const updated = fmtDate(job.updatedAt);
  return `Updated ${updated}`;
}

async function loadJobs(keepSelection = true) {
  els.jobsLoading.classList.remove("hidden");
  els.jobsList.classList.add("hidden");

  const response = await api.getJobs();
  const jobs = response.jobs || response || [];
  state.jobs = jobs;

  els.metricTotalLeads.textContent = numFmt(jobs.reduce((sum, job) => sum + Number(job.count || 0), 0));
  els.metricActiveJobs.textContent = numFmt(jobs.filter(job => ["running", "queued", "paused"].includes(job.status)).length);

  if (!jobs.length) {
    state.currentJobId = "";
    els.jobsLoading.classList.add("hidden");
    els.jobsList.classList.remove("hidden");
    els.jobsList.innerHTML = '<div class="empty-state">No jobs yet. Start your first campaign from the New Campaign tab.</div>';
    renderCurrentJob(null);
    return;
  }

  if (!keepSelection || !state.currentJobId || !jobs.some(job => job.id === state.currentJobId)) {
    const preferred = jobs.find(job => ["running", "queued", "paused"].includes(job.status)) || jobs[0];
    state.currentJobId = preferred.id;
  }

  els.jobsList.innerHTML = jobs
    .map(job => `
      <article class="list-card">
        <div class="list-head">
          <div>
            <div class="list-title">${esc(job.query || "Campaign Job")}</div>
            <div class="list-sub">${esc(jobMetaLine(job))}</div>
          </div>
          <span class="status-badge ${esc(String(job.status || "").toLowerCase())}">${esc(job.status || "unknown")}</span>
        </div>
        <div class="chip-row">
          <span class="chip">${numFmt(job.count || 0)} rows</span>
          <span class="chip blue">${numFmt(job.enrichedCount || 0)} emails</span>
          <span class="chip amber">${numFmt(job.skippedDuplicates || 0)} dupes</span>
          <span class="chip red">${numFmt(job.errorCount || 0)} errors</span>
        </div>
        <div class="inline-actions">
          <button class="btn btn-ghost" type="button" data-job-open="${esc(job.id)}">${["running", "queued"].includes(job.status) ? "Track" : "Open"}</button>
          ${job.status === "paused" ? `<button class="btn btn-secondary" type="button" data-job-resume="${esc(job.id)}">Resume</button>` : ""}
          ${(job.count || 0) > 0 ? `<button class="btn btn-ghost" type="button" data-job-view="${esc(job.id)}">View Data</button><button class="btn btn-ghost" type="button" data-job-download="${esc(job.id)}">Download</button>` : ""}
        </div>
      </article>
    `)
    .join("");

  els.jobsLoading.classList.add("hidden");
  els.jobsList.classList.remove("hidden");
  await refreshCurrentJob();
}

async function loadSchedules() {
  els.scheduleLoading.classList.remove("hidden");
  els.scheduleList.classList.add("hidden");

  const response = await api.getSchedules();
  const schedules = response.schedules || response || [];
  state.schedules = schedules;

  if (!schedules.length) {
    els.scheduleLoading.classList.add("hidden");
    els.scheduleList.classList.remove("hidden");
    els.scheduleList.innerHTML = '<div class="empty-state">No schedules found. Save a campaign as a schedule from the New Campaign tab.</div>';
    return;
  }

  els.scheduleList.innerHTML = schedules
    .map(schedule => `
      <article class="list-card">
        <div class="list-head">
          <div>
            <div class="list-title">${esc(schedule.name || "Schedule")}</div>
            <div class="list-sub">${esc(schedule.cron || "-")} • ${esc(schedule.timezone || "-")}</div>
          </div>
          <span class="status-badge completed">enabled</span>
        </div>
        <div class="chip-row">
          <span class="chip">${numFmt(schedule.request?.categories?.length || 0)} categories</span>
          <span class="chip">${numFmt(schedule.request?.cities?.length || 0)} cities</span>
          ${schedule.request?.enableEmailEnrichment ? '<span class="chip blue">email</span>' : ""}
          ${schedule.request?.enablePhoneEnrichment ? '<span class="chip blue">phone</span>' : ""}
          ${schedule.request?.webhookUrl ? '<span class="chip blue">webhook</span>' : ""}
        </div>
        <div class="inline-actions">
          <button class="btn btn-danger-soft" type="button" data-schedule-delete="${esc(schedule.id)}">Delete</button>
        </div>
      </article>
    `)
    .join("");

  els.scheduleLoading.classList.add("hidden");
  els.scheduleList.classList.remove("hidden");
}

async function openViewer(csv, filename) {
  if (!csv) throw new Error("No CSV data available for this job.");
  await setLocal({ viewerData: { csv, filename } });
  chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html") });
}

async function hydrateUser() {
  const auth = await getSavedAuth();
  if (!auth?.accessToken) {
    setAppVisible(false);
    return false;
  }

  try {
    const user = await getCurrentUser();
    const name = user?.name || user?.fullName || user?.email?.split("@")[0] || "User";
    const email = user?.email || auth.user?.email || "-";

    els.userName.textContent = name;
    els.userEmail.textContent = email;
    els.userAvatar.textContent = name.slice(0, 1).toUpperCase();
    setAppVisible(true);
    return true;
  } catch {
    setAppVisible(false);
    return false;
  }
}

async function bootWorkspace() {
  await Promise.allSettled([refreshHealth(), refreshDedupStats(), loadJobs(false), loadSchedules()]);
}

function bind() {
  window.addEventListener("auth:expired", () => {
    stopPolling();
    setAppVisible(false);
    setAuthMode("login");
    setAuthMessage("Your session expired. Please login again.", "error");
  });

  els.authTabs.forEach(button => {
    button.addEventListener("click", () => setAuthMode(button.dataset.authMode));
  });

  els.loginForm.addEventListener("submit", async event => {
    event.preventDefault();
    setBusy(els.loginBtn, true, "Logging in...");

    try {
      await login(els.loginEmail.value.trim(), els.loginPassword.value);
      await hydrateUser();
      await bootWorkspace();
      setAuthMessage("");
      showToast("Logged in successfully.");
    } catch (error) {
      setAuthMessage(error.message || "Login failed.", "error");
    } finally {
      setBusy(els.loginBtn, false);
    }
  });

  els.registerForm.addEventListener("submit", async event => {
    event.preventDefault();
    setBusy(els.registerBtn, true, "Creating account...");

    try {
      await register(els.registerEmail.value.trim(), els.registerPassword.value);
      await hydrateUser();
      await bootWorkspace();
      setAuthMessage("");
      showToast("Account created successfully.");
    } catch (error) {
      setAuthMessage(error.message || "Registration failed.", "error");
    } finally {
      setBusy(els.registerBtn, false);
    }
  });

  $("logout-btn").addEventListener("click", async () => {
    stopPolling();
    await logout();
    setAppVisible(false);
    setAuthMode("login");
    showToast("Logged out.");
  });

  els.navButtons.forEach(button => {
    button.addEventListener("click", () => setTab(button.dataset.tab));
  });

  $("go-campaign-btn").addEventListener("click", () => setTab("campaign"));
  $("go-schedules-btn").addEventListener("click", () => setTab("schedules"));
  $("go-jobs-btn").addEventListener("click", () => setTab("jobs"));

  $("refresh-overview-btn").addEventListener("click", async () => {
    await Promise.allSettled([refreshHealth(), refreshDedupStats(), loadJobs()]);
    showToast("Overview refreshed.");
  });

  $("refresh-health-btn").addEventListener("click", async () => {
    await Promise.allSettled([refreshHealth(), refreshDedupStats()]);
    showToast("Health refreshed.");
  });

  $("refresh-current-job-btn").addEventListener("click", async () => {
    await refreshCurrentJob();
    showToast("Current job refreshed.");
  });

  $("clear-dedup-btn").addEventListener("click", async () => {
    if (!window.confirm("Clear the dedup store? This will allow previously seen listings to be exported again.")) {
      return;
    }

    try {
      await api.clearDedup();
      await refreshDedupStats();
      showToast("Dedup store cleared.");
    } catch (error) {
      showToast(error.message || "Could not clear dedup.");
    }
  });

  els.countrySelect.addEventListener("change", renderStates);
  els.stateSelect.addEventListener("change", () => {
    const selectedState = currentStateEntry();
    state.selectedCities = new Set((selectedState?.cities || []).slice(0, 25));
    renderCities();
    updatePlan();
  });
  els.citySearch.addEventListener("input", renderCities);

  els.cityList.addEventListener("change", event => {
    const input = event.target.closest("[data-city]");
    if (!input) return;

    if (input.checked) state.selectedCities.add(input.dataset.city);
    else state.selectedCities.delete(input.dataset.city);

    renderCities();
    updatePlan();
  });

  $("pick-top-btn").addEventListener("click", () => {
    const selectedState = currentStateEntry();
    state.selectedCities = new Set((selectedState?.cities || []).slice(0, 25));
    renderCities();
    updatePlan();
  });

  $("pick-all-btn").addEventListener("click", () => {
    const selectedState = currentStateEntry();
    state.selectedCities = new Set(selectedState?.cities || []);
    renderCities();
    updatePlan();
  });

  $("clear-cities-btn").addEventListener("click", () => {
    state.selectedCities.clear();
    renderCities();
    updatePlan();
  });

  [els.categoryInput, els.webhookInput].forEach(element => {
    element.addEventListener("input", updatePlan);
  });
  [els.toggleEmail, els.togglePhone].forEach(element => {
    element.addEventListener("change", updatePlan);
  });
  els.scheduleToggle.addEventListener("change", updateScheduleUI);
  [els.schedulePreset, els.scheduleTime, els.scheduleWeekday, els.scheduleCron, els.scheduleTimezone].forEach(element => {
    element.addEventListener("input", updateScheduleUI);
    element.addEventListener("change", updateScheduleUI);
  });

  els.testWebhookBtn.addEventListener("click", async () => {
    const url = els.webhookInput.value.trim();
    if (!url) {
      showToast("Enter a webhook URL first.");
      return;
    }

    try {
      await api.testWebhook(url);
      showToast("Webhook test sent.");
    } catch (error) {
      showToast(error.message || "Webhook test failed.");
    }
  });

  els.runCampaignBtn.addEventListener("click", async () => {
    try {
      const job = await api.startCampaign(requirePayload());
      state.currentJobId = job.id;
      setTab("overview");
      await loadJobs(true);
      showToast("Campaign started.");
    } catch (error) {
      showToast(error.message || "Could not start campaign.");
    }
  });

  els.saveScheduleBtn.addEventListener("click", async () => {
    try {
      const campaign = requirePayload();
      if (!els.scheduleToggle.checked) throw new Error("Enable recurring schedule first.");
      if (!els.scheduleName.value.trim()) throw new Error("Enter a schedule name.");

      const config = scheduleConfig();
      if (!config.cron) throw new Error("Enter a valid cron expression.");

      await api.saveSchedule({
        name: els.scheduleName.value.trim(),
        cron: config.cron,
        timezone: config.timezone,
        ...campaign,
      });

      await loadSchedules();
      setTab("schedules");
      showToast("Schedule saved.");
    } catch (error) {
      showToast(error.message || "Could not save schedule.");
    }
  });

  $("refresh-schedules-btn").addEventListener("click", async () => {
    try {
      await loadSchedules();
      showToast("Schedules refreshed.");
    } catch (error) {
      showToast(error.message || "Could not refresh schedules.");
    }
  });

  $("refresh-jobs-btn").addEventListener("click", async () => {
    try {
      await loadJobs();
      showToast("Jobs refreshed.");
    } catch (error) {
      showToast(error.message || "Could not refresh jobs.");
    }
  });

  els.scheduleList.addEventListener("click", async event => {
    const button = event.target.closest("[data-schedule-delete]");
    if (!button) return;
    if (!window.confirm("Delete this schedule?")) return;

    try {
      await api.deleteSchedule(button.dataset.scheduleDelete);
      await loadSchedules();
      showToast("Schedule deleted.");
    } catch (error) {
      showToast(error.message || "Could not delete schedule.");
    }
  });

  els.jobsList.addEventListener("click", async event => {
    const openButton = event.target.closest("[data-job-open]");
    const resumeButton = event.target.closest("[data-job-resume]");
    const viewButton = event.target.closest("[data-job-view]");
    const downloadButton = event.target.closest("[data-job-download]");

    try {
      if (openButton) {
        state.currentJobId = openButton.dataset.jobOpen;
        setTab("overview");
        await refreshCurrentJob();
        return;
      }

      if (resumeButton) {
        await api.resumeJob(resumeButton.dataset.jobResume);
        state.currentJobId = resumeButton.dataset.jobResume;
        await loadJobs();
        showToast("Job resumed.");
        return;
      }

      if (viewButton) {
        const job = await api.getJob(viewButton.dataset.jobView);
        await openViewer(job?.result?.csv || "", job?.result?.downloadName || `${slugify(job?.query || "leads")}.csv`);
        return;
      }

      if (downloadButton) {
        const job = await api.getJob(downloadButton.dataset.jobDownload);
        const csv = job?.result?.csv || "";
        const filename = job?.result?.downloadName || `${slugify(job?.query || "leads")}.csv`;
        if (!csv) throw new Error("No CSV data available.");

        const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        Object.assign(document.createElement("a"), { href: url, download: filename }).click();
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      showToast(error.message || "Job action failed.");
    }
  });

  els.pauseJobBtn.addEventListener("click", async () => {
    setBusy(els.pauseJobBtn, true, "Pausing...");
    try {
      await api.pauseJob(state.currentJobId);
      await loadJobs();
      showToast("Pause requested.");
    } catch (error) {
      showToast(error.message || "Could not pause job.");
    } finally {
      setBusy(els.pauseJobBtn, false);
    }
  });

  els.cancelJobBtn.addEventListener("click", async () => {
    if (!window.confirm("Are you sure you want to cancel this campaign? All progress for the current search query will be lost.")) {
      return;
    }
    setBusy(els.cancelJobBtn, true, "Cancelling...");
    try {
      await api.cancelJob(state.currentJobId);
      await loadJobs();
      showToast("Cancel requested.");
    } catch (error) {
      showToast(error.message || "Could not cancel job.");
    } finally {
      setBusy(els.cancelJobBtn, false);
    }
  });

  els.resumeJobBtn.addEventListener("click", async () => {
    setBusy(els.resumeJobBtn, true, "Resuming...");
    try {
      await api.resumeJob(state.currentJobId);
      await loadJobs();
      showToast("Job resumed.");
    } catch (error) {
      showToast(error.message || "Could not resume job.");
    } finally {
      setBusy(els.resumeJobBtn, false);
    }
  });

  els.skipJobBtn.addEventListener("click", async () => {
    setBusy(els.skipJobBtn, true, "Skipping...");
    try {
      await api.skipJob(state.currentJobId);
      await loadJobs();
      showToast("Skip requested.");
    } catch (error) {
      showToast(error.message || "Could not skip current search.");
    } finally {
      setBusy(els.skipJobBtn, false);
    }
  });

  els.viewJobBtn.addEventListener("click", async () => {
    try {
      await openViewer(state.lastCsv, state.lastFilename);
    } catch (error) {
      showToast(error.message || "No CSV available.");
    }
  });

  els.downloadJobBtn.addEventListener("click", () => {
    if (!state.lastCsv) {
      showToast("No CSV available.");
      return;
    }

    const blob = new Blob([state.lastCsv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement("a"), { href: url, download: state.lastFilename }).click();
    URL.revokeObjectURL(url);
  });
}

async function init() {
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

init().catch(error => {
  console.error(error);
  showToast(error.message || "Failed to initialize popup.");
});
