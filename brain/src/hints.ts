/**
 * In-the-moment hints (brief 0045 C1–C5), beyond the weekly rule suggestions (M16): from the live sensors, presence and
 * the PC, on the brain's 30 s tick.
 * - co2: the highest CO₂ in the home at or past HINT_CO2_PPM: open a window (information only);
 * - late: from 23:00 with the PC still on: a Confirm card that runs the "đi ngủ" routine (pc.yaml);
 * - break: the PC on for HINT_BREAK_MIN minutes in a row: a break (information only).
 * Strict limits: one hint per 30 minutes, 4 a day, each kind on its own cooldown; never in the quiet hours, with the owner
 * away, or over a card the owner is deciding on. "Không nhắc nữa" while a card is up turns that kind off for good (HINTS
 * off and on again brings them back). Nothing acts by itself: an action waits for the owner's "yes" (`offer`).
 * Nothing here goes to an AI.
 */
import type { Lang } from './assistant';
import { L } from './assistant';
import type { SceneOut } from './bus';
import type { Config } from './config';
import type { Store } from './store';
import { dayOf } from './store';
import { fold } from './text';
import type { ToolCall } from './tools';

export type HintKind = 'co2' | 'late' | 'break';
const MIN = 60_000;
const HOUR = 60 * MIN;
const GAP_MS = 30 * MIN;
const DAY_MAX = 4;
const LATE_FROM_H = 23;
/** An information card stays this long; "không nhắc nữa" is heard while it is up. */
const CARD_TTL_S = 300;
const NEVER = new Set(['khong nhac nua', 'dung nhac nua', 'dung nhac', 'dung nhac lai', 'khong can nhac nua', 'khong bao gio', 'never', 'never again', 'stop reminding me', 'dont remind me']);
const LAST = 'hint:last';

/** Whether `now` (local time) is inside the quiet hours `from`–`to` (`HH:MM`; may wrap midnight). */
export function quiet(now: number, from: string, to: string): boolean {
  const d = new Date(now);
  const m = d.getHours() * 60 + d.getMinutes();
  const [f, t] = [from, to].map((x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5))) as [number, number];
  return f <= t ? m >= f && m < t : m >= f || m < t;
}

export interface HintsDeps {
  config: Pick<Config, 'hints' | 'hintQuietFrom' | 'hintQuietTo' | 'hintCo2Ppm' | 'hintBreakMin' | 'confirmTtlS'>;
  lang: Lang;
  store: Store;
  /** The highest CO₂ in the home now, or null. */
  co2(): { where: string; ppm: number } | null;
  /** pc-agent's word: online, and since when; null when not known. */
  pc(): { online: boolean; at: number | null } | null;
  atHome(): boolean | null;
  /** A card on the screen waits for the owner. */
  waiting(): boolean;
  /** The "đi ngủ" routine's call, or null when pc.yaml has none. */
  sleep(): { call: ToolCall; name: string } | null;
  /** Holds calls for the owner's "yes" on the screen's Confirm; null withdraws them. */
  offer(calls: ToolCall[] | null): void;
  notify(scene: SceneOut, label: string, speech?: string): void;
  log(msg: string): void;
  now(): number;
}

interface Hint {
  kind: HintKind;
  cooldownMs: number;
  title: string;
  text: string;
  calls?: ToolCall[];
}

export class Hints {
  private shown: { kind: HintKind; until: number } | null = null;
  // shortcut: the day's count is in RAM, so a restart may allow 4 more that day; the 30-minute gap is in SQLite
  private day = '';
  private count = 0;

  constructor(private readonly d: HintsDeps) {}

  tick(): void {
    const { config, store } = this.d;
    const now = this.d.now();
    if (this.shown && this.shown.until > now) return;
    this.shown = null;
    if (!config.hints || quiet(now, config.hintQuietFrom, config.hintQuietTo) || this.d.atHome() === false || this.d.waiting()) return;
    if (this.day !== dayOf(now)) [this.day, this.count] = [dayOf(now), 0];
    const last = store.suggestionAt(LAST);
    if (this.count >= DAY_MAX || (last !== null && now - last < GAP_MS)) return;
    for (const h of this.candidates(now)) {
      const key = `hint:${h.kind}`;
      const at = store.suggestionAt(key);
      if (store.suggestion(key) === 'never' || (at !== null && now - at < h.cooldownMs)) continue;
      return this.show(h, now);
    }
  }

