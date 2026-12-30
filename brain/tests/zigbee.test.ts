import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { deviceTopic } from '@vega/contract';
import { startBroker } from '../../tools/sim/src/broker';
import type { Broker } from '../../tools/sim/src/broker';
import { ZIGBEE_FAKES, runSim } from '../../tools/sim/src/simlib';
import type { Sim } from '../../tools/sim/src/simlib';
import { loadConfig } from '../src/config';
import { Registry } from '../src/registry';
import { Rules, inWindow, parseRules } from '../src/rules';
import { startBrain } from '../src/service';
import type { Brain } from '../src/service';
import { Zigbee, parseBook } from '../src/zigbee';

const infra = (f: string) => new URL(`../../infra/pi/${f}`, import.meta.url);

function bridge(yaml: string) {
  const sent: { topic: string; payload: string; retain: boolean }[] = [];
  const events: string[] = [];
  const logs: string[] = [];
  const { devices, errors } = parseBook(yaml);
  expect(errors).toEqual([]);
  const z = new Zigbee({ devices, publish: (topic, payload, retain) => sent.push({ topic, payload, retain }), onEvent: (k, f, v) => events.push(`${k} ${f}=${v}`), log: (m) => logs.push(m), now: () => Date.parse('2026-11-28T10:00:00Z') });
  const last = (topic: string) => sent.filter((s) => s.topic === topic).at(-1);
  return { z, sent, events, logs, last };
}

const BOOK = `
Lamp: { room: hallway, id: light, kind: light, risk: low, aliases: [đèn hành lang] }
Plug: { room: kitchen, id: plug, kind: plug }
Motion: { room: hallway, id: motion, kind: motion }
Air: { room: kitchen, id: climate, kind: climate }
Door: { room: hallway, id: door, kind: contact }
Button: { room: hallway, id: button, kind: button }
`;

describe('device book', () => {
  it('the committed book loads cleanly and names every fake device of the simulator', () => {
    const { devices, errors } = parseBook(readFileSync(infra('devices.yaml'), 'utf8'));
    expect(errors).toEqual([]);
    expect(devices.map((d) => d.name).sort()).toEqual(Object.values(ZIGBEE_FAKES).sort());
  });

  it('reports bad entries and keeps the good ones', () => {
    const { devices, errors } = parseBook(`
Good: { room: hallway, id: light, kind: light }
Twin: { room: hallway, id: light, kind: plug }
"a/b": { room: hallway, id: x, kind: light }
Odd: { room: hallway, id: y, kind: toaster }
Typo: { room: hallway, id: z, kind: light, alias: [x] }
Sys: { room: system, id: w, kind: light }
`);
    expect(devices.map((d) => d.name)).toEqual(['Good']);
    expect(errors).toHaveLength(5);
    expect(errors.join('\n')).toMatch(/Twin.*already used/);
    expect(errors.join('\n')).toMatch(/a\/b.*cannot/);
    expect(parseBook('[1, 2]').errors[0]).toMatch(/map/);
    expect(parseBook('a: [').errors[0]).toMatch(/YAML/);
    expect(parseBook('')).toEqual({ devices: [], errors: [] });
  });
});

