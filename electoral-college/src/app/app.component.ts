// --- Tiny normalizers to drop undefined/invalid entries before pushing to the UI ---
function isValidDistrictKey(key: string | null | undefined): boolean {
  return !!(key && /^[A-Z]{2}-(\d{2}|AL)$/.test(key));
}

function filterWinnerMap(src: Record<string, string>, allowedCandidates: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(src || {})) {
    if (!isValidDistrictKey(k)) continue;
    if (!v) continue;
    if (allowedCandidates.length && !allowedCandidates.includes(v)) continue;
    out[k] = v;
  }
  return out;
}
import { Observable } from 'rxjs';
import { CommonModule, AsyncPipe } from '@angular/common';
import { HttpClientModule } from '@angular/common/http';
import { HeaderComponent } from './components/header/header.component';
import { ElectoralBarComponent } from './components/electoral-bar/electoral-bar.component';
import { MapGenericComponent } from './components/map-generic/map-generic.component';


import { StateControlsComponent } from './components/state-controls/state-controls.component';
import { Component, OnInit, DestroyRef, ChangeDetectorRef, ViewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { take } from 'rxjs/operators';
import { map, shareReplay } from 'rxjs/operators';
import { Store } from '@ngrx/store';
import { AllocationService } from './services/allocation.service';
import { DataService } from './services/data.service';
import { selectComputed, selectDataset, selectOverrides, selectYear, setComputed, setDataset, setStateMode, setYear } from './state/app.state';

import { DistrictResult } from './models';

// --- Helpers to normalize district keys to the form "WA-02" or "AK-AL" ---
const FIPS_TO_USPS: Record<string, string> = {
  "01": "AL", "02": "AK", "04": "AZ", "05": "AR", "06": "CA", "08": "CO", "09": "CT", "10": "DE", "11": "DC",
  "12": "FL", "13": "GA", "15": "HI", "16": "ID", "17": "IL", "18": "IN", "19": "IA", "20": "KS", "21": "KY",
  "22": "LA", "23": "ME", "24": "MD", "25": "MA", "26": "MI", "27": "MN", "28": "MS", "29": "MO", "30": "MT",
  "31": "NE", "32": "NV", "33": "NH", "34": "NJ", "35": "NM", "36": "NY", "37": "NC", "38": "ND", "39": "OH",
  "40": "OK", "41": "OR", "42": "PA", "44": "RI", "45": "SC", "46": "SD", "47": "TN", "48": "TX", "49": "UT",
  "50": "VT", "51": "VA", "53": "WA", "54": "WV", "55": "WI", "56": "WY",
  // Territories (keep if your map/data includes them)
  "60": "AS", "66": "GU", "69": "MP", "72": "PR", "78": "VI"
};
const TERR_USPS = new Set(['AS', 'GU', 'MP', 'PR', 'VI']);
function allStates50DC(): string[] {
  return Object.values(FIPS_TO_USPS)
    .filter((usps) => !!usps && !TERR_USPS.has(usps))
    .filter((usps, idx, arr) => arr.indexOf(usps) === idx)
    .sort();
}

function getUspsFromFips(fips: string | number | undefined | null): string | null {
  if (fips == null) return null;
  const s = String(fips).trim();
  if (!s) return null;
  return FIPS_TO_USPS[s.padStart(2, '0')] ?? null;
}

function toUspsFromFipsOrUsps(x: string | number | undefined | null): string | null {
  if (x == null) return null;
  const s = String(x).trim();
  if (!s) return null;
  if (/^[A-Z]{2}$/.test(s)) return s.toUpperCase();
  return getUspsFromFips(s);
}

function normalizeStateKey(k: string | number | undefined | null): string | null {
  return toUspsFromFipsOrUsps(k);
}

function normalizeMode(x: any): 'actual' | 'by-district' | 'state_proportional' {
  const v = (typeof x === 'string' ? x : (x && x.mode)) || '';
  const s = String(v).toLowerCase();
  if (['actual', 'certified', 'winner-take-all', 'wta', 'winner', 'statewide'].includes(s)) return 'actual';
  if (['by-district', 'by_district', 'bydistrict', 'district', 'me', 'ne', 'maine', 'nebraska'].includes(s)) return 'by-district';
  // Treat national_* proportional modes the same as statewide proportional for UI allocation/summary
  if ([
    'state_proportional', 'statewide_proportional', 'state-proportional', 'proportional',
    'national_popular', 'nationwide_proportional', 'national-proportional', 'npv', 'npvi',
    'national_proportional'
  ].includes(s)) return 'state_proportional';
  return 'actual';
}

function districtToLabel(d: string | number | undefined | null): string | null {
  if (d === undefined || d === null) return null;
  const s = String(d).trim();
  if (!s) return null;
  // Handle at-large
  if (s === 'AL' || s === 'al' || s === '0' || s === '00') return 'AL';
  // Normalize numbers to 2-width
  const n = Number(s);
  if (!Number.isNaN(n)) return String(Math.trunc(n)).padStart(2, '0');
  // Already looks like NN?
  if (/^\d{1,2}$/.test(s)) return s.padStart(2, '0');
  return s.toUpperCase();
}

// --- Convert loose district identifiers ("0803", "CO3", "CO-3", "08-03") → canonical "CO-03" / "AK-AL" ---
function normalizeLooseDistrictKey(input: any): string | null {
  if (input == null) return null;
  const raw = String(input).trim();
  if (!raw) return null;

  // Case A: already canonical "ST-NN" or "ST-AL"
  const mCanon = raw.toUpperCase().match(/^([A-Z]{2})-(\d{1,2}|AL)$/);
  if (mCanon) {
    const st = mCanon[1];
    const d = mCanon[2] === 'AL' ? 'AL' : mCanon[2].padStart(2, '0');
    return `${st}-${d}`;
  }

  // Case B: USPS + number without hyphen (e.g., CO3 → CO-03)
  const mUspsNum = raw.toUpperCase().match(/^([A-Z]{2})(\d{1,2})$/);
  if (mUspsNum) {
    const st = mUspsNum[1];
    const d = districtToLabel(mUspsNum[2])!;
    return `${st}-${d}`;
  }

  // Case C: USPS + 0/00/AL → at-large
  const mUspsAL = raw.toUpperCase().match(/^([A-Z]{2})[- ]?(0|00|AL)$/);
  if (mUspsAL) {
    return `${mUspsAL[1]}-AL`;
  }

  // Case D: FIPS pair + district ("08 03", "08-03", "0803")
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length === 4) {
    const fips = digits.slice(0, 2);
    const cd = digits.slice(2, 4);
    const st = getUspsFromFips(fips);
    if (st) {
      const d = cd === '00' ? 'AL' : cd.padStart(2, '0');
      return `${st}-${d}`;
    }
  }
  // Some datasets include a leading vintage digit (rare); accept 5 digits by dropping the first
  if (digits.length === 5) {
    const fips = digits.slice(1, 3);
    const cd = digits.slice(3, 5);
    const st = getUspsFromFips(fips);
    if (st) {
      const d = cd === '00' ? 'AL' : cd.padStart(2, '0');
      return `${st}-${d}`;
    }
  }

  // Case E: FIPS-only state code ("08") with no district → cannot form a district key
  const stOnly = getUspsFromFips(raw);
  if (stOnly) return null; // need a district number to build a key

  return null;
}

