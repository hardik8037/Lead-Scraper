import { pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";
import { CFG } from "../../config";

const DIGEST = "sha512";
const KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = pbkdf2Sync(password, salt, CFG.PASSWORD_HASH_ITERATIONS, KEYLEN, DIGEST).toString("hex");
  return ["pbkdf2", String(CFG.PASSWORD_HASH_ITERATIONS), salt, derived].join("$");
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [scheme, rawIterations, salt, expectedHex] = storedHash.split("$");
  if (scheme !== "pbkdf2" || !rawIterations || !salt || !expectedHex) return false;

  const iterations = Number(rawIterations);
  if (!Number.isFinite(iterations) || iterations <= 0) return false;

  const derived = pbkdf2Sync(password, salt, iterations, KEYLEN, DIGEST);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}
