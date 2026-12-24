import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import tokens from '../../packages/brand/tokens.json';
// @ts-expect-error -- a plain script, run with `node packages/brand/tokens.mjs`
import { css, py } from '../../packages/brand/tokens.mjs';

const file = (p: string) => readFileSync(resolve(import.meta.dirname, '../..', p), 'utf8').replace(/\r\n/g, '\n');
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe('design tokens (packages/brand/tokens.json)', () => {
  it('the CSS and Python files are the ones tokens.mjs writes', () => {
    expect(file('packages/brand/tokens.css')).toBe(css(tokens));
    expect(file('pc-agent/tokens.py')).toBe(py(tokens));
  });
  it.each(['dark', 'light'] as const)('%s: every text colour reads at 4.5:1 on the page, on a card and on a button', (theme) => {
    const c = tokens.color[theme];
    for (const on of ['bg', 'panel', 'raised'] as const)
      for (const t of ['ink', 'dim', 'accent', 'ok', 'warn', 'bad', 'teal', 'violet', 'bright', 'grey'] as const) expect(contrast(c[t], c[on]), `${t} on ${on}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c['on-accent'], c.accent)).toBeGreaterThanOrEqual(4.5);
  });
});
