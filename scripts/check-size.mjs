// Fails when a page's JavaScript in the production build exceeds its budget (gzip; fonts and CSS not counted).
// Budgets: the VEGAS screen 300 KB (Decision Brief 0003, it runs on the Pi kiosk): every chunk it imports, also later ones;
// the small front screen 60 KB (it shares the 33 KB data-source chunk), counted the same way.
// The PC app (brief 0048; a PC and a phone) 250 KB to open it, and 450 KB for its largest view (brief 0034 A3): what a phone
// downloads to open one part of Cài đặt, the page and what loads for it. Parts load only when opened, so their sum is printed, not budgeted.
import { existsSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const BUDGETS = { 'index.html': [Number(process.env.JS_BUDGET_KB ?? 300), false], 'desk.html': [450, 'src/admin/screen.tsx', 250], 'mini.html': [60, false] };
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
for (const [entry, [limit, shell, first]] of Object.entries(BUDGETS)) {
  if (!manifest[entry]) {
    console.error(`${entry}: not in the build`);
    failed = true;
    continue;
  }
  const all = kb(closure(entry, true));
  let used = all;
  let what = 'everything';
  let over = false;
  if (shell) {
    over = kb(closure(entry, false)) > first;
    const page = closure(shell, false, closure(entry, false)); // what every part of Cài đặt needs
    const views = (manifest[entry].dynamicImports ?? []).filter((k) => k.startsWith('src/') && k !== shell).map((k) => ({ k, kb: kb(new Set([...page, ...closure(k, false)])) }));
    const worst = views.sort((a, b) => b.kb - a.kb)[0] ?? { k: 'page', kb: kb(page) };
    used = worst.kb;
    what = `largest view ${worst.k.replace(/^.*\//, '')}, to open it ${kb(closure(entry, false)).toFixed(1)} of ${first} KB, all ${all.toFixed(1)} KB`;
  }
  over ||= used > limit;
  failed ||= over;
  console.log(`${entry.padEnd(12)} ${used.toFixed(1).padStart(7)} KB gzip (budget ${limit} KB; ${what})${over ? '  OVER BUDGET' : ''}`);
}
if (failed) {
  console.error('JS budget exceeded');
  process.exit(1);
}
