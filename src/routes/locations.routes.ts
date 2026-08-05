import { Router, Request, Response } from "express";
import { Country, State, City } from "country-state-city";

export const locationRoutes = Router();

function cleanCityName(name: string): string {
  if (!name) return "";
  let clean = name.trim();
  if (clean.includes(",")) return "";
  if (/\d/.test(clean)) return "";
  if (clean.length < 2 || clean.length > 35) return "";
  const lower = clean.toLowerCase();
  if (lower.includes("ward ") || lower.includes("village") || lower.includes("subdistrict")) return "";
  return clean;
}

const PROMINENT_CITIES: Record<string, string[]> = {
  "IN_GJ": ["Ahmedabad","Surat","Vadodara","Rajkot","Bhavnagar","Jamnagar","Gandhinagar","Anand","Bharuch","Nadiad","Navsari","Morbi","Mehsana","Gandhidham","Junagadh","Amreli","Surendranagar","Valsad","Porbandar","Veraval","Palanpur","Godhra","Bhuj","Dahod","Ankleshwar","Deesa","Gondal","Himatnagar","Vapi","Botad"],
  "IN_MH": ["Mumbai","Pune","Nagpur","Nashik","Thane","Chhatrapati Sambhajinagar","Solapur","Kolhapur","Navi Mumbai","Amravati","Sangli","Jalgaon","Latur","Dhule","Akola","Chandrapur","Nanded","Satara","Ratnagiri","Vasai-Virar","Panvel","Ahmednagar","Bhiwandi","Ichalkaranji","Parbhani","Yavatmal","Nandurbar","Wardha","Gondia","Baramati"],
  "IN_KA": ["Bengaluru","Mysuru","Mangaluru","Hubballi","Belagavi","Davangere","Ballari","Shivamogga","Tumkur","Udupi","Hassan","Dharwad","Kalaburagi","Chikkamagaluru","Mandya","Bidar","Vijayapura","Hosapete","Gadag","Ranebennuru","Chitradurga","Kolar","Gangavati","Sirsi","Bagalkote","Karwar","Chintamani","Gokak","Ramanagara","Haveri"],
  "IN_TN": ["Chennai","Coimbatore","Madurai","Tiruchirappalli","Salem","Tirunelveli","Tiruppur","Vellore","Erode","Hosur","Thoothukudi","Dindigul","Thanjavur","Kanchipuram","Nagercoil","Cuddalore","Kumbakonam","Tiruvannamalai","Pollachi","Rajapalayam","Gudiyatham","Pudukkottai","Ambur","Nagapattinam","Vaniyambadi","Karaikudi","Neyveli","Paramakudi","Tiruchengode","Arakkonam"],
};

// GET /api/locations/countries
locationRoutes.get("/countries", (_req: Request, res: Response) => {
  const countries = Country.getAllCountries().map(c => ({
    code: c.isoCode,
    name: c.name,
    flag: c.flag,
  }));
  res.json({ countries });
});

// GET /api/locations/states?countryCode=US
locationRoutes.get("/states", (req: Request, res: Response) => {
  const countryCode = String(req.query.countryCode || "").trim().toUpperCase();
  if (!countryCode) {
    res.status(400).json({ error: "countryCode query parameter is required" });
    return;
  }
  const states = State.getStatesOfCountry(countryCode).map(s => ({
    code: s.isoCode,
    name: s.name,
  }));
  res.json({ states, countryCode });
});

// GET /api/locations/cities?countryCode=US&stateCode=CA
locationRoutes.get("/cities", (req: Request, res: Response) => {
  const countryCode = String(req.query.countryCode || "").trim().toUpperCase();
  const stateCode = String(req.query.stateCode || req.query.state || "").trim();

  if (!countryCode) {
    res.status(400).json({ error: "countryCode query parameter is required" });
    return;
  }

  let baseList: string[] = [];
  const overrideKey = `${countryCode}_${stateCode.toUpperCase()}`;

  if (PROMINENT_CITIES[overrideKey]) {
    baseList = [...PROMINENT_CITIES[overrideKey]];
  }

  const allStates = State.getStatesOfCountry(countryCode) || [];
  let matchedState = allStates.find(
    s => s.isoCode.toLowerCase() === stateCode.toLowerCase() || s.name.toLowerCase() === stateCode.toLowerCase()
  );

  let rawCities: Array<{ name: string }> = [];

  // Tier 1: Try matched state code
  if (matchedState) {
    rawCities = City.getCitiesOfState(countryCode, matchedState.isoCode) || [];
  }

  let clean = rawCities.map(c => cleanCityName(c.name)).filter(Boolean);

  // Tier 2: Try matching state base name with sibling states
  if (!clean.length && matchedState?.name) {
    const baseName = matchedState.name.replace(/(County|District|Region|Province|State|Department|Municipality)/i, "").trim().toLowerCase();
    const siblingState = allStates.find(sib => {
      const sibBase = sib.name.replace(/(County|District|Region|Province|State|Department|Municipality)/i, "").trim().toLowerCase();
      return sibBase === baseName && sib.isoCode !== matchedState?.isoCode;
    });
    if (siblingState) {
      const sibCities = City.getCitiesOfState(countryCode, siblingState.isoCode) || [];
      clean = sibCities.map(c => cleanCityName(c.name)).filter(Boolean);
    }
  }

  // Tier 3: Fallback to all cities of country
  if (!clean.length) {
    const countryCities = City.getCitiesOfCountry(countryCode) || [];
    clean = countryCities.map(c => cleanCityName(c.name)).filter(Boolean);
  }

  for (const city of clean) {
    if (baseList.length >= 30) break;
    if (!baseList.includes(city)) {
      baseList.push(city);
    }
  }

  const finalCities = [...new Set(baseList)].slice(0, 30);
  res.json({ cities: finalCities, countryCode, stateCode });
});
