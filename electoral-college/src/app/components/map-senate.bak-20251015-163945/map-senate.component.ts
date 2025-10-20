const FIPS_TO_USPS: Record<string, string> = {
  "01":"AL","02":"AK","04":"AZ","05":"AR","06":"CA","08":"CO","09":"CT","10":"DE","11":"DC",
  "12":"FL","13":"GA","15":"HI","16":"ID","17":"IL","18":"IN","19":"IA","20":"KS","21":"KY",
  "22":"LA","23":"ME","24":"MD","25":"MA","26":"MI","27":"MN","28":"MS","29":"MO","30":"MT",
  "31":"NE","32":"NV","33":"NH","34":"NJ","35":"NM","36":"NY","37":"NC","38":"ND","39":"OH",
  "40":"OK","41":"OR","42":"PA","44":"RI","45":"SC","46":"SD","47":"TN","48":"TX","49":"UT",
  "50":"VT","51":"VA","53":"WA","54":"WV","55":"WI","56":"WY"
};
import { Component, ElementRef, Input, OnChanges, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import * as d3 from 'd3';
import { feature } from 'topojson-client';

@Component({
  selector: 'app-map-senate',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './map-senate.component.html',
  styleUrls: ['./map-senate.component.scss']
})
export class MapGenericComponent implements OnChanges {
  @Input() topoUrl: string = 'assets/geo/us-states-topo.json';
  @Input() statewideWinner!: Record<string, string>;
  @Input() colors!: Record<string, string>;

  @ViewChild('svg', { static: true }) svgRef!: ElementRef<SVGSVGElement>;

  private topoCache = new Map<string, any>();
  private lastTopoUrl: string | null = null;
  private renderPending = false;

  public geojson: any = null;

  ngOnChanges(): void {
    if (this.geojson) {
      this.updateColors();
    }
    if (this.renderPending) return;
    this.renderPending = true;
    Promise.resolve().then(() => { this.renderPending = false; this.render(); });
  }

  private async loadTopoWithFallbacks(primaryUrl: string | undefined | null): Promise<{ topo: any, usedUrl: string }> {
    let p = (typeof primaryUrl === 'string' && primaryUrl.length) ? primaryUrl : this.topoUrl;

    const candidates = new Set<string>();
    const add = (u: string) => { if (u) candidates.add(u); };

    add(p);
    if (typeof p === 'string') {
      if (p.endsWith('.topo.json')) add(p.replace(/\.topo\.json$/, '.json'));
      else if (p.endsWith('.json')) add(p.replace(/\.json$/, '.topo.json'));
    }
    for (const u of Array.from(candidates)) {
      if (!u.startsWith('/')) add('/' + u);
    }

    for (const url of candidates) {
      if (this.topoCache.has(url)) {
        return { topo: this.topoCache.get(url), usedUrl: url };
      }
    }

    let lastErr: any;
    for (const url of candidates) {
      try {
        const t = await d3.json(url as any);
        if (t && (t as any).objects && Object.keys((t as any).objects).length) {
          this.topoCache.set(url, t);
          if (url !== p) console.warn('[map-senate] using fallback topo URL:', url);
          return { topo: t, usedUrl: url };
        } else {
          console.warn('[map-senate] topo lacked objects:', url);
        }
      } catch (e) {
        lastErr = e;
        console.warn('[map-senate] topo candidate failed:', url, e);
      }
    }
    throw lastErr ?? new Error('All topo candidates failed');
  }

  private async render() {
    const svgEl = this.svgRef.nativeElement;
    const svgSel = d3.select(svgEl);
    const parent = svgEl.parentElement;
    const width = parent ? parent.clientWidth || 960 : 960;
    const height = Math.round(width * 0.6);
    svgSel.attr('viewBox', `0 0 ${width} ${height}`)
          .attr('width', width)
          .attr('height', height)
          .style('max-width', '100%')
          .style('height', 'auto');
    svgSel.selectAll('*').remove();

    let topo: any;
    try {
      const { topo: t, usedUrl } = await this.loadTopoWithFallbacks(this.topoUrl);
      topo = t;
      this.lastTopoUrl = usedUrl;
    } catch (e) {
      console.error('[map-senate] failed to load topo (all attempts):', this.topoUrl || '(unset)', e);
      svgSel.append('text').attr('x', 12).attr('y', 24)
        .attr('fill', 'crimson')
        .text(`Missing or invalid TopoJSON near ${this.topoUrl}`);
      return;
    }

    const objectKey = Object.keys(topo.objects)[0];
    const geo: any = feature(topo, topo.objects[objectKey]);
    this.geojson = geo;
    const projection = d3.geoAlbersUsa().fitSize([width, height], geo as any);
    const path = d3.geoPath(projection);

    const g = svgSel.append('g');

    g.selectAll('path')
      .data((geo as any).features)
      .enter()
      .append('path')
      .attr('d', path as any)
      .attr('class', 'state')
      .attr('fill', (d: any) => this.getFillColor(d))
      .attr('stroke', '#fff')
      .attr('stroke-width', 0.75)
      .append('title')
      .text((d: any) => d.properties?.NAME || d.properties?.STUSPS || '');
  }

  getFillColor(feature: any): string {
    try {
      const props = feature?.properties || {};
      const st = (props.STUSPS || props.state || props.STATE || '').toString().toUpperCase();
      const winner = this.statewideWinner?.[st];
      return winner ? (this.colors?.[winner] || '#bbb') : '#eee';
    } catch (e) {
      console.warn('[map-senate] getFillColor error:', e);
      return '#ccc';
    }
  }

  pathGenerator(feature: any): string {
    try {
      const projection = d3.geoAlbersUsa().fitSize([700, 420], { type: 'FeatureCollection', features: [feature] } as any);
      const path = d3.geoPath(projection);
      return path(feature) || '';
    } catch (e) {
      console.warn('[map-senate] pathGenerator error:', e);
      return '';
    }
  }

  private updateColors() {
    if (!this.geojson || !this.svgRef?.nativeElement) return;
    try {
      const svgSel = d3.select(this.svgRef.nativeElement);
      svgSel.selectAll('path')
        .transition()
        .duration(300)
        .attr('fill', (d: any) => this.getFillColor(d));
    } catch (e) {
      console.warn('[map-senate] updateColors() failed:', e);
    }
  }
}