describe('Zigbee2MQTT ↔ contract', () => {
  it('announces each device as kind other with its aliases and risk', () => {
    const b = bridge(BOOK);
    b.z.announce();
    expect(JSON.parse(b.last(deviceTopic('hallway', 'light', 'meta'))!.payload)).toEqual({ v: 1, kind: 'other', aliases: ['đèn hành lang'], risk: 'low' });
    expect(b.last(deviceTopic('kitchen', 'plug', 'meta'))!.retain).toBe(true);
  });

  it('lights and plugs: state both ways; a sensor never gets a command', () => {
    const b = bridge(BOOK);
    b.z.onMessage('zigbee2mqtt/Lamp', '{"state":"ON","brightness":254,"linkquality":80}');
    expect(JSON.parse(b.last(deviceTopic('hallway', 'light', 'state'))!.payload)).toMatchObject({ v: 1, on: true });
    expect(b.last(deviceTopic('hallway', 'light', 'availability'))!.payload).toBe('online');
    b.z.onSet('kitchen', 'plug', '{"v":1,"on":false}');
    expect(b.last('zigbee2mqtt/Plug/set')).toEqual({ topic: 'zigbee2mqtt/Plug/set', payload: '{"state":"OFF"}', retain: false });
    const n = b.sent.length;
    b.z.onSet('hallway', 'motion', '{"v":1,"on":true}');
    b.z.onSet('hallway', 'light', '{"v":2,"on":true}');
    b.z.onSet('livingroom', 'light', '{"v":1,"on":true}'); // an ESP device: not ours
    expect(b.sent.length).toBe(n);
  });

  it('sensors map onto the existing fields; out-of-range readings are dropped', () => {
    const b = bridge(BOOK);
    b.z.onMessage('zigbee2mqtt/Motion', '{"occupancy":true,"battery":90}');
    b.z.onMessage('zigbee2mqtt/Air', '{"temperature":28.4,"humidity":70,"co2":900,"battery":97}');
    expect(JSON.parse(b.last(deviceTopic('hallway', 'motion', 'state'))!.payload)).toMatchObject({ presence: true });
    expect(JSON.parse(b.last(deviceTopic('kitchen', 'climate', 'state'))!.payload)).toMatchObject({ temp_c: 28.4, humidity: 70, co2_ppm: 900 });
    b.z.onMessage('zigbee2mqtt/Air', '{"temperature":200}');
    expect(JSON.parse(b.last(deviceTopic('kitchen', 'climate', 'state'))!.payload).temp_c).toBe(28.4);
    expect(b.logs.at(-1)).toMatch(/range/);
    b.z.onMessage('zigbee2mqtt/Motion', '{"temperature":31}'); // a field outside its kind: ignored
    expect(b.sent.filter((s) => s.topic === deviceTopic('hallway', 'motion', 'state'))).toHaveLength(1);
  });

  it('doors and buttons only reach the rules; a retained press is old news', () => {
    const b = bridge(BOOK);
    b.z.onMessage('zigbee2mqtt/Door', '{"contact":false}');
    b.z.onMessage('zigbee2mqtt/Button', '{"action":"single"}');
    b.z.onMessage('zigbee2mqtt/Button', '{"action":"double"}', true);
    b.z.onMessage('zigbee2mqtt/Button', '{"action":""}');
    expect(b.events).toEqual(['hallway/door contact=open', 'hallway/button action=single']);
    expect(b.sent.some((s) => s.topic.endsWith('/state'))).toBe(false);
  });

  it('availability in both formats; the bridge going away takes every device offline', () => {
    const b = bridge(BOOK);
    b.z.onMessage('zigbee2mqtt/Lamp/availability', '{"state":"online"}');
    b.z.onMessage('zigbee2mqtt/Plug/availability', 'online');
    b.z.onMessage('zigbee2mqtt/Lamp/availability', '{"state":"online"}'); // unchanged: not sent again
    expect(b.sent.filter((s) => s.topic.endsWith('/availability'))).toHaveLength(2);
    b.z.onMessage('zigbee2mqtt/bridge/state', '{"state":"offline"}');
    for (const k of ['hallway/light', 'kitchen/plug', 'hallway/button']) expect(b.last(`vega/${k}/availability`)!.payload).toBe('offline');
  });

  it('logs an unknown device once, so the owner can add it to the book', () => {
    const b = bridge(BOOK);
    b.z.onMessage('zigbee2mqtt/New sensor', '{"occupancy":true}');
    b.z.onMessage('zigbee2mqtt/New sensor', '{"occupancy":false}');
    b.z.onMessage('zigbee2mqtt/Lamp', 'not json');
    expect(b.logs).toEqual(['[zigbee] unknown device "New sensor": add it to devices.yaml']);
  });
});

