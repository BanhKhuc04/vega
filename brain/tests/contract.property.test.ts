import { describe, expect, it } from 'vitest';
import { parseMessage } from '@vega/contract';
import { seeded } from './seeded';

// Every MQTT payload a screen or the brain reads goes through parseMessage: whatever arrives (another client's bug, a
// hostile publisher with a stolen password, a truncated retained message), it never throws, and what it lets through is
// bounded: finite numbers, short strings, short arrays. Generated from valid samples of each topic, then mutated.
const NOW = Date.UTC(2026, 11, 12, 9);
const SAMPLES: [string, Record<string, unknown> | string][] = [
  ['vega/bedroom/env/state', { v: 1, ts: '2026-12-12T09:00:00Z', temp_c: 28.4, humidity: 60, co2_ppm: 1180 }],
  ['vega/balcony/plant/state', { v: 1, soil_pct: 34, watering: false, tank_empty: true }],
  ['vega/entry/door/state', { v: 1, locked: true, lockout: false }],
  ['vega/entry/door/event', { v: 1, ts: '2026-12-12T08:59:00Z', event: 'unlock', by: 'finger', finger: 3 }],
  ['vega/bedroom/ac/state', { v: 1, power: true, mode: 'cool', target_c: 26, fan_speed: 'low' }],
  ['vega/bedroom/ac/meta', { v: 1, kind: 'esp32', oneway: true, ac_protocol: 'DAIKIN' }],
  ['vega/kitchen/plug/meta', { v: 1, kind: 'esp8266', name: 'Kettle', room_name: 'Kitchen', aliases: ['ổ cắm', 'plug'], risk: 'high' }],
  ['vega/balcony/plant/diag', { v: 1, fw: 'a1b2c3d', rssi: -61, uptime_s: 3600 }],
  ['vega/desk/core/state', { v: 1, state: 'idle', mic: 'on', events: true }],
  ['vega/system/events', { v: 1, type: 'ci', repo: 'r', failed: 2, ts: '2026-12-12T09:00:00Z' }],
  ['vega/system/events', { v: 1, type: 'next_event', title: 't', detail: 'd', at: '2026-12-12T12:00:00Z' }],
  ['vega/system/events', { v: 1, type: 'co2_series', room: 'b', values: [1, 2, 3] }],
  ['vega/system/events', { v: 1, type: 'command_result', id: 'a', result: 'ok', speak: 'ok', sources: [{ n: 1, title: 't', url: 'https://example.com/' }] }],
  ['vega/system/events/announce', { v: 1, type: 'announce', text: 'xin chào', ts: '2026-12-12T09:00:00Z' }],
  ['vega/system/events/mood', { v: 1, type: 'mood', mood: 'missing', valence: -0.2, arousal: 0.15, reason: 'away 7 h', ts: '2026-12-12T09:00:00Z' }],
  ['vega/system/events/llm_usage', { v: 1, type: 'llm_usage', day: '2026-12-12', spent_usd: 0.0012, budget_usd: 0.05, calls: 4, tokens_in: 2800, tokens_out: 200 }],
  ['vega/system/pi', { v: 1, cpu_pct: 23, temp_c: 52, mem_pct: 40, uptime_s: 100 }],
  ['vega/system/net', { v: 1, latency_ms: 38 }],
  ['vega/system/command', { v: 1, id: 'c1', text: 'bật đèn', ts: '2026-12-12T09:00:00Z', via: 'voice' }],
  ['vega/ui/scene', { v: 1, scene: 'idle', data: { caption: 'hi' } }],
  ['vega/bedroom/env/availability', 'online'],
];
const BIG = 'x'.repeat(100_000);
const NUMS = [1e308, -1e308, 2 ** 53 + 1, -1, 0, 0.5, 1e-320, 99999999999];
const ODD = [null, true, [], {}, '', BIG, 'ọ̣̣̣̣̣̣̣̣', '<img src=x onerror=alert(1)>', Array.from({ length: 10_000 }, () => 1), Array.from({ length: 5_000 }, () => BIG.slice(0, 50))];

function mutate(r: ReturnType<typeof seeded>, x: Record<string, unknown>): Record<string, unknown> {
  const o: Record<string, unknown> = { ...x };
  const keys = Object.keys(o);
  for (let k = r.int(1, 3); k > 0; k--) {
    const key = r.next() < 0.15 ? r.pick(['extra', '__proto__', 'constructor', 'v']) : r.pick(keys);
    const old = o[key];
    o[key] = typeof old === 'number' && r.next() < 0.7 ? r.pick(NUMS) : typeof old === 'string' && r.next() < 0.5 ? old + BIG.slice(0, r.int(1, 5000)) : r.pick(ODD);
  }
  return o;
}

/** Every string ≤ 4000 characters, every array ≤ 1000 items, every number finite, anywhere in the update. */
function bounded(u: unknown, path = ''): string[] {
  if (typeof u === 'string') return u.length > 4000 ? [`${path}: string of ${u.length}`] : [];
  if (typeof u === 'number') return Number.isFinite(u) ? [] : [`${path}: ${u}`];
  if (Array.isArray(u)) return [...(u.length > 1000 ? [`${path}: array of ${u.length}`] : []), ...u.slice(0, 3).flatMap((x, i) => bounded(x, `${path}[${i}]`))];
  if (u && typeof u === 'object') return Object.entries(u).flatMap(([k, v]) => bounded(v, `${path}.${k}`));
  return [];
}

describe('contract parseMessage properties (seeded)', () => {
  it('the samples parse (the property below is not vacuous)', () => {
    expect(SAMPLES.filter(([t, p]) => parseMessage(t, typeof p === 'string' ? p : JSON.stringify(p), NOW) === null).map(([t]) => t)).toEqual([]);
  });

  it('a mutated payload never throws and what passes is bounded', () => {
    const r = seeded(0xc0de);
    const wrong = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const [topic, sample] = r.pick(SAMPLES);
      const payload = typeof sample === 'string' ? r.pick([sample, BIG, 'ONLINE', ' online', 'online\n']) : JSON.stringify(mutate(r, sample));
      let u: unknown;
      try {
        u = parseMessage(topic, payload, NOW);
      } catch (e) {
        wrong.add(`${topic}: threw ${(e as Error).message.slice(0, 60)}`);
        continue;
      }
      for (const w of bounded(u)) wrong.add(`${topic} ${w}`);
    }
    expect([...wrong].sort()).toEqual([]);
  });

  it('broken JSON, deep nesting and binary junk never throw', () => {
    const r = seeded(0xc0df);
    for (let i = 0; i < 300; i++) {
      const [topic] = r.pick(SAMPLES);
      const junk = r.pick(['{', '[[[[[[[[', '['.repeat(100_000), '{"v":1,'.repeat(1000), '\u0000\uffff', 'null', '1e999', '"\\ud800"', String.fromCharCode(...Array.from({ length: 200 }, () => r.int(0, 65535)))]);
      expect(() => parseMessage(topic, junk, NOW), `${topic} ${junk.slice(0, 20)}`).not.toThrow();
    }
  });
});
