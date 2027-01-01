/**
 * The personal assistant (Brief 0006): calendar, mail and weather kept fresh in the background, the morning
 * briefing, reminders and Focus. Everything VEGA shows on its own goes through `notify`, which holds it during Focus.
 */
import type { PcPanelBody } from '@vega/contract';
import type { Bus, SceneOut } from './bus';
import type { Config } from './config';
import type { CiWatcher } from './github';
import { GoogleError } from './google';
import type { CalEvent, GoogleApi, Mail } from './google';
import { dayPanel, remindPanel, timersPanel } from './panels';
import type { Shown } from './panels';
import { cap, roomLabel } from './registry';
import type { Registry } from './registry';
import { repeatText, timerEnd, timerName } from './remind';
import { endSession, runningFocus, saveFocus } from './sessions';
import type { SavedFocus } from './sessions';
import { dayOf } from './store';
import type { Reminder, Store } from './store';
import { clip, fold } from './text';
import { surviving } from './survive';
import { atDay, briefingParts, classesOn, greetedToday, saveRain, takeClassReminder, takeEveningMessage } from './study';
import { weatherText } from './weather';
import type { Weather } from './weather';
import type { Place } from './places';

export type Lang = 'vi' | 'en';
export const L = (lang: Lang, vi: string, en: string) => (lang === 'vi' ? vi : en);
/** A figure in a sentence: Vietnamese writes 1,5 where English writes 1.5. */
export const num = (lang: Lang, n: number | string) => (lang === 'vi' ? String(n).replace('.', ',') : String(n));
/** The owner's wish for every AI reply that talks to them: VEGAS calls them "sếp" in Vietnamese. */
export const VI_ADDRESS = 'In Vietnamese, address the owner as "sếp" and refer to yourself as "em"; never call the owner "bạn" or "anh", even when they call themselves "anh", "tôi" or "mình".';
/** Vietnamese if the text has Vietnamese letters, otherwise the fallback. */
export const langOf = (text: string, fallback: Lang): Lang => (/[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i.test(text) ? 'vi' : fallback);

const MIN = 60_000;
const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const startOfDay = (ms: number, plusDays = 0) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + plusDays).getTime();
};
/** Waits for `p`, not longer than `ms`: it goes on by itself then. */
export async function within(ms: number, p: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([p, new Promise((r) => (timer = setTimeout(r, ms)))]);
  clearTimeout(timer);
}
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** "" today, " ngày mai" / " tomorrow", else " 29/11/2026". */
const dayWord = (at: number, now: number, lang: Lang) =>
  startOfDay(at) === startOfDay(now) ? '' : startOfDay(at) === startOfDay(now, 1) ? L(lang, ' ngày mai', ' tomorrow') : ` ${new Date(at).toLocaleDateString('en-GB')}`;

export interface AssistantDeps {
  bus: Bus;
  registry: Registry;
  store: Store;
  config: Config;
  ci?: CiWatcher | null;
  google?: GoogleApi | null;
  /** At home, or at `at`. */
  weather?: ((at?: { lat: number; lon: number }) => Promise<Weather>) | null;
  now?: () => number;
  log?: (msg: string) => void;
  /** setTimeout, replaceable in tests. */
  later?: (fn: () => void, ms: number) => void;
  /** Phone alerts (M10): sees everything VEGA shows on its own, Focus or not (Focus is about the desk). */
  push?: (scene: SceneOut, label: string) => void;
  /** The owner plays a game on the PC: what VEGAS says on its own waits until it is over. */
  gaming?: () => boolean;
  /** The PC is on but its AI is not running. */
  pcAiOff?: () => boolean;
  /** A panel over the programs on the PC (brief 0053); the agent knows whether the PC can show it. */
  panel?: (p: PcPanelBody) => void;
}

interface Held {
  scene: SceneOut;
  label: string;
  speech?: string;
  /** The reminder it is about: "nhắc lại" and "xong" mean this one once it is shown. */
  about?: Reminder;
}

const DAY_MS = 24 * 60 * MIN;
/** How late the evening message may be; a class reminder is never this late, the class has begun by then. */
const CATCH_UP_MS = 30 * 60_000;

/** The sentences that fit in `max` characters, in order; one that does not is left out whole. */
export const fit = (sentences: string[], max: number) => sentences.reduce((a, s) => (a.length + 1 + s.length <= max ? `${a} ${s}`.trim() : a), '');

export class Assistant {
  events: CalEvent[] = [];
  mail: Mail[] = [];
  weather: Weather | null = null;
  /** Last successful polls (0 = never). */
  calendarAt = 0;
  mailAt = 0;
  weatherAt = 0;
  private googleError = '';
  private nextKey = '';
  private focus: (SavedFocus & { held: Held[] }) | null = null;
  /** What came while the owner plays a game on the PC, for one short line after it: held back, or `told` although they may not have heard it. null when they do not play. */
  private played: { held: Held[]; told: string[] } | null = null;
  /** The reminder shown last, until it is snoozed or done. */
  private lastFired: Reminder | null = null;
  private sentTimers = '[]';
  private nextTimer: ReturnType<typeof setTimeout> | undefined;
  private briefedDay = '';
  /** The last tick; at the start CATCH_UP_MS ago, so a class reminder or evening message due during a restart still comes. */
  private lastTick: number;
  private timers: ReturnType<typeof setInterval>[] = [];
  private readonly now: () => number;
  private readonly log: (msg: string) => void;
  private readonly later: (fn: () => void, ms: number) => void;
  /** Its own timers write too (a reminder marked done): a full disk is logged, never an unhandled rejection (finding 108). */
  private readonly survive: (where: string, f: () => unknown) => void;

