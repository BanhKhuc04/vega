import { describe, expect, it } from 'vitest';
import mqtt from 'mqtt';
import { deviceTopic, sceneMessage } from '@vega/contract';
import type { SceneOut } from '../src/bus';
import { Anomalies } from '../src/anomaly';
import { routeLocal } from '../src/local';
import { AWAY_AFTER, BLE_KEY, Presence, presenceSources } from '../src/presence';
import type { Sources } from '../src/presence';
import { Registry } from '../src/registry';
import { Rules, parseRules } from '../src/rules';
import { Store } from '../src/store';
import { Suggester, findRepeats } from '../src/suggest';
import type { Rule } from '../src/rules';
import { simRegistry } from '../bench/registry';
import { startBroker } from '../../tools/sim/src/broker';
import { loadConfig } from '../src/config';
import { startBrain } from '../src/service';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const wait = async (cond: () => boolean, ms = 15_000) => { // finding 106: under the 20 s test timeout, so the wait reports first
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition');
    await new Promise((r) => setTimeout(r, 10));
  }
};
/** Local time on Saturday 28 Nov 2026. */
const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();

describe('presence: home or away', () => {
  function make(src: Sources) {
    const clock = { now: at(28, 12) };
    const sent: boolean[] = [];
    const p = new Presence({ sources: () => src, publish: (h) => sent.push(h), log: () => {}, now: () => clock.now });
    return { p, sent, clock, src };
  }

  it('away only after the phones agree for 10 minutes; home again at once', () => {
    const s = make({ phones: [true, true], rooms: [] });
    s.p.check();
    expect(s.sent).toEqual([true]);
    s.src.phones = [false, false];
    s.p.check();
    s.clock.now += AWAY_AFTER - MIN;
    s.p.check();
    expect(s.p.home).toBe(true);
    s.clock.now += MIN;
    s.p.check();
    expect(s.sent).toEqual([true, false]);
    s.src.phones = [false, true]; // the Bluetooth scanner sees the phone again
    s.p.check();
    expect(s.sent).toEqual([true, false, true]);
  });

  it('a disagreeing phone, or someone in a room, restarts the countdown', () => {
    const s = make({ phones: [false], rooms: [] });
    s.p.check();
    s.clock.now += 6 * MIN;
    s.src.rooms = [true]; // the radar sees someone
    s.p.check();
    s.src.rooms = [false];
    s.p.check();
    s.clock.now += 6 * MIN;
    s.p.check();
    expect(s.sent).toEqual([true]);
    s.clock.now += 4 * MIN;
    s.p.check();
    expect(s.sent).toEqual([true, false]);
  });

  it('after a restart (finding 48): the state published before it holds at once, until the sources say otherwise', () => {
    const s = make({ phones: [false], rooms: [] }); // the restored OwnTracks point, or the BLE scanner not seeing the phone
    s.p.check(); // the first check at connect, before the retained message arrives
    s.p.restore(false);
    expect(s.p.home).toBe(false); // the door alarm guard is on at once, not after 10 minutes
    s.clock.now += 5 * MIN;
    s.p.check();
    expect(s.sent).toEqual([false]);
    s.p.restore(true); // only while nothing is known: a later retained or echoed state changes nothing
    expect(s.p.home).toBe(false);
    s.src.phones = [true]; // home again: at once, as always
    s.p.check();
    expect(s.sent).toEqual([false, true]);
    const fresh = make({ phones: [true], rooms: [] });
    fresh.p.check();
    fresh.p.restore(false); // the sources already answered: the old state does not win
    expect(fresh.sent).toEqual([true]);
  });

  it('an empty room alone is not an empty house: without a phone source nothing changes', () => {
    const s = make({ phones: [], rooms: [false] });
    s.p.check();
    s.clock.now += 60 * MIN;
    s.p.check();
    expect(s.sent).toEqual([]);
    expect(s.p.home).toBeNull();
  });

  it('sources: OwnTracks and the BLE scanner are phones, other presence devices are rooms; offline or silent ones are left out', () => {
    const reg = new Registry();
    const t0 = at(28, 12);
    reg.apply(deviceTopic('home', 'ble', 'state'), '{"v":1,"presence":false}', t0);
    reg.apply(deviceTopic('bedroom', 'radar', 'state'), '{"v":1,"presence":true}', t0);
    reg.apply(deviceTopic('hallway', 'motion', 'state'), '{"v":1,"presence":true}', t0 - 11 * MIN); // went quiet
    reg.apply(deviceTopic('kitchen', 'radar', 'state'), '{"v":1,"presence":true}', t0);
    reg.apply(deviceTopic('kitchen', 'radar', 'availability'), 'offline', t0);
    expect(BLE_KEY).toBe('home/ble');
    expect(presenceSources(reg, true, t0)).toEqual({ phones: [true, false], rooms: [true] });
    expect(presenceSources(reg, null, t0 + 11 * MIN)).toEqual({ phones: [], rooms: [] });
  });

  it('an old phone position gives way to a fresh Bluetooth "away", but still counts when nothing fresher knows', () => {
    const reg = new Registry();
    const t0 = at(28, 12);
    reg.apply(deviceTopic('home', 'ble', 'state'), '{"v":1,"presence":false}', t0 - 30_000);
    expect(presenceSources(reg, true, t0, t0 - 3 * 60 * MIN)).toEqual({ phones: [false], rooms: [] });
    expect(presenceSources(reg, true, t0, t0 - 5 * MIN)).toEqual({ phones: [true, false], rooms: [] }); // a recent fix still counts
    expect(presenceSources(new Registry(), true, t0, t0 - 3 * 60 * MIN)).toEqual({ phones: [true], rooms: [] }); // OwnTracks quiet at home
  });
});

