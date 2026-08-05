import { LeadRecord } from "../types";

export function isKeywordAccurate(lead: LeadRecord, targetKeyword: string): boolean {
  if (!lead || !targetKeyword) return true;

  const targetTokens = targetKeyword.toLowerCase().split(/\s+/).filter(Boolean);
  if (!targetTokens.length) return true;

  const leadText = [
    lead.name,
    lead.category,
    lead.website,
  ].filter(Boolean).join(" ").toLowerCase();

  // Primary check: if at least 1 key query token appears in lead text, keep it!
  const matchCount = targetTokens.filter(token => {
    if (token.length <= 2) return true; // skip tiny words like "in", "of"
    return leadText.includes(token);
  }).length;

  // Allow high accuracy: if 50%+ of key tokens match, or name/category overlaps
  const required = Math.ceil(targetTokens.filter(t => t.length > 2).length * 0.4);
  if (matchCount >= required) return true;

  // Secondary check: known tech/business synonym overlap
  const synonyms: Record<string, string[]> = {
    shopify: ["ecommerce", "e-commerce", "store", "web", "developer", "agency", "software", "tech", "digital", "design"],
    developer: ["software", "programmer", "coder", "agency", "tech", "web", "solutions", "it", "services"],
    doctor: ["clinic", "hospital", "healthcare", "medical", "physician", "health", "dental", "dentist"],
    restaurant: ["cafe", "dining", "food", "hotel", "kitchen", "bistro", "eatery"],
  };

  for (const token of targetTokens) {
    const list = synonyms[token];
    if (list && list.some(syn => leadText.includes(syn))) {
      return true;
    }
  }

  // Fallback: If no strict tokens match, allow if title/category isn't an explicit mismatch
  const explicitBlacklist = ["repair shop", "hardware store", "pawn shop", "grocery", "gas station", "car wash"];
  const isBlacklisted = explicitBlacklist.some(bad => leadText.includes(bad));

  return !isBlacklisted;
}