  constructor(private readonly deps: AssistantDeps) {
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? (() => {});
    this.survive = surviving(this.log);
    this.later = deps.later ?? ((fn, ms) => void setTimeout(fn, ms));
    this.lastTick = this.now() - CATCH_UP_MS;
    const f = runningFocus(deps.store);
    if (f && this.now() - f.until <= CATCH_UP_MS) this.focus = { ...f, held: [] }; // over meanwhile: the first tick says so
    else if (f) this.endStudy(f); // long over: kept without a word
    // started after today's briefing time: no catching up (G6)
    if (this.now() >= this.briefingTime(this.now())) this.briefedDay = new Date(this.now()).toDateString();
  }

  get googleOn(): boolean {
    return !!this.deps.google && !this.deps.google.auth.dead;
  }

  start(): void {
    const every = (ms: number, where: string, fn: () => unknown) => {
      this.survive(where, fn);
      this.timers.push(setInterval(() => this.survive(where, fn), ms));
    };
    const focus = this.focusScene();
    if (focus) this.deps.bus.scene(focus);
    every(15_000, 'reminders', () => this.tick());
    if (this.deps.google) {
      if (!this.deps.google.auth.hasLogin()) this.log('[google] not signed in: run "npm run google-login" to see calendar and mail');
      every(5 * MIN, 'calendar', () => this.pollCalendar());
      every(10 * MIN, 'mail', () => this.pollMail());
    }
    if (this.deps.weather) every(30 * MIN, 'weather', () => this.pollWeather());
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    clearTimeout(this.nextTimer);
    this.timers = [];
  }

  // --- background data ---

  async pollCalendar(): Promise<boolean> {
    const g = this.deps.google;
    if (!g || g.auth.dead || !g.auth.hasLogin()) return false;
    try {
      const now = this.now();
      this.events = await g.events(startOfDay(now), startOfDay(now, 2));
      this.calendarAt = now;
      this.googleError = '';
      this.publishNext();
      return true;
    } catch (e) {
      return this.googleFailed(e);
    }
  }

  async pollMail(): Promise<boolean> {
    const g = this.deps.google;
    if (!g || g.auth.dead || !g.auth.hasLogin()) return false;
    try {
      this.mail = await g.unread();
      this.mailAt = this.now();
      this.googleError = '';
      return true;
    } catch (e) {
      return this.googleFailed(e);
    }
  }

  private readonly elsewhere = new Map<string, { at: number; w: Weather }>();
  /** The weather of another place, half an hour old at most; null when it did not come in 5 s. */
  async weatherIn(place: Place): Promise<Weather | null> {
    const known = this.elsewhere.get(place.name);
    if (known && this.now() - known.at < 30 * MIN) return known.w;
    let w: Weather | null = null;
    const ask = this.deps.weather?.(place).then(
      (x) => void this.elsewhere.set(place.name, { at: this.now(), w: (w = x) }),
      (e: Error) => this.log(`[weather] ${e.message}`),
    );
    if (ask) await within(5000, ask);
    return w;
  }

  async pollWeather(): Promise<boolean> {
    if (!this.deps.weather) return false;
    try {
      this.weather = await this.deps.weather();
      this.weatherAt = this.now();
      saveRain(this.deps.store, this.weather.hours, this.weatherAt);
      this.deps.bus.weather(this.weather);
      return true;
    } catch (e) {
      this.log(`[weather] ${(e as Error).message}`);
      return false;
    }
  }

  /** Logs a Google problem once (not every poll); offline keeps the last data. */
  private googleFailed(e: unknown): false {
    const msg = e instanceof GoogleError ? e.message : `Google: ${(e as Error).message}`;
    if (msg !== this.googleError) this.log(`[google] ${msg}`);
    this.googleError = msg;
    return false;
  }

  /** The next timed event or class, whichever is sooner, for the screens. A week of classes: one called off gives way to the next, so no screen keeps it. */
  private publishNext(): void {
    const now = this.now();
    const event = this.events.find((e) => !e.allDay && e.start > now);
    let k: { start: number; title: string; location?: string | null } | undefined;
    for (let d = 0; d <= 7 && !k; d++) {
      const c = classesOn(this.deps.store, dayOf(atDay(now, d))).find((x) => !x.off && atDay(now, d) + x.start * MIN > now);
      if (c) k = { start: atDay(now, d) + c.start * MIN, title: c.subject, location: c.room };
    }
    const next = event && !(k && k.start < event.start) ? event : k;
    const key = next ? `${next.start}|${next.title}|${next.location ?? ''}` : '';
    if (!next || key === this.nextKey) return;
    this.nextKey = key;
    this.deps.bus.nextEvent(clip(next.title, 80), next.location ? clip(next.location, 80) : undefined, next.start);
  }

