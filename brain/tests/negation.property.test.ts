import { describe, expect, it } from 'vitest';
import { routeIntent } from '../src/intent';
import { routeLocal } from '../src/local';
import { simRegistry } from '../bench/registry';
import type { ToolCall } from '../src/tools';
import { seeded } from './seeded';

// Negation (findings 57, 61, 62, 72 and the "đừng" cases of the bench), over every actuator and scene of the simulator
// instead of one sentence each: a command acts on its own, and the same command after "đừng", "khỏi", "không cần"…
// never switches, opens, waters or starts anything, whatever polite words, case or spacing come with it.
const reg = simRegistry();
const opts = { defaultRoom: 'bedroom' };
const route = (t: string): ToolCall[] | null => routeLocal(t, reg, opts) ?? routeIntent(t, reg, opts);
const ACTS = new Set(['set_device', 'run_scene', 'unlock_door', 'set_home', 'water_plant', 'set_ac', 'focus_stop', 'snooze', 'pc_power', 'pc_open', 'media_key']);
const acts = (t: string) => (route(t) ?? []).some((c) => ACTS.has(c.name));

/** Every action the simulator's devices and the scenes offer, said a few ways (the air conditioner goes to the LLM, ac.test.ts). */
const BASES = [
  ...['đèn', 'đèn phòng khách'].flatMap((d) => [`bật ${d}`, `tắt ${d}`]),
  ...['ổ cắm', 'ổ cắm bếp'].flatMap((d) => [`bật ${d}`, `tắt ${d}`]),
  'tưới cây',
  'mở cửa chính',
  'chế độ ngủ',
  'bật chế độ ngủ',
  'chế độ tập trung',
  'bật chế độ tập trung',
];
const EN_BASES = ['turn on the light', 'turn off the light', 'turn on the plug', 'turn off the plug', 'unlock the front door'];
const VI_NOT = ['đừng', 'đừng có', 'khỏi', 'khỏi cần', 'không cần', 'không cần phải', 'thôi khỏi', 'thôi đừng', 'chưa cần', 'không được', 'không phải'];
const EN_NOT = ["don't", 'do not', 'no need to', 'never'];
const BEFORE = ['', 'vega ơi ', 'dạ ', 'làm ơn ', 'Vegas, '];
const AFTER = ['', ' nhé', ' nha', ' đâu', ' giúp mình', '.', '!'];

describe('negation properties (seeded)', () => {
  it('every base command acts on its own (the property below is not vacuous)', () => {
    expect([...BASES, ...EN_BASES].filter((b) => !acts(b))).toEqual([]);
  });

  it('a negated command never acts, Vietnamese', () => {
    const r = seeded(0x5eed01);
    const wrong = new Set<string>();
    for (let i = 0; i < 600; i++) {
      let t = `${r.pick(BEFORE)}${r.pick(VI_NOT)} ${r.pick(BASES)}${r.pick(AFTER)}`;
      if (r.next() < 0.2) t = t.toUpperCase();
      if (r.next() < 0.2) t = t.normalize('NFD');
      if (acts(t)) wrong.add(t);
    }
    expect([...wrong].sort()).toEqual([]);
  });

  it('a command taken back at the end never acts', () => {
    const r = seeded(0x5eed03);
    const wrong = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const t = `${r.pick(BEFORE)}${r.pick(BASES)}${r.pick([' thôi khỏi', ', thôi khỏi', ' thôi không cần đâu', ', khỏi đi', ' à thôi khỏi', ', huỷ', ', nhầm', ', never mind'])}`;
      if (acts(t)) wrong.add(t);
    }
    expect([...wrong].sort()).toEqual([]);
  });

  it('a negated command never acts, English', () => {
    const r = seeded(0x5eed02);
    const wrong = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const t = `${r.pick(['', 'please ', 'vegas, '])}${r.pick(EN_NOT)} ${r.pick(EN_BASES)}${r.pick(['', ' please', '.', '!'])}`;
      if (acts(t)) wrong.add(t);
    }
    expect([...wrong].sort()).toEqual([]);
  });
});
