# Use npx to avoid global CLI/ESM issues
# If you have a global CLI installed, remove it to prevent version conflicts:
#   npm rm -g @angular/cli

npx -y @angular/cli@20 new "$APP_NAME" --routing --style=scss --skip-git --strict --skip-install
cd "$APP_NAME"

# Now install locally with npm to avoid the ora/ESM require error
npm i#!/usr/bin/env bash
# file: create-electoral-app.sh
# Usage: bash create-electoral-app.sh electoral-college
set -euo pipefail
APP_NAME=${1:-electoral-college}

# 1) Create Angular app
npm -v >/dev/null 2>&1 || { echo "Please install Node & npm first"; exit 1; }
ng version >/dev/null 2>&1 || npm i -g @angular/cli@20

ng new "$APP_NAME" --routing --style=scss --skip-git --strict
cd "$APP_NAME"

# 2) Add deps
npm i d3 topojson-client @ngrx/store @ngrx/effects @ngrx/store-devtools @ngrx/entity

# 3) Create folders
mkdir -p src/app/{models,services,state,components/{header,electoral-bar,state-controls,map-districts,map-senate}} src/assets/geo

# 4) Drop starter files
cat > src/app/models/index.ts << 'TS'
export interface Candidate {
  id: string;        // e.g., 'dem' | 'gop' | 'other'
  name: string;      // 'Candidate Name'
  color: string;     // hex for charts/maps (override in CSS if preferred)
}

export interface DistrictResult {
  state: string;       // 'WA'
  district: string;    // 'WA-01' etc. For at-large: 'AK-AL'
  votes: Record<string, number>; // { dem: 123, gop: 111 }
}

export interface StatePopularVote {
  state: string; // 'WA'
  totalVotes: Record<string, number>; // statewide totals
}

export interface StateEVMeta {
  state: string;  // 'WA'
  districts: number; // number of House seats (EVs tied to CDs)
  senators: number;  // always 2 (but kept here for flexibility/testing)
}

export type AllocationMode =
  | 'actual'          // as certified in that election
  | 'by_district'     // CDs individually + 2 statewide to winner
  | 'state_proportional' // split EVs within a state by statewide popular vote (Hamilton)
  | 'national_popular';  // give all EVs in the state to the national popular-vote winner

export interface StateOverride {
  state: string;
  mode: AllocationMode;
}

export interface ElectionYearMeta {
  year: number; // e.g., 2020
  candidates: Candidate[];
}

export interface ActualEVCast {
  // What actually happened in history (per state -> EV distribution)
  [state: string]: Record<string, number>; // { WA: { dem: 12, gop: 0 } }
}

export interface Dataset {
  meta: ElectionYearMeta;
  evMetaByState: Record<string, StateEVMeta>;
  statePopularVotes: StatePopularVote[];  // statewide popular vote
  districtResults: DistrictResult[];      // per-CD results
  actualEVCast: ActualEVCast;             // historical certified EVs
}

export interface ComputedEVs {
  totalByCandidate: Record<string, number>;
  perState: Record<string, Record<string, number>>; // WA -> { dem: x, gop: y }
}
TS

cat > src/app/services/allocation.service.ts << 'TS'
import { Injectable } from '@angular/core';
import { AllocationMode, Candidate, ComputedEVs, Dataset, DistrictResult, StateEVMeta, StatePopularVote } from '../models';

