import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { SYSTEM_COMMAND, SYSTEM_EAR, SYSTEM_SOUND, deviceTopic, eventTopic } from '@vega/contract';
import { startBroker } from '../../tools/sim/src/broker';
import type { Broker } from '../../tools/sim/src/broker';
import { runSim } from '../../tools/sim/src/simlib';
import type { Sim } from '../../tools/sim/src/simlib';
import { loadConfig } from '../src/config';
import { startBrain } from '../src/service';
import { fakeGithub } from './fakegithub';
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

  it('"phòng mấy độ, bật đèn giúp": the sim temperature, the virtual relay on, no LLM call in the ledger', async () => {
    const temp = JSON.parse(last.get(deviceTopic('bedroom', 'env', 'state'))!).temp_c as number;
    cmd('UI-1', 'phòng mấy độ, bật đèn giúp');
    await wait(() => !!result());
    expect(JSON.parse(result()!)).toMatchObject({ type: 'command_result', id: 'UI-1', result: `Bedroom ${temp.toFixed(1)}°C · Living room light on` });
    await wait(() => JSON.parse(last.get(deviceTopic('livingroom', 'light', 'state'))!).on === true);
    expect(brain.store.llmCallsFor('UI-1')).toBe(0);
    expect(brain.store.lastCommands(1)[0]).toMatchObject({ id: 'UI-1', path: 'local', llmCalls: 0 });
    // M24: the switch is in the home's history
    await wait(() => brain.store.deviceEvents('livingroom/light', 5).length === 1);
    expect(brain.store.deviceEvents('livingroom/light', 5)[0]).toMatchObject({ event: 'on' });
  });

  it('door lock (brief 0025): "mở cửa" + "yes" unlocks through the confirm; a finger unlock is announced by name', async () => {
    await sim.stop();
    sim = await runSim({ url: `mqtt://127.0.0.1:${broker.port}`, intervalMs: 60_000, piIntervalMs: 60_000, esp: true });
    const b2 = startBrain(loadConfig({ MQTT_URL: `mqtt://127.0.0.1:${broker.port}`, LLM_ROUTER: 'mock', BRAIN_DB: ':memory:', FINGER_NAMES: '3:Mẹ' }));
    try {
      await wait(() => b2.registry.get('entry/door')?.locked === true); // a sim restart and a second brain start first (finding 93)
      cmd('UI-D1', 'mở cửa');
      await wait(() => JSON.parse(result() ?? '{}').id === 'UI-D1');
      expect(last.get(deviceTopic('entry', 'door', 'set'))).toBeUndefined(); // nothing before the owner confirms
      cmd('UI-D2', 'yes');
      await wait(() => b2.registry.get('entry/door')?.locked === false);
      sim.finger(3);
      await wait(() => announces.some((a) => a.includes('Mẹ mở cửa')));
    } finally {
      await b2.stop();
    }
  });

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
    expect(scenes.find((s) => s.scene === 'alert')).toMatchObject({ data: { title: 'sound event', error: 'Có tiếng chuông cửa' } });
  });
});
