const FIPS_TO_USPS: Record<string, string> = {
  "01":"AL","02":"AK","04":"AZ","05":"AR","06":"CA","08":"CO","09":"CT","10":"DE","11":"DC",
  "12":"FL","13":"GA","15":"HI","16":"ID","17":"IL","18":"IN","19":"IA","20":"KS","21":"KY",
  "22":"LA","23":"ME","24":"MD","25":"MA","26":"MI","27":"MN","28":"MS","29":"MO","30":"MT",
  "31":"NE","32":"NV","33":"NH","34":"NJ","35":"NM","36":"NY","37":"NC","38":"ND","39":"OH",
  "40":"OK","41":"OR","42":"PA","44":"RI","45":"SC","46":"SD","47":"TN","48":"TX","49":"UT",
  "50":"VT","51":"VA","53":"WA","54":"WV","55":"WI","56":"WY"
};
function toUspsFromFipsOrUsps(x: string | number | undefined | null): string | null {
  if (x == null) return null;
  const s = String(x).trim();
  if (!s) return null;
  if (/^[A-Z]{2}$/.test(s)) return s.toUpperCase();
  const f = s.padStart(2, '0');
  return FIPS_TO_USPS[f] ?? null;
}
// Convert district numbers to canonical label (e.g., 3 → "03", 0/00 → "AL")
function districtLabel(d: any): string | null {
  if (d == null) return null;
  const s = String(d).trim();
  if (!s) return null;
  if (s === 'AL' || s === 'al' || s === '0' || s === '00') return 'AL';
  const n = Number(s);
  if (!Number.isNaN(n)) return String(Math.trunc(n)).padStart(2, '0');
  if (/^\d{1,2}$/.test(s)) return s.padStart(2, '0');
  return s.toUpperCase();
}
// Normalize keys like "0803", "CO3", "CO-3", "AL01" → "CO-03"/"AK-AL"
function normalizeDistrictKey(k: any): string | null {
  if (k == null) return null;
  let s = String(k).trim().toUpperCase();
  if (!s) return null;
  // AL01 → AL-01
  if (/^[A-Z]{2}\d{2}$/.test(s)) s = s.slice(0, 2) + '-' + s.slice(2);
  // 0803 → CO-03
  if (/^\d{4}$/.test(s)) {
    const st = FIPS_TO_USPS[s.slice(0, 2)] || '';
    const dd = s.slice(2);
    if (st) return `${st}-${dd}`;
  }
  // CO-3 → CO-03
  const m = s.match(/^([A-Z]{2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
  // AK-0 / AK-00 / AK-AL → AK-AL
  const m2 = s.match(/^([A-Z]{2})-(0|00|AL)$/);
  if (m2) return `${m2[1]}-AL`;
  // CO3 → CO-03
  const m3 = s.match(/^([A-Z]{2})(\d{1,2})$/);
  if (m3) return `${m3[1]}-${m3[2].padStart(2, '0')}`;
  return s;
}
function normalizeMode(x: any): 'actual' | 'by_district' | 'state_proportional' | 'national_popular' | 'national_proportional' {
  const v = (typeof x === 'string' ? x : (x && (x.mode ?? x.type))) || '';
  const s = String(v).toLowerCase();
  if (['actual','certified','winner','wta','winner-take-all'].includes(s)) return 'actual';
  if (['by-district','by_district','district','me','ne','maine','nebraska'].includes(s)) return 'by_district';
  if (['state_proportional','state-proportional','proportional','hamilton'].includes(s)) return 'state_proportional';
  if (['national_proportional','national-proportional','nationwide_proportional','nationwide-proportional','npv_prop','npvi_prop'].includes(s)) return 'national_proportional';
  if (['national_popular','national-popular','npv','compact'].includes(s)) return 'national_popular';
  return 'actual';
}
function normalizeCandidateId(id: string, known: string[]): string {
  const s = String(id || '').toLowerCase();
  const map: Record<string, string> = {
    'd': 'dem', 'dem': 'dem', 'democrat': 'dem', 'democratic': 'dem',
    'r': 'gop', 'gop': 'gop', 'rep': 'gop', 'republican': 'gop'
  };
  const m = map[s];
  if (m && known.includes(m)) return m;
  // if already a known id (case-insensitive)
  const found = known.find(k => k.toLowerCase() === s);
  return found || id; // fall back to original
}
import { Injectable } from '@angular/core';
import { AllocationMode, ComputedEVs, Dataset, DistrictResult, StatePopularVote } from '../models';


@Injectable({ providedIn: 'root' })
export class AllocationService {
  compute(dataset: Dataset, overrides: Record<string, AllocationMode>): ComputedEVs {
    console.log('[alloc.compute v2] overrides incoming:', overrides);
    console.log('[alloc.compute v2] dataset incoming:',dataset)
    const candIds = dataset.meta.candidates.map(c => c.id);
    const knownIds = [...candIds];
    const perState: Record<string, Record<string, number>> = {};

    // winners computed specifically from current modes (e.g., by_district overrides)
    const perDistrictWinnerFromModes: Record<string, string> = {};

    // Normalize PV to USPS keys
    const pvByState: Record<string, StatePopularVote> = {};
    for (const s of dataset.statePopularVotes) {
      const usps = toUspsFromFipsOrUsps((s as any).state) || String((s as any).state).toUpperCase();
      pvByState[usps] = s;
    }

    // Group district results by USPS state key (robust to FIPS / USPS / embedded district key)
    const cdsByState: Record<string, DistrictResult[]> = {};
    for (const cd of dataset.districtResults) {
      const stateRaw: any = (cd as any).state ?? (cd as any).STATE ?? (cd as any).STATEFP ?? (cd as any).statefp;
      let usps = toUspsFromFipsOrUsps(stateRaw);
      if (!usps) {
        const dk: string | undefined = (cd as any).district || (cd as any).district_key || undefined;
        if (typeof dk === 'string' && /^[A-Z]{2}-/.test(dk)) usps = dk.slice(0, 2);
      }
      if (!usps && typeof stateRaw === 'string' && stateRaw.length === 2) usps = stateRaw.toUpperCase();
      if (!usps) continue; // skip if we truly cannot resolve
      (cdsByState[usps] ??= []).push(cd);
    }

    // National popular totals
    const nationalTotals: Record<string, number> = Object.fromEntries(candIds.map(id => [id, 0]));
    for (const s of dataset.statePopularVotes)
      for (const id of candIds)
        nationalTotals[id] += (s.totalVotes[id] || 0);
    const nationalWinner = this.argmax(nationalTotals);

    // Normalize overrides to USPS & canonical modes
    const overridesUSPS: Record<string, 'actual' | 'by_district' | 'state_proportional' | 'national_popular' | 'national_proportional'> = {};
    for (const [k, v] of Object.entries(overrides || {})) {
      const usps = toUspsFromFipsOrUsps(k) || String(k).toUpperCase();
      overridesUSPS[usps] = normalizeMode(v);
    }

    // Build a robust set of states from PV, CDs, and evMetaByState (any key format)
    const stateSet = new Set<string>();
    for (const k of Object.keys(pvByState)) stateSet.add(k);
    for (const k of Object.keys(cdsByState)) stateSet.add(k);
    for (const rawKey of Object.keys((dataset as any).evMetaByState || {})) {
      const usps = toUspsFromFipsOrUsps(rawKey) || String(rawKey).toUpperCase();
      stateSet.add(usps);
    }
    const allStates = Array.from(stateSet).sort();
    console.log('[alloc.compute v2] states resolved:', allStates.length, allStates);

    // Helper to fetch meta for a USPS state regardless of evMeta keying
    function getMeta(usps: string): any {
      const evMeta = (dataset as any).evMetaByState || {};
      if (evMeta[usps]) return evMeta[usps];
      // try FIPS keys that map to this USPS
      for (const [rk, mv] of Object.entries(evMeta)) {
        const u = toUspsFromFipsOrUsps(rk) || String(rk).toUpperCase();
        if (u === usps) return mv;
      }
      return {};
    }

    for (const state of allStates) {
      const meta: any = getMeta(state) || {};
      // Resolve mode: override (USPS) → default 'actual'
      const mode: AllocationMode = (overridesUSPS[state] as AllocationMode) || 'actual';
      let evs: Record<string, number> = Object.fromEntries(candIds.map(id => [id, 0]));

      // Derive EV pieces with robust fallbacks
      const districtsCount = (cdsByState[state]?.length) || (meta as any).districts || 0;
      const senators = (meta as any).senators ?? 2;
      let totalEV = (meta as any).ev ?? ((meta as any).districts != null ? (meta as any).districts : districtsCount) + senators;
      if (!Number.isFinite(totalEV)) totalEV = 2 + districtsCount;

      if (mode === 'actual') {
        // Winner‑take‑all: use actual cast if provided; otherwise assign ALL EV to statewide PV winner
        const cast = (dataset as any).actualEVCast?.[state];
        if (cast) {
          for (const [cid, n] of Object.entries(cast)) {
            const k = normalizeCandidateId(cid, knownIds);
            evs[k] = (evs[k] || 0) + (n as number);
          }
        } else {
          const pv = pvByState[state];
          if (pv) {
            const sw = this.argmax(pv.totalVotes);
            if (sw) {
              const k = normalizeCandidateId(sw, knownIds);
              evs[k] = (evs[k] || 0) + totalEV;
            }
          }
        }
      } else if (mode === 'by_district') {
        // 1 per CD to CD winner
        for (const cd of (cdsByState[state] || [])) {
          const w = this.argmax(cd.votes);
          if (w) {
            const cid = normalizeCandidateId(w, knownIds);
            evs[cid] = (evs[cid] || 0) + 1;
            // capture per-district winner for the current mode
            let key = normalizeDistrictKey((cd as any).district_key ?? (cd as any).district ?? (cd as any).DISTRICT ?? (cd as any).GEOID ?? (cd as any).geoid);
            if (!key) {
              // build from state + discovered district number fields
              let rawDn: any = (cd as any).districtNumber ?? (cd as any).district_num ?? (cd as any).DISTRICT ?? (cd as any).CD ?? (cd as any).CD118FP ?? (cd as any).CD117FP ?? (cd as any).CD116FP ?? (cd as any).CD115FP ?? (cd as any).CD110FP ?? null;
              if (rawDn == null) {
                const geoid = ((cd as any).GEOID || (cd as any).GEOID20 || (cd as any).geoid || '').toString();
                if (/^\d{4}$/.test(geoid)) rawDn = geoid.slice(2);
                if (/^\d{5}$/.test(geoid)) rawDn = geoid.slice(3);
              }
              if (rawDn === '0' || rawDn === '00') rawDn = 'AL';
              key = `${state}-${districtLabel(rawDn ?? 'AL')}`;
            }
            perDistrictWinnerFromModes[key] = cid;
          }
        }
        // + 2 statewide to statewide winner
        const pv = pvByState[state];
        if (pv) {
          const sw = this.argmax(pv.totalVotes);
          if (sw) {
            const k = normalizeCandidateId(sw, knownIds);
            evs[k] = (evs[k] || 0) + senators;
          }
        }
      } else if (mode === 'state_proportional') {
        // Statewide proportional allocation (Hamilton) across ALL EVs for this state
        const pv = pvByState[state];
        if (pv) {
          evs = this.hamiltonAllocate(pv.totalVotes, totalEV, candIds);
        }
      } else if (mode === 'national_proportional') {
        // National proportional: allocate each state's total EV by the **national** popular vote shares
        evs = this.hamiltonAllocate(nationalTotals, totalEV, candIds);
      } else if (mode === 'national_popular') {
        if (nationalWinner) evs[nationalWinner] = totalEV;
      }

      //console.log('[alloc.compute v2] state', state, 'mode', mode, 'totalEV', totalEV, 'cds', (cdsByState[state]?.length || 0), 'evs', evs);
      perState[state] = evs;
    }

    // Totals
    const totalByCandidate: Record<string, number> = Object.fromEntries(candIds.map(id => [id, 0]));
    for (const s of Object.values(perState)) {
      for (const [id, n] of Object.entries(s)) {
        const k = normalizeCandidateId(id, knownIds);
        if (totalByCandidate[k] == null) totalByCandidate[k] = 0;
        totalByCandidate[k] += (n || 0);
      }
    }
    console.log('[alloc.compute v2] totals built:', totalByCandidate, perState);

    // --- Derive UI artifacts so components don't race compute timing ---
    // colors & candidate order
    const colors: Record<string, string> = {};
    const candidateOrder: string[] = [...candIds];
    try {
      for (const c of (dataset.meta?.candidates || [])) {
        const id = (c as any).id;
        if (!id) continue;
        const col = (c as any).color;
        if (col) colors[id] = String(col);
      }
      if (colors['dem'] == null) colors['dem'] = '#1f77b4';
      if (colors['gop'] == null) colors['gop'] = '#d62728';
    } catch {}

    // statewide winners
    const statewideWinner: Record<string, string> = {};
    try {
      for (const row of (dataset.statePopularVotes || [])) {
        const st = toUspsFromFipsOrUsps((row as any).state) || String((row as any).state).toUpperCase();
        if (!st) continue;
        let w: any = (row as any).winner ?? (row as any).Winner ?? (row as any).winningParty ?? (row as any).partyWinner;
        if (!w) w = this.argmax((row as any).totalVotes || {});
        if (!w) continue;
        statewideWinner[st] = normalizeCandidateId(String(w), knownIds) || String(w);
      }
    } catch {}

    // per-district winners (effective) honoring the current mode for each state
    let perDistrictWinner: Record<string, string> = {};
    try {
      // 1) Build a baseline mapping from the dataset rows (if provided)
      const datasetDistrictWinners: Record<string, string> = {};
      for (const r of (dataset.districtResults || [])) {
        // Key from row
        let key = normalizeDistrictKey((r as any).district_key ?? (r as any).district ?? (r as any).DISTRICT ?? (r as any).GEOID ?? (r as any).geoid);
        if (!key) {
          let st = toUspsFromFipsOrUsps((r as any).state) || toUspsFromFipsOrUsps((r as any).STATE) || toUspsFromFipsOrUsps((r as any).STATEFP);
          const geoid = ((r as any).GEOID || (r as any).GEOID20 || (r as any).geoid || '').toString();
          if (!st && /^\d{4,5}$/.test(geoid)) st = FIPS_TO_USPS[geoid.slice(0,2)] || null;
          let cd: any = (r as any).CD118FP ?? (r as any).CD117FP ?? (r as any).CD116FP ?? (r as any).CD115FP ?? (r as any).CD110FP ?? (r as any).CD ?? (r as any).DISTRICT ?? (r as any).districtNumber ?? (r as any).district_num ?? null;
          if (cd == null && /^\d{4}$/.test(geoid)) cd = geoid.slice(2);
          if (cd == null && /^\d{5}$/.test(geoid)) cd = geoid.slice(3);
          if (cd === '0' || cd === '00') cd = 'AL';
          if (st && (cd != null)) key = `${st}-${districtLabel(cd)}`;
        }
        if (!key) continue;
        // Winner from row
        const winnerExplicit =
          (r as any).winnerCandidateId ?? (r as any).winner_id ?? (r as any).winnerId ??
          (r as any).winner ?? (r as any).Winner ?? (r as any).candidateId ?? (r as any).candidate ??
          (r as any).winningParty ?? (r as any).party ?? (r as any).partyId ?? (r as any).party_id ?? (r as any).partyCode ?? (r as any).PARTY;
        const w = winnerExplicit ?? this.argmax((r as any).votes || {});
        if (!w) continue;
        datasetDistrictWinners[key] = normalizeCandidateId(String(w), knownIds) || String(w);
      }

      // 2) Determine the effective mode per state
      const modeByState: Record<string, AllocationMode> = {};
      for (const s of allStates) modeByState[s] = (overridesUSPS[s] as AllocationMode) || 'actual';

      // 3) Start with mode-driven winners (e.g., states explicitly set to by_district)
      const effective: Record<string, string> = { ...perDistrictWinnerFromModes };

      // 4) For states in actual mode:
      //    - ME and NE use by-district coloring (baseline or computed from CDs)
      //    - all other states color districts by the statewide winner
      for (const state of allStates) {
        const mode = modeByState[state];
        const sw = statewideWinner[state];

        if (mode === 'by_district' || (mode === 'actual' && (state === 'ME' || state === 'NE'))) {
          // prefer mode-computed winners; otherwise fall back to dataset-provided
          for (const cd of (cdsByState[state] || [])) {
            let key = normalizeDistrictKey((cd as any).district_key ?? (cd as any).district ?? (cd as any).DISTRICT ?? (cd as any).GEOID ?? (cd as any).geoid);
            if (!key) {
              let rawDn: any = (cd as any).districtNumber ?? (cd as any).district_num ?? (cd as any).DISTRICT ?? (cd as any).CD ?? (cd as any).CD118FP ?? (cd as any).CD117FP ?? (cd as any).CD116FP ?? (cd as any).CD115FP ?? (cd as any).CD110FP ?? null;
              if (rawDn == null) {
                const geoid = ((cd as any).GEOID || (cd as any).GEOID20 || (cd as any).geoid || '').toString();
                if (/^\d{4}$/.test(geoid)) rawDn = geoid.slice(2);
                if (/^\d{5}$/.test(geoid)) rawDn = geoid.slice(3);
              }
              if (rawDn === '0' || rawDn === '00') rawDn = 'AL';
              key = `${state}-${districtLabel(rawDn ?? 'AL')}`;
            }
            // if mode-computed exists, keep it; else use dataset baseline
            if (effective[key] == null && datasetDistrictWinners[key] != null) {
              effective[key] = datasetDistrictWinners[key];
            }
          }
        } else {
          // not by-district: paint all CDs with statewide winner
          if (!sw) continue;
          for (const cd of (cdsByState[state] || [])) {
            let key = normalizeDistrictKey((cd as any).district_key ?? (cd as any).district ?? (cd as any).DISTRICT ?? (cd as any).GEOID ?? (cd as any).geoid);
            if (!key) {
              let rawDn: any = (cd as any).districtNumber ?? (cd as any).district_num ?? (cd as any).DISTRICT ?? (cd as any).CD ?? (cd as any).CD118FP ?? (cd as any).CD117FP ?? (cd as any).CD116FP ?? (cd as any).CD115FP ?? (cd as any).CD110FP ?? null;
              if (rawDn == null) {
                const geoid = ((cd as any).GEOID || (cd as any).GEOID20 || (cd as any).geoid || '').toString();
                if (/^\d{4}$/.test(geoid)) rawDn = geoid.slice(2);
                if (/^\d{5}$/.test(geoid)) rawDn = geoid.slice(3);
              }
              if (rawDn === '0' || rawDn === '00') rawDn = 'AL';
              key = `${state}-${districtLabel(rawDn ?? 'AL')}`;
            }
            effective[key] = sw;
          }
        }
      }

      perDistrictWinner = effective;
    } catch {}
    console.log('[alloc.compute v3] perDistrictWinner built (effective):', perDistrictWinner);


    // EV by state
    const evByState: Record<string, number> = {};
    try {
      const evMeta = (dataset as any).evMetaByState || {};
      for (const [k, v] of Object.entries(evMeta)) {
        const st = toUspsFromFipsOrUsps(k) || String(k).toUpperCase();
        const n = typeof v === 'number' ? v : (v as any)?.ev ?? Number((v as any)?.electors ?? (v as any));
        if (st && Number.isFinite(n as number)) evByState[st] = n as number;
      }
      // Fallback to actual cast totals
      if (!Object.keys(evByState).length) {
        const cast = (dataset as any).actualEVCast || {};
        for (const [k, obj] of Object.entries(cast)) {
          const st = toUspsFromFipsOrUsps(k) || String(k).toUpperCase();
          if (!st) continue;
          const total = typeof obj === 'number' ? obj : Object.values(obj as any).reduce((a: number, b: any) => a + Number(b || 0), 0);
          if (Number.isFinite(total)) evByState[st] = total;
        }
      }
    } catch {}

    return { totalByCandidate, perState, perDistrictWinner, statewideWinner, evByState, colors, candidateOrder };
  }

  private argmax(map: Record<string, number>): string | null {
    let best: string | null = null, bestVal = -Infinity;
    for (const [k, v] of Object.entries(map))
      if (v > bestVal) { bestVal = v; best = k; }
    return best;
  }

  // Hamilton (largest remainder) method for proportional allocation
  private hamiltonAllocate(votes: Record<string, number>, seats: number, order: string[]): Record<string, number> {
    const sum = Object.values(votes).reduce((a, b) => a + b, 0) || 1;
    const quotas = order.map(id => ({ id, quota: (votes[id] || 0) * seats / sum }));
    const floors = quotas.map(q => ({ id: q.id, seats: Math.floor(q.quota), frac: q.quota - Math.floor(q.quota) }));
    const res: Record<string, number> = Object.fromEntries(order.map(id => [id, 0]));
    let assigned = 0;
    for (const f of floors) { res[f.id] = f.seats; assigned += f.seats; }
    const remaining = seats - assigned;
    const sorted = [...floors].sort((a, b) => b.frac - a.frac || order.indexOf(a.id) - order.indexOf(b.id));
    for (let i = 0; i < remaining; i++) res[sorted[i].id] += 1;
    return res;
  }
}