describe('a stale retained "online" after the bridge\'s Last Will (finding 80)', () => {
  it('keeps the device offline until the bridge is back', () => {
    const b = bridge(BOOK);
    b.z.onMessage('zigbee2mqtt/bridge/state', '{"state":"online"}');
    b.z.onMessage('zigbee2mqtt/Lamp/availability', '{"state":"online"}');
    b.z.onMessage('zigbee2mqtt/bridge/state', '{"state":"offline"}');
    expect(b.last(deviceTopic('hallway', 'light', 'availability'))!.payload).toBe('offline');
    b.z.onMessage('zigbee2mqtt/Lamp/availability', '{"state":"online"}', true); // retained, delivered after the Will
    b.z.onMessage('zigbee2mqtt/Lamp', '{"state":"ON"}', true);
    expect(b.last(deviceTopic('hallway', 'light', 'availability'))!.payload).toBe('offline');
    b.z.onMessage('zigbee2mqtt/bridge/state', '{"state":"online"}');
    b.z.onMessage('zigbee2mqtt/Lamp/availability', '{"state":"online"}');
    expect(b.last(deviceTopic('hallway', 'light', 'availability'))!.payload).toBe('online');
  });
});

describe('a device "online" held while the bridge was offline (review of #183)', () => {
  it('comes back when the bridge does, even if Zigbee2MQTT does not repeat it', () => {
    const b = bridge(BOOK);
    b.z.onMessage('zigbee2mqtt/bridge/state', '{"state":"offline"}');
    b.z.onMessage('zigbee2mqtt/Lamp/availability', '{"state":"online"}', true); // retained, before the bridge's own
    expect(b.last(deviceTopic('hallway', 'light', 'availability'))!.payload).toBe('offline');
    b.z.onMessage('zigbee2mqtt/bridge/state', '{"state":"online"}', true);
    expect(b.last(deviceTopic('hallway', 'light', 'availability'))!.payload).toBe('online');
  });

  it('a device that said "offline" since is not brought back', () => {
    const b = bridge(BOOK);
    b.z.onMessage('zigbee2mqtt/bridge/state', '{"state":"offline"}');
    b.z.onMessage('zigbee2mqtt/Lamp/availability', '{"state":"online"}', true);
    b.z.onMessage('zigbee2mqtt/Lamp/availability', '{"state":"offline"}');
    b.z.onMessage('zigbee2mqtt/bridge/state', '{"state":"online"}');
    expect(b.last(deviceTopic('hallway', 'light', 'availability'))!.payload).toBe('offline');
  });
});

describe('a device that left devices.yaml (finding 52)', () => {
  it('renamed hallway/light → hallway/lamp: the old retained topics are emptied, no ghost, and a set for it is logged', () => {
    const retained = new Map<string, string>(); // mosquitto: an empty retained payload deletes the topic
    const sent: string[] = [];
    const logs: string[] = [];
    let saved: string[] = [];
    const publish = (topic: string, payload: string, retain: boolean) => (retain ? (payload ? retained.set(topic, payload) : retained.delete(topic)) : sent.push(topic));
    const run = (yaml: string) => new Zigbee({ devices: parseBook(yaml).devices, publish, onEvent: () => {}, log: (m) => logs.push(m), lastKeys: saved, saveKeys: (k) => (saved = k) });
    const before = run('Hallway light: { room: hallway, id: light, kind: light, risk: low }\n');
    before.announce();
    before.onMessage('zigbee2mqtt/Hallway light', JSON.stringify({ state: 'OFF' }));
    before.onMessage('zigbee2mqtt/Hallway light/availability', JSON.stringify({ state: 'online' }));
    expect(saved).toEqual(['hallway/light']);
    // the brain that was running gets the retained ghost first, then the emptied meta
    const live = new Registry();
    for (const [t, p] of retained) live.apply(t, p);
    const after = run('Hallway light: { room: hallway, id: lamp, kind: light, risk: low }\n');
    after.announce();
    after.onMessage('zigbee2mqtt/Hallway light', JSON.stringify({ state: 'OFF' }));
    live.apply(deviceTopic('hallway', 'light', 'meta'), '');
    expect(live.get('hallway/light')).toBeUndefined();
    expect([...retained.keys()].filter((t) => t.includes('/light/'))).toEqual([]);
    const fresh = new Registry(); // a brain started after the clean-up
    for (const [t, p] of retained) fresh.apply(t, p);
    expect(fresh.all().map((d) => d.key)).toEqual(['hallway/lamp']);
    expect(saved).toEqual(['hallway/lamp']);
    after.onSet('hallway', 'light', JSON.stringify({ v: 1, on: true }));
    after.onSet('kitchen', 'door', JSON.stringify({ v: 1, on: true })); // an ESP's set: not Zigbee's business, no log
    expect(sent).toEqual([]);
    expect(logs.filter((l) => l.includes('hallway/light'))).toEqual([
      '[zigbee] hallway/light is no longer in devices.yaml: its retained meta, state and availability cleared',
      '[zigbee] set for hallway/light: not in devices.yaml any more, not sent',
    ]);
    after.announce(); // a reconnect: cleared once only
    expect(logs.filter((l) => l.includes('cleared'))).toHaveLength(1);
  });
});

