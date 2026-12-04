/**
 * Weather-aware watering (M20, brief 0026): an outdoor plant waterer skips its automatic watering while the chance of rain
 * in the next 12 hours is 70 % or more. The brain renews a 1-hour pause (`hold_h`, contract v14) every 30 minutes, so the
 * pause ends on its own within the hour once the forecast clears, or if the brain stops. Indoor plants are never paused;
 * asking for water always works; the firmware's own caps (30 s a run, 120 s a day) stay.
 */
import type { Registry } from './registry';
import { plants } from './registry';
import type { Weather } from './weather';

export const RAIN_SKIP_PCT = 70;
export const CHECK_MS = 30 * 60_000;

export interface WateringDeps {
  registry: Registry;
  outdoor: readonly string[];
  weather: (() => Promise<Weather>) | null;
  hold(room: string, id: string, hours: number): void;
  log(msg: string): void;
  now?: () => number;
}

export class Watering {
  private last = -Infinity;
  private paused = new Set<string>();

  constructor(private readonly d: WateringDeps) {}

  /** Call on the brain's tick; checks the forecast at most every 30 minutes. */
  async tick(): Promise<void> {
    const now = (this.d.now ?? Date.now)();
    if (!this.d.weather || now - this.last < CHECK_MS) return;
    const out = plants(this.d.registry).filter((p) => this.d.outdoor.includes(p.key) && p.online);
    if (!out.length) return;
    this.last = now;
    let rain: number;
    try {
      rain = (await this.d.weather()).rain12hPct;
    } catch (e) {
      return this.d.log(`[water] no forecast, automatic watering left alone: ${(e as Error).message}`);
    }
    for (const p of out) {
      const soil = p.soilPct !== undefined ? `soil ${Math.round(p.soilPct)}%` : 'no soil reading';
      if (rain >= RAIN_SKIP_PCT) {
        this.d.hold(p.room, p.id, 1);
        if (!this.paused.has(p.key)) this.d.log(`[water] ${p.key}: automatic watering paused, rain ${rain}% in the next 12 h (${soil})`);
        this.paused.add(p.key);
      } else if (this.paused.delete(p.key)) {
        this.d.log(`[water] ${p.key}: rain ${rain}% in the next 12 h, automatic watering back on (${soil})`);
      }
    }
  }
}