describe('anomalies against the rolling normal', () => {
  function make() {
    const clock = { now: at(28, 0) };
    const alerts: SceneOut[] = [];
    const a = new Anomalies({ notify: (s) => alerts.push(s), log: () => {}, now: () => clock.now });
    const feed = (key: string, series: 'co2' | 'temp' | 'pi', x: number) => {
      clock.now += MIN;
      a.reading(key, series, 'Bedroom env', x);
    };
    return { a, alerts, clock, feed };
  }
  const text = (s: SceneOut) => (s.scene === 'alert' ? `${s.data?.title} | ${s.data?.error}` : '');

  it('a CO₂ jump far from the usual level raises one Alert; it may come back once the value has been normal 15 minutes', () => {
    const s = make();
    for (let i = 0; i < 60; i++) s.feed('bedroom/env', 'co2', 900 + (i % 5) * 10);
    expect(s.alerts).toEqual([]);
    s.feed('bedroom/env', 'co2', 1300); // within the minimum distance: still normal
    s.feed('bedroom/env', 'co2', 2400);
    s.feed('bedroom/env', 'co2', 2450);
    expect(s.alerts.map(text)).toEqual([expect.stringMatching(/CO₂ unusual \| Bedroom env: CO₂ 2400 ppm, usually about 9\d\d ppm/)]);
    s.feed('bedroom/env', 'co2', 920);
    s.feed('bedroom/env', 'co2', 2500); // back after 1 minute: the same problem, no new push
    expect(s.alerts).toHaveLength(1);
    for (let i = 0; i < 15; i++) s.feed('bedroom/env', 'co2', 920);
    s.feed('bedroom/env', 'co2', 2500);
    expect(s.alerts).toHaveLength(2);
  });

  it('a flapping sensor (finding 50): 20 minutes of 1400/800 is one Alert, and another sensor still alerts at once', () => {
    const s = make();
    for (let i = 0; i < 40; i++) s.feed('kitchen/env', 'co2', 800 + (i % 3) * 5);
    for (let i = 0; i < 40; i++) s.feed('bedroom/env', 'co2', 800 + (i % 3) * 5);
    for (let i = 0; i < 20; i++) s.feed('bedroom/env', 'co2', i % 2 ? 800 : 1400);
    expect(s.alerts).toHaveLength(1);
    s.feed('kitchen/env', 'co2', 1400);
    expect(s.alerts.map((x) => x.id)).toEqual(['anomaly-bedroom/env co2', 'anomaly-kitchen/env co2']);
  });

  it('a device with a long key still gets an Alert the contract accepts (scene id at most 64)', () => {
    const s = make();
    const key = 'living_room/scd41_co2_sensor_by_the_big_window_next_to_the_desk';
    for (let i = 0; i < 40; i++) s.feed(key, 'co2', 900 + (i % 5) * 10);
    s.feed(key, 'co2', 2500);
    expect(s.alerts).toHaveLength(1);
    expect(() => sceneMessage.parse({ v: 1, ts: new Date().toISOString(), ...s.alerts[0] })).not.toThrow();
  });

  it('nothing before the warm-up, and each series has its own normal', () => {
    const s = make();
    for (let i = 0; i < 10; i++) s.feed('pi', 'pi', 50);
    s.feed('pi', 'pi', 75);
    expect(s.alerts).toEqual([]);
    for (let i = 0; i < 30; i++) s.feed('pi', 'pi', 51);
    for (let i = 0; i < 40; i++) s.feed('balcony/env', 'temp', 24);
    s.feed('pi', 'pi', 70);
    expect(s.alerts.map(text)).toEqual([expect.stringMatching(/Pi temperature unusual/)]);
  });

  it('devices normally online and offline for 10 minutes: one Alert for all of them; a usually-offline device is quiet', () => {
    const s = make();
    const reg = new Registry();
    const step = () => {
      s.clock.now += 30_000;
      s.a.tick(reg.all());
    };
    for (const k of ['bedroom/env', 'kitchen/plug', 'garage/old']) reg.apply(`vega/${k}/availability`, k === 'garage/old' ? 'offline' : 'online');
    for (let i = 0; i < 20; i++) step();
    reg.apply('vega/bedroom/env/availability', 'offline');
    reg.apply('vega/kitchen/plug/availability', 'offline');
    for (let i = 0; i < 19; i++) step();
    expect(s.alerts).toEqual([]);
    for (let i = 0; i < 3; i++) step();
    expect(s.alerts.map(text)).toEqual(['2 devices offline | bedroom env, kitchen plug: offline for 10 minutes, usually online.']);
    reg.apply('vega/bedroom/env/availability', 'online');
    s.a.tick(reg.all());
    expect(s.alerts).toHaveLength(1);
  });
});

