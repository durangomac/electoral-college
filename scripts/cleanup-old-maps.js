#!/usr/bin/env node
/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');

const APPLY = process.argv.includes('--apply');
const ROOT = path.resolve(__dirname, '../electoral-college');
const SRC = path.join(ROOT, 'src');
const APP = path.join(SRC, 'app');
const CMP_DIR = path.join(APP, 'components');

const DIST_DIR = path.join(CMP_DIR, 'map-districts');
const SEN_DIR  = path.join(CMP_DIR, 'map-senate');
const GEN_DIR  = path.join(CMP_DIR, 'map-generic');
const TS_GEN_IMPORT = `./components/map-generic/map-generic.component`;

function stamp() {
  const d = new Date();
  const pad = (n)=> String(n).padStart(2,'0');
  return `${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function exists(p) { try { fs.accessSync(p); return true; } catch { return false; } }

function walkFiles(dir, exts = ['.ts', '.html', '.scss']) {
  const out = [];
  (function walk(d) {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (exts.includes(path.extname(ent.name))) out.push(p);
    }
  })(dir);
  return out;
}

function read(p) { return fs.readFileSync(p, 'utf8'); }
function write(p, s) { fs.writeFileSync(p, s, 'utf8'); }

function backupDir(dirPath, label) {
  if (!exists(dirPath)) return { skipped: true };
  const newName = `${dirPath}.bak-${stamp()}`;
  if (APPLY) fs.renameSync(dirPath, newName);
  console.log(`${APPLY ? '🔁 Renamed' : '📝 Would rename'} ${path.relative(ROOT, dirPath)} → ${path.basename(newName)}`);
  return { to: newName };
}

function replaceAll(str, replacements) {
  let s = str, changed = false;
  for (const [re, repl] of replacements) {
    const newS = s.replace(re, repl);
    if (newS !== s) changed = true;
    s = newS;
  }
  return { s, changed };
}

function upsertImportMapGeneric(tsPath, code) {
  if (code.includes("MapGenericComponent")) return code; // already there
  // find nearest place to insert imports; put after last import
  const importLine = `import { MapGenericComponent } from '${TS_GEN_IMPORT}';`;
  const lastImportIdx = [...code.matchAll(/^import .+;$/mg)].pop();
  if (lastImportIdx) {
    const end = lastImportIdx.index + lastImportIdx[0].length;
    return code.slice(0, end) + '\n' + importLine + code.slice(end);
  }
  return importLine + '\n' + code;
}

function ensureInDecoratorImports(code) {
  // In a @Component decorator, add MapGenericComponent to "imports: [ ... ]" if present.
  // Handles both one-line and multi-line arrays.
  const decoRe = /@Component\(\{\s*[^}]*imports\s*:\s*\[([\s\S]*?)\]/m;
  const m = code.match(decoRe);
  if (!m) return code; // not a standalone component or not using imports here
  const inner = m[1];
  if (/\bMapGenericComponent\b/.test(inner)) return code;
  const sep = inner.trim().length && !/[,]\s*$/.test(inner) ? ', ' : '';
  const patched = code.replace(decoRe, (full, arr) =>
    full.replace(arr, `${arr}${sep}MapGenericComponent`)
  );
  return patched;
}

function processTSFile(tsPath) {
  let code = read(tsPath);
  const orig = code;

  // Replace imports of old components with generic
  const replacements = [
    // import lines
    [new RegExp(`import\\s*\\{\\s*MapDistrictsComponent\\s*\\}\\s*from\\s*['"][^'"]*map-districts[^'"]*['"];?`, 'g'), ''],
    [new RegExp(`import\\s*\\{\\s*MapSenateComponent\\s*\\}\\s*from\\s*['"][^'"]*map-senate[^'"]*['"];?`, 'g'), ''],

    // References inside decorator imports: [ MapDistrictsComponent, MapSenateComponent ]
    [/\bMapDistrictsComponent\b/g, 'MapGenericComponent'],
    [/\bMapSenateComponent\b/g, 'MapGenericComponent'],
  ];

  ({ s: code } = replaceAll(code, replacements));

  // Upsert generic import if needed
  code = upsertImportMapGeneric(tsPath, code);
  // Ensure it's present in @Component imports array
  code = ensureInDecoratorImports(code);

  if (code !== orig) {
    if (APPLY) write(tsPath, code);
    console.log(`${APPLY ? '✏️  Patched' : '📝 Would patch'} ${path.relative(ROOT, tsPath)} (TS)`);
  }
}

