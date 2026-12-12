// One-off: ranks cities of every country/state by population (all-the-cities, GeoNames data)
// and writes src/data/topCities.json: { "US_NY": ["New York City", ...], "US_": [...country top] }.
// Names use country-state-city spelling so they match the dashboard city list.
// Run: node scripts/buildTopCities.js
const fs = require("fs");
const path = require("path");
const pops = require("all-the-cities");
const { State, City, Country } = require("country-state-city");

const norm = s => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/^(city of|saint|st\.?)\s+/, "").replace(/[^a-z0-9]/g, "");
const key = n => norm(n).replace(/shi$/, "");
const index = new Map();
for (const p of pops) {
  const [lon, lat] = p.loc.coordinates;
  for (const n of new Set([p.name, ...(p.altName ? String(p.altName).split(",") : [])].map(norm))) {
    if (!n) continue;
    const k = `${p.country}|${n}`;
    if (!index.has(k)) index.set(k, []);
    index.get(k).push({ pop: p.population || 0, lat, lon });
  }
}

function population(cc, city) {
  const list = index.get(`${cc}|${norm(city.name)}`);
  if (!list) return 0;
  const lat = Number(city.latitude), lon = Number(city.longitude);
  let best = 0;
  for (const e of list) {
    const d = Math.abs(e.lat - lat) + Math.abs(e.lon - lon);
    if (d < 0.6 && e.pop > best) best = e.pop; // same place (within ~50 km), not a namesake elsewhere
  }
  return best;
}

const out = {};
const TOP = Number(process.env.TOP || 100);
for (const c of Country.getAllCountries()) {
  const cc = c.isoCode;
  const countryAll = [];
  for (const s of State.getStatesOfCountry(cc)) {
    const ranked = (City.getCitiesOfState(cc, s.isoCode) || [])
      .map(ci => ({ name: ci.name, pop: population(cc, ci) }))
      .filter(x => x.pop > 0)
      .sort((a, b) => b.pop - a.pop || a.name.length - b.name.length);
    // "City of London" -> "London" when the plain name exists
    const plain = new Set(ranked.map(x => x.name));
    for (const x of ranked) { const m = x.name.match(/^City of (.+)$/); if (m && plain.has(m[1])) x.name = m[1]; }
    const seen = new Set();
    const names = ranked.filter(x => !seen.has(norm(x.name).replace(/shi$/, "")) && seen.add(norm(x.name).replace(/shi$/, ""))).slice(0, TOP).map(x => x.name);
    if (names.length) out[`${cc}_${s.isoCode}`] = names;
    countryAll.push(...ranked.slice(0, TOP));
  }
  if (!countryAll.length) {
    for (const ci of City.getCitiesOfCountry(cc) || []) countryAll.push({ name: ci.name, pop: population(cc, ci) });
  }
  const seen = new Set();
  const top = countryAll.filter(x => x.pop > 0).sort((a, b) => b.pop - a.pop).filter(x => !seen.has(norm(x.name).replace(/shi$/, "")) && seen.add(norm(x.name).replace(/shi$/, ""))).slice(0, TOP).map(x => x.name);
  if (top.length) out[`${cc}_`] = top;
}

const file = path.resolve(__dirname, "../src/data/topCities.json");
fs.writeFileSync(file, JSON.stringify(out));
console.log(`states/countries: ${Object.keys(out).length}, size: ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
