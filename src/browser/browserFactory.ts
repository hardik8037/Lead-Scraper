import { chromium, Browser } from "playwright";
import { IBrowserFactory, ProxyConfig } from "./interfaces";
import { BrowserPoolConfig } from "./config";

export class BrowserFactory implements IBrowserFactory {
  constructor(private config: BrowserPoolConfig) {}

  public async launch(proxy?: ProxyConfig): Promise<Browser> {
    const launchOptions: any = {
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--disable-notifications",
        "--disable-blink-features=AutomationControlled"
      ]
    };

    if (proxy) {
      launchOptions.proxy = {
        server: proxy.server,
        username: proxy.username,
        password: proxy.password
      };
    }

    try {
      // Future-proofing: engine choice (chromium, firefox, webkit)
      if (this.config.engine === "chromium") {
        return await chromium.launch(launchOptions);
      }
      throw new Error(`Unsupported engine: ${this.config.engine}`);
    } catch (error: any) {
      throw new Error(`Failed to launch browser: ${error.message}`);
    }
  }
}