// --- Candidate and district key normalization helpers ---
function normalizeCandidateId(id: string, known: string[]): string {
  const s = String(id || '').toLowerCase();
  const map: Record<string, string> = { d: 'dem', dem: 'dem', democrat: 'dem', democratic: 'dem', r: 'gop', rep: 'gop', republican: 'gop', gop: 'gop' };
  const m = map[s];
  if (m && known.includes(m)) return m;
  const found = known.find(k => k.toLowerCase() === s);
  return found || id;
}

function districtKeyFromRecord(rec: any): string | null {
  if (!rec) return null;
  // try combined explicit key (AL01, CO3, 0803, CO-3 → canonical)
  const dk = rec.district_key || rec.districtKey || rec.district || rec.DISTRICT || rec.District;
  const normKey = normalizeDistrictKey(dk);
  if (normKey) return normKey;
  // derive USPS
  let usps = toUspsFromFipsOrUsps(rec.state) || toUspsFromFipsOrUsps(rec.STATE) || toUspsFromFipsOrUsps(rec.STATEFP) || toUspsFromFipsOrUsps(rec.statefp) || null;
  // try from GEOID (0803 → CO-03)
  const geoid = (rec.GEOID || rec.GEOID20 || rec.geoid || '').toString();
  if (!usps && /^\d{4,5}$/.test(geoid)) usps = FIPS_TO_USPS[geoid.slice(0, 2)] || null;
  if (!usps && typeof rec.state === 'string' && rec.state.length === 2) usps = rec.state.toUpperCase();

  // derive district number
  let cd: any = rec.CD118FP ?? rec.CD117FP ?? rec.CD116FP ?? rec.CD115FP ?? rec.CD110FP ?? rec.CD ?? rec.DISTRICT ?? rec.districtNumber ?? rec.district_num ?? null;
  if (cd == null && /^\d{4}$/.test(geoid)) cd = geoid.slice(2);
  if (cd == null && /^\d{5}$/.test(geoid)) cd = geoid.slice(3);
  if (cd === '0' || cd === '00') cd = 'AL';

  if (usps && (cd != null)) {
    const label = districtToLabel(cd);
    if (label) return `${usps}-${label}`;
  }
  // Final fallback: attempt to coerce any loose string field that smells like a key
  for (const k of ['key', 'Key', 'district_id', 'DISTRICTID', 'GEOID', 'GEOID20', 'geoid']) {
    if (rec && rec[k] != null) {
      const norm = normalizeLooseDistrictKey(rec[k]);
      if (norm) return norm;
    }
  }
  return null;
}


function normalizeDistrictKey(k: any): string | null {
  if (k == null) return null;
  let s = String(k).trim().toUpperCase();
  if (!s) return null;
  // Compact "AL01" → "AL-01"
  if (/^[A-Z]{2}\d{2}$/.test(s)) s = s.slice(0, 2) + '-' + s.slice(2);
  // Pure FIPS+district like "0803" → "CO-03"
  if (/^\d{4}$/.test(s)) {
    const st = getUspsFromFips(s.slice(0, 2)) || '';
    const dd = s.slice(2);
    if (st) return `${st}-${dd}`;
  }
  // Hyphenated with 1–2 digit district → pad to two
  const m = s.match(/^([A-Z]{2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
  // Handle at-large variants like "AK-0", "AK-00" → "AK-AL"
  const m2 = s.match(/^([A-Z]{2})-(0|00|AL)$/);
  if (m2) return `${m2[1]}-AL`;
  return s;
}


@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    AsyncPipe,
    HttpClientModule,
    HeaderComponent,
    ElectoralBarComponent,
    MapGenericComponent,
    StateControlsComponent
  ],
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss']
})
export class AppComponent implements OnInit {
  year$!: Observable<number>;
  dataset$!: Observable<any>;
  computed$!: Observable<any>;
  overrides$!: Observable<any>;
  public Object = Object;

  public ready = false;
  // Single source of truth is the store's year; mirror it privately (no system-year default)
  private lastSelectedYear: number | null = null;
  public isLoadingDataset = false;
  public pendingYear: number | null = null;
  public errorMessage: string | null = null;

  // Flyout + page state
  flyoutOpen = false;
  selectedPage: 'home' | 'about' | 'contact' | 'methods' = 'home';

