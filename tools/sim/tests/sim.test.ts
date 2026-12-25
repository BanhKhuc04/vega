import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { SCENES, SYSTEM_PC_CLOSE, SYSTEM_PC_CLOSE_RESULT, SYSTEM_PC_OPEN, SYSTEM_PC_OPEN_RESULT, SYSTEM_PC_QUERY, SYSTEM_PC_QUERY_RESULT, SYSTEM_PC_STATE, SYSTEM_PC_VOLUME, SYSTEM_PC_VOLUME_RESULT, UI_SCENE, deviceTopic, parseMessage, parseScene, pcCloseResult, pcOpenResult, pcQueryResult, pcState, pcVolumeResult } from '@vega/contract';
import { startBroker } from '../src/broker';
import type { Broker } from '../src/broker';
import { CO2_BY_HOUR, co2At, envAt, humidityAt, presenceAt, tempAt } from '../src/model';
import { DEVICES, runSim } from '../src/simlib';
import type { Sim } from '../src/simlib';
import { buildPayload, parseArgs } from '../src/scene';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('model', () => {
  it('CO₂ follows the design curve: peak 1420 at 05:00, interpolates between hours, wraps', () => {
    expect(co2At(5)).toBe(1420);
    expect(Math.max(...CO2_BY_HOUR)).toBe(1420);
    expect(co2At(5.5)).toBeCloseTo((1420 + 1360) / 2, 5);
    expect(co2At(24)).toBe(co2At(0));
    expect(co2At(-1)).toBe(CO2_BY_HOUR[23]);
  });
  it('night is stuffy, afternoon is fresh', () => {
    expect(co2At(4)).toBeGreaterThan(1000);
    expect(co2At(11)).toBeLessThan(700);
  });
  it('temperature and humidity stay plausible all day', () => {
    for (let h = 0; h < 24; h += 0.5) {
      expect(tempAt(h)).toBeGreaterThan(23);
      expect(tempAt(h)).toBeLessThan(30);
      expect(humidityAt(h)).toBeGreaterThan(55);
      expect(humidityAt(h)).toBeLessThan(75);
    }
  });
  it('someone is at the desk by day, not at 03:00', () => {
    expect(presenceAt(14)).toBe(true);
    expect(presenceAt(3)).toBe(false);
  });
  it('envAt adds bounded noise', () => {
    const d = new Date(2026, 10, 18, 5, 0, 0);
    const lo = envAt(d, () => 0);
    const hi = envAt(d, () => 0.999999);
    expect(lo.co2_ppm).toBeLessThan(hi.co2_ppm);
    expect(hi.co2_ppm - lo.co2_ppm).toBeLessThanOrEqual(31);
  });
});

describe('npm run scene, as a process (here from a folder with a space when the checkout has one)', () => {
  const root = join(import.meta.dirname, '../../..');
  const script = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: { scene: string } }).scripts.scene.split(' ')[1]!;
  const run = (args: string[]) =>
    new Promise<{ code: number; out: string }>((res) => {
      execFile(process.execPath, ['--import', 'tsx', script, ...args], { cwd: root, timeout: 20_000 }, (e, stdout, stderr) => res({ code: e ? Number(e.code ?? 1) : 0, out: stdout + stderr }));
    });

  it('a bad name is an error, exit 1; a good one is published', async () => {
    expect(await run(['disco'])).toMatchObject({ code: 1, out: expect.stringMatching(/unknown scene/) });
    const b = await startBroker({ port: 0, wsPort: -1 });
    try {
      const r = await run(['idle', '--url', `mqtt://127.0.0.1:${b.port}`]);
      expect(r).toMatchObject({ code: 0, out: expect.stringMatching(/\[scene\] published "idle"/) });
    } finally {
      await b.close();
    }
  }, 30_000);
});

