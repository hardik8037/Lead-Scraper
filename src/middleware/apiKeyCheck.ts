import { NextFunction, Request, Response } from "express";
import { CFG } from "../config";

export function apiKeyCheck(req: Request, res: Response, next: NextFunction): void {
  if (!CFG.API_KEY) {
    next();
    return;
  }

  if (req.headers["x-api-key"] !== CFG.API_KEY) {
    res.status(401).json({ error: "Unauthorized." });
    return;
  }

  next();
}
