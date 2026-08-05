import { Request, Response, NextFunction } from "express";

export function makeLimiter(maxReq: number, windowMs: number) {
  const map = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip ?? "local";
    if (ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1" || ip === "local" || req.path === "/api/health") {
      next();
      return;
    }

    const now = Date.now();
    const hits = (map.get(ip) ?? []).filter(t => now - t < windowMs);
    hits.push(now);
    map.set(ip, hits);

    if (hits.length > maxReq) {
      res.status(429).json({ error: "Too many requests." });
      return;
    }

    next();
  };
}

export const strictLimiter = makeLimiter(100, 60_000);
export const generalLimiter = makeLimiter(5000, 60_000);
