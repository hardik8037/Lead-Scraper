export function esc(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function numFmt(v) {
  return Number(v || 0).toLocaleString();
}

export function fmt(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

export function parseList(v) {
  return [...new Set(String(v ?? "").split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean))];
}

export function slugify(v) {
  return String(v ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function getLocations() {
  return window.LEADSCRAPER_LOCATIONS || { countries: [], states: {} };
}

export function buildCronConfig({ preset, time, weekday, customCron, timezone }) {
  const [hh, mm] = String(time || "02:00").split(":");
  let cron = `${Number(mm)} ${Number(hh)} * * *`;
  let summary = `Runs every day at ${time || "02:00"}.`;

  if (preset === "weekdays") {
    cron = `${Number(mm)} ${Number(hh)} * * 1-5`;
    summary = `Runs every weekday at ${time || "02:00"}.`;
  } else if (preset === "weekly") {
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    cron = `${Number(mm)} ${Number(hh)} * * ${weekday}`;
    summary = `Runs every ${dayNames[Number(weekday)] || "Monday"} at ${time || "02:00"}.`;
  } else if (preset === "custom") {
    cron = String(customCron || "").trim();
    summary = cron ? `Custom cron: ${cron}` : "Enter a custom cron expression.";
  }

  return { cron, timezone: String(timezone || "Asia/Kolkata").trim() || "Asia/Kolkata", summary };
}

export function setDownload(filename, text) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename || "leads.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
