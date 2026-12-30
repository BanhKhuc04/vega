import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { CORE_STATE, SYSTEM_COMMAND, SYSTEM_EAR, SYSTEM_PC_STATE, SYSTEM_SOUND, deviceTopic, eventTopic } from '@vega/contract';
import { startBroker } from '../../tools/sim/src/broker';
import type { Broker } from '../../tools/sim/src/broker';
import { runSim } from '../../tools/sim/src/simlib';
import type { Sim } from '../../tools/sim/src/simlib';
import { loadConfig } from '../src/config';
import { startBrain } from '../src/service';
import { fakeGithub } from './fakegithub';
import { fakeOllama } from './fakeollama';
import type { Brain } from '../src/service';

const wait = async (cond: () => boolean, ms = 15_000) => { // finding 106: under the 20 s test timeout, so the wait reports first
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition');
    await new Promise((r) => setTimeout(r, 10));
  }
};

// findings 81, 105: the per-test timeout is 20 s in vitest.config.ts
describe('brain service over a real (in-process) broker with the simulator', () => {
  let broker: Broker;
  let sim: Sim;
  let brain: Brain;
  let spy: MqttClient;
  const last = new Map<string, string>();
  const announces: string[] = []; // finding 104: two brains announce; `last` keeps only whichever landed second
  const scenes: { scene: string; data?: Record<string, unknown> }[] = [];
  const cmd = (id: string, text: string, opts: { ts?: string; retain?: boolean } = {}) =>
    spy.publish(SYSTEM_COMMAND, JSON.stringify({ v: 1, id, text, ts: opts.ts ?? new Date().toISOString() }), { retain: opts.retain ?? false });
  const result = () => last.get(eventTopic('command_result'));

  beforeEach(async () => {
    last.clear();
    scenes.length = 0;
    announces.length = 0;
    broker = await startBroker({ port: 0, wsPort: -1 });
    const url = `mqtt://127.0.0.1:${broker.port}`;
    spy = mqtt.connect(url, { reconnectPeriod: 0 });
    await new Promise<void>((r) => spy.once('connect', () => r()));
    spy.on('message', (t, p) => {
      last.set(t, p.toString());
      if (t === eventTopic('announce')) announces.push(p.toString());
      if (t === 'vega/ui/scene' && p.length) scenes.push(JSON.parse(p.toString()));
    });
    await spy.subscribeAsync(['vega/#']);
    sim = await runSim({ url, intervalMs: 60_000, piIntervalMs: 60_000 }); // one reading each: stable values
    brain = startBrain(loadConfig({ MQTT_URL: url, LLM_ROUTER: 'mock', BRAIN_DB: ':memory:' }));
    await wait(() => brain.registry.switches().length === 2 && brain.registry.sensors('temp', 'bedroom').length === 1);
  });
  afterEach(async () => {
    await brain.stop();
    await sim.stop();
    spy.end(true);
    await broker.close();
  });

  it('a hint is not made while the owner plays: no card, no time used up; after the game it comes if it is still true', async () => {
    const now = new Date(2026, 11, 24, 22, 0).getTime();
    const pc = (more: object) => spy.publishAsync(SYSTEM_PC_STATE, JSON.stringify({ v: 1, online: true, ts: new Date(now - 3 * 3_600_000).toISOString(), agent: 'test', contract: 31, host: 'TEST-PC', ...more }), { retain: true });
    await pc({ game: true }); // retained, before the brain subscribes: a replay after a live message would bring the game back
    const ticks: { run: () => void; ms?: number }[] = [];
    const timer = vi.spyOn(globalThis, 'setInterval').mockImplementation(((run: () => void, ms?: number) => (ticks.push({ run, ms }), 0)) as never);
    const log: string[] = [];
    // the simulator's CO₂ follows the wall clock and is over 1000 ppm at night: that hint would come first
    const b2 = startBrain(loadConfig({ MQTT_URL: `mqtt://127.0.0.1:${broker.port}`, BRAIN_DB: ':memory:', HINT_CO2_PPM: '5000' }), { now: () => now, log: (m) => log.push(m) });
    const tick = (ms: number) => ticks.filter((t) => t.ms === ms && (ms !== 30_000 || String(t.run).includes('hints.tick'))).forEach((t) => t.run()); // MQTT's keepalive is 30 s too
    const hints = () => log.filter((m) => m.startsWith('[hints]'));
    try {
      await wait(() => b2.assistant.holding);
      tick(15_000);
      tick(30_000);
      expect(hints()).toEqual([]);
      await pc({});
      await wait(() => (tick(15_000), !b2.assistant.holding));
      tick(30_000);
      expect(hints()).toEqual(['[hints] break']);
    } finally {
      timer.mockRestore();
      await b2.stop();
    }
  });

  it('the voice agent starts listening (core/state): the PC model is loaded; a retained state from before a restart loads nothing', async () => {
    const p = await fakeOllama();
    await spy.publishAsync(CORE_STATE, JSON.stringify({ v: 1, state: 'listening', mic: 'on' }), { retain: true });
    const b2 = startBrain(loadConfig({ MQTT_URL: `mqtt://127.0.0.1:${broker.port}`, BRAIN_DB: ':memory:', ...p.env }));
    try {
      await wait(() => b2.registry.switches().length === 2); // the retained messages are in
      expect(p.hits.chat).toBe(0);
      await spy.publishAsync(CORE_STATE, JSON.stringify({ v: 1, state: 'idle', mic: 'on' }));
      await spy.publishAsync(CORE_STATE, JSON.stringify({ v: 1, state: 'listening', mic: 'on' }));
      await wait(() => p.hits.chat === 1);
    } finally {
      await b2.stop();
      await p.close();
    }
  });

  it('"phòng mấy độ, bật đèn giúp": the sim temperature, the virtual relay on, no LLM call in the ledger', async () => {
    const temp = JSON.parse(last.get(deviceTopic('bedroom', 'env', 'state'))!).temp_c as number;
    cmd('UI-1', 'phòng mấy độ, bật đèn giúp');
    await wait(() => !!result());
    expect(JSON.parse(result()!)).toMatchObject({ type: 'command_result', id: 'UI-1', result: `Phòng ngủ ${temp.toFixed(1).replace('.', ',')}°C · Đã bật đèn phòng khách` });
    await wait(() => JSON.parse(last.get(deviceTopic('livingroom', 'light', 'state'))!).on === true);
    expect(brain.store.llmCallsFor('UI-1')).toBe(0);
    expect(brain.store.lastCommands(1)[0]).toMatchObject({ id: 'UI-1', path: 'local', llmCalls: 0 });
    // M24: the switch is in the home's history
    await wait(() => brain.store.deviceEvents('livingroom/light', 5).length === 1);
    expect(brain.store.deviceEvents('livingroom/light', 5)[0]).toMatchObject({ event: 'on' });
  });

  // stability review P2 #16: it timed out once on CI. One brain only (the shared one would answer and confirm too), each step
  // waits for the MQTT message it needs, and the test has its own longer budget: a sim restart and a brain start come first
  it('door lock (brief 0025): "mở cửa" + "yes" unlocks through the confirm; a finger unlock is announced by name', async () => {
    const url = `mqtt://127.0.0.1:${broker.port}`;
    await brain.stop();
    await sim.stop();
    sim = await runSim({ url, intervalMs: 60_000, piIntervalMs: 60_000, esp: true });
    brain = startBrain(loadConfig({ MQTT_URL: url, LLM_ROUTER: 'mock', BRAIN_DB: ':memory:', FINGER_NAMES: '3:Mẹ' })); // afterEach stops it
    const door = () => JSON.parse(last.get(deviceTopic('entry', 'door', 'state')) ?? '{}') as { locked?: boolean };
    await wait(() => door().locked === true && brain.registry.get('entry/door')?.locked === true, 25_000);
    cmd('UI-D1', 'mở cửa');
    await wait(() => JSON.parse(result() ?? '{}').id === 'UI-D1', 25_000);
    expect(last.get(deviceTopic('entry', 'door', 'set'))).toBeUndefined(); // nothing before the owner confirms
    cmd('UI-D2', 'yes');
    await wait(() => last.has(deviceTopic('entry', 'door', 'set')) && door().locked === false, 25_000);
    sim.finger(3);
    await wait(() => announces.some((a) => a.includes('Mẹ mở cửa')), 25_000);
  }, 60_000);

  it('watches GitHub: the CI/CD row follows the real runs, a broken build raises the Alert scene', async () => {
    const gh = await fakeGithub();
    gh.setRuns('me/vega', [{ id: 1, workflow_id: 1, name: 'ci', conclusion: 'success' }]);
    const b2 = startBrain(loadConfig({ MQTT_URL: `mqtt://127.0.0.1:${broker.port}`, BRAIN_DB: ':memory:', GITHUB_TOKEN: gh.token, GITHUB_REPOS: 'me/vega', GITHUB_API_URL: gh.apiUrl }));
    try {
      await wait(() => !!last.get(eventTopic('ci')) && JSON.parse(last.get(eventTopic('ci'))!).repo === 'me/vega');
      expect(JSON.parse(last.get(eventTopic('ci'))!)).toMatchObject({ type: 'ci', repo: 'me/vega', failed: 0 });
      gh.setRuns('me/vega', [{ id: 2, workflow_id: 1, name: 'ci', conclusion: 'failure', message: 'oops' }]);
      await b2.ci!.pollOnce();
      await wait(() => JSON.parse(last.get(eventTopic('ci'))!).failed === 1);
      // (the shared test sim still runs its own demo rule; `npm run vega` turns it off when GitHub is watched)
      await wait(() => scenes.some((s) => s.scene === 'alert' && s.data?.url));
      expect(scenes.find((s) => s.scene === 'alert' && s.data?.url)).toMatchObject({ data: { ref: 'me/vega · ci', url: 'https://github.com/me/vega/actions/runs/2', explain: true } });
      expect(JSON.stringify([...last.values()])).not.toContain(gh.token); // the token never reaches MQTT
    } finally {
      await b2.stop();
      await gh.close();
    }
  });

  it('ignores retained, stale and malformed commands', async () => {
    cmd('OLD-1', 'bật đèn', { ts: new Date(Date.now() - 5 * 60_000).toISOString() });
    cmd('RET-1', 'bật đèn', { retain: true });
    spy.publish(SYSTEM_COMMAND, '{nope');
    spy.publish(SYSTEM_COMMAND, JSON.stringify({ v: 1, text: 'bật đèn' }));
    cmd('NOW-1', 'phòng mấy độ'); // processed after the others: when it is answered, they were already dropped
    await wait(() => !!result() && JSON.parse(result()!).id === 'NOW-1');
    await brain.idle();
    expect(brain.store.lastCommands().map((c) => c.id)).toEqual(['NOW-1']);
    expect(JSON.parse(last.get(deviceTopic('livingroom', 'light', 'state'))!).on).toBe(false);
    spy.publish(SYSTEM_COMMAND, '', { retain: true }); // clear the retained test command
  });

  it('M12: a voice the agent did not recognise cannot switch the light; the owner\'s can', async () => {
    const voice = (id: string, text: string, speaker: string) => spy.publish(SYSTEM_COMMAND, JSON.stringify({ v: 1, id, text, ts: new Date().toISOString(), via: 'voice', speaker }));
    voice('VOICE-1', 'bật đèn', 'unknown');
    await wait(() => !!result() && JSON.parse(result()!).id === 'VOICE-1');
    expect(JSON.parse(result()!).result).toContain('không nhận ra giọng chủ nhà');
    voice('VOICE-2', 'bật đèn', 'owner');
    await wait(() => JSON.parse(last.get(deviceTopic('livingroom', 'light', 'state'))!).on === true);
    expect(brain.store.lastCommands().map((c) => [c.id, c.origin])).toEqual([
      ['VOICE-2', 'owner'],
      ['VOICE-1', 'guest'],
    ]);
  });

  it('M13: sound events start off; one heard by the agent raises the Alert scene', async () => {
    await wait(() => last.get(SYSTEM_EAR) !== undefined);
    expect(JSON.parse(last.get(SYSTEM_EAR)!)).toMatchObject({ v: 1, events: false });
    spy.publish(SYSTEM_SOUND, JSON.stringify({ v: 1, ts: new Date().toISOString(), event: 'doorbell', score: 0.8 }));
    await wait(() => scenes.some((s) => s.scene === 'alert'));
    expect(scenes.find((s) => s.scene === 'alert')).toMatchObject({ data: { title: 'tiếng động', error: 'Có tiếng chuông cửa' } });
  });
});

