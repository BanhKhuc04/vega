import { describe, expect, it } from 'vitest';
import { parseMessage } from '../src';

const NOW = Date.UTC(2026, 10, 18, 9, 0, 0);
const p = (t: string, payload: unknown) => parseMessage(t, typeof payload === 'string' ? payload : JSON.stringify(payload), NOW);

describe('parseMessage: valid input', () => {
  it('device state keeps only the fields present', () => {
    expect(p('vega/bedroom/sensor/state', { v: 1, ts: '2026-11-18T09:30:00Z', temp_c: 28.4, co2_ppm: 1180 })).toEqual({
      type: 'state', room: 'bedroom', deviceId: 'sensor', tempC: 28.4, co2Ppm: 1180, ts: Date.parse('2026-11-18T09:30:00Z'),
    });
    expect(p('vega/bedroom/radar/state', { v: 1, presence: true })).toEqual({ type: 'state', room: 'bedroom', deviceId: 'radar', presence: true, ts: NOW });
  });
  it('plant waterer and door lock state, device events (v10)', () => {
    expect(p('vega/balcony/plant/state', { v: 1, soil_pct: 34, watering: false, tank_empty: true })).toEqual({ type: 'state', room: 'balcony', deviceId: 'plant', soilPct: 34, watering: false, tankEmpty: true, ts: NOW });
    expect(p('vega/entry/door/state', { v: 1, locked: true, lockout: false })).toEqual({ type: 'state', room: 'entry', deviceId: 'door', locked: true, lockout: false, ts: NOW });
    expect(p('vega/entry/door/event', { v: 1, ts: '2026-11-18T08:59:00Z', event: 'unlock', by: 'finger', finger: 3 })).toEqual({
      type: 'deviceEvent', room: 'entry', deviceId: 'door', event: 'unlock', by: 'finger', finger: 3, tries: null, ts: Date.parse('2026-11-18T08:59:00Z'),
    });
    expect(p('vega/entry/door/event', { v: 1, event: 'lockout', tries: 5 })).toMatchObject({ event: 'lockout', tries: 5, by: null, ts: NOW });
    expect(p('vega/entry/door/event', { v: 1, event: 'open_sesame' })).toBeNull();
    expect(p('vega/bedroom/ac/event', { v: 1, event: 'learned', protocol: 'DAIKIN312' })).toMatchObject({ event: 'learned', protocol: 'DAIKIN312' });
    expect(p('vega/bedroom/ac/state', { v: 1, power: true, mode: 'cool', target_c: 26, fan_speed: 'low' })).toEqual({ type: 'state', room: 'bedroom', deviceId: 'ac', power: true, mode: 'cool', targetC: 26, fanSpeed: 'low', ts: NOW });
    expect(p('vega/bedroom/ac/meta', { v: 1, kind: 'esp32', oneway: true, ac_protocol: 'DAIKIN' })).toMatchObject({ oneway: true, acProtocol: 'DAIKIN' });
    // v22: a slot VEGAS never enrols still opened the door (older firmware): kept, not dropped
    for (const finger of [0, 128, 150, 999]) expect(p('vega/entry/door/event', { v: 1, event: 'unlock', by: 'finger', finger })).toMatchObject({ type: 'deviceEvent', finger });
    expect(p('vega/entry/door/event', { v: 1, event: 'unlock', finger: 65536 })).toBeNull();
    expect(p('vega/entry/door/set', { v: 1, unlock: true })).toBeNull(); // device-bound
  });
  it("diag (v21, brief 0036): an ESP board's firmware, Wi-Fi signal and uptime; out-of-range values dropped", () => {
    expect(p('vega/balcony/plant/diag', { v: 1, fw: 'a1b2c3d', rssi: -61, uptime_s: 3600 })).toEqual({ type: 'diag', room: 'balcony', deviceId: 'plant', fw: 'a1b2c3d', rssi: -61, uptimeS: 3600 });
    expect(p('vega/balcony/plant/diag', { v: 1, fw: 'a1b2c3d', rssi: 5, uptime_s: 3600 })).toBeNull();
    expect(p('vega/balcony/plant/diag', { v: 1, fw: '', rssi: -61, uptime_s: 3600 })).toBeNull();
  });

  it('availability / meta / core', () => {
    expect(p('vega/bedroom/sensor/availability', 'offline')).toEqual({ type: 'availability', room: 'bedroom', deviceId: 'sensor', online: false });
    expect(p('vega/desk/core/meta', { v: 1, kind: 'esp32-s3', room_name: 'Desk' })).toEqual({ type: 'meta', room: 'desk', deviceId: 'core', kind: 'esp32-s3', roomName: 'Desk', name: null, aliases: [], risk: null });
    expect(p('vega/kitchen/plug/meta', { v: 1, kind: 'esp8266', name: 'Kettle', aliases: ['ổ cắm', 'plug'], risk: 'high' })).toMatchObject({ name: 'Kettle', aliases: ['ổ cắm', 'plug'], risk: 'high' });
    expect(p('vega/desk/core/state', { v: 1, state: 'listening' })).toEqual({ type: 'core', state: 'listening', mic: null, events: null });
    expect(p('vega/desk/core/state', { v: 1, state: 'idle', mic: 'off' })).toEqual({ type: 'core', state: 'idle', mic: 'off', events: null });
    expect(p('vega/desk/core/state', { v: 1, state: 'idle', mic: 'on', events: true })).toEqual({ type: 'core', state: 'idle', mic: 'on', events: true });
    expect(p('vega/desk/camera/state', { v: 1, camera: 'missing' })).toEqual({ type: 'camera', present: false });
    expect(p('vega/desk/camera/state', { v: 1, camera: 'on' })).toEqual({ type: 'camera', present: true });
  });
  it('system topics', () => {
    expect(p('vega/system/events', { v: 1, type: 'ci', repo: 'r', failed: 2, ts: '2026-11-18T09:00:00Z' })).toMatchObject({ type: 'ci', failed: 2 });
    expect(p('vega/system/events', { v: 1, type: 'next_event', title: 't', at: '2026-11-18T12:00:00Z' })).toMatchObject({ type: 'nextEvent', detail: null });
    expect(p('vega/system/events', { v: 1, type: 'co2_series', room: 'b', values: [1, 2] })).toEqual({ type: 'co2Series', room: 'b', values: [1, 2], thresholdPpm: 1000, maxPpm: 1500 });
    expect(p('vega/system/events', { v: 1, type: 'command_result', id: 'a', result: 'ok' })).toEqual({ type: 'commandResult', id: 'a', result: 'ok', speak: null, sources: [], localAi: false });
    expect(p('vega/system/events', { v: 1, type: 'command_result', id: 'b', result: 'ok', local_ai: true })).toMatchObject({ type: 'commandResult', localAi: true });
    expect(p('vega/system/events/llm_usage', { v: 1, type: 'llm_usage', day: '2026-11-19', spent_usd: 0.0012, budget_usd: 0.05, calls: 4, tokens_in: 2800, tokens_out: 200 })).toEqual({
      type: 'llmUsage', day: '2026-11-19', spentUsd: 0.0012, budgetUsd: 0.05, calls: 4, tokensIn: 2800, tokensOut: 200,
    });
    expect(p('vega/system/events/mood', { v: 1, type: 'mood', mood: 'missing', valence: -0.2, arousal: 0.15, reason: 'away 7 h', ts: '2026-12-07T09:00:00Z' })).toEqual({
      type: 'mood', mood: 'missing', valence: -0.2, arousal: 0.15, reason: 'away 7 h', ts: Date.parse('2026-12-07T09:00:00Z'),
    });
    expect(p('vega/system/pi', { v: 1, cpu_pct: 23, temp_c: 52 })).toEqual({ type: 'pi', cpuPct: 23, tempC: 52, memPct: null, uptimeS: null });
    expect(p('vega/system/net', { v: 1, latency_ms: 38 })).toEqual({ type: 'net', latencyMs: 38 });
  });
  it('events are accepted on the stream topic and on the retained per-type topics', () => {
    const ci = { v: 1, type: 'ci', repo: 'r', failed: 1 };
    expect(p('vega/system/events', ci)).toMatchObject({ type: 'ci' });
    expect(p('vega/system/events/ci', ci)).toMatchObject({ type: 'ci' });
    expect(p('vega/system/events/next_event', { v: 1, type: 'next_event', title: 't', at: '2026-11-18T12:00:00Z' })).toMatchObject({ type: 'nextEvent' });
    expect(p('vega/system/events/ci', { v: 1, type: 'nope' })).toBeNull();
  });
  it('scene', () => {
    expect(p('vega/ui/scene', { v: 1, scene: 'research' })).toMatchObject({ type: 'scene', scene: { scene: 'research' } });
  });
});

