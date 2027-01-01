import { describe, expect, it } from 'vitest';
import { BUCKET_MS, History, KEEP_MS, summarize } from '../src/history';
import type { Device } from '../src/registry';
import { Store } from '../src/store';
import { makeAgent } from './harness';

const dev = (o: Partial<Device>) => ({ key: 'bedroom/env', room: 'bedroom', online: true, ...o }) as Device;
const T0 = Date.UTC(2026, 11, 4, 10, 0); // a bucket start

describe('History (M18)', () => {
  it('folds 30-second samples into one 5-minute bucket, written when the next one starts', () => {
    const store = new Store(':memory:');
    const h = new History(store);
    h.tick([dev({ tempC: 26 })], T0);
    h.tick([dev({ tempC: 28 })], T0 + 30_000);
    h.tick([dev({ tempC: 27, online: false })], T0 + 60_000); // offline: not sampled
    expect(store.readings('temp', 0, Infinity)).toEqual([]);
    h.tick([dev({ tempC: 30 })], T0 + BUCKET_MS);
    expect(store.readings('temp', 0, Infinity)).toEqual([{ device: 'bedroom/env', metric: 'temp', ts: T0, avg: 27, min: 26, max: 28 }]);
    h.flush();
    expect(store.readings('temp', 0, Infinity)).toHaveLength(2);
  });

  it('a sensor that goes quiet still gets its last bucket written', () => {
    const store = new Store(':memory:');
    const h = new History(store);
    h.tick([dev({ co2Ppm: 800 })], T0);
    h.tick([], T0 + BUCKET_MS);
    expect(store.readings('co2', 0, Infinity)).toMatchObject([{ ts: T0, avg: 800 }]);
  });

  it("the Pi's own heat and memory are kept beside them; what it does not know leaves no row", () => {
    const store = new Store(':memory:');
    const h = new History(store);
    h.tick([], T0, { cpuPct: 5, tempC: 50, memPct: null, uptimeS: 1 });
    h.tick([], T0 + 30_000, { cpuPct: 5, tempC: 54, memPct: null, uptimeS: 31 });
    h.flush();
    expect(store.readings('pi_temp', 0, Infinity)).toEqual([{ device: 'pi', metric: 'pi_temp', ts: T0, avg: 52, min: 50, max: 54 }]);
    expect(store.readings('pi_mem', 0, Infinity)).toEqual([]);
  });

  it('drops rows older than 90 days, once a day', () => {
    const store = new Store(':memory:');
    store.addReading({ device: 'a', metric: 'temp', ts: T0 - KEEP_MS - 1, avg: 1, min: 1, max: 1 });
    store.addReading({ device: 'a', metric: 'temp', ts: T0 - 1000, avg: 2, min: 2, max: 2 });
    new History(store).tick([], T0);
    expect(store.readings('temp', 0, Infinity).map((r) => r.avg)).toEqual([2]);
  });

  it('summarize: lowest and highest with their time, average of the buckets', () => {
    expect(summarize([])).toBeNull();
    const rows = [
      { device: 'a', metric: 'temp', ts: 1, avg: 25, min: 24, max: 26 },
      { device: 'a', metric: 'temp', ts: 2, avg: 29, min: 28, max: 31 },
    ];
    expect(summarize(rows)).toEqual({ min: 24, minAt: 1, max: 31, maxAt: 2, avg: 27 });
  });

  it('the sensor_history tool answers "yesterday" from the record', async () => {
    const now = new Date(2026, 11, 5, 9, 0).getTime();
    const t = makeAgent({
      deps: { now: () => now },
      chat: async (_p, req) =>
        req.messages.at(-1)!.role === 'tool'
          ? { message: { role: 'assistant', content: String(req.messages.at(-1)!.content) }, usage: { in: 1, out: 1 } }
          : { message: { role: 'assistant', content: null, tool_calls: [{ id: 'x', type: 'function', function: { name: 'sensor_history', arguments: '{"metric":"temp","day":"yesterday"}' } }] }, usage: { in: 1, out: 1 } },
    });
    const key = t.registry.all().find((d) => d.room === 'bedroom' && d.tempC !== undefined)!.key;
    const at = (h: number) => new Date(2026, 11, 4, h, 0).getTime();
    t.store.addReading({ device: key, metric: 'temp', ts: at(5), avg: 25, min: 24.5, max: 25.5 });
    t.store.addReading({ device: key, metric: 'temp', ts: at(14), avg: 30, min: 29.5, max: 31 });
    t.store.addReading({ device: key, metric: 'temp', ts: new Date(2026, 11, 5, 8, 0).getTime(), avg: 40, min: 40, max: 40 }); // today: not counted
    const out = await t.agent.handle({ id: 'UI-1', text: 'hôm qua phòng ngủ nóng nhất lúc nào', origin: 'owner' });
    expect(out.calls).toEqual([{ name: 'sensor_history', args: { metric: 'temp', day: 'yesterday' } }]);
    expect(out.answer).toMatch(/lowest 24\.5°C at 05:00 on 2026-12-04, highest 31°C at 14:00 on 2026-12-04, average 27\.5°C/);
  });
});
