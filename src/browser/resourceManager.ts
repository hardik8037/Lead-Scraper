import { IBrowserWorker, WorkerState } from "./interfaces";

export class ResourceManager {
  private readonly maxMemoryBytes: number = 1024 * 1024 * 1024; // 1GB default limit per worker if measurable
  private readonly maxAgeMs: number;
  private readonly maxRequests: number;

  constructor(maxAgeMinutes: number, maxRequests: number) {
    this.maxAgeMs = maxAgeMinutes * 60 * 1000;
    this.maxRequests = maxRequests;
  }

  /**
   * Evaluates if a worker should be retired gracefully.
   */
  public shouldRetire(worker: IBrowserWorker): boolean {
    if (worker.state === WorkerState.RETIRING || worker.state === WorkerState.SHUTTING_DOWN) {
      return false; // Already retiring
    }

    const maxPages = Number(process.env.BROWSER_RECYCLE_PAGES) || 200;
    if (((worker as any).pagesOpened ?? 0) >= maxPages) {
      console.log(`[ResourceManager] Worker ${worker.id} opened ${(worker as any).pagesOpened} pages. Restarting Chrome to free memory.`);
      return true;
    }

    if (worker.getRequestsServed() >= this.maxRequests) {
      console.log(`[ResourceManager] Worker ${worker.id} reached request limit (${this.maxRequests}). Retiring.`);
      return true;
    }

    // Add deterministic jitter based on worker ID (0-9 minutes) to prevent thundering herd restarts
    const hash = worker.id.charCodeAt(0) + worker.id.charCodeAt(worker.id.length - 1);
    const jitterMs = (hash % 10) * 60 * 1000; 
    const effectiveLimit = this.maxAgeMs + jitterMs;

    if (worker.getAgeMs() >= effectiveLimit) {
      console.log(`[ResourceManager] Worker ${worker.id} reached age limit. Retiring.`);
      return true;
    }

    return false;
  }
}
