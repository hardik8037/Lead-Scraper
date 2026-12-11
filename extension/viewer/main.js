import { getLocal, removeLocal } from "../shared/storage.js";
import { initTheme, bindThemeButtons } from "../shared/theme.js";

const PAGE_SIZE = 50;

let headers = [];
let allRows = [];
let filteredRows = [];
let rawCsv = "";
let filename = "leads.csv";
let sortCol = -1;
let sortAsc = true;
let quickSort = ""; // "Sort by" menu: "<column>:<1 | -1>"
let currentPage = 1;

const $ = id => document.getElementById(id);

const els = {
  metaText: $("meta-text"),
  searchInput: $("search-input"),
  copyBtn: $("copy-btn"),
  downloadBtn: $("download-btn"),
  kpiTotal: $("kpi-total"),
  kpiShowing: $("kpi-showing"),
  kpiColumns: $("kpi-columns"),
  kpiFile: $("kpi-file"),
  matchPill: $("match-pill"),
  stateMessage: $("state-message"),
  tableWrap: $("table-wrap"),
  tableHead: $("table-head"),
  tableBody: $("table-body"),
  pagination: $("pagination"),
};

const esc = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function parseCsv(text) {
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter(Boolean);
  if (!lines.length) return { headers: [], rows: [] };

  function split(line) {
    const output = [];
    let quoted = false;
    let cell = "";

    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];

      if (char === "\"") {
        if (quoted && line[index + 1] === "\"") {
          cell += "\"";
          index += 1;
        } else {
          quoted = !quoted;
        }
      } else if (char === "," && !quoted) {
        output.push(cell.trim());
        cell = "";
      } else {
        cell += char;
      }
    }

    output.push(cell.trim());
    return output;
  }

  const parsedHeaders = split(lines[0]);
  const rows = lines
    .slice(1)
    .map(line => {
      const cells = split(line);
      const row = {};
      parsedHeaders.forEach((header, index) => {
        row[header] = cells[index] ?? "";
      });
      return row;
    })
    .filter(row => Object.values(row).some(Boolean));

  return { headers: parsedHeaders, rows };
}

