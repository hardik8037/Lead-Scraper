import { IDomainStrategy } from "./interfaces";
import { DomainStrategyConfig } from "./config";
import { Page } from "playwright";

export class DomainStrategy implements IDomainStrategy {
  constructor(private config: DomainStrategyConfig) {}

  public getConcurrency(): number {
    return this.config.concurrency;
  }

  public getRetryPolicy(): any {
    return { maxRetries: this.config.retryMax };
  }

  public getNavigationTimeoutMs(): number {
    return this.config.navigationTimeoutMs;
  }

  public getBlockedResourceTypes(): string[] {
    const blocked = [];
    if (this.config.blockMedia) {
      blocked.push("image", "media", "font");
    }
    if (this.config.blockAdsAndTrackers) {
      // Typically we'd use a robust blocklist here, but we can block known patterns or scripts
    }
    return blocked;
  }

  /**
   * Injects human-like behavior into the page (randomized delays, smooth scrolling).
   */
  public async executeHumanBehavior(page: Page): Promise<void> {
    // 1. Initial idle delay (simulate user looking at the page)
    await page.waitForTimeout(Math.floor(Math.random() * 2000) + 1000);
    
    // 2. Scroll slightly (simulate user orientation)
    try {
      await page.evaluate(() => {
        window.scrollBy({ top: 150 + Math.random() * 100, behavior: "smooth" });
      });
      await page.waitForTimeout(Math.floor(Math.random() * 1000) + 500);
    } catch {
      // Ignore evaluate failures
    }
  }

  /**
   * Simulates human typing speed with randomized delays between keystrokes.
   */
  public async humanType(page: Page, selector: string, text: string): Promise<void> {
    await page.type(selector, text, { delay: Math.floor(Math.random() * 100) + 50 });
  }
}
