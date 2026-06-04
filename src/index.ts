import "dotenv/config";
import { createApp } from "./app/createApp";
import { bootstrapBackgroundProcesses } from "./app/schedulerBootstrap";
import { PORT } from "./core/runtime";

export function startServer(): void {
  bootstrapBackgroundProcesses();

  const app = createApp();
  app.listen(PORT, "127.0.0.1", () => {
    console.log(`Server at http://127.0.0.1:${PORT}`);
  });
}
