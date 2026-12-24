/**
 * Health of the Pi (M8, brief 0013 B5–B6): containers (vega/system/health from infra/pi/health.sh), free disk, SoC
 * temperature, age of the last backup (vega/system/backup from infra/pi/backup.sh). Each problem raises one Alert when it
 * starts and is logged when it clears; `/status` and the Console list what is wrong now. The brain never touches Docker.
 */
import { statfsSync } from 'node:fs';
import { basename } from 'node:path';
import { backupState, systemHealth, watchBeat } from '@vega/contract';
import type { BackupState, SystemHealth, WatchBeat } from '@vega/contract';
import type { SceneOut } from './bus';
import type { Unsaved } from './disk';
import { Rearm } from './rearm';
import { clip } from './text';

const MIN = 60_000;
const RESTART_WINDOW = 10 * MIN;
const RESTARTS_MAX = 3;
const HOT_C = 80;
const HOT_FOR = 2 * MIN;
const DISK_MIN_PCT = 10;
/** health.sh publishes every minute: silence this long means it (or its timer) stopped. */
const HEALTH_STALE = 5 * MIN;
/** The Pi 3 watchdog beats every minute (brief 0014 P4). */
const WATCH_STALE = 5 * MIN;
/** brain.db has not taken a write for this long: no longer a slow SD card (the worst stall seen was 68 s). */
const UNSAVED_MAX = 5 * MIN;
/** An open problem rings again once a day at this local hour until it is fixed (stability review P0 #3: "Pi 3 watchdog
 * silent" sat unseen for 10 days), if it has been open this long: one that started at 08:50 already rang. */
const DAILY_HOUR = 9;
const DAILY_MIN_AGE = 3 * 60 * MIN;
/** `vcgencmd get_throttled` bits 0 (under-voltage now) and 16 (under-voltage since boot). */
const UNDER_VOLTAGE = 0x1 | 0x10000;

export interface Problem {
  key: string;
  title: string;
  detail: string;
}

export interface HealthDeps {
  backupMaxH: number;
  /** Shows the Alert (held during Focus). */
  notify(scene: SceneOut, label: string): void;
  log(msg: string): void;
  /** Free space of the disk that holds the database, 0–100; null when unknown. */
  diskFreePct(): number | null;
  /** The last failure of phone alerts (M10), null when fine or off. */
  phoneError?: () => string | null;
  /** The open problems for the screens (retained `health` event, v27), when the list changes. */
  publish?: (problems: { key: string; title: string }[]) => void;
  /** Where a corrupt brain.db was moved at start, null when it opened fine. */
  dbCorrupt?: () => string | null;
  /** What quick_check found in the brain.db the brain runs on, null when ok (finding 109). */
  dbDamaged?: () => string | null;
  /** Writes brain.db has not taken yet (disk.ts), null when all is saved. */
  dbUnsaved?: () => Unsaved | null;
  now?: () => number;
}

/** Free space of the file system holding `path`, in percent. */
export function diskFreeOf(path: string): number | null {
  try {
    const s = statfsSync(path);
    return s.blocks > 0 ? Math.round((s.bavail / s.blocks) * 1000) / 10 : null;
  } catch {
    return null;
  }
}

export class HealthWatch {
  private health: { at: number; msg: SystemHealth } | null = null;
  private backup: BackupState | null = null;
  private restarts = new Map<string, { at: number; n: number }[]>();
  private hotSince: number | null = null;
  private tempC: number | null = null;
  /** Time of the watchdog's last beat (its own `ts`: a retained beat can be old); null = no Pi 3 watchdog installed. */
  private watchAt: number | null = null;
  /** The Pi 3's own health from that beat (v20); fields a v9 watchdog does not send stay undefined. */
  private watchBeat: WatchBeat | null = null;
  private active = new Map<string, Problem>();
  /** When each open problem started (by key). */
  private since = new Map<string, number>();
  /** The local day of the last 09:00 reminder round, so it runs once a day. */
  private dailyDay: string | null = null;
  /** The last list sent to `publish`, as JSON; null = send at the next check. */
  private published: string | null = null;
  private readonly rearm = new Rearm();
  private readonly startedAt: number;

