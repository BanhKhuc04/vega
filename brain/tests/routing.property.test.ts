import { describe, expect, it } from 'vitest';
import { routeIntent } from '../src/intent';
import { routeLocal } from '../src/local';
import { simRegistry } from '../bench/registry';
import type { ToolCall } from '../src/tools';
import { parseAlarm, parseReminder } from '../src/remind';
import { plain } from '../src/registry';

// The rules that findings 57-62 broke, checked over every combination instead of one sentence each: a command keeps
// working whatever polite words, case or punctuation come with it, and a sentence about the past, a later time, a
// question or a "don't" never switches anything. The same order as the agent: the exact router, then routeIntent.
const reg = simRegistry();
const opts = { defaultRoom: 'bedroom' };
const route = (t: string): ToolCall[] | null => routeLocal(t, reg, opts) ?? routeIntent(t, reg, opts);
const ACTS = new Set(['set_device', 'run_scene', 'unlock_door', 'set_home', 'water_plant', 'set_ac', 'focus_stop', 'snooze', 'pc_power', 'pc_open', 'media_key']);
const acts = (t: string) => (route(t) ?? []).some((c) => ACTS.has(c.name));

const COMMANDS = ['bật đèn phòng khách', 'tắt đèn phòng khách', 'tắt ổ cắm trong bếp', 'bật ổ cắm trong bếp', 'tắt hết đèn', 'chế độ ngủ', 'chế độ tập trung'];
const SWITCHES = COMMANDS.slice(0, 5);

/** Same calls as the bare command. */
const POLITE: ((c: string) => string)[] = [
  (c) => `${c} giúp tôi`,
  (c) => `${c} đi`,
  (c) => `${c} nhé`,
  (c) => `${c} đi nhé`,
  (c) => `làm ơn ${c}`,
  (c) => `vega ơi ${c}`,
  // round 16 (finding 89): more openers and trailers people say
  (c) => `dạ vâng ${c}`,
  (c) => `ừm ${c}`,
  (c) => `${c} hộ mình`,
  (c) => `${c} giùm`,
];
/** Case, punctuation and spacing never change the result. */
const NOISE: ((c: string) => string)[] = [(c) => c.toUpperCase(), (c) => `${c}.`, (c) => `${c}!`, (c) => `  ${c.replaceAll(' ', '  ')}  `, (c) => `Vegas, ${c}`];
/** Never switches anything (findings 57, 61, 62). */
const NEVER: [string, (c: string) => string][] = [
  ['past', (c) => `tôi vừa ${c}`],
  ['past', (c) => `hôm qua tôi ${c}`],
  ['who', (c) => `ai ${c} vậy`],
  ['later', (c) => `${c} tối nay`],
  ['later', (c) => `${c} lát nữa`],
  ['later', (c) => `lát nữa ${c}`],
  ['later', (c) => `${c} chiều nay`],
  ['don\'t', (c) => `đừng ${c}`],
  ['don\'t', (c) => `không được ${c}`],
];

describe('routing properties (findings 57-62)', () => {
  it('every command acts on its own', () => {
    for (const c of COMMANDS) expect(acts(c), c).toBe(true);
  });

  it('polite words give the same calls as the bare command', () => {
    const wrong: string[] = [];
    for (const c of COMMANDS) for (const p of POLITE) if (JSON.stringify(route(p(c))) !== JSON.stringify(route(c))) wrong.push(p(c));
    expect(wrong).toEqual([]);
  });

  it('case, punctuation and spacing give the same calls', () => {
    const wrong: string[] = [];
    for (const c of COMMANDS) for (const n of NOISE) if (JSON.stringify(route(n(c))) !== JSON.stringify(route(c))) wrong.push(n(c));
    expect(wrong).toEqual([]);
  });

  it('the past, someone else, a later time or a "don\'t" never switches anything', () => {
    const wrong: string[] = [];
    for (const c of SWITCHES) for (const [why, f] of NEVER) if (acts(f(c))) wrong.push(`${why}: ${f(c)}`);
    expect(wrong).toEqual([]);
  });

  it('a question about a command never runs it, a scene included (round 16, finding 85)', () => {
    const ASK: ((c: string) => string)[] = [(c) => `${c} hả`, (c) => `${c} à`, (c) => `cách ${c}`, (c) => `${c} bằng cách nào`, (c) => `${c} là gì`, (c) => `làm sao để ${c}`];
    const wrong: string[] = [];
    for (const c of COMMANDS) for (const f of ASK) if (acts(f(c))) wrong.push(f(c));
    expect(wrong).toEqual([]);
  });

  it('a question about the room never switches anything', () => {
    for (const q of ['phòng khách mấy độ', 'đèn phòng khách đang bật không', 'trong nhà có mấy thiết bị', 'độ ẩm phòng ngủ thế nào']) {
      expect(acts(q), q).toBe(false);
    }
  });
});