@Injectable({ providedIn: 'root' })
export class AllocationService {
  compute(
    dataset: Dataset,
    overrides: Record<string, AllocationMode>
  ): ComputedEVs {
    const { candidates, year } = dataset.meta;
    const candIds = candidates.map(c => c.id);

    const perState: Record<string, Record<string, number>> = {};

    // Index helpers
    const pvByState: Record<string, StatePopularVote> = Object.fromEntries(
      dataset.statePopularVotes.map(s => [s.state, s])
    );
    const cdsByState: Record<string, DistrictResult[]> = {};
    for (const cd of dataset.districtResults) {
      cdsByState[cd.state] ??= [];
      cdsByState[cd.state].push(cd);
    }

    // Precompute national popular totals
    const nationalTotals: Record<string, number> = Object.fromEntries(candIds.map(id => [id, 0]));
    for (const s of dataset.statePopularVotes) {
      for (const id of candIds) nationalTotals[id] += (s.totalVotes[id] || 0);
    }
    const nationalWinner = this.argmax(nationalTotals);

    for (const [state, meta] of Object.entries(dataset.evMetaByState)) {
      const mode: AllocationMode = overrides[state] || 'actual';
      let evs: Record<string, number> = Object.fromEntries(candIds.map(id => [id, 0]));

      if (mode === 'actual') {
        const actual = dataset.actualEVCast[state] || {};
        evs = { ...evs, ...actual };
      }
      else if (mode === 'by_district') {
        // 1 EV per CD by CD winner, + 2 EVs to statewide winner
        const cds = cdsByState[state] || [];
        for (const cd of cds) {
          const winner = this.argmax(cd.votes);
          if (winner) evs[winner] = (evs[winner] || 0) + 1;
        }
        // 2 for statewide winner
        const pv = pvByState[state];
        if (pv) {
          const sw = this.argmax(pv.totalVotes);
          if (sw) evs[sw] = (evs[sw] || 0) + (dataset.evMetaByState[state].senators || 2);
        }
      }
      else if (mode === 'state_proportional') {
        // Split all EVs (districts+senators) by statewide popular vote using Hamilton method
        const pv = pvByState[state];
        if (pv) {
          const totalEV = meta.districts + meta.senators;
          evs = this.hamiltonAllocate(pv.totalVotes, totalEV, candIds);
        }
      }
      else if (mode === 'national_popular') {
        // Award all EVs in the state to the national popular vote winner
        const totalEV = meta.districts + meta.senators;
        if (nationalWinner) evs[nationalWinner] = totalEV;
      }

      perState[state] = evs;
    }

    // Sum totals
    const totalByCandidate: Record<string, number> = Object.fromEntries(candIds.map(id => [id, 0]));
    for (const s of Object.values(perState)) {
      for (const [id, n] of Object.entries(s)) totalByCandidate[id] += n;
    }

    return { totalByCandidate, perState };
  }

  private argmax(map: Record<string, number>): string | null {
    let best: string | null = null, bestVal = -Infinity;
    for (const [k, v] of Object.entries(map)) {
      if (v > bestVal) { bestVal = v; best = k; }
    }
    return best;
  }

  private hamiltonAllocate(
    votes: Record<string, number>,
    seats: number,
    candidateOrder: string[]
  ): Record<string, number> {
    const totals = { ...votes };
    const sum = Object.values(totals).reduce((a, b) => a + b, 0) || 1;
    const quotas = candidateOrder.map(id => ({ id, quota: (totals[id] || 0) * seats / sum }));
    const floors = quotas.map(q => ({ id: q.id, seats: Math.floor(q.quota), frac: q.quota - Math.floor(q.quota) }));
    let assigned = floors.reduce((a, b) => a + b.seats, 0);
    const result: Record<string, number> = Object.fromEntries(candidateOrder.map(id => [id, 0]));
    for (const f of floors) result[f.id] = f.seats;
    const remaining = seats - assigned;
    // Give remaining to largest fractional parts; tie-break by candidate order
    const sorted = [...floors].sort((a, b) => b.frac - a.frac || candidateOrder.indexOf(a.id) - candidateOrder.indexOf(b.id));
    for (let i = 0; i < remaining; i++) result[sorted[i].id] += 1;
    return result;
  }
}
TS

cat > src/app/services/data.service.ts << 'TS'
import { Injectable } from '@angular/core';
import { Candidate, Dataset } from '../models';

@Injectable({ providedIn: 'root' })
export class DataService {
  // For demo: tiny mocked dataset (2 states, 4 CDs total). Replace with real assets later.
  getDataset(year: number): Dataset {
    const candidates: Candidate[] = [
      { id: 'dem', name: 'Democratic', color: '#1f77b4' },
      { id: 'gop', name: 'Republican', color: '#d62728' },
    ];

    return {
      meta: { year, candidates },
      evMetaByState: {
        WA: { state: 'WA', districts: 8, senators: 2 },
        ME: { state: 'ME', districts: 2, senators: 2 },
      },
      statePopularVotes: [
        { state: 'WA', totalVotes: { dem: 300, gop: 200 } },
        { state: 'ME', totalVotes: { dem: 190, gop: 210 } },
      ],
      districtResults: [
        { state: 'WA', district: 'WA-01', votes: { dem: 40, gop: 20 } },
        { state: 'WA', district: 'WA-02', votes: { dem: 30, gop: 25 } },
        { state: 'ME', district: 'ME-01', votes: { dem: 100, gop: 80 } },
        { state: 'ME', district: 'ME-02', votes: { dem: 90, gop: 130 } },
      ],
      actualEVCast: {
        WA: { dem: 12, gop: 0 },
        ME: { dem: 3, gop: 1 },
      },
    };
  }
}
TS

