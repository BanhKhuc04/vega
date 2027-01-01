import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { SYSTEM_COMMAND, SYSTEM_PC_QUERY, SYSTEM_PC_QUERY_RESULT, SYSTEM_PC_STATE, eventTopic } from '@vega/contract';
import { startBroker } from '../../tools/sim/src/broker';
import type { Broker } from '../../tools/sim/src/broker';
import { runSim } from '../../tools/sim/src/simlib';
import type { Sim } from '../../tools/sim/src/simlib';
import { loadConfig } from '../src/config';
import { LlmUnavailable } from '../src/llm';
import { isKettleCommand } from '../src/local';
import { startBrain } from '../src/service';
import type { Brain } from '../src/service';
import { Store } from '../src/store';
import { fakeOllama } from './fakeollama';
import { CO2_PAGES, fakeTavily } from './faketavily';
import { makeAgent } from './harness';

const wait = async (cond: () => boolean, ms = 15_000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition');
    await new Promise((r) => setTimeout(r, 5));
  }
};
/** None of the local routes knows it, and it is the owner's: the PC's AI only. */
const PRIVATE = 'với cái nóng thế này mình có nên mặc áo khoác không';

describe('a voice command always gets an answer in time (2026-12-24)', () => {
  let dir: string;
  let broker: Broker;
  let sim: Sim;
  let brain: Brain | null;
  let spy: MqttClient;
  let pc: Awaited<ReturnType<typeof fakeOllama>> | null;
  let card: DatabaseSync | null = null;
  const results = new Map<string, { result: string; at: number }>();
  const announces: string[] = [];
  const logs: string[] = [];

  /** Says `text` as pc-agent does, `late` ms ago; the time it was sent. */
  const say = (id: string, text: string, late = 0, via: 'voice' | null = 'voice', replaces?: string) => {
    spy.publish(SYSTEM_COMMAND, JSON.stringify({ v: 1, id, text, ts: new Date(Date.now() - late).toISOString(), ...(via && { via }), ...(replaces && { replaces }) }));
    return Date.now();
  };
  const start = async (env: Record<string, string> = {}) => {
    brain = startBrain(loadConfig({ MQTT_URL: `mqtt://127.0.0.1:${broker.port}`, LLM_ROUTER: 'mock', BRAIN_DB: join(dir, 'brain.db'), ...env }), { log: (m) => logs.push(m) });
    await wait(() => brain!.registry.switches().length === 2);
  };

  beforeEach(async () => {
    results.clear();
    announces.length = logs.length = 0;
    brain = pc = null;
    dir = mkdtempSync(join(tmpdir(), 'vega-voice-'));
    broker = await startBroker({ port: 0, wsPort: -1 });
    const url = `mqtt://127.0.0.1:${broker.port}`;
    spy = mqtt.connect(url, { reconnectPeriod: 0 });
    await new Promise<void>((r) => spy.once('connect', () => r()));
    spy.on('message', (t, p) => {
      if (t === eventTopic('announce')) announces.push(p.toString());
      if (t !== eventTopic('command_result') || !p.length) return;
      const m = JSON.parse(p.toString()) as { id: string; result: string };
      results.set(m.id, { result: m.result, at: Date.now() });
    });
    await spy.subscribeAsync(['vega/#']);
    sim = await runSim({ url, intervalMs: 60_000, piIntervalMs: 60_000 });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    card?.close(); // a failed test must not leave the file locked: the next ones would fail too
    card = null;
    await brain?.stop();
    await sim.stop();
    spy.end(true);
    await broker.close();
    await pc?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('the SD card stalls: commands that need no AI are answered without waiting for it, and every write reaches the disk after it', async () => {
    await start();
    // the card takes nothing: a write on the brain's own thread waits 2 s, and the file is locked for everyone else
    const real = DatabaseSync.prototype.prepare;
    vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql: string) {
      const st = real.call(this, sql);
      if (this.location() === null || /^\s*SELECT/i.test(sql)) return st;
      const run = st.run.bind(st) as (...a: unknown[]) => ReturnType<typeof st.run>;
      st.run = ((...a: unknown[]) => (Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000), run(...a))) as typeof st.run;
      return st;
    });
    card = new DatabaseSync(join(dir, 'brain.db'));
    card.exec('BEGIN IMMEDIATE');
    const said = [['VOICE-1', 'mấy giờ rồi'], ['VOICE-2', 'nhắc tôi 3 giờ chiều mai gọi mẹ'], ['VOICE-3', 'bật đèn phòng khách'], ['VOICE-4', 'mấy giờ rồi']] as const;
    const took: number[] = [];
    for (const [id, text] of said) {
      const t0 = say(id, text);
      await wait(() => results.has(id));
      took.push(results.get(id)!.at - t0);
    }
    expect(Math.max(...took)).toBeLessThan(2000); // one write on the brain's own thread takes 2 s; 1 s was too tight for a busy runner (1.6 s)
    expect(brain!.store.waiting).toBeGreaterThan(0); // still only in memory
    expect(brain!.store.unsaved!.writes).toBe(brain!.store.waiting);
    expect(brain!.store.unsaved!.ms).toBeGreaterThan(0);
    expect(brain!.store.pendingReminders()).toHaveLength(1);
    await wait(() => logs.some((l) => l.startsWith('[store] not saved to disk: database is locked')));
    expect(brain!.store.unsaved!.error).toBe('database is locked'); // what the health check says after 5 minutes
    card.exec('ROLLBACK');
    card.close();
    card = null;
    await wait(() => brain!.store.waiting === 0);
    expect(brain!.store.unsaved).toBeNull();
    await brain!.stop();
    brain = null;
    vi.restoreAllMocks();
    const s = new Store(join(dir, 'brain.db'));
    expect(s.lastCommands(10).map((c) => c.id)).toEqual(['VOICE-4', 'VOICE-3', 'VOICE-2', 'VOICE-1']);
    expect(s.pendingReminders()).toHaveLength(1);
    s.close();
  });

  it("the PC's AI hangs: the owner hears that it is too slow before pc-agent gives up, not that the PC is off", async () => {
    pc = await fakeOllama();
    pc.state.hang = true;
    await start(pc.env);
    const t0 = say('VOICE-1', PRIVATE, 21_000); // said 21 s ago: 4 of the 25 s are left
    await wait(() => results.has('VOICE-1'), 8000);
    expect(results.get('VOICE-1')!.at - t0).toBeLessThan(4500);
    expect(results.get('VOICE-1')!.result).toBe('AI trên máy tính trả lời chậm quá nên em chưa có câu trả lời, sếp hỏi lại sau nhé.');
    expect(pc.hits.chat).toBe(1); // no second round
  });

  it('a question about the screen that takes longer than the limit: the queue goes on, and its answer still comes', async () => {
    pc = await fakeOllama();
    pc.state.hang = true;
    await start({ ...pc.env, LLM_LOCAL_TIMEOUT_MS: '20000' });
    const ts = () => new Date().toISOString();
    spy.on('message', (t, p) => {
      if (t !== SYSTEM_PC_QUERY) return;
      const { id } = JSON.parse(p.toString()) as { id: string };
      spy.publish(SYSTEM_PC_QUERY_RESULT, JSON.stringify({ v: 1, ts: ts(), id, ok: true, look: { app: 'Chrome', title: 'Trang', lines: [{ t: 'Xin chào', b: [10, 10, 100, 20] }] } }));
    });
    spy.publish(SYSTEM_PC_STATE, JSON.stringify({ v: 1, online: true, ts: ts(), agent: '0.9', contract: 27, host: 'PC' }), { retain: true });
    await new Promise((r) => setTimeout(r, 200));
    say('VOICE-1', 'cái này là gì', 23_000); // 2 of the 25 s are left
    await wait(() => pc!.hits.chat === 1);
    say('VOICE-2', 'mấy giờ rồi');
    await wait(() => results.has('VOICE-2'), 5000);
    expect(results.has('VOICE-1')).toBe(false); // not "too slow": it is still reading
    pc.state.release();
    await wait(() => results.has('VOICE-1'), 5000);
    expect(results.get('VOICE-1')!.result).not.toMatch(/chậm quá|lâu quá/);
  });

  it('the owner goes on before the answer: that question is dropped at once, its AI stops, and the next one is answered', async () => {
    pc = await fakeOllama();
    pc.state.hang = true;
    await start(pc.env);
    say('VOICE-1', PRIVATE);
    await wait(() => pc!.hits.chat === 1);
    const t0 = say('VOICE-2', 'mấy giờ rồi', 0, 'voice', 'VOICE-1');
    await wait(() => results.has('VOICE-2'), 3000);
    expect(results.get('VOICE-2')!.at - t0).toBeLessThan(1000);
    await wait(() => pc!.hits.gone === 1, 3000);
    pc.state.hang = false;
    pc.state.release();
    say('VOICE-3', PRIVATE); // the PC's AI is not taken for broken
    await wait(() => results.has('VOICE-3'), 5000);
    expect(results.get('VOICE-3')!.result).not.toMatch(/Máy tính đang|AI trên máy tính/);
    expect(results.has('VOICE-1')).toBe(false);
    expect(announces).toEqual([]);
  });

  it('stuck behind a long command: told so in time, and never carried out later', async () => {
    pc = await fakeOllama();
    pc.state.hang = true;
    await start({ ...pc.env, LLM_LOCAL_TIMEOUT_MS: '5000' });
    say('UI-1', PRIVATE, 0, null);
    await wait(() => pc!.hits.chat === 1);
    const wasOn = brain!.registry.get('livingroom/light')!.on;
    say('VOICE-1', wasOn ? 'tắt đèn phòng khách' : 'bật đèn phòng khách', 23_000);
    await wait(() => results.has('VOICE-1'), 4000);
    expect(results.get('VOICE-1')!.result).toMatch(/^Em đang bận việc trước nên chưa làm lệnh này/);
    expect(results.has('UI-1')).toBe(false);
    await wait(() => results.has('UI-1'));
    await brain!.idle();
    await new Promise((r) => setTimeout(r, 200));
    expect(brain!.registry.get('livingroom/light')!.on).toBe(wasOn);
  });

  it('a stale voice command is still dropped, and the owner is told; a stale typed one is dropped in silence', async () => {
    await start();
    say('UI-OLD', 'bật đèn phòng khách', 41_000, null);
    say('VOICE-OLD', 'bật đèn phòng khách', 41_000);
    say('VOICE-NOW', 'mấy giờ rồi');
    await wait(() => results.has('VOICE-NOW') && announces.length > 0);
    expect(results.get('VOICE-OLD')!.result).toMatch(/trễ hơn 30 giây.*chưa làm gì/);
    expect(announces).toHaveLength(1);
    expect(results.has('UI-OLD')).toBe(false);
    expect(brain!.store.lastCommands(10).map((c) => c.id)).toEqual(['VOICE-NOW']);
  });

  it('logs when the event loop stood still for more than 2 s', async () => {
    await start();
    await new Promise((r) => setTimeout(r, 50));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3200);
    await wait(() => logs.some((l) => /event loop was blocked for \d\.\d s/.test(l)), 3000);
  });
});

