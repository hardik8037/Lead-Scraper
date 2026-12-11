import { getLocal, setLocal, removeLocal } from "../shared/storage.js";

let activeApiUrl = (typeof localStorage !== "undefined" && localStorage.getItem("activeApiUrl")) || "http://127.0.0.1:3030";
let probingPromise = null;

async function getApiUrl() {
  if (probingPromise) return probingPromise;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 300);
    const res = await fetch(`${activeApiUrl}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) return activeApiUrl;
  } catch {}

  probingPromise = (async () => {
    const ports = [3030, 3031, 3032];
    const probePromises = ports.map(port => new Promise(resolve => {
      const url = `http://127.0.0.1:${port}`;
      const controller = new AbortController();
      const timer = setTimeout(() => { controller.abort(); resolve(null); }, 600);
      fetch(`${url}/api/health`, { signal: controller.signal })
        .then(res => { clearTimeout(timer); resolve(res.ok ? url : null); })
        .catch(() => { clearTimeout(timer); resolve(null); });
    }));

    const results = await Promise.all(probePromises);
    const found = results.find(Boolean);
    if (found) {
      activeApiUrl = found;
      try { localStorage.setItem("activeApiUrl", found); } catch {}
    }
    probingPromise = null;
    return activeApiUrl || "http://127.0.0.1:3030";
  })();

  return probingPromise;
}

function dig(object, keys) {
  for (const key of keys) {
    const value = key.split(".").reduce((acc, part) => acc?.[part], object);
    if (value !== undefined && value !== null && value !== "") return value;
  }
}

function normalizeAuthPayload(data = {}) {
  const accessToken = dig(data, ["accessToken", "access_token", "token", "tokens.accessToken", "tokens.access_token"]);
  const refreshToken = dig(data, ["refreshToken", "refresh_token", "tokens.refreshToken", "tokens.refresh_token"]);
  const user = dig(data, ["user", "me", "profile"]) || {
    id: dig(data, ["id", "userId"]),
    name: dig(data, ["name", "fullName"]),
    email: dig(data, ["email"]),
    role: dig(data, ["role"]),
  };

  return { accessToken, refreshToken, user };
}

async function parseBody(response) {
  const contentType = response.headers.get("content-type") || "";
  return contentType.includes("application/json") ? response.json() : response.text();
}

function friendlyError(status, data) {
  const raw = typeof data === "string" ? data : dig(data, ["error", "message", "detail"]) || "";
  if (status === 401) return "Your session is invalid or expired. Please login again.";
  if (status === 403) return "You do not have permission to perform this action.";
  if (status === 404) return raw || "Requested resource was not found.";
  if (status === 429) return "Too many requests. Please wait a moment and try again.";
  if (status >= 500) return "Server error. Please check the backend and try again.";
  return raw || `Request failed (${status}).`;
}

function authExpired() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("auth:expired"));
  }
}

let refreshPromise = null;

async function refreshAccessToken(refreshToken) {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const baseUrl = await getApiUrl();
      const response = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      const data = await parseBody(response);
      if (!response.ok) throw new Error("Refresh failed");

      const auth = normalizeAuthPayload(data);
      const existing = (await getLocal(["auth"]))?.auth || {};
      await setLocal({ auth: { ...existing, ...auth, refreshToken: auth.refreshToken || existing.refreshToken } });
      return true;
    } catch {
      await removeLocal(["auth"]);
      authExpired();
      return false;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

async function request(path, options = {}, retry = true, requireAuth = true) {
  const saved = await getLocal(["auth"]);
  const auth = saved?.auth;
  const headers = new Headers(options.headers || {});

  if (!headers.has("Content-Type") && options.body && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  if (requireAuth && auth?.accessToken) {
    headers.set("Authorization", `Bearer ${auth.accessToken}`);
  }

  const baseUrl = await getApiUrl();
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers });

  if (response.status === 401 && retry && auth?.refreshToken && requireAuth) {
    const refreshed = await refreshAccessToken(auth.refreshToken);
    if (refreshed) {
      return request(path, options, false, requireAuth);
    }
  }

  const data = await parseBody(response);
  if (!response.ok) {
    const error = new Error(friendlyError(response.status, data));
    error.status = response.status;
    throw error;
  }

  return data;
}

export async function getSavedAuth() {
  return (await getLocal(["auth"]))?.auth || null;
}