function formatCell(column, value) {
  if (!value) return '<span style="color:#94a3b8">-</span>';

  const lower = column.toLowerCase();

  if (lower === "email" && value.includes("@")) {
    return `<span class="email-chip">${esc(value)}</span>`;
  }

  if (lower === "phone" || lower === "mapsphone" || lower === "websitephone") {
    return `<a class="phone-link" href="tel:${esc(value)}">${esc(value)}</a>`;
  }

  if (lower === "website" || lower === "mapsurl" || lower === "sourceurl" || lower === "whatsappurl") {
    const href = value.startsWith("http") ? value : `https://${value}`;
    let label = esc(value.replace(/^https?:\/\//, "").split("/")[0]);
    if (lower === "mapsurl" || lower === "sourceurl") label = "View Link 🌐";
    if (lower === "whatsappurl") label = "WhatsApp Chat 💬";
    return `<a href="${esc(href)}" target="_blank" rel="noreferrer" style="${lower === 'whatsappurl' ? 'color:#22c55e;font-weight:600;' : ''}">${label}</a>`;
  }

  if (lower === "aicheck") {
    if (value === "yes") return '<span style="color:#22c55e;font-weight:600;">✅ Relevant</span>';
    if (value.startsWith("no")) return `<span style="color:#ef4444;font-weight:600;">❌ ${esc(value.replace(/^no:\s*/, ""))}</span>`;
    return '<span style="color:#f59e0b;">❓ Unsure</span>';
  }

  if (lower === "haswhatsapp") {
    return value === "Yes" ? '<span style="color:#22c55e;font-weight:600;">✅ Yes</span>' : '<span style="color:#94a3b8">No</span>';
  }

  if (lower === "emailstatus") {
    if (value === "valid" || value === "verified") return `<span style="color:#22c55e;font-weight:600;">✅ ${esc(value)}</span>`;
    return `<span style="color:#f59e0b;">⚠️ ${esc(value)}</span>`;
  }

  return esc(value);
}

function applySort() {
  if (quickSort) {
    const [column, dir] = quickSort.split(":");
    // Leads without a rating or reviews always go last.
    filteredRows.sort((a, b) => {
      const x = num(a[column]), y = num(b[column]);
      return !x || !y ? (y ? 1 : 0) - (x ? 1 : 0) : (x - y) * Number(dir);
    });
    return;
  }
  if (sortCol < 0) return;

  const column = headers[sortCol];
  filteredRows.sort((left, right) => {
    const leftValue = String(left[column] ?? "").toLowerCase();
    const rightValue = String(right[column] ?? "").toLowerCase();
    const leftNumber = Number(leftValue);
    const rightNumber = Number(rightValue);

    if (!Number.isNaN(leftNumber) && !Number.isNaN(rightNumber)) {
      return sortAsc ? leftNumber - rightNumber : rightNumber - leftNumber;
    }

    return sortAsc ? leftValue.localeCompare(rightValue) : rightValue.localeCompare(leftValue);
  });
}

const filters = { whatsapp: false, phone: false, owner: false, email: false, website: false, linkedin: false, noWebsite: false, noEmail: false, rating: 0, maxRating: 0, reviews: 0, source: "", city: "", ai: "" };
const has = (row, ...cols) => cols.some(c => { const v = String(row[c] ?? "").trim(); return v && v !== "none" && v !== "-"; });
const num = v => { const n = parseFloat(String(v ?? "").replace(/[^0-9.]/g, "")); return Number.isFinite(n) ? n : 0; };

const SOCIAL = /^(https?:\/\/)?([\w-]+\.)*(facebook\.com|fb\.com|instagram\.com|wa\.me|whatsapp\.com|linktr\.ee|youtube\.com|twitter\.com|x\.com|linkedin\.com)(\/|$|\?)/i;
const OPPOSITE = { website: "noWebsite", noWebsite: "website", email: "noEmail", noEmail: "email" };

function rowPasses(row) {
  if (filters.whatsapp && !(row.hasWhatsapp === "Yes" || has(row, "whatsappUrl"))) return false;
  if (filters.phone && !has(row, "phone", "phone2", "mapsPhone", "websitePhone", "linkedinPhone")) return false;
  if (filters.owner && !has(row, "contactName")) return false;
  if (filters.email && !String(row.email || "").includes("@")) return false;
  if (filters.website && !has(row, "website")) return false;
  if (filters.noWebsite && has(row, "website") && !SOCIAL.test(String(row.website).trim())) return false;
  if (filters.noEmail && String(row.email || "").includes("@")) return false;
  if (filters.maxRating && !(num(row.rating) > 0 && num(row.rating) < filters.maxRating)) return false;
  if (filters.linkedin && !(has(row, "linkedinUrl") || /linkedin\.com\/company/.test(row.sourceUrl || ""))) return false;
  if (filters.rating && num(row.rating) < filters.rating) return false;
  if (filters.reviews && num(row.reviews) < filters.reviews) return false;
  if (filters.source && !String(row.source || "").split(" + ").includes(filters.source)) return false;
  if (filters.city && row.city !== filters.city) return false;
  if (filters.ai) {
    const a = String(row.aiCheck || "");
    if (filters.ai === "none" ? a : !a.startsWith(filters.ai)) return false;
  }
  return true;
}

function filtersActive() {
  return Object.entries(filters).some(([, v]) => Boolean(v)) || Boolean(els.searchInput.value.trim());
}

function applyFilter(query = els.searchInput.value) {
  const normalized = query.trim().toLowerCase();
  filteredRows = allRows.filter(row => rowPasses(row) && (!normalized || headers.some(header => String(row[header] ?? "").toLowerCase().includes(normalized))));
  applySort();
  currentPage = 1;
}

function fillSelect(select, values) {
  const counts = new Map();
  values.forEach(v => { if (v) counts.set(v, (counts.get(v) || 0) + 1); });
  const opts = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  select.innerHTML = '<option value="">All</option>' + opts.map(([v, n]) => `<option value="${esc(v)}">${esc(v)} (${n})</option>`).join("");
  select.disabled = opts.length < 2;
}

function setupFilters() {
  const hasCol = c => headers.includes(c);
  // Hide chips for columns this file doesn't have
  const need = { whatsapp: "hasWhatsapp", owner: "contactName", email: "email", website: "website", linkedin: "linkedinUrl", noWebsite: "website", noEmail: "email" };
  document.querySelectorAll("[data-filter]").forEach(cb => {
    const col = need[cb.dataset.filter];
    if (col && !hasCol(col) && !(cb.dataset.filter === "linkedin" && hasCol("sourceUrl"))) cb.closest(".f-chip").style.display = "none";
    cb.addEventListener("change", () => {
      filters[cb.dataset.filter] = cb.checked;
      const other = cb.checked && OPPOSITE[cb.dataset.filter];
      if (other) { filters[other] = false; document.querySelector(`[data-filter="${other}"]`).checked = false; }
      applyFilter(); render();
    });
  });
  fillSelect($("f-source"), allRows.flatMap(r => String(r.source || "").split(" + ").map(s => s.trim())));
  fillSelect($("f-city"), allRows.map(r => r.city));
  if (!allRows.some(r => r.aiCheck)) $("f-ai-wrap").style.display = "none";
  [["f-rating", "rating", Number], ["f-maxrating", "maxRating", Number], ["f-reviews", "reviews", Number], ["f-source", "source", String], ["f-city", "city", String], ["f-ai", "ai", String]].forEach(([id, key, cast]) => {
    $(id).addEventListener("change", e => { filters[key] = cast(e.target.value); applyFilter(); render(); });
  });
  $("f-sort").addEventListener("change", e => { quickSort = e.target.value; sortCol = -1; applyFilter(); render(); });
  $("f-clear").addEventListener("click", () => {
    Object.keys(filters).forEach(k => { filters[k] = typeof filters[k] === "boolean" ? false : typeof filters[k] === "number" ? 0 : ""; });
    document.querySelectorAll("[data-filter]").forEach(cb => { cb.checked = false; });
    quickSort = "";
    ["f-rating", "f-maxrating", "f-sort", "f-reviews", "f-source", "f-city", "f-ai"].forEach(id => { $(id).selectedIndex = 0; });
    els.searchInput.value = "";
    applyFilter(); render();
  });
}

const csvCell = v => { const n = String(v ?? "").replace(/\r?\n/g, " "); return /[",]/.test(n) ? `"${n.replace(/"/g, '""')}"` : n; };
function currentCsv() {
  if (!filtersActive() && !quickSort && sortCol < 0) return rawCsv;
  return [headers.join(","), ...filteredRows.map(r => headers.map(h => csvCell(r[h])).join(","))].join("\n");
}
function currentFilename() {
  return filtersActive() ? filename.replace(/\.csv$/i, "") + `-filtered-${filteredRows.length}.csv` : filename;
}

function buildHead() {
  const row = document.createElement("tr");

  headers.forEach((header, index) => {
    const cell = document.createElement("th");
    const icon = sortCol === index ? (sortAsc ? "↑" : "↓") : "↕";
    cell.innerHTML = `${esc(header)} <span>${icon}</span>`;
    cell.addEventListener("click", () => {
      quickSort = "";
      $("f-sort").value = "";
      if (sortCol === index) sortAsc = !sortAsc;
      else {
        sortCol = index;
        sortAsc = true;
      }

      applySort();
      render();
    });
    row.appendChild(cell);
  });

  els.tableHead.innerHTML = "";
  els.tableHead.appendChild(row);
}

function buildPagination() {
  const pages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  if (pages <= 1) {
    els.pagination.classList.add("hidden");
    return;
  }

  els.pagination.classList.remove("hidden");

  const start = (currentPage - 1) * PAGE_SIZE + 1;
  const end = Math.min(currentPage * PAGE_SIZE, filteredRows.length);
  let html = `<button class="page-btn" data-page="prev" ${currentPage === 1 ? "disabled" : ""}>‹ Prev</button>`;
  const visible = [];

  for (let page = 1; page <= pages; page += 1) {
    if (page === 1 || page === pages || (page >= currentPage - 2 && page <= currentPage + 2)) visible.push(page);
    else if (visible[visible.length - 1] !== "...") visible.push("...");
  }

  visible.forEach(page => {
    html += page === "..."
      ? '<span class="page-info">...</span>'
      : `<button class="page-btn ${page === currentPage ? "active" : ""}" data-page="${page}">${page}</button>`;
  });

  html += `<button class="page-btn" data-page="next" ${currentPage === pages ? "disabled" : ""}>Next ›</button>`;
  html += `<span class="page-info">${start}-${end} of ${filteredRows.length.toLocaleString()}</span>`;
  els.pagination.innerHTML = html;

  els.pagination.querySelectorAll("[data-page]").forEach(button => {
    button.addEventListener("click", () => {
      const page = button.dataset.page;
      if (page === "prev") currentPage -= 1;
      else if (page === "next") currentPage += 1;
      else currentPage = Number(page);
      render();
    });
  });
}

function render() {
  buildHead();

  const start = (currentPage - 1) * PAGE_SIZE;
  const rows = filteredRows.slice(start, start + PAGE_SIZE);

  els.tableBody.innerHTML = rows
    .map(row => `<tr>${headers.map(header => `<td title="${esc(row[header] ?? "")}">${formatCell(header, row[header])}</td>`).join("")}</tr>`)
    .join("");

  els.stateMessage.classList.add("hidden");
  els.tableWrap.classList.remove("hidden");
  els.matchPill.textContent = `${filteredRows.length.toLocaleString()} matches`;
  els.kpiTotal.textContent = allRows.length.toLocaleString();
  els.kpiShowing.textContent = filteredRows.length.toLocaleString();
  els.kpiColumns.textContent = headers.length.toLocaleString();
  els.kpiFile.textContent = filename;
  const active = filtersActive();
  els.downloadBtn.textContent = active ? `Download ${filteredRows.length.toLocaleString()} rows` : "Download CSV";
  els.copyBtn.textContent = active ? `Copy ${filteredRows.length.toLocaleString()} rows` : "Copy CSV";
  buildPagination();
}

function downloadCsv() {
  const blob = new Blob([currentCsv()], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: currentFilename() }).click();
  URL.revokeObjectURL(url);
}

async function copyCsv() {
  try {
    await navigator.clipboard.writeText(currentCsv());
    els.copyBtn.textContent = "Copied";
  } catch {
    els.copyBtn.textContent = "Failed";
  }

  setTimeout(() => {
    els.copyBtn.textContent = filtersActive() ? `Copy ${filteredRows.length.toLocaleString()} rows` : "Copy CSV";
  }, 1500);
}

async function init() {
  await initTheme();
  bindThemeButtons();

  const { viewerData } = await getLocal(["viewerData"]);
  if (!viewerData?.csv) {
    els.stateMessage.textContent = "No data available. Open a completed job from the popup.";
    return;
  }

  rawCsv = viewerData.csv;
  filename = viewerData.filename || "leads.csv";

  const parsed = parseCsv(rawCsv);
  headers = parsed.headers;
  allRows = parsed.rows;
  filteredRows = [...allRows];

  if (!allRows.length) {
    els.stateMessage.textContent = "The CSV is empty.";
    return;
  }

  els.metaText.textContent = `${allRows.length.toLocaleString()} rows loaded • ${filename}`;
  document.title = `Lead Viewer - ${filename}`;
  setupFilters();
  render();
  await removeLocal(["viewerData"]);
}

let searchTimer = null;

els.searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    applyFilter(els.searchInput.value);
    render();
  }, 150);
});

els.copyBtn.addEventListener("click", copyCsv);
els.downloadBtn.addEventListener("click", downloadCsv);

init().catch(error => {
  console.error(error);
  els.stateMessage.textContent = error.message || "Failed to load data.";
});
