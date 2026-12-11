import { AsyncLocalStorage } from "node:async_hooks";
import { parsePhoneNumberFromString, findPhoneNumbersInText, type CountryCode, type PhoneNumber } from "libphonenumber-js/max";

/**
 * Phone handling for every country (libphonenumber-js, Google's phone metadata).
 * The job's country is set once with runWithCountry(); every helper below uses it when no
 * country is passed, so scrapers do not need to thread it through. Default: India.
 * Numbers are stored as E.164 digits without "+", e.g. 919876543210, 442079460958.
 */

const countryStore = new AsyncLocalStorage<string>();

export function normalizeIso(iso?: string): string {
  const u = (iso || "").trim().toUpperCase();
  if (u === "UK") return "GB";
  return /^[A-Z]{2}$/.test(u) ? u : "IN";
}

export function runWithCountry<T>(iso: string | undefined, fn: () => T): T {
  return countryStore.run(normalizeIso(iso), fn);
}

export function currentCountry(): string {
  return countryStore.getStore() || "IN";
}

function parse(raw: string, iso: string): PhoneNumber | null {
  const s = (raw || "").trim();
  if (!s) return null;
  const p = parsePhoneNumberFromString(s, iso as CountryCode);
  if (p && p.isValid()) return p;
  // Already-stored digits with country code but no "+" (e.g. 919876543210).
  const digits = s.replace(/\D/g, "");
  if (!s.startsWith("+") && digits.length >= 11 && digits.length <= 15) {
    const q = parsePhoneNumberFromString("+" + digits);
    if (q && q.isValid()) return q;
  }
  return null;
}

/** Normalises to E.164 digits (no "+"). Returns "" when the text is not a valid number for that country. */
export function formatPhoneNumber(v: string, countryIso?: string): string {
  if (!v) return "";
  let raw = String(v).trim();
  // Several numbers in one string: prefer a non-toll-free one.
  const parts = raw.split(/[\/\\|;,]|\s+or\s+/i).map(s => s.trim()).filter(Boolean);
  if (parts.length > 1) raw = parts.find(c => !/\b(1800|800|888|877|866)\b/.test(c)) || parts[0];
  raw = raw.replace(/(?:ext\.?|extension|x\.?)\s*\d+$/i, "").trim();
  const p = parse(raw, normalizeIso(countryIso || currentCountry()));
  return p ? p.number.slice(1) : "";
}

/** Strict check on E.164 digits: valid for its country, and not a date, ID, repeated or sequential run. */
export function isValidPhone(digits: string, _countryIso?: string): boolean {
  const d = (digits || "").replace(/\D/g, "");
  if (!d) return false;
  const p = parsePhoneNumberFromString("+" + d);
  if (!p || !p.isValid()) return false;
  const nat = String(p.nationalNumber);
  if (/^(\d)\1+$/.test(nat) || /(\d)\1{6,}/.test(nat)) return false;
  if (/0123456789|1234567890|9876543210|123456789/.test(nat)) return false;
  if (p.country === "IN" && /^(19|20)\d{2}(0[1-9]|1[0-2])/.test(nat)) return false;
  return true;
}

/** Normalise + validate. Returns "" when the text is not a believable phone number. */
export function cleanPhone(raw: string, countryIso?: string): string {
  const f = formatPhoneNumber(raw, countryIso);
  return f && isValidPhone(f) ? f : "";
}

export type PhoneKind = "mobile" | "landline" | "tollfree" | "unknown";

/** Mobile / landline / toll-free for any country. US/CA numbers can't be told apart, so they count as mobile. */
export function phoneKind(digits: string): PhoneKind {
  const d = (digits || "").replace(/\D/g, "");
  const p = d ? parsePhoneNumberFromString("+" + d) : undefined;
  if (!p) return "unknown";
  switch (p.getType()) {
    case "MOBILE":
    case "FIXED_LINE_OR_MOBILE":
    case "PERSONAL_NUMBER":
      return "mobile";
    case "FIXED_LINE":
    case "VOIP":
      return "landline";
    case "TOLL_FREE":
    case "SHARED_COST":
    case "PREMIUM_RATE":
    case "UAN":
      return "tollfree";
    default:
      return "unknown";
  }
}

/** True for numbers that can have WhatsApp (mobile lines). */
export function canHaveWhatsapp(digits: string): boolean {
  return phoneKind(digits) === "mobile";
}

/** All valid numbers in free text, with their position, for the job's country. */
export function findPhonesInText(text: string, countryIso?: string): Array<{ number: string; index: number; length: number }> {
  if (!text) return [];
  const iso = normalizeIso(countryIso || currentCountry()) as CountryCode;
  const out: Array<{ number: string; index: number; length: number }> = [];
  try {
    for (const m of findPhoneNumbersInText(text.slice(0, 200000), iso)) {
      const n = m.number.number.slice(1);
      if (isValidPhone(n)) out.push({ number: n, index: m.startsAt, length: m.endsAt - m.startsAt });
    }
  } catch { /* malformed text */ }
  return out;
}