describe('the ghost clean-up never removes what it should not (review of #154)', () => {
  const run = (yaml: string, lastKeys: string[]) => {
    const book = parseBook(yaml);
    const out = { cleared: [] as string[], saved: null as string[] | null, logs: [] as string[] };
    const z = new Zigbee({ devices: book.devices, errors: book.errors, publish: (t, p, r) => void (r && !p && out.cleared.push(t)), onEvent: () => {}, log: (m) => out.logs.push(m), lastKeys, saveKeys: (k) => (out.saved = k) });
    z.announce();
    return { ...out, errors: book.errors };
  };
  const LAMP = 'Lamp: { room: hallway, id: lamp, kind: light }\n';

  it('an ESP board id is never cleared, even if a saved list holds it', () => {
    const r = run(LAMP, ['balcony/plant', 'entry/door', 'bedroom/ac', 'hallway/light']);
    expect(r.cleared).toEqual(['vega/hallway/light/meta', 'vega/hallway/light/state', 'vega/hallway/light/availability']);
    expect(r.saved).toEqual(['hallway/lamp']);
  });

  it('a book with an error, or no device left while the last run had some: nothing cleared, the saved list unchanged', () => {
    const typo = run(LAMP + 'Plug: { room: kitchen, id: plug, kind: plugg }\n', ['hallway/lamp', 'kitchen/plug']);
    expect(typo.errors).toHaveLength(1);
    expect([typo.cleared, typo.saved]).toEqual([[], null]);
    const empty = run('', ['hallway/lamp', 'kitchen/plug']); // a missing or emptied devices.yaml
    expect([empty.cleared, empty.saved]).toEqual([[], null]);
    expect(empty.logs).toContain('[zigbee] devices.yaml has errors or no devices: old retained topics kept, the saved key list unchanged');
    expect(run('', []).saved).toEqual([]); // nothing before, nothing now: fine
  });
});

