#!/usr/bin/env node
// Node 18+ (uses global fetch). Converts the Google Sheet to JSON for the app,
// including RAW VOTE TOTALS so we can compute popular vote aggregates.
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const MANIFEST = {
  2024: {
    SHEET_ID: '1ng1i_Dm_RMDnEvauH44pgE6JCUsapcuu8F2pCfeLWFo',
    // This GID worked previously for raw totals; if it stops working, pass --gid manually
    GID: '1491069057',
  },
  2020: {
    // Daily Kos/The Downballot: 2008/2012/2016/2020 under 2020 districts
    SHEET_ID: '1XbUXnI9OyfAuhP5P3vWtMuGc5UJlrhXbzZo3AwMuHtk',
    GID: '2098782715',
  },
  2016: {
    // Daily Kos/The Downballot: 2008/2012/2016 under 2016 districts
    SHEET_ID: '1VfkHtzBTP5gf4jAu8tcVQgsBJ1IDvXEHjuMqYlOgYbA',
    GID: '1445854919',
  },
  2012: {
    // Daily Kos/The Downballot: 2008 under 2006/2008/2010 districts
    SHEET_ID: '1xn6nCNM97oFDZ4M-HQgoUT3X4paOiSDsRMSuxbaOBdg',
    GID: '1653614940',
  },
  2008: {
    // Daily Kos/The Downballot: 2008 under 2006/2008/2010 districts
    SHEET_ID: '1l7W130tPRF6dQ4JoqlQJSJexnEg4rZct-7kwDXqgoLE',
    GID: '391673686',
  },
};

const YEAR_CANDIDATES = {
  2024: { dem: ['harris'], rep: ['trump'] },
  2020: { dem: ['biden'], rep: ['trump'] },
  2016: { dem: ['clinton'], rep: ['trump'] },
  2012: { dem: ['obama'], rep: ['romney'] },
  2008: { dem: ['obama'], rep: ['mccain'] },
};

function findCandidatePairIndices(header, year) {
  const aliases = YEAR_CANDIDATES[year] || YEAR_CANDIDATES[2024];
  let demIdx = -1;
  let repIdx = -1;
  // find first dem match
  for (let i = 0; i < header.length; i++) {
    const h = header[i];
    if (aliases.dem.some(a => h.startsWith(a))) { demIdx = i; break; }
  }
  if (demIdx !== -1) {
    for (let j = demIdx + 1; j < header.length; j++) {
      const h = header[j];
      if (aliases.rep.some(a => h.startsWith(a))) { repIdx = j; break; }
    }
  }
  // if not found in order, try any rep
  if (repIdx === -1) {
    repIdx = header.findIndex(h => aliases.rep.some(a => h.startsWith(a)));
  }
  return { demIdx, repIdx };
}

// CLI args: --year=YYYY [--sheet=ID] [--gid=NUM]
const args = Object.fromEntries(
  process.argv.slice(2).filter(a => a.startsWith('--')).map(arg => {
    const m = arg.match(/^--([^=]+)(=(.*))?$/);
    return [m[1], m[3] ?? true];
  })
);

