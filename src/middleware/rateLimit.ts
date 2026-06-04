import { NextFunction, Request, Response } from "express";

export function makeLimiter(maxReq: number, windowMs: number) {
  const map = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip ?? "local";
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

export const strictLimiter = makeLimiter(10, 60_000);
export const generalLimiter = makeLimiter(90, 60_000);
