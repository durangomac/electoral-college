#!/usr/bin/env node
/**
 * Reconstruct 2008 presidential results by Congressional District (CD)
 * from county-level totals using a county→CD crosswalk with weights.
 *
 * NO external deps. Node 18+.
 *
 * Inputs (required):
 *   --crosswalk=PATH
 *       CSV with columns:
 *         statefp,cd110fp,county_fips,weight
 *       where:
 *         - statefp: zero-padded 2-digit FIPS (e.g. "06")
 *         - cd110fp: zero-padded 2-digit CD code ("01".."53","00" at-large)
 *         - county_fips: 5-digit FIPS (state+county)
 *         - weight: fraction [0..1] of the county assigned to the district
 *       (If your crosswalk lacks weight, precompute it; see NOTE below.)
 *
 *   --input-counties=DIR
 *       Directory containing one normalized CSV per state you want to process.
 *       Each file must be named <ST>.csv (e.g., TX.csv, WI.csv) and include:
 *         county_fips,dem_votes,gop_votes,total_votes
 *       total_votes can be blank; we’ll compute as dem+gop if missing.
 *
 * Outputs:
 *   --out=PATH (default: electoral-college/src/assets/data/president_2008_by_cd_reconstructed.json)
 *       A JSON array of district rows:
 *         { district, state, demVotes, gopVotes, totalVotes, demPct, gopPct, margin }
 *
 * Optional:
 *   --states=MD,ME,MI,...   (defaults to the full list below)
 *   --merge=PATH            (existing JSON to merge into; we only fill/overwrite these states)
 *   --overwrite=true|false  (default: true; when merging, allow overriding existing rows for selected states)
 *
 * NOTE on crosswalk:
 *   The easiest path is to start from the Census CD(110th)/County relationship file and compute weights.
 *   You want the % of each county’s population that lies in each CD (weight in [0..1]).
 *   If you only have area or block counts, use those as a proxy; population weights are preferred.
 */

import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, basename } from "node:path";

// ----------------------- tiny CLI -----------------------
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    if (!m) return [a, true];
    return [m[1], m[2] ?? true];
  })
);

// Default states (your list)
const DEFAULT_STATES = [
  "MD","ME","MI","MN","MO","MS","NC","NE","NH","NJ","NM","NV",
  "NY","OH","OK","OR","PA","RI","SC","TN","TX","UT","VA","WA","WI","WV"
];

const CROSSWALK_PATH = args.crosswalk;
const INPUT_DIR = args["input-counties"];
const OUT_PATH = args.out || "electoral-college/src/assets/data/president_2008_by_cd_reconstructed.json";
const MERGE_PATH = args.merge || null;
const OVERWRITE = String(args.overwrite ?? "true").toLowerCase() === "true";

const STATE_FILTER = (args.states ? String(args.states).split(",") : DEFAULT_STATES)
  .map((s) => s.trim().toUpperCase())
  .filter(Boolean);

if (!CROSSWALK_PATH || !INPUT_DIR) {
  console.error("Usage: node scripts/reconstruct-2008-districts.mjs --crosswalk=PATH --input-counties=DIR [--states=MD,ME,...] [--merge=PATH] [--out=PATH]");
  process.exit(1);
}

// ----------------------- helpers -----------------------
function toInt(x) {
  if (x == null || x === "") return null;
  const n = parseInt(String(x).replace(/[^0-9\-]/g, ""), 10);
  return Number.isFinite(n) ? n : null;
}

function toFloat(x) {
  if (x == null || x === "") return null;
  const n = parseFloat(String(x).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function pad2(n) { return n.toString().padStart(2, "0"); }
function stateFromFips(fips2) {
  // Minimal map for 2-digit FIPS → USPS (only the states you’re targeting are required)
  const map = {
    "23":"ME","24":"MD","25":"MA","26":"MI","27":"MN","28":"MS","29":"MO",
    "30":"MT","31":"NE","32":"NV","33":"NH","34":"NJ","35":"NM","36":"NY",
    "37":"NC","38":"ND","39":"OH","40":"OK","41":"OR","42":"PA","44":"RI",
    "45":"SC","46":"SD","47":"TN","48":"TX","49":"UT","50":"VT","51":"VA",
    "53":"WA","55":"WI","54":"WV"
  };
  return map[fips2] || fips2;
}

// simple CSV parser (handles basic quotes & commas)
function parseCSV(text) {
  const rows = [];
  let i = 0, field = "", row = [], inQuotes = false;
  const pushField = () => { row.push(field); field = ""; };
  const pushRow = () => { rows.push(row); row = []; };
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i+1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      } else { field += c; i++; continue; }
    } else {
      if (c === '"') { inQuotes = true; i++; continue; }
      if (c === ",") { pushField(); i++; continue; }
      if (c === "\r") { i++; continue; }
      if (c === "\n") { pushField(); pushRow(); i++; continue; }
      field += c; i++; continue;
    }
  }
  // last field/row
  pushField();
  if (row.length > 1 || (row.length === 1 && row[0] !== "")) pushRow();
  return rows;
}

function rowsToObjects(rows) {
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const o = {};
    for (let i = 0; i < header.length; i++) o[header[i]] = (r[i] ?? "").trim();
    return o;
  });
}

