import { IBrowserPool, IBrowserWorker, IBrowserFactory, IProxyManager, WorkerState } from "./interfaces";
import { BrowserPoolConfig } from "./config";
import { BrowserWorker } from "./browserWorker";
import { ResourceManager } from "./resourceManager";
import { randomUUID } from "node:crypto";

export class BrowserPool implements IBrowserPool {
  private workers: BrowserWorker[] = [];
  private waitQueue: Array<(worker: IBrowserWorker) => void> = [];
  private isInitializing = false;
  private resourceManager: ResourceManager;

  constructor(
    private config: BrowserPoolConfig,
    private factory: IBrowserFactory,
    private proxyManager: IProxyManager
  ) {
    // Arbitrary default 100 max requests per worker if not injected via DI container
    this.resourceManager = new ResourceManager(config.maxBrowserAgeMinutes, 100);
  }

  public async initialize(): Promise<void> {
    if (this.isInitializing) return;
    this.isInitializing = true;

    const promises: Promise<void>[] = [];
    for (let i = 0; i < this.config.poolSize; i++) {
      promises.push(this.launchNewWorker());
    }
    
    // Wait for initial pool creation
    await Promise.allSettled(promises);
  }

  private async launchNewWorker(): Promise<void> {
    const proxy = this.proxyManager.getNextProxy();
    try {
      const browser = await this.factory.launch(proxy || undefined);
      const worker = new BrowserWorker(randomUUID(), browser, this, proxy || undefined);
      this.workers.push(worker);
      
      // If jobs are waiting in queue, immediately assign this new ready worker
      this.processQueue();
    } catch (e: any) {
      console.error(`[BrowserPool] Failed to launch worker: ${e.message}`);
      // In Phase 2: Retry with backoff or report to Health Monitor
    }
  }

  public async acquire(domain?: string): Promise<IBrowserWorker> {
    // 1. Try to find a READY worker immediately
    const readyWorker = this.workers.find(w => w.state === WorkerState.READY);
    if (readyWorker) {
      await readyWorker.acquire();
      return readyWorker;
    }

    // 2. Otherwise, join the async FIFO queue
    return new Promise<IBrowserWorker>((resolve) => {
      this.waitQueue.push(resolve);
    });
  }

  // Called internally by BrowserWorker.release()
  public releaseWorker(worker: BrowserWorker): void {
    if (this.resourceManager.shouldRetire(worker)) {
      worker.retire();
      this.workers = this.workers.filter(w => w.id !== worker.id);
      this.launchNewWorker(); // replace it
      this.processQueue();
      return;
    }

    this.processQueue();
  }

  public handleWorkerFailure(worker: BrowserWorker): void {
    console.warn(`[BrowserPool] Worker ${worker.id} failed/disconnected. Removing from pool.`);
    this.workers = this.workers.filter(w => w.id !== worker.id);
    this.launchNewWorker();
    this.processQueue();
  }

  private processQueue(): void {
    if (this.waitQueue.length === 0) return;

    const readyWorker = this.workers.find(w => w.state === WorkerState.READY);
    if (readyWorker) {
      const resolveJob = this.waitQueue.shift();
      if (resolveJob) {
        readyWorker.acquire().then(() => resolveJob(readyWorker)).catch(() => {
          // If acquire fails (rare), put the job back at the front of the queue
          this.waitQueue.unshift(resolveJob);
          this.processQueue();
        });
      }
    }
  }

  public async closeAll(): Promise<void> {
    for (const worker of this.workers) {
      worker.retire();
    }
    this.workers = [];
  }

  public getStatus(): Record<string, any> {
    return {
      total: this.workers.length,
      ready: this.workers.filter(w => w.state === WorkerState.READY).length,
      busy: this.workers.filter(w => w.state === WorkerState.BUSY).length,
      queuedJobs: this.waitQueue.length
    };
  }
}