  // --- answers ---

  calendarText(day: 'today' | 'tomorrow' | 'next', lang: Lang): string {
    if (!this.deps.google) return L(lang, 'Chưa kết nối lịch Google: xem README, mục M4.', 'Google Calendar is not set up: see the README, section M4.');
    if (!this.calendarAt) return L(lang, 'Chưa đọc được lịch Google (chạy npm run google-login).', 'The calendar has not been read yet (run npm run google-login).');
    const now = this.now();
    const fmt = (e: CalEvent) => `${e.allDay ? L(lang, 'cả ngày', 'all day') : hhmm(e.start)} ${e.title}${e.location ? L(lang, ` ở ${clip(e.location, 60)}`, ` at ${clip(e.location, 60)}`) : ''}`;
    if (day === 'next') {
      const e = this.events.find((x) => !x.allDay && x.start > now);
      return e ? L(lang, `Tiếp theo sếp có: ${fmt(e)}.`, `Next: ${fmt(e)}.`) : L(lang, 'Không còn lịch nào tới hết ngày mai.', 'Nothing else until the end of tomorrow.');
    }
    const from = startOfDay(now, day === 'today' ? 0 : 1);
    const list = this.events.filter((e) => e.start >= from && e.start < startOfDay(from, 1));
    const when = day === 'today' ? L(lang, 'Hôm nay', 'Today') : L(lang, 'Ngày mai', 'Tomorrow');
    if (!list.length) return L(lang, `${when} lịch sếp trống ạ.`, `${when}: nothing on the calendar.`);
    return clip(`${when}: ${list.map(fmt).join('; ')}.`, 480);
  }

  mailText(lang: Lang): string {
    if (!this.deps.google) return L(lang, 'Chưa kết nối Gmail: xem README, mục M4.', 'Gmail is not set up: see the README, section M4.');
    if (!this.mailAt) return L(lang, 'Chưa đọc được Gmail (chạy npm run google-login).', 'Gmail has not been read yet (run npm run google-login).');
    if (!this.mail.length) return L(lang, 'Không có mail mới trong Hộp thư chính.', 'No new mail in your Primary inbox.');
    const list = this.mail.map((m) => `${m.from}: ${m.subject}`).join('; ');
    return clip(L(lang, `Sếp còn ${this.mail.length} mail chưa đọc. ${list}.`, `${plural(this.mail.length, 'unread email')}. ${list}.`), 480);
  }

  weatherSentence(lang: Lang): string {
    const w = this.weather;
    if (!w) return this.deps.weather ? L(lang, 'Chưa lấy được thời tiết.', 'No weather data yet.') : L(lang, 'Chưa đặt toạ độ thời tiết (WEATHER_LAT, WEATHER_LON).', 'Weather is not set up (WEATHER_LAT, WEATHER_LON).');
    const rain = w.rainPct >= 30 ? L(lang, `, khả năng mưa ${Math.round(w.rainPct)}%`, `, ${Math.round(w.rainPct)}% chance of rain`) : '';
    return L(
      lang,
      `Trời ${Math.round(w.tempC)} độ, ${weatherText(w.code, 'vi')}, hôm nay ${Math.round(w.minC)} đến ${Math.round(w.maxC)} độ${rain}.`,
      `${Math.round(w.tempC)}°C, ${weatherText(w.code, 'en')}, today ${Math.round(w.minC)} to ${Math.round(w.maxC)}°C${rain}.`,
    );
  }

  // --- calendar changes (M14, brief 0020): called only once the owner confirmed ---

  /**
   * A timed event of today or tomorrow whose title holds every word of `query`, the next one first. shortcut: only the
   * two days the cache holds; search Google instead if moving later events is ever needed.
   */
  findEvent(query: string): CalEvent | undefined {
    const words = fold(query).split(' ').filter(Boolean);
    const hits = this.events.filter((e) => !e.allDay && e.id && words.every((w) => fold(e.title).includes(w)));
    return hits.find((e) => e.start > this.now()) ?? hits[0];
  }

  addEvent(title: string, start: number, minutes: number, lang: Lang): Promise<{ ok: boolean; text: string }> {
    const day = dayWord(start, this.now(), lang);
    return this.changeCalendar((g) => g.addEvent(title, start, start + minutes * MIN), L(lang, `Đã thêm lịch "${title}" lúc ${hhmm(start)}${day}.`, `Added "${title}" at ${hhmm(start)}${day}.`), lang);
  }

  moveEvent(ev: CalEvent, to: number, lang: Lang): Promise<{ ok: boolean; text: string }> {
    return this.changeCalendar((g) => g.moveEvent(ev, to), L(lang, `Đã dời "${ev.title}" sang ${hhmm(to)}${dayWord(to, this.now(), lang)}.`, `Moved "${ev.title}" to ${hhmm(to)}${dayWord(to, this.now(), lang)}.`), lang);
  }

