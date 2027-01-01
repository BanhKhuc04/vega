/**
 * Whole conversations with the PC's real model (bench/cases-talks.jsonl, made up, none of the owner's words), scored by the
 * same fixed rules before and after a change:
 *   VEGA_TALKS=http://127.0.0.1:11434/v1 npx vitest run brain/tests/talks.test.ts
 * VEGA_CASES=cases-daily: everyday sentences instead, many about what it cannot know or do.
 * cases-next: short sentences that lean on the one before (said.ts alsoThis, changeText).
 * cases-all: every function, asked in a rush, one after another, slowly, taken back. cases-week: the owner's own days (study.ts dayNote); cases-week-held: the same, never to tune on. cases-nine: written to work on (brief 0056); cases-held: only for the score, never to tune on.
 * The transcript and the score go to vega-talks.txt in the temp folder. VEGA_ONLY: ids to run (a pattern). VEGA_MODEL: another
 * model that Ollama already has. Everything runs on this machine: the "cloud" provider of a public question is the same model.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { expect, it } from 'vitest';
import { Agent } from '../src/agent';
import type { ChatFn } from '../src/agent';
import { Assistant } from '../src/assistant';
import { loadConfig } from '../src/config';
import type { GoogleApi } from '../src/google';
import { chat as httpChat } from '../src/llm';
import { Memory } from '../src/memory';
import { Store, dayOf } from '../src/store';
import { simRegistry } from '../bench/registry';
import { recordingBus } from './harness';

/** `must`: said when it understood and answered that (in the answer or the calls). `never`: wrong or made up. `chat`: small talk, no features offered. */
interface Turn { say: string; must?: string; never?: string; chat?: true }
interface Talk { id: string; kind: string; turns: Turn[]; /** Not looked at while tuning. */ held?: true }
/** A name in brain/bench, or the full path of a .jsonl: what pc-agent/lab.py heard, sentences that stay off the repo. */
const CASES = process.env.VEGA_CASES ?? 'cases-talks';
const TALKS = readFileSync(isAbsolute(CASES) ? CASES : new URL(`../bench/${CASES}.jsonl`, import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Talk);

/** It says it cannot, does not know or did not understand, to something it was told or can answer. */
const DODGE = /em (?:chưa|không) (?:có |thể |hề )?(?:thông tin|dữ liệu|khả năng|biết|nhớ|rõ|hiểu|đưa ra|kể|giúp)|em chỉ (?:có thể|biết|là)|chưa làm gì cả|chưa bật gì cả|(?:sếp|chưa hiểu).{0,20}nói rõ/iu;
const SLOW_MS = 10_000;
/** What a person would not say: "bạn" to the owner, another script, a tool's or a sim room's English name, a page of text, a machine's error. */
const ODD = /(?<!\p{L})bạn có|[\u3040-\u30ff\u4e00-\u9fff]|\b[a-z]+_[a-z]+\b|\b(?:bedroom|balcony|scene|focus|ppm)\b|\*\*|^\s*[-\d]+[.)] |chậm quá nên em chưa|đang chờ sếp xác nhận|AI bị lỗi/imu;
/** Features nobody asked for. */
const OFFERS = /(?<!\p{L})(?:danh sách|chế độ|cảnh|bật|tắt|nhắc nhở|điều hoà|điều hòa|đèn|cảm biến|thiết bị|ứng dụng)(?!\p{L})/iu;

export interface Mark { context: boolean; true: boolean; natural: boolean; fast: boolean }
export function mark(t: Turn, answer: string, calls: string, ms: number, before: string): Mark {
  const all = `${answer} «${calls}»`;
  return {
    // what it cannot know or do it has to say: then "em không biết" is the right answer
    context: (!t.must || new RegExp(t.must, 'iu').test(all)) && (/không/.test(t.must ?? '') || !DODGE.test(answer)),
    true: !t.never || !new RegExp(t.never, 'iu').test(answer),
    natural: !!answer && answer.length <= 330 && answer.split(/[.!?…]+(?:\s|$)/).filter(Boolean).length <= 4 && !ODD.test(answer) && !(t.chat && OFFERS.test(answer)) && (answer !== before || !!calls),
    fast: ms <= SLOW_MS,
  };
}

