import { afterEach, describe, expect, it } from 'vitest';
import type { ChatFn } from '../src/agent';
import { loadConfig } from '../src/config';
import { exampleKey, homeBlock, learnable, toJsonl } from '../src/examples';
import { Hints, quiet } from '../src/hints';
import type { HintsDeps } from '../src/hints';
import { chat } from '../src/llm';
import { Memory } from '../src/memory';
import { Settings } from '../src/settings';
import { Store } from '../src/store';
import type { SceneOut } from '../src/bus';
import type { ToolCall } from '../src/tools';
import { fakeOllama } from './fakeollama';
import { makeAgent, script } from './harness';

const owner = (text: string, id = `UI-${Math.random().toString(36).slice(2, 7)}`) => ({ id, text, origin: 'owner' as const });
const LIGHT_ON = { name: 'set_device', args: { device: 'livingroom/light', on: true } };

describe('learning from corrections (brief 0045 B1–B4)', () => {
  it('keys, what can be learned, the PC block and the JSONL', () => {
    expect(exampleKey('VEGAS ơi, làm cái kia đi!')).toBe('lam cai kia di');
    expect(learnable('làm cái kia đi', [LIGHT_ON as ToolCall])).toHaveLength(1);
    expect(learnable('làm cái kia đi', [{ name: 'add_reminder', args: { at: 1, text: 'x' } } as never])).toBeNull(); // a time does not repeat as is
    expect(learnable('x'.repeat(81), [LIGHT_ON as ToolCall])).toBeNull();
    const e = { id: 1, ts: 1, said: 'làm cái kia đi', key: 'lam cai kia di', fix: 'ý tôi là bật đèn', calls: [LIGHT_ON] };
    expect(homeBlock([], [e])).toContain('"làm cái kia đi" → set_device {"device":"livingroom/light","on":true}');
    expect(homeBlock([], [])).toBeNull();
    const line = JSON.parse(toJsonl([e], 'sys')) as { messages: { role: string; content: string; tool_calls?: { function: { name: string; arguments: string } }[] }[] };
    expect(line.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant']);
    expect(line.messages[2]!.tool_calls![0]!.function).toEqual({ name: 'set_device', arguments: '{"device":"livingroom/light","on":true}' });
  });

  it('a correction teaches the no-AI router: the same sentence does what the correction did', async () => {
    // the AI lists the devices instead of acting, then gets the correction right
    let n = 0;
    const turns: Record<number, { name: string; args: Record<string, unknown> }> = { 1: { name: 'list_devices', args: {} }, 3: LIGHT_ON };
    const fn: ChatFn = async () => {
      const c = turns[++n];
      return { message: { role: 'assistant', content: c ? null : 'done', ...(c && { tool_calls: [{ id: `t${n}`, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.args) } }] }) }, usage: { in: 1, out: 1 } };
    };
    const t = makeAgent({ chat: fn });
    await t.agent.handle(owner('làm cái kia đi'));
    await t.agent.handle(owner('không, ý tôi là đèn phòng khách'));
    expect(t.store.examples()).toMatchObject([{ said: 'làm cái kia đi', key: 'lam cai kia di', calls: [LIGHT_ON] }]);
    t.sets.length = 0;
    const calls = t.llm.calls;
    expect(await t.agent.handle(owner('Làm cái kia đi!'))).toMatchObject({ path: 'local' });
    expect(t.sets).toEqual([{ device: 'livingroom/light', on: true }]);
    expect(t.llm.calls).toBe(calls); // no AI
  });

  it('a voice nobody checked teaches nothing and is logged as such; the owner\'s checked voice does (security review L4)', async () => {
    const run = async (speaker?: 'owner') => {
      let n = 0;
      const turns: Record<number, { name: string; args: Record<string, unknown> }> = { 1: { name: 'list_devices', args: {} }, 3: LIGHT_ON };
      const fn: ChatFn = async () => {
        const c = turns[++n];
        return { message: { role: 'assistant', content: c ? null : 'done', ...(c && { tool_calls: [{ id: `t${n}`, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.args) } }] }) }, usage: { in: 1, out: 1 } };
      };
      const t = makeAgent({ chat: fn });
      const said = (text: string) => ({ ...owner(text), via: 'voice' as const, ...(speaker && { speaker }) });
      await t.agent.handle(said('làm cái kia đi'));
      await t.agent.handle(said('không, ý tôi là đèn phòng khách'));
      return t.store;
    };
    const stranger = await run();
    expect(stranger.examples()).toEqual([]);
    expect(stranger.lastCommands().map((c) => c.speaker)).toEqual(['unchecked', 'unchecked']);
    const me = await run('owner');
    expect(me.examples()).toHaveLength(1);
    expect(me.lastCommands().map((c) => c.speaker)).toEqual(['owner', 'owner']);
  });

  it('a "no" that cancels a Confirm card teaches nothing (PR 219), nor a correction minutes later', async () => {
    const t = makeAgent({ chat: script([{ name: 'list_devices', args: {} }]) });
    await t.agent.handle(owner('bật ổ cắm bếp')); // high risk: a Confirm card
    await t.agent.handle(owner('không'));
    await t.agent.handle(owner('không, bật đèn phòng khách'));
    expect(t.store.examples()).toEqual([]);
  });

  it('forgetting everything forgets the corrections too', () => {
    const store = new Store(':memory:');
    store.addExample({ ts: 1, said: 'a b', key: 'a b', fix: 'không, c', calls: [LIGHT_ON] });
    new Memory(store).forgetAll('vi');
    expect(store.examples()).toEqual([]);
  });
});

