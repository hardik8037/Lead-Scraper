import { IProxyManager, ProxyConfig, ErrorCategory } from "./interfaces";
import { ProxyPoolConfig } from "./config";
import { ProxyHealthMonitor } from "./proxyHealth";

export class ProxyManager implements IProxyManager {
  private proxies: ProxyConfig[] = [];
  private index = 0;
  private healthMonitor: ProxyHealthMonitor;

  constructor(private config: ProxyPoolConfig) {
    this.healthMonitor = new ProxyHealthMonitor(config);
    this.parseProxies(config.urls);
  }

  private parseProxies(urls: string[]) {
    const unique = [...new Set(urls.map(u => u.trim()).filter(Boolean))];
    for (const raw of unique) {
      try {
        const url = new URL(raw);
        this.proxies.push({
          server: `${url.protocol}//${url.hostname}${url.port ? `:${url.port}` : ""}`,
          username: url.username || undefined,
          password: url.password || undefined,
          raw
        });
      } catch (err) {
        console.warn(`[ProxyManager] Invalid proxy URL ignored: ${raw}`);
      }
    }
  }

  public getNextProxy(): ProxyConfig | null {
    if (this.proxies.length === 0) return null;

    // Filter out unhealthy proxies
    const healthyProxies = this.proxies.filter(p => this.healthMonitor.isHealthy(p.raw));
    
    // If all proxies are currently in cooldown, fallback to attempting the full list or throwing
    // For now, if all are unhealthy, we just use the local IP (return null) or return the least recently used
    if (healthyProxies.length === 0) {
       console.warn("[ProxyManager] All proxies are currently unhealthy/in cooldown. Falling back to local IP.");
       return null;
    }

    if (this.config.rotationMode === "random") {
      return healthyProxies[Math.floor(Math.random() * healthyProxies.length)];
    }

    // Round-robin default on healthy proxies
    const proxy = healthyProxies[this.index % healthyProxies.length];
    this.index = (this.index + 1) % healthyProxies.length;
    return proxy;
  }

  public reportSuccess(proxyRaw: string): void {
    this.healthMonitor.recordSuccess(proxyRaw);
  }

  public reportFailure(proxyRaw: string, errorCategory: ErrorCategory): void {
    this.healthMonitor.recordFailure(proxyRaw, errorCategory);
  }

  public getHealth(proxyRaw: string): any {
    return this.healthMonitor.getStats(proxyRaw);
  }
}