describe('scene CLI', () => {
  const NOW = new Date('2026-11-18T09:00:00Z');
  const none = () => false;
  it('parses arguments', () => {
    expect(parseArgs(['research', 'x.json', '--ttl', '30', '--level', 'high', '--url', 'ws://h:1', '--raw'], {})).toMatchObject({
      name: 'research', file: 'x.json', ttl: 30, level: 'high', url: 'ws://h:1', raw: true,
    });
    expect(parseArgs(['alert'], { MQTT_URL: 'mqtt://pi:1883', MQTT_USER: 'u', MQTT_PASS: 'p' })).toMatchObject({ url: 'mqtt://pi:1883', user: 'u', pass: 'p' });
    expect(() => parseArgs([], {})).toThrow(/usage/);
    expect(() => parseArgs(['idle', '--ttl', 'abc'], {})).toThrow(/ttl/);
    expect(() => parseArgs(['idle', '--ttl', '0'], {})).toThrow(/ttl/);
  });
  it('a bare name publishes a bare scene when there is no example file', () => {
    const p = JSON.parse(buildPayload(parseArgs(['idle'], {}), NOW, () => '', none));
    expect(p).toMatchObject({ v: 1, scene: 'idle', ts: NOW.toISOString() });
  });
  it('every shipped example publishes cleanly and carries a fresh ts', () => {
    for (const name of SCENES) {
      const payload = buildPayload(parseArgs([name], {}), NOW);
      const r = parseScene(payload);
      expect(r.ok, name).toBe(true);
      expect(JSON.parse(payload).ts).toBe(NOW.toISOString());
    }
  });
  it('--ttl and --level override the file', () => {
    const p = JSON.parse(buildPayload(parseArgs(['research', '--ttl', '5', '--level', 'medium'], {}), NOW));
    expect(p).toMatchObject({ ttl: 5, level: 'medium' });
  });
  it('rejects invalid scenes unless --raw', () => {
    const read = () => '{"v":1,"scene":"research","data":{"stat":{"sources":"many"}}}';
    expect(() => buildPayload(parseArgs(['research', 'bad.json'], {}), NOW, read, () => true)).toThrow(/invalid scene/);
    expect(buildPayload(parseArgs(['research', 'bad.json', '--raw'], {}), NOW, read, () => true)).toBe(read());
    expect(() => buildPayload(parseArgs(['research', 'bad.json'], {}), NOW, () => '{nope', () => true)).toThrow(/not valid JSON/);
    expect(buildPayload(parseArgs(['research', 'bad.json', '--raw'], {}), NOW, () => '{nope', () => true)).toBe('{nope');
  });
  it('unknown scene names and mismatching files are errors', () => {
    expect(() => buildPayload(parseArgs(['disco'], {}), NOW, () => '', none)).toThrow(/unknown scene/);
    expect(() => buildPayload(parseArgs(['alert', 'f.json'], {}), NOW, () => '{"v":1,"scene":"idle"}', () => true)).toThrow(/holds scene/);
    expect(() => buildPayload(parseArgs(['alert', 'missing.json'], {}), NOW, () => '', none)).toThrow(/not found/);
  });
});