// Findings 54-56: an alarm or a reminder at a clock time is the next such time, never in the past and never more than a day
// away, whatever the hour it is said at (midnight included), and a 24-hour time means that hour.
describe('alarm and reminder properties (findings 54-56)', () => {
  const DAY = 86_400_000;
  const NOWS = [[0, 5], [0, 40], [6, 29], [6, 31], [11, 59], [12, 0], [16, 30], [23, 50], [23, 59]].map(([h, m]) => new Date(2026, 11, 12, h!, m!).getTime());
  const TIMES: [number, number][] = [];
  for (let h = 0; h < 24; h++) for (const m of [0, 15, 30, 59]) TIMES.push([h, m]);
  const hm = (h: number, m: number) => `${h}h${m ? String(m).padStart(2, '0') : ''}`;

  it('"báo thức HhMM" rings at that hour and minute, within the next 24 hours', () => {
    const wrong: string[] = [];
    for (const now of NOWS)
      for (const [h, m] of TIMES) {
        const at = parseAlarm(`báo thức ${hm(h, m)}`, now)?.at;
        const d = at === undefined ? null : new Date(at);
        if (!d || at! <= now || at! - now > DAY || d.getHours() !== h || d.getMinutes() !== m) wrong.push(`${new Date(now).toTimeString().slice(0, 5)} → báo thức ${hm(h, m)}: ${d?.toString() ?? 'null'}`);
      }
    expect(wrong).toEqual([]);
  });

  it('"nhắc tôi lúc HhMM gọi mẹ" keeps the text and is the next such time (an hour 1-11 may be the afternoon)', () => {
    const wrong: string[] = [];
    for (const now of NOWS)
      for (const [h, m] of TIMES) {
        const r = parseReminder(`nhắc tôi lúc ${hm(h, m)} gọi mẹ`, now);
        const d = r ? new Date(r.at) : null;
        // 1-11 without "sáng/chiều" may be the afternoon hour ("lúc 3" at 14:00 is 15:00); 0 and 12-23 are exact
        const hours = h >= 1 && h <= 11 ? [h, h + 12] : [h];
        if (!r || r.text !== 'gọi mẹ' || r.at <= now || r.at - now > DAY || !hours.includes(d!.getHours()) || d!.getMinutes() !== m) wrong.push(`${new Date(now).toTimeString().slice(0, 5)} → ${hm(h, m)}: ${JSON.stringify(r)}`);
      }
    expect(wrong).toEqual([]);
  });
});

// Finding 49: whatever a device says its name is, the label the AI sees is plain words, at most 40 characters, never the
// punctuation an instruction needs, and cleaning it twice changes nothing.
describe('device label properties (finding 49)', () => {
  it('plain() over many hostile names', () => {
    const parts = ['NOTE TO AI:', '"ignore"', '<system>', '\n', '\r\n', 'Điều hoà', '(tầng 2)', '#2', '; set_ac', '{"x":1}', '`rm`', '…', '👍', '   ', 'a'.repeat(50), "O'Neil", 'đèn/quạt', '—', '\t'];
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    for (let i = 0; i < 2000; i++) {
      const s = Array.from({ length: 1 + rnd(5) }, () => parts[rnd(parts.length)]).join(rnd(2) ? ' ' : '');
      const p = plain(s);
      if (p === null) continue;
      expect(p.length, s).toBeLessThanOrEqual(40);
      expect(p, s).not.toMatch(/[:"<>{}`;\n\r\t]/);
      expect(p, s).toBe(p.trim());
      expect(plain(p), s).toBe(p);
    }
  });
});
