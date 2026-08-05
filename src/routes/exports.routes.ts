import fs from "node:fs";
import path from "node:path";
import { Express } from "express";
import { sanitize } from "../core/runtime";
import { requireAuthOrApiKey } from "../middleware/requireAuthOrApiKey";
import { ScrapeJob } from "../types";
import { listJobs } from "../storage/jobStore";

const exportsDir = path.resolve(process.cwd(), "storage", "exports");

function exportFileNameFromUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return path.basename(new URL(value).pathname);
  } catch {
    return path.basename(value);
  }
}

function jobOwnsExport(job: ScrapeJob, fileName: string): boolean {
  return [job.result?.files.csvUrl, job.result?.files.jsonUrl]
    .map(exportFileNameFromUrl)
    .some(candidate => candidate === fileName);
}

export function registerExportRoutes(app: Express): void {
  app.get("/exports/:fileName", requireAuthOrApiKey, (req, res) => {
    const fileName = path.basename(sanitize(req.params.fileName, 255));
    if (!fileName) {
      res.status(400).json({ error: "Export file name required." });
      return;
    }

    if (req.auth) {
      const allowed = listJobs(req.auth.userId).some(job => jobOwnsExport(job, fileName));
      if (!allowed) {
        res.status(404).json({ error: "Not found." });
        return;
      }
    }

    const filePath = path.resolve(exportsDir, fileName);
    if (!filePath.startsWith(exportsDir + path.sep) && filePath !== path.join(exportsDir, fileName)) {
      res.status(400).json({ error: "Invalid file path." });
      return;
    }

    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: "Not found." });
      return;
    }

    res.sendFile(filePath);
  });
}
