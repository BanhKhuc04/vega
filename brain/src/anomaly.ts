/**
 * Unusual readings (M16, brief 0022): CO₂, temperature and the Pi's temperature against their own rolling normal (a
 * time-weighted moving average and spread, no ML), and devices going offline that are normally online. One Alert when a
 * problem starts; it may come back only after the value has been normal for 15 minutes (rearm.ts).
 */
import { L } from './assistant';
import type { Lang } from './assistant';
import type { SceneOut } from './bus';
import type { Device } from './registry';
import { label } from './registry';
import { Rearm } from './rearm';

export type Series = 'co2' | 'temp' | 'pi';
const UNIT: Record<Series, string> = { co2: ' ppm', temp: ' °C', pi: ' °C' };
const NAME: Record<Series, [vi: string, en: string]> = { co2: ['CO₂', 'CO₂'], temp: ['nhiệt độ', 'temperature'], pi: ['nhiệt độ Pi', 'Pi temperature'] };
/** Below this distance from normal nothing is unusual, however steady the sensor was. */
const MIN_DELTA: Record<Series, number> = { co2: 400, temp: 5, pi: 12 };
/** Spreads (standard deviations) from normal that count as unusual. */
const K = 4;
/** How long the moving average remembers: a slow drift (the nightly CO₂ rise) becomes normal, a jump does not. */
const TAU = 6 * 3600_000;
/** Readings before a series has a normal at all. */
const WARMUP = 30;
const OFFLINE_FOR = 10 * 60_000;
const DAY = 24 * 3600_000;
/** A device online at least this share of the time (over about a day) is normally online. */
const USUALLY_ONLINE = 0.9;

interface Stat {
  mean: number;
  var: number;
  n: number;
  at: number;
  alert: boolean;
}
interface Seen {
  avg: number;
  at: number;
  since: number | null;
  usual: boolean;
  alerted: boolean;
}

export interface AnomalyDeps {
  /** Shows the Alert (held during Focus, pushed to the phone when away). */
  notify(scene: SceneOut, label: string): void;
  log(msg: string): void;
  /** The language of what is shown (default English). */
  lang?: Lang;
  now?: () => number;
}

export class Anomalies {
  private readonly stats = new Map<string, Stat>();
  private readonly seen = new Map<string, Seen>();
  private readonly rearm = new Rearm();

  constructor(private readonly d: AnomalyDeps) {}

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private t(vi: string, en: string): string {
    return L(this.d.lang ?? 'en', vi, en);
  }

  /** One reading of `what` (a device label, or "Pi"). Compared with the normal so far, then folded into it. */
  reading(key: string, series: Series, what: string, x: number): void {
    const now = this.now();
    const name = this.t(...NAME[series]);
    const id = `${key} ${series}`;
    const s = this.stats.get(id) ?? { mean: x, var: 0, n: 0, at: now, alert: false };
    this.stats.set(id, s);
    if (s.n >= WARMUP) {
      const off = Math.abs(x - s.mean) > Math.max(K * Math.sqrt(s.var), MIN_DELTA[series]);
      if (off && !s.alert && this.rearm.starts(id, now)) this.alert(`anomaly-${id}`, `${name} ${this.t('khác thường', 'unusual')}`, `${what}: ${name} ${Math.round(x)}${UNIT[series]}, ${this.t('thường khoảng', 'usually about')} ${Math.round(s.mean)}${UNIT[series]}.`);
      if (!off && s.alert) this.rearm.ended(id, now);
      s.alert = off;
    }
    const a = s.n === 0 ? 1 : 1 - Math.exp(-(now - s.at) / TAU);
    const dx = x - s.mean;
    s.mean += a * dx;
    s.var = (1 - a) * (s.var + a * dx * dx);
    s.n++;
    s.at = now;
  }

  /** Every 30 s: devices that are normally online and have been offline for 10 minutes, in one Alert. */
  tick(devices: Device[]): void {
    const now = this.now();
    const gone: Device[] = [];
    for (const dev of devices) {
      const up = dev.online ? 1 : 0;
      let s = this.seen.get(dev.key);
      if (!s) this.seen.set(dev.key, (s = { avg: up, at: now, since: null, usual: false, alerted: false }));
      if (s.since === null && !dev.online) Object.assign(s, { since: now, usual: s.avg >= USUALLY_ONLINE });
      s.avg += (1 - Math.exp(-(now - s.at) / DAY)) * (up - s.avg);
      s.at = now;
      if (dev.online) Object.assign(s, { since: null, alerted: false });
      else if (s.usual && !s.alerted && now - s.since! >= OFFLINE_FOR) {
        s.alerted = true;
        gone.push(dev);
      }
    }
    if (!gone.length) return;
    const names = gone.map((d) => label(d, this.d.lang));
    const list = names.length > 5 ? `${names.slice(0, 5).join(', ')} ${this.t(`và ${names.length - 5} thiết bị khác`, `and ${names.length - 5} more`)}` : names.join(', ');
    this.alert(`anomaly-offline-${gone.map((x) => x.key).join(',')}`, gone.length > 1 ? this.t(`${gone.length} thiết bị mất kết nối`, `${gone.length} devices offline`) : `${names[0]} ${this.t('mất kết nối', 'offline')}`, `${list}: ${this.t('mất kết nối 10 phút, bình thường luôn nối. Kiểm tra nguồn và Wi-Fi của nó.', 'offline for 10 minutes, usually online.')}`);
  }

  private alert(id: string, title: string, detail: string): void {
    this.d.log(`[anomaly] ${title}: ${detail}`);
    // the contract caps a scene id at 64; device keys have no length cap (ID_PATTERN)
    this.d.notify({ scene: 'alert', ttl: 300, level: 'medium', status: this.t('Số đo khác thường', 'Unusual reading'), id: id.slice(0, 64), data: { title: title.slice(0, 60), ref: this.t('vega · cảm biến', 'vega · sensors'), error: detail.slice(0, 300), note: this.t('So với mức thường ngày của chính nó, không phải một ngưỡng cố định.', 'Compared with the usual level of the last hours, not a fixed limit.') } }, title.slice(0, 80));
  }
}