  // Aggregated national popular-vote totals (from the currently loaded dataset)
  popularTotals$!: Observable<{
    demVotes: number; gopVotes: number; totalVotes: number; demPct: number; gopPct: number; margin: number;
  } | null>;

  // Debug/load guards
  private inFlightLoad: { year: number, startedAt: number } | null = null;
  private serviceLoadAttempts = new Set<number>();
  // Short cooldown per year to allow retries without spamming
  private lastAttemptTs: Record<number, number> = {};

  private latestDataset: any = null;
  latestOverrides: any = null;
  // Filtered districtResults with valid, normalizable keys
  private filteredDistrictResults: DistrictResult[] = [];
  private candidateAlias: Record<string, string> = {};

  // Stable inputs for child components (avoid creating new objects in the template)
  colors!: Record<string, string>;
  perDistrictWinner!: Record<string, string>;
  statewideWinner!: Record<string, string>;
  public perDistrictWinnerDisplay: Record<string, string> = {};
  statesList: string[] = [];
  evByState: Record<string, number> = {};
  candidateOrder: string[] = [];
  stateSummary: { state: string; total: number; byCandidate: Record<string, number> }[] = [];
  // Popular vote by state (mirrors the EV state summary shape)
  statePopularSummary: { state: string; total: number; byCandidate: Record<string, number> }[] = [];
  private computedPerState: Record<string, Record<string, number>> = {};

  // Derived view model for proportional map (winner fill + EV split caption)
  proportionalMap$!: Observable<{ fillByState: Record<string, string>, labels: Record<string, string> }>;

  @ViewChild('districtMap') districtMap?: MapGenericComponent;
  @ViewChild('stateMap') stateMap?: MapGenericComponent;

