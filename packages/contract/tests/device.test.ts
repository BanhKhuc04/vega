import { describe, expect, it } from 'vitest';
import { acSet, availability, coreState, deviceEvent, deviceMeta, deviceState, doorSet, plantSet, relaySet } from '../src';

const ok = (schema: { safeParse: (x: unknown) => { success: boolean } }, v: unknown) => schema.safeParse(v).success;

describe('deviceState', () => {
  it('accepts any non-empty subset of readings', () => {
    expect(ok(deviceState, { v: 1, ts: '2026-11-18T09:30:00Z', temp_c: 28.4, humidity: 72, co2_ppm: 1180 })).toBe(true);
    expect(ok(deviceState, { v: 1, co2_ppm: 900 })).toBe(true);
    expect(ok(deviceState, { v: 1, presence: false })).toBe(true);
    expect(ok(deviceState, { v: 1, on: true })).toBe(true);
  });
  it.each([
    ['missing version', { co2_ppm: 1 }],
    ['wrong version', { v: 2, co2_ppm: 1 }],
    ['no readings', { v: 1 }],
    ['only a timestamp', { v: 1, ts: '2026-11-18T09:30:00Z' }],
    ['wrong type', { v: 1, temp_c: 'hot' }],
    ['NaN', { v: 1, co2_ppm: Number.NaN }],
    ['out of range', { v: 1, humidity: 140 }],
    ['bad timestamp', { v: 1, ts: 'yesterday', co2_ppm: 1 }],
    ['not an object', [1, 2]],
    ['null', null],
  ])('rejects %s', (_n, v) => expect(ok(deviceState, v)).toBe(false));
});

describe('deviceMeta', () => {
  it('accepts valid meta', () => {
    expect(ok(deviceMeta, { v: 1, kind: 'esp8266' })).toBe(true);
    expect(ok(deviceMeta, { v: 1, kind: 'esp32-s3', room_name: 'Phòng ngủ' })).toBe(true);
    expect(ok(deviceMeta, { v: 1, kind: 'esp8266', aliases: ['đèn', 'light'], risk: 'low' })).toBe(true);
  });
  it.each([
    { v: 1 },
    { v: 1, kind: 'toaster' },
    { v: 1, kind: 'esp8266', room_name: 5 },
    { v: 1, kind: 'esp8266', room_name: '' },
    { v: 1, kind: 'esp8266', aliases: [''] },
    { v: 1, kind: 'esp8266', aliases: 'đèn' },
    { v: 1, kind: 'esp8266', aliases: Array(9).fill('x') },
    { v: 1, kind: 'esp8266', risk: 'medium' },
  ])('rejects %j', (v) =>
    expect(ok(deviceMeta, v)).toBe(false),
  );
});

describe('availability', () => {
  it('is a plain string, case and space tolerant', () => {
    expect(availability.parse('online')).toBe('online');
    expect(availability.parse(' OFFLINE\n')).toBe('offline');
  });
  it.each(['', 'maybe', '{"v":1}'])('rejects %j', (v) => expect(availability.safeParse(v).success).toBe(false));
  it('rejects non-strings', () => expect(availability.safeParse(1).success).toBe(false));
});

describe('plant waterer and door lock (v10)', () => {
  it('state fields count as readings', () => {
    expect(ok(deviceState, { v: 1, soil_pct: 0 })).toBe(true);
    expect(ok(deviceState, { v: 1, locked: false })).toBe(true);
    expect(ok(deviceState, { v: 1, soil_pct: 101 })).toBe(false);
    expect(ok(deviceMeta, { v: 1, kind: 'esp32' })).toBe(true);
  });
  it('plantSet waters 0-30 whole seconds', () => {
    for (const s of [0, 8, 30]) expect(ok(plantSet, { v: 1, water_s: s })).toBe(true);
    for (const s of [-1, 31, 2.5, '8']) expect(ok(plantSet, { v: 1, water_s: s })).toBe(false);
    // v14: pause automatic watering 0-24 h
    for (const h of [0, 3, 24]) expect(ok(plantSet, { v: 1, hold_h: h })).toBe(true);
    for (const h of [-1, 25, 1.5]) expect(ok(plantSet, { v: 1, hold_h: h })).toBe(false);
  });
  it('doorSet: unlock, enroll or delete a finger 1-127', () => {
    for (const m of [{ unlock: true }, { enroll: 1 }, { delete: 127 }]) expect(ok(doorSet, { v: 1, ...m })).toBe(true);
    for (const m of [{ unlock: false }, { enroll: 0 }, { delete: 128 }, {}]) expect(ok(doorSet, { v: 1, ...m })).toBe(false);
  });
});

describe('the air conditioner (v18, brief 0032)', () => {
  it('state: power, mode, a 16-30 setpoint, fan speed', () => {
    expect(ok(deviceState, { v: 1, power: true, mode: 'cool', target_c: 26, fan_speed: 'auto' })).toBe(true);
    for (const t of [15, 31, 25.5]) expect(ok(deviceState, { v: 1, target_c: t })).toBe(false);
    expect(ok(deviceState, { v: 1, mode: 'turbo' })).toBe(false);
  });
  it('meta: oneway and the learned protocol', () => {
    expect(ok(deviceMeta, { v: 1, kind: 'esp32', oneway: true, ac_protocol: 'DAIKIN312' })).toBe(true);
    expect(ok(deviceMeta, { v: 1, kind: 'esp32', ac_protocol: 'daikin; rm -rf' })).toBe(false);
  });
  it('acSet: any non-empty part of the state, or learn alone', () => {
    for (const m of [{ power: false }, { target_c: 16 }, { mode: 'dry', fan_speed: 'high' }, { power: true, mode: 'cool', target_c: 26 }, { learn: 'protocol' }]) expect(ok(acSet, { v: 1, ...m })).toBe(true);
    for (const m of [{}, { target_c: 15 }, { target_c: 31 }, { learn: 'protocol', power: true }, { learn: 'button' }, { on: true }]) expect(ok(acSet, { v: 1, ...m })).toBe(false);
  });
  it('events: learned with a protocol, learn_failed with a reason', () => {
    expect(ok(deviceEvent, { v: 1, event: 'learned', protocol: 'DAIKIN2' })).toBe(true);
    expect(ok(deviceEvent, { v: 1, event: 'learn_failed', reason: 'noise' })).toBe(true);
    expect(ok(deviceEvent, { v: 1, event: 'learn_failed', reason: 'bored' })).toBe(false);
  });
});

describe('relaySet / coreState', () => {
  it('relaySet needs a boolean', () => {
    expect(ok(relaySet, { v: 1, on: false })).toBe(true);
    expect(ok(relaySet, { v: 1, on: 'yes' })).toBe(false);
    expect(ok(relaySet, { v: 1 })).toBe(false);
  });
  it('coreState needs a known state', () => {
    for (const state of ['idle', 'listening', 'thinking', 'speaking', 'alert', 'sleep']) expect(ok(coreState, { v: 1, state })).toBe(true);
    expect(ok(coreState, { v: 1, state: 'dancing' })).toBe(false);
    for (const mic of ['on', 'off', 'missing']) expect(ok(coreState, { v: 1, state: 'idle', mic })).toBe(true);
    expect(ok(coreState, { v: 1, state: 'idle', mic: 'loud' })).toBe(false);
    expect(ok(coreState, { v: 1 })).toBe(false);
  });
});