const wait = async (cond: () => boolean, ms = 4000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition');
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe('virtual devices over a real (in-process) broker', () => {
  let broker: Broker;
  let sim: Sim;
  let spy: MqttClient;
  const seen: { topic: string; payload: string }[] = [];
  const url = () => `mqtt://127.0.0.1:${broker.port}`;
  const last = (topic: string) => seen.filter((m) => m.topic === topic).at(-1)?.payload;

  beforeEach(async () => {
    seen.length = 0;
    broker = await startBroker({ port: 0, wsPort: -1 });
    spy = mqtt.connect(url(), { reconnectPeriod: 0 });
    await new Promise<void>((r) => spy.once('connect', () => r()));
    spy.on('message', (topic, p) => seen.push({ topic, payload: p.toString() }));
    spy.subscribe('vega/#');
    sim = await runSim({ url: url(), intervalMs: 40, piIntervalMs: 60 });
    await wait(() => DEVICES.every((d) => last(deviceTopic(d.room, d.id, 'availability')) === 'online'));
  });
  afterEach(async () => {
    await sim.stop();
    spy.end(true);
    await broker.close();
  });

  it('publishes meta, availability and telemetry that all satisfy the contract', async () => {
    await wait(() => !!last('vega/system/pi') && !!last('vega/system/net') && !!last(deviceTopic('bedroom', 'env', 'state')));
    expect(sim.deviceKeys).toHaveLength(6);
    expect(DEVICES.filter((d) => d.kind === 'esp8266')).toHaveLength(5);
    expect(DEVICES.filter((d) => d.kind === 'esp32-s3')).toHaveLength(1);
    expect(seen.length).toBeGreaterThan(20);
    for (const m of seen) {
      if (m.topic === UI_SCENE) continue;
      expect(parseMessage(m.topic, m.payload), `${m.topic} ${m.payload}`).not.toBeNull();
    }
  });

  it('environment state carries temperature, humidity and CO₂; the radar carries presence', async () => {
    await wait(() => !!last('vega/bedroom/env/state') && !!last('vega/bedroom/radar/state'));
    expect(JSON.parse(last('vega/bedroom/env/state')!)).toMatchObject({ v: 1, temp_c: expect.any(Number), humidity: expect.any(Number), co2_ppm: expect.any(Number) });
    expect(JSON.parse(last('vega/bedroom/radar/state')!)).toMatchObject({ v: 1, presence: expect.any(Boolean) });
  });

  it('a relay obeys `set` and reports its state', async () => {
    const topic = deviceTopic('livingroom', 'light', 'set');
    spy.publish(topic, JSON.stringify({ v: 1, on: true }));
    await wait(() => last('vega/livingroom/light/state') !== undefined && JSON.parse(last('vega/livingroom/light/state')!).on === true);
    spy.publish(topic, JSON.stringify({ v: 1, on: false }));
    await wait(() => JSON.parse(last('vega/livingroom/light/state')!).on === false);
  });

  it('a relay ignores malformed or invalid `set` payloads', async () => {
    const topic = deviceTopic('kitchen', 'plug', 'set');
    spy.publish(topic, '{broken');
    spy.publish(topic, JSON.stringify({ v: 1, on: 'yes' }));
    spy.publish(topic, JSON.stringify({ v: 1, on: true }));
    await wait(() => JSON.parse(last('vega/kitchen/plug/state')!).on === true);
  });

  it('with `esp` (npm run sim): the plant waters on `set`, the door unlocks and reports events, the AC follows `set`, all by the contract', async () => {
    await sim.stop();
    sim = await runSim({ url: url(), intervalMs: 40, piIntervalMs: 60, esp: true });
    expect(sim.deviceKeys).toHaveLength(9);
    await wait(() => !!last('vega/balcony/plant/state') && !!last('vega/entry/door/state'));
    // brief 0036: each ESP32 board reports its firmware, Wi-Fi signal and uptime, retained
    expect(parseMessage('vega/balcony/plant/diag', last('vega/balcony/plant/diag')!)).toMatchObject({ type: 'diag', fw: 'sim', rssi: -78 });
    spy.publish(deviceTopic('balcony', 'plant', 'set'), JSON.stringify({ v: 1, water_s: 5 }));
    await wait(() => JSON.parse(last('vega/balcony/plant/state')!).watering === true);
    spy.publish(deviceTopic('entry', 'door', 'set'), JSON.stringify({ v: 1, unlock: true }));
    await wait(() => JSON.parse(last('vega/entry/door/state')!).locked === false);
    sim.finger(3);
    await wait(() => last('vega/entry/door/event')?.includes('"finger":3') === true);
    // the air conditioner (brief 0032): merges a partial set, learns the remote
    spy.publish(deviceTopic('bedroom', 'ac', 'set'), JSON.stringify({ v: 1, power: true, target_c: 24 }));
    await wait(() => JSON.parse(last('vega/bedroom/ac/state') ?? '{}').target_c === 24);
    expect(JSON.parse(last('vega/bedroom/ac/state')!)).toMatchObject({ power: true, mode: 'cool', target_c: 24, fan_speed: 'auto' });
    spy.publish(deviceTopic('bedroom', 'ac', 'set'), JSON.stringify({ v: 1, learn: 'protocol' }));
    await wait(() => last('vega/bedroom/ac/event')?.includes('DAIKIN312') === true);
    for (const m of seen) {
      if (m.topic === UI_SCENE || m.topic.endsWith('/set')) continue;
      expect(parseMessage(m.topic, m.payload), `${m.topic} ${m.payload}`).not.toBeNull();
    }
  });

  it('with `pc` (npm run sim -- --pc): a fake PC answers every pc_query and pc_open by the contract, and drops a bad order', async () => {
    await sim.stop();
    sim = await runSim({ url: url(), intervalMs: 40, piIntervalMs: 60, pc: true });
    await new Promise((r) => setTimeout(r, 100)); // its subscriptions reach the broker
    const ts = new Date().toISOString();
    const whats = ['disks', 'apps', 'window', 'screen', 'system', 'space'];
    whats.forEach((what, i) => spy.publish(SYSTEM_PC_QUERY, JSON.stringify({ v: 1, ts, id: `q.${i}`, what })));
    spy.publish(SYSTEM_PC_QUERY, JSON.stringify({ v: 1, ts, id: 'q.bad', what: 'files' }));
    spy.publish(SYSTEM_PC_OPEN, JSON.stringify({ v: 1, ts, id: 'o.1', start: 'Photoshop' }));
    spy.publish(SYSTEM_PC_OPEN, JSON.stringify({ v: 1, ts, id: 'o.2', start: 'Word Perfect' }));
    spy.publish(SYSTEM_PC_OPEN, JSON.stringify({ v: 1, ts, id: 'o.3', file: 'Báo cáo lab' }));
    spy.publish(SYSTEM_PC_OPEN, JSON.stringify({ v: 1, ts, id: 'o.4', file: 'luận văn' }));
    spy.publish(SYSTEM_PC_CLOSE, JSON.stringify({ v: 1, ts, id: 'c.1', app: 'Chrome' }));
    spy.publish(SYSTEM_PC_CLOSE, JSON.stringify({ v: 1, ts, id: 'c.2', app: 'Blender' }));
    spy.publish(SYSTEM_PC_VOLUME, JSON.stringify({ v: 1, ts, id: 'v.1', level: 30 }));
    const answers = (t: string) => seen.filter((m) => m.topic === t).map((m) => JSON.parse(m.payload) as { id: string });
    await wait(() => answers(SYSTEM_PC_QUERY_RESULT).length === 6 && answers(SYSTEM_PC_OPEN_RESULT).length === 4 && answers(SYSTEM_PC_CLOSE_RESULT).length === 2 && answers(SYSTEM_PC_VOLUME_RESULT).length === 1);
    expect(pcState.safeParse(JSON.parse(seen.find((m) => m.topic === SYSTEM_PC_STATE)!.payload))).toMatchObject({ success: true, data: { online: true } });
    for (const m of seen.filter((x) => x.topic === SYSTEM_PC_CLOSE_RESULT)) expect(pcCloseResult.safeParse(JSON.parse(m.payload)).success, m.payload).toBe(true);
    expect(pcVolumeResult.safeParse(JSON.parse(seen.find((m) => m.topic === SYSTEM_PC_VOLUME_RESULT)!.payload)).success).toBe(true);
    expect(answers(SYSTEM_PC_CLOSE_RESULT)).toEqual([expect.objectContaining({ id: 'c.1', ok: true }), expect.objectContaining({ id: 'c.2', ok: false, error: 'not_running' })]);
    await sim.stop();
    await wait(() => seen.filter((m) => m.topic === SYSTEM_PC_STATE).at(-1)?.payload === '{"v":1,"online":false}'); // the brain no longer sends to a PC that is gone
    sim = await runSim({ url: url(), intervalMs: 40, piIntervalMs: 60 });
    for (const m of seen.filter((x) => x.topic === SYSTEM_PC_QUERY_RESULT)) expect(pcQueryResult.safeParse(JSON.parse(m.payload)).success, m.payload).toBe(true);
    for (const m of seen.filter((x) => x.topic === SYSTEM_PC_OPEN_RESULT)) expect(pcOpenResult.safeParse(JSON.parse(m.payload)).success, m.payload).toBe(true);
    expect(answers(SYSTEM_PC_QUERY_RESULT).map((a) => a.id).sort()).toEqual(['q.0', 'q.1', 'q.2', 'q.3', 'q.4', 'q.5']);
    expect(answers(SYSTEM_PC_OPEN_RESULT)).toEqual([expect.objectContaining({ id: 'o.1', ok: true }), expect.objectContaining({ id: 'o.2', ok: false, error: 'not_installed' }), expect.objectContaining({ id: 'o.3', ok: true }), expect.objectContaining({ id: 'o.4', ok: false, error: 'not_found' })]);
  });

  it('a device that drops dead is reported offline by its Last Will, and can come back', async () => {
    await sim.killDevice('bedroom/env');
    await wait(() => last('vega/bedroom/env/availability') === 'offline');
    await sim.reviveDevice('bedroom/env');
    await wait(() => last('vega/bedroom/env/availability') === 'online');
  });

  it('a failing CI event makes the sim publish an alert scene; recovery publishes success', async () => {
    const scenes = () => seen.filter((m) => m.topic === UI_SCENE).map((m) => parseScene(m.payload));
    const countBefore = scenes().length;
    spy.publish('vega/system/events', JSON.stringify({ v: 1, type: 'ci', repo: 'firmware-esp', failed: 1, ts: new Date().toISOString() }));
    await wait(() => scenes().length > countBefore);
    const alert = scenes().at(-1)!;
    expect(alert.ok && alert.scene).toMatchObject({ scene: 'alert', ttl: 60 });
    expect(alert.ok && alert.scene.data).toMatchObject({ title: 'build failed' });
    spy.publish('vega/system/events', JSON.stringify({ v: 1, type: 'ci', repo: 'firmware-esp', failed: 0 }));
    await wait(() => scenes().at(-1)!.ok && (scenes().at(-1) as { ok: true; scene: { scene: string } }).scene.scene === 'success');
  });

  it('does not raise the alert again for the same failing state', async () => {
    const n = () => seen.filter((m) => m.topic === UI_SCENE).length;
    sim.setCi(1);
    await wait(() => n() === 1);
    sim.setCi(1);
    await new Promise((r) => setTimeout(r, 200));
    expect(n()).toBe(1);
  });
});

describe('startBroker', () => {
  it('can be switched off and on again on the same ports', async () => {
    const a = await startBroker({ port: 0, wsPort: 0 });
    const { port, wsPort } = a;
    await a.close();
    const b = await startBroker({ port, wsPort });
    expect([b.port, b.wsPort]).toEqual([port, wsPort]);
    await b.close();
  });
});