  constructor(
    private store: Store<{ app: any }>,
    private data: DataService,
    private alloc: AllocationService,
    private destroyRef: DestroyRef,
    private cdr: ChangeDetectorRef
  ) {
    this.year$ = this.store.select(selectYear);
    this.dataset$ = this.store.select(selectDataset);
    this.computed$ = this.store.select(selectComputed);
    this.overrides$ = this.store.select(selectOverrides);

    // Aggregate national popular vote from the dataset
    this.popularTotals$ = this.dataset$.pipe(
      map((ds: any) => {
        if (!ds) return null;
        // Prefer the district-level array your dataset already exposes
        const rows: any[] = Array.isArray(ds?.districtResults) ? ds.districtResults : (Array.isArray(ds) ? ds : []);
        if (!rows.length) return null;
        let dem = 0, gop = 0, total = 0;
        for (const r of rows) {
          const d = Number(r?.demVotes) || 0;
          const g = Number(r?.gopVotes) || 0;
          const t = Number(r?.totalVotes) || (d + g);
          dem += d; gop += g; total += t;
        }
        const demPct = total ? +(100 * dem / total).toFixed(2) : 0;
        const gopPct = total ? +(100 * gop / total).toFixed(2) : 0;
        const margin = +(demPct - gopPct).toFixed(2);
        return { demVotes: dem, gopVotes: gop, totalVotes: total, demPct, gopPct, margin };
      })
    );

    // Initialize proportionalMap$ AFTER computed$ is assigned to avoid undefined.pipe during field init
    this.proportionalMap$ = this.computed$.pipe(
      map((c: any) => {
        if (!c || typeof c !== 'object') return { fillByState: {}, labels: {} };
        const fill: Record<string, string> = {};
        const labels: Record<string, string> = {};
        const winners = c.statewideWinner ?? {};
        const colors = c.colors ?? {};
        const perState = c.perState ?? {};

        for (const st of Object.keys(perState)) {
          const w = winners[st];
          fill[st] = (w && colors[w]) ? colors[w] : '#aaa';

          const evs = perState[st] as Record<string, number>;
          const dem = evs?.['dem'] ?? 0;
          const gop = evs?.['gop'] ?? 0;
          if (dem || gop) {
            labels[st] = `${st}: dem ${dem} / gop ${gop}`;
          } else {
            const pairs = Object.entries(evs || {}).sort((a, b) => (b[1] || 0) - (a[1] || 0));
            if (pairs[0] && pairs[1]) {
              labels[st] = `${st}: ${pairs[0][0]} ${pairs[0][1] || 0} / ${pairs[1][0]} ${pairs[1][1] || 0}`;
            } else if (pairs[0]) {
              labels[st] = `${st}: ${pairs[0][0]} ${pairs[0][1] || 0}`;
            } else {
              labels[st] = st;
            }
          }
        }
        return { fillByState: fill, labels };
      }),
      shareReplay(1)
    );

    // Derive stable objects once per dataset emission (prevents change-detection storms)
    this.dataset$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((dataset: any) => {
        // Guard: ignore datasets that don’t match the currently selected year
        const dsY = dataset?.meta?.year ?? dataset?.year;
        if (dsY != null && this.lastSelectedYear != null && dsY !== this.lastSelectedYear) {
          this.errorMessage = `Dataset could not be loaded or is missing for ${this.lastSelectedYear ?? ''}.`;
          this.ready = false;
          this.cdr.markForCheck();
          return;
        }
        // If we receive a dataset matching the pending year, clear loading flags
        if (dsY != null && this.pendingYear != null && dsY === this.pendingYear) {
          this.isLoadingDataset = false;
          this.pendingYear = null;
        }
        this.errorMessage = null; // clear any stale error once we get a dataset payload
        if (!dataset) {
          this.ready = false;
          this.isLoadingDataset = false; // stream delivered empty/undefined
          this.errorMessage = `Dataset could not be loaded or is missing for ${this.lastSelectedYear}.`;
          console.warn('[app] dataset$ emitted empty/undefined dataset');
          this.cdr.markForCheck();
          return;
        }
        console.log('[app] dataset loaded:', {
          title: dataset?.meta?.title ?? '(no title)',
          candidates: dataset?.meta?.candidates?.length ?? 0,
          districts: dataset?.districtResults?.length ?? 0,
          states: dataset?.statePopularVotes?.length ?? 0
        });
        console.log('[app] dataset meta year?', dataset?.meta?.year, 'top-level year?', dataset?.year);
        console.log('[app] dataset structure', dataset);
        this.latestDataset = dataset;
        this.errorMessage = null;

        // Build a filtered list of district results that have valid, normalizable keys
        const rawDistricts: DistrictResult[] = (dataset.districtResults || []) as DistrictResult[];
        this.filteredDistrictResults = rawDistricts.filter((d: any) => {
          const key = districtKeyFromRecord(d) || districtKeyFromRecord((d as any).properties);
          return isValidDistrictKey(key);
        });
        const removed = rawDistricts.length - this.filteredDistrictResults.length;
        if (removed > 0) {
          console.warn(`[app] filtered out ${removed} district records without valid keys (of ${rawDistricts.length})`);
        }

        // Inline compute so we don't depend on computeNow()
        if (this.latestDataset) {
          try {
            const computed = this.alloc.compute(this.latestDataset, this.latestOverrides || {});
            this.store.dispatch(setComputed({ computed } as any));
          } catch (e) {
            console.error('[app] inline compute failed (dataset-load)', e);
          }
        }

        if (!this.colors) {
          this.colors = Object.fromEntries(dataset.meta.candidates.map((c: any) => [c.id, c.color]));
          if (!this.colors || !Object.keys(this.colors).length) this.colors = { dem: '#1f77b4', gop: '#d62728' };
          else {
            if (this.colors['dem'] == null) this.colors['dem'] = '#1f77b4';
            if (this.colors['gop'] == null) this.colors['gop'] = '#d62728';
          }
        }
        if (!this.candidateOrder || this.candidateOrder.length === 0) {
          this.candidateOrder = (dataset.meta?.candidates || []).map((c: any) => c.id);
        }
        this.candidateAlias = this.buildCandidateAliasMap(dataset.meta?.candidates || []);
        // Normalize EV metadata keys (FIPS or USPS) → USPS and coerce values to numbers
        const rawEv: any = dataset.evMetaByState || {};
        const evNorm: Record<string, number> = {};
        for (const [k, v] of Object.entries(rawEv)) {
          const usps = toUspsFromFipsOrUsps(k);
          if (!usps) continue;
          const ev = typeof v === 'number' ? v : (v as any)?.ev ?? Number((v as any)?.electors ?? (v as any));
          if (!Number.isFinite(ev)) continue;
          evNorm[usps] = ev;
        }
        // Fallback: if no EVs were parsed from evMetaByState, try actualEVCast
        if (Object.keys(evNorm).length === 0) {
          const evCast: any = dataset.actualEVCast || {};
          for (const [k, v] of Object.entries(evCast)) {
            const usps = toUspsFromFipsOrUsps(k);
            if (!usps) continue;
            const n = typeof v === 'number' ? v : (v as any)?.total ?? (v as any)?.ev ?? Number((v as any)?.electors ?? (v as any));
            if (!Number.isFinite(n as number)) continue;
            evNorm[usps] = n as number;
          }
        }
        if (!this.evByState || Object.keys(this.evByState).length === 0) {
          this.evByState = evNorm;
        }

        // Build states list for controls/table: union of statePopularVotes.state, evByState keys,
        // states seen in district results, and states seen in statewide winners
        const fromPVs = (dataset.statePopularVotes || []).map((s: any) => String(s.state).toUpperCase());
        const fromEv = Object.keys(evNorm);
        const fromDistricts = (this.filteredDistrictResults || []).map(r => (districtKeyFromRecord(r) || '').slice(0, 2)).filter(s => /^[A-Z]{2}$/.test(s));
        const fromStatewide = Object.keys(this.statewideWinner || {});
        this.statesList = Array.from(new Set([...fromPVs, ...fromEv, ...fromDistricts, ...fromStatewide])).sort();

        // Optional: debug derived sizes
        console.log('[app] derived maps ready:', {
          colors: Object.keys(this.colors || {}).length,
          perDistrictWinner: Object.keys(this.perDistrictWinner || {}).length,
          statewideWinner: Object.keys(this.statewideWinner || {}).length,
          evByState: Object.keys(this.evByState || {}).length,
          statesList: (this.statesList || []).length
        });

        // Clear in-flight guard (for debug/service load)
        this.inFlightLoad = null;

        // Important: do not mark ready here; wait for computed$ so children get fully computed maps
        this.ready = false;
        this.cdr.markForCheck();
      });

    // Log and watchdog every year change (not just the first one)
    this.year$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((y) => {
        const yr = (y == null ? new Date().getFullYear() : y);
        const yrNum = Number(yr);
        console.log('[app] year$ emitted →', yrNum);
        // Update current selection and clear stale dataset/computed so old-year visuals don't render
        this.lastSelectedYear = yrNum;
        this.latestDataset = null;
        this.store.dispatch(setDataset({ dataset: null } as any));
        this.store.dispatch(setComputed({ computed: {} } as any));
        this.ready = false;
        this.resetAllStateModesToActual();
        // Permit re-attempts for this year and drop any mismatched in-flight load
        this.serviceLoadAttempts.delete(yrNum);
        if (this.inFlightLoad && this.inFlightLoad.year !== yrNum) {
          this.inFlightLoad = null;
        }
        // If dataset missing or mismatched, try to kick a load (without spamming)
        const dsYear = this.latestDataset?.meta?.year ?? this.latestDataset?.year;
        const hasDatasetForYear = dsYear === yrNum;
        this.isLoadingDataset = !hasDatasetForYear;
        this.pendingYear = !hasDatasetForYear ? yrNum : null;
        if (!hasDatasetForYear) {
          // slight debounce to allow effects to fire first
          setTimeout(() => {
            if (!this.latestDataset || (this.latestDataset?.meta?.year ?? this.latestDataset?.year) !== yrNum) {
              this.tryLoadDatasetViaService(yrNum);
            }
          }, 400);
        }
      });

    // Recompute on overrides changes (single path)
    this.overrides$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((ov: any) => {
        // Skip if overrides haven't actually changed
        const prevSig = this.latestOverrides ? JSON.stringify(this.latestOverrides) : '';
        const nextSig = ov ? JSON.stringify(ov) : '';
        if (prevSig === nextSig) return;

        this.latestOverrides = ov;
        console.log('[app] overrides$ update', ov);

        this.perDistrictWinnerDisplay = this.buildPerDistrictWinnerDisplay();
        // Inline compute on overrides change
        if (this.latestDataset) {
          try {
            const computed = this.alloc.compute(this.latestDataset, this.latestOverrides || {});
            this.store.dispatch(setComputed({ computed } as any));
          } catch (e) {
            console.error('[app] inline compute failed (overrides-change)', e);
          }
        }
        this.stateSummary = this.buildStateSummary();
        this.statePopularSummary = this.buildStatePopularSummary();
        this.cdr.markForCheck();
      });

    // Nudge view when computed totals update (use only computed output, not dataset fallbacks)
    this.computed$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((c: any) => {
        if (!c || typeof c !== 'object') return;
        console.log('[app] computed$ received', c);

        this.colors = c.colors || this.colors || { dem: '#1f77b4', gop: '#d62728' };
        this.candidateOrder = c.candidateOrder || this.candidateOrder || ['dem', 'gop'];
        this.evByState = c.evByState || {};
        this.statewideWinner = c.statewideWinner || {};
        this.perDistrictWinner = c.perDistrictWinner || {};
        this.computedPerState = c.perState || {};
        {
          const fromEv = Object.keys(this.evByState || {});
          const fromStatewide = Object.keys(this.statewideWinner || {});
          const fromDistricts = Object.keys(this.perDistrictWinner || {}).map(k => k.slice(0, 2));
          this.statesList = Array.from(new Set([...fromEv, ...fromStatewide, ...fromDistricts])).sort();
        }

        // ensure derived display/summary always use compute() results
        this.perDistrictWinnerDisplay = this.buildPerDistrictWinnerDisplay();
        this.stateSummary = this.buildStateSummary();
        this.statePopularSummary = this.buildStatePopularSummary();
        if (!Object.keys(this.perDistrictWinner || {}).length) {
          console.warn('[app] perDistrictWinner is empty after compute(); check AllocationService per-district logic.');
        }
        if (!Object.keys(this.statewideWinner || {}).length) {
          console.warn('[app] statewideWinner is empty after compute(); check AllocationService statewide logic.');
        }

        // Now safe to render children only if there is real computed data
        const hasComputed =
          !!(this.perDistrictWinner && Object.keys(this.perDistrictWinner).length) ||
          !!(this.statewideWinner && Object.keys(this.statewideWinner).length) ||
          !!(this.evByState && Object.keys(this.evByState).length);

        this.ready = hasComputed;
        if (!hasComputed) {
          // Surface/keep a clear message when nothing is available for the selected year
          this.errorMessage ??= `No dataset found for ${this.lastSelectedYear ?? ''}.`;
        }
        this.cdr.markForCheck();
      });

    // --- End of constructor ---
  }

