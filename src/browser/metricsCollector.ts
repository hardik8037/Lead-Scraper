import { IMetricsCollector, ErrorCategory } from "./interfaces";

export class MetricsCollector implements IMetricsCollector {
  private requestStats: Map<string, { success: number; duration: number }> = new Map();
  private errorStats: Map<string, Record<ErrorCategory, number>> = new Map();
  private workerCounts = { ready: 0, busy: 0, retiring: 0 };
  
  private totalBytesDownloaded = 0;
  private currentSecondBytes = 0;
  private bytesHistory: number[] = Array(60).fill(0);

  constructor() {
    setInterval(() => {
      this.bytesHistory.shift();
      this.bytesHistory.push(this.currentSecondBytes);
      this.currentSecondBytes = 0;
    }, 1000).unref(); // unref so it doesn't block node from exiting
  }

  public recordRequest(domain: string, success: boolean, durationMs: number): void {
    if (!this.requestStats.has(domain)) {
      this.requestStats.set(domain, { success: 0, duration: 0 });
    }
    const stat = this.requestStats.get(domain)!;
    if (success) stat.success++;
    stat.duration += durationMs; // Naive sum, can compute average later
  }

  public recordError(domain: string, category: ErrorCategory): void {
    if (!this.errorStats.has(domain)) {
      this.errorStats.set(domain, Object.values(ErrorCategory).reduce((acc, cat) => {
        acc[cat as ErrorCategory] = 0;
        return acc;
      }, {} as Record<ErrorCategory, number>));
    }
    this.errorStats.get(domain)![category]++;
  }

  public updateWorkerCount(ready: number, busy: number, retiring: number): void {
    this.workerCounts = { ready, busy, retiring };
  }

  public recordBytesDownloaded(bytes: number): void {
    this.totalBytesDownloaded += bytes;
    this.currentSecondBytes += bytes;
  }

  public attachNetworkTracker(context: any): void {
    // 1. Block heavy media requests to drastically reduce bandwidth
    context.route('**/*', (route: any) => {
      const type = route.request().resourceType();
      if (['image', 'media', 'font', 'stylesheet'].includes(type)) {
        route.abort();
      } else {
        route.continue();
      }
    });

    // 2. Track actual bandwidth of what is allowed through
    context.on('response', (response: any) => {
      try {
        const headers = response.headers();
        const length = parseInt(headers['content-length'] || '0', 10);
        if (length > 0) {
          this.recordBytesDownloaded(length);
        }
      } catch (err) {}
    });
  }

  public getSnapshot(): any {
    return {
      workers: this.workerCounts,
      requests: Object.fromEntries(this.requestStats.entries()),
      errors: Object.fromEntries(this.errorStats.entries()),
      network: {
        totalMB: Number((this.totalBytesDownloaded / 1024 / 1024).toFixed(2)),
        currentMBps: Number((this.bytesHistory[this.bytesHistory.length - 1] / 1024 / 1024).toFixed(2)),
        historyMBps: this.bytesHistory.map(b => Number((b / 1024 / 1024).toFixed(2)))
      }
    };
  }
}
