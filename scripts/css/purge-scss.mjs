#!/usr/bin/env node
import { PurgeCSS } from 'purgecss';
import { promises as fs } from 'node:fs';
import { glob } from 'glob';

const DRY = process.argv.includes('--dry');
const APPLY = process.argv.includes('--apply');
if (!DRY && !APPLY) {
  console.log('Usage: node scripts/css/purge-scss.mjs --dry | --apply');
  process.exit(0);
}

const CONTENT = ['electoral-college/src/**/*.html', 'electoral-college/src/**/*.ts'];
const STYLES  = ['electoral-college/src/**/*.scss', 'electoral-college/src/**/*.css'];

const SAFELIST = {
  standard: ['open', 'info'],
  greedy: [/^ng-/, /^cdk-/, /^mat-/],
};

const cssFiles = await glob(STYLES, { ignore: ['**/*.purged.css'] });
const contentFiles = await glob(CONTENT);

const results = await new PurgeCSS().purge({
  content: contentFiles,
  css: cssFiles,
  safelist: SAFELIST,
  defaultExtractor: (content) => content.match(/[A-Za-z0-9-_:/%]+/g) || [],
});

for (const r of results) {
  const outPath = r.file.replace(/\.(scss|css)$/i, '.purged.css');
  if (DRY) {
    console.log(`[dry] would write ${outPath} (kept ${r.css.length} bytes)`);
  }
  if (APPLY) {
    await fs.writeFile(outPath, r.css);
    console.log(`[apply] wrote ${outPath}`);
  }
}