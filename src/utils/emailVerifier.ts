import { resolveMx } from "node:dns/promises";

const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "tempmail.com", "guerrillamail.com", "10minutemail.com",
  "trashmail.com", "sharklasers.com", "getairmail.com", "throwawaymail.com",
  "yopmail.com", "dispostable.com", "temp-mail.org", "fakeinbox.com",
]);

export async function verifyEmailDeliverability(email: string): Promise<{ status: "valid" | "risky" | "invalid"; reason?: string }> {
  if (!email || typeof email !== "string") {
    return { status: "invalid", reason: "Empty email" };
  }

  const parts = email.trim().toLowerCase().split("@");
  if (parts.length !== 2) {
    return { status: "invalid", reason: "Invalid syntax" };
  }

  const [local, domain] = parts;
  if (!local || !domain || domain.length < 3 || !domain.includes(".")) {
    return { status: "invalid", reason: "Invalid domain structure" };
  }

  // Check disposable email blacklist
  if (DISPOSABLE_DOMAINS.has(domain)) {
    return { status: "invalid", reason: "Disposable temp email" };
  }

  // Perform DNS MX record lookup
  try {
    const mxRecords = await resolveMx(domain);
    if (Array.isArray(mxRecords) && mxRecords.length > 0) {
      return { status: "valid" };
    } else {
      return { status: "invalid", reason: "No active MX records" };
    }
  } catch {
    // If MX lookup times out or fails, mark as risky
    return { status: "risky", reason: "MX lookup unverified" };
  }
}
