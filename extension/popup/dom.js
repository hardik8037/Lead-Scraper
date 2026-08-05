const ids = [
  "server-badge","user-badge","login-shell","product-shell","auth-alert","workspace-alert","auth-form","auth-email","auth-password","auth-login-btn","auth-register-btn","auth-refresh-btn","auth-logout-btn",
  "hs-sqlite","hs-scheduler","hs-proxies","hs-max-searches",
  "refresh-all-btn","sum-total-leads","sum-seen-urls","sum-schedules","sum-user-email",
  "category","sel-country","sel-state","city-picker-card","city-filter","city-checklist","city-mode-label","pick-top25-btn","pick-all-btn","pick-clear-btn","enable-email-enrichment","enable-phone-enrichment","webhook-url","test-webhook-btn","source-select","enable-schedule","schedule-box","schedule-name","schedule-preset","schedule-timezone","schedule-time","schedule-weekday","weekday-wrap","custom-cron-wrap","schedule-cron","cron-preview","search-plan","search-plan-badge","run-btn","save-schedule-btn","refresh-jobs-btn","job-empty","job-card","jc-title","jc-message","jc-badge","jc-progress","progress-fill","progress-label","progress-pct","s-rows","s-emails","s-dupes","s-errors","pause-btn","resume-btn","view-btn","dl-btn","job-errors-box","err-toggle-btn","err-log-panel","history-list","refresh-schedules-btn","schedule-list","refresh-dedup-btn","dedup-count","clear-dedup-btn","export-state","data-open-viewer-btn","data-download-btn"
];

export const el = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));
export const tabButtons = () => Array.from(document.querySelectorAll('.tab-btn'));
export const panels = () => Array.from(document.querySelectorAll('.panel'));
