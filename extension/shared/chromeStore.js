const AUTH_KEY = "leadScraper.auth";
const ACTIVE_JOB_KEY = "leadScraper.activeJobId";
const ACTIVE_TAB_KEY = "leadScraper.activeTab";

function read(keys) {
  return new Promise(resolve => chrome.storage.local.get(keys, resolve));
}

function write(payload) {
  return new Promise(resolve => chrome.storage.local.set(payload, resolve));
}

function remove(keys) {
  return new Promise(resolve => chrome.storage.local.remove(keys, resolve));
}

export async function getStoredAuth() {
  const data = await read([AUTH_KEY]);
  return data[AUTH_KEY] || null;
}

export async function setStoredAuth(auth) {
  await write({ [AUTH_KEY]: auth });
}

export async function clearStoredAuth() {
  await remove([AUTH_KEY]);
}

export async function getStoredActiveJobId() {
  const data = await read([ACTIVE_JOB_KEY]);
  return data[ACTIVE_JOB_KEY] || "";
}

export async function setStoredActiveJobId(jobId) {
  await write({ [ACTIVE_JOB_KEY]: jobId || "" });
}

export async function getStoredActiveTab() {
  const data = await read([ACTIVE_TAB_KEY]);
  return data[ACTIVE_TAB_KEY] || "campaign";
}

export async function setStoredActiveTab(tab) {
  await write({ [ACTIVE_TAB_KEY]: tab || "campaign" });
}
