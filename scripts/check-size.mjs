// Fails when a page's JavaScript in the production build exceeds its budget (gzip; fonts and CSS not counted).
// Budgets: the VEGAS screen 300 KB (Decision Brief 0003, it runs on the Pi kiosk): every chunk it imports, also later ones;
// the small front screen 60 KB (it shares the 33 KB data-source chunk), counted the same way.
// The PC app 250 KB (brief 0048; a PC and a phone), counted the same way.
// The admin page 450 KB (brief 0034 A3, phone and PC only) per view: what a phone downloads to open one section, the page
// and that section's lazy chunk with what it imports. Sections load only when opened, so their sum is printed, not budgeted.
import { existsSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const BUDGETS = { 'index.html': [Number(process.env.JS_BUDGET_KB ?? 300), false], 'admin.html': [450, true], 'desk.html': [250, false], 'mini.html': [60, false] };
const dist = fileURLToPath(new URL('../dashboard/dist/', import.meta.url));
const manifestFile = `${dist}.vite/manifest.json`;
if (!existsSync(manifestFile)) {
  console.error('dashboard/dist/.vite/manifest.json not found: run `npm run build` first');
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
const gz = new Map();
const size = (file) => gz.get(file) ?? gz.set(file, gzipSync(readFileSync(dist + file), { level: 9 }).length).get(file);
const kb = (keys) => [...keys].map((k) => manifest[k].file).filter((f) => f.endsWith('.js')).reduce((a, f) => a + size(f), 0) / 1024;

/** Every JS file `key` needs: its static imports, and with `lazy` also what it loads later. */
function closure(key, lazy, seen = new Set()) {
  if (seen.has(key)) return seen;
  seen.add(key);
  const c = manifest[key];
  for (const k of [...(c.imports ?? []), ...(lazy ? (c.dynamicImports ?? []) : [])]) closure(k, lazy, seen);
  return seen;
}

let failed = false;
for (const [entry, [limit, perView]] of Object.entries(BUDGETS)) {
  if (!manifest[entry]) {
    console.error(`${entry}: not in the build`);
    failed = true;
    continue;
  }
  const all = kb(closure(entry, true));
  let used = all;
  let what = 'everything';
  if (perView) {
    const page = closure(entry, false);
    const views = (manifest[entry].dynamicImports ?? []).filter((k) => k.startsWith('src/')).map((k) => ({ k, kb: kb(new Set([...page, ...closure(k, false)])) }));
    const worst = views.sort((a, b) => b.kb - a.kb)[0] ?? { k: 'page', kb: kb(page) };
    used = worst.kb;
    what = `largest view ${worst.k.replace(/^.*\//, '')}, page alone ${kb(page).toFixed(1)} KB, all ${all.toFixed(1)} KB`;
  }
  const over = used > limit;
  failed ||= over;
  console.log(`${entry.padEnd(12)} ${used.toFixed(1).padStart(7)} KB gzip (budget ${limit} KB; ${what})${over ? '  OVER BUDGET' : ''}`);
}
if (failed) {
  console.error('JS budget exceeded');
  process.exit(1);
}
