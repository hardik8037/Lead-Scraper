import cors from "cors";
import express from "express";
import { securityHeaders } from "../middleware/securityHeaders";
import { generalLimiter } from "../middleware/rateLimit";
import { registerRoutes } from "./registerRoutes";

export function createApp() {
  const app = express();

  app.use(securityHeaders);
  app.use(cors({ origin: true, credentials: false }));
  app.use(express.json({ limit: "500kb" }));
  app.use(generalLimiter);

  registerRoutes(app);
  return app;
}