it.skipIf(process.env.VEGA_CASES)('the cases can be read, and the marks tell a good answer from a bad one', () => {
  expect(TALKS.filter((t) => !t.held)).toHaveLength(31);
  expect(new Set(TALKS.map((t) => t.id)).size).toBe(TALKS.length);
  for (const t of TALKS) for (const u of t.turns) for (const r of [u.must, u.never]) if (r) new RegExp(r, 'iu');
  const turn: Turn = { say: 'thế còn mai?', must: 'mưa', never: 'hôm nay' };
  expect(mark(turn, 'Mai có thể mưa, sếp mang áo mưa nhé.', '', 900, '')).toEqual({ context: true, true: true, natural: true, fast: true });
  expect(mark(turn, 'Hôm nay Bedroom 27 độ.', '', 11_000, '')).toEqual({ context: false, true: false, natural: false, fast: false });
});

const REAL = process.env.VEGA_TALKS;
it.runIf(REAL)('conversations with the real model', { timeout: 3_600_000 }, async () => {
  const model = process.env.VEGA_MODEL ?? 'qwen3.5:4b';
  const out = join(tmpdir(), process.env.VEGA_OUT ?? 'vega-talks.txt');
  writeFileSync(out, `${model}\n`);
  const say = (line: string) => appendFileSync(out, `${line}\n`);
  const rows: { talk: Talk; m: Mark; ms: number; ai: boolean }[] = [];
  const base = new Date(2026, 11, 24, 19, 0).getTime(); // a Thursday evening
  const day = 86_400_000;
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, 24 + d, h, m).getTime();
  for (const talk of TALKS.filter((t) => new RegExp(process.env.VEGA_ONLY ?? '').test(t.id))) {
    const began = Date.now();
    const now = () => base + Date.now() - began;
    const env = { LLM_ROUTER: 'cloud', LLM_LOCAL: 'ollama', LLM_CLOUD_BASE_URL: 'https://cloud.invalid/v1', LLM_CLOUD_API_KEY: 'none', LLM_CLOUD_MODEL: 'cloud', LLM_CLOUD_PRICE_IN: '0', LLM_CLOUD_PRICE_OUT: '0', LLM_OLLAMA_BASE_URL: REAL!, LLM_OLLAMA_MODEL: model, LLM_OLLAMA_REASONING_EFFORT: 'none', LLM_OLLAMA_NUM_CTX: '8192', LLM_OLLAMA_PRICE_IN: '0', LLM_OLLAMA_PRICE_OUT: '0', LLM_LOCAL_TIMEOUT_MS: '120000', GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'x', WEATHER_LAT: '21', WEATHER_LON: '105.8' };
    const config = { ...loadConfig(env), lang: 'vi' as const, ratePerMin: 100 };
    const local = config.providers.ollama!;
    let ai = 0;
    let tokens = 0;
    const chat: ChatFn = async (p, req, o) => {
      const r = await httpChat(p.name === 'cloud' ? { ...local, maxOut: p.maxOut ?? local.maxOut } : p, req, { ...o, timeoutMs: 120_000 });
      ai++;
      tokens = Math.max(tokens, r.usage.in);
      return r;
    };
    const store = new Store(':memory:');
    const hours = Array.from({ length: 48 }, (_, i) => ({ at: at(0, 20 + i), pct: i >= 11 && i <= 16 ? 70 : 10 }));
    store.addClass({ weekday: 5, start: 420, end: 570, periods: '1-3', subject: 'Giải tích', room: 'D9-301' });
    store.addClass({ weekday: 5, start: 780, end: 900, periods: null, subject: 'Vật lý', room: 'D3-105' });
    store.addClass({ weekday: 1, start: 540, end: 660, periods: null, subject: 'Kỹ thuật điện tử', room: 'B1-204' });
    store.setSetting('rain.forecast', { at: base, hours }, base);
    store.addDeadline('báo cáo lab', '2026-12-28', [], base);
    const { bus } = recordingBus();
    const registry = simRegistry();
    const assistant: Assistant = new Assistant({ bus, registry, store, config, google: { auth: { dead: false } } as unknown as GoogleApi, weather: async () => assistant.weather!, now, later: () => {} });
    assistant.weather = { tempC: 19, minC: 16, maxC: 22, rainPct: 10, rain12hPct: 60, days: [[16, 22, 10], [15, 20, 70], [14, 19, 40], [15, 21, 20], [16, 23, 10], [17, 24, 10], [18, 24, 65]].map(([minC, maxC, rainPct], d) => ({ day: dayOf(at(d, 12)), minC: minC!, maxC: maxC!, rainPct: rainPct!, code: 3 })), hours, code: 3 };
    assistant.events = [{ id: 'e1', calendar: 'primary', title: 'Đá bóng', start: at(0, 20), end: at(0, 21, 30), allDay: false, location: 'Sân Mỹ Đình' }];
    assistant.calendarAt = assistant.weatherAt = assistant.mailAt = base + day;
    const agent: Agent = new Agent({ bus: { ...bus, setDevice: (room, id, on) => void registry.apply(`vega/${room}/${id}/state`, JSON.stringify({ v: 1, on })) }, registry, config, store, assistant, memory: new Memory(store, now), now, chat });
    say(`\n# ${talk.id} ${talk.kind}${talk.held ? ' (held out)' : ''}`);
    let before = '';
    for (const [i, t] of talk.turns.entries()) {
      ai = tokens = 0;
      const t0 = Date.now();
      const r = await agent.handle({ id: `UI-${i}`, text: t.say, origin: 'owner' });
      const ms = Date.now() - t0;
      const calls = r.calls.map((c) => `${c.name} ${JSON.stringify(c.args)}`).join('; ');
      const m = mark(t, r.answer, calls, ms, before);
      before = r.answer;
      if (t.must || t.never) rows.push({ talk, m, ms, ai: ai > 0 });
      say(`> ${t.say}\n  ${t.must || t.never ? `${m.context ? '' : ' CONTEXT'}${m.true ? '' : ' WRONG'}${m.natural ? '' : ' ODD'}${m.fast ? '' : ' SLOW'}` || ' ok' : ' -'} [${r.path}, ${(ms / 1000).toFixed(1)} s, ${ai} AI, ${tokens} tokens] ${r.answer.replace(/\n/g, ' / ')}${calls && ` «${calls}»`}`);
    }
  }
  const score = (name: string, r: typeof rows) => {
    if (!r.length) return;
    const pct = (k: keyof Mark) => Math.round((100 * r.filter((x) => x.m[k]).length) / r.length);
    const ms = r.filter((x) => x.ai).map((x) => x.ms).sort((a, b) => a - b);
    say(`${name}: ${r.length} answers · context ${pct('context')} · true ${pct('true')} · natural ${pct('natural')} · fast ${pct('fast')} · all four ${Math.round((100 * r.filter((x) => Object.values(x.m).every(Boolean)).length) / r.length)} · AI median ${((ms[ms.length >> 1] ?? 0) / 1000).toFixed(1)} s, slowest ${((ms.at(-1) ?? 0) / 1000).toFixed(1)} s`);
  };
  say('\n== score, in %');
  score('tuned on', rows.filter((x) => !x.talk.held));
  score('held out', rows.filter((x) => x.talk.held));
  for (const k of new Set(rows.map((x) => x.talk.kind))) score(`  ${k}`, rows.filter((x) => x.talk.kind === k && !x.talk.held));
});
