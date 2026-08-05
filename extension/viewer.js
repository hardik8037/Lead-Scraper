/* extension/viewer.js
   Reads CSV data from chrome.storage.local (key = "viewerData"),
   renders a sortable / searchable / paginated table.
*/
"use strict";

const PAGE_SIZE = 50;

let allRows     = [];
let filtered    = [];
let sortCol     = -1;
let sortAsc     = true;
let currentPage = 1;
let headers     = [];
let rawCsv      = "";
let filename    = "leads.csv";

// ── DOM refs ──────────────────────────────────────────────────────────────────
const metaText   = document.getElementById("meta-text");
const matchCount = document.getElementById("match-count");
const searchEl   = document.getElementById("search");
const copyBtn    = document.getElementById("copy-btn");
const dlBtn      = document.getElementById("dl-btn");
const statMsg    = document.getElementById("state-msg");
const table      = document.getElementById("data-table");
const thead      = document.getElementById("thead");
const tbody      = document.getElementById("tbody");
const pagination = document.getElementById("pagination");

// ── CSV parser (handles quoted fields) ────────────────────────────────────────
function parseCsv(text) {
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter(Boolean);
  if (!lines.length) return { headers: [], rows: [] };

  function splitLine(line) {
    const result = [];
    let inQuote  = false;
    let cell     = "";
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuote && line[i + 1] === '"') { cell += '"'; i++; }
        else                                 { inQuote = !inQuote; }
      } else if (ch === "," && !inQuote) {
        result.push(cell.trim());
        cell = "";
      } else {
        cell += ch;
      }
    }
    result.push(cell.trim());
    return result;
  }

  const hs   = splitLine(lines[0]);
  const rows = lines.slice(1).map(l => {
    const cells = splitLine(l);
    const obj   = {};
    hs.forEach((h, i) => { obj[h] = cells[i] ?? ""; });
    return obj;
  }).filter(r => Object.values(r).some(v => v));

  return { headers: hs, rows };
}

// ── Escape HTML ───────────────────────────────────────────────────────────────
function esc(v) {
  return String(v ?? "")
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;");
}

// ── Format a cell based on column name ────────────────────────────────────────
function formatCell(col, val) {
  if (!val) return `<span style="color:#9ca3af">—</span>`;

  const lower = col.toLowerCase();

  if (lower === "email" && val.includes("@"))
    return `<span class="email-chip">${esc(val)}</span>`;

  if (lower === "phone" || lower === "mapsphone" || lower === "websitephone")
    return `<a class="phone-link" href="tel:${esc(val)}">${esc(val)}</a>`;

  if (lower === "website" || lower === "mapsurl" || lower === "sourceurl" || lower === "whatsappurl") {
    const href = val.startsWith("http") ? val : `https://${val}`;
    let label = esc(val.replace(/^https?:\/\//, "").split("/")[0]);
    if (lower === "mapsurl" || lower === "sourceurl") label = "View Link 🌐";
    if (lower === "whatsappurl") label = "WhatsApp Chat 💬";
    return `<a href="${esc(href)}" target="_blank" rel="noreferrer" style="${lower === 'whatsappurl' ? 'color:#22c55e;font-weight:600;' : ''}">${label}</a>`;
  }

  if (lower === "haswhatsapp") {
    return val === "Yes" ? '<span style="color:#22c55e;font-weight:600;">✅ Yes</span>' : '<span style="color:#94a3b8">No</span>';
  }

  if (lower === "emailstatus") {
    if (val === "valid" || val === "verified") return `<span style="color:#22c55e;font-weight:600;">✅ ${esc(val)}</span>`;
    return `<span style="color:#f59e0b;">⚠️ ${esc(val)}</span>`;
  }

  if (lower === "rating" && val) {
    return `<span class="rating-star">★</span> ${esc(val)}`;
  }

  if (lower === "reviews" && val)
    return `<span style="color:#6b7280">${esc(val)} reviews</span>`;

  if (lower === "scrapedat") {
    const d = new Date(val);
    return isNaN(d) ? esc(val) : esc(d.toLocaleDateString() + " " + d.toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit"}));
  }

  return esc(val);
}

// ── Build table header ────────────────────────────────────────────────────────
function buildHeader() {
  const row = document.createElement("tr");
  headers.forEach((h, i) => {
    const th = document.createElement("th");
    const isSorted = sortCol === i;
    th.className = isSorted ? "sorted" : "";
    th.innerHTML = `${esc(h.toUpperCase())} <span class="sort-icon">${isSorted ? (sortAsc ? "↑" : "↓") : "↕"}</span>`;
    th.addEventListener("click", () => {
      if (sortCol === i) sortAsc = !sortAsc;
      else              { sortCol = i; sortAsc = true; }
      applySort();
      render();
    });
    row.appendChild(th);
  });
  thead.innerHTML = "";
  thead.appendChild(row);
}

// ── Sort ──────────────────────────────────────────────────────────────────────
function applySort() {
  if (sortCol < 0) return;
  const col = headers[sortCol];
  filtered.sort((a, b) => {
    const av = (a[col] ?? "").toString().toLowerCase();
    const bv = (b[col] ?? "").toString().toLowerCase();
    const n1 = parseFloat(av), n2 = parseFloat(bv);
    if (!isNaN(n1) && !isNaN(n2)) return sortAsc ? n1 - n2 : n2 - n1;
    return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
  });
}

// ── Filter ────────────────────────────────────────────────────────────────────
function applyFilter(query) {
  if (!query.trim()) {
    filtered = [...allRows];
  } else {
    const q = query.toLowerCase();
    filtered = allRows.filter(row =>
      headers.some(h => (row[h] ?? "").toString().toLowerCase().includes(q))
    );
  }
  applySort();
  currentPage = 1;
}

// ── Pagination ────────────────────────────────────────────────────────────────
function buildPagination() {
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (totalPages <= 1) { pagination.hidden = true; return; }

  pagination.hidden = false;
  const start = (currentPage - 1) * PAGE_SIZE + 1;
  const end   = Math.min(currentPage * PAGE_SIZE, filtered.length);

  let html = `<button class="page-btn" id="pg-prev" ${currentPage <= 1 ? "disabled" : ""}>‹ Prev</button>`;

  // Show page numbers (max 7 visible)
  const delta  = 2;
  const pages  = [];
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= currentPage - delta && i <= currentPage + delta)) {
      pages.push(i);
    } else if (pages[pages.length - 1] !== "…") {
      pages.push("…");
    }
  }

  pages.forEach(p => {
    if (p === "…") {
      html += `<span style="padding:0 4px;color:#9ca3af">…</span>`;
    } else {
      html += `<button class="page-btn ${p === currentPage ? "active" : ""}" data-page="${p}">${p}</button>`;
    }
  });

  html += `<button class="page-btn" id="pg-next" ${currentPage >= totalPages ? "disabled" : ""}>Next ›</button>`;
  html += `<span class="page-info">${start}–${end} of ${filtered.length.toLocaleString()}</span>`;
  pagination.innerHTML = html;

  document.getElementById("pg-prev")?.addEventListener("click", () => { if (currentPage > 1) { currentPage--; render(); } });
  document.getElementById("pg-next")?.addEventListener("click", () => { if (currentPage < totalPages) { currentPage++; render(); } });
  pagination.querySelectorAll("[data-page]").forEach(btn => {
    btn.addEventListener("click", () => { currentPage = Number(btn.dataset.page); render(); });
  });
}