  // --- Flyout helpers ---
  toggleFlyout() { this.flyoutOpen = !this.flyoutOpen; }
  openPage(page: 'home' | 'about' | 'contact' | 'methods') {
    this.selectedPage = page;
    this.flyoutOpen = false;
  }

  // Detect if a proportional mode is active from the latest overrides
  get isProportionalMode(): boolean {
    const ov = this.latestOverrides || {};
    for (const v of Object.values(ov) as any[]) {
      const mRaw = (typeof v === 'string' ? v : v?.mode) || '';
      const m = String(mRaw).toLowerCase();
      if (m === 'state_proportional' || m === 'national_popular' || m === 'national_proportional') return true;
    }
    return false;
  }

  // Best-effort loader for when effects aren't wiring the dataset; safe to call repeatedly
  private tryLoadDatasetViaService(year: number) {
    if (this.inFlightLoad && this.inFlightLoad.year === year) {
      console.log('[app] skip service load; already in-flight for', year);
      return;
    }
    // Resolve the year based on dropdown selection if the argument is malformed
    const effectiveYear = Number.isFinite(+year) ? +year : (this.lastSelectedYear ?? this.pendingYear ?? 0);
    if (!effectiveYear) {
      console.warn('[app] no valid year available for dataset load');
      return;
    }
    // Short cooldown (2500ms) so switching away/back can retry loads
    const now = Date.now();
    const last = this.lastAttemptTs[effectiveYear];
    if (last && (now - last) < 2500) {
      console.log('[app] skip service load; attempted recently for', effectiveYear);
      return;
    }
    this.lastAttemptTs[effectiveYear] = now;
    this.serviceLoadAttempts.add(effectiveYear);
    this.inFlightLoad = { year: effectiveYear, startedAt: Date.now() };
    console.warn('[app] attempting DataService load for year', effectiveYear);

    try {
      const svc: any = this.data as any;
      const tryFns = ['loadDataset', 'fetchDataset', 'getDatasetFromFile', 'getDataset', 'load'];
      let invoked = false;
      for (const fn of tryFns) {
        if (typeof svc[fn] === 'function') {
          console.log(`[app] calling DataService.${fn}(${effectiveYear})`);
          const maybe$ = svc[fn](effectiveYear);
          invoked = true;
          if (maybe$ && typeof maybe$.subscribe === 'function') {
            maybe$.subscribe({
              next: (ds: any) => {
                if (ds) {
                  console.log(`[app] DataService.${fn} delivered dataset; dispatching setDataset`);
                  this.store.dispatch(setDataset({ dataset: ds } as any));
                } else {
                  console.warn(`[app] DataService.${fn} returned empty for`, effectiveYear);
                }
              },
              error: (err: any) => {
                console.warn(`[app] DataService.${fn} failed`, err);
              }
            });
          } else if (maybe$ && typeof maybe$.then === 'function') {
            // Promise case
            (maybe$ as Promise<any>).then((ds) => {
              if (ds) {
                console.log(`[app] DataService.${fn} (promise) delivered dataset; dispatching setDataset`);
                this.store.dispatch(setDataset({ dataset: ds } as any));
              } else {
                console.warn(`[app] DataService.${fn} (promise) returned empty for`, effectiveYear);
              }
            }).catch((err: any) => console.warn(`[app] DataService.${fn} (promise) failed`, err));
          } else {
            console.warn(`[app] DataService.${fn} did not return Observable/Promise; ignoring`);
          }
          break;
        }
      }
      if (!invoked) {
        console.warn('[app] no known DataService method found to load dataset');
      }
    } catch (e) {
      console.warn('[app] DataService load attempt threw', e);
    }
  }