// ----------------------- load crosswalk -----------------------
async function loadCrosswalk(path) {
  const csv = await readFile(path, "utf8");
  const rows = rowsToObjects(parseCSV(csv));
  // Expect: statefp, cd110fp, county_fips, weight
  return rows.map((r) => ({
    statefp: String(r.statefp).padStart(2, "0"),
    cd110fp: String(r.cd110fp).padStart(2, "0"),
    county_fips: String(r.county_fips).padStart(5, "0"),
    weight: toFloat(r.weight) ?? null
  })).filter(r => r.weight != null && r.weight >= 0 && r.weight <= 1);
}

// ----------------------- load counties -----------------------
async function loadCountyFile(path) {
  const csv = await readFile(path, "utf8");
  const rows = rowsToObjects(parseCSV(csv));
  // Expect: county_fips, dem_votes, gop_votes, total_votes
  const out = new Map(); // county_fips -> { dem, gop, total }
  for (const r of rows) {
    const county = String(r.county_fips).padStart(5, "0");
    const dem = toInt(r.dem_votes) ?? 0;
    const gop = toInt(r.gop_votes) ?? 0;
    let total = toInt(r.total_votes);
    if (total == null) total = dem + gop;
    out.set(county, { dem, gop, total });
  }
  return out;
}

// ----------------------- main -----------------------
(async () => {
  // 1) Crosswalk
  const crosswalk = await loadCrosswalk(CROSSWALK_PATH);
  // Build quick index: by state USPS, then by district code (cd110fp)
  const byState = new Map(); // ST -> Map(cd -> [{county_fips, weight}...])
  for (const row of crosswalk) {
    const ST = stateFromFips(row.statefp);
    if (!STATE_FILTER.includes(ST)) continue;
    if (!byState.has(ST)) byState.set(ST, new Map());
    const m = byState.get(ST);
    const cd = row.cd110fp; // "01","02","AL"= "00" -> will format later
    if (!m.has(cd)) m.set(cd, []);
    m.get(cd).push({ county_fips: row.county_fips, weight: row.weight });
  }

  // 2) Load county files available in INPUT_DIR
  const files = await readdir(INPUT_DIR);
  const available = new Set(files.filter(f => f.toUpperCase().endsWith(".CSV")).map(f => basename(f, ".csv").toUpperCase()));
  const todoStates = STATE_FILTER.filter(ST => available.has(ST));

  if (todoStates.length === 0) {
    console.error("No state CSVs found in", INPUT_DIR, "for", STATE_FILTER.join(","));
    process.exit(1);
  }

  const outputs = [];

  for (const ST of todoStates) {
    const countyMap = await loadCountyFile(join(INPUT_DIR, `${ST}.csv`));
    const districts = byState.get(ST);
    if (!districts) {
      console.warn(`[warn] No crosswalk rows for state ${ST}; skipping.`);
      continue;
    }
    for (const [cd, pieces] of districts.entries()) {
      // compute votes by weighted sum of county totals
      let demSum = 0, gopSum = 0, totalSum = 0, coverageWeight = 0;
      for (const { county_fips, weight } of pieces) {
        const rec = countyMap.get(county_fips);
        if (!rec) continue; // county missing in your CSV
        demSum += rec.dem * weight;
        gopSum += rec.gop * weight;
        totalSum += rec.total * weight;
        coverageWeight += weight;
      }
      if (coverageWeight === 0) {
        console.warn(`[warn] No overlapping counties for ${ST}-${cd}; emitting zeros.`);
      }
      // round to integers
      const demVotes = Math.round(demSum);
      const gopVotes = Math.round(gopSum);
      const totalVotes = Math.max(0, Math.round(totalSum) || demVotes + gopVotes);
      const demPct = totalVotes ? +(100 * demVotes / totalVotes).toFixed(2) : null;
      const gopPct = totalVotes ? +(100 * gopVotes / totalVotes).toFixed(2) : null;
      const margin = (demPct != null && gopPct != null) ? +(demPct - gopPct).toFixed(2) : null;

      const cdNum = cd === "00" ? "AL" : String(parseInt(cd, 10)).padStart(2, "0"); // 00 -> At-Large
      const district = `${ST}-${cdNum}`;
      outputs.push({
        district,
        state: ST,
        demVotes,
        gopVotes,
        totalVotes,
        demPct,
        gopPct,
        margin
      });
    }
  }

  // 3) Merge (optional)
  let finalRows = outputs;
  if (MERGE_PATH) {
    const raw = await readFile(MERGE_PATH, "utf8");
    const existing = JSON.parse(raw);
    const idx = new Map(existing.map(r => [r.district, r]));
    for (const r of outputs) {
      const st = r.state;
      if (OVERWRITE || !idx.has(r.district) || !STATE_FILTER.includes(st)) {
        idx.set(r.district, r);
      }
    }
    finalRows = Array.from(idx.values()).sort((a, b) => a.district.localeCompare(b.district));
  } else {
    finalRows.sort((a, b) => a.district.localeCompare(b.district));
  }

  await writeFile(OUT_PATH, JSON.stringify(finalRows, null, 2));
  console.log(`Wrote ${finalRows.length} districts to ${OUT_PATH}`);
})();