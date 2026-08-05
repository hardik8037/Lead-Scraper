import { ErrorCategory } from "./interfaces";
import { ProxyPoolConfig } from "./config";

export interface ProxyMetrics {
  requests: number;
  successes: number;
  failures: number;
  captchaCount: number;
  lastUsedMs: number;
  cooldownUntilMs: number;
}

export class ProxyHealthMonitor {
  private metrics: Map<string, ProxyMetrics> = new Map();

  constructor(private config: ProxyPoolConfig) {}

  private getOrCreate(proxyRaw: string): ProxyMetrics {
    if (!this.metrics.has(proxyRaw)) {
      this.metrics.set(proxyRaw, {
        requests: 0,
        successes: 0,
        failures: 0,
        captchaCount: 0,
        lastUsedMs: 0,
        cooldownUntilMs: 0
      });
    }
    return this.metrics.get(proxyRaw)!;
  }

  public recordSuccess(proxyRaw: string): void {
    const stats = this.getOrCreate(proxyRaw);
    stats.requests++;
    stats.successes++;
    stats.lastUsedMs = Date.now();
  }

  public recordFailure(proxyRaw: string, errorCategory: ErrorCategory): void {
    const stats = this.getOrCreate(proxyRaw);
    stats.requests++;
    stats.failures++;
    stats.lastUsedMs = Date.now();

    if (errorCategory === ErrorCategory.CAPTCHA || errorCategory === ErrorCategory.RATE_LIMIT) {
      stats.captchaCount++;
    }

    // Apply cooldown if failure threshold exceeded
    if (stats.failures > this.config.failureThreshold) {
      stats.cooldownUntilMs = Date.now() + (this.config.cooldownMinutes * 60 * 1000);
      console.warn(`[ProxyHealth] Proxy ${proxyRaw} disabled for ${this.config.cooldownMinutes} minutes due to excessive failures.`);
      // Reset failure count after cooldown triggers to avoid immediate re-blocking
      stats.failures = 0;
    }
  }

  public isHealthy(proxyRaw: string): boolean {
    const stats = this.metrics.get(proxyRaw);
    if (!stats) return true;
    return Date.now() > stats.cooldownUntilMs;
  }

  public getStats(proxyRaw: string): ProxyMetrics | null {
    return this.metrics.get(proxyRaw) || null;
  }
}
