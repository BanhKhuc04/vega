import { describe, expect, it } from 'vitest';
import { Registry, label, needsConfirm, roomLabel } from '../src/registry';
import { simRegistry } from '../bench/registry';

describe('Registry', () => {
  it('builds devices from meta, availability and state', () => {
    const r = simRegistry({ temp: 26.9 });
    expect(r.all()).toHaveLength(6);
    expect(r.switches().map((d) => d.key)).toEqual(['kitchen/plug', 'livingroom/light']);
    expect(r.sensors('temp', 'bedroom').map((d) => d.tempC)).toEqual([26.9]);
    expect(r.sensors('co2').map((d) => d.key)).toEqual(['balcony/env', 'bedroom/env']);
    expect(r.rooms()).toContain('kitchen');
    expect(label(r.get('livingroom/light')!)).toBe('Living room light');
    expect(roomLabel(r, 'bedroom')).toBe('Bedroom');
  });

  it('follows availability and state changes', () => {
    const r = simRegistry();
    r.apply('vega/livingroom/light/availability', 'offline');
    expect(r.get('livingroom/light')!.online).toBe(false);
    r.apply('vega/livingroom/light/state', JSON.stringify({ v: 1, on: true }));
    expect(r.get('livingroom/light')).toMatchObject({ online: true, on: true });
  });

  it("keeps an ESP board's diag (brief 0036) without touching its state", () => {
    const r = simRegistry();
    const on = r.get('livingroom/light')!.on;
    r.apply('vega/livingroom/light/diag', JSON.stringify({ v: 1, fw: 'a1b2c3d', rssi: -70, uptime_s: 90 }));
    expect(r.get('livingroom/light')).toMatchObject({ fw: 'a1b2c3d', rssi: -70, uptimeS: 90 });
    expect(r.get('livingroom/light')!.on).toBe(on);
  });

  it('ignores what is not a device message, or breaks the contract', () => {
    const r = new Registry();
    expect(r.apply('vega/system/pi', JSON.stringify({ v: 1, cpu_pct: 3 }))).toBe(true); // Pi stats are kept (for /status), not as a device
    expect(r.pi).toEqual({ cpuPct: 3, tempC: null, memPct: null, uptimeS: null });
    expect(r.apply('vega/x/y/state', '{bad')).toBe(false);
    expect(r.apply('vega/x/y/meta', JSON.stringify({ v: 1, kind: 'esp8266', risk: 'whatever' }))).toBe(false);
    expect(r.all()).toEqual([]);
  });

  it('says a name in Vietnamese in a Vietnamese answer, and leaves a name of its own alone', () => {
    const r = simRegistry();
    const named = (o: object) => (r.apply('vega/study/x/meta', JSON.stringify({ v: 1, kind: 'esp8266', ...o })), r.get('study/x')!);
    expect(label(r.get('livingroom/light')!, 'vi')).toBe('đèn phòng khách');
    expect(label(r.get('livingroom/light')!)).toBe('Living room light');
    expect(roomLabel(r, 'bedroom', 'vi')).toBe('phòng ngủ');
    expect(label(named({ room_name: 'Phòng học', name: 'Đèn bàn' }), 'vi')).toBe('đèn bàn phòng học');
    expect(label(named({ room_name: 'Phòng học', name: 'Đèn phòng học' }), 'vi')).toBe('đèn phòng học');
    expect(label(named({ room_name: 'Phòng học', name: 'Yeelight' }), 'vi')).toBe('Yeelight phòng học');
  });

  it('a switch is low risk only when it says so', () => {
    const r = simRegistry();
    expect(needsConfirm(r.get('livingroom/light')!)).toBe(false);
    expect(needsConfirm(r.get('kitchen/plug')!)).toBe(true);
    r.apply('vega/garage/door/state', JSON.stringify({ v: 1, on: false })); // no meta at all
    expect(needsConfirm(r.get('garage/door')!)).toBe(true);
  });
});
