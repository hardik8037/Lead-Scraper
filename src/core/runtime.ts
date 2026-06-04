import { CFG } from "../config";

export const PORT = CFG.PORT;

export function sanitize(v: unknown, max = 300): string {
  if (typeof v !== "string") return "";
  return v.replace(/<[^>]*>/g, "").replace(/[<>"'`;]/g, "").trim().slice(0, max);
}

export function sanitizeList(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(x => sanitizeList(x));
  return sanitize(v).split(/[\r\n,]+/).map(e => e.trim()).filter(Boolean);
}

export function buildBaseUrl(protocol: string, host: string | undefined): string {
  return `${protocol}://${host}`;
}
