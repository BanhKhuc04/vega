import type { Device, Registry } from './registry';
import { dayOf } from './store';
import type { ReadingRow, Store } from './store';

/**
 * Sensor history (M18, brief 0026): every online sensor is sampled on the brain's 30-second tick and folded into 5-minute
 * buckets (average, lowest, highest), written to SQLite when the next bucket starts and kept 90 days. 10 sensors over
 * 90 days is about 260 000 rows, under 20 MB.
 */
export const HISTORY_FIELDS = { temp: 'tempC', humidity: 'humidity', co2: 'co2Ppm', soil: 'soilPct' } as const;
export type HistoryMetric = keyof typeof HISTORY_FIELDS;
export const HISTORY_METRICS = Object.keys(HISTORY_FIELDS) as HistoryMetric[];
/** The Pi 4's own two lines on Hệ thống, kept the same way under the device `pi`; not among the metrics a question can name. */
export const PI_FIELDS = { pi_temp: 'tempC', pi_mem: 'memPct' } as const;
export const PI_METRICS = Object.keys(PI_FIELDS) as (keyof typeof PI_FIELDS)[];
export const BUCKET_MS = 5 * 60_000;
export const KEEP_MS = 90 * 86_400_000;
/** The AI, speech and search ledgers (finding 110): the cost page looks back 366 days at most. */
export const LEDGER_KEEP_MS = 400 * 86_400_000;

interface Open {
  ts: number;
  sum: number;
  n: number;
  min: number;
  max: number;
}

export class History {
  private readonly open = new Map<string, Open & { device: string; metric: string }>();
  private prunedDay = -1;

  constructor(private readonly store: Store) {}

  /** One sample of every online device and of the Pi; buckets that ended are written. */
  tick(devices: readonly Device[], now: number, pi: Registry['pi'] = null): void {
    const ts = now - (now % BUCKET_MS);
    const done: ReadingRow[] = [];
    const sample = (device: string, metric: string, v: number | null | undefined) => {
      if (v == null) return;
      const key = `${device}|${metric}`;
      let b = this.open.get(key);
      if (b && b.ts !== ts) {
        done.push(row(b));
        b = undefined;
      }
      if (!b) this.open.set(key, (b = { device, metric, ts, sum: 0, n: 0, min: v, max: v }));
      b.sum += v;
      b.n += 1;
      b.min = Math.min(b.min, v);
      b.max = Math.max(b.max, v);
    };
    for (const d of devices) if (d.online) for (const metric of HISTORY_METRICS) sample(d.key, metric, d[HISTORY_FIELDS[metric]]);
    for (const metric of PI_METRICS) sample('pi', metric, pi?.[PI_FIELDS[metric]]);
    for (const [key, b] of this.open) {
      if (b.ts === ts) continue;
      done.push(row(b)); // a sensor that went quiet
      this.open.delete(key);
    }
    this.store.addReadings(done);
    const day = Math.floor(now / 86_400_000);
    if (day !== this.prunedDay) {
      this.prunedDay = day;
      this.store.pruneReadings(now - KEEP_MS, now - LEDGER_KEEP_MS);
      this.store.pruneClassChanges(dayOf(now));
    }
  }

  /** Writes the buckets still open (the brain is stopping). */
  flush(): void {
    this.store.addReadings([...this.open.values()].map(row));
    this.open.clear();
  }

}

const row = (b: Open & { device: string; metric: string }): ReadingRow => ({ device: b.device, metric: b.metric, ts: b.ts, avg: Math.round((b.sum / b.n) * 10) / 10, min: b.min, max: b.max });

/** Lowest, highest (with when) and average of some buckets; null when there are none. */
export function summarize(rows: readonly ReadingRow[]): { min: number; minAt: number; max: number; maxAt: number; avg: number } | null {
  if (!rows.length) return null;
  let lo = rows[0]!;
  let hi = rows[0]!;
  for (const r of rows) {
    if (r.min < lo.min) lo = r;
    if (r.max > hi.max) hi = r;
  }
  const avg = Math.round((rows.reduce((s, r) => s + r.avg, 0) / rows.length) * 10) / 10;
  return { min: lo.min, minAt: lo.ts, max: hi.max, maxAt: hi.ts, avg };
}
