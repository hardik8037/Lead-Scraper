import { getLocal, setLocal, removeLocal } from "../shared/storage.js";

const API = "http://127.0.0.1:3030";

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
      const response = await fetch(`${API}/api/auth/refresh`, {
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

  const response = await fetch(`${API}${path}`, { ...options, headers });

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
  skipJob: id => request(`/api/jobs/${id}/skip`, { method: "POST" }),
  cancelJob: id => request(`/api/jobs/${id}/cancel`, { method: "POST" }),
  getSchedules: () => request("/api/schedules"),
  saveSchedule: payload => request("/api/schedules", { method: "POST", body: JSON.stringify(payload) }),
  deleteSchedule: id => request(`/api/schedules/${id}`, { method: "DELETE" }),
  testWebhook: url => request("/api/webhook/test", { method: "POST", body: JSON.stringify({ url }) }),
  getDedupStats: () => request("/api/dedup/stats"),
  clearDedup: () => request("/api/dedup", { method: "DELETE" }),
};
