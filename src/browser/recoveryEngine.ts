import { IBrowserPool, IBrowserWorker, ErrorCategory } from "./interfaces";

export class RecoveryEngine {
  constructor(private pool: IBrowserPool) {}

  /**
   * Called when a browser worker disconnects or crashes unexpectedly.
   */
  public handleWorkerCrash(worker: IBrowserWorker, errorCategory: ErrorCategory) {
    console.error(`[RecoveryEngine] Worker ${worker.id} crashed with category ${errorCategory}.`);
    
    // 1. Force state to FAILED
    (worker as any).state = "FAILED"; 
    
    // 2. Safely close if possible
    try {
      worker.retire();
    } catch {}

    // 3. Notify the pool to launch a replacement worker
    // The pool will handle proxy assignment for the replacement automatically
    (this.pool as any).launchNewWorker();
  }
}