  // Angular lifecycle
  ngOnInit(): void {
    // Ensure we have an initial year in the store so effects can load the dataset
    this.year$.pipe(take(1)).subscribe((y) => {
      const yr = (y == null ? new Date().getFullYear() : y);
      const yrNum = Number(yr);
      console.log('[app] bootstrapping year →', yrNum);
      this.store.dispatch(setYear({ year: yrNum } as any));

      // Watchdog: if dataset hasn’t arrived shortly, try to kick a load via DataService
      setTimeout(() => {
        if (!this.latestDataset) {
          console.warn('[app] dataset still not loaded; attempting to load with DataService');
          this.tryLoadDatasetViaService(yrNum);
        }
      }, 1500);
    });
  }

  // Header year change → push to store (DataService likely reacts via effects)
  onYearChange(year: number) {
    try {
      console.log('[app] onYearChange triggered', year);
      // Coerce year from dropdown (may arrive as string) to a number
      year = Number(year);
      // Clear prior UI state and force modes back to "actual"
      this.errorMessage = null;
      this.resetAllStateModesToActual();
      this.latestOverrides = {};
      this.ready = false;
      // Update current selection and clear dataset/computed to avoid stale renders
      this.lastSelectedYear = year;
      this.latestDataset = null;
      this.store.dispatch(setDataset({ dataset: null } as any));
      this.store.dispatch(setComputed({ computed: {} } as any));

      // Mark loading & remember which year we're waiting on
      this.isLoadingDataset = true;
      this.pendingYear = year;
      // Permit re-attempts and drop any in-flight request for a different year
      this.serviceLoadAttempts.delete(Number(year));
      if (this.inFlightLoad && this.inFlightLoad.year !== Number(year)) {
        this.inFlightLoad = null;
      }
      // Kick the store/effects
      this.store.dispatch(setYear({ year } as any));

      // After a brief window, if we still don't see a dataset for this year, surface an error + try service
      setTimeout(() => {
        const dsYear = this.latestDataset?.meta?.year ?? this.latestDataset?.year;
        if (dsYear !== year) {
          console.warn('[app] no dataset detected for', year);
          this.errorMessage = `No dataset found for ${year}. Click “Reload” or use Download to fetch this year's data.`;
          this.tryLoadDatasetViaService(year);
          this.cdr.markForCheck();
        }
      }, 1500);
    } catch (e) {
      console.warn('[app] onYearChange failed', e);
      this.errorMessage = 'An error occurred while changing years.';
      this.isLoadingDataset = false;
      this.pendingYear = null;
      this.cdr.markForCheck();
    }
  }

  /** Force all known states back to "actual" (winner-take-all) */
  private resetAllStateModesToActual(): void {
    try {
      const baseline = allStates50DC();
      const dynamic = new Set<string>([
        ...Object.keys(this.evByState || {}),
        ...Object.keys(this.statewideWinner || {}),
        ...((this.statesList || []) as string[])
      ]);
      const states = new Set<string>([...baseline, ...dynamic]);
      for (const st of states) {
        if (!st || st.length !== 2) continue;
        this.store.dispatch(setStateMode({ state: st, mode: 'actual' } as any));
      }
    } catch (e) {
      console.warn('[app] resetAllStateModesToActual failed', e);
    }
  }

  // Dropdown change from StateControlsComponent
  onChangeStateMode(evt: { state: string, mode: any }) {
    console.log('[app] onChangeStateMode', evt);
    const usps = normalizeStateKey(evt.state) || String(evt.state).toUpperCase();
    // Dispatch only; let overrides$ subscription perform recompute once
    this.store.dispatch(setStateMode({ state: usps, mode: evt.mode } as any));
  }

  // Keep summary table rows stable
  trackByState(_i: number, row: { state: string }): string { return row?.state || ''; }

