/**
 * Health of the Pi (M8, brief 0013 B5–B6): containers (vega/system/health from infra/pi/health.sh), free disk, SoC
 * temperature, age of the last backup (vega/system/backup from infra/pi/backup.sh). Each problem raises one Alert when it
 * starts and is logged when it clears; `/status` and the Console list what is wrong now. The brain never touches Docker.
 */
import { statfsSync } from 'node:fs';
import { basename } from 'node:path';
import { LEVELS, backupState, systemHealth, watchBeat } from '@vega/contract';
import type { BackupState, Level, SystemHealth, WatchBeat } from '@vega/contract';
import { L } from './assistant';
import type { Lang } from './assistant';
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
/** Data is being lost or the Pi is about to stop: do something now. Everything else can wait for a look. */
const URGENT = new Set(['hot', 'db-corrupt', 'db-damaged', 'db-unsaved']);
/** Known for a day: one level lower, so what is new stands out. */
const OLD = 24 * 60 * MIN;
/** `vcgencmd get_throttled` bits 0 (under-voltage now) and 16 (under-voltage since boot). */
const UNDER_VOLTAGE = 0x1 | 0x10000;

export interface Problem {
  key: string;
  title: string;
  detail: string;
  /** How urgent, as the `level` of its `alert` scene. */
  level: Level;
  /** When it began, ms; for some only since when the brain has seen it. */
  since: number;
}

export interface HealthDeps {
  backupMaxH: number;
  /** The language of the titles and details (default English). */
  lang?: Lang;
  /** Shows the Alert (held during Focus unless urgent); one of level `normal` is an old problem said again. */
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

