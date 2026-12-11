/**
 * Home or away (M16, brief 0022). The phone decides: OwnTracks (locate.ts) and the Pi 3's Bluetooth scanner
 * (`vega/home/ble/state`). Room sensors (radar, Zigbee motion) can only say someone is home: an empty bedroom is not an empty
 * house. Home at once when any of them says so; away only after the phones have agreed for 10 minutes. The result is
 * `vega/system/presence`, which phone alerts and the sound events of M13 follow.
 */
import type { Registry } from './registry';

/** The Pi 3 scanner's device (0024): `vega/home/ble/state` {v, ts, presence}. */
export const BLE_KEY = 'home/ble';
export const AWAY_AFTER = 10 * 60_000;
/** A source silent this long is unknown: the BLE scanner publishes every 30 s, a motion sensor goes quiet when clear. */
const STALE = 10 * 60_000;

export interface Sources {
  phones: boolean[];
  rooms: boolean[];
}

/**
 * What each source says now; unknown and stale ones are left out. The phone's last position (`locatorTs`: when it was taken)
 * is kept however old, since OwnTracks goes quiet while the phone sits still at home, but it gives way to a fresh BLE reading.
 */
export function presenceSources(registry: Registry, locatorHome: boolean | null, now: number, locatorTs: number | null = null): Sources {
  const out: Sources = { phones: [], rooms: [] };
  let bleFresh = false;
  for (const d of registry.all()) {
    // shortcut: freshness is when the message arrived, so a stale retained BLE state counts for 10 min after a restart
    if (d.presence === undefined || !d.online || now - d.updated > STALE) continue;
    (d.key === BLE_KEY ? out.phones : out.rooms).push(d.presence);
    bleFresh ||= d.key === BLE_KEY;
  }
  if (locatorHome !== null && !(bleFresh && locatorTs !== null && now - locatorTs > STALE)) out.phones.unshift(locatorHome);
  return out;
}

export interface PresenceDeps {
  sources(): Sources;
  /** Publishes vega/system/presence (retained). */
  publish(home: boolean): void;
  log(msg: string): void;
  now?: () => number;
}

export class Presence {
  home: boolean | null = null;
  private awaySince: number | null = null;

  constructor(private readonly d: PresenceDeps) {}

  /** On every change of a source, and every 30 s for the away countdown. */
  check(): void {
    const s = this.d.sources();
    if (s.phones.includes(true) || s.rooms.includes(true)) {
      this.awaySince = null;
      return this.set(true);
    }
    if (!s.phones.length) return void (this.awaySince = null); // nothing knows where the phone is: keep what we had
    const now = (this.d.now ?? Date.now)();
    this.awaySince ??= now;
    if (now - this.awaySince >= AWAY_AFTER) this.set(false);
  }

  /**
   * At start, the state this brain published before it restarted (retained `vega/system/presence`), so a crash, deploy or
   * power cut while the owner is away does not turn the door alarm guard off for 10 minutes (finding 48). Only while
   * nothing is known yet: the sources still decide from the next check on.
   */
  restore(home: boolean): void {
    if (this.home === null) this.set(home);
  }

  /** Re-sends the current state (after the broker reconnects). */
  republish(): void {
    if (this.home !== null) this.d.publish(this.home);
  }

  private set(home: boolean): void {
    if (home === this.home) return;
    this.home = home;
    this.d.log(`[presence] owner ${home ? 'home' : 'away'}`);
    this.d.publish(home);
  }
}
