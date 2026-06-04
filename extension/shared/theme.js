
import { getLocal, setLocal } from "./storage.js";
const KEY = "uiTheme";
export async function getTheme(){ const data = await getLocal([KEY]); return data?.[KEY] || "light"; }
export function applyTheme(theme){
  document.documentElement.setAttribute("data-theme", theme || "light");
  document.querySelectorAll("[data-theme-choice]").forEach((btn)=>{
    btn.classList.toggle("active", btn.dataset.themeChoice === theme);
  });
}
export async function initTheme(){ applyTheme(await getTheme()); }
export async function setTheme(theme){ await setLocal({ [KEY]: theme }); applyTheme(theme); }
export function bindThemeButtons(root=document){
  root.querySelectorAll("[data-theme-choice]").forEach((btn)=>{
    btn.addEventListener("click", ()=>setTheme(btn.dataset.themeChoice));
  });
}
