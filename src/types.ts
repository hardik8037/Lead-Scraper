export type SearchRequest = {
  category: string;
  city: string;
  maxResults: number;
};

export type CampaignRequest = {
  campaignName?: string;
  categories: string[];
  cities: string[];
  country?: string;
  /** State codes picked in the dashboard (used to refill the form on Re-run) */
  states?: string[];
  sources?: string[];
  enableEmailEnrichment: boolean;
  enablePhoneEnrichment: boolean;
  webhookUrl?: string | null;
  maxPerSearch?: number;
  whatsappOnly?: boolean;
  /** Ask AI to drop leads that are not the searched business type (needs NVIDIA_API_KEY) */
  aiQualityCheck?: boolean;
  /** English meaning of AI-suggested / local-language keywords, used by the relevance filter */
  keywordHints?: Record<string, string>;
};

export type SearchStage =
  | "queued"
  | "collecting-results"
  | "extracting-details"
  | "enriching"
  | "saving-export"
  | "completed"
  | "failed"
  | "paused";

export type SearchRunProgress = {
  stage: SearchStage;
  message: string;
  totalPlaces: number;
  processedPlaces: number;
  rowsCollected: number;
  totalRuns?: number;
  processedRuns?: number;
  currentQuery?: string;
  enrichedCount?: number;
  remainingSearches?: number;
  /** Time the job actually spent running (paused time excluded), ms */
  activeMs?: number;
  activeAt?: string;
  latestRows?: LeadRecord[];
};

export type JobErrorEntry = {
  time: string;
  message: string;
  url?: string;
};

export type LeadRecord = {
  name: string;
  category: string;
  address: string;
  phone: string;
  mapsPhone: string;
  websitePhone: string;
  website: string;
  email: string;
  emailStatus?: string;
  contactName?: string;
  contactTitle?: string;
  hasWhatsapp?: string;
  whatsappUrl?: string;
  rating: string;
  reviews: string;
  mapsUrl: string;
  sourceUrl?: string;
  city: string;
  source: string;
  industry?: string;
  companySize?: string;
  linkedinPhone?: string;
  linkedinUrl?: string;
  /** AI quality check: "yes", "unsure" or "no: <reason>" */
  aiCheck?: string;
  /** Directory lead: the website was proven to belong to this business (internal) */
  siteVerified?: boolean;
  phone2?: string;
  /** internal, used to rank phones; not exported to CSV */
  websitePhone2?: string;
  ownerPhone?: string;
  otherPhones?: string;
  about?: string;
  scrapedAt: string;
};

export type ExportInfo = {
  fileBaseName: string;
  csvPath: string;
  jsonPath: string;
};

export type ScrapeJobStatus = "queued" | "running" | "paused" | "completed" | "failed";

export type ScrapeJobResult = {
  query: string;
  count: number;
  skippedDuplicates: number;
  enrichedCount: number;
  rows: LeadRecord[];
  csv: string;
  downloadName: string;
  runs: Array<{
    query: string;
    count: number;
    status: "completed" | "failed";
    error: string | null;
  }>;
  files: { csvUrl: string; jsonUrl: string };
  fullCsv?: string;
  fullDownloadName?: string;
  fullCount?: number;
  fullFiles?: { csvUrl: string; jsonUrl: string };
};

export type PausedJobState = {
  jobId: string;
  request: CampaignRequest;
  query: string;
  createdAt: string;
  completedRuns: ScrapeJobResult["runs"];
  collectedRows: LeadRecord[];
  remainingSearches: SearchRequest[];
  pausedAt: string;
  enrichmentIndex?: number;
};

export type ScrapeJob = {
  id: string;
  ownerUserId: string | null;
  status: ScrapeJobStatus;
  request: CampaignRequest;
  query: string;
  createdAt: string;
  updatedAt: string;
  progress: SearchRunProgress;
  result: ScrapeJobResult | null;
  errorLog: JobErrorEntry[];
  error: string | null;
};

export type ScrapeJobListItem = {
  id: string;
  status: ScrapeJobStatus;
  query: string;
  createdAt: string;
  updatedAt: string;
  progress: SearchRunProgress;
  request?: CampaignRequest;
  result?: Omit<ScrapeJobResult, 'rows'> & { rows: never[] } | null;
  errorLog?: JobErrorEntry[];
  count: number;
  skippedDuplicates: number;
  enrichedCount: number;
  errorCount: number;
  downloadName: string | null;
  csvUrl: string | null;
  fullDownloadName: string | null;
  fullCsvUrl: string | null;
  error: string | null;
};

export type ScheduleRecord = {
  id: string;
  ownerUserId: string | null;
  name: string;
  cron: string;
  timezone: string;
  request: CampaignRequest;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
};