cat > src/app/state/app.state.ts << 'TS'
import { createAction, createReducer, on, props, createSelector } from '@ngrx/store';
import { AllocationMode, ComputedEVs, Dataset } from '../models';

export interface AppState {
  year: number;
  dataset: Dataset | null;
  overrides: Record<string, AllocationMode>; // WA: 'by_district', etc.
  computed: ComputedEVs | null;
}

export const initialState: AppState = {
  year: 2020,
  dataset: null,
  overrides: {},
  computed: null,
};

export const setDataset = createAction('[Data] Set Dataset', props<{ dataset: Dataset }>());
export const setYear = createAction('[Controls] Set Year', props<{ year: number }>());
export const setStateMode = createAction('[Controls] Set State Mode', props<{ state: string, mode: AllocationMode }>());
export const setComputed = createAction('[Compute] Set Computed', props<{ computed: ComputedEVs }>());
export const resetOverrides = createAction('[Controls] Reset Overrides');

export const reducer = createReducer(
  initialState,
  on(setDataset, (s, { dataset }) => ({ ...s, dataset })),
  on(setYear, (s, { year }) => ({ ...s, year })),
  on(setStateMode, (s, { state, mode }) => ({ ...s, overrides: { ...s.overrides, [state]: mode } })),
  on(resetOverrides, (s) => ({ ...s, overrides: {} })),
  on(setComputed, (s, { computed }) => ({ ...s, computed })),
);

export const selectState = (s: { app: AppState }) => s.app;
export const selectDataset = createSelector(selectState, s => s.dataset);
export const selectYear = createSelector(selectState, s => s.year);
export const selectOverrides = createSelector(selectState, s => s.overrides);
export const selectComputed = createSelector(selectState, s => s.computed);
TS

cat > src/app/components/header/header.component.ts << 'TS'
import { Component, EventEmitter, Input, Output } from '@angular/core';

@Component({
  selector: 'app-header',
  templateUrl: './header.component.html',
  styleUrls: ['./header.component.scss']
})
export class HeaderComponent {
  @Input() year!: number;
  @Output() yearChange = new EventEmitter<number>();
  years = [2008, 2012, 2016, 2020, 2024];
}
TS

cat > src/app/components/header/header.component.html << 'HTML'
<header class="header">
  <div class="brand">Electoral College Visualizer</div>
  <div>
    <label>Election Year:</label>
    <select [ngModel]="year" (ngModelChange)="yearChange.emit($event)">
      <option *ngFor="let y of years" [value]="y">{{ y }}</option>
    </select>
  </div>
</header>
HTML