describe('the limit of a voice turn, inside the agent', () => {
  it('a turn past its limit names what it did, then does and says nothing more', async () => {
    const ctl = new AbortController();
    let release!: () => void;
    let calls = 0;
    const t = makeAgent({
      chat: () =>
        ++calls === 1
          ? Promise.resolve({ message: { role: 'assistant', content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'get_sensor', arguments: '{"metric":"temp","room":"bedroom"}' } }] }, usage: { in: 1, out: 1 } })
          : new Promise((r) => (release = () => r({ message: { role: 'assistant', content: null, tool_calls: [{ id: 'b', type: 'function', function: { name: 'set_device', arguments: '{"device":"livingroom/light","on":true}' } }] }, usage: { in: 1, out: 1 } }))),
      temp: 27.2,
    });
    const cmd = { id: 'VOICE-1', text: PRIVATE, origin: 'owner' as const, via: 'voice' as const, deadline: Date.now() + 60_000, signal: ctl.signal };
    const turn = t.agent.handle(cmd);
    await wait(() => calls === 2);
    expect(t.agent.replaced(cmd)).toBe(false); // it has begun to do something: what the owner says next does not drop it
    t.agent.tooLate(cmd);
    ctl.abort();
    const scenes = t.scenes.length;
    release();
    await turn;
    expect(t.results.map((r) => r.text)).toEqual([expect.stringMatching(/^Việc này lâu quá.*Đã làm: Phòng ngủ 27,2°C\.$/)]);
    expect(t.sets).toEqual([]);
    expect(t.scenes).toHaveLength(scenes);
  });
});

