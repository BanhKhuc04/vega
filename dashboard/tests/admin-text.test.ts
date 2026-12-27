// @vitest-environment jsdom
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { usd } from '../src/admin/api';

describe('admin wording (review 2026-12-24 item 4)', () => {
  it('money: "$0" for nothing, a Vietnamese decimal comma otherwise', () => {
    expect([usd(0), usd(0.0035), usd(0.05), usd(1.2), usd(0.00001)]).toEqual(['$0', '$0,0035', '$0,05', '$1,20', '$0']);
  });
});

/** Texts with "bạn" that are not VEGAS speaking to the owner. */
const NOT_VEGAS = new Set([
  ...['cảm ơn bạn', 'bạn tên gì', 'bạn khỏe không', 'bạn'], // what the owner may say (intent.ts, privacy.ts)
  ...['cảm ơn các bạn đã theo dõi', 'cám ơn các bạn đã theo dõi', 'cảm ơn bạn đã theo dõi', 'cảm ơn các bạn đã xem video', 'hẹn gặp lại các bạn'], // what Whisper makes up from silence (voice.ts, ear.py)
]);
const RULE = 'never call the owner "bạn"'; // the prompt that forbids it

const VI = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/iu;
const CAPITALS = /(?<!\p{L})\p{Lu}{2,}(?:[ ,]+\p{Lu}{2,})+(?!\p{L})/gu;
const AMERICAN = /(?<![\d.])\d+\.\d{1,2}(?![\d.])|(?<![\d,])\d{1,3},\d{3}(?!\d)/; // 12.5 and 1,234; not 1.234.567, 0.35.0 or 1,25

/** What is wrong with one text that people read. */
function wrong(text: string): string[] {
  const t = text.trim();
  const found: string[] = [];
  if (/(?<!\p{L}|người )bạn(?!\p{L}| bè)/iu.test(t) && !NOT_VEGAS.has(t) && !t.includes(RULE)) found.push('says "bạn": the owner is "sếp"');
  if ((t.match(CAPITALS) ?? []).some((words) => VI.test(words))) found.push('has a sentence in capitals');
  if (VI.test(t) && AMERICAN.test(t)) found.push('has an American number: write 12,5 and 1.234');
  return found;
}

/** The texts of a script, and the numbers that a Vietnamese sentence (or the dashboard) formats the American way. */
function script(name: string, source: string): string[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const see = (n: ts.Node): void => {
    if (ts.isTaggedTemplateExpression(n)) return; // String.raw: a pattern, not a text
    const say = (what: string) => found.push(`${name}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${what}`);
    if (ts.isStringLiteralLike(n) || ts.isJsxText(n)) wrong(n.text).forEach(say);
    if (ts.isTemplateExpression(n)) {
      const text = n.head.text + n.templateSpans.map((s) => `…${s.literal.text}`).join('');
      wrong(text).forEach(say);
      if (VI.test(text) && n.templateSpans.some((s) => /^[^(]*(\.toFixed\([1-9]\)|Usd)$/.test(s.expression.getText()))) say('puts a number with a point in a Vietnamese sentence');
    }
    if (name.startsWith('dashboard') && ts.isCallExpression(n) && n.expression.getText().endsWith('.toLocaleString') && n.arguments[0]?.getText() !== "'vi-VN'") say("formats a number or date without 'vi-VN'");
    ts.forEachChild(n, see);
  };
  see(file);
  return found;
}

const at = (source: string, index: number) => source.slice(0, index).split('\n').length;
/** shortcut: one-line strings only, use Python's own parser when a text people read is longer than that. */
const python = (name: string, source: string) =>
  [...source.replace(/^[ \t]*#.*$/gm, '').matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g)].flatMap((m) => wrong((m[1] ?? m[2] ?? '').replace(/\{[^{}]*\}/g, '…')).map((w) => `${name}:${at(source, m.index)} ${w}`));
const html = (name: string, source: string) =>
  [...source.replace(/<!--[\s\S]*?-->|<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '').matchAll(/>([^<]+)<|="([^"]*)"/g)].flatMap((m) => wrong(m[1] ?? m[2] ?? '').map((w) => `${name} ${w}: ${m[0].trim()}`));
const css = (name: string, source: string) => [...source.matchAll(/text-transform:\s*uppercase/g)].map((m) => `${name}:${at(source, m.index)} shows text in capitals`);

const ROOT = resolve(import.meta.dirname, '../..');
function check(patterns: string[], find: (name: string, source: string) => string[], skip = /^$/): string[] {
  const names = globSync(patterns, { cwd: ROOT }).map((f) => f.replaceAll('\\', '/')).filter((f) => !skip.test(f));
  expect(names).not.toEqual([]);
  return names.flatMap((f) => find(f, readFileSync(resolve(ROOT, f), 'utf8').replaceAll('\r\n', '\n')));
}

describe('every text VEGAS shows or says (docs/design.md, "Chữ")', () => {
  it('calls the owner "sếp", has no sentence in capitals and writes numbers the Vietnamese way', () => {
    expect([
      ...check(['dashboard/src/**/*.{ts,tsx,js}', 'brain/src/**/*.ts'], script),
      ...check(['pc-agent/*.py', 'infra/pi/mini-screen/*.py'], python, /\/test_/),
      ...check(['dashboard/*.html', 'pc-agent/*.html'], html),
      ...check(['dashboard/src/**/*.css'], css, /src\/style\.css$/), // the old main screen keeps its look (docs/design.md)
    ]).toEqual([]);
  });

  it('finds each mistake', () => {
    const cases = [
      `const a = 'Chào bạn';`,
      `const a = <p>Bạn chưa có việc nào.</p>;`,
      'const a = `Bạn có ${n} việc`;',
      `const a = 'VIỆC HÔM NAY';`,
      `const a = 'Phòng ngủ 27.5°C';`,
      `const a = 'Đã tiêu 1,234 đ';`,
      'const a = `Đã dùng $${x.toFixed(2)}`;',
      'const a = `Đã dùng $${s.spentUsd}`;',
      `const a = n.toLocaleString('en-US');`,
      'const a = n.toLocaleString();',
    ];
    expect(cases.filter((code) => script('dashboard/src/x.tsx', code).length !== 1)).toEqual([]);
    expect(python('a.py', 'say("Chào bạn")  # bạn')).toHaveLength(1);
    expect(html('a.html', '<p title="VIỆC HÔM NAY">Chào bạn</p>')).toHaveLength(2);
    expect(css('a.css', 'b { text-transform: uppercase }')).toHaveLength(1);
  });

  it('leaves what is right alone', () => {
    const texts = ['Phòng ngủ 27,5°C', 'Đã tiêu 1.234.567 đ', 'Bản 0.35.0', 'AI và CI đang chạy', 'cảm ơn bạn', 'Sếp gọi một người bạn ở gần nhé', 'Sếp rủ bạn bè đi cùng nhé'];
    expect(texts.flatMap(wrong)).toEqual([]);
    expect(script('dashboard/src/x.ts', 'const w = `width:${x.toFixed(2)}%`; // Chào bạn')).toEqual([]);
  });
});
