import { Browser } from "playwright";
import { IBrowserWorker, WorkerState, ProxyConfig, IBrowserPool } from "./interfaces";

export class BrowserWorker implements IBrowserWorker {
  public readonly id: string;
  public state: WorkerState = WorkerState.INITIALIZING;
  
  private requestsServed = 0;
  /** Pages opened in this Chrome; used to restart it before memory creeps up (see ResourceManager). */
  public pagesOpened = 0;
  private createdAtMs = Date.now();
  private pool: IBrowserPool;

  constructor(
    id: string,
    public readonly browser: Browser,
    pool: IBrowserPool,
    public readonly proxy?: ProxyConfig
  ) {
    this.id = id;
    this.pool = pool;
    this.state = WorkerState.READY;

    // Count every page opened in any context of this browser.
    const origNewContext = browser.newContext.bind(browser);
    (browser as any).newContext = async (...args: any[]) => {
      const ctx = await origNewContext(...args);
      ctx.on("page", () => { this.pagesOpened++; });
      return ctx;
    };
    
    // Listen for underlying browser disconnection
    this.browser.on("disconnected", () => {
      this.state = WorkerState.FAILED;
      if (this.pool && (this.pool as any).handleWorkerFailure) {
        (this.pool as any).handleWorkerFailure(this);
      }
    });
  }

  public async acquire(): Promise<void> {
    if (this.state !== WorkerState.READY) {
      throw new Error(`Worker ${this.id} cannot be acquired from state ${this.state}`);
    }
    this.state = WorkerState.BUSY;
    this.requestsServed++;
  }

  public release(): void {
    if (this.state === WorkerState.BUSY) {
      this.state = WorkerState.READY;
      // Tell the pool this worker is available again
      // (This will be handled by BrowserQueue in the Pool layer, but we can emit or just rely on Pool tracking it)
      (this.pool as any).releaseWorker(this); // internal callback
    } else if (this.state === WorkerState.RETIRING) {
      // It was waiting for the active job to finish before closing
      this.closeSafe();
    }
  }

  public retire(): void {
    if (this.state === WorkerState.READY) {
      this.closeSafe();
    } else if (this.state === WorkerState.BUSY) {
      this.state = WorkerState.RETIRING; // Wait for release()
    }
  }

  public getRequestsServed(): number {
    return this.requestsServed;
  }

  public getAgeMs(): number {
    return Date.now() - this.createdAtMs;
  }

  private async closeSafe() {
    this.state = WorkerState.SHUTTING_DOWN;
    try {
      await this.browser.close();
    } catch (e) {
      // Ignore closing errors
    } finally {
      this.state = WorkerState.SHUTTING_DOWN; // Eventually disposed
    }
  }
}