describe('reading that takes longer than a voice turn: it finishes, and nothing else runs', () => {
  const LOOK = { app: 'Chrome', title: 'Trang', lines: [{ t: 'Đăng ký', b: [10, 10, 100, 20] }] };
  const tool = (name: string, args: unknown, id: string) => ({ id, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } });
  const voice = (text: string, ctl: AbortController) => ({ id: 'VOICE-1', text, origin: 'owner' as const, via: 'voice' as const, speaker: 'owner' as const, deadline: Date.now() + 60_000, signal: ctl.signal });
  /** The limit passes while the model works on `cmd`. */
  const pass = (t: ReturnType<typeof makeAgent>, cmd: ReturnType<typeof voice>, ctl: AbortController) => {
    expect(t.agent.tooLate(cmd)).toBe(false);
    ctl.abort();
    expect(t.results).toEqual([]);
  };

  it('the screen, through the AI: the answer comes under the same id, the light after it is refused, a new Confirm card stays', async () => {
    const pc = await fakeOllama();
    try {
      const ctl = new AbortController();
      let release: (() => void) | null = null;
      const t = makeAgent({
        env: pc.env,
        chat: (_p, req) =>
          req.tools?.length
            ? Promise.resolve({ message: { role: 'assistant', content: null, tool_calls: [tool('screen_ask', { question: 'gì đây' }, 'a'), tool('set_device', { device: 'livingroom/light', on: true }, 'b')] }, usage: { in: 1, out: 1 } })
            : new Promise((r) => (release = () => r({ message: { role: 'assistant', content: JSON.stringify({ say: 'Đây là trang đăng ký.' }) }, usage: { in: 1, out: 1 } }))),
      });
      t.pcq.reply = () => ({ ok: true, look: LOOK });
      const cmd = voice(PRIVATE, ctl);
      const turn = t.agent.handle(cmd);
      await wait(() => release !== null);
      pass(t, cmd, ctl);
      t.registry.apply('vega/kitchen/plug1/meta', JSON.stringify({ v: 1, kind: 'esp8266', name: 'Ấm đun nước', risk: 'high', aliases: ['ấm đun nước'] }));
      t.registry.apply('vega/kitchen/plug1/availability', 'online');
      t.registry.apply('vega/kitchen/plug1/state', JSON.stringify({ v: 1, on: false }));
      expect((await t.agent.handle({ id: 'VOICE-2', text: 'bật ấm', origin: 'owner' })).path).toBe('confirm');
      const card = t.scenes.at(-1)!;
      release!();
      await turn;
      expect(t.results.at(-1)).toMatchObject({ id: 'VOICE-1', text: 'Đây là trang đăng ký. Việc còn lại em chưa làm vì đã quá lâu, sếp nói lại nhé.', once: true });
      expect(t.sets).toEqual([]);
      expect(t.scenes.at(-1)).toBe(card);
      expect((await t.agent.handle({ id: 'VOICE-3', text: 'có', origin: 'owner' })).path).toBe('confirmed');
    } finally {
      await pc.close();
    }
  });

  it('research: the result and its sources still come', async () => {
    const web = await fakeTavily();
    web.setDefault(CO2_PAGES);
    try {
      const ctl = new AbortController();
      let release: (() => void) | null = null;
      const limits: number[] = [];
      const t = makeAgent({
        env: web.env,
        chat: (_p, req, o) => {
          limits.push(o!.timeoutMs!);
          const plan = String(req.messages[0]!.content).startsWith('You plan web searches');
          const res = { message: { role: 'assistant' as const, content: JSON.stringify(plan ? { queries: ['co2'] } : { answer: 'SCD40 nhỏ [1].', summary: 'SCD40 nhỏ.' }) }, usage: { in: 1, out: 1 } };
          return plan ? new Promise((r) => (release = () => r(res))) : Promise.resolve(res);
        },
      });
      const cmd = { ...voice('nghiên cứu cảm biến CO2 rẻ', ctl), deadline: Date.now() + 5000 };
      const turn = t.agent.handle(cmd);
      await wait(() => release !== null);
      pass(t, cmd, ctl);
      release!();
      await turn;
      expect(Math.min(...limits)).toBeGreaterThanOrEqual(45_000); // not cut to what was left of the turn
      expect(t.results).toHaveLength(1);
      expect(t.results[0]!.text).toContain('SCD40');
      expect(t.results[0]!.sources!.length).toBeGreaterThan(0);
    } finally {
      await web.close();
    }
  });
});

