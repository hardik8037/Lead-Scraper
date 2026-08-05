export * from "./interfaces";
export * from "./config";
export * from "./proxyManager";
export * from "./browserFactory";
export * from "./browserWorker";
export * from "./browserPool";
export * from "./eventBus";
export * from "./jobTracker";
export * from "./metricsCollector";
export * from "./domainStrategy";
export * from "./fingerprintEngine";
export * from "./sessionManager";
export * from "./shutdownManager";

// A convenient singleton instance for the application to use
import { BrowserPool } from "./browserPool";
import { BrowserFactory } from "./browserFactory";
import { ProxyManager } from "./proxyManager";
import { DEFAULT_PLATFORM_CONFIG } from "./config";
import { EventBus } from "./eventBus";
import { JobTracker } from "./jobTracker";
import { MetricsCollector } from "./metricsCollector";
import { ShutdownManager } from "./shutdownManager";
import { CFG } from "../config"; // Ensure your global config provides this

// 1. Build the configuration
const platformConfig = {
  ...DEFAULT_PLATFORM_CONFIG,
  proxies: {
    ...DEFAULT_PLATFORM_CONFIG.proxies,
    urls: CFG?.PROXY_POOL ? CFG.PROXY_POOL.split(/[\r\n,]+/) : [],
  }
};

// 2. Instantiate dependencies
export const eventBus = new EventBus();
export const jobTracker = new JobTracker();
export const metricsCollector = new MetricsCollector();
export const proxyManager = new ProxyManager(platformConfig.proxies);
export const browserFactory = new BrowserFactory(platformConfig.browser);

// 3. Assemble the Core Pool
export const browserPool = new BrowserPool(
  platformConfig.browser,
  browserFactory,
  proxyManager
);

// 4. Attach Shutdown Hook
const shutdownManager = new ShutdownManager(browserPool);
shutdownManager.registerHandlers();

// 5. Initialize immediately so workers are ready
browserPool.initialize().catch(e => {
  console.error("[BrowserPlatform] Failed to initialize browser pool", e);
});
