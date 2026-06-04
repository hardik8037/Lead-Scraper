export const state = {
  auth: {
    accessToken: "",
    refreshToken: "",
    user: null,
  },
  health: {
    ok: false,
    sqlite: false,
    scheduler: false,
    proxyPoolSize: 0,
    maxCampaignSearches: 250,
  },
  currentStateCities: [],
  selectedCities: new Set(),
  jobs: [],
  jobDetail: null,
  jobErrors: [],
  activeJobId: "",
  schedules: [],
  dedup: { seenUrlCount: 0 },
  ui: {
    activeTab: "campaign",
    errOpen: false,
    authBusy: false,
    appBusy: false,
  },
  pollTimer: null,
};
