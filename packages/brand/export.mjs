// Export the VEGAS logo to every size the project uses: `node packages/brand/export.mjs` from the repo root.
// The SVGs in this folder are the source; everything this writes is generated from them.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const pub = join(here, '../../dashboard/public');
const BG = '#010207'; // the dashboard's background
const svg = (name) => readFileSync(join(here, name), 'utf8');
const noSpark = (s) => s.replace(/<path id="spark"[^>]*\/>\n?/, ''); // the little star is noise at taskbar sizes

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

/** The mark at `size` px, scaled to `scale` of the canvas, on `bg` (transparent when null). */
async function png(src, size, { scale = 1, bg = null } = {}) {
  const inner = Math.round(size * scale);
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;width:${size}px;height:${size}px;display:grid;place-items:center;background:${bg ?? 'transparent'}}svg{width:${inner}px;height:${inner}px;display:block}</style>${src}`);
  return page.screenshot({ omitBackground: !bg });
}

/** A Windows .ico holding one PNG per size. */
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(([size, data], i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map(([, d]) => d)]);
}

for (const [name, file] of [['vegas.ico', 'vegas-mark.svg'], ['vegas-on-light.ico', 'vegas-mark-on-light.svg']]) {
  const out = [];
  for (const s of [16, 20, 24, 32, 40, 48, 64, 128, 256]) out.push([s, await png(s < 40 ? noSpark(svg(file)) : svg(file), s)]);
  writeFileSync(join(here, name), ico(out));
}
writeFileSync(join(here, 'vegas-256.png'), await png(svg('vegas-mark.svg'), 256));

// dashboard: transparent SVG favicon, solid-background app icons (maskable keeps the mark inside the safe circle)
copyFileSync(join(here, 'vegas-mark.svg'), join(pub, 'favicon.svg'));
writeFileSync(join(pub, 'icon-192.png'), await png(svg('vegas-mark.svg'), 192, { scale: 0.78, bg: BG }));
writeFileSync(join(pub, 'icon-512.png'), await png(svg('vegas-mark.svg'), 512, { scale: 0.78, bg: BG }));
writeFileSync(join(pub, 'icon-maskable-512.png'), await png(svg('vegas-mark.svg'), 512, { scale: 0.58, bg: BG }));

await browser.close();
console.log('VEGAS logo exported');