// finding 108: a full disk (SQLITE_FULL on every write; WAL appends on each one) during the brain's own bookkeeping
describe('a full disk does not take the brain down', { timeout: 30_000 }, () => {
  it('a light change and a door event cannot be written: logged once, the command still answers, nothing uncaught, stop() resolves', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vega-full-'));
    const broker = await startBroker({ port: 0, wsPort: -1 });
    const url = `mqtt://127.0.0.1:${broker.port}`;
    const spy = mqtt.connect(url, { reconnectPeriod: 0 });
    await new Promise<void>((r) => spy.once('connect', () => r()));
    const results: string[] = [];
    const alerts: string[] = [];
    spy.on('message', (t, p) => {
      if (t === eventTopic('command_result')) results.push(p.toString());
      if (t === 'vega/ui/scene' && p.length && (JSON.parse(p.toString()) as { scene: string }).scene === 'alert') alerts.push(p.toString());
    });
    await spy.subscribeAsync(['vega/#']);
    const sim = await runSim({ url, intervalMs: 60_000, piIntervalMs: 60_000, esp: true });
    const logs: string[] = [];
    const brain = startBrain(loadConfig({ MQTT_URL: url, LLM_ROUTER: 'mock', BRAIN_DB: join(dir, 'brain.db'), HEALTH_WATCH: '1' }), { log: (m) => logs.push(m) });
    const uncaught: string[] = [];
    const onErr = (e: Error) => uncaught.push(e.message);
    const listeners = process.listeners('uncaughtException');
    process.removeAllListeners('uncaughtException'); // vitest's own would fail the whole run: record instead
    process.on('uncaughtException', onErr);
    let stopped: unknown;
    try {
      await wait(() => brain.registry.get('entry/door')?.locked === true && brain.registry.get('livingroom/light')?.on !== undefined, 10_000);
      const db = (brain.store as unknown as { db: { prepare(s: string): { run(...a: unknown[]): unknown } } }).db;
      const prepare = db.prepare.bind(db);
      db.prepare = (sql: string) => {
        const st = prepare(sql);
        if (!/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return st;
        return new Proxy(st, { get: (t, k) => (k === 'run' ? () => { throw Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }); } : (t as never)[k]) });
      };
      const wasOn = brain.registry.get('livingroom/light')!.on;
      spy.publish(SYSTEM_COMMAND, JSON.stringify({ v: 1, id: 'UI-F1', text: wasOn ? 'tắt đèn phòng khách' : 'bật đèn phòng khách', ts: new Date().toISOString() }));
      await wait(() => results.some((r) => r.includes('UI-F1')) && brain.registry.get('livingroom/light')!.on !== wasOn, 10_000);
      sim.finger(3); // the lock reports a finger: a device event written from the MQTT handler
      await wait(() => logs.some((l) => l.startsWith('[esp] entry/door')), 10_000);
      expect(uncaught).toEqual([]);
      expect(logs.filter((l) => l.includes('database or disk is full')).length).toBeGreaterThan(0);
      expect(logs.filter((l) => l === '[brain] device events: database or disk is full (still running)')).toHaveLength(1); // once, not per event
      // the 60 s health check (review of #206): its event cannot be written, but the alert still goes out and nothing throws
      brain.health!.onHealth(JSON.stringify({ v: 1, ts: new Date().toISOString(), services: [{ name: 'vega-voice', state: 'exited', health: 'none', restarts: 0 }] }));
      expect(() => brain.health!.check()).not.toThrow();
      await wait(() => alerts.some((a) => a.includes('vega-voice')), 10_000);
    } finally {
      stopped = await Promise.race([brain.stop().then(() => 'stopped'), new Promise((r) => setTimeout(() => r('pending'), 5000))]);
      await sim.stop();
      spy.end(true);
      await broker.close();
      process.off('uncaughtException', onErr);
      for (const l of listeners) process.on('uncaughtException', l);
    }
    expect(stopped).toBe('stopped');
    expect(uncaught).toEqual([]);
  });
});
