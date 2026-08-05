// src/storage/jobPersist.ts
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { PausedJobState } from "../types";

const DIR = path.resolve(process.cwd(),"storage","jobs");
async function ensureDir(){ await mkdir(DIR,{recursive:true}); }
export async function saveJobState(s:PausedJobState){ await ensureDir(); await writeFile(path.join(DIR,`${s.jobId}.json`),JSON.stringify(s,null,2),"utf8"); }
export async function deleteJobState(id:string){ await rm(path.join(DIR,`${id}.json`),{force:true}); }
export async function loadAllPausedJobs(): Promise<PausedJobState[]> {
  await ensureDir();
  let files:string[]=[];
  try{ files=await readdir(DIR); }catch{ return []; }
  const out:PausedJobState[]=[];
  for(const f of files.filter(f=>f.endsWith(".json"))){ try{ const s=JSON.parse(await readFile(path.join(DIR,f),"utf8")) as PausedJobState; if(s.jobId&&s.remainingSearches) out.push(s); }catch{} }
  return out;
}
export async function clearAllJobStates(){ await rm(DIR,{recursive:true, force:true}).catch(()=>{}); await ensureDir(); }