function processHTMLFile(htmlPath) {
  let code = read(htmlPath);
  const orig = code;

  // Tag replacements
  // <app-map-districts ...> → <app-map-generic [mapType]="'districts'" ...>
  // <app-map-senate ...>    → <app-map-generic [mapType]="'senate'" ...>
  // Then normalize input names:
  //   [perDistrictWinner] / [districtWinners] / [winners] → [winners]
  //   [statewideWinner] / [winners] → [winners]
  //   [colors] → [colorMap]
  // topoUrl stays the same.

  // Convert opening tags and guarantee mapType attribute
  code = code
    .replace(/<\s*app-map-districts\b([^>]*)>/g, (m, attrs) => {
      // if attrs already has mapType, leave it, else add.
      const hasType = /\b\[?mapType\]?=/.test(attrs);
      const withType = hasType ? attrs : ` [mapType]="'districts'"${attrs}`;
      return `<app-map-generic${withType}>`;
    })
    .replace(/<\s*app-map-senate\b([^>]*)>/g, (m, attrs) => {
      const hasType = /\b\[?mapType\]?=/.test(attrs);
      const withType = hasType ? attrs : ` [mapType]="'senate'"${attrs}`;
      return `<app-map-generic${withType}>`;
    })
    // Closing tags
    .replace(/<\/\s*app-map-districts\s*>/g, '</app-map-generic>')
    .replace(/<\/\s*app-map-senate\s*>/g, '</app-map-generic>');

  // Normalize input names to the generic API
  const attrRepls = [
    // winners input (districts)
    [/\[\s*perDistrictWinner\s*\]=/g, '[winners]='],
    [/\[\s*districtWinners\s*\]=/g, '[winners]='],
    // winners input (senate)
    [/\[\s*statewideWinner\s*\]=/g, '[winners]='],
    // colors -> colorMap
    [/\[\s*colors\s*\]=/g, '[colorMap]='],
  ];
  for (const [re, repl] of attrRepls) code = code.replace(re, repl);

  if (code !== orig) {
    if (APPLY) write(htmlPath, code);
    console.log(`${APPLY ? '✏️  Patched' : '📝 Would patch'} ${path.relative(ROOT, htmlPath)} (HTML)`);
  }
}

function main() {
  console.log(`\n${APPLY ? '🛠️  Applying cleanup' : '🔎 Dry-run'} in: ${ROOT}\n`);

  // 1) Rename old component directories to backups (if they exist)
  if (exists(DIST_DIR)) backupDir(DIST_DIR, 'map-districts');
  else console.log('ℹ️  map-districts not found (already removed/renamed).');

  if (exists(SEN_DIR)) backupDir(SEN_DIR, 'map-senate');
  else console.log('ℹ️  map-senate not found (already removed/renamed).');

  // 2) Ensure generic component exists
  if (!exists(GEN_DIR)) {
    console.warn(`⚠️  Generic component not found at ${path.relative(ROOT, GEN_DIR)}. Aborting rewiring.`);
    return;
  }

  // 3) Scan & patch project files
  const files = walkFiles(SRC, ['.ts', '.html']); // skip .scss on purpose
  files.forEach(p => {
    if (p.endsWith('.html')) processHTMLFile(p);
    else if (p.endsWith('.ts')) processTSFile(p);
  });

  console.log(`\n${APPLY ? '✅ Done applying changes.' : '🧪 Dry-run complete. Re-run with --apply to make changes.'}\n`);
}

main();