"use strict";

const API = "http://127.0.0.1:3030";
const POLL_MS = 2500;
const TOP_CITY_COUNT = 25;
const AUTH_STORAGE_KEY = "authState";
const ACTIVE_JOB_STORAGE_KEY = "activeJobId";

const authCard = document.getElementById("auth-card");
const authForm = document.getElementById("auth-form");
const authEmail = document.getElementById("auth-email");
const authPassword = document.getElementById("auth-password");
const authLoginBtn = document.getElementById("auth-login-btn");
const authRegisterBtn = document.getElementById("auth-register-btn");
const authLogoutBtn = document.getElementById("auth-logout-btn");
const authRefreshBtn = document.getElementById("auth-refresh-btn");
const authSession = document.getElementById("auth-session");
const authBadge = document.getElementById("auth-badge");
const authSubtitle = document.getElementById("auth-subtitle");
const authUserEmail = document.getElementById("auth-user-email");
const authUserRole = document.getElementById("auth-user-role");
const authAlert = document.getElementById("auth-alert");
const lockedCard = document.getElementById("locked-card");
const protectedShell = document.getElementById("protected-shell");

const form = document.getElementById("scrape-form");
const catInput = document.getElementById("category");
const selCountry = document.getElementById("sel-country");
const selState = document.getElementById("sel-state");
const cityPickerCard = document.getElementById("city-picker-card");
const cityFilter = document.getElementById("city-filter");
const cityChecklist = document.getElementById("city-checklist");
const cityModeLabel = document.getElementById("city-mode-label");
const pickTop25Btn = document.getElementById("pick-top25-btn");
const pickAllBtn = document.getElementById("pick-all-btn");
const pickClearBtn = document.getElementById("pick-clear-btn");
const enableEmail = document.getElementById("enable-email-enrichment");
const enablePhone = document.getElementById("enable-phone-enrichment");
const webhookInput = document.getElementById("webhook-url");
const testWebhookBtn = document.getElementById("test-webhook-btn");
const enableSchedule = document.getElementById("enable-schedule");
const scheduleBox = document.getElementById("schedule-box");
const scheduleName = document.getElementById("schedule-name");
const schedulePreset = document.getElementById("schedule-preset");
const scheduleTimezone = document.getElementById("schedule-timezone");
const scheduleTime = document.getElementById("schedule-time");
const scheduleWeekday = document.getElementById("schedule-weekday");
const weekdayWrap = document.getElementById("weekday-wrap");
const customCronWrap = document.getElementById("custom-cron-wrap");
const scheduleCron = document.getElementById("schedule-cron");
const cronPreview = document.getElementById("cron-preview");
const saveScheduleBtn = document.getElementById("save-schedule-btn");
const searchPlanEl = document.getElementById("search-plan");
const runBtn = document.getElementById("run-btn");

const jobCard = document.getElementById("job-card");
const jcTitle = document.getElementById("jc-title");
const jcMessage = document.getElementById("jc-message");
const jcBadge = document.getElementById("jc-badge");
const jcProgress = document.getElementById("jc-progress");
const progressFill = document.getElementById("progress-fill");
const progressLabel = document.getElementById("progress-label");
const progressPct = document.getElementById("progress-pct");
const sRows = document.getElementById("s-rows");
const sEmails = document.getElementById("s-emails");
const sDupes = document.getElementById("s-dupes");
const sErrors = document.getElementById("s-errors");
const pauseBtn = document.getElementById("pause-btn");
const resumeBtn = document.getElementById("resume-btn");
const skipBtn = document.getElementById("skip-job-btn");
const viewBtn = document.getElementById("view-btn");
const dlBtn = document.getElementById("dl-btn");
const errCard = document.getElementById("err-card");
const errToggleBtn = document.getElementById("err-toggle-btn");
const errLogPanel = document.getElementById("err-log-panel");

const historyList = document.getElementById("history-list");
const scheduleList = document.getElementById("schedule-list");
const refreshBtn = document.getElementById("refresh-btn");
const refreshSchedulesBtn = document.getElementById("refresh-schedules-btn");
const serverPill = document.getElementById("server-pill");
const serverLabel = document.getElementById("server-label");
const totalScraped = document.getElementById("total-scraped");
const hsSqlite = document.getElementById("hs-sqlite");
const hsScheduler = document.getElementById("hs-scheduler");
const hsProxies = document.getElementById("hs-proxies");

let currentStateCities = [];
let selectedCities = new Set();
let activeJobId = "";
let pollTimer = null;
let lastCsv = "";
let lastFilename = "leads.csv";
let errOpen = false;
let maxCampaignSearches = 250;
let authState = {
  accessToken: "",
  refreshToken: "",
  user: null,
};