describe('why the PC\'s AI did not answer: the true reason', () => {
  const owner = (text: string, id = 'UI-1') => ({ id, text, origin: 'owner' as const });
  const ONLINE = JSON.stringify({ v: 1, online: true, ts: new Date().toISOString(), agent: '0.9', contract: 27, host: 'PC' });

  it('the PC is on and its AI is not running: said so; VEGAS closed too is said so', async () => {
    const pc = await fakeOllama();
    await pc.close();
    const t = makeAgent({ env: { ...pc.env, LLM_ROUTER: 'cloud', LLM_CLOUD_BASE_URL: 'https://cloud.example.com/v1', LLM_CLOUD_MODEL: 'big', LLM_CLOUD_API_KEY: 'k', LLM_CLOUD_PRICE_IN: '0', LLM_CLOUD_PRICE_OUT: '0' } });
    t.agent.pcStateMsg(ONLINE);
    expect((await t.agent.handle(owner(PRIVATE))).answer).toMatch(/^Máy tính đang bật nhưng AI trên đó không trả lời nên em/);
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    expect((await t.agent.handle(owner(PRIVATE, 'UI-2'))).answer).toMatch(/^VEGAS và AI trên máy tính đều đang đóng nên em/);
  });

  it('a cloud AI out of time on a public question: too slow, not offline', async () => {
    const t = makeAgent({ chat: () => Promise.reject(new LlmUnavailable('offline', 'mock: timeout')) });
    expect((await t.agent.handle(owner('thủ đô của Úc là gì'))).answer).toMatch(/^AI trả lời chậm quá/);
  });
});

