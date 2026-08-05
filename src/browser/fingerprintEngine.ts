import { Fingerprint } from "./interfaces";

export class FingerprintEngine {
  private static readonly VIEWPORTS = [
    { width: 1920, height: 1080 },
    { width: 1366, height: 768 },
    { width: 1440, height: 900 },
    { width: 1536, height: 864 }
  ];

  private static readonly LOCALES = ["en-US", "en-GB", "en-CA", "en-AU"];
  private static readonly TIMEZONES = [
    "America/New_York",
    "America/Chicago",
    "America/Los_Angeles",
    "Europe/London"
  ];

  public generateConsistentProfile(): Fingerprint {
    // Generates a realistic, internally consistent profile
    // Currently hardcoded to standard desktop Chrome behavior to avoid detection via mismatched properties
    return {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      viewport: this.randomChoice(FingerprintEngine.VIEWPORTS),
      locale: this.randomChoice(FingerprintEngine.LOCALES),
      timezoneId: this.randomChoice(FingerprintEngine.TIMEZONES),
      deviceScaleFactor: Math.random() > 0.5 ? 1 : 2,
      isMobile: false,
      hasTouch: false,
      colorScheme: Math.random() > 0.5 ? "dark" : "light"
    };
  }

  private randomChoice<T>(arr: T[]): T {
    return arr[Math.floor(Math.random() * arr.length)];
  }
}