describe('parseMessage: bad input is dropped without throwing', () => {
  const bad: [string, unknown][] = [
    ['vega/bedroom/sensor/state', '{not json'],
    ['vega/bedroom/sensor/state', ''],
    ['vega/bedroom/sensor/state', 'null'],
    ['vega/bedroom/sensor/state', '[1,2]'],
    ['vega/bedroom/sensor/state', { temp_c: 20 }],
    ['vega/bedroom/sensor/state', { v: 2, temp_c: 20 }],
    ['vega/bedroom/sensor/state', { v: 1, temp_c: 'hot' }],
    ['vega/bedroom/sensor/state', { v: 1 }],
    ['vega/bedroom/sensor/availability', 'maybe'],
    ['vega/desk/core/state', { v: 1, state: 'dancing' }],
    ['vega/desk/camera/state', { v: 1, camera: 'maybe' }],
    ['vega/desk/core/meta', { v: 1, kind: 'toaster' }],
    ['vega/system/events', { v: 1, type: 'ci', repo: 1 }],
    ['vega/system/events', '\u0000\u0001'],
    ['vega/system/events', { v: 1, type: 'unknown' }],
    ['vega/system/pi', { v: 1, cpu_pct: 'x' }],
    ['vega/system/net', { v: 1 }],
    ['vega/system/command', { v: 1 }],
    ['vega/too/short', 'x'],
    ['other/a/b/state', { v: 1, co2_ppm: 1 }],
    ['vega/system/dev/state', { v: 1, co2_ppm: 1 }],
    ['vega/bedroom/fan/set', { v: 1, on: true }],
    ['vega/ui/scene', ''],
  ];
  for (const [topic, payload] of bad) {
    it(`${topic} <- ${JSON.stringify(payload)}`, () => {
      expect(() => p(topic, payload)).not.toThrow();
      expect(p(topic, payload)).toBeNull();
    });
  }
  it('a command the voice agent heard reaches screens; typed ones (from a screen itself) do not (v5)', () => {
    const ts = '2026-11-20T09:30:00Z';
    expect(p('vega/system/command', { v: 1, id: 'VOICE-1', text: 'phòng mấy độ', ts, via: 'voice' })).toEqual({ type: 'voiceCommand', id: 'VOICE-1', text: 'phòng mấy độ' });
    expect(p('vega/system/command', { v: 1, id: 'UI-1', text: 'phòng mấy độ', ts })).toBeNull();
    expect(p('vega/system/command', { v: 1, id: 'X', text: 'hi', ts, via: 'telepathy' })).toBeNull();
  });

  it('a bad scene is reported, not dropped silently', () => {
    expect(p('vega/ui/scene', '{oops')).toEqual({ type: 'sceneInvalid', error: 'invalid JSON' });
    expect(p('vega/ui/scene', { v: 1, scene: 'disco' })).toMatchObject({ type: 'sceneInvalid' });
  });
});