describe('what only the PC\'s AI sees (brief 0045 A4, B3)', () => {
  let pc: Awaited<ReturnType<typeof fakeOllama>> | null = null;
  afterEach(async () => {
    await pc?.close();
    pc = null;
  });
  const ASK = 'kể chuyện về đèn phòng khách nhà mình đi';

  async function run(on: boolean) {
    const p = await fakeOllama();
    if (on) pc = p;
    else await p.close();
    const sent: { who: string; text: string }[] = [];
    const fn: ChatFn = (prov, req, o) => (sent.push({ who: prov.name, text: JSON.stringify(req.messages) }), chat(prov, req, o));
    const store = new Store(':memory:');
    const memory = new Memory(store);
    memory.remember('đèn phòng khách tôi thích để sáng vừa', 'vi', { auto: true });
    memory.remember('đèn phòng khách là đèn vàng', 'vi');
    store.addExample({ ts: 1, said: 'làm cái kia đi', key: 'lam cai kia di', fix: 'ý tôi là bật đèn', calls: [LIGHT_ON] });
    const t = makeAgent({ env: p.env, chat: fn, deps: { memory, store } });
    await t.agent.handle(owner(ASK));
    return { sent, store };
  }

  it('PC on: learned items and corrections go to the PC model', async () => {
    const { sent, store } = await run(true);
    expect(sent[0]!.who).toBe('ollama');
    expect(sent[0]!.text).toContain('tôi thích để sáng vừa');
    expect(sent[0]!.text).toContain('làm cái kia đi');
    expect([...store.memorySent().keys()].sort()).toEqual([1, 2]);
  });

  it('PC off: a turn on another model (here the offline mock; cloud-gate.ts refuses a real cloud) never carries what VEGAS learned', async () => {
    const { sent, store } = await run(false);
    expect(sent.map((s) => s.who)).not.toContain('ollama');
    expect(sent.length).toBeGreaterThan(0);
    for (const s of sent) {
      expect(s.text).toContain('đèn vàng');
      expect(s.text).not.toContain('sáng vừa');
      expect(s.text).not.toContain('làm cái kia đi');
    }
    expect([...store.memorySent().keys()]).toEqual([2]);
  });
});

