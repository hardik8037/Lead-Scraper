import { CFG } from "../../config";
import { CampaignRequest, SearchRequest } from "../../types";
import { sanitize, sanitizeList } from "../../core/runtime";

function uniq(values: string[]): string[] {
  return [...new Set(values.map(s => s.trim()).filter(Boolean))];
}

export function toCampaignRequest(body: Record<string, unknown>): CampaignRequest | null {
  const categories = uniq([...sanitizeList(body.categories), ...sanitizeList(body.category)]);
  const cities = uniq([...sanitizeList(body.cities), ...sanitizeList(body.city)]);
  const country = sanitize(body.country, 100) || undefined;
  const states = uniq(sanitizeList(body.states)).slice(0, 100);
  const campaignName = sanitize(body.campaignName, 200) || undefined;
  const sources = uniq([...sanitizeList(body.sources), ...sanitizeList(body.source)]);
  if (sources.length === 0) sources.push("google_maps");
  const legacyEnable = body.enableEnrichment === true || body.enableEnrichment === "true";
  const enableEmailEnrichment = body.enableEmailEnrichment === true || body.enableEmailEnrichment === "true" || legacyEnable;
  const enablePhoneEnrichment = body.enablePhoneEnrichment === true || body.enablePhoneEnrichment === "true" || legacyEnable;
  const webhookUrl = sanitize(body.webhookUrl, 500) || null;
  const maxPerSearch = Math.max(10, Math.min(1000, Number(body.maxPerSearch || body.maxPerCity || body.maxResults || CFG.MAX_PER_RUN)));
  const whatsappOnly = body.whatsappOnly === true || body.whatsappOnly === "true";
  const keywordHints: Record<string, string> = {};
  if (body.keywordHints && typeof body.keywordHints === "object") {
    for (const [k, v] of Object.entries(body.keywordHints as Record<string, unknown>).slice(0, 200)) {
      const key = sanitize(k, 80), val = sanitize(v, 300);
      if (key && val && categories.includes(key)) keywordHints[key] = val;
    }
  }
  const aiQualityCheck = body.aiQualityCheck === true || body.aiQualityCheck === "true";

  if (!categories.length || !cities.length) return null;
  return { campaignName, categories, cities, country, states: states.length ? states : undefined, sources, enableEmailEnrichment, enablePhoneEnrichment, webhookUrl, maxPerSearch, whatsappOnly, aiQualityCheck, keywordHints: Object.keys(keywordHints).length ? keywordHints : undefined };
}

export function toSearchRequests(request: CampaignRequest): SearchRequest[] {
  return request.categories.flatMap(category =>
    request.cities.map(city => ({ category, city, maxResults: request.maxPerSearch || CFG.MAX_PER_RUN })),
  );
}

export function requestSearchCount(request: CampaignRequest): number {
  return request.categories.length * request.cities.length;
}

export function campaignQueryLabel(request: CampaignRequest): string {
  if (request.campaignName) return request.campaignName;
  return request.categories.length === 1 && request.cities.length === 1
    ? `${request.categories[0]} in ${request.cities[0]}`
    : `${request.categories.length} categories × ${request.cities.length} cities`;
}

export function exportLabel(request: CampaignRequest): string {
  if (request.campaignName) {
    return request.campaignName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  }
  return request.categories.length === 1 && request.cities.length === 1
    ? `${request.categories[0]}-${request.cities[0]}`
    : `campaign-${request.categories.length}x${request.cities.length}`;
}

export function parseScheduleBody(body: Record<string, unknown>): { name: string; cron: string; timezone: string; request: CampaignRequest } | null {
  const name = sanitize(body.name, 120);
  const cron = sanitize(body.cron, 120);
  const timezone = sanitize(body.timezone, 120) || CFG.DEFAULT_SCHEDULE_TIMEZONE;
  const request = toCampaignRequest(body);

  if (!name || !cron || !request) return null;
  return { name, cron, timezone, request };
}