describe('rules at a time of day (M16)', () => {
  it('two "at" rules with the same name and time both fire, once, also after the rules are saved again', () => {
    const reg = simRegistry({});
    const sets: string[] = [];
    const clock = { now: at(28, 7, 0) + 10_000 };
    const text = `
- { name: Sáng, when: { at: "07:00" }, then: { device: livingroom/light, on: true } }
- { name: Sáng, when: { at: "07:00" }, then: { device: livingroom/light, on: false } }
`;
    const r = new Rules(parseRules(text).rules, { registry: reg, setDevice: (room, id, on) => sets.push(`${room}/${id} ${on}`), log: () => {}, now: () => clock.now });
    r.tick();
    expect(sets).toEqual(['livingroom/light true', 'livingroom/light false']);
    r.replace(parseRules(text).rules);
    clock.now += 30_000;
    r.tick();
    expect(sets).toHaveLength(2);
  });

  it('"at" rules fire once in their minute, every day; at and a device trigger do not mix', () => {
    const reg = simRegistry({});
    const sets: string[] = [];
    const clock = { now: at(28, 6, 59) };
    const { rules, errors } = parseRules(`
- { name: morning, when: { at: "07:00" }, then: { device: livingroom/light, on: true } }
- { name: mixed, when: { at: "07:00", device: livingroom/light, on: true }, then: { device: livingroom/light, on: true } }
`);
    expect(errors).toHaveLength(1);
    const r = new Rules(rules, { registry: reg, setDevice: (room, id, on) => sets.push(`${room}/${id} ${on}`), log: () => {}, now: () => clock.now });
    r.tick();
    clock.now = at(28, 7, 0) + 5000;
    r.tick();
    clock.now += 30_000;
    r.tick();
    expect(sets).toEqual(['livingroom/light true']);
    clock.now = at(29, 7, 0);
    r.tick();
    expect(sets).toHaveLength(2);
  });

  it('a toggle rule skips a device whose state is not known yet, then toggles once it is', () => {
    const reg = new Registry();
    reg.apply(deviceTopic('livingroom', 'light', 'meta'), JSON.stringify({ v: 1, kind: 'esp8266', risk: 'low' }));
    reg.apply(deviceTopic('livingroom', 'light', 'availability'), 'online');
    const sets: string[] = [];
    const clock = { now: at(28, 7, 0) };
    const { rules } = parseRules(`- { name: flip, when: { at: "07:00" }, then: { device: livingroom/light, on: toggle } }`);
    const r = new Rules(rules, { registry: reg, setDevice: (room, id, on) => sets.push(`${room}/${id} ${on}`), log: () => {}, now: () => clock.now });
    r.tick();
    expect(sets).toEqual([]);
    reg.apply(deviceTopic('livingroom', 'light', 'state'), JSON.stringify({ v: 1, on: true }));
    clock.now = at(29, 7, 0);
    r.tick();
    expect(sets).toEqual(['livingroom/light false']);
  });

  it("a brain restarted inside a toggle rule's minute does not run it again: it would undo itself", () => {
    const reg = simRegistry({});
    const calls: boolean[] = [];
    const { rules } = parseRules('- { name: flip, when: { at: "07:00" }, then: { device: livingroom/light, on: toggle } }');
    const clock = { now: at(28, 6, 59) };
    const deps = { registry: reg, setDevice: (room: string, id: string, on: boolean) => { calls.push(on); reg.apply(deviceTopic(room, id, 'state'), JSON.stringify({ v: 1, on })); }, log: () => {}, now: () => clock.now };
    const first = new Rules(rules, deps); // started before 07:00
    clock.now = at(28, 7) + 5_000;
    first.tick();
    expect(calls).toHaveLength(1);
    clock.now = at(28, 7) + 40_000;
    const restarted = new Rules(rules, deps); // vega-brain restarted (admin, ops.sh, a crash) inside the same minute
    restarted.tick();
    expect(calls).toHaveLength(1);
    clock.now = at(29, 7) + 5_000;
    restarted.tick(); // the next day as usual
    expect(calls).toHaveLength(2);
  });

  it("a brain that boots inside an on/off rule's minute still runs it, once: the wake-up light is not lost", () => {
    const reg = simRegistry({});
    const sets: boolean[] = [];
    const { rules } = parseRules('- { name: wake, when: { at: "07:00" }, then: { device: livingroom/light, on: true } }');
    const clock = { now: at(28, 7) + 5_000 };
    const r = new Rules(rules, { registry: reg, setDevice: (_room, _id, on) => sets.push(on), log: () => {}, now: () => clock.now }); // power back at 07:00:05
    r.tick();
    clock.now += 30_000;
    r.tick();
    expect(sets).toEqual([true]);
  });
});