  private candidates(now: number): Hint[] {
    const { config, lang } = this.d;
    const out: Hint[] = [];
    const co2 = this.d.co2();
    if (co2 && co2.ppm >= config.hintCo2Ppm) {
      const ppm = Math.round(co2.ppm);
      out.push({ kind: 'co2', cooldownMs: 2 * HOUR, title: L(lang, 'không khí', 'air'), text: L(lang, `CO₂ ở ${co2.where} đang ${ppm} ppm, trên ngưỡng ${config.hintCo2Ppm}. Sếp mở cửa sổ một lúc cho thoáng nhé.`, `CO₂ in ${co2.where} is ${ppm} ppm, above ${config.hintCo2Ppm}. Open a window for a while?`) });
    }
    const pc = this.d.pc();
    const sleep = this.d.sleep();
    if (pc?.online && sleep && new Date(now).getHours() >= LATE_FROM_H) {
      out.push({ kind: 'late', cooldownMs: 20 * HOUR, title: L(lang, 'khuya rồi', 'late'), text: L(lang, `Khuya rồi mà máy tính vẫn bật. Sếp đi ngủ không? Confirm để em chạy "${sleep.name}".`, `It is late and the PC is still on. Off to bed? Confirm and I run "${sleep.name}".`), calls: [sleep.call] });
    }
    const minutes = pc?.online && pc.at !== null ? Math.floor((now - pc.at) / MIN) : 0;
    if (minutes >= config.hintBreakMin) {
      const span = minutes >= 60 ? L(lang, `${Math.floor(minutes / 60)} giờ ${minutes % 60} phút`, `${Math.floor(minutes / 60)} h ${minutes % 60} min`) : L(lang, `${minutes} phút`, `${minutes} minutes`);
      out.push({ kind: 'break', cooldownMs: config.hintBreakMin * MIN, title: L(lang, 'nghỉ chút', 'a break'), text: L(lang, `Máy tính bật liền ${span} rồi. Sếp đứng dậy nghỉ mắt 5 phút nhé.`, `The PC has been on for ${span}. Stand up and rest your eyes for 5 minutes?`) });
    }
    return out;
  }

  private show(h: Hint, now: number): void {
    const { store, lang, config } = this.d;
    const ttl = h.calls ? config.confirmTtlS : CARD_TTL_S;
    this.shown = { kind: h.kind, until: now + ttl * 1000 };
    this.count++;
    store.setSuggestion(`hint:${h.kind}`, 'shown', now);
    store.setSuggestion(LAST, 'shown', now);
    if (h.calls) this.d.offer(h.calls);
    this.d.log(`[hints] ${h.kind}`);
    const never = L(lang, 'Nói "không nhắc nữa" để em thôi gợi ý loại này.', 'Say "never" to stop this kind of hint.');
    this.d.notify(
      {
        scene: 'alert',
        ttl,
        level: 'normal',
        status: L(lang, 'Gợi ý', 'Hint'),
        id: `hint-${h.kind}-${now}`,
        data: { title: h.title, ref: L(lang, 'gợi ý', 'hint'), error: h.text.slice(0, 300), note: (h.calls ? L(lang, `Xác nhận = làm · Huỷ = thôi · ${never}`, `Confirm = do it · Cancel = no · ${never}`) : never).slice(0, 160), ...(h.calls && { confirm: true }) },
      },
      L(lang, 'Gợi ý', 'Hint'),
      h.text,
    );
  }

  /** The owner's words while a hint is up: "không nhắc nữa" turns its kind off; the reply, else null. */
  answer(text: string): string | null {
    const s = this.shown;
    if (!s || s.until <= this.d.now()) return (this.shown = null);
    const t = fold(text).replace(/\b(vegas?|oi|nhe|nha|a|em)\b/g, ' ').replace(/\s+/g, ' ').trim();
    this.shown = null; // like a confirmation, any other command ends it
    if (!NEVER.has(t)) return null;
    this.d.store.setSuggestion(`hint:${s.kind}`, 'never', this.d.now());
    if (s.kind === 'late') this.d.offer(null);
    return L(this.d.lang, 'Dạ, em sẽ không gợi ý chuyện này nữa. Bật lại ở Cài đặt › Gợi ý.', 'OK, I will not hint about this again. Turn it back on in Settings › Hints.');
  }
}
