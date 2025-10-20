#!/usr/bin/env node
/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');

// The Angular project is inside "electoral-college"
const ROOT = path.resolve(__dirname, '../electoral-college');
const APP = path.resolve(ROOT, 'src', 'app');
const DEST_DIR = path.resolve(APP, 'components', 'map-generic');

const FORCE = process.argv.includes('--force');

function ensureDir(p) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}

function writeFileSafe(filePath, content) {
  if (fs.existsSync(filePath) && !FORCE) {
    console.log(`✋ Skipping (exists): ${path.relative(ROOT, filePath)} (use --force to overwrite)`);
    return;
  }
  fs.writeFileSync(filePath, content, 'utf8');
  console.log(`✅ Wrote: ${path.relative(ROOT, filePath)}`);
}

ensureDir(DEST_DIR);

// --- map-generic.component.ts ---
const TS = `import { Component, ElementRef, Input, OnChanges, ViewChild } from '@angular/core';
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

type MapType = 'districts' | 'senate';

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
  @Input() winners!: Record<string, string>;
  @Input() colorMap!: Record<string, string>;

  @ViewChild('svg', { static: true }) svgRef!: ElementRef<SVGSVGElement>;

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
    if (/^\\d{1,2}$/.test(s)) return s.padStart(2, '0');
    return s.toUpperCase();
  }

  private normalizeDistrictKey(k: string): string {
    if (!k) return k as any;
    let s = String(k).trim().toUpperCase();
    if (/^[A-Z]{2}\\d{2}$/.test(s)) s = s.slice(0,2) + '-' + s.slice(2);
    if (/^\\d{4}$/.test(s)) {
      const st = FIPS_TO_USPS[s.slice(0,2)] || '';
      const dd = s.slice(2);
      if (st) return \`\${st}-\${dd}\`;
    }
    const m = s.match(/^([A-Z]{2})-(\\d{1,2})$/);
    if (m) return \`\${m[1]}-\${m[2].padStart(2,'0')}\`;
    const m2 = s.match(/^([A-Z]{2})-(0|00|AL)$/);
    if (m2) return \`\${m2[1]}-AL\`;
    return s;
  }

  private keyFromProps(props: any): string | null {
    if (this.mapType === 'senate') {
      const st = (props?.STUSPS || props?.state || props?.STATE || '').toString().toUpperCase();
      if (st) return st;
      const fips = (props?.STATEFP || props?.STATE || props?.statefp || '').toString().padStart(2, '0');
      return FIPS_TO_USPS[fips] || null;
    } else {
      const st = (props?.STUSPS || props?.state || props?.STATE || '').toString().toUpperCase();
      const rawCd = props?.CD118FP ?? props?.CD117FP ?? props?.CD116FP ?? props?.CD115FP ??
                    props?.CD ?? props?.DISTRICT ?? props?.SLDLST ?? props?.SLDUST;
      const dLab = this.districtToLabel(rawCd);
      if (!st || !dLab) return null;
      return \`\${st}-\${dLab}\`;
    }
  }

  private getFillColor = (f: any): string => {
    try {
      const k = this.keyFromProps(f?.properties || {}) || '';
      const w = k ? this.winners?.[this.mapType === 'districts' ? this.normalizeDistrictKey(k) : k] : '';
      return w ? (this.colorMap?.[w] || '#bbb') : '#eee';
    } catch {
      return '#ccc';
    }
  };

  private async loadTopoWithFallbacks(primaryUrl: string | undefined | null): Promise<any> {
    const p = (typeof primaryUrl === 'string' && primaryUrl.length) ? primaryUrl : this.topoUrl;
    const candidates = new Set([p]);
    if (p.endsWith('.topo.json')) candidates.add(p.replace(/\\.topo\\.json$/, '.json'));
    else if (p.endsWith('.json')) candidates.add(p.replace(/\\.json$/, '.topo.json'));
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
    const svgSel = d3.select(svgEl);
    const parent = svgEl.parentElement;
    const width = parent ? parent.clientWidth || 960 : 960;
    const height = Math.round(width * 0.6);

    svgSel
      .attr('viewBox', \`0 0 \${width} \${height}\`)
      .attr('width', width)
      .attr('height', height)
      .style('max-width', '100%')
      .style('height', 'auto');

    svgSel.selectAll('*').remove();

    let topo: any;
    try {
      topo = await this.loadTopoWithFallbacks(this.topoUrl);
    } catch (e) {
      console.error('[map-generic] failed to load topo:', this.topoUrl || '(unset)', e);
      svgSel.append('text').attr('x', 12).attr('y', 24)
        .attr('fill', 'crimson').text(\`Missing or invalid TopoJSON near \${this.topoUrl}\`);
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
      .attr('class', 'unit')
      .attr('fill', this.getFillColor as any)
      .attr('stroke', '#fff')
      .attr('stroke-width', 0.75)
      .append('title')
      .text((d: any) => {
        const p = d.properties || {};
        const name = p?.NAME || p?.NAMELSAD || p?.STUSPS || '';
        const k = this.keyFromProps(p) || '';
        const w = k ? this.winners?.[this.mapType === 'districts' ? this.normalizeDistrictKey(k) : k] : '';
        return w ? \`\${name}: \${w}\` : name;
      });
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
}
`;

const HTML = `<svg #svg class="map-generic" role="img" aria-label="United States map"></svg>\n`;

const SCSS = `.map-generic {
  display: block;
  width: 100%;
  height: auto;
}

:host ::ng-deep .unit {
  transition: fill 150ms ease-in-out;
}
`;

writeFileSafe(path.join(DEST_DIR, 'map-generic.component.ts'), TS);
writeFileSafe(path.join(DEST_DIR, 'map-generic.component.html'), HTML);
writeFileSafe(path.join(DEST_DIR, 'map-generic.component.scss'), SCSS);

console.log('\\n✨ Done. Files written under electoral-college/src/app/components/map-generic');
console.log('\\nUsage example:');
console.log(`<app-map-generic
  [mapType]="'districts'"
  [topoUrl]="districtsTopoUrl"
  [winners]="perDistrictWinner"
  [colorMap]="colors">
</app-map-generic>

<app-map-generic
  [mapType]="'senate'"
  [topoUrl]="statesTopoUrl"
  [winners]="statewideWinner"
  [colorMap]="colors">
</app-map-generic>`);
console.log('\\nTip: pass --force to overwrite existing files.');