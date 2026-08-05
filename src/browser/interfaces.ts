import { Browser, BrowserContext, Page } from "playwright";

// ============================================================================
// WORKER STATES & ENUMS
// ============================================================================
export enum WorkerState {
  INITIALIZING = "INITIALIZING",
  READY = "READY",
  BUSY = "BUSY",
  RETIRING = "RETIRING",
  RECOVERING = "RECOVERING",
  FAILED = "FAILED",
  SHUTTING_DOWN = "SHUTTING_DOWN"
}

export enum ErrorCategory {
  NETWORK = "NETWORK",
  TIMEOUT = "TIMEOUT",
  NAVIGATION = "NAVIGATION",
  PROXY = "PROXY",
  BROWSER = "BROWSER",
  CAPTCHA = "CAPTCHA",
  SSL = "SSL",
  DNS = "DNS",
  RATE_LIMIT = "RATE_LIMIT",
  UNKNOWN = "UNKNOWN"
}

export interface ProxyConfig {
  server: string;
  username?: string;
  password?: string;
  raw: string;
}

export interface Fingerprint {
  userAgent: string;
  viewport: { width: number; height: number };
  locale: string;
  timezoneId: string;
  deviceScaleFactor: number;
  isMobile: boolean;
  hasTouch: boolean;
  colorScheme: "dark" | "light" | "no-preference";
}

// ============================================================================
// CORE INTERFACES
// ============================================================================

export interface IBrowserWorker {
  readonly id: string;
  readonly browser: Browser;
  readonly proxy?: ProxyConfig;
  readonly state: WorkerState;
  
  acquire(): Promise<void>;
  release(): void;
  retire(): void;
  getRequestsServed(): number;
  getAgeMs(): number;
}

export interface IBrowserPool {
  acquire(domain?: string): Promise<IBrowserWorker>;
  closeAll(): Promise<void>;
  getStatus(): Record<string, any>;
}

export interface IBrowserFactory {
  launch(proxy?: ProxyConfig): Promise<Browser>;
}

export interface IProxyManager {
  getNextProxy(): ProxyConfig | null;
  reportSuccess(proxyRaw: string): void;
  reportFailure(proxyRaw: string, errorCategory: ErrorCategory): void;
  getHealth(proxyRaw: string): any;
}

export interface IDomainStrategy {
  getConcurrency(): number;
  getRetryPolicy(): any;
  getNavigationTimeoutMs(): number;
  getBlockedResourceTypes(): string[];
}

export interface IErrorClassifier {
  classify(error: Error): ErrorCategory;
}

export interface IEventBus {
  emit(event: string, payload: any): void;
  on(event: string, handler: (payload: any) => void): void;
}

export interface IJobTracker {
  startJob(workerId: string, domain: string): string; // Returns Job ID
  completeJob(jobId: string, success: boolean, result?: any): void;
  failJob(jobId: string, errorCategory: ErrorCategory): void;
}

export interface IMetricsCollector {
  recordRequest(domain: string, success: boolean, durationMs: number): void;
  recordError(domain: string, category: ErrorCategory): void;
  updateWorkerCount(ready: number, busy: number, retiring: number): void;
  recordBytesDownloaded(bytes: number): void;
  attachNetworkTracker(context: any): void; // Using any to avoid importing Playwright types if not strictly needed
}
