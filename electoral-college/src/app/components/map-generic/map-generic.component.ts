import { Component, ElementRef, Input, OnChanges, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import * as d3 from 'd3';
import { feature } from 'topojson-client';

const FIPS_TO_USPS: Record<string, string> = {
  "01":"AL","02":"AK","04":"AZ","05":"AR","06":"CA","08":"CO","09":"CT","10":"DE","11":"DC",
  "12":"FL","13":"GA","15":"HI","16":"ID","17":"IL","18":"IN","19":"IA","20":"KS","21":"KY",
  "22":"LA","23":"ME","24":"MD","25":"MA","26":"MI","27":"MN","28":"MS","29":"MO","30":"MT",
  "31":"NE","32":"NV","33":"NH","34":"NJ","35":"NM","36":"NY","37":"NC","38":"ND","39":"OH",
  "40":"OK","41":"OR","42":"PA","44":"RI","45":"SC","46":"SD","47":"TN","48":"TX","49":"UT",
  "50":"VT","51":"VA","53":"WA","54":"WV","55":"WI","56":"WY"
};

type MapType = 'districts' | 'state';

@Component({
  selector: 'app-map-generic',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './map-generic.component.html',
  styleUrls: ['./map-generic.component.scss']
})
export class MapGenericComponent implements OnChanges {
  @Input() mapType: MapType = 'districts';
  @Input() topoUrl!: string;
  @Input() winnerMap!: Record<string, string>;
  @Input() colorMap!: Record<string, string>;
  @Input() labelsByKey?: Record<string, string> | null;
  @Input() labels?: Record<string, string> | null;

  @ViewChild('svg', { static: true }) svgRef!: ElementRef<SVGSVGElement>;

  // Keep stable references for zoom reset
  private zoom?: d3.ZoomBehavior<SVGSVGElement, unknown>;
  private svgSel?: d3.Selection<SVGSVGElement, unknown, null, undefined>;
  private gSel?: d3.Selection<SVGGElement, unknown, null, undefined>;

  private topoCache = new Map<string, any>();
  private renderPending = false;
  private geojson: any = null;

  ngOnChanges(): void {
    if (this.geojson) this.updateColors();
    if (this.renderPending) return;
    this.renderPending = true;
    Promise.resolve().then(() => { this.renderPending = false; this.render(); });
  }

  private districtToLabel(d: any): string | null {
    if (d == null) return null;
    const s = String(d).trim();
    if (!s) return null;
    if (s === 'AL' || s === 'al' || s === '0' || s === '00') return 'AL';
    const n = Number(s);
    if (!Number.isNaN(n)) return String(Math.trunc(n)).padStart(2, '0');
    if (/^\d{1,2}$/.test(s)) return s.padStart(2, '0');
    return s.toUpperCase();
  }

  private normalizeDistrictKey(k: string): string {
    if (!k) return k as any;
    let s = String(k).trim().toUpperCase();
    if (/^[A-Z]{2}\d{2}$/.test(s)) s = s.slice(0,2) + '-' + s.slice(2);
    if (/^\d{4}$/.test(s)) {
      const st = FIPS_TO_USPS[s.slice(0,2)] || '';
      const dd = s.slice(2);
      if (st) return `${st}-${dd}`;
    }
    const m = s.match(/^([A-Z]{2})-(\d{1,2})$/);
    if (m) return `${m[1]}-${m[2].padStart(2,'0')}`;
    const m2 = s.match(/^([A-Z]{2})-(0|00|AL)$/);
    if (m2) return `${m2[1]}-AL`;
    return s;
  }

  private keyFromProps(props: any): string | null {
    // Normalize to two-letter USPS state and (for districts) a two-char district label
    if (!props) return null;

    if (this.mapType === 'state') {
      // State-only shapes
      const st1 = (props?.STUSPS || props?.state || props?.STATE || '')
        .toString()
        .toUpperCase();
      if (st1) return st1;
      const fips = (props?.STATEFP || props?.STATE || props?.statefp || '')
        .toString()
        .padStart(2, '0');
      return FIPS_TO_USPS[fips] || null;
    }

    // District shapes
    let st = (props?.STUSPS || props?.state || props?.STATE || '')
      .toString()
      .toUpperCase();
    if (!st) {
      const fips = (props?.STATEFP || props?.STATE || props?.statefp || '')
        .toString()
        .padStart(2, '0');
      st = FIPS_TO_USPS[fips] || '';
    }

    // Prefer explicit CD fields; fall back to GEOID last two chars
    let rawCd: any =
      props?.CD118FP ?? props?.CD117FP ?? props?.CD116FP ?? props?.CD115FP ??
      props?.CD ?? props?.DISTRICT ?? props?.SLDLST ?? props?.SLDUST;

    if (rawCd == null && props?.GEOID != null) {
      const geoid = String(props.GEOID).trim();
      // Typical Congressional GEOID is 4 digits: SSCC (state FIPS + 2-digit CD)
      if (/^\d{4,5}$/.test(geoid)) {
        rawCd = geoid.slice(-2); // take trailing two digits
      }
    }

    const dLab = this.districtToLabel(rawCd);
    if (!st || !dLab) return null;
    return `${st}-${dLab}`;
  }

  private getFillColor = (f: any): string => {
    try {
      const props = f?.properties || {};
      const rawKey = this.keyFromProps(props) || '';
      const key = this.mapType === 'districts' ? this.normalizeDistrictKey(rawKey) : rawKey;
      const w = key ? this.winnerMap?.[key] : '';
      if (!w) return '#eee';
      const c = this.colorMap?.[w] || '#bbb';
      return c;
    } catch (err) {
      console.warn('[map-generic] getFillColor failed:', err);
      return '#ccc';
    }
  };

  private async loadTopoWithFallbacks(primaryUrl: string | undefined | null): Promise<any> {
    const p = (typeof primaryUrl === 'string' && primaryUrl.length) ? primaryUrl : this.topoUrl;
    const candidates = new Set([p]);
    if (p.endsWith('.topo.json')) candidates.add(p.replace(/\.topo\.json$/, '.json'));
    else if (p.endsWith('.json')) candidates.add(p.replace(/\.json$/, '.topo.json'));
    for (const u of [...candidates]) if (!u.startsWith('/')) candidates.add('/' + u);

    for (const url of candidates) {
      if (this.topoCache.has(url)) return this.topoCache.get(url);
    }

    for (const url of candidates) {
      try {
        const t = await d3.json(url as any);
        if (t && (t as any).objects && Object.keys((t as any).objects).length) {
          this.topoCache.set(url, t);
          return t;
        }
      } catch (e) {
        console.warn('[map-generic] topo candidate failed:', url, e);
      }
    }
    throw new Error('All topo candidates failed');
  }

  private async render() {
    const svgEl = this.svgRef.nativeElement;
    this.svgSel = d3.select(svgEl);
    const svgSel = this.svgSel;
    const parent = svgEl.parentElement;
    const width = parent ? parent.clientWidth || 960 : 960;
    const height = Math.round(width * 0.6);

    svgSel
      .attr('viewBox', `0 0 ${width} ${height}`)
      .style('width', '100%')
      .style('height', 'auto')
      .style('display', 'block')
      .style('overflow', 'hidden');

    // Clear any prior content
    svgSel.selectAll('*').remove();

    // Load topojson (with fallbacks/caching)
    let topo: any;
    try {
      topo = await this.loadTopoWithFallbacks(this.topoUrl);
    } catch (e) {
      console.error('[map-generic] failed to load topo:', this.topoUrl || '(unset)', e);
      svgSel.append('text')
        .attr('x', 12)
        .attr('y', 24)
        .attr('fill', 'crimson')
        .text(`Missing or invalid TopoJSON near ${this.topoUrl}`);
      return;
    }

    const objectKey = Object.keys(topo.objects)[0];
    const geo: any = feature(topo, topo.objects[objectKey]);
    this.geojson = geo;

    const projection = d3.geoAlbersUsa().fitSize([width, height], geo as any);
    const path = d3.geoPath(projection);

    // Container group that will be transformed by the zoom
    this.gSel = svgSel.append('g');
    const g = this.gSel;

    g.selectAll('path')
      .data((geo as any).features)
      .enter()
      .append('path')
      .attr('d', path as any)
      .attr('class', 'unit')
      .attr('fill', this.getFillColor as any)
      .attr('stroke', '#fff')
      .attr('stroke-width', 0.75)
      .append('title')
      .text((d: any) => {
        const props = d.properties || {};
        const rawKey = this.keyFromProps(props) || '';
        const key = this.mapType === 'districts' ? this.normalizeDistrictKey(rawKey) : rawKey;
        const label = key && this.labelsByKey ? this.labelsByKey[key] : '';
        if (label) return label;
        const w = key ? this.winnerMap?.[key] : '';
        return w ? `${key}: ${w}` : key || '(unknown)';
      });

    // Optional on-map captions for state maps when labelsByKey provided
    if (this.labelsByKey && this.mapType === 'state') {
      g.selectAll('text.caption')
        .data((geo as any).features)
        .enter()
        .append('text')
        .attr('class', 'caption')
        .attr('text-anchor', 'middle')
        .attr('font-size', 10)
        .attr('fill', '#111')
        .attr('pointer-events', 'none')
        .attr('x', (d: any) => (path.centroid(d)[0]))
        .attr('y', (d: any) => (path.centroid(d)[1]))
        .text((d: any) => {
          const key = this.keyFromProps(d.properties || {}) || '';
          return (key && this.labelsByKey![key]) ? this.labelsByKey![key] : '';
        });
    }

    // Create a SINGLE zoom instance and store it for reuse
    const zoomBehavior = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 8])
      .extent([[0, 0], [width, height]])
      .translateExtent([[0, 0], [width, height]])
      .on('zoom', (event) => {
        if (this.gSel) {
          this.gSel.attr('transform', event.transform as any);
        }
      });

    // Store for resetZoom() and attach to the same svg selection
    this.zoom = zoomBehavior;
    svgSel.call(zoomBehavior as any);
  }

  private updateColors() {
    if (!this.geojson || !this.svgRef?.nativeElement) return;
    try {
      const svgSel = d3.select(this.svgRef.nativeElement);
      svgSel.selectAll('path.unit')
        .transition()
        .duration(250)
        .attr('fill', this.getFillColor as any);
    } catch (e) {
      console.warn('[map-generic] updateColors() failed:', e);
    }
  }

  /** Resets zoom and pan to original centered projection */
  public resetZoom(): void {
    try {
      if (!this.svgSel || !this.zoom) {
        console.warn('[map-generic] resetZoom() no zoom instance');
        return;
      }

      // Immediately clear any transform on the content group (visual snap-back),
      // then animate the zoom behavior state back to identity so subsequent
      // gestures start from a clean slate.
      if (this.gSel) {
        this.gSel.interrupt().attr('transform', null);
      }

      this.svgSel
        .interrupt()
        .transition()
        .duration(600)
        .call(this.zoom.transform, d3.zoomIdentity as any);

      console.log('[map-generic] resetZoom() → zoomIdentity applied');
    } catch (e) {
      console.warn('[map-generic] resetZoom() failed:', e);
    }
  }
}