describe('rule suggestions', () => {
  it('finds a sentence said on ≥ 4 days within the same hour, across midnight too', () => {
    const rows = [
      ...[22, 23, 24, 25, 26].map((d, i) => ({ ts: at(d, 7, [0, 10, 50, 5, 15][i]!), text: 'Bật đèn' })),
      { ts: at(27, 7, 1), text: 'bật đèn' },
      { ts: at(27, 7, 2), text: 'bật đèn' }, // the same day twice counts once
      ...[22, 23, 24].map((d) => ({ ts: at(d, 12), text: 'tắt quạt' })), // only 3 days
      ...[22, 23, 24, 25].map((d, i) => ({ ts: at(d, i % 2 ? 0 : 23, i % 2 ? 10 : 50), text: 'tắt đèn' })),
    ];
    const r = findRepeats(rows);
    expect(r.map((x) => [x.key, x.days])).toEqual([
      ['bat den', 6],
      ['tat den', 4],
    ]);
    expect(r[0]!.text).toBe('bật đèn');
    expect(r[0]!.at).toBe('07:05');
    expect(['23:50', '00:00', '00:10']).toContain(r[1]!.at);
  });

  function make(opts: { home?: boolean | null; texts?: string[] } = {}) {
    const store = new Store(':memory:');
    const registry = simRegistry({});
    const clock = { now: at(28, 10) };
    const cards: SceneOut[] = [];
    const added: Rule[] = [];
    /** The owner says `text` around 07:00 on each of the 5 days before now. */
    const say = (text: string) => {
      for (let i = 1; i <= 5; i++) {
        const d = new Date(clock.now - i * DAY);
        d.setHours(7, i % 3, 0, 0);
        store.logCommand({ id: `UI-${d.getTime()}-${text}`, ts: d.getTime(), text, origin: 'owner', path: 'local', answer: '', tools: [], llmCalls: 0 });
      }
    };
    for (const text of opts.texts ?? ['bật đèn']) say(text);
    const s = new Suggester({ store, registry, route: (t) => routeLocal(t, registry, { defaultRoom: 'bedroom' }), notify: (sc) => cards.push(sc), addRule: (r) => added.push(r), atHome: () => opts.home ?? true, lang: 'en', log: () => {}, now: () => clock.now });
    return { s, store, cards, added, clock, say };
  }

  it('offers one rule at a time with Create / Not now; Create stores the M2 rule and starts it', () => {
    const m = make();
    m.s.tick();
    m.s.tick();
    expect(m.cards).toHaveLength(1);
    expect(m.cards[0]).toMatchObject({ scene: 'alert', data: { title: 'rule suggestion', confirm: true, ref: 'on Living room light · 07:00' } });
    expect(m.added).toEqual([]); // nothing until the owner presses Create
    expect(m.s.answer('yes')).toBe('Rule created: every day at 07:00.');
    expect(m.added).toEqual([{ name: 'VEGA: bật đèn 07:00', when: { at: '07:00' }, then: { device: 'livingroom/light', on: true } }]);
    expect(parseRules(m.store.rulesYaml()[0]!).rules).toEqual(m.added); // reloaded as it was created
    expect(m.s.answer('yes')).toBeNull(); // the card is gone: "yes" goes to the agent again
    m.clock.now += 8 * DAY;
    m.say('bật đèn');
    m.s.tick();
    expect(m.cards).toHaveLength(1); // a created rule is not offered again
  });

  it('"never" is remembered; Not now waits a week; another command closes the card', () => {
    const m = make({ texts: ['bật đèn', 'tắt đèn'] });
    m.s.tick();
    expect(m.s.answer('Không bao giờ')).toBe('OK, VEGAS will not suggest this again.');
    expect(m.store.suggestion('bat den')).toBe('never');
    m.clock.now += 3 * DAY;
    m.s.tick();
    expect(m.cards).toHaveLength(1); // one suggestion a week at most
    m.clock.now += 5 * DAY;
    m.say('bật đèn');
    m.say('tắt đèn');
    m.s.tick();
    expect(m.cards).toHaveLength(2);
    expect(m.cards[1]).toMatchObject({ data: { ref: expect.stringMatching(/^off /) } }); // "tắt đèn", never "bật đèn" again
    expect(m.s.answer('mấy giờ rồi')).toBeNull();
    expect(m.s.answer('no')).toBeNull(); // too late: that card was closed by the other command
    m.clock.now += 8 * DAY;
    m.say('tắt đèn');
    m.s.tick();
    expect(m.s.answer('no')).toBe('Not now, then.');
    expect(m.store.suggestion('tat den')).toBe('later');
    m.clock.now += 2 * DAY;
    m.s.tick();
    expect(m.cards).toHaveLength(3); // Not now: not again within the week
    m.clock.now += 6 * DAY;
    m.say('tắt đèn');
    m.s.tick();
    expect(m.cards).toHaveLength(4);
  });

  it('never offered at night, while away, or for a high-risk device', () => {
    const night = make();
    night.clock.now = at(28, 22);
    night.s.tick();
    expect(night.cards).toEqual([]);
    const away = make({ home: false });
    away.s.tick();
    expect(away.cards).toEqual([]);
    const plug = make({ texts: ['bật ổ cắm'] });
    plug.s.tick();
    expect(plug.cards).toEqual([]);
  });
});