cat > src/app/components/header/header.component.scss << 'SCSS'
.header { display:flex; gap:1rem; align-items:center; padding:0.75rem 1rem; border-bottom:1px solid #ddd; }
.brand { font-weight:700; }
SCSS

cat > src/app/components/electoral-bar/electoral-bar.component.ts << 'TS'
import { Component, Input } from '@angular/core';

@Component({
  selector: 'app-electoral-bar',
  templateUrl: './electoral-bar.component.html',
  styleUrls: ['./electoral-bar.component.scss']
})
export class ElectoralBarComponent {
  @Input() totals: Record<string, number> = {}; // { dem: 270, gop: 268 }
  @Input() colors: Record<string, string> = {}; // { dem: '#1f77b4', gop: '#d62728' }
  get sum() { return Object.values(this.totals).reduce((a,b)=>a+b,0); }
  keys() { return Object.keys(this.totals); }
}
TS

cat > src/app/components/electoral-bar/electoral-bar.component.html << 'HTML'
<div class="bar" *ngIf="sum">
  <div class="segment"
       *ngFor="let k of keys()"
       [style.width.%]="(totals[k]/sum)*100"
       [style.background]="colors[k]"
       [title]="k + ': ' + totals[k]">
  </div>
</div>
<div class="legend">
  <span *ngFor="let k of keys()" class="legend-item">
    <span class="swatch" [style.background]="colors[k]"></span>{{ k }}: {{ totals[k] }}
  </span>
</div>
HTML

cat > src/app/components/electoral-bar/electoral-bar.component.scss << 'SCSS'
.bar { display:flex; height:28px; border-radius:6px; overflow:hidden; box-shadow:inset 0 0 0 1px #ddd; }
.segment { height:100%; }
.legend { display:flex; gap:1rem; margin-top:0.5rem; font-size:0.9rem; }
.swatch { display:inline-block; width:12px; height:12px; margin-right:6px; border:1px solid #0002; vertical-align:middle; }
SCSS

cat > src/app/components/state-controls/state-controls.component.ts << 'TS'
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { AllocationMode } from '../../models';

@Component({
  selector: 'app-state-controls',
  templateUrl: './state-controls.component.html',
  styleUrls: ['./state-controls.component.scss']
})
export class StateControlsComponent {
  @Input() states: string[] = [];
  @Input() overrides: Record<string, AllocationMode> = {};
  @Output() changeMode = new EventEmitter<{ state: string, mode: AllocationMode }>();

  modes: { key: AllocationMode, label: string }[] = [
    { key: 'actual', label: 'Actual (certified)' },
    { key: 'by_district', label: 'By District (+2 statewide)' },
    { key: 'state_proportional', label: 'Statewide Proportional' },
    { key: 'national_popular', label: 'National Popular Winner' },
  ];
}
TS

cat > src/app/components/state-controls/state-controls.component.html << 'HTML'
<div class="panel">
  <h3>State Allocation Modes</h3>
  <div class="row" *ngFor="let s of states">
    <div class="state">{{ s }}</div>
    <select [ngModel]="overrides[s] || 'actual'"
            (ngModelChange)="changeMode.emit({ state: s, mode: $event })">
      <option *ngFor="let m of modes" [value]="m.key">{{ m.label }}</option>
    </select>
  </div>
</div>
HTML

cat > src/app/components/state-controls/state-controls.component.scss << 'SCSS'
.panel { padding:0.75rem; border:1px solid #eee; border-radius:12px; display:flex; flex-direction:column; gap:0.5rem; }
.row { display:grid; grid-template-columns: 64px 1fr; align-items:center; gap:0.5rem; }
.state { font-weight:600; }
SCSS

cat > src/app/components/map-districts/map-districts.component.ts << 'TS'
import { AfterViewInit, Component, ElementRef, Input, OnChanges, SimpleChanges, ViewChild } from '@angular/core';
import * as d3 from 'd3';
import { feature } from 'topojson-client';

@Component({
  selector: 'app-map-districts',
  templateUrl: './map-districts.component.html',
  styleUrls: ['./map-districts.component.scss']
})
export class MapDistrictsComponent implements AfterViewInit, OnChanges {
  @Input() topoUrl: string = 'assets/geo/us-cds-topo.json';
  @Input() perDistrictWinner: Record<string, string> = {}; // 'WA-01' -> 'dem'
  @Input() colors: Record<string, string> = {};
  @ViewChild('svg', { static: true }) svgRef!: ElementRef<SVGSVGElement>;

  private initialized = false;

  async ngAfterViewInit() {
    this.initialized = true;
    await this.render();
  }

  async ngOnChanges(ch: SimpleChanges) {
    if (this.initialized) await this.render();
  }

  private async render() {
    const svg = d3.select(this.svgRef.nativeElement);
    const width = 700, height = 420;
    svg.attr('viewBox', `0 0 ${width} ${height}`);
    svg.selectAll('*').remove();

    let topo: any;
    try {
      topo = await d3.json(this.topoUrl);
    } catch {
      // Fallback message box
      svg.append('text').attr('x', 12).attr('y', 20).text('Add TopoJSON at assets/geo/us-cds-topo.json');
      return;
    }

    const geo: any = feature(topo, topo.objects[Object.keys(topo.objects)[0]]);
    const projection = d3.geoAlbersUsa().fitSize([width, height], geo as any);
    const path = d3.geoPath(projection);

    svg.selectAll('path')
      .data((geo as any).features)
      .enter()
      .append('path')
      .attr('d', path as any)
      .attr('fill', (d: any) => {
        const id = (d.properties?.GEOID || d.properties?.NAME || '').toString();
        const winner = this.perDistrictWinner[id] || 'other';
        return this.colors[winner] || '#ccc';
      })
      .attr('stroke', '#fff')
      .attr('stroke-width', 0.5)
      .append('title')
      .text((d: any) => d.properties?.NAME || d.properties?.GEOID);
  }
}
TS

cat > src/app/components/map-districts/map-districts.component.html << 'HTML'
<svg #svg class="map"></svg>
HTML

cat > src/app/components/map-districts/map-districts.component.scss << 'SCSS'
.map { width:100%; height:auto; background:#fafafa; border:1px solid #eee; border-radius:12px; }
SCSS

cat > src/app/components/map-senate/map-senate.component.ts << 'TS'
import { AfterViewInit, Component, ElementRef, Input, OnChanges, SimpleChanges, ViewChild } from '@angular/core';
import * as d3 from 'd3';
import { feature } from 'topojson-client';

@Component({
  selector: 'app-map-senate',
  templateUrl: './map-senate.component.html',
  styleUrls: ['./map-senate.component.scss']
})
export class MapSenateComponent implements AfterViewInit, OnChanges {
  @Input() topoUrl: string = 'assets/geo/us-states-topo.json';
  @Input() statewideWinner: Record<string, string> = {}; // 'WA' -> 'dem'
  @Input() colors: Record<string, string> = {};
  @ViewChild('svg', { static: true }) svgRef!: ElementRef<SVGSVGElement>;
  private initialized = false;

  async ngAfterViewInit() { this.initialized = true; await this.render(); }
  async ngOnChanges(ch: SimpleChanges) { if (this.initialized) await this.render(); }

  private async render() {
    const svg = d3.select(this.svgRef.nativeElement);
    const width = 700, height = 420;
    svg.attr('viewBox', `0 0 ${width} ${height}`);
    svg.selectAll('*').remove();

    let topo: any;
    try {
      topo = await d3.json(this.topoUrl);
    } catch {
      svg.append('text').attr('x', 12).attr('y', 20).text('Add TopoJSON at assets/geo/us-states-topo.json');
      return;
    }

    const geo: any = feature(topo, topo.objects[Object.keys(topo.objects)[0]]);
    const projection = d3.geoAlbersUsa().fitSize([width, height], geo as any);
    const path = d3.geoPath(projection);

    svg.selectAll('path')
      .data((geo as any).features)
      .enter()
      .append('path')
      .attr('d', path as any)
      .attr('fill', (d: any) => {
        const st = (d.properties?.STUSPS || d.properties?.abbr || '').toString();
        const winner = this.statewideWinner[st] || 'other';
        return this.colors[winner] || '#ccc';
      })
      .attr('stroke', '#fff')
      .attr('stroke-width', 0.75)
      .append('title')
      .text((d: any) => d.properties?.NAME || d.properties?.STUSPS);
  }
}
TS

cat > src/app/components/map-senate/map-senate.component.html << 'HTML'
<svg #svg class="map"></svg>
HTML

cat > src/app/components/map-senate/map-senate.component.scss << 'SCSS'
.map { width:100%; height:auto; background:#fdfdfd; border:1px solid #eee; border-radius:12px; }
SCSS

cat > src/app/app.component.ts << 'TS'
import { Component, OnInit } from '@angular/core';
import { Store } from '@ngrx/store';
import { AllocationService } from './services/allocation.service';
import { DataService } from './services/data.service';
import { selectComputed, selectDataset, selectOverrides, selectYear, setComputed, setDataset, setStateMode, setYear } from './state/app.state';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss']
})
export class AppComponent implements OnInit {
  year$ = this.store.select(selectYear);
  dataset$ = this.store.select(selectDataset);
  computed$ = this.store.select(selectComputed);
  overrides$ = this.store.select(selectOverrides);

  constructor(private store: Store<{ app: any }>, private data: DataService, private alloc: AllocationService) {}

  ngOnInit(): void {
    const ds = this.data.getDataset(2020);
    this.store.dispatch(setDataset({ dataset: ds }));
    this.recompute();
  }

  onYearChange(year: number) {
    const ds = this.data.getDataset(year);
    this.store.dispatch(setYear({ year }));
    this.store.dispatch(setDataset({ dataset: ds }));
    this.recompute();
  }

  onChangeStateMode(evt: { state: string, mode: any }) {
    this.store.dispatch(setStateMode(evt));
    this.recompute();
  }

  recompute() {
    const state = (this.store as any).source.value.app; // simple access
    if (!state.dataset) return;
    const result = this.alloc.compute(state.dataset, state.overrides);
    this.store.dispatch(setComputed({ computed: result }));
  }
}
TS

cat > src/app/app.component.html << 'HTML'
<app-header [year]="(year$|async)!" (yearChange)="onYearChange($event)"></app-header>

<main class="layout" *ngIf="(dataset$|async) as dataset">
  <section class="top">
    <app-electoral-bar
      [totals]="(computed$|async)?.totalByCandidate || {}"
      [colors]="Object.fromEntries(dataset.meta.candidates.map(c => [c.id, c.color]))">
    </app-electoral-bar>
  </section>

  <section class="maps">
    <div>
      <h3>House Districts (1 EV each)</h3>
      <app-map-districts
        [perDistrictWinner]="buildPerDistrictWinners((dataset$|async)?.districtResults, (computed$|async)?.perState)"
        [colors]="Object.fromEntries(dataset.meta.candidates.map(c => [c.id, c.color]))">
      </app-map-districts>
    </div>
    <div>
      <h3>Senate EVs (2 per state)</h3>
      <app-map-senate
        [statewideWinner]="buildStatewideWinners(dataset.statePopularVotes)"
        [colors]="Object.fromEntries(dataset.meta.candidates.map(c => [c.id, c.color]))">
      </app-map-senate>
    </div>
  </section>

  <aside class="controls">
    <app-state-controls
      [states]="Object.keys(dataset.evMetaByState)"
      [overrides]="(overrides$|async) || {}"
      (changeMode)="onChangeStateMode($event)">
    </app-state-controls>
  </aside>
</main>
HTML

cat > src/app/app.component.scss << 'SCSS'
.layout { display:grid; grid-template-columns: 1fr 360px; gap:1rem; padding:1rem; }
.top { grid-column: 1 / -1; }
.maps { display:grid; grid-template-columns: 1fr 1fr; gap:1rem; }
.controls { align-self:start; position:sticky; top:0.75rem; }

h3 { margin:0.25rem 0 0.5rem; }
SCSS

cat > src/main.ts << 'TS'
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { provideAnimations } from '@angular/platform-browser/animations';
import { AppComponent } from './app/app.component';
import { provideStore } from '@ngrx/store';
import { reducer } from './app/state/app.state';
import { importProvidersFrom } from '@angular/core';
import { FormsModule } from '@angular/forms';

bootstrapApplication(AppComponent, {
  providers: [
    provideRouter([]),
    provideAnimations(),
    provideStore({ app: reducer }),
    importProvidersFrom(FormsModule),
  ]
});
TS

cat > src/assets/geo/README.md << 'MD'
# Geo assets placeholder

Place valid TopoJSON files here and update component `topoUrl` inputs if you change names:

- `us-states-topo.json` — States boundaries with properties including `STUSPS` (two-letter postal code). You can convert from a GeoJSON using `mapshaper` or `topojson` CLI.
- `us-cds-topo.json` — Congressional Districts (current cycle). Ensure features contain an id in `properties.GEOID` or `properties.NAME` like `WA-01`.

Example conversion (GeoJSON -> TopoJSON):

```bash
npx -y mapshaper states.geojson -o format=topojson us-states-topo.json
npx -y mapshaper cds.geojson -o format=topojson us-cds-topo.json
```
MD

# 5) Final hints
echo "\nProject created. Next steps:\n1) cd $APP_NAME\n2) Place TopoJSON files into src/assets/geo/\n3) npm start\n" 

TS

cat > NOTES.md << 'MD'
## How allocation modes are computed

**actual**: uses the certified EV distribution per state from your dataset (`actualEVCast`).

**by_district**: awards 1 EV per congressional district to the district-level winner, plus the 2 senate EVs to the statewide popular-vote winner.

**state_proportional**: splits *all* of a state's EVs among candidates by the **Hamilton (largest remainder)** method, based on the *statewide* popular vote share.

**national_popular**: gives *all* EVs of the state to the **national** popular-vote winner (NPVIC-style). If you prefer a national **proportional** variant, swap `national_popular` logic to a Hamilton allocation using `nationalTotals`.

## Plugging real data
- Load historical certified results per state into `actualEVCast` (by year).
- Load statewide vote totals into `statePopularVotes`.
- Load congressional-district results into `districtResults`. For at-large states, use one district (`AK-AL`, `WY-AL`, etc.).

You may store multiple years and expose a year selector that refetches the dataset.

## Extending the UI
- Add per-state EV breakdown tooltip by binding `computed.perState[STATE]` into map `title`/popover.
- Add a reset button (dispatch `resetOverrides`).
- Add a “preset” switch to apply a mode to all states at once.
- Add export to JSON / shareable URL by serializing `overrides`.
MD