export async function login(email, password) {
  const data = await request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  }, false, false);

  const auth = normalizeAuthPayload(data);
  if (!auth.accessToken) {
    throw new Error("Login succeeded but no access token was returned.");
  }

  await setLocal({ auth });
  return auth;
}

export async function register(email, password) {
  const data = await request("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  }, false, false);

  const auth = normalizeAuthPayload(data);
  if (auth.accessToken) {
    await setLocal({ auth });
    return auth;
  }

  return login(email, password);
}

export async function getCurrentUser() {
  const data = await request("/api/auth/me");
  return normalizeAuthPayload(data).user || data;
}

export async function logout() {
  const auth = await getSavedAuth();

  try {
    await request("/api/auth/logout", {
      method: "POST",
      body: JSON.stringify({ refreshToken: auth?.refreshToken }),
    }, false);
  } catch {
    // ignore logout failures; local auth is still cleared below
  }

  await removeLocal(["auth"]);
}

export const api = {
  getHealth: () => request("/api/health", {}, false, false),
  getJobs: () => request("/api/jobs"),
  getJob: id => request(`/api/jobs/${id}`),
  getJobErrors: id => request(`/api/jobs/${id}/errors`),
  startCampaign: payload => request("/api/jobs/maps", { method: "POST", body: JSON.stringify(payload) }),
  pauseJob: id => request(`/api/jobs/${id}/pause`, { method: "POST" }),
  resumeJob: id => request(`/api/jobs/${id}/resume`, { method: "POST" }),
  bestCities: body => request(`/api/ai/best-cities`, { method: "POST", body: JSON.stringify(body) }),
  suggestKeywords: body => request(`/api/ai/suggest-keywords`, { method: "POST", body: JSON.stringify(body) }),
  deleteJobs: (ids, clearDedup = false) => request(`/api/jobs/delete`, { method: "POST", body: JSON.stringify({ ids, clearDedup }) }),
  renameJob: (id, name) => request(`/api/jobs/${id}/rename`, { method: "POST", body: JSON.stringify({ name }) }),
  skipJob: id => request(`/api/jobs/${id}/skip`, { method: "POST" }),
  skipEnrichment: id => request(`/api/jobs/${id}/skip-enrichment`, { method: "POST" }),
  cancelJob: id => request(`/api/jobs/${id}/cancel`, { method: "POST" }),
  getSchedules: () => request("/api/schedules"),
  saveSchedule: payload => request("/api/schedules", { method: "POST", body: JSON.stringify(payload) }),
  deleteSchedule: id => request(`/api/schedules/${id}`, { method: "DELETE" }),
  testWebhook: url => request("/api/webhook/test", { method: "POST", body: JSON.stringify({ url }) }),
  getDedupStats: () => request("/api/dedup/stats"),
  clearDedup: () => request("/api/dedup", { method: "DELETE" }),
  clearJobDedup: id => request(`/api/jobs/${encodeURIComponent(id)}/dedup`, { method: "DELETE" }),
  startReEnrich: id => request(`/api/jobs/${encodeURIComponent(id)}/re-enrich`, { method: "POST" }),
  getReEnrich: id => request(`/api/jobs/${encodeURIComponent(id)}/re-enrich`),
  startAiCheck: id => request(`/api/jobs/${encodeURIComponent(id)}/ai-check`, { method: "POST" }),
  getAiCheck: id => request(`/api/jobs/${encodeURIComponent(id)}/ai-check`),
  getLinkedInTargets: id => request(`/api/jobs/${encodeURIComponent(id)}/linkedin-targets`),
  saveLinkedInPhone: (id, body) => request(`/api/jobs/${encodeURIComponent(id)}/linkedin-phone`, { method: "POST", body: JSON.stringify(body) }),
  clearData: (type) => request("/api/jobs/clear", { method: "POST", body: JSON.stringify({ type }) }),
  getCountries: () => request("/api/locations/countries", {}, false, false),
  getStates: (countryCode) => request(`/api/locations/states?countryCode=${encodeURIComponent(countryCode)}`, {}, false, false),
  getCities: (countryCode, stateCode) => request(`/api/locations/cities?countryCode=${encodeURIComponent(countryCode)}&stateCode=${encodeURIComponent(stateCode || "")}`, {}, false, false),
};
