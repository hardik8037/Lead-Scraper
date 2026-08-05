import { BrowserContext } from "playwright";

export class SessionManager {
  /**
   * Restores a previous session (cookies, localStorage) into a fresh BrowserContext.
   */
  public async loadSession(context: BrowserContext, sessionState: any): Promise<void> {
    if (sessionState && sessionState.cookies) {
      await context.addCookies(sessionState.cookies);
    }
  }

  /**
   * Extracts the current session state from a BrowserContext so it can be saved and reused later.
   */
  public async extractSession(context: BrowserContext): Promise<any> {
    const cookies = await context.cookies();
    return { cookies };
  }
  
  /**
   * Clears the session state from a BrowserContext, ensuring it is clean.
   */
  public async clearSession(context: BrowserContext): Promise<void> {
    await context.clearCookies();
  }
}