// ── Render table body ─────────────────────────────────────────────────────────
function render() {
  buildHeader();
  const start = (currentPage - 1) * PAGE_SIZE;
  const slice = filtered.slice(start, start + PAGE_SIZE);

  tbody.innerHTML = slice.map(row => `
    <tr>${headers.map(h => `<td title="${esc(row[h] ?? "")}">${formatCell(h, row[h])}</td>`).join("")}</tr>
  `).join("");

  table.hidden    = false;
  statMsg.hidden  = true;
  matchCount.textContent = `${filtered.length.toLocaleString()} of ${allRows.length.toLocaleString()} rows`;

  buildPagination();
}

// ── Download ──────────────────────────────────────────────────────────────────
function download() {
  const blob = new Blob([rawCsv], { type: "text/csv;charset=utf-8" });
  const url  = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: filename }).click();
  URL.revokeObjectURL(url);
}

// ── Copy CSV ──────────────────────────────────────────────────────────────────
function copyCsv() {
  navigator.clipboard.writeText(rawCsv).then(() => {
    copyBtn.textContent = "Copied!";
    setTimeout(() => { copyBtn.textContent = "Copy CSV"; }, 2000);
  }).catch(() => {
    copyBtn.textContent = "Failed";
    setTimeout(() => { copyBtn.textContent = "Copy CSV"; }, 2000);
  });
}

// ── Init ──────────────────────────────────────────────────────────────────────
async function init() {
  try {
    // Read CSV from chrome.storage.local (written by popup.js before tab open)
    const data = await new Promise((resolve, reject) => {
      chrome.storage.local.get("viewerData", result => {
        if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
        else resolve(result.viewerData || null);
      });
    });

    if (!data || !data.csv) {
      statMsg.textContent = "No data to display. Open a completed job from the popup.";
      statMsg.hidden      = false;
      return;
    }

    rawCsv   = data.csv;
    filename = data.filename || "leads.csv";

    const { headers: hs, rows } = parseCsv(rawCsv);
    headers = hs;
    allRows = rows;
    filtered = [...allRows];

    if (!allRows.length) {
      statMsg.textContent = "CSV is empty.";
      return;
    }

    metaText.textContent = `${allRows.length.toLocaleString()} leads · ${filename}`;
    document.title       = `Lead Viewer — ${filename}`;

    render();

    // Clear the stored data after loading (keep storage clean)
    chrome.storage.local.remove("viewerData");

  } catch (err) {
    statMsg.textContent = `Error loading data: ${err.message || err}`;
  }
}

// ── Events ────────────────────────────────────────────────────────────────────
let searchTimer = null;
searchEl.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { applyFilter(searchEl.value); render(); }, 250);
});

dlBtn.addEventListener("click",   download);
copyBtn.addEventListener("click", copyCsv);

init();
