import { IEventBus } from "./interfaces";
import { EventEmitter } from "node:events";

export class EventBus implements IEventBus {
  private emitter = new EventEmitter();

  constructor() {
    // Increase limit for high-concurrency systems
    this.emitter.setMaxListeners(100);
  }

  public emit(event: string, payload: any): void {
    try {
      this.emitter.emit(event, payload);
    } catch (e) {
      console.error(`[EventBus] Error emitting event ${event}:`, e);
    }
  }

  public on(event: string, handler: (payload: any) => void): void {
    this.emitter.on(event, handler);
  }
}