  /** What is wrong right now, in the owner's words: `detail` ends with what to do. */
  problems(): Problem[] {
    const now = this.now();
    const t = (vi: string, en: string) => L(this.d.lang ?? 'en', vi, en);
    const took = (ms: number) => ago(ms, this.d.lang);
    const out: Problem[] = [];
    /** `since`: when it began, where that is known; else when a check first saw it. */
    const add = (key: string, title: string, detail: string, since = this.since.get(key) ?? now) => {
      const old = now - since >= OLD;
      out.push({ key, title, detail, since, level: URGENT.has(key) ? (old ? 'medium' : 'high') : old ? 'normal' : 'medium' });
    };
    const h = this.health;
    if (!h) {
      if (now - this.startedAt > HEALTH_STALE) add('health-stale', t('Kiểm tra sức khoẻ im lặng', 'health check silent'), t('Không có báo cáo từ infra/pi/health.sh: timer systemd của nó còn chạy không?', 'No report from infra/pi/health.sh: is its systemd timer running?'), this.startedAt);
    } else if (now - h.at > HEALTH_STALE) {
      add('health-stale', t('Kiểm tra sức khoẻ im lặng', 'health check silent'), t(`Báo cáo cuối từ health.sh cách đây ${took(now - h.at)}: timer systemd của nó còn chạy không?`, `Last report from health.sh ${took(now - h.at)} ago.`), h.at);
    } else {
      for (const s of h.msg.services) {
        if (s.health === 'unhealthy' || !['running', 'restarting'].includes(s.state)) add(`svc-${s.name}`, t(`${s.name} ngừng chạy`, `${s.name} down`), t(`Dịch vụ ${s.name} ${s.health === 'unhealthy' ? 'không khoẻ' : `đang ở trạng thái "${s.state}"`}. Xem Cài đặt › Hệ thống.`, `${s.name} is ${s.health === 'unhealthy' ? 'unhealthy' : s.state}.`));
        const hist = this.restarts.get(s.name) ?? [];
        const n = hist.length > 1 ? hist[hist.length - 1]!.n - hist[0]!.n : 0;
        if (n >= RESTARTS_MAX) add(`restart-${s.name}`, t(`${s.name} khởi động lại liên tục`, `${s.name} keeps restarting`), t(`${s.name} khởi động lại ${n} lần trong 10 phút. Xem Cài đặt › Hệ thống.`, `${s.name} restarted ${n} times in 10 minutes.`));
      }
    }
    const disk = this.d.diskFreePct();
    if (disk !== null && disk < DISK_MIN_PCT) add('disk', t('Ổ đĩa Pi sắp đầy', 'disk almost full'), t(`Ổ đĩa của Pi còn ${String(disk).replace('.', ',')}% trống. Dọn bớt file cũ trên Pi.`, `${disk}% free on the Pi's disk.`));
    if (this.hotSince !== null && now - this.hotSince >= HOT_FOR) add('hot', t('Pi quá nóng', 'Pi too hot'), t(`Pi ở ${Math.round(this.tempC ?? HOT_C)} °C suốt ${took(now - this.hotSince)}. Kiểm tra quạt và chỗ thoáng gió.`, `The Pi has been at ${Math.round(this.tempC ?? HOT_C)} °C for ${took(now - this.hotSince)}. Check its fan and airflow.`), this.hotSince);
    if (this.watchAt !== null && now - this.watchAt > WATCH_STALE)
      add('watch', t('Pi 3 im lặng', 'Pi 3 watchdog silent'), t(`Lần cuối em thấy Pi 3 là ${seen(this.watchAt)}: nếu Pi này sập sẽ không có gì báo về điện thoại. Kiểm tra nguồn và Wi-Fi của Pi 3.`, `The Pi 3 was last seen at ${seen(this.watchAt)}: nothing would tell your phone if this Pi went down.`), this.watchAt);
    else if (this.watchBeat?.throttled !== undefined && this.watchBeat.throttled & UNDER_VOLTAGE)
      add('watch-power', t('Pi 3 thiếu điện', 'Pi 3 under-voltage'), t(`Pi 3 ${this.watchBeat.throttled & 1 ? 'đang thiếu điện' : 'có lúc thiếu điện từ khi khởi động'}. Dùng nguồn 5 V / 2,5 A: thiếu điện nó hay rớt Wi-Fi.`, `The Pi 3 ${this.watchBeat.throttled & 1 ? 'is short of power now' : 'was short of power since it booted'} (throttled=0x${this.watchBeat.throttled.toString(16)}). Give it a 5 V / 2.5 A supply: on too little power it drops off Wi-Fi.`));
    const moved = this.d.dbCorrupt?.() ?? null;
    if (moved) add('db-corrupt', t('brain.db từng bị hỏng', 'brain.db was corrupt'), t(`Em đang chạy trên cơ sở dữ liệu trống, bản hỏng được giữ lại là ${basename(moved)}. Sao lưu hằng đêm dừng để giữ các bản tốt, tới khi sếp khôi phục: setup.sh --restore.`, `The brain runs on an empty database; the broken one is kept as ${basename(moved)}. Nightly backups stop until a restore, so the good ones are kept: setup.sh --restore.`));
    const damaged = this.d.dbDamaged?.() ?? null;
    if (damaged) add('db-damaged', t('brain.db bị hỏng', 'brain.db is corrupt'), t(`Em vẫn chạy nhưng một số lần đọc, ghi bị lỗi, và sao lưu hằng đêm dừng để giữ các bản tốt: chạy setup.sh --restore. (${clip(damaged, 80)})`, `quick_check at start: ${damaged}. The brain still runs on it, but some reads and saves fail, and nightly backups stop so the good ones are kept: run setup.sh --restore.`));
    const unsaved = this.d.dbUnsaved?.() ?? null;
    if (unsaved && unsaved.ms > UNSAVED_MAX)
      add('db-unsaved', t('brain.db không lưu được', 'brain.db is not being saved'), t(`Ổ đĩa không nhận thay đổi nào suốt ${took(unsaved.ms)}${unsaved.error ? ` (${clip(unsaved.error, 80)})` : ''}: ${unsaved.writes} thay đổi chỉ nằm trong bộ nhớ, khởi động lại là mất. Kiểm tra thẻ SD và chỗ trống trước khi khởi động lại bất cứ thứ gì.`, `The disk has taken no change for ${took(unsaved.ms)}${unsaved.error ? ` (${clip(unsaved.error, 80)})` : ''}: ${unsaved.writes} are only in memory and a restart loses them. Check the SD card and its free space before you restart anything.`), now - unsaved.ms);
    const phoneErr = this.d.phoneError?.() ?? null;
    if (phoneErr) add('phone', t('Cảnh báo Telegram đang lỗi', 'Telegram alerts failing'), t(`Telegram từ chối hoặc không trả lời (${phoneErr}).`, `Telegram refused or did not answer (${phoneErr}).`));
    const maxMs = this.d.backupMaxH * 60 * MIN;
    const b = this.backup;
    if (!b) {
      if (now - this.startedAt > maxMs) add('backup', t('Chưa có bản sao lưu', 'no backup'), t(`Không thấy bản sao lưu nào trong ${this.d.backupMaxH} giờ: timer vega-backup đã cài chưa (setup.sh)?`, `No backup reported in ${this.d.backupMaxH} h: is the vega-backup timer installed (setup.sh)?`), this.startedAt + maxMs);
    } else if (!b.ok) {
      add('backup', t('Sao lưu lỗi', 'backup failed'), t(`Lần sao lưu cuối bị lỗi${b.error ? `: ${b.error}` : ''}.`, `The last backup failed${b.error ? `: ${b.error}` : ''}.`));
    } else if (now - Date.parse(b.ts) > maxMs) {
      add('backup', t('Bản sao lưu quá cũ', 'backup too old'), t(`Lần sao lưu cuối cách đây ${took(now - Date.parse(b.ts))}.`, `Last backup ${took(now - Date.parse(b.ts))} ago.`), Date.parse(b.ts) + maxMs);
    }
    // the backup itself worked, but the copy off the Pi did not: the only copy is on the SD card
    if (b?.ok && b.error) add('backup-offsite', t('Sao lưu ra ngoài Pi đang lỗi', 'offsite backup failing'), t(`Bản sao lưu chỉ nằm trên Pi: ${b.error}.`, `The backup stayed on the Pi only: ${b.error}.`));
    return out.sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level)); // the most urgent first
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
          this.alert(p, p.key === 'watch' ? p.detail : L(this.d.lang ?? 'en', `Đã ${ago(at - p.since, 'vi')} chưa xử lý. ${p.detail}`, `Still not fixed after ${ago(at - p.since)}. ${p.detail}`));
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

  /** The Alert for `p` (ids `health-…` always reach the phone, phone.ts). */
  private alert(p: Problem, detail: string): void {
    const lang = this.d.lang ?? 'en';
    this.d.notify(
      { scene: 'alert', ttl: 300, level: p.level, status: L(lang, 'Sức khoẻ hệ thống', 'System health'), id: `health-${p.key}`, data: { title: p.title.slice(0, 60), ref: 'vega · pi', error: detail.slice(0, 300), note: L(lang, 'Mở Hệ thống trong app VEGAS để xem mọi phần.', 'Open Hệ thống in the VEGAS app for every part.') } },
      `${L(lang, 'Hệ thống', 'Health')}: ${p.title}`.slice(0, 80),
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

/** "18:16 14/12". The Pi 3's silence is told as a date, never as a number of days: this Pi may have been off itself for some
 * of them (14–17/12/2026: "11 days" for a Pi 3 that was gone for 8). */
const seen = (at: number) => new Date(at).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit' }) + ` ${new Date(at).getDate()}/${new Date(at).getMonth() + 1}`;

export function ago(ms: number, lang: Lang = 'en'): string {
  const m = Math.max(0, Math.round(ms / MIN));
  if (m < 60) return `${m} ${L(lang, 'phút', 'min')}`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} ${L(lang, 'giờ', 'h')}` : `${Math.round(h / 24)} ${L(lang, 'ngày', 'd')}`;
}
