import { describe, expect, it } from 'vitest';
import { CHECK_MS, Watering } from '../src/watering';
import { Registry } from '../src/registry';
import type { Weather } from '../src/weather';

const j = (o: object) => JSON.stringify({ v: 1, ...o });
function setup(rain: number[], outdoor = ['balcony/plant']) {
  const reg = new Registry();
  reg.apply('vega/balcony/plant/meta', j({ kind: 'esp32', room_name: 'Balcony' }));
  reg.apply('vega/balcony/plant/availability', 'online');
  reg.apply('vega/balcony/plant/state', j({ soil_pct: 30, watering: false }));
  const holds: string[] = [];
  const logs: string[] = [];
  let t = 0;
  let i = 0;
  const w = new Watering({
    registry: reg,
    outdoor,
    weather: async () => ({ rain12hPct: rain[Math.min(i++, rain.length - 1)]! }) as Weather,
    hold: (room, id, h) => holds.push(`${room}/${id} ${h}`),
    log: (m) => logs.push(m),
    now: () => t,
  });
  return { w, holds, logs, step: () => (t += CHECK_MS) };
}

describe('Watering (M20)', () => {
  it('dry soil, rain 80% coming: automatic watering paused and the reason logged; rain gone: back on', async () => {
    const s = setup([80, 80, 20]);
    await s.w.tick();
    expect(s.holds).toEqual(['balcony/plant 1']);
    expect(s.logs).toEqual(['[water] balcony/plant: automatic watering paused, rain 80% in the next 12 h (soil 30%)']);
    await s.w.tick(); // within 30 min: no new check
    expect(s.holds).toHaveLength(1);
    s.step();
    await s.w.tick(); // still raining: the 1-hour pause is renewed, logged once
    expect(s.holds).toHaveLength(2);
    expect(s.logs).toHaveLength(1);
    s.step();
    await s.w.tick(); // forecast clear: no renewal, so the pause runs out and the firmware waters the dry soil
    expect(s.holds).toHaveLength(2);
    expect(s.logs.at(-1)).toMatch(/rain 20% in the next 12 h, automatic watering back on/);
  });

  it('an indoor plant is never paused, and no forecast means no change', async () => {
    const indoor = setup([95], []);
    await indoor.w.tick();
    expect(indoor.holds).toEqual([]);
    const s = setup([80]);
    (s.w as unknown as { d: { weather: () => Promise<Weather> } }).d.weather = () => Promise.reject(new Error('offline'));
    await s.w.tick();
    expect(s.holds).toEqual([]);
    expect(s.logs[0]).toMatch(/no forecast/);
  });
});
