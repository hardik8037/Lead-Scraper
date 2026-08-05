import { IEventBus, IBrowserWorker } from "./interfaces";

export interface IBrowserPlugin {
  readonly name: string;
  readonly version: string;
  
  onRegister(eventBus: IEventBus): void;
}

export class PluginManager {
  private plugins: Map<string, IBrowserPlugin> = new Map();

  constructor(private eventBus: IEventBus) {}

  public register(plugin: IBrowserPlugin): void {
    if (this.plugins.has(plugin.name)) {
      console.warn(`[PluginManager] Plugin ${plugin.name} is already registered.`);
      return;
    }
    
    plugin.onRegister(this.eventBus);
    this.plugins.set(plugin.name, plugin);
    console.log(`[PluginManager] Successfully registered plugin: ${plugin.name} v${plugin.version}`);
  }
}

// Example Plugin: Request Interceptor (Ad Blocker)
export class RequestInterceptorPlugin implements IBrowserPlugin {
  public readonly name = "CoreRequestInterceptor";
  public readonly version = "1.0.0";

  public onRegister(eventBus: IEventBus): void {
    eventBus.on("BeforeNavigate", (payload: { worker: IBrowserWorker, url: string }) => {
      // In a real implementation, we would attach a route interceptor to the worker's Page
      // payload.worker.page.route("**/*", route => { ... })
      // Since context/page creation happens at the scraper level in this architecture, 
      // the event bus allows the plugin to react to context creation.
    });
  }
}