  private async changeCalendar(write: (g: GoogleApi) => Promise<void>, done: string, lang: Lang): Promise<{ ok: boolean; text: string }> {
    const g = this.deps.google;
    if (!g) return { ok: false, text: L(lang, 'Chưa kết nối lịch Google: xem README, mục M4.', 'Google Calendar is not set up: see the README, section M4.') };
    try {
      await write(g);
    } catch (e) {
      this.log(`[google] calendar change failed: ${(e as Error).message}`);
      // a token from before M14 has calendar.readonly only: Google answers 403
      if (e instanceof GoogleError && e.kind === 'auth') return { ok: false, text: L(lang, 'Google chưa cho sửa lịch: chạy lại npm run google-login và đồng ý quyền sửa lịch.', 'Google did not allow the change: run npm run google-login again and allow editing events.') };
      return { ok: false, text: L(lang, `Không sửa được lịch (${(e as Error).message}).`, `Could not change the calendar (${(e as Error).message}).`) };
    }
    await this.pollCalendar(); // the next-event row and the answers show the change at once
    return { ok: true, text: done };
  }

  // --- reminders ---

  addReminder(at: number, text: string, lang: Lang, daily = false, repeat: string | null = null, timer = false): string {
    const r = this.deps.store.addReminder(at, text, this.now(), daily, repeat, timer);
    if (repeat) {
      const first = new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'numeric' });
      const short = repeat[0] === 'm' && repeat.slice(1).split(',').some((d) => Number(d) > 28); // no 31st in April
      return L(lang, `Dạ, ${hhmm(at)} ${repeatText(r)} em nhắc sếp: ${text} (#${r.id}). Lần đầu là ngày ${first}.${short ? ' Tháng nào thiếu ngày đó thì em nhắc ngày cuối tháng.' : ''}`, `OK, at ${hhmm(at)} ${repeatText(r, false)}: ${text} (#${r.id}). The first is on ${first}.${short ? ' In a shorter month, its last day.' : ''}`);
    }
    if (daily) return L(lang, `Dạ, ${hhmm(at)} mỗi ngày em báo sếp: ${text} (#${r.id}).`, `OK, every day at ${hhmm(at)}: ${text} (#${r.id}).`);
    const day = dayWord(at, this.now(), lang);
    const end = timerEnd(text);
    return L(lang, end ? `Dạ, ${hhmm(at)}${day} em báo ${end} ạ (#${r.id}).` : `Dạ, ${hhmm(at)}${day} em nhắc sếp: ${text} (#${r.id}).`, `OK, I'll remind you at ${hhmm(at)}${day}: ${text} (#${r.id}).`);
  }

  remindersText(lang: Lang): string {
    const list = this.deps.store.pendingReminders();
    if (!list.length) return L(lang, 'Không có lời nhắc nào.', 'No reminders.');
    const today = startOfDay(this.now());
    const when = (at: number) => (startOfDay(at) === today ? hhmm(at) : `${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'numeric' })} ${hhmm(at)}`);
    return clip(list.map((r) => `#${r.id} ${repeatText(r) ? `${hhmm(r.at)} ${repeatText(r, lang === 'vi')}` : when(r.at)} ${r.text}`).join('; '), 480);
  }

  /** The same for a panel. */
  reminderRows(lang: Lang): { text: string; at: string; note?: string }[] {
    const today = startOfDay(this.now());
    return this.deps.store.pendingReminders().map((r) => {
      const note = repeatText(r) ? repeatText(r, lang === 'vi') : startOfDay(r.at) === today ? '' : new Date(r.at).toLocaleDateString(L(lang, 'vi-VN', 'en-GB'), { weekday: 'long', day: 'numeric', month: 'numeric' });
      return { text: r.text || '…', at: hhmm(r.at), ...(note && { note }) };
    });
  }

  cancelReminder(id: number, lang: Lang): string {
    const what = clip(this.deps.store.reminder(id)?.text ?? '', 100);
    return this.deps.store.cancelReminder(id) ? L(lang, timerEnd(what) ? `Em bỏ hẹn giờ ${timerName(what)} rồi ạ (#${id}).` : `Em bỏ lời nhắc rồi ạ: ${what} (#${id}).`, `Reminder #${id} cancelled: ${what}.`) : L(lang, `Không có lời nhắc #${id}.`, `There is no reminder #${id}.`);
  }

  /**
   * The reminder that was shown last goes back in the queue, for 10 minutes unless said otherwise. `id`: the one on the panel
   * whose button was pressed, also after a restart; that answer has not the reminder's words, they stand on the panel.
   */
  snooze(lang: Lang, minutes = 10, id?: number): string {
    const kept = id === undefined || id === this.lastFired?.id ? null : this.deps.store.reminder(id);
    if (kept && !kept.done && !repeatText(kept)) return L(lang, `Lời nhắc này em đã hẹn lúc ${hhmm(kept.at)} rồi ạ.`, `That one is already set for ${hhmm(kept.at)}.`); // pressed twice
    const r = id === undefined || id === this.lastFired?.id ? this.lastFired : kept;
    if (!r) return L(lang, 'Không có lời nhắc nào để hoãn.', 'Nothing to snooze.');
    const at = this.now() + minutes * MIN;
    // one that repeats keeps its own time: the snooze is a one-off copy
    if (repeatText(r)) this.deps.store.addReminder(at, r.text, this.now());
    else this.deps.store.rescheduleReminder(r.id, at, this.now());
    if (r.id === this.lastFired?.id) this.lastFired = null;
    if (id !== undefined) return L(lang, `Dạ, ${hhmm(at)} em nhắc lại ạ.`, `OK, again at ${hhmm(at)}.`);
    const l = langOf(r.text, lang); // the Snooze button sends English "snooze": answer in the reminder's language
    return L(l, `Được, ${hhmm(at)} em nhắc lại: ${r.text}.`, `OK, again at ${hhmm(at)}: ${r.text}.`);
  }

  /**
   * "xong", or "xong lời nhắc 12" (the panel's button): the reminder shown last needs no more. It already fired, so nothing is
   * stored. However long ago: its panel waits on the PC until the owner is back. Null for a bare "xong" with none left to end. Never the reminder's own words:
   * this answer is kept in the conversation.
   */
  done(lang: Lang, id?: number): string | null {
    const r = this.lastFired;
    if (r && (id === undefined || id === r.id)) this.lastFired = null;
    else if (id === undefined) return null;
    else if (this.deps.store.pendingReminders().some((x) => x.id === id)) return L(lang, `Lời nhắc #${id} chưa tới giờ. Muốn bỏ thì sếp nói "huỷ lời nhắc ${id}" ạ.`, `Reminder #${id} is not due yet. To drop it, say "cancel reminder ${id}".`);
    return L(lang, 'Dạ, xong rồi ạ.', 'Done.');
  }

  /**
   * The countdowns, the whole set, to the PC when it changed since the last time, or `again`: to a pc-agent that just came
   * online. Also looks when the first one ends, not up to 15 s later: its ring is at zero by then.
   */
  syncTimers(again = false): void {
    const rows = this.deps.store.timers();
    const key = JSON.stringify(rows);
    if (again || key !== this.sentTimers) this.deps.panel?.(timersPanel(rows));
    this.sentTimers = key;
    clearTimeout(this.nextTimer);
    if (!this.timers.length || !rows[0]) return; // not started, or stopped
    this.nextTimer = setTimeout(() => this.survive('timer', () => this.tick()), Math.min(DAY_MS, Math.max(0, rows[0].at - this.now())) + 20); // setTimeout cannot wait for more than 24 days
    this.nextTimer.unref();
  }

  /** Today as a panel, from what the briefing says and the reminders. */
  dayPanel(lang: Lang): Shown | null {
    const { store } = this.deps;
    const now = this.now();
    return dayPanel(
      {
        now,
        classes: classesOn(store, dayOf(now)),
        events: this.events,
        deadlines: store.deadlines(dayOf(now), dayOf(atDay(now, 3))),
        reminders: store.pendingReminders(),
        timers: store.timers().map((r) => r.id),
        todo: store.listItems('todo'),
        weather: this.weather,
      },
      lang,
    );
  }

  private fire(r: Reminder): void {
    const lang = langOf(r.text, this.deps.config.lang);
    const missed = this.now() - r.at > 60 * MIN;
    const speech = missed ? L(lang, `Lời nhắc bị lỡ lúc ${hhmm(r.at)}: ${r.text}`, `Missed reminder from ${hhmm(r.at)}: ${r.text}`) : L(lang, timerEnd(r.text) ? `Sếp ơi, ${timerEnd(r.text)} rồi ạ.` : `Nhắc sếp: ${r.text}`, `Reminder: ${r.text}`);
    this.notify(
      {
        scene: 'alert',
        ttl: 600,
        level: 'normal',
        status: missed ? L(lang, 'Lời nhắc bị lỡ', 'Missed reminder') : L(lang, 'Lời nhắc', 'Reminder'),
        data: { title: missed ? L(lang, 'lời nhắc bị lỡ', 'missed reminder') : L(lang, 'nhắc sếp', 'reminder'), ref: `#${r.id} · ${hhmm(r.at)}`, error: clip(r.text, 300), note: missed ? L(lang, 'Lúc tới giờ thì em đang tắt.', 'VEGAS was off when this was due.') : L(lang, 'Bấm để em nhắc lại sau 10 phút, hoặc bỏ qua.', 'Snooze for 10 minutes or dismiss.'), snooze: true },
      },
      clip(`${L(lang, 'Nhắc sếp', 'Reminder')}: ${r.text}`, 80),
      clip(speech, 300),
      r.text,
      r,
    );
  }

  // --- Focus: what VEGA shows on its own waits until it ends (G8) ---

  /** `asked`: the owner set it (a reminder, a timer), in a few words: it also comes during a game, and is told again after. Not during Focus, as before. What is urgent waits for neither. */
  notify(scene: SceneOut, label: string, speech?: string, asked?: string, about?: Reminder): void {
    this.deps.push?.(scene, label);
    const wait = scene.level === 'high' ? null : (this.focus?.held ?? (this.deps.gaming?.() && !asked && !/^(?:door-)?alarm-/.test(scene.id ?? '') ? this.game().held : null));
    if (wait) return void wait.push({ scene, label, ...(speech && { speech }), ...(about && { about }) });
    this.show(scene, speech);
    if (about) this.shown(about);
    if (asked) this.toldInGame(asked);
  }

  /** A reminder is on the screens now; on the PC also as a panel with its two buttons. */
  private shown(r: Reminder): void {
    this.lastFired = r;
    this.deps.panel?.(remindPanel(r));
  }

  private game() {
    return (this.played ??= { held: [], told: [] });
  }

  private toldInGame(text: string): void {
    if (this.deps.gaming?.()) this.game().told.push(`${hhmm(this.now())} ${clip(text, 36)}`);
  }

  /** What comes first of the calendar, the classes and the reminders, today or tomorrow; '' for nothing. */
  private nextThing(lang: Lang): string {
    const now = this.now();
    const all = [
      ...this.events.filter((e) => !e.allDay).map((e) => ({ at: e.start, text: e.title })),
      ...this.deps.store.pendingReminders().map((r) => ({ at: r.at, text: r.text })),
      ...[0, 1].flatMap((d) =>
        classesOn(this.deps.store, dayOf(atDay(now, d)))
          .filter((k) => !k.off)
          .map((k) => ({ at: atDay(now, d) + k.start * MIN, text: L(lang, `học ${k.subject}${k.room ? `, phòng ${k.room}` : ''}`, `${k.subject}${k.room ? `, room ${k.room}` : ''}`) })),
      ),
    ].filter((x) => x.at > now && x.at < startOfDay(now, 2));
    const next = all.sort((a, b) => a.at - b.at)[0];
    return next ? `${hhmm(next.at)}${dayWord(next.at, now, lang)} ${clip(next.text, 40)}` : '';
  }

  /** The game is over: what came meanwhile and the next thing to do, in one short line (pc-agent/remind.py also shows it on Windows, by its first words), and the offer to open the PC's AI when the owner closed it. Quiet when there is neither. */
  private endGame(): void {
    const { held, told } = this.game();
    this.played = null;
    if (this.focus) return void this.focus.held.push(...held);
    const lang = this.deps.config.lang;
    const some = (list: string[], max: number, vi: string, en: string) => (list.length ? `${L(lang, `${list.length} ${vi}`, plural(list.length, en))}: ${list.slice(0, max).join(' · ')}${list.length > max ? ' …' : ''}` : '');
    // cut so that all of it fits in a Windows notice (250)
    const missed = [some(told, held.length ? 2 : 3, 'lời nhắc', 'reminder'), some(held.map((h) => clip((h.speech ?? h.label).replace(/\.$/, ''), told.length ? 40 : 70)), told.length ? 1 : 2, 'thông báo', 'notification')].filter(Boolean).join(', ');
    const next = missed && this.nextThing(lang);
    const speech = fit(
      [
        missed && `${L(lang, 'Lúc sếp chơi có', 'While you played:')} ${missed}.`,
        next && L(lang, `Tiếp theo là ${next}.`, `Next: ${next}.`),
        this.deps.pcAiOff?.() ? L(lang, 'AI riêng đang tắt, sếp cần thì nói "mở lại AI riêng".', 'Your own AI is off: say "open my own AI" when you need it.') : '',
      ],
      300,
    );
    if (!speech) return;
    if (held.length) this.show({ scene: 'success', ttl: 60, status: L(lang, 'Sau khi chơi', 'After the game'), data: { title: L(lang, 'sau khi chơi', 'after the game'), ref: L(lang, `${held.length} thông báo`, plural(held.length, 'notification')), checks: held.slice(-6).map((h) => h.label) } }, speech);
    else this.deps.bus.announce(speech);
  }

  /** Speech first: the dev broker (aedes) drops a retained publish (the scene) followed at once by a plain one. */
  private show(scene: SceneOut, speech?: string): void {
    if (speech) this.deps.bus.announce(speech, scene.level === 'high' ? 'high' : undefined);
    this.deps.bus.scene(scene);
  }

  get focusing(): boolean {
    return this.focus !== null;
  }

  /** What VEGAS says on its own waits now: Focus, or a game until its line after (`endGame`). */
  get holding(): boolean {
    return this.focusing || this.played !== null || !!this.deps.gaming?.();
  }

  /** `subject`: a study session (brief 0047 D10), '' when none was said. One still running ends here, with its minutes. */
  startFocus(minutes: number, subject?: string): SceneOut {
    if (this.focus) this.endStudy(this.focus);
    const now = this.now();
    const saved: SavedFocus = { start: now, until: now + minutes * MIN, minutes, ...(subject !== undefined && { subject }) };
    this.focus = { ...saved, held: this.focus?.held ?? [] };
    saveFocus(this.deps.store, saved, now);
    return this.focusScene()!;
  }

  /** The end of a Focus in the store: a study session's minutes are kept, and what to say about it, if it was one. */
  private endStudy(f: SavedFocus): string | null {
    const said = endSession(this.deps.store, f, this.now());
    saveFocus(this.deps.store, undefined, this.now());
    return said;
  }

  /** The Focus screen with the time left, or null when not focusing. */
  focusScene(): SceneOut | null {
    if (!this.focus) return null;
    const left = Math.max(1, Math.ceil((this.focus.until - this.now()) / 1000));
    return { scene: 'focus', ttl: left, status: 'Deep work · notifications held', data: { minutes: Math.max(1, Math.round(left / 60)), hint: 'Notifications are held until the timer ends. Say "stop focus" to end early.' } };
  }

  /**
   * Ends Focus early ("stop focus"): returns the "Focus done" screen and sentence for the answer; the newest held
   * alert follows 10 s later. null when not focusing.
   */
  stopFocus(lang: Lang): { scene: SceneOut; text: string } | null {
    const f = this.focus;
    if (!f) return null;
    this.focus = null;
    const studied = this.endStudy(f);
    const over = studied && `${this.now() >= f.until ? 'Hết giờ học. ' : ''}${studied}`;
    const held = f.held;
    const scene: SceneOut = {
      scene: 'success',
      ttl: held.length ? 10 : 20,
      status: L(lang, 'Xong tập trung', 'Focus done'),
      data: { title: L(lang, `Xong ${f.minutes} phút tập trung`, 'Focus done'), ref: L(lang, `${f.minutes} phút`, `${f.minutes} min`), checks: held.length ? held.slice(-6).map((h) => h.label) : [L(lang, 'Không bị gián đoạn', 'No interruptions')] },
    };
    const text = [
      over ?? L(lang, 'Hết giờ tập trung.', 'Focus done.'),
      held.length ? L(lang, `Có ${held.length} thông báo đang chờ.`, `${plural(held.length, 'notification')} waiting.`) : '',
    ]
      .filter(Boolean)
      .join(' ');
    if (held.length) {
      this.later(
        () =>
          this.survive('focus', () => {
            if (this.focus) return void this.focus.held.push(...held); // a new Focus started meanwhile
            if (this.deps.gaming?.()) return void this.game().held.push(...held);
            const speech = held.map((h) => h.speech).filter(Boolean).join(' · ');
            this.show(held.at(-1)!.scene, speech ? clip(speech, 300) : undefined);
            const last = held.at(-1)!.about;
            if (last) this.shown(last);
          }),
        10_000,
      );
    }
    return { scene, text };
  }

  /** The timer ran out: VEGA says so on its own. */
  private endFocus(): void {
    const end = this.stopFocus(this.deps.config.lang);
    if (!end) return;
    this.show(end.scene, end.text);
  }

  // --- briefing (G6): built here, no AI call ---

  private briefingTime(ms: number): number {
    const [h, m] = this.deps.config.briefingAt.split(':').map(Number);
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
  }

  briefing(lang: Lang): { scene: SceneOut; speech: string } {
    const { registry: reg, config, ci } = this.deps;
    const now = this.now();
    const hour = new Date(now).getHours();
    const greet = hour < 12 ? L(lang, 'Chào buổi sáng.', 'Good morning.') : hour < 18 ? L(lang, 'Chào buổi chiều.', 'Good afternoon.') : L(lang, 'Chào buổi tối.', 'Good evening.');
    const today = this.events.filter((e) => e.start >= startOfDay(now) && e.start < startOfDay(now, 1));
    const upcoming = today.find((e) => e.allDay || e.start > now);
    // what matters most first: the end is what does not fit
    const parts = [greet, ...briefingParts(this.deps.store, now, lang, this.weather ? this.weatherSentence(lang) : '')];
    if (this.googleOn && this.calendarAt) {
      parts.push(
        !today.length
          ? L(lang, 'Hôm nay không có lịch.', 'Nothing on the calendar today.')
          : L(lang, `Hôm nay có ${today.length} lịch`, `${plural(today.length, 'event')} today`) +
              (upcoming ? L(lang, `, tiếp theo là ${upcoming.allDay ? '' : `${hhmm(upcoming.start)} `}${clip(upcoming.title, 60)}.`, `, next ${upcoming.allDay ? '' : `${hhmm(upcoming.start)} `}${clip(upcoming.title, 60)}.`) : '.'),
      );
    }
    const todo = this.deps.store.listItems('todo');
    if (todo.length) parts.push(L(lang, `${todo.length} việc cần làm: `, `${plural(todo.length, 'task')} to do: `) + `${todo.slice(0, 3).map((i) => clip(i.text, 40)).join(', ')}${todo.length > 3 ? '…' : ''}.`);
    if (this.googleOn && this.mailAt) parts.push(this.mail.length ? L(lang, `${this.mail.length} mail chưa đọc.`, `${plural(this.mail.length, 'unread email')}.`) : L(lang, 'Không có mail mới.', 'No new mail.'));
    const st = ci?.latest();
    if (st?.failing.length) parts.push(L(lang, `${st.failing.length} build đang hỏng.`, `${plural(st.failing.length, 'build')} failing.`));
    const speech = fit(parts, 300);

    const room = config.defaultRoom;
    const read = (m: 'temp' | 'humidity' | 'co2') => {
      const d = reg.sensors(m, room).find((x) => x.online) ?? reg.sensors(m, room)[0];
      return d ? reg.reading(d, m) : undefined;
    };
    const [t, h, c] = [read('temp'), read('humidity'), read('co2')];
    const roomText = [t !== undefined && `${num(lang, t.toFixed(1))}°C`, h !== undefined && `${Math.round(h)}%`, c !== undefined && `CO₂ ${Math.round(c)} ppm`].filter(Boolean).join(' · ');
    const scene: SceneOut = {
      scene: 'briefing',
      ttl: 300,
      status: L(lang, 'Bản tin sáng', 'Morning briefing'),
      data: {
        kicker: new Date(now).toLocaleDateString(L(lang, 'vi-VN', 'en-GB'), { weekday: 'long', day: 'numeric', month: 'long' }),
        title: L(lang, `Chào buổi ${hour < 12 ? 'sáng' : hour < 18 ? 'chiều' : 'tối'}`, hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'),
        summary: fit(parts.slice(1), 200) || greet,
        // every panel gets real data or says it is empty: a missing field would show the template's sample content
        agenda: today.length
          ? today.slice(0, 8).map((e) => ({ time: e.allDay ? L(lang, 'cả ngày', 'all day') : hhmm(e.start), title: clip(e.title, 60), ...(e === upcoming && { hot: true }) }))
          : [{ time: '—', title: this.googleOn && this.calendarAt ? L(lang, 'Lịch trống', 'Nothing on the calendar') : L(lang, 'Chưa nối lịch Google', 'Calendar not connected') }],
        inbox:
          this.googleOn && this.mailAt
            ? this.mail.length
              ? this.mail.slice(0, 6).map((m) => ({ from: clip(m.from, 30), subject: clip(m.subject, 100) }))
              : [{ from: '—', subject: L(lang, 'Không có thư mới', 'No new mail') }]
            : [{ from: '—', subject: L(lang, 'Chưa nối Gmail', 'Gmail not connected') }],
        room: clip(roomText ? `${cap(roomLabel(reg, room, lang))} ${roomText}` : L(lang, 'Chưa có số đo trong phòng', 'No room readings yet'), 200),
        builds: st ? { passing: st.passing.length, failing: st.failing.length, ...(st.failing[0] && { repo: st.failing[0].repo.slice(0, 60) }) } : { passing: 0, failing: 0 },
      },
    };
    return { scene, speech };
  }

  /** Reads again what is older than 5 minutes, waiting 8 s at most (the briefing is shown with what there is). */
  async refresh(most = 8000): Promise<void> {
    const now = this.now();
    const fresh = [now - this.calendarAt > 5 * MIN && this.pollCalendar(), now - this.mailAt > 10 * MIN && this.pollMail(), now - this.weatherAt > 30 * MIN && this.pollWeather()].filter((p): p is Promise<boolean> => p !== false);
    await within(most, Promise.all(fresh));
  }

  /** Not held back by Focus, where it would come after the class began: only said then, and the Focus screen stays. */
  private classSoon(text: string): void {
    const scene: SceneOut = { scene: 'alert', ttl: 600, level: 'normal', status: 'Lời nhắc', data: { title: 'sắp tới giờ học', ref: 'thời khoá biểu', error: clip(text, 300) } };
    this.deps.push?.(scene, 'Giờ học');
    if (this.focus) this.deps.bus.announce(text);
    else this.show(scene, text);
    this.toldInGame(text);
  }

  /** Every 15 s: due reminders, the end of Focus, the daily briefing, the next event moving on. */
  async tick(): Promise<void> {
    const now = this.now();
    const evening = takeEveningMessage(this.deps.store, this.lastTick, now);
    const due = this.deps.store.takeDueReminders(now);
    this.syncTimers(); // a ring that ended is gone before its reminder's panel comes
    for (const r of due) if (!evening?.told.includes(r.id)) this.fire(r);
    if (evening) this.notify({ scene: 'alert', ttl: 600, level: 'normal', status: 'Lời nhắc', data: { title: 'ngày mai', ref: 'thời khoá biểu', error: evening.text } }, 'Ngày mai', `Nhắc sếp: ${evening.text}`, evening.text); // said like a reminder: pc-agent/remind.py shows those on Windows
    if (this.focus && now >= this.focus.until) this.endFocus();
    if (this.deps.gaming?.()) this.game();
    else if (this.played) this.endGame();
    const soon = takeClassReminder(this.deps.store, this.lastTick, now);
    this.lastTick = now;
    if (soon) this.classSoon(soon);
    const day = new Date(now).toDateString();
    if (this.briefedDay !== day && now >= this.briefingTime(now)) {
      this.briefedDay = day;
      this.log('[assistant] morning briefing');
      await this.refresh();
      const b = this.briefing(this.deps.config.lang);
      this.notify(b.scene, 'Morning briefing', greetedToday(this.deps.store, now) ? undefined : b.speech); // greeted already: shown, not read
    }
    this.publishNext();
  }
}
