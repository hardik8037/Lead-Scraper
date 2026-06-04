import { Express } from "express";
import { strictLimiter } from "../../middleware/rateLimit";
import { authenticate } from "../../middleware/authenticate";
import { requireAuth } from "../../middleware/requireAuth";
import { sanitize } from "../../core/runtime";
import { getCurrentUser, loginUser, logoutAllSessions, logoutUser, refreshUserSession, registerUser } from "./auth.service";

function body(req: unknown): Record<string, unknown> {
  return (req as { body?: Record<string, unknown> }).body ?? {};
}

function parseCredentials(req: unknown): { email: string; password: string } {
  const b = body(req);
  return {
    email: sanitize(b.email, 320).toLowerCase(),
    password: typeof b.password === "string" ? b.password : "",
  };
}

export function registerAuthRoutes(app: Express): void {
  app.post("/api/auth/register", strictLimiter, (req, res) => {
    const { email, password } = parseCredentials(req);
    try {
      const result = registerUser(email, password, req.get("user-agent") || null);
      res.status(201).json(result);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "Registration failed." });
    }
  });

  app.post("/api/auth/login", strictLimiter, (req, res) => {
    const { email, password } = parseCredentials(req);
    try {
      const result = loginUser(email, password, req.get("user-agent") || null);
      res.json(result);
    } catch (error) {
      res.status(401).json({ error: error instanceof Error ? error.message : "Login failed." });
    }
  });

  app.post("/api/auth/refresh", strictLimiter, (req, res) => {
    const refreshToken = typeof body(req).refreshToken === "string" ? String(body(req).refreshToken) : "";
    if (!refreshToken) {
      res.status(400).json({ error: "Refresh token required." });
      return;
    }

    try {
      const result = refreshUserSession(refreshToken, req.get("user-agent") || null);
      res.json(result);
    } catch (error) {
      res.status(401).json({ error: error instanceof Error ? error.message : "Refresh failed." });
    }
  });

  app.post("/api/auth/logout", strictLimiter, (req, res) => {
    const refreshToken = typeof body(req).refreshToken === "string" ? String(body(req).refreshToken) : "";
    if (!refreshToken) {
      res.status(400).json({ error: "Refresh token required." });
      return;
    }

    logoutUser(refreshToken);
    res.json({ ok: true });
  });

  app.post("/api/auth/logout-all", authenticate, requireAuth, (req, res) => {
    logoutAllSessions(req.auth!.userId);
    res.json({ ok: true });
  });

  app.get("/api/auth/me", authenticate, requireAuth, (req, res) => {
    try {
      const user = getCurrentUser(req.auth!.userId);
      res.json({ user });
    } catch (error) {
      res.status(404).json({ error: error instanceof Error ? error.message : "User not found." });
    }
  });
}
