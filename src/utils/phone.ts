const COUNTRY_DIALING_CODES: Record<string, string> = {
  IN: "91", US: "1", CA: "1", GB: "44", UK: "44", AU: "61", AE: "971", DE: "49", FR: "33",
  JP: "81", BR: "55", MX: "52", ES: "34", IT: "39", SG: "65", MY: "60", ZA: "27", NZ: "64",
  NL: "31", SE: "46", NO: "47", CH: "41", AT: "43", BE: "32", IE: "353", PH: "63", TH: "66",
  ID: "62", VN: "84", SA: "966", QA: "974", KW: "965", OM: "968", BH: "973", KR: "82", HK: "852",
  TW: "886", PK: "92", BD: "880", LK: "94", NP: "977", NG: "234", EG: "20", AR: "54", CL: "56",
  CO: "57", PE: "51", TR: "90", IL: "972", RU: "7", UA: "380", PL: "48", CZ: "420", HU: "36",
};

export function formatPhoneNumber(v: string, countryIso?: string): string {
  if (!v) return "";
  let raw = String(v).trim();

  // 1. Handle multi-number strings (e.g. "+91 98273 29373 / 98765 43210" or "1800-123-4567 or +91 98273 29373")
  const candidates = raw.split(/[\/\\|;,]|\s+or\s+/i).map(s => s.trim()).filter(Boolean);
  if (candidates.length > 1) {
    // Select non-tollfree candidate if available
    const nonTollFree = candidates.find(c => !/\b(1800|800|888|877|866)\b/i.test(c));
    raw = nonTollFree || candidates[0];
  }

  // 2. Strip extension noise (e.g., "ext 104", "x22", "extension 55", "ext. 12")
  raw = raw.replace(/(?:ext\.?|extension|x\.?)\s*\d+/gi, "").trim();

  let digits = raw.replace(/\D/g, "");
  if (!digits) return "";

  // 3. If number starts with +, it already includes country code! Just return clean digits!
  if (raw.startsWith("+")) {
    return digits;
  }

  // Resolve country dialing code
  const code = (countryIso && COUNTRY_DIALING_CODES[countryIso.toUpperCase()]) || "91";

  // Handle leading 0 (e.g. 020 7946 0912 -> 442079460912 or 09827329373 -> 919827329373)
  if (digits.startsWith("0")) {
    digits = code + digits.slice(1);
  }
  // Handle 10-digit number without country code
  else if (digits.length === 10 && !digits.startsWith(code)) {
    digits = code + digits;
  }

  return digits;
}