  // Compute helpers
  /** Build a lookup of many possible candidate identifiers → canonical candidate id from meta.candidates */
  private buildCandidateAliasMap(metaCandidates: Array<any>): Record<string, string> {
    const alias: Record<string, string> = {};
    const candList = Array.isArray(metaCandidates) ? metaCandidates : [];
    const canonicalIds = candList.map(c => String(c.id));

    const add = (a: any, id: string) => {
      if (a == null) return;
      const s = String(a).trim();
      if (!s) return;
      alias[s.toLowerCase()] = id;
    };

    for (const c of candList) {
      const id = String(c.id);
      // Common alias-y fields we often see
      [c.id, c.key, c.code, c.index, c.num, c.value, c.party, c.partyCode, c.abbr, c.short, c.slug, c.name]
        .forEach(v => add(v, id));

      // Party-based shorthands
      const party = String((c.party ?? c.id ?? '')).toLowerCase();
      if (/(^d$|dem|democrat)/.test(party)) {
        ['d', 'dem', 'democrat', 'democratic'].forEach(a => add(a, id));
      }
      if (/(^r$|rep|gop|republic)/.test(party)) {
        ['r', 'rep', 'gop', 'republican', 'republicans'].forEach(a => add(a, id));
      }

      // If numeric codes exist, map those too
      ['numericId', 'num', 'code', 'index', 'value'].forEach(k => add((c as any)[k], id));
    }

    // If exactly two candidates, map simple numeric aliases as a last resort
    if (canonicalIds.length === 2) {
      alias['1'] ??= canonicalIds[0];
      alias['2'] ??= canonicalIds[1];
      alias['0'] ??= canonicalIds[0]; // sometimes 0/1
    }

    return alias;
  }

  /** Map any winner-ish raw value to the canonical candidate id */
  private mapWinnerId(raw: any): string | null {
    if (raw == null) return null;
    const s = String(raw).trim();
    if (!s) return null;
    const hit = this.candidateAlias[s.toLowerCase()];
    if (hit) return hit;
    // Fallback to prior normalization using the known order
    return normalizeCandidateId(s, this.candidateOrder || []);
  }
  private resolveStateMode(state: string): 'actual' | 'by-district' | 'state_proportional' | 'national_popular' {
    const s = String(state).toUpperCase();
    const rawEntry = this.latestOverrides?.[s];
    const raw = (typeof rawEntry === 'string') ? rawEntry : rawEntry?.mode;
    return normalizeMode(raw);
  }



  private buildPerDistrictWinnerDisplay(): Record<string, string> {
    const result: Record<string, string> = {};
    const byDistrict = this.perDistrictWinner || {};
    const statewide = this.statewideWinner || {};

    // Collect all states present (from EV meta and from winners)
    const states = new Set<string>();
    for (const k of Object.keys(byDistrict)) states.add(k.slice(0, 2));
    for (const s of Object.keys(this.evByState || {})) states.add(s);
    for (const s of Object.keys(statewide)) states.add(s);

    for (const st of Array.from(states)) {
      const mode = this.resolveStateMode(st);
      if (mode === 'by-district') {
        // pass through district winners for this state
        for (const [k, v] of Object.entries(byDistrict)) {
          if (k.slice(0, 2) === st) result[k] = v;
        }
      } else {
        // actual: color all known districts for this state with the statewide winner
        const w = statewide[st];
        if (!w) continue;
        // derive district count we know about from byDistrict keys for this state
        const keys = Object.keys(byDistrict).filter(k => k.slice(0, 2) === st);
        if (keys.length === 0) continue;
        for (const k of keys) result[k] = w;
      }
    }

    return filterWinnerMap(result, this.candidateOrder || []);
  }

  private groupDistrictWinsByState(fromMap: Record<string, string>): Record<string, Record<string, number>> {
    const out: Record<string, Record<string, number>> = {};
    for (const [key, winner] of Object.entries(fromMap || {})) {
      if (!winner) continue;
      const st = key.slice(0, 2);
      (out[st] ||= {});
      out[st][winner] = (out[st][winner] || 0) + 1;
    }
    return out;
  }

  private buildStateSummary() {
    const order = this.candidateOrder || [];
    const districtWinsByStateDisplay = this.groupDistrictWinsByState(this.perDistrictWinnerDisplay || {});

    const rows: { state: string; total: number; byCandidate: Record<string, number> }[] = [];

    for (const state of this.statesList || []) {
      const byCandidate: Record<string, number> = {};
      for (const cid of order) byCandidate[cid] = 0;

      const mode = this.resolveStateMode(state);
      const statewide = this.statewideWinner?.[state];
      let totalEV = this.evByState[state];

      if (mode === 'actual') {
        // Winner-take-all: assign ALL EV to statewide winner
        let assignEV: number | undefined = Number.isFinite(totalEV as any) ? (totalEV as number) : undefined;
        if (assignEV === undefined) {
          const nDistricts = Object.values(districtWinsByStateDisplay[state] || {})
            .reduce((a, b) => a + (b as number), 0);
          assignEV = 2 + nDistricts;
        }
        if (statewide && Number.isFinite(assignEV)) {
          byCandidate[statewide] = (byCandidate[statewide] || 0) + (assignEV as number);
        }
        totalEV = Number.isFinite(totalEV as any) ? (totalEV as number) : (assignEV as number);
      } else if (mode === 'by-district') {
        // By-district: +1 per district winner shown on the map, +2 to the statewide winner
        if (statewide) byCandidate[statewide] = (byCandidate[statewide] || 0) + 2;
        for (const [cand, seats] of Object.entries(districtWinsByStateDisplay[state] || {})) {
          byCandidate[cand] = (byCandidate[cand] || 0) + (seats as number);
        }
        if (!Number.isFinite(totalEV as any)) {
          totalEV = Object.values(byCandidate).reduce((a: number, b: number) => a + (b as number), 0);
        }
      } else {
        // Proportional modes: use the allocator's computed per-state EV split
        const split = this.computedPerState?.[state] || {};
        for (const cid of Object.keys(split)) {
          byCandidate[cid] = (byCandidate[cid] || 0) + (split[cid] || 0);
        }
        // If EV total missing, derive from split
        if (!Number.isFinite(totalEV as any)) {
          totalEV = Object.values(split).reduce((a: number, b: number) => a + (b as number), 0);
        }
      }

      rows.push({ state, total: (totalEV as number) || 0, byCandidate });
    }

    rows.sort((a, b) => a.state.localeCompare(b.state));
    console.log('[app.buildStateSummary] rows - return', rows);
    return rows;
  }

