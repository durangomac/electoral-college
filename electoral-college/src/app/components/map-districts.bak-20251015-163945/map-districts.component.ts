import { Component, ElementRef, Input, OnChanges, ViewChild, SimpleChanges, AfterViewInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import * as d3 from 'd3';
import { feature } from 'topojson-client';

// --- Hover lens (magnifier) config ---
const LENS_ENABLED = true;
const LENS_RADIUS = 20;       // px radius of the circular lens
const LENS_SCALE  = 6;        // how much to magnify inside the lens

const FIPS_TO_USPS: Record<string, string> = {
  "01":"AL","02":"AK","04":"AZ","05":"AR","06":"CA","08":"CO","09":"CT","10":"DE","11":"DC",
  "12":"FL","13":"GA","15":"HI","16":"ID","17":"IL","18":"IN","19":"IA","20":"KS","21":"KY",
  "22":"LA","23":"ME","24":"MD","25":"MA","26":"MI","27":"MN","28":"MS","29":"MO","30":"MT",
  "31":"NE","32":"NV","33":"NH","34":"NJ","35":"NM","36":"NY","37":"NC","38":"ND","39":"OH",
  "40":"OK","41":"OR","42":"PA","44":"RI","45":"SC","46":"SD","47":"TN","48":"TX","49":"UT",
  "50":"VT","51":"VA","53":"WA","54":"WV","55":"WI","56":"WY"
};
// Normalize incoming winner map keys to match feature keys from keyFromProps
function normalizeDistrictKey(k: string): string {
  if (!k) return k as any;
  let s = String(k).trim().toUpperCase();
  // Compact "AL01" → "AL-01"
  if (/^[A-Z]{2}\d{2}$/.test(s)) s = s.slice(0,2) + '-' + s.slice(2);
  // Pure FIPS+district like "0803" → "CO-03"
  if (/^\d{4}$/.test(s)) {
    const st = FIPS_TO_USPS[s.slice(0,2)] || '';
    const dd = s.slice(2);
    if (st) return `${st}-${dd}`;
  }
  // Hyphenated with 1–2 digit district → pad to two
  const m = s.match(/^([A-Z]{2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2,'0')}`;
  // Handle at-large variants like "AK-0", "AK-00" → "AK-AL"
  const m2 = s.match(/^([A-Z]{2})-(0|00|AL)$/);
  if (m2) return `${m2[1]}-AL`;
  return s;
}
function districtToLabel(d: any): string | null {
  if (d == null) return null;
  const s = String(d).trim();
  if (!s) return null;
  if (s === 'AL' || s === 'al' || s === '0' || s === '00') return 'AL';
  const n = Number(s);
  if (!Number.isNaN(n)) return String(Math.trunc(n)).padStart(2, '0');
  if (/^\d{1,2}$/.test(s)) return s.padStart(2, '0');
  return s.toUpperCase();
}
function keyFromProps(p: any): string | null {
  if (!p) return null;

  // 1) direct precomputed key
  if (typeof p.district_key === 'string' && p.district_key.trim()) {
    return normalizeDistrictKey(p.district_key);
  }

  // 2) try explicit USPS first
  const usps = (p.STUSPS || p.STATEABBR || p.state_abbr || '').toString().trim().toUpperCase();

  // 3) try FIPS from many fields (or derive from GEOID)
  const fipsRaw = (p.STATEFP ?? p.STATE ?? p.statefp ?? '').toString();
  const fipsFromGeoId = (p.GEOID || p.GEOID20 || p.geoid || '').toString().match(/^\d{4,5}$/)
    ? (p.GEOID || p.GEOID20 || p.geoid).toString().slice(0, 2)
    : '';
  const fips = (fipsRaw && /^\d{1,2}$/.test(fipsRaw) ? fipsRaw.padStart(2, '0') : '') || fipsFromGeoId;
  const abbr = usps || FIPS_TO_USPS[fips];

  // 4) district code from multiple generations
  const cdRaw = p.CD118FP ?? p.CD117FP ?? p.CD116FP ?? p.CD115FP ?? p.CD ?? p.DISTRICT ?? null;

  // 4a) if not present, try slicing from GEOID (common in many TopoJSONs)
  let cd = cdRaw;
  const geo = (p.GEOID || p.GEOID20 || p.geoid || '').toString();
  if (cd == null) {
    if (/^\d{4}$/.test(geo)) cd = geo.slice(2);         // SS DD
    else if (/^\d{5}$/.test(geo)) cd = geo.slice(2, 4);  // sometimes SS 0 DD
  }

  // 4b) last resort: parse from NAME
  if (cd == null && typeof p.NAME === 'string') {
    const m = p.NAME.match(/District\s+(\d{1,2})/i);
    if (m) cd = m[1];
  }

  // 4c) handle at-large aliases
  if (cd === '0' || cd === '00') cd = 'AL';

  if (abbr && cd != null && String(cd).length) {
    return `${abbr}-${districtToLabel(cd)}`;
  }

  // If we still can't form a key but GEOID is SSDD, produce from it
  if (/^\d{4}$/.test(geo)) {
    const st = FIPS_TO_USPS[geo.slice(0, 2)];
    const dd = districtToLabel(geo.slice(2));
    if (st && dd) return `${st}-${dd}`;
  }

  return null;
}

@Component({
  selector: 'app-map-districts',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './map-districts.component.html',
  styleUrls: ['./map-districts.component.scss']
})
export class MapGenericComponent implements OnChanges, AfterViewInit {

  private _geojson: any = null;
  keyedFeatures: any[] = [];

  @Input()
  set geojson(v: any) {
    this._geojson = v;
    this.recomputeKeyedFeatures();
    // parent-driven geojson changes should not cause re-entrant renders
    this.updateColors();
  }
  get geojson() { return this._geojson; }

  private _topoUrl = 'assets/geo/us-cds-topo.json';
  private _perDistrictWinner: Record<string, string> = {};
  private _colors: Record<string, string> = {};

  @Input()
  set topoUrl(v: string) {
    const next = v || 'assets/geo/us-cds-topo.json';
    if (next !== this._topoUrl) {
      this._topoUrl = next;
      // schedule a re-render for a new topo source
      this.queueRender();
    }
  }
  get topoUrl() { return this._topoUrl; }

  @Input()
  set perDistrictWinner(v: Record<string, string>) {
    const src = v || {};
    const norm: Record<string, string> = {};
    for (const [k, val] of Object.entries(src)) {
      const nk = normalizeDistrictKey(k);
      norm[nk] = val as string;
    }
    // Decide redraw vs recolor based on key set signature
    const sig = Object.keys(norm).sort().join(',');
    this._perDistrictWinner = norm;
    if (sig !== this.lastWinnerKeySig) {
      this.lastWinnerKeySig = sig;
      this.queueRender();
    } else {
      this.updateColors();
    }
  }
  get perDistrictWinner() { return this._perDistrictWinner; }

  @Input()
  set colors(v: Record<string, string>) {
    this._colors = v || {};
    // colors changed → refresh fills
    this.updateColors();
  }
  get colors() { return this._colors; }

  /** If true, when no winners are provided for any district, draw all districts neutral so the map is visible. */
  @Input() drawAllWhenEmpty = true;
  /** External sizing so district map can match state map */
  @Input() width = 700;
  @Input() height = 420;

  @ViewChild('svg', { static: true }) svgRef!: ElementRef<SVGSVGElement>;

  private topoCache = new Map<string, any>();
  private topoInFlight = new Map<string, Promise<any>>();
  private lastTopoUrl: string | null = null;
  private renderPending = false;
  private lastWinnerKeySig = '';

  // Lens elements
  private lensGroup: d3.Selection<SVGGElement, unknown, null, undefined> | null = null;
  private lensClipCircle: d3.Selection<SVGCircleElement, unknown, null, undefined> | null = null;
  private lensOutline: d3.Selection<SVGCircleElement, unknown, null, undefined> | null = null;

  private recomputeKeyedFeatures() {
    const feats = (this._geojson && Array.isArray(this._geojson.features)) ? this._geojson.features : [];
    this.keyedFeatures = feats.filter((f: any) => !!keyFromProps(f?.properties || {}));
  }

  ngOnChanges(changes: SimpleChanges): void {
    // Only re-render when topoUrl input changes
    if (changes['topoUrl']) {
      this.queueRender();
    }
    // If geojson is passed from parent, refresh filtered list and recolor
    if (changes['geojson']) {
      this.recomputeKeyedFeatures();
      this.updateColors();
    } else {
      // For color/winner changes handled by setters, just recolor
      this.updateColors();
    }
  }

  ngAfterViewInit(): void {
    // Ensure one render when the SVG is ready
    this.queueRender();
  }

  private updateColors() {
    if (!this.svgRef?.nativeElement) return;
    try {
      const svgSel = d3.select(this.svgRef.nativeElement);
      if (svgSel.selectAll('path.district[data-key]').empty()) {
      // No paths yet; updateColors() called before first render is complete. Safe to ignore.
      }
      svgSel.selectAll('path.district[data-key]')
        .attr('fill', (d: any) => this.getFillColor(d));
    } catch (e) {
      console.warn('[map-districts] updateColors() failed:', e);
    }
  }

  private queueRender() {
    if (!this.svgRef?.nativeElement) return;
    if (this.renderPending) return;
    this.renderPending = true;
    Promise.resolve().then(() => { this.renderPending = false; this.render(); });
  }

  private async loadTopoWithFallbacks(primaryUrl: string | undefined | null): Promise<{ topo: any, usedUrl: string }> {
    // Normalize input; fall back to the input property default
    let p = (typeof primaryUrl === 'string' && primaryUrl.length) ? primaryUrl : this.topoUrl;

    const candidates = new Set<string>();
    const add = (u: string) => { if (u) candidates.add(u); };

    // Primary
    add(p);

    // Flip .topo.json <-> .json when applicable
    if (typeof p === 'string') {
      if (p.endsWith('.topo.json')) add(p.replace(/\.topo\.json$/, '.json'));
      else if (p.endsWith('.json')) add(p.replace(/\.json$/, '.topo.json'));
    }

    // Add leading-slash variants (handles base-href/subpaths)
    for (const u of Array.from(candidates)) {
      if (!u.startsWith('/')) add('/' + u);
    }

    // Serve from cache if available
    for (const url of candidates) {
      if (this.topoCache.has(url)) {
        return { topo: this.topoCache.get(url), usedUrl: url };
      }
    }

    // Share in-flight requests to avoid parallel fetch storms
    const fetchTopo = async (url: string) => {
      const existing = this.topoInFlight.get(url);
      if (existing) return existing;
      const p = d3.json(url as any)
        .then(t => {
          this.topoInFlight.delete(url);
          if (t && (t as any).objects && Object.keys((t as any).objects).length) {
            this.topoCache.set(url, t);
            return t;
          }
          throw new Error('Invalid TopoJSON (no objects)');
        })
        .catch(err => {
          this.topoInFlight.delete(url);
          throw err;
        });
      this.topoInFlight.set(url, p);
      return p;
    };

    let lastErr: any;
    for (const url of candidates) {
      try {
        const t = await fetchTopo(url);
        if (url !== p) console.warn('[map-districts] using fallback topo URL:', url);
        return { topo: t, usedUrl: url };
      } catch (e) {
        lastErr = e;
        console.warn('[map-districts] topo candidate failed:', url, e);
      }
    }
    throw lastErr ?? new Error('All topo candidates failed');
  }

  private async render() {
    const svgSel = d3.select(this.svgRef.nativeElement);
    const width = this.width;
    const height = this.height;
    svgSel.attr('viewBox', `0 0 ${width} ${height}`)
          .attr('width', '100%')
          .attr('height', height);
    svgSel.selectAll('*').remove();

    let topo: any;
    try {
      const { topo: t, usedUrl } = await this.loadTopoWithFallbacks(this.topoUrl);
      topo = t;
      this.lastTopoUrl = usedUrl;
    } catch (e) {
      console.error('[map-districts] failed to load topo (all attempts):', this.topoUrl || '(unset)', e);
      svgSel.append('text').attr('x', 12).attr('y', 24)
        .attr('fill', 'crimson')
        .text(`Missing or invalid TopoJSON near ${this.topoUrl}`);
      return;
    }

    const objectKeys = Object.keys(topo.objects);
    const preferredKey =
      objectKeys.find(k => /cd|congress|district/i.test(k)) ??
      objectKeys.find(k => /house|lower/i.test(k)) ??
      objectKeys[0];
    const geo: any = feature(topo, topo.objects[preferredKey]);
    // Avoid setter here to prevent queueRender() from re-entering render()
    this._geojson = geo;
    this.recomputeKeyedFeatures();
    const projection = d3.geoAlbersUsa().fitSize([width, height], geo as any);
    const path = d3.geoPath(projection);

    // Use the filtered keyedFeatures; only include features that have a current winner
    let features: any[] = this.keyedFeatures.filter(f => {
      const k = keyFromProps(f?.properties || {}) as string | null;
      return !!(k && this._perDistrictWinner && this._perDistrictWinner[k]);
    });
    if ((!features || features.length === 0) && this.drawAllWhenEmpty) {
      console.warn('[map-districts] No matching district winners; drawing all districts neutral for visibility.');
      features = this.keyedFeatures.slice();
    }

    // Filter out any features whose projected path is invalid (guards against MNaN errors)
    const safeFeatures = features.filter((f: any) => {
      try {
        const d = path(f as any) as unknown as string;
        return typeof d === 'string' && d.length > 0 && d.indexOf('NaN') === -1;
      } catch {
        return false;
      }
    });

    // Main map group
    const g = svgSel.append('g').attr('class', 'main');

    g.selectAll('path')
      .data(safeFeatures)
      .enter()
      .append('path')
      .attr('class', 'district')
      .attr('data-key', (d: any) => keyFromProps(d?.properties || {}) as any)
      .attr('d', path as any)
      // Set neutral fill on initial draw; updateColors() will repaint with latest winners
      .attr('fill', '#eee')
      .attr('stroke', '#fff')
      .attr('stroke-width', 0.5)
      .append('title')
      .text((d: any) => keyFromProps(d?.properties || {}) || d.properties?.NAME || d.properties?.GEOID || '');

    // ensure initial fill uses the latest inputs
    this.updateColors();

    // --- Lens (magnifier) overlay ---
    if (LENS_ENABLED) {
      // defs + clipPath with a circle
      const defs = svgSel.append('defs');
      const clip = defs.append('clipPath')
        .attr('id', 'districts-lens-clip');
      this.lensClipCircle = clip.append('circle')
        .attr('cx', -9999)
        .attr('cy', -9999)
        .attr('r', LENS_RADIUS);

      // group that renders a second set of paths, clipped by the circle
      this.lensGroup = svgSel.append('g')
        .attr('class', 'lens')
        .attr('clip-path', 'url(#districts-lens-clip)')
        .style('pointer-events', 'none')
        .style('display', 'none');

      // duplicate the district paths inside the lens
      this.lensGroup.selectAll('path')
        .data(safeFeatures)
        .enter()
        .append('path')
        .attr('class', 'district')
        .attr('data-key', (d: any) => keyFromProps(d?.properties || {}) as any)
        .attr('d', path as any)
        // Set neutral fill on initial draw; updateColors() will repaint with latest winners
        .attr('fill', '#eee')
        .attr('stroke', '#fff')
        .attr('stroke-width', 0.5);

      // visible outline of the lens
      this.lensOutline = svgSel.append('circle')
        .attr('class', 'lens-outline')
        .attr('cx', -9999)
        .attr('cy', -9999)
        .attr('r', LENS_RADIUS)
        .attr('fill', 'none')
        .attr('stroke', '#333')
        .attr('stroke-width', 1)
        .style('pointer-events', 'none')
        .style('display', 'none');

      // mouse handlers to move/activate the lens
      svgSel.on('mousemove.lens', (ev: MouseEvent) => this.updateLensPosition(ev))
            .on('mouseleave.lens', () => this.hideLens());

      // repaint lens paths too
      this.updateColors();
    }
  }

  private updateLensPosition(ev: MouseEvent) {
    if (!this.lensGroup || !this.lensClipCircle || !this.lensOutline) return;
    const svgEl = this.svgRef.nativeElement;
    const [mx, my] = d3.pointer(ev, svgEl);

    // show lens elements
    this.lensGroup.style('display', null);
    this.lensOutline.style('display', null);

    // move the clip circle and its outline to cursor
    this.lensClipCircle
      .attr('cx', mx)
      .attr('cy', my)
      .attr('r', LENS_RADIUS);
    this.lensOutline
      .attr('cx', mx)
      .attr('cy', my)
      .attr('r', LENS_RADIUS);

    // scale around the cursor position: T(mx,my) * S(scale) * T(-mx,-my)
    const tx1 = mx, ty1 = my, s = LENS_SCALE, tx2 = -mx, ty2 = -my;
    this.lensGroup.attr('transform', `translate(${tx1},${ty1}) scale(${s}) translate(${tx2},${ty2})`);
  }

  private hideLens() {
    if (!this.lensGroup || !this.lensClipCircle || !this.lensOutline) return;
    this.lensGroup.style('display', 'none');
    this.lensOutline.style('display', 'none');
    this.lensClipCircle.attr('cx', -9999).attr('cy', -9999);
  }

  getFillColor(feature: any): string {
    try {
      const key = keyFromProps(feature?.properties || {}) || '';
      const winner = key ? this._perDistrictWinner?.[key] : undefined;
      // debug: console.debug('[map-districts] key', key, 'winner', winner);
      return winner ? (this._colors?.[winner] || '#bbb') : '#eee';
    } catch (e) {
      console.warn('[map-districts] getFillColor error:', e);
      return '#ccc';
    }
  }

  pathGenerator(feature: any): string {
    try {
      // Use the same projection and path logic as render()
      const projection = d3.geoAlbersUsa().fitSize([this.width, this.height], { type: 'FeatureCollection', features: [feature] } as any);
      const path = d3.geoPath(projection);
      return path(feature) || '';
    } catch (e) {
      console.warn('[map-districts] pathGenerator error:', e);
      return '';
    }
  }
}
