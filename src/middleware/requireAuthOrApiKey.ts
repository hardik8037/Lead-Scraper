import { NextFunction, Request, Response } from "express";
import { CFG } from "../config";
import { verifyAccessToken } from "../modules/auth/jwt";

function hasValidApiKey(req: Request): boolean {
  return Boolean(CFG.API_KEY) && req.headers["x-api-key"] === CFG.API_KEY;
}

export function requireAuthOrApiKey(req: Request, res: Response, next: NextFunction): void {
  if (hasValidApiKey(req)) {
    next();
    return;
  }

  const header = req.headers.authorization;
  if (!header) {
    // Allow local dashboard to control jobs if no auth is provided
    if (req.ip === "127.0.0.1" || req.ip === "::1" || req.ip === "::ffff:127.0.0.1") {
      next();
      return;
    }
    res.status(401).json({ error: "Authentication required." });
    return;
  }

  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) {
    res.status(401).json({ error: "Invalid authorization header." });
    return;
  }

  try {
    const payload = verifyAccessToken(token);
    req.auth = {
      userId: payload.sub,
      email: payload.email,
      role: payload.role,
    };
    next();
  } catch (error) {
    res.status(401).json({ error: error instanceof Error ? error.message : "Unauthorized." });
  }
}
