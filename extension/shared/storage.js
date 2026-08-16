export function getLocal(keys){return new Promise((resolve)=>chrome.storage.local.get(keys,resolve));}
export function setLocal(obj) { return new Promise((resolve, reject) => chrome.storage.local.set(obj, () => chrome.runtime.lastError ? reject(chrome.runtime.lastError) : resolve())); }
export function removeLocal(keys){return new Promise((resolve)=>chrome.storage.local.remove(keys,resolve));}