describe('rules', () => {
  const at = (h: number, m = 0) => new Date(2026, 10, 28, h, m).getTime();
  function setup(yaml: string, now = at(12)) {
    const reg = new Registry();
    reg.apply(deviceTopic('hallway', 'light', 'meta'), '{"v":1,"kind":"other","risk":"low"}');
    reg.apply(deviceTopic('hallway', 'light', 'state'), '{"v":1,"on":false}');
    reg.apply(deviceTopic('kitchen', 'plug', 'meta'), '{"v":1,"kind":"other","risk":"high"}');
    const sets: string[] = [];
    const logs: string[] = [];
    const { rules, errors } = parseRules(yaml);
    const clock = { now };
    const r = new Rules(rules, { registry: reg, setDevice: (room, id, on) => sets.push(`${room}/${id} ${on}`), log: (m) => logs.push(m), now: () => clock.now });
    return { r, reg, sets, logs, errors, clock };
  }

  it('the committed rules load cleanly', () => {
    expect(parseRules(readFileSync(infra('rules.yaml'), 'utf8')).errors).toEqual([]);
  });

  it('a bad rule is reported and skipped, the others still load', () => {
    const { rules, errors } = parseRules(`
- { name: ok, when: { device: hallway/button, action: single }, then: { device: hallway/light, on: true } }
- { name: two triggers, when: { device: hallway/door, contact: open, presence: true }, then: { device: hallway/light, on: true } }
- { name: no trigger, when: { device: hallway/door }, then: { device: hallway/light, on: true } }
- { name: bad time, when: { device: hallway/motion, presence: true, between: "22-6" }, then: { device: hallway/light, on: true } }
- { name: bad device, when: { device: Hallway, action: x }, then: { device: hallway/light, on: true } }
`);
    expect(rules.map((r) => r.name)).toEqual(['ok']);
    expect(errors).toHaveLength(4);
    expect(errors[0]).toMatch(/rule 2 "two triggers".*exactly one/);
    expect(parseRules('{a: 1}').errors[0]).toMatch(/list/);
  });

  it('a button press toggles the light, every press', () => {
    const s = setup('- { name: b, when: { device: hallway/button, action: single }, then: { device: hallway/light, on: toggle } }');
    s.r.feed('hallway/button', 'action', 'single');
    expect(s.sets).toEqual(['hallway/light true']);
    s.reg.apply(deviceTopic('hallway', 'light', 'state'), '{"v":1,"on":true}');
    s.r.feed('hallway/button', 'action', 'single');
    s.r.feed('hallway/button', 'action', 'double');
    expect(s.sets).toEqual(['hallway/light true', 'hallway/light false']);
  });

  it('a state fires only when it changes, never on the first (retained) value', () => {
    const s = setup('- { name: d, when: { device: hallway/door, contact: open }, then: { device: hallway/light, on: true } }');
    s.r.feed('hallway/door', 'contact', 'open'); // first value seen: where we start
    s.r.feed('hallway/door', 'contact', 'open');
    expect(s.sets).toEqual([]);
    s.r.feed('hallway/door', 'contact', 'closed');
    s.r.feed('hallway/door', 'contact', 'open');
    expect(s.sets).toEqual(['hallway/light true']);
  });

  it('motion at night lights the hallway for 5 minutes; a new motion restarts the wait; daytime does nothing', () => {
    vi.useFakeTimers();
    try {
      const s = setup('- { name: m, when: { device: hallway/motion, presence: true, between: "22:00-06:00" }, then: { device: hallway/light, on: true, for_min: 5 } }', at(23, 30));
      s.r.feed('hallway/motion', 'presence', false);
      s.r.feed('hallway/motion', 'presence', true);
      vi.advanceTimersByTime(4 * 60_000);
      s.r.feed('hallway/motion', 'presence', false);
      s.r.feed('hallway/motion', 'presence', true);
      vi.advanceTimersByTime(4 * 60_000);
      expect(s.sets).toEqual(['hallway/light true', 'hallway/light true']);
      vi.advanceTimersByTime(60_000);
      expect(s.sets.at(-1)).toBe('hallway/light false');
      s.clock.now = at(14);
      s.r.feed('hallway/motion', 'presence', false);
      s.r.feed('hallway/motion', 'presence', true);
      expect(s.sets).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('time windows cross midnight', () => {
    expect(inWindow('22:00-06:00', at(23))).toBe(true);
    expect(inWindow('22:00-06:00', at(5, 59))).toBe(true);
    expect(inWindow('22:00-06:00', at(6))).toBe(false);
    expect(inWindow('08:00-09:30', at(9, 15))).toBe(true);
    expect(inWindow('08:00-09:30', at(9, 30))).toBe(false);
  });

  it('never switches a high-risk device or one it does not know; the rest of the rule still runs', () => {
    const s = setup('- { name: x, when: { device: hallway/button, action: hold }, then: [{ device: kitchen/plug, on: true }, { device: garage/fan, on: true }, { device: hallway/light, on: true }] }');
    s.r.feed('hallway/button', 'action', 'hold');
    expect(s.sets).toEqual(['hallway/light true']);
    expect(s.logs.join('\n')).toMatch(/kitchen\/plug is not risk: low/);
    expect(s.logs.join('\n')).toMatch(/no device garage\/fan/);
  });
});

// A real broker, sim and brain in one process: under the full suite one test takes 1-3 s and sometimes passes the 5 s default.
// Each `wait` fails on its own at 15 s, inside the 20 s test timeout (vitest.config.ts), so a real hang shows as 'timeout waiting for condition', not as this timeout.
describe('a simulated Zigbee button turns the light on through the brain (0016 P3.3 DoD)', () => {
  let broker: Broker;
  let sim: Sim;
  let brain: Brain;
  let spy: MqttClient;
  const last = new Map<string, string>();
  const wait = async (cond: () => boolean, ms = 15_000) => { // finding 106: under the 20 s test timeout, so the wait reports first
    const t0 = Date.now();
    while (!cond()) {
      if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition');
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const lightOn = () => {
    const s = last.get(deviceTopic('hallway', 'light', 'state'));
    return s ? (JSON.parse(s) as { on?: boolean }).on : undefined;
  };

  beforeEach(async () => {
    broker = await startBroker({ port: 0, wsPort: -1 });
    const url = `mqtt://127.0.0.1:${broker.port}`;
    spy = mqtt.connect(url, { reconnectPeriod: 0 });
    await new Promise<void>((r) => spy.once('connect', () => r()));
    spy.on('message', (t, p) => last.set(t, p.toString()));
    await spy.subscribeAsync(['vega/#', 'zigbee2mqtt/#']);
    sim = await runSim({ url, intervalMs: 60_000, piIntervalMs: 60_000, zigbee: true });
    const file = (f: string) => fileURLToPath(infra(f));
    brain = startBrain(loadConfig({ MQTT_URL: url, BRAIN_DB: ':memory:', DEVICES_FILE: file('devices.yaml'), RULES_FILE: file('rules.yaml') }));
    await wait(() => lightOn() === false && brain.registry.get('hallway/light')?.risk === 'low');
  });
  afterEach(async () => {
    await brain.stop();
    await sim.stop();
    spy.end(true);
    await broker.close();
    last.clear();
  });

  it('press → rule → vega set → Zigbee2MQTT set → the bulb reports ON → vega state on', async () => {
    await wait(() => typeof brain.registry.get('kitchen/climate')?.tempC === 'number');
    await wait(() => last.get(deviceTopic('hallway', 'button', 'availability')) === 'online');
    sim.zigbee!.press();
    await wait(() => lightOn() === true);
    expect(last.get('zigbee2mqtt/Hallway light/set')).toBe('{"state":"ON"}');
    sim.zigbee!.press();
    await wait(() => lightOn() === false);
  });

  it('the bridge dropping off the broker takes the Zigbee devices offline', async () => {
    // the retained "online" messages first, so none of them can land after the Last Will
    await wait(() => ['light', 'button'].every((id) => last.get(deviceTopic('hallway', id, 'availability')) === 'online') && last.get(deviceTopic('kitchen', 'climate', 'availability')) === 'online');
    // one order through the brain and back: the test's broker (aedes) can deliver a retained message after a later live one,
    // and the bridge's old "online" after its Will would bring a device back (mosquitto keeps the order)
    sim.zigbee!.press();
    await wait(() => lightOn() === true);
    await sim.killDevice('zigbee2mqtt');
    // one message per device, in book order: wait for the last as well as the first. The broker sends the Last Will only
    // once it notices the dropped link, which took over 5 s on a loaded CI runner: the wait's 15 s, inside the 20 s test timeout
    await wait(() => last.get(deviceTopic('hallway', 'light', 'availability')) === 'offline' && last.get(deviceTopic('kitchen', 'climate', 'availability')) === 'offline');
  });
});
