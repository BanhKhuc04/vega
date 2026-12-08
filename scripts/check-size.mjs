// Fails when a page's JavaScript in the production build exceeds its budget (gzip; fonts and CSS not counted).
// Each page counts its entry chunk and every chunk it imports, also the ones it loads later (Vite's manifest).
// Budgets: the VEGAS screen 300 KB (Decision Brief 0003, it runs on the Pi kiosk), the admin page 450 KB (brief 0034 A3,
// phone and PC only), the small front screen 60 KB (it shares the 33 KB data-source chunk).
import { existsSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const BUDGETS = { 'index.html': Number(process.env.JS_BUDGET_KB ?? 300), 'admin.html': 450, 'mini.html': 60 };
const dist = fileURLToPath(new URL('../dashboard/dist/', import.meta.url));
const manifestFile = `${dist}.vite/manifest.json`;
if (!existsSync(manifestFile)) {
  console.error('dashboard/dist/.vite/manifest.json not found: run `npm run build` first');
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
const gz = new Map();
const size = (file) => gz.get(file) ?? gz.set(file, gzipSync(readFileSync(dist + file), { level: 9 }).length).get(file);

/** Every JS file the entry `key` needs, now or later. */
function closure(key, seen = new Set()) {
  if (seen.has(key)) return seen;
  seen.add(key);
  const c = manifest[key];
  for (const k of [...(c.imports ?? []), ...(c.dynamicImports ?? [])]) closure(k, seen);
  return seen;
}

let failed = false;
for (const [entry, limit] of Object.entries(BUDGETS)) {
  if (!manifest[entry]) {
    console.error(`${entry}: not in the build`);
    failed = true;
    continue;
  }
  const files = [...closure(entry)].map((k) => manifest[k].file).filter((f) => f.endsWith('.js'));
  const kb = files.reduce((a, f) => a + size(f), 0) / 1024;
  const over = kb > limit;
  failed ||= over;
  console.log(`${entry.padEnd(12)} ${kb.toFixed(1).padStart(7)} KB gzip in ${String(files.length).padStart(2)} files (budget ${limit} KB)${over ? '  OVER BUDGET' : ''}`);
}
if (failed) {
  console.error('JS budget exceeded');
  process.exit(1);
}
