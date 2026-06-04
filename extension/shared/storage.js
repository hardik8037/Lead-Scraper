export function getLocal(keys){return new Promise((resolve)=>chrome.storage.local.get(keys,resolve));}
export function setLocal(obj){return new Promise((resolve)=>chrome.storage.local.set(obj,resolve));}
export function removeLocal(keys){return new Promise((resolve)=>chrome.storage.local.remove(keys,resolve));}
