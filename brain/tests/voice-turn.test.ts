import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { SYSTEM_COMMAND, eventTopic } from '@vega/contract';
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
  const results = new Map<string, { result: string; at: number }>();
  const announces: string[] = [];
  const logs: string[] = [];

  /** Says `text` as pc-agent does, `late` ms ago; the time it was sent. */
  const say = (id: string, text: string, late = 0, via: 'voice' | null = 'voice') => {
    spy.publish(SYSTEM_COMMAND, JSON.stringify({ v: 1, id, text, ts: new Date(Date.now() - late).toISOString(), ...(via && { via }) }));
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
    await brain?.stop();
    await sim.stop();
    spy.end(true);
    await broker.close();
    await pc?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('the SD card stalls: commands that need no AI are answered in under 1 s, and every write reaches the disk after it', async () => {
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
    const card = new DatabaseSync(join(dir, 'brain.db'));
    card.exec('BEGIN IMMEDIATE');
    const said = [['VOICE-1', 'mấy giờ rồi'], ['VOICE-2', 'nhắc tôi 3 giờ chiều mai gọi mẹ'], ['VOICE-3', 'bật đèn phòng khách'], ['VOICE-4', 'mấy giờ rồi']] as const;
    const took: number[] = [];
    for (const [id, text] of said) {
      const t0 = say(id, text);
      await wait(() => results.has(id));
      took.push(results.get(id)!.at - t0);
    }
    expect(Math.max(...took)).toBeLessThan(1000);
    expect(brain!.store.waiting).toBeGreaterThan(0); // still only in memory
    expect(brain!.store.pendingReminders()).toHaveLength(1);
    await wait(() => logs.some((l) => l.startsWith('[store] not saved to disk: database is locked')));
    card.exec('ROLLBACK');
    card.close();
    await wait(() => brain!.store.waiting === 0);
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
    t.agent.tooLate(cmd);
    ctl.abort();
    const scenes = t.scenes.length;
    release();
    await turn;
    expect(t.results.map((r) => r.text)).toEqual([expect.stringMatching(/^Việc này lâu quá.*Đã làm: Bedroom 27\.2°C\.$/)]);
    expect(t.sets).toEqual([]);
    expect(t.scenes).toHaveLength(scenes);
  });
});

describe('why the PC\'s AI did not answer: the true reason', () => {
  const owner = (text: string, id = 'UI-1') => ({ id, text, origin: 'owner' as const });
  const ONLINE = JSON.stringify({ v: 1, online: true, ts: new Date().toISOString(), agent: '0.9', contract: 27, host: 'PC' });

  it('the PC is on and its AI is not running: said so; "đang tắt" once pc-agent says the PC is off', async () => {
    const pc = await fakeOllama();
    await pc.close();
    const t = makeAgent({ env: { ...pc.env, LLM_ROUTER: 'cloud', LLM_CLOUD_BASE_URL: 'https://cloud.example.com/v1', LLM_CLOUD_MODEL: 'big', LLM_CLOUD_API_KEY: 'k', LLM_CLOUD_PRICE_IN: '0', LLM_CLOUD_PRICE_OUT: '0' } });
    t.agent.pcStateMsg(ONLINE);
    expect((await t.agent.handle(owner(PRIVATE))).answer).toMatch(/^Máy tính đang bật nhưng AI trên đó không trả lời nên em/);
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    expect((await t.agent.handle(owner(PRIVATE, 'UI-2'))).answer).toMatch(/^Máy tính đang tắt nên em/);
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