  constructor(private readonly d: HealthDeps) {
    this.startedAt = this.now();
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  /** `vega/system/health`. Returns false for a payload outside the contract. */
  onHealth(payload: string): boolean {
    const r = systemHealth.safeParse(parse(payload));
    if (!r.success) return false;
    const at = this.now();
    this.health = { at, msg: r.data };
    for (const s of r.data.services) {
      const h = (this.restarts.get(s.name) ?? []).filter((x) => at - x.at <= RESTART_WINDOW);
      h.push({ at, n: s.restarts });
      this.restarts.set(s.name, h);
    }
    return true;
  }

  /** `vega/system/backup`. */
  onBackup(payload: string): boolean {
    const r = backupState.safeParse(parse(payload));
    if (r.success) this.backup = r.data;
    return r.success;
  }

  /** `vega/system/watch`: the Pi 3 watchdog is alive. */
  onWatch(payload: string): boolean {
    const r = watchBeat.safeParse(parse(payload));
    if (r.success) {
      this.watchAt = Date.parse(r.data.ts);
      this.watchBeat = r.data;
    }
    return r.success;
  }

  /** The SoC temperature from the brain's own Pi stats (every 30 s). */
  onTemp(tempC: number | null): void {
    this.tempC = tempC;
    if (tempC === null || tempC < HOT_C) this.hotSince = null;
    else this.hotSince ??= this.now();
  }

  /** What is wrong right now. */
  problems(): Problem[] {
    const now = this.now();
    const out: Problem[] = [];
    const h = this.health;
    if (!h) {
      if (now - this.startedAt > HEALTH_STALE) out.push({ key: 'health-stale', title: 'health check silent', detail: 'No report from infra/pi/health.sh: is its systemd timer running?' });
    } else if (now - h.at > HEALTH_STALE) {
      out.push({ key: 'health-stale', title: 'health check silent', detail: `Last report from health.sh ${ago(now - h.at)} ago.` });
    } else {
      for (const s of h.msg.services) {
        if (s.health === 'unhealthy' || !['running', 'restarting'].includes(s.state)) out.push({ key: `svc-${s.name}`, title: `${s.name} down`, detail: `${s.name} is ${s.health === 'unhealthy' ? 'unhealthy' : s.state}.` });
        const hist = this.restarts.get(s.name) ?? [];
        const n = hist.length > 1 ? hist[hist.length - 1]!.n - hist[0]!.n : 0;
        if (n >= RESTARTS_MAX) out.push({ key: `restart-${s.name}`, title: `${s.name} keeps restarting`, detail: `${s.name} restarted ${n} times in 10 minutes.` });
      }
    }
    const disk = this.d.diskFreePct();
    if (disk !== null && disk < DISK_MIN_PCT) out.push({ key: 'disk', title: 'disk almost full', detail: `${disk}% free on the Pi's disk.` });
    if (this.hotSince !== null && now - this.hotSince >= HOT_FOR) out.push({ key: 'hot', title: 'Pi too hot', detail: `The Pi has been at ${Math.round(this.tempC ?? HOT_C)} °C for ${ago(now - this.hotSince)}. Check its fan and airflow.` });
    if (this.watchAt !== null && now - this.watchAt > WATCH_STALE) out.push({ key: 'watch', title: 'Pi 3 watchdog silent', detail: `No heartbeat from the Pi 3 for ${ago(now - this.watchAt)}: nothing would tell your phone if this Pi went down.` });
    else if (this.watchBeat?.throttled !== undefined && this.watchBeat.throttled & UNDER_VOLTAGE)
      out.push({ key: 'watch-power', title: 'Pi 3 under-voltage', detail: `The Pi 3 ${this.watchBeat.throttled & 1 ? 'is short of power now' : 'was short of power since it booted'} (throttled=0x${this.watchBeat.throttled.toString(16)}). Give it a 5 V / 2.5 A supply: on too little power it drops off Wi-Fi.` });
    const moved = this.d.dbCorrupt?.() ?? null;
    if (moved) out.push({ key: 'db-corrupt', title: 'brain.db was corrupt', detail: `The brain runs on an empty database; the broken one is kept as ${basename(moved)}. Nightly backups stop until a restore, so the good ones are kept: setup.sh --restore.` });
    const damaged = this.d.dbDamaged?.() ?? null;
    if (damaged) out.push({ key: 'db-damaged', title: 'brain.db is corrupt', detail: `quick_check at start: ${damaged}. The brain still runs on it, but some reads and saves fail, and nightly backups stop so the good ones are kept: run setup.sh --restore.` });
    const unsaved = this.d.dbUnsaved?.() ?? null;
    if (unsaved && unsaved.ms > UNSAVED_MAX) out.push({ key: 'db-unsaved', title: 'brain.db is not being saved', detail: `The disk has taken no change for ${ago(unsaved.ms)}${unsaved.error ? ` (${clip(unsaved.error, 80)})` : ''}: ${unsaved.writes} are only in memory and a restart loses them. Check the SD card and its free space before you restart anything.` });
    const phoneErr = this.d.phoneError?.() ?? null;
    if (phoneErr) out.push({ key: 'phone', title: 'Telegram alerts failing', detail: `Telegram refused or did not answer (${phoneErr}).` });
    const maxMs = this.d.backupMaxH * 60 * MIN;
    const b = this.backup;
    if (!b) {
      if (now - this.startedAt > maxMs) out.push({ key: 'backup', title: 'no backup', detail: `No backup reported in ${this.d.backupMaxH} h: is the vega-backup timer installed (setup.sh)?` });
    } else if (!b.ok) {
      out.push({ key: 'backup', title: 'backup failed', detail: `The last backup failed${b.error ? `: ${b.error}` : ''}.` });
    } else if (now - Date.parse(b.ts) > maxMs) {
      out.push({ key: 'backup', title: 'backup too old', detail: `Last backup ${ago(now - Date.parse(b.ts))} ago.` });
    }
    // the backup itself worked, but the copy off the Pi did not: the only copy is on the SD card
    if (b?.ok && b.error) out.push({ key: 'backup-offsite', title: 'offsite backup failing', detail: `The backup stayed on the Pi only: ${b.error}.` });
    return out;
  }

  /**
   * Compares with the last check: one Alert per new problem (not again until it has been clear 15 minutes), a log line per
   * cleared one, and once a day at 09:00 the Alert again for each problem still open.
   */
  check(): void {
    const now = this.problems();
    const at = this.now();
    const local = new Date(at);
    const daily = local.getHours() >= DAILY_HOUR && this.dailyDay !== local.toDateString();
    if (daily) this.dailyDay = local.toDateString();
    for (const p of now) {
      const was = this.active.get(p.key);
      if (was?.title === p.title) {
        const open = at - (this.since.get(p.key) ?? at);
        if (daily && open >= DAILY_MIN_AGE) {
          this.d.log(`[health] still open after ${ago(open)}: ${p.title}`);
          this.alert(p, `Still not fixed after ${ago(open)}. ${p.detail}`);
        }
        continue;
      }
      this.since.set(p.key, at);
      // same key, new problem ("backup too old" → "backup failed", finding 51b): the old one ends, the new one is new
      if (was) {
        this.rearm.ended(`${p.key}:${was.title}`, at);
        this.d.log(`[health] cleared: ${was.title}`);
      }
      const alert = this.rearm.starts(`${p.key}:${p.title}`, at); // one key covers several problems (backup: failed / too old)
      this.d.log(`[health] ${p.title}: ${p.detail}${alert ? '' : ' (back within 15 min of clearing: no new alert)'}`);
      if (alert) this.alert(p, p.detail);
    }
    for (const key of this.active.keys())
      if (!now.some((p) => p.key === key)) {
        this.rearm.ended(`${key}:${this.active.get(key)!.title}`, at);
        this.d.log(`[health] cleared: ${this.active.get(key)!.title}`);
      }
    this.active = new Map(now.map((p) => [p.key, p]));
    for (const key of [...this.since.keys()]) if (!this.active.has(key)) this.since.delete(key);
    const list = now.map((p) => ({ key: p.key.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 60), title: p.title.slice(0, 60) })).slice(0, 20);
    const json = JSON.stringify(list);
    if (this.d.publish && json !== this.published) {
      this.published = json;
      this.d.publish(list);
    }
  }