  /** Build a per-state popular-vote summary that mirrors the EV state summary structure (simple). */
  private buildStatePopularSummary() {
    const order = this.candidateOrder || [];

    // Pick DEM/GOP ids in the simplest way possible to mirror buildStateSummary columns
    const demId = order.find(id => id === 'dem') ?? order[0] ?? 'dem';
    const gopId = order.find(id => id === 'gop') ?? order[1] ?? (order[0] ?? 'gop');

    // Helper to robustly parse integers from strings with commas/percent signs
    const toInt = (v: any): number => {
      if (v == null) return 0;
      const s = String(v).replace(/[^0-9\-]/g, '');
      const n = parseInt(s, 10);
      return Number.isFinite(n) ? n : 0;
    };

    // Aggregate from district results only (keep it simple and reproducible)
    const statePV: Record<string, { dem: number; gop: number; total: number }> = {};
    const rows: any[] = Array.isArray(this.filteredDistrictResults) ? this.filteredDistrictResults : [];
    for (const r of rows) {
      const key = districtKeyFromRecord(r);
      if (!key || key.length < 2) continue;
      const st = key.slice(0, 2);

      const votesObj: any = (r as any)?.votes ?? (r as any)?.Votes ?? null;
      let dem = 0, gop = 0, total = 0;
      if (votesObj && typeof votesObj === 'object') {
        dem = toInt(votesObj.dem ?? votesObj.D ?? votesObj.demVotes);
        gop = toInt(votesObj.gop ?? votesObj.R ?? votesObj.gopVotes);
        total = toInt(votesObj.total ?? votesObj.Total ?? votesObj.totalVotes);
      } else {
        dem = toInt((r as any)?.demVotes ?? (r as any)?.D);
        gop = toInt((r as any)?.gopVotes ?? (r as any)?.R);
        total = toInt((r as any)?.totalVotes ?? (r as any)?.Total);
      }
      if (!total) total = dem + gop;

      (statePV[st] ||= { dem: 0, gop: 0, total: 0 });
      statePV[st].dem += dem;
      statePV[st].gop += gop;
      statePV[st].total += total;
      //console.log('[app.buildStatePopularSummary] row', { state: st, district: key, votes: { dem, gop, total } });
      console.log('[app.buildStatePopularSummar] looking rows values', r, st, dem, gop, total, statePV);
    }

    // Shape rows just like buildStateSummary: { state, total, byCandidate }
    const rowsOut: { state: string; total: number; byCandidate: Record<string, number> }[] = [];
    const states = (this.statesList && this.statesList.length) ? this.statesList : Object.keys(statePV);

    for (const st of states) {
      const pv = statePV[st] || { dem: 0, gop: 0, total: 0 };
      const byCandidate: Record<string, number> = {};
      for (const cid of order) byCandidate[cid] = 0;
      byCandidate[demId] = (byCandidate[demId] || 0) + (pv.dem || 0);
      byCandidate[gopId] = (byCandidate[gopId] || 0) + (pv.gop || 0);
      rowsOut.push({ state: st, total: pv.total || (pv.dem + pv.gop), byCandidate });
    }

    rowsOut.sort((a, b) => a.state.localeCompare(b.state));
    console.log('[app.buildStatePopularSummary] rows', rows);
    console.log('[app.buildStatePopularSummary] rowsOut - return', rowsOut);
    return rowsOut;
  }

  // computeNow removed

  // Manual debug helper (call from DevTools): window.appDebugReload(2024)
  public appDebugReload = (year?: number) => {
    const y = Number(year ?? this.lastSelectedYear ?? this.latestDataset?.meta?.year ?? this.latestDataset?.year ?? new Date().getFullYear());
    console.warn('[app] manual reload requested for year', y);
    this.store.dispatch(setYear({ year: y } as any));
    this.tryLoadDatasetViaService(y);
  };
  // Fallback-aware topo URL for districts map (used by template)
  public get districtsTopoUrl(): string {
    const meta: any = this.latestDataset?.meta || {};
    // Prefer any URLs provided by the dataset meta first
    const fromMeta = meta.districtTopoUrl || meta.topoUrl || meta.districtsTopo;
    if (fromMeta) return fromMeta;

    // Use dropdown/store-selected year if available; otherwise dataset year; never assume system year
    const y = (this.pendingYear ?? this.lastSelectedYear ?? this.latestDataset?.meta?.year ?? this.latestDataset?.year) as number | undefined;
    if (!y) {
      console.warn('[app] No year selected for topo URL; falling back to a safe default');
      return 'assets/geo/us-cds-2024-topo.json';
    }
    return `assets/geo/us-cds-${Number(y)}-topo.json`;
  }

  // Expose the states TopoJSON URL for the proportional map
  public get statesTopoUrl(): string {
    return 'assets/geo/us-states-topo.json';
  }

  /** Reset only the district (House) map zoom/center */
  public resetDistrictZoom(): void {
    try {
      this.districtMap?.resetZoom?.();
    } catch (e) {
      console.warn('[app] resetDistrictZoom failed or method missing on MapGenericComponent', e);
    }
  }

  /** Reset only the statewide (Senate/EV) map zoom/center */
  public resetStateZoom(): void {
    try {
      this.stateMap?.resetZoom?.();
    } catch (e) {
      console.warn('[app] resetStateZoom failed or method missing on MapGenericComponent', e);
    }
  }

  /** Convenience: reset both maps (used by a single "Reset Zoom" button if desired) */
  public resetZoom(target: 'district' | 'state' | 'all' = 'all'): void {
    if (target === 'district') { this.resetDistrictZoom(); return; }
    if (target === 'state') { this.resetStateZoom(); return; }
    this.resetDistrictZoom();
    this.resetStateZoom();
  }
}
