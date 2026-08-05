import { IBrowserPool } from "./interfaces";

export class ShutdownManager {
  private isShuttingDown = false;

  constructor(private pool: IBrowserPool) {}

  public registerHandlers(): void {
    const shutdown = async (signal: string) => {
      if (this.isShuttingDown) return;
      this.isShuttingDown = true;
      
      console.log(`\n[ShutdownManager] Received ${signal}. Draining queues and gracefully shutting down browsers...`);
      
      try {
        await this.pool.closeAll();
        console.log("[ShutdownManager] All browsers safely closed. Exiting.");
        process.exit(0);
      } catch (err) {
        console.error("[ShutdownManager] Error during shutdown:", err);
        process.exit(1);
      }
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  }
}
