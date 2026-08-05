export interface ProxyPoolConfig {
  urls: string[]; // List of proxy URLs
  rotationMode: "round-robin" | "least-used" | "random";
  maxRequestsPerProxy: number;
  failureThreshold: number;
  cooldownMinutes: number;
}

export interface BrowserPoolConfig {
  poolSize: number;
  maxBrowserAgeMinutes: number;
  engine: "chromium" | "firefox" | "webkit";
  warmUpEnabled: boolean;
}

export interface DomainStrategyConfig {
  domainPattern: string; // Regex or wildcard, e.g., "google.com"
  concurrency: number;
  retryMax: number;
  navigationTimeoutMs: number;
  blockAdsAndTrackers: boolean;
  blockMedia: boolean;
}

export interface PlatformConfig {
  proxies: ProxyPoolConfig;
  browser: BrowserPoolConfig;
  domains: DomainStrategyConfig[];
  enableMetrics: boolean;
  enableEvents: boolean;
}

// Default configuration with sensible fallbacks
export const DEFAULT_PLATFORM_CONFIG: PlatformConfig = {
  proxies: {
    urls: [],
    rotationMode: "round-robin",
    maxRequestsPerProxy: 1000,
    failureThreshold: 5,
    cooldownMinutes: 30
  },
  browser: {
    poolSize: 5,
    maxBrowserAgeMinutes: 60,
    engine: "chromium",
    warmUpEnabled: false
  },
  domains: [
    {
      domainPattern: "*", // Catch-all default
      concurrency: 5,
      retryMax: 3,
      navigationTimeoutMs: 30000,
      blockAdsAndTrackers: true,
      blockMedia: true
    }
  ],
  enableMetrics: true,
  enableEvents: true
};
