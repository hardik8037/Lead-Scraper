// src/storage/fileStore.ts
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { ExportInfo, LeadRecord } from "../types";

const DIR = path.resolve(process.cwd(),"storage","exports");

function slug(s:string){ return s.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,60); }

export async function saveExport(rows:LeadRecord[], csv:string, label:string): Promise<ExportInfo> {
  await mkdir(DIR,{recursive:true});
  const ts   = new Date().toISOString().replace(/[:.]/g,"-");
  const base = `${ts}-${slug(label||"scrape")}`;
  const csvPath  = path.join(DIR,`${base}.csv`);
  const jsonPath = path.join(DIR,`${base}.json`);
  await writeFile(csvPath, csv, "utf8");
  await writeFile(jsonPath, JSON.stringify(rows,null,2), "utf8");
  return { fileBaseName:base, csvPath, jsonPath };
}