describe('the brain over a broker: a suggestion card and the owner pressing Confirm', () => {
  it('a restart while the owner is away (finding 48): the retained presence makes the brain away at once', async () => {
    const broker = await startBroker({ port: 0, wsPort: -1 });
    const url = `mqtt://127.0.0.1:${broker.port}`;
    const spy = mqtt.connect(url, { reconnectPeriod: 0 });
    await new Promise<void>((r) => spy.once('connect', () => r()));
    // what the brain published before it went down
    await spy.publishAsync('vega/system/presence', JSON.stringify({ v: 1, ts: new Date(at(28, 9)).toISOString(), state: 'away' }), { retain: true });
    const brain = startBrain(loadConfig({ MQTT_URL: url, BRAIN_DB: ':memory:', VEGA_LANG: 'en' }), { now: () => at(28, 10) });
    try {
      await wait(() => brain.presence.home === false);
    } finally {
      await brain.stop();
      spy.end(true);
      await broker.close();
    }
  });

  it('"yes" after the card creates the rule, answers on command_result and never reaches the agent', async () => {
    const broker = await startBroker({ port: 0, wsPort: -1 });
    const url = `mqtt://127.0.0.1:${broker.port}`;
    const spy = mqtt.connect(url, { reconnectPeriod: 0 });
    const brain = startBrain(loadConfig({ MQTT_URL: url, BRAIN_DB: ':memory:', VEGA_LANG: 'en' }), { now: () => at(28, 10) });
    try {
      await new Promise<void>((r) => spy.once('connect', () => r()));
      const last = new Map<string, string>();
      spy.on('message', (t, p) => last.set(t, p.toString()));
      await spy.subscribeAsync(['vega/#']);
      spy.publish(deviceTopic('livingroom', 'light', 'meta'), JSON.stringify({ v: 1, kind: 'other', aliases: ['đèn'], risk: 'low' }), { retain: true });
      spy.publish(deviceTopic('livingroom', 'light', 'state'), JSON.stringify({ v: 1, on: false }), { retain: true });
      await wait(() => brain.registry.get('livingroom/light')?.on === false);
      for (const d of [23, 24, 25, 26, 27]) brain.store.logCommand({ id: `UI-${d}`, ts: at(d, 7), text: 'bật đèn', origin: 'owner', path: 'local', answer: '', tools: [], llmCalls: 0 });
      brain.suggester.tick();
      await wait(() => (last.get('vega/ui/scene') ?? '').includes('rule suggestion'));
      spy.publish('vega/system/command', JSON.stringify({ v: 1, id: 'UI-yes', text: 'yes', ts: new Date().toISOString() }));
      await wait(() => (last.get('vega/system/events/command_result') ?? '').includes('UI-yes'));
      await brain.idle();
      expect(JSON.parse(last.get('vega/system/events/command_result')!)).toMatchObject({ id: 'UI-yes', result: 'Rule created: every day at 07:00.' });
      expect(brain.rules.rules.at(-1)).toMatchObject({ when: { at: '07:00' }, then: { device: 'livingroom/light', on: true } });
      expect(brain.store.rulesYaml()).toHaveLength(1);
      expect(brain.store.lastCommands(5).some((c) => c.id === 'UI-yes')).toBe(false); // the agent never saw it
    } finally {
      await brain.stop();
      spy.end(true);
      await broker.close();
    }
  });

  it('an unknown voice saying "yes" after the card creates no rule (brief 0020 W6)', async () => {
    const broker = await startBroker({ port: 0, wsPort: -1 });
    const url = `mqtt://127.0.0.1:${broker.port}`;
    const spy = mqtt.connect(url, { reconnectPeriod: 0 });
    const brain = startBrain(loadConfig({ MQTT_URL: url, BRAIN_DB: ':memory:', VEGA_LANG: 'en' }), { now: () => at(28, 10) });
    try {
      await new Promise<void>((r) => spy.once('connect', () => r()));
      const last = new Map<string, string>();
      spy.on('message', (t, p) => last.set(t, p.toString()));
      await spy.subscribeAsync(['vega/#']);
      spy.publish(deviceTopic('livingroom', 'light', 'meta'), JSON.stringify({ v: 1, kind: 'other', aliases: ['đèn'], risk: 'low' }), { retain: true });
      spy.publish(deviceTopic('livingroom', 'light', 'state'), JSON.stringify({ v: 1, on: false }), { retain: true });
      await wait(() => brain.registry.get('livingroom/light')?.on === false);
      for (const d of [23, 24, 25, 26, 27]) brain.store.logCommand({ id: `UI-${d}`, ts: at(d, 7), text: 'bật đèn', origin: 'owner', path: 'local', answer: '', tools: [], llmCalls: 0 });
      brain.suggester.tick();
      await wait(() => (last.get('vega/ui/scene') ?? '').includes('rule suggestion'));
      spy.publish('vega/system/command', JSON.stringify({ v: 1, id: 'UI-yes', text: 'yes', via: 'voice', speaker: 'unknown', ts: new Date().toISOString() }));
      await wait(() => (last.get('vega/system/events/command_result') ?? '').includes('UI-yes'));
      await brain.idle();
      expect(brain.rules.rules.some((r) => r.name.startsWith('VEGA: '))).toBe(false); // brief 0020 W6: an unknown voice confirms nothing
      expect(brain.store.rulesYaml()).toHaveLength(0);
    } finally {
      await brain.stop();
      spy.end(true);
      await broker.close();
    }
  });
});