describe('"đun nước" without AI', () => {
  const owner = (text: string, id = 'UI-1') => ({ id, text, origin: 'owner' as const });
  const kettle = (t: ReturnType<typeof makeAgent>, risk: 'low' | 'high') => {
    t.registry.apply('vega/kitchen/plug1/meta', JSON.stringify({ v: 1, kind: 'esp8266', name: 'Ấm đun nước', room_name: 'Bếp', risk, aliases: ['ấm đun nước'] }));
    t.registry.apply('vega/kitchen/plug1/availability', 'online');
    t.registry.apply('vega/kitchen/plug1/state', JSON.stringify({ v: 1, on: false }));
    expect(t.registry.get('kitchen/plug1')).toMatchObject({ on: false, online: true, risk });
  };

  it.each(['đun nước', 'Đun nước cho tôi.', 'Vegas ơi, đun nước giúp anh với', 'Đu nước cho tôi.', 'bật ấm', 'bật ấm đun nước', 'boil some water please'])('%s: no kettle yet, says what is needed', async (text) => {
    const t = makeAgent();
    const out = await t.agent.handle(owner(text));
    expect(out).toMatchObject({ path: 'local', calls: [], answer: expect.stringMatching(/chưa có ấm nào.*ổ cắm thông minh|no kettle.*smart plug/) });
    expect(t.llm.calls).toBe(0);
    expect(t.sets).toEqual([]);
  });

  it.each(['đừng đun nước', 'đun nước lúc 7 giờ', 'đun nước chưa', 'bật âm', 'đủ nước', 'cách đun nước', 'đun nước pha trà sữa'])('%s: not an order to boil now', (text) => {
    expect(isKettleCommand(text)).toBe(false);
  });

  it('a plug named as a kettle is switched like any plug, and a high-risk one waits for Confirm', async () => {
    const low = makeAgent();
    kettle(low, 'low');
    expect(await low.agent.handle(owner('đun nước cho tôi'))).toMatchObject({ path: 'local' });
    expect(low.sets).toEqual([{ device: 'kitchen/plug1', on: true }]);
    const high = makeAgent();
    kettle(high, 'high');
    expect(await high.agent.handle(owner('bật ấm'))).toMatchObject({ path: 'confirm' });
    expect(high.sets).toEqual([]);
    expect(high.llm.calls + low.llm.calls).toBe(0);
  });
});
