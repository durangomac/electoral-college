#!/usr/bin/env node
import { PurgeCSS } from 'purgecss';
import { promises as fs } from 'node:fs';
import { glob } from 'glob';
import { join } from 'node:path';

const CONTENT = ['electoral-college/src/**/*.html', 'electoral-college/src/**/*.ts'];
const STYLES  = ['selectoral-college/src/**/*.scss', 'electoral-college/src/**/*.css'];

const SAFELIST = {
  standard: ['open', 'info'],
  greedy: [/^ng-/, /^cdk-/, /^mat-/],
};

await fs.mkdir('reports', { recursive: true });

const cssFiles = await glob(STYLES, { ignore: ['**/*.purged.css'] });
const contentFiles = await glob(CONTENT);

const results = await new PurgeCSS().purge({
  content: contentFiles,
  css: cssFiles,
  safelist: SAFELIST,
  defaultExtractor: (content) => content.match(/[A-Za-z0-9-_:/%]+/g) || [],
});

const report = results.map(r => ({
  file: r.file,
  size: r.css?.length ?? 0,
  rejected: r.rejected || [],
}));

const ts = new Date().toISOString().replace(/[:.]/g, '-');
const jsonPath = join('reports', `unused-css-${ts}.json`);
await fs.writeFile(jsonPath, JSON.stringify(report, null, 2));

console.log(`Wrote unused CSS analysis: ${jsonPath}`);
console.log('Tip: run `npm run css:purge:dry` to preview purged files, or `npm run css:purge:apply` to write *.purged.css next to originals.');