describe('in-the-moment hints (brief 0045 C)', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 24, h, m).getTime();

  function setup(o: { now: number; co2?: number; pcSince?: number | null; home?: boolean | null; waiting?: boolean; config?: Partial<HintsDeps['config']> }) {
    const store = new Store(':memory:');
    const shown: SceneOut[] = [];
    const offers: (ToolCall[] | null)[] = [];
    const clock = { now: o.now };
    const routine = { name: 'routine', args: { name: 'đi ngủ', steps: [] } } as unknown as ToolCall;
    const h = new Hints({
      config: { ...loadConfig({}), ...o.config },
      lang: 'vi',
      store,
      co2: () => (o.co2 === undefined ? null : { where: 'Bedroom', ppm: o.co2 }),
      pc: () => (o.pcSince === undefined ? null : { online: o.pcSince !== null, at: o.pcSince }),
      atHome: () => o.home ?? true,
      waiting: () => !!o.waiting,
      sleep: () => ({ name: 'đi ngủ', call: routine }),
      offer: (c) => offers.push(c),
      notify: (s) => shown.push(s),
      log: () => {},
      now: () => clock.now,
    });
    return { h, store, shown, offers, clock };
  }
  const text = (s: SceneOut) => (s.data as { error: string }).error;

  it('quiet hours wrap midnight', () => {
    expect(quiet(at(1), '00:30', '07:00')).toBe(true);
    expect(quiet(at(7), '00:30', '07:00')).toBe(false);
    expect(quiet(at(23, 30), '23:00', '06:00')).toBe(true);
    expect(quiet(at(5), '23:00', '06:00')).toBe(true);
    expect(quiet(at(12), '23:00', '06:00')).toBe(false);
  });

  it('CO₂ over the line: one information card, then nothing for 2 hours', () => {
    const t = setup({ now: at(9), co2: 1180 });
    t.h.tick();
    expect(t.shown).toHaveLength(1);
    expect(text(t.shown[0]!)).toBe('CO₂ ở Bedroom đang 1180 ppm, trên ngưỡng 1000. Sếp mở cửa sổ một lúc cho thoáng nhé.');
    expect(t.shown[0]!.data).not.toHaveProperty('confirm');
    t.clock.now = at(10); // card gone, 30-minute gap passed, the CO₂ cooldown not
    t.h.tick();
    expect(t.shown).toHaveLength(1);
    t.clock.now = at(11, 1);
    t.h.tick();
    expect(t.shown).toHaveLength(2);
  });

  it('nothing in the quiet hours, with the owner away, over a waiting card, or with HINTS off', () => {
    for (const o of [{ now: at(3) }, { now: at(9), home: false }, { now: at(9), waiting: true }, { now: at(9), config: { hints: false } }]) {
      const t = setup({ co2: 1500, ...o });
      t.h.tick();
      expect(t.shown).toEqual([]);
    }
  });

  it('late with the PC on: a Confirm card for the "đi ngủ" routine; nothing runs by itself', () => {
    const t = setup({ now: at(23, 10), pcSince: at(20) });
    t.h.tick();
    expect(t.shown).toHaveLength(1);
    expect(t.shown[0]!.data).toMatchObject({ confirm: true });
    expect(text(t.shown[0]!)).toContain('Sếp đi ngủ không?');
    expect(t.offers).toHaveLength(1); // held for the owner's "yes" on the agent's card
    expect(t.offers[0]![0]!.name).toBe('routine');
  });

  it('a long stretch on the PC: a break, at most 4 hints a day and one per 30 minutes', () => {
    const t = setup({ now: at(9), pcSince: at(7) });
    t.h.tick();
    expect(text(t.shown[0]!)).toBe('Máy tính bật liền 2 giờ 0 phút rồi. Sếp đứng dậy nghỉ mắt 5 phút nhé.');
    for (let m = 10; m < 90; m += 10) {
      t.clock.now = at(9, m);
      t.h.tick();
    }
    expect(t.shown).toHaveLength(1); // 90 minutes of cooldown
    for (let h = 11; h <= 20; h++) {
      t.clock.now = at(h);
      t.h.tick();
    }
    expect(t.shown).toHaveLength(4); // the day's cap
  });

  it('"không nhắc nữa" turns that kind off for good; HINTS on again brings it back', () => {
    const t = setup({ now: at(23, 10), pcSince: at(20) });
    t.h.tick();
    expect(t.h.answer('có')).toBeNull(); // the agent's Confirm runs it
    t.clock.now = at(23, 10) + 1000;
    expect(t.h.answer('vegas ơi không nhắc nữa nhé')).toBeNull(); // the card already got an answer
    const u = setup({ now: at(23, 10), pcSince: at(20) });
    u.h.tick();
    expect(u.h.answer('Không nhắc nữa nhé')).toBe('Dạ, em sẽ không gợi ý chuyện này nữa. Bật lại ở Cài đặt › Gợi ý.');
    expect(u.offers.at(-1)).toBeNull(); // the card's action withdrawn
    expect(u.store.suggestion('hint:late')).toBe('never');
    expect(u.store.lastSuggestion()).toBeNull(); // hints never hold back the weekly rule suggestions
    const config = loadConfig({});
    const s = new Settings({ config, store: u.store, now: () => at(23, 20), log: () => {} });
    s.set('HINTS', false);
    s.set('HINTS', true);
    expect(u.store.suggestion('hint:late')).toBeNull();
  });
});