function esc(v){return String(v ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/\"/g,"&quot;").replace(/'/g,"&#39;");}
function numFmt(n){return Number(n || 0).toLocaleString();}
function parseList(v){return [...new Set(String(v ?? "").split(/[\r\n,]+/).map(s=>s.trim()).filter(Boolean))];}
function fmt(iso){const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString(undefined,{month:"short",day:"numeric"}) + " " + d.toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit"});}
function slugify(v){return String(v ?? "").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");}

function setAuthAlert(message, kind="error"){
  if(!message){ authAlert.hidden = true; authAlert.textContent = ""; authAlert.style.borderColor = "#fecaca"; authAlert.style.background = "#fef2f2"; authAlert.style.color = "#991b1b"; return; }
  authAlert.hidden = false;
  authAlert.textContent = message;
  if(kind === "success"){
    authAlert.style.borderColor = "#bbf7d0";
    authAlert.style.background = "#ecfdf5";
    authAlert.style.color = "#166534";
  } else {
    authAlert.style.borderColor = "#fecaca";
    authAlert.style.background = "#fef2f2";
    authAlert.style.color = "#991b1b";
  }
}

function isLoggedIn(){
  return Boolean(authState.accessToken && authState.user);
}

async function saveAuthState(){
  await chrome.storage.local.set({ [AUTH_STORAGE_KEY]: authState });
}

async function loadAuthState(){
  const stored = await chrome.storage.local.get(AUTH_STORAGE_KEY);
  const next = stored?.[AUTH_STORAGE_KEY];
  if(next && typeof next === "object"){
    authState = {
      accessToken: String(next.accessToken || ""),
      refreshToken: String(next.refreshToken || ""),
      user: next.user || null,
    };
  }
}

async function clearAuthState(){
  authState = { accessToken: "", refreshToken: "", user: null };
  await chrome.storage.local.remove(AUTH_STORAGE_KEY);
}

function authHeaders(){
  const headers = { "Content-Type": "application/json" };
  if(authState.accessToken) headers.Authorization = `Bearer ${authState.accessToken}`;
  return headers;
}

function extractTokenLike(payload, keys){
  for(const key of keys){
    if(payload && payload[key]) return String(payload[key]);
  }
  return "";
}

function extractTokens(payload){
  const root = payload || {};
  const nested = root.tokens || {};
  return {
    accessToken: extractTokenLike(root, ["accessToken"]) || extractTokenLike(nested, ["accessToken"]),
    refreshToken: extractTokenLike(root, ["refreshToken"]) || extractTokenLike(nested, ["refreshToken"]),
  };
}

function extractUser(payload){
  const root = payload || {};
  return root.user || root.me || root.account || null;
}

async function attemptRefresh(){
  if(!authState.refreshToken) return false;
  const body = { refreshToken: authState.refreshToken, token: authState.refreshToken };
  const response = await fetch(`${API}/api/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(()=>({}));
  if(!response.ok) return false;
  const tokens = extractTokens(data);
  if(!tokens.accessToken) return false;
  authState.accessToken = tokens.accessToken;
  if(tokens.refreshToken) authState.refreshToken = tokens.refreshToken;
  const meRes = await fetch(`${API}/api/auth/me`, { headers: authHeaders() });
  const meData = await meRes.json().catch(()=>({}));
  if(!meRes.ok) return false;
  authState.user = extractUser(meData) || meData.user || meData;
  await saveAuthState();
  renderAuthState();
  return true;
}

async function apiFetch(url, opts = {}, retry = true){
  const headers = { ...authHeaders(), ...(opts.headers || {}) };
  const r = await fetch(url, { ...opts, headers });
  const j = await r.json().catch(()=>({}));
  if(r.status === 401 && retry && authState.refreshToken){
    const refreshed = await attemptRefresh().catch(()=>false);
    if(refreshed) return apiFetch(url, opts, false);
    await handleForcedLogout("Session expired. Please login again.");
    throw new Error(j.error || "Authentication required.");
  }
  if(!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

async function handleForcedLogout(message="Logged out."){
  stopPoll();
  await clearAuthState();
  await chrome.storage.local.remove(ACTIVE_JOB_STORAGE_KEY);
  activeJobId = "";
  renderAuthState();
  setAuthAlert(message, message.toLowerCase().includes("success") ? "success" : "error");
}

function renderAuthState(){
  const loggedIn = isLoggedIn();
  authSession.hidden = !loggedIn;
  authForm.hidden = loggedIn;
  lockedCard.hidden = loggedIn;
  protectedShell.hidden = !loggedIn;
  authBadge.textContent = loggedIn ? "authenticated" : "signed out";
  authBadge.className = `status-badge ${loggedIn ? "authenticated" : "signed-out"}`;
  authSubtitle.textContent = loggedIn ? "Workspace unlocked for this account." : "Login required for jobs, schedules, and exports.";
  if(loggedIn){
    authUserEmail.textContent = authState.user?.email || "Authenticated";
    authUserRole.textContent = authState.user?.role ? `role: ${authState.user.role}` : "authenticated user";
  } else {
    totalScraped.textContent = "—";
    historyList.innerHTML = '<div class="empty-state">Login to load your jobs.</div>';
    scheduleList.innerHTML = '<div class="empty-state">Login to load your schedules.</div>';
    jobCard.hidden = true;
  }
}

function requireLoggedIn(){
  if(!isLoggedIn()) throw new Error("Please login first.");
}

async function loginOrRegister(mode){
  const email = authEmail.value.trim();
  const password = authPassword.value;
  if(!email || !password) throw new Error("Email and password are required.");
  const endpoint = mode === "register" ? "/api/auth/register" : "/api/auth/login";
  const result = await fetch(`${API}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await result.json().catch(()=>({}));
  if(!result.ok) throw new Error(data.error || `${mode} failed.`);

  let tokens = extractTokens(data);
  let user = extractUser(data);

  if(mode === "register" && !tokens.accessToken){
    const loginRes = await fetch(`${API}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const loginData = await loginRes.json().catch(()=>({}));
    if(!loginRes.ok) throw new Error(loginData.error || "Registered, but auto-login failed.");
    tokens = extractTokens(loginData);
    user = extractUser(loginData);
  }

  if(!tokens.accessToken) throw new Error("Auth token missing from server response.");
  authState.accessToken = tokens.accessToken;
  authState.refreshToken = tokens.refreshToken || authState.refreshToken;

  if(!user){
    const me = await apiFetch(`${API}/api/auth/me`, { method: "GET" });
    user = extractUser(me) || me.user || me;
  }
  authState.user = user;
  await saveAuthState();
  renderAuthState();
  setAuthAlert(mode === "register" ? "Account created and logged in successfully." : "Login successful.", "success");
  authPassword.value = "";
  await loadProtectedData();
}

async function logoutSession(){
  try{
    if(authState.refreshToken){
      await fetch(`${API}/api/auth/logout`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ refreshToken: authState.refreshToken, token: authState.refreshToken }),
      }).catch(()=>null);
    }
  } finally {
    await handleForcedLogout("Logged out successfully.");
  }
}

function stopPoll(){ if(pollTimer){ clearTimeout(pollTimer); pollTimer = null; } }
function schedulePoll(id){ stopPoll(); pollTimer = setTimeout(()=>refreshJob(id, true).catch(()=>schedulePoll(id)), POLL_MS); }
function getSelectedCities(){ return currentStateCities.filter(city => selectedCities.has(city)); }

function setBusy(busy){
  runBtn.disabled = busy;
  saveScheduleBtn.disabled = busy;
  runBtn.textContent = busy ? "Working…" : (enableSchedule.checked ? "Start One-time Campaign" : "Start Campaign");
}
function setBadge(status){ jcBadge.textContent = status; jcBadge.className = `status-badge ${status}`; }
function setStats({rows=0, emails=0, dupes=0, errors=0}={}){ sRows.textContent=numFmt(rows); sEmails.textContent=numFmt(emails); sDupes.textContent=numFmt(dupes); sErrors.textContent=numFmt(errors); }
function setProgress(p){
  if(!p || !p.totalPlaces){ jcProgress.hidden = true; return; }
  const pct = Math.min(100, Math.round((p.processedPlaces / p.totalPlaces) * 100));
  jcProgress.hidden = false;
  progressFill.style.width = `${pct}%`;
  progressPct.textContent = `${pct}%`;
  progressLabel.textContent = `${numFmt(p.processedPlaces)} / ${numFmt(p.totalPlaces)} places`;
}
function stashErrors(log){
  const safe = log || [];
  if(!safe.length){ errCard.hidden = true; errLogPanel.dataset.raw = "[]"; return; }
  errCard.hidden = false;
  errLogPanel.dataset.raw = JSON.stringify(safe);
  errToggleBtn.textContent = errOpen ? `Hide errors (${safe.length})` : `Show errors (${safe.length})`;
  errLogPanel.hidden = !errOpen;
  errLogPanel.innerHTML = safe.map(e => `<div class="err-entry"><span class="err-time">${esc(fmt(e.time))}</span>${esc(e.message)}${e.url ? `<div class="err-time">${esc(e.url)}</div>` : ""}</div>`).join("");
}
errToggleBtn.addEventListener("click", ()=>{ errOpen = !errOpen; stashErrors(JSON.parse(errLogPanel.dataset.raw || "[]")); });

async function openViewer(csv, filename){
  if(!csv) return;
  await chrome.storage.local.set({ viewerData: { csv, filename } });
  chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html") });
}

function populateCountries(){
  selCountry.innerHTML = '<option value="">— Select country —</option>' + (LOCATIONS.countries || []).map(c => `<option value="${esc(c.code)}">${esc((c.flag ? c.flag + ' ' : '') + c.name)}</option>`).join("");
}

function populateStates(){
  const states = LOCATIONS.states[selCountry.value] || [];
  selState.disabled = !states.length;
  selState.innerHTML = '<option value="">— Select state —</option>' + states.map(s => `<option value="${esc(s.name)}">${esc(s.name)}</option>`).join("");
  currentStateCities = [];
  selectedCities = new Set();
  cityFilter.value = "";
  renderCityChecklist();
  updateSearchPlan();
}

function getStateEntry(){
  const list = LOCATIONS.states[selCountry.value] || [];
  return list.find(s => s.name === selState.value) || null;
}

function selectTop25(){
  selectedCities = new Set(currentStateCities.slice(0, Math.min(TOP_CITY_COUNT, currentStateCities.length)));
  renderCityChecklist();
  updateSearchPlan();
}
function selectAllCities(){
  selectedCities = new Set(currentStateCities);
  renderCityChecklist();
  updateSearchPlan();
}
function clearCities(){
  selectedCities = new Set();
  renderCityChecklist();
  updateSearchPlan();
}

function updateCityModeLabel(){
  const selected = getSelectedCities();
  if(!selected.length){ cityModeLabel.textContent = "No cities selected"; return; }
  if(selected.length === currentStateCities.length){ cityModeLabel.textContent = "All cities selected"; return; }
  const topSlice = currentStateCities.slice(0, Math.min(TOP_CITY_COUNT, currentStateCities.length));
  const isTopSlice = selected.length === topSlice.length && topSlice.every(city => selectedCities.has(city));
  cityModeLabel.textContent = isTopSlice ? `Top ${topSlice.length} selected` : `${selected.length} cities selected`;
}

function renderCityChecklist(){
  cityPickerCard.hidden = !currentStateCities.length;
  if(!currentStateCities.length){
    cityChecklist.innerHTML = "";
    cityModeLabel.textContent = `Top ${TOP_CITY_COUNT} selected`;
    return;
  }

  const query = cityFilter.value.trim().toLowerCase();
  const visibleCities = query ? currentStateCities.filter(city => city.toLowerCase().includes(query)) : currentStateCities;
  if(!visibleCities.length){
    cityChecklist.innerHTML = '<div class="city-empty">No cities match that search.</div>';
  } else {
    cityChecklist.innerHTML = visibleCities.map(city => `<label class="city-option"><input type="checkbox" data-city="${esc(city)}" ${selectedCities.has(city) ? "checked" : ""}><span>${esc(city)}</span></label>`).join("");
  }
  updateCityModeLabel();
}

function renderCitiesForState(){
  const entry = getStateEntry();
  currentStateCities = entry ? [...(entry.cities || [])] : [];
  cityFilter.value = "";
  if(currentStateCities.length) selectedCities = new Set(currentStateCities.slice(0, Math.min(TOP_CITY_COUNT, currentStateCities.length)));
  else selectedCities = new Set();
  renderCityChecklist();
  updateSearchPlan();
}

function getCronConfig(){
  const preset = schedulePreset.value;
  const tz = scheduleTimezone.value.trim() || "Asia/Kolkata";
  const time = scheduleTime.value || "02:00";
  const [hh, mm] = time.split(":");
  let cron = `${Number(mm)} ${Number(hh)} * * *`;
  let summary = `Runs every day at ${time}.`;

  if(preset === "weekdays"){
    cron = `${Number(mm)} ${Number(hh)} * * 1-5`;
    summary = `Runs every weekday at ${time}.`;
  } else if(preset === "weekly"){
    const day = scheduleWeekday.value;
    const dayNames = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
    cron = `${Number(mm)} ${Number(hh)} * * ${day}`;
    summary = `Runs every ${dayNames[Number(day)]} at ${time}.`;
  } else if(preset === "custom"){
    cron = scheduleCron.value.trim();
    summary = cron ? `Custom cron: ${cron}` : "Enter a custom cron expression.";
  }
  return { cron, timezone: tz, summary };
}

function buildPayload(){
  const categories = parseList(catInput.value);
  const cities = getSelectedCities();
  return {
    category: categories.join(", "),
    city: cities.join(", "),
    enableEmailEnrichment: enableEmail.checked,
    enablePhoneEnrichment: enablePhone.checked,
    webhookUrl: webhookInput.value.trim(),
    _categories: categories,
    _cities: cities,
  };
}

function updateScheduleUi(){
  scheduleBox.hidden = !enableSchedule.checked;
  saveScheduleBtn.hidden = !enableSchedule.checked;
  weekdayWrap.hidden = schedulePreset.value !== "weekly";
  customCronWrap.hidden = schedulePreset.value !== "custom";
  const cfg = getCronConfig();
  cronPreview.textContent = `${cfg.summary} Timezone: ${cfg.timezone}.`;
  runBtn.textContent = enableSchedule.checked ? "Start One-time Campaign" : "Start Campaign";
}

function updateSearchPlan(){
  const payload = buildPayload();
  const total = payload._categories.length * payload._cities.length;
  if(!payload._categories.length || !payload._cities.length){ searchPlanEl.hidden = true; runBtn.disabled = false; saveScheduleBtn.disabled = false; return; }

  let cls = "search-plan";
  let note = `Mode: <strong>${esc(cityModeLabel.textContent)}</strong>.`;
  if(total > maxCampaignSearches){ cls += " danger"; note += ' <strong class="danger-text">Too large right now — reduce categories or cities.</strong>'; }
  else if(total >= Math.max(100, Math.floor(maxCampaignSearches * 0.7))){ cls += " warn"; note += " Large campaign warning — this may take a while."; }

  searchPlanEl.hidden = false;
  searchPlanEl.className = cls;
  searchPlanEl.innerHTML = `${enableSchedule.checked ? "Will save schedule and still allow a one-time run." : "Will start immediately."} <strong>${numFmt(total)}</strong> searches across <strong>${payload._categories.length}</strong> categories and <strong>${payload._cities.length}</strong> cities. ${note}`;
}

async function checkHealth(){
  try{
    const d = await fetch(`${API}/api/health`).then(r=>r.json());
    serverPill.className = "server-pill online";
    serverLabel.textContent = "Server online";
    hsSqlite.textContent = d.sqlite ? "On" : "Off";
    hsScheduler.textContent = d.scheduler ? "On" : "Off";
    hsProxies.textContent = numFmt(d.proxyPoolSize || 0);
    maxCampaignSearches = Number(d.maxCampaignSearches || 250);
  }catch{
    serverPill.className = "server-pill";
    serverLabel.textContent = "Server offline";
    hsSqlite.textContent = hsScheduler.textContent = hsProxies.textContent = "—";
  }
  updateSearchPlan();
}

function setActions({pause=false, resume=false, skip=false, view=false, dl=false}={}){
  pauseBtn.hidden = !pause;
  resumeBtn.hidden = !resume;
  if(skipBtn) skipBtn.hidden = !skip;
  viewBtn.hidden = !view;
  dlBtn.hidden = !dl;
}

function renderCompleted(job){
  const r = job.result || {};
  lastCsv = r.csv || "";
  lastFilename = r.downloadName || `${slugify(job.query) || "leads"}.csv`;
  jobCard.hidden = false;
  jcTitle.textContent = job.query;
  jcMessage.textContent = `${numFmt(r.count || 0)} leads · completed ${fmt(job.updatedAt)}`;
  setBadge("completed");
  setProgress(null);
  setStats({ rows:r.count || 0, emails:r.enrichedCount || 0, dupes:r.skippedDuplicates || 0, errors:job.errorLog?.length || 0 });
  stashErrors(job.errorLog || []);
  setActions({ view:!!lastCsv, dl:!!lastCsv });
}

function renderRunning(job){
  const p = job.progress || {};
  const r = job.result || {};
  lastCsv = r.csv || "";
  lastFilename = r.downloadName || `${slugify(job.query) || "leads"}.csv`;
  jobCard.hidden = false;
  jcTitle.textContent = job.query;
  jcMessage.textContent = p.message || "Running — you can close this popup.";
  setBadge("running");
  setProgress(p);
  setStats({ rows:p.rowsCollected || 0, emails:p.enrichedCount || 0, dupes:job.result?.skippedDuplicates || 0, errors:job.errorLog?.length || 0 });
  stashErrors(job.errorLog || []);
  setActions({ pause:true, skip:true, view:!!lastCsv, dl:!!lastCsv });
}

function renderPaused(job){
  const p = job.progress || {};
  const r = job.result || {};
  lastCsv = r.csv || "";
  lastFilename = r.downloadName || `${slugify(job.query) || "leads"}.csv`;
  jobCard.hidden = false;
  jcTitle.textContent = job.query;
  jcMessage.textContent = `Paused — ${numFmt(p.rowsCollected || 0)} rows saved · ${(p.remainingSearches || p.totalRuns || 0)} searches left`;
  setBadge("paused");
  setProgress(null);
  setStats({ rows:p.rowsCollected || 0, emails:p.enrichedCount || 0, dupes:job.result?.skippedDuplicates || 0, errors:job.errorLog?.length || 0 });
  stashErrors(job.errorLog || []);
  setActions({ resume:true, view:!!lastCsv, dl:!!lastCsv });
}

function renderFailed(job){
  const r = job.result || {};
  lastCsv = r.csv || "";
  lastFilename = r.downloadName || `${slugify(job.query) || "leads"}.csv`;
  jobCard.hidden = false;
  jcTitle.textContent = job.query;
  jcMessage.textContent = job.error || "Job failed";
  setBadge("failed");
  setProgress(null);
  setStats({ errors:job.errorLog?.length || 0 });
  stashErrors(job.errorLog || []);
  setActions({ view:!!lastCsv, dl:!!lastCsv });
}

let selectedJobId = "";

async function renderJob(job, shouldPoll){
  if(!job) return;
  selectedJobId = job.id;
  activeJobId = ["running","queued","paused"].includes(job.status) ? job.id : "";
  await chrome.storage.local.set({ [ACTIVE_JOB_STORAGE_KEY]: activeJobId });
  if(job.status === "completed"){ stopPoll(); setBusy(false); renderCompleted(job); return; }
  if(job.status === "failed"){ stopPoll(); setBusy(false); renderFailed(job); return; }
  if(job.status === "paused"){ stopPoll(); setBusy(false); renderPaused(job); return; }
  setBusy(true);
  renderRunning(job);
  if(shouldPoll) schedulePoll(job.id);
}

async function refreshJob(id, shouldPoll){ requireLoggedIn(); const job = await apiFetch(`${API}/api/jobs/${id}`); await renderJob(job, shouldPoll); await loadHistory(); }
async function fetchJobCsv(jobId){ requireLoggedIn(); const job = await apiFetch(`${API}/api/jobs/${jobId}`); return { csv: job.result?.csv || "", filename: job.result?.downloadName || `${slugify(job.query) || "leads"}.csv` }; }

async function runCampaignNow(){
  requireLoggedIn();
  const payload = buildPayload();
  const total = payload._categories.length * payload._cities.length;
  if(!payload._categories.length || !payload._cities.length) throw new Error("Add at least one category and pick one or more cities.");
  if(total > maxCampaignSearches) throw new Error("Campaign too large. Reduce categories or cities.");
  const job = await apiFetch(`${API}/api/jobs/maps`, { method:"POST", body: JSON.stringify(payload) });
  await renderJob(job, true);
  await loadHistory();
}

async function saveSchedule(){
  requireLoggedIn();
  const payload = buildPayload();
  const total = payload._categories.length * payload._cities.length;
  if(!payload._categories.length || !payload._cities.length) throw new Error("Add at least one category and pick one or more cities.");
  if(total > maxCampaignSearches) throw new Error("Schedule too large. Reduce categories or cities.");
  if(!scheduleName.value.trim()) throw new Error("Schedule name required.");
  const cfg = getCronConfig();
  if(!cfg.cron) throw new Error("Schedule preset or cron is required.");
  await apiFetch(`${API}/api/schedules`, { method:"POST", body: JSON.stringify({ name:scheduleName.value.trim(), cron:cfg.cron, timezone:cfg.timezone, ...payload }) });
  scheduleName.value = "";
  await loadSchedules();
}

async function loadSchedules(){
  if(!isLoggedIn()){ scheduleList.innerHTML = '<div class="empty-state">Login to load schedules.</div>'; return; }
  try{
    const d = await apiFetch(`${API}/api/schedules`);
    const schedules = d.schedules || [];
    if(!schedules.length){ scheduleList.innerHTML = '<div class="empty-state">No schedules yet.</div>'; return; }
    scheduleList.innerHTML = schedules.map(s=>`<div class="list-card"><div class="row-between top-align"><div><div class="list-title">${esc(s.name)}</div><div class="list-meta">${esc(s.cron)} · ${esc(s.timezone)}</div></div><span class="status-badge completed">enabled</span></div><div class="chip-row"><span class="micro-chip">${numFmt(s.request?.categories?.length || 0)} categories</span><span class="micro-chip">${numFmt(s.request?.cities?.length || 0)} cities</span>${s.request?.enableEmailEnrichment ? '<span class="micro-chip blue">email</span>' : ''}${s.request?.enablePhoneEnrichment ? '<span class="micro-chip blue">phone</span>' : ''}${s.request?.webhookUrl ? '<span class="micro-chip blue">webhook</span>' : ''}</div><div class="card-actions"><button class="ghost-btn" data-delete-schedule="${esc(s.id)}">Delete</button></div></div>`).join("");
  }catch(err){ scheduleList.innerHTML = `<div class="empty-state">${esc(err.message || "Unable to load schedules.")}</div>`; }
}

async function loadHistory(){
  if(!isLoggedIn()){ historyList.innerHTML = '<div class="empty-state">Login to load jobs.</div>'; totalScraped.textContent = '—'; return; }
  try{
    const d = await apiFetch(`${API}/api/jobs`);
    const jobs = (d.jobs || []).sort((a,b)=> new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    const total = jobs.filter(j=>j.status === "completed").reduce((sum,j)=> sum + (j.count || 0), 0);
    totalScraped.textContent = numFmt(total);
    if(!jobs.length){ historyList.innerHTML = '<div class="empty-state">No jobs yet — start a campaign above.</div>'; return; }
    historyList.innerHTML = jobs.map(job=>`<div class="list-card"><div class="row-between top-align"><div><div class="list-title">${esc(job.query)}</div><div class="list-meta">${esc(fmt(job.updatedAt))}</div></div><span class="status-badge ${esc(job.status)}">${esc(job.status)}</span></div><div class="chip-row"><span class="micro-chip">${numFmt(job.count || 0)} rows</span>${(job.enrichedCount || 0) ? `<span class="micro-chip blue">${numFmt(job.enrichedCount)} emails</span>` : ""}${(job.skippedDuplicates || 0) ? `<span class="micro-chip amber">${numFmt(job.skippedDuplicates)} dupes</span>` : ""}${(job.errorCount || 0) ? `<span class="micro-chip red">${numFmt(job.errorCount)} errors</span>` : ""}</div><div class="card-actions"><button class="ghost-btn" data-open-job="${esc(job.id)}">${["running","queued"].includes(job.status) ? "Track" : "Open"}</button>${job.status === "paused" ? `<button class="ghost-btn" data-resume-job="${esc(job.id)}">Resume</button>` : ""}${(job.count || 0) > 0 ? `<button class="ghost-btn" data-view-data="${esc(job.id)}">View Data</button><button class="ghost-btn" data-download-job="${esc(job.id)}">Download</button>` : ""}</div></div>`).join("");
  }catch(err){ historyList.innerHTML = `<div class="empty-state">${esc(err.message || "Unable to load jobs.")}</div>`; }
}

async function loadProtectedData(){
  if(!isLoggedIn()) return;
  await Promise.all([loadSchedules(), loadHistory()]);
  const stored = await chrome.storage.local.get(ACTIVE_JOB_STORAGE_KEY);
  const storedJobId = String(stored?.[ACTIVE_JOB_STORAGE_KEY] || "");
  if(storedJobId){
    try{ await refreshJob(storedJobId, true); }catch{}
  }
}

form.addEventListener("submit", async e=>{ e.preventDefault(); try{ await runCampaignNow(); } catch(err){ alert(err.message || String(err)); } });
saveScheduleBtn.addEventListener("click", async ()=>{ try{ await saveSchedule(); } catch(err){ alert(err.message || String(err)); } });
pauseBtn.addEventListener("click", async ()=>{ const id = selectedJobId || activeJobId; if(!id) return; await apiFetch(`${API}/api/jobs/${id}/pause`, { method:"POST" }); jcMessage.textContent = "Pause requested — finishing current search…"; });
resumeBtn.addEventListener("click", async ()=>{ const id = selectedJobId || activeJobId; if(!id) return; await apiFetch(`${API}/api/jobs/${id}/resume`, { method:"POST" }); await refreshJob(id, true); });
skipBtn.addEventListener("click", async ()=>{ const id = selectedJobId || activeJobId; if(!id) return; await apiFetch(`${API}/api/jobs/${id}/skip`, { method:"POST" }); jcMessage.textContent = "Skip requested — finishing current search/city..."; });
viewBtn.addEventListener("click", ()=> openViewer(lastCsv,lastFilename));
dlBtn.addEventListener("click", ()=>{ if(!lastCsv) return; const blob=new Blob([lastCsv],{type:"text/csv;charset=utf-8"}); const url=URL.createObjectURL(blob); Object.assign(document.createElement("a"),{href:url,download:lastFilename}).click(); URL.revokeObjectURL(url); });

authForm.addEventListener("submit", async e=>{ e.preventDefault(); authLoginBtn.disabled = true; authRegisterBtn.disabled = true; setAuthAlert(""); try{ await loginOrRegister("login"); } catch(err){ setAuthAlert(err.message || String(err)); } finally { authLoginBtn.disabled = false; authRegisterBtn.disabled = false; } });
authRegisterBtn.addEventListener("click", async ()=>{ authLoginBtn.disabled = true; authRegisterBtn.disabled = true; setAuthAlert(""); try{ await loginOrRegister("register"); } catch(err){ setAuthAlert(err.message || String(err)); } finally { authLoginBtn.disabled = false; authRegisterBtn.disabled = false; } });
authLogoutBtn.addEventListener("click", async ()=>{ authLogoutBtn.disabled = true; try{ await logoutSession(); } finally { authLogoutBtn.disabled = false; } });
authRefreshBtn.addEventListener("click", async ()=>{ authRefreshBtn.disabled = true; setAuthAlert(""); try{ const ok = await attemptRefresh(); if(!ok) throw new Error("Unable to refresh session."); setAuthAlert("Session refreshed.", "success"); await loadProtectedData(); } catch(err){ await handleForcedLogout(err.message || "Session refresh failed."); } finally { authRefreshBtn.disabled = false; } });

testWebhookBtn.addEventListener("click", async ()=>{
  const url = webhookInput.value.trim();
  if(!url){ alert("Enter a webhook URL first."); return; }
  testWebhookBtn.disabled = true;
  try{ await apiFetch(`${API}/api/webhook/test`, { method:"POST", body: JSON.stringify({ url }) }); alert("Webhook test sent successfully."); }
  catch(err){ alert(err.message || String(err)); }
  finally{ testWebhookBtn.disabled = false; }
});

selCountry.addEventListener("change", ()=>{ populateStates(); });
selState.addEventListener("change", ()=>{ renderCitiesForState(); });
cityFilter.addEventListener("input", ()=> renderCityChecklist());
pickTop25Btn.addEventListener("click", selectTop25);
pickAllBtn.addEventListener("click", selectAllCities);
pickClearBtn.addEventListener("click", clearCities);
cityChecklist.addEventListener("change", e=>{
  const input = e.target.closest("input[data-city]");
  if(!input) return;
  const city = input.dataset.city;
  if(input.checked) selectedCities.add(city); else selectedCities.delete(city);
  updateCityModeLabel();
  updateSearchPlan();
});

catInput.addEventListener("input", updateSearchPlan);
enableEmail.addEventListener("change", updateSearchPlan);
enablePhone.addEventListener("change", updateSearchPlan);
webhookInput.addEventListener("input", updateSearchPlan);
enableSchedule.addEventListener("change", ()=>{ updateScheduleUi(); updateSearchPlan(); });
schedulePreset.addEventListener("change", updateScheduleUi);
scheduleTime.addEventListener("input", updateScheduleUi);
scheduleWeekday.addEventListener("change", updateScheduleUi);
scheduleCron.addEventListener("input", updateScheduleUi);
scheduleTimezone.addEventListener("input", updateScheduleUi);

refreshBtn.addEventListener("click", ()=> loadHistory());
refreshSchedulesBtn.addEventListener("click", ()=> loadSchedules());

scheduleList.addEventListener("click", async e=>{
  const btn = e.target.closest("[data-delete-schedule]");
  if(!btn) return;
  try{ await apiFetch(`${API}/api/schedules/${btn.dataset.deleteSchedule}`, { method:"DELETE" }); await loadSchedules(); }
  catch(err){ alert(err.message || String(err)); }
});

historyList.addEventListener("click", async e=>{
  const openBtn = e.target.closest("[data-open-job]");
  const resumeBtnEl = e.target.closest("[data-resume-job]");
  const viewBtnEl = e.target.closest("[data-view-data]");
  const dlBtnEl = e.target.closest("[data-download-job]");
  try{
    if(openBtn){ await refreshJob(openBtn.dataset.openJob, true); return; }
    if(resumeBtnEl){ await apiFetch(`${API}/api/jobs/${resumeBtnEl.dataset.resumeJob}/resume`, { method:"POST" }); await refreshJob(resumeBtnEl.dataset.resumeJob, true); return; }
    if(viewBtnEl){ const { csv, filename } = await fetchJobCsv(viewBtnEl.dataset.viewData); await openViewer(csv, filename); return; }
    if(dlBtnEl){ const { csv, filename } = await fetchJobCsv(dlBtnEl.dataset.downloadJob); const blob = new Blob([csv], { type:"text/csv;charset=utf-8" }); const url = URL.createObjectURL(blob); Object.assign(document.createElement("a"), { href:url, download:filename }).click(); URL.revokeObjectURL(url); }
  }catch(err){ alert(err.message || String(err)); }
});

async function boot(){
  populateCountries();
  scheduleTimezone.value = scheduleTimezone.value || "Asia/Kolkata";
  updateScheduleUi();
  await checkHealth();
  await loadAuthState();
  renderAuthState();
  if(authState.accessToken){
    try{
      const me = await apiFetch(`${API}/api/auth/me`, { method: "GET" });
      authState.user = extractUser(me) || me.user || me;
      await saveAuthState();
      renderAuthState();
      await loadProtectedData();
    } catch(err){
      await handleForcedLogout(err.message || "Please login again.");
    }
  }
}

boot();
setInterval(checkHealth, 10000);