  /** The broker may have lost the retained `health` event: send it again at the next check. */
  republish(): void {
    this.published = null;
  }

  /** The Alert for `p` (ids `health-…` ring on the phone, phone.ts). */
  private alert(p: Problem, detail: string): void {
    this.d.notify(
      { scene: 'alert', ttl: 300, level: 'high', status: 'System health', id: `health-${p.key}`, data: { title: p.title.slice(0, 60), ref: 'vega · pi', error: detail.slice(0, 300), note: 'Say "/status" for the whole picture, or open the admin page (/admin).' } },
      `Health: ${p.title}`.slice(0, 80),
    );
  }

  /** For the Console: the latest reports as they came, plus the problems. */
  snapshot(): { services: SystemHealth['services'] | null; reportedAt: number | null; backup: BackupState | null; diskFreePct: number | null; watchAt: number | null; watch: { tempC: number | null; memPct: number | null; throttled: number | null } | null; problems: Problem[] } {
    const w = this.watchBeat;
    return {
      services: this.health?.msg.services ?? null,
      reportedAt: this.health?.at ?? null,
      backup: this.backup,
      diskFreePct: this.d.diskFreePct(),
      watchAt: this.watchAt,
      watch: w && { tempC: w.temp_c ?? null, memPct: w.mem_pct ?? null, throttled: w.throttled ?? null },
      problems: this.problems(),
    };
  }

  /** One line for `/status`. */
  summary(): string {
    const parts: string[] = [];
    const s = this.health?.msg.services;
    if (s) parts.push(`services ${s.filter((x) => x.state === 'running' && x.health !== 'unhealthy').length}/${s.length} ok`);
    const disk = this.d.diskFreePct();
    if (disk !== null) parts.push(`disk ${Math.round(disk)}% free`);
    const b = this.backup;
    parts.push(!b ? 'backup: none yet' : !b.ok ? 'backup: failed' : `backup ${ago(this.now() - Date.parse(b.ts))} ago${b.offsite ? '' : ' (on the Pi only)'}`);
    if (this.watchAt !== null) parts.push(this.now() - this.watchAt > WATCH_STALE ? 'watchdog silent' : 'watchdog ok');
    const p = this.problems();
    if (p.length) parts.push(`problems: ${p.map((x) => x.title).join(', ')}`);
    return parts.join(' · ');
  }
}

function parse(payload: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    return undefined;
  }
}

export function ago(ms: number): string {
  const m = Math.max(0, Math.round(ms / MIN));
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} d`;
}