const year = Number(args.year || process.env.YEAR || 2024);
const manifestCfg = MANIFEST[year] || MANIFEST[2024];
const SHEET_ID = (args.sheet || process.env.SHEET_ID || manifestCfg.SHEET_ID);
const GID = (args.gid || process.env.GID || manifestCfg.GID);
if (!SHEET_ID || !GID) {
  throw new Error(`Missing SHEET_ID/GID for year ${year}. Use --sheet/--gid or set env vars.`);
}
const TSV_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=tsv&gid=${GID}`;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const outPath = `${__dirname}/../electoral-college/src/assets/data/president_${year}_by_cd.json`;

const res = await fetch(TSV_URL);
if (!res.ok) throw new Error(`HTTP ${res.status} fetching sheet`);
const csv = (await res.text()).trim();

// Parse TSV (sheet has banner rows + a two-line header)
const lines = csv.split(/\r?\n/).filter(l => l.trim().length);
// Find the line that begins the real table (starts with 'District' or 'CD')
function firstCell(line) {
  const idx = line.indexOf('\t');
  return (idx === -1 ? line : line.slice(0, idx)).trim().toLowerCase();
}
const idxDistrictLine = lines.findIndex((l) => {
  const f = firstCell(l);
  return f === 'district' || f === 'cd';
});
if (idxDistrictLine === -1 || idxDistrictLine + 1 >= lines.length) {
  console.error('First few lines for debugging:', lines.slice(0, 5));
  throw new Error('Could not locate District/CD header line in TSV export.');
}
// Row with group headers: "District\tIncumbent\tParty\t2024\t2020" OR sometimes the real header itself
const groupHeader = lines[idxDistrictLine].split('\t').map(h => h.trim());
// Try to find the actual column-label row after the group header. Some sheets
// have banner rows or even a data row right after the group header, which
// would make us mis-read numbers (like "43.0") as headers.
function isHeaderLike(arr) {
  // Consider it header-like if ANY of the columns after the first three contain letters
  return arr.slice(3).some((x) => /[A-Za-z]/.test(x));
}

let headerLineIndex = -1;
// Fast path: sometimes the line we matched as 'district\t' is *itself* the detail header
if (isHeaderLike(groupHeader)) {
  headerLineIndex = idxDistrictLine;
} else {
  for (let probe = 1; probe <= 5; probe++) {
    const cand = lines[idxDistrictLine + probe];
    if (!cand) break;
    const parts = cand.split('\t').map((h) => h.trim());
    if (isHeaderLike(parts)) {
      headerLineIndex = idxDistrictLine + probe;
      break;
    }
  }
}
if (headerLineIndex === -1) {
  console.error('Diagnostic sample around group header:', lines.slice(idxDistrictLine, idxDistrictLine + 6));
  throw new Error(`Could not detect a detail header row after the group header for year ${year}.`);
}

const detailHeader = lines[headerLineIndex].split('\t').map((h) => h.trim());
const header = detailHeader.map((h, i) => {
  const v = h.toLowerCase();
  if (i === 0 && (v === 'cd' || v === 'district')) return 'district';
  return v;
});

// Data rows start after the detected header line
const rows = lines.slice(headerLineIndex + 1).map((l) => l.split('\t'));

// Helper to find exact matches first, else first header that startsWith()
const findCol = (exact, startsWith) => {
  let idx = header.indexOf(exact);
  if (idx === -1) idx = header.findIndex(h => h.startsWith(startsWith));
  return idx;
};

  // Try to locate core columns. Different years have different candidate names.
  const dIndex = findCol('district', 'district');
  const totalIndex = findCol('total', 'total'); // may be -1 on older sheets

  // Candidate name detection by year (works even when multiple years are present in header)
  const { demIdx: candDemIndex, repIdx: candRepIndex } = findCandidatePairIndices(header, year);
  if (candDemIndex === -1 || candRepIndex === -1) {
    console.error('Computed header columns:', header);
    throw new Error(`Could not locate candidate columns for year ${year}.`);
  }

  // Percent columns (explicit) may be present on some sheets as "harris %", etc.
  const hPctIndex = header.findIndex(h => h.replace(/\s+/g,'') === 'harris%');
  const tPctIndex = header.findIndex(h => h.replace(/\s+/g,'') === 'trump%');

function parseIntish(v) {
  const n = parseInt(String(v).replace(/[^\d\-]/g, ''), 10);
  return Number.isFinite(n) ? n : null;
}
function parseFloatish(v) {
  const n = parseFloat(String(v).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

const out = rows
  .map(cols => {
    const district = (cols[dIndex] || '').trim();
    if (!district || district.toLowerCase() === 'district') return null;
    const state = district.split('-')[0];

    const demRaw = parseIntish(cols[candDemIndex]);
    const gopRaw = parseIntish(cols[candRepIndex]);
    const demVal = parseFloatish(cols[candDemIndex]);
    const gopVal = parseFloatish(cols[candRepIndex]);

    // If the sheet provides raw vote totals, demRaw/gopRaw will be large integers.
    // If it provides percentages only, demRaw/gopRaw will be null but demVal/gopVal will be <= 100.
    const looksLikePct = (v) => v != null && v <= 100 && v >= 0;

    let demVotes = null, gopVotes = null, demPct = null, gopPct = null;
    if (Number.isFinite(demRaw) && Number.isFinite(gopRaw) && (demVal > 100 || gopVal > 100)) {
      // Treat as raw totals; compute percentages below
      demVotes = demRaw;
      gopVotes = gopRaw;
    } else if (looksLikePct(demVal) && looksLikePct(gopVal)) {
      demPct = +demVal.toFixed(2);
      gopPct = +gopVal.toFixed(2);
    }

    const totalVotes = parseIntish(cols[totalIndex]);

    // Prefer explicit % columns for 2024 if present; otherwise compute or accept parsed % values
    if (demPct == null && hPctIndex !== -1) demPct = parseFloatish(cols[hPctIndex]);
    if (gopPct == null && tPctIndex !== -1) gopPct = parseFloatish(cols[tPctIndex]);

    if ((demPct == null || gopPct == null) && demVotes != null && gopVotes != null) {
      const tot = totalVotes ?? (demVotes + gopVotes);
      if (tot) {
        demPct = +(100 * demVotes / tot).toFixed(2);
        gopPct = +(100 * gopVotes / tot).toFixed(2);
      }
    }

    if ((demVotes == null || gopVotes == null) && (demPct == null || gopPct == null)) {
      // If we have neither raw totals nor percentages, skip the row
      return null;
    }

    const margin = (demPct != null && gopPct != null)
      ? +(demPct - gopPct).toFixed(2)
      : null;

    return {
      district,
      state,
      demVotes,
      gopVotes,
      totalVotes: totalVotes ?? (demVotes != null && gopVotes != null ? demVotes + gopVotes : null),
      demPct: demPct ?? null,
      gopPct: gopPct ?? null,
      margin
    };
  })
  .filter(Boolean);

await mkdir(dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify(out, null, 2));
console.log(`Wrote ${out.length} districts to ${outPath}`);
if (out.length === 0) {
  console.log('No districts parsed. Check that the sheet is public and TSV header columns match expected names.');
}