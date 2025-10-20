#!/usr/bin/env node
// Node 18+ (uses global fetch). Converts the Google Sheet to JSON for the app,
// including RAW VOTE TOTALS so we can compute popular vote aggregates.
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHEET_ID = '1ng1i_Dm_RMDnEvauH44pgE6JCUsapcuu8F2pCfeLWFo';
// GID for the sheet/tab that includes raw 2024 district totals (Harris, Trump, Total)
const GID = '1491069057';
const TSV_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=tsv&gid=${GID}`;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const outPath = `${__dirname}/../electoral-college/src/assets/data/president_2024_by_cd.json`;

const res = await fetch(TSV_URL);
if (!res.ok) throw new Error(`HTTP ${res.status} fetching sheet`);
const csv = (await res.text()).trim();

// Parse TSV (sheet has banner rows + a two-line header)
const lines = csv.split(/\r?\n/).filter(l => l.trim().length);
// Find the line that begins the real table (starts with 'District')
const idxDistrictLine = lines.findIndex(l => l.toLowerCase().startsWith('district\t'));
if (idxDistrictLine === -1 || idxDistrictLine + 1 >= lines.length) {
  console.error('First few lines for debugging:', lines.slice(0, 5));
  throw new Error('Could not locate District header line in TSV export.');
}
// Row with group headers: "District\tIncumbent\tParty\t2024\t2020"
const groupHeader = lines[idxDistrictLine].split('\t').map(h => h.trim());
// Next row has actual column labels for the 2024/2020 blocks starting at col 4
const detailHeader = lines[idxDistrictLine + 1].split('\t').map(h => h.trim());
// Build a normalized header: first three fixed cols, then detail labels
const header = [
  'district',
  'incumbent',
  'party',
  ...detailHeader.slice(3) // skip the first three blanks aligning under District/Incumbent/Party
].map(h => h.toLowerCase());
// Data rows start after the two header lines
const rows = lines.slice(idxDistrictLine + 2).map(l => l.split('\t'));

// Helper to find exact matches first, else first header that startsWith()
const findCol = (exact, startsWith) => {
  let idx = header.indexOf(exact);
  if (idx === -1) idx = header.findIndex(h => h.startsWith(startsWith));
  return idx;
};

const requiredCols = ['district','harris','trump','total'];
const missing = requiredCols.filter(c => header.findIndex(h => h === c || h.startsWith(c)) === -1);
if (missing.length) {
  console.error('Computed header columns:', header);
  console.error('Group header:', groupHeader);
  console.error('Detail header:', detailHeader);
  throw new Error('Missing expected columns in header: ' + missing.join(', '));
}

// The Downballot layout has: district, incumbent, party, then 2024 block:
// Harris, Trump, Total, Harris %, Trump %, Margin, then 2020 block.
// We want the 2024 raw totals and (optionally) percentages.
const dIndex = findCol('district', 'district');
const hVotesIndex = findCol('harris', 'harris');        // raw Harris votes (not %)
const tVotesIndex = findCol('trump', 'trump');          // raw Trump votes (not %)
const totalIndex   = findCol('total', 'total');         // raw total votes
// Percent columns may be 'harris %' or 'harris%' etc.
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

    const demVotes = parseIntish(cols[hVotesIndex]);
    const gopVotes = parseIntish(cols[tVotesIndex]);
    const totalVotes = parseIntish(cols[totalIndex]);

    // Prefer provided percentages if present; otherwise compute from votes
    let demPct = hPctIndex !== -1 ? parseFloatish(cols[hPctIndex]) : null;
    let gopPct = tPctIndex !== -1 ? parseFloatish(cols[tPctIndex]) : null;

    if ((demPct == null || gopPct == null) && demVotes != null && gopVotes != null) {
      const tot = totalVotes ?? (demVotes + gopVotes);
      if (tot) {
        demPct = +(100 * demVotes / tot).toFixed(2);
        gopPct = +(100 * gopVotes / tot).toFixed(2);
      }
    }

    if (demVotes == null || gopVotes == null) {
      // Fallback: if raw votes somehow missing, skip the row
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
      totalVotes: totalVotes ?? (demVotes + gopVotes),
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