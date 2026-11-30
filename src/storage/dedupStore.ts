// src/storage/dedupStore.ts
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { LeadRecord } from "../types";

const DIR  = path.resolve(process.cwd(),"storage");
const FILE = path.join(DIR,"seen-urls.json");
let seenUrls = new Set<string>();
let loaded   = false;

async function load(){ if(loaded)return; try{ seenUrls=new Set(JSON.parse(await readFile(FILE,"utf8")) as string[]); }catch{ seenUrls=new Set(); } loaded=true; }
async function save(){ await mkdir(DIR,{recursive:true}); await writeFile(FILE,JSON.stringify([...seenUrls],null,2),"utf8"); }

function normPhone(p:string){ return p.replace(/\D/g,"").slice(-10); }
function normNameCity(n:string,c:string){ return `${n.toLowerCase().trim()}|${c.toLowerCase().trim()}`; }

export class RunDedupSet {
  private phones     = new Set<string>();
  private nameCities = new Set<string>();
  isDuplicate(row:LeadRecord){ const p=normPhone(row.phone); const nc=normNameCity(row.name,row.city); return (p.length>=7&&this.phones.has(p))||(nc.length>1&&this.nameCities.has(nc)); }
  add(row:LeadRecord){ const p=normPhone(row.phone); const nc=normNameCity(row.name,row.city); if(p.length>=7)this.phones.add(p); if(nc.length>1)this.nameCities.add(nc); }
}

function getLeadKey(r: LeadRecord): string {
  return r.mapsUrl || r.sourceUrl || r.website || `${r.name.toLowerCase().trim()}|${r.city.toLowerCase().trim()}`;
}

export async function filterNewRows(rows: LeadRecord[]) {
  await load();
  const run = new RunDedupSet();
  const out: LeadRecord[] = [];
  for (const r of rows) {
    const key = getLeadKey(r);
    if (!seenUrls.has(key) && !run.isDuplicate(r)) {
      run.add(r);
      out.push(r);
    }
  }
  return { newRows: out, skippedCount: rows.length - out.length };
}

export async function markRowsSeen(rows: LeadRecord[]) {
  await load();
  for (const r of rows) {
    const key = getLeadKey(r);
    if (key) seenUrls.add(key);
  }
  await save();
}

export async function getSeenCount() { await load(); return seenUrls.size; }
export async function clearSeen() { seenUrls = new Set(); loaded = true; await save(); }

/** Remove only these rows from the dedup list (used to "clear dedup" for one job). */
export async function unmarkRowsSeen(rows: LeadRecord[]): Promise<number> {
  await load();
  let removed = 0;
  for (const r of rows) {
    const key = getLeadKey(r);
    if (key && seenUrls.delete(key)) removed++;
  }
  await save();
  return removed;
}
