// The design tokens of the PC app (UI review, item 14): tokens.json is the source, this writes the CSS the page uses and
// the Python the orb and windows use.   node packages/brand/tokens.mjs
// dashboard/tests/tokens.test.ts fails when the generated files are behind the JSON.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const NOTE = 'Generated from packages/brand/tokens.json by tokens.mjs: change the JSON, not this file.';
const vars = (prefix, o, unit = '') => Object.entries(o).map(([k, v]) => `  --${prefix}${k}: ${v}${unit};\n`).join('');

export function css(t) {
  const rest = vars('font-', t.font) + vars('size-', t.size, 'px') + vars('space-', t.space, 'px') + vars('radius-', t.radius, 'px') + vars('time-', t.time, 'ms');
  const light = vars('', t.color.light).replace(/^/gm, '  ').trimEnd();
  return `/* ${NOTE} */\n:root {\n  color-scheme: light dark;\n${vars('', t.color.dark)}${rest}}\n@media (prefers-color-scheme: light) {\n  :root {\n${light}\n  }\n}\n`;
}

const rgb = (h) => `(${[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(', ')})`;
const dict = (name, o, value) => `${name} = {\n${Object.entries(o).map(([k, v]) => `    ${JSON.stringify(k)}: ${value(v)},\n`).join('')}}\n`;

export function py(t) {
  const wave = (w) => `, wave=dict(hue=${JSON.stringify(w.hue)}, swing=${w.swing}, flow=${w.flow}, strength=${w.strength})`;
  const state = (v) =>
    `dict(shape=${JSON.stringify(v.shape)}, motion=${JSON.stringify(v.motion)}, light=${v.light}, color=${JSON.stringify(v.color)}, caption=${JSON.stringify(v.caption)}${v.wave ? wave(v.wave) : ''})`;
  const hues = (o) => `dict(${Object.entries(o).map(([k, v]) => `${k}=(${v.map(rgb).join(', ')})`).join(', ')})`;
  return `# ${NOTE}\n${dict('DARK', t.color.dark, rgb)}${dict('LIGHT', t.color.light, rgb)}# the orb's waves: their colours from the inner edge to the outer one\n${dict('WAVES', t.waves, hues)}# the voice states (UI review, section 5)\n${dict('VOICE', t.voice, state)}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const t = JSON.parse(readFileSync(new URL('tokens.json', import.meta.url), 'utf8'));
  writeFileSync(new URL('tokens.css', import.meta.url), css(t));
  writeFileSync(new URL('../../pc-agent/tokens.py', import.meta.url), py(t));
}
