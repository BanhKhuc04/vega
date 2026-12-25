import { describe, expect, it } from 'vitest';
import { eventText, habits, homeState } from '../src/home';
import { Store } from '../src/store';
import { simRegistry } from '../bench/registry';

const j = (o: object) => JSON.stringify({ v: 1, ...o });
const NOW = new Date(2026, 11, 20, 12, 0).getTime();
const at = (daysAgo: number, h: number, m: number) => new Date(2026, 11, 20 - daysAgo, h, m).getTime();

function setup() {
  const store = new Store(':memory:');
  const registry = simRegistry();
  registry.apply('vega/entry/door/meta', j({ kind: 'esp32', room_name: 'Entry', name: 'Front door' }));
  registry.apply('vega/entry/door/state', j({ locked: true, lockout: false }));
  return { store, registry, fingers: { 3: 'Mẹ' } };
}
const ev = (ts: number, device: string, event: string, by: string | null = null, finger: number | null = null) => ({ ts, device, event, by, finger });

describe('home_state (M24)', () => {
  it('says who opened the door and what switched', () => {
    const { registry, fingers } = setup();
    expect(eventText(ev(1, 'entry/door', 'unlock', 'finger', 3), registry, fingers)).toBe('Entry Front door opened by Mẹ');
    expect(eventText(ev(1, 'entry/door', 'unlock', 'finger', 9), registry, fingers)).toBe('Entry Front door opened by finger #9');
    expect(eventText(ev(1, 'entry/door', 'unlock', 'finger', 150), registry, fingers)).toBe('Entry Front door opened by unknown finger #150');
    expect(eventText(ev(1, 'entry/door', 'unlock', 'button'), registry, fingers)).toBe('Entry Front door opened from inside');
    expect(eventText(ev(1, 'livingroom/light', 'off'), registry, fingers)).toMatch(/light turned off$/);
    expect(eventText(ev(1, 'system/health', 'disk'), registry, fingers)).toBe("machine alert: the Pi's disk is almost full");
    expect(eventText(ev(1, 'system/health', 'watch'), registry, fingers)).toBe('machine alert: the Pi 3 does not answer');
    expect(eventText(ev(1, 'system/health', 'svc-vega-vision'), registry, fingers)).toBe('machine alert: vega-vision is down');
  });

  it('a habit needs the same hour on 7 of the last 14 days; a hidden one stays hidden', () => {
    const { store, registry, fingers } = setup();
    for (let d = 1; d <= 6; d++) store.addDeviceEvent(ev(at(d, 23, 30 + (d % 3)), 'livingroom/light', 'off'));
    expect(habits(store, registry, fingers, NOW)).toEqual([]);
    store.addDeviceEvent(ev(at(7, 23, 50), 'livingroom/light', 'off'));
    store.addDeviceEvent(ev(at(20, 23, 30), 'livingroom/light', 'off')); // older than 14 days: not counted
    const h = habits(store, registry, fingers, NOW);
    expect(h).toMatchObject([{ at: '23:30', days: 7 }]);
    expect(h[0]!.text).toMatch(/light turned off$/);
    store.hideHabit(h[0]!.key, NOW);
    expect(habits(store, registry, fingers, NOW)).toEqual([]);
  });

  it('an alert that came all day is there once, and nothing calls it health or a watch', () => {
    const { store, registry, fingers } = setup();
    for (let h = 1; h <= 9; h++) store.addDeviceEvent(ev(at(0, h, 0), 'system/health', 'watch'));
    const t = homeState({ registry, store, fingers, atHome: true, guests: false }, NOW);
    expect(t.match(/machine alert/g)).toHaveLength(1);
    expect(t).toContain('- 09:00 machine alert: the Pi 3 does not answer');
    expect(t).not.toMatch(/health|watch/i);
  });

  it('puts presence, rooms, the last hours and habits in one text', () => {
    const { store, registry, fingers } = setup();
    for (let d = 1; d <= 8; d++) store.addDeviceEvent(ev(at(d, 7, 15), 'entry/door', 'unlock', 'finger', 3));
    store.addDeviceEvent(ev(at(0, 9, 5), 'entry/door', 'unlock', 'button'));
    const t = homeState({ registry, store, fingers, atHome: false, guests: true }, NOW);
    expect(t).toContain('Someone home: no, guest mode on.');
    expect(t).toContain('- Entry: Front door (locked)');
    expect(t).toContain('Last 24 h:\n- 09:05 Entry Front door opened from inside\nHabits'); // yesterday 07:15 is 29 h ago
    expect(t).toContain('- Entry Front door opened by Mẹ around 07:15 (8 days)');
  });

  it('M27: says when the camera last saw each object; older than 7 days is forgotten', () => {
    const { store, registry, fingers } = setup();
    store.sawObjects([{ label: 'cốc', ts: at(9, 8, 0) }], 'camera');
    store.sawObjects([{ label: 'Điện thoại', ts: at(0, 11, 40) }, { label: 'cốc', ts: at(1, 20, 5) }], 'camera');
    store.sawObjects([{ label: 'Điện thoại', ts: at(0, 9, 0) }], 'photo'); // older than what is stored: ignored
    store.sawObjects([{ label: 'laptop', ts: at(10, 9, 0) }, { label: 'sách', ts: at(0, 11, 50) }], 'photo');
    const t = homeState({ registry, store, fingers, atHome: true, guests: false }, NOW);
    expect(t).toMatch(/Seen by the camera \(last 7 days, latest first\): sách 11:50 \(photo\); Điện thoại 11:40; cốc \S+ \S+ \d+ 20:05\./);
    expect(store.lastSeen(0).map((s) => s.label)).not.toContain('laptop'); // pruned
  });

  it('M27: an object label seen in another case is the same object', () => {
    const { store } = setup();
    store.sawObjects([{ label: 'Cup', ts: at(1, 8, 0) }], 'photo');
    store.sawObjects([{ label: 'cup', ts: at(0, 9, 0) }, { label: 'ĐIỆN THOẠI', ts: at(0, 9, 5) }], 'camera');
    store.sawObjects([{ label: 'Điện thoại', ts: at(0, 9, 10) }], 'photo');
    expect(store.lastSeen(0)).toEqual([
      { label: 'ĐIỆN THOẠI', ts: at(0, 9, 10), source: 'photo' },
      { label: 'Cup', ts: at(0, 9, 0), source: 'camera' },
    ]);
  });

  it('eventsSince keeps the newest when there are too many, oldest first', () => {
    const { store } = setup();
    for (let i = 1; i <= 5; i++) store.addDeviceEvent(ev(i, 'livingroom/light', i % 2 ? 'on' : 'off'));
    expect(store.eventsSince(0, 3).map((e) => e.ts)).toEqual([3, 4, 5]);
  });
});
