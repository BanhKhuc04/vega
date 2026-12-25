/**
 * Phone alerts (M10, brief 0014 P8–P9; Telegram since brief 0033): what VEGA shows on its own also goes to the owner's
 * Telegram chat. Health problems always go; CI failures and reminders only when the owner is not home (the screen at the
 * desk already shows them). Only what is urgent rings (an alert of `level` high, contract v30), the rest goes silently;
 * the morning briefing goes as a one-liner. A failure is kept for `/status` and never breaks the command or notification
 * that triggered it.
 */
import type { SceneOut } from './bus';
import type { TelegramApi } from './telegram';

export interface PhoneDeps {
  api: TelegramApi;
  chatId: number;
  /** true = home, false = away, null = unknown (treated as away). */
  atHome(): boolean | null;
  log(msg: string): void;
  /** A camera photo of the door for a `door-alarm-` push (M21, CAMERA_SEES_DOOR=1); null when it cannot take one. */
  photo?: () => Promise<Uint8Array | null>;
  /** After each push that went to Telegram: its level, title and whether it got through (brief 0035 T6 history). */
  sent?: (level: PushLevel, label: string, ok: boolean) => void;
  now?: () => number;
}

export type PushLevel = 'urgent' | 'normal' | 'low';

/** Which of VEGA's own screens reach the phone, and how loudly. null = not pushed. */
export function levelOf(s: SceneOut): PushLevel | null {
  if (s.scene === 'alert' && s.level === 'high') return 'urgent';
  if (s.scene === 'alert' || s.id?.startsWith('door-')) return 'normal'; // door-: who opened the front door (brief 0025)
  if (s.scene === 'briefing' || s.id?.startsWith('weekly-')) return 'low';
  return null;
}

const ICON: Record<PushLevel, string> = { urgent: '🚨', normal: '🔔', low: '🌅' };

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
/** A failed push of an urgent alert or a health problem is re-sent for this long after it failed (finding 98); past it the news is stale. */
const RESEND_MS = 3_600_000;
/** At most this many failed pushes are kept for re-sending, the oldest dropped first. */
const RESEND_MAX = 5;

export class PhonePush {
  /** The last failure ("HTTP 401", "timeout"…), null once a push goes through. */
  error: string | null = null;
  /**
   * Pushes of urgent alerts and health problems that failed, by title, re-sent once Telegram answers again (finding 98): one copy per title, the newest.
   * Only that title's own success or re-send removes it, so another alarm getting through never drops this one.
   */
  private readonly unsent = new Map<string, { text: string; level: PushLevel; at: number }>();

  constructor(private readonly d: PhoneDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  /** Sends `scene` (titled `label`) when its level and the owner's whereabouts call for it. Never throws. */
  async push(scene: SceneOut, label: string): Promise<void> {
    const level = levelOf(scene);
    const must = level === 'urgent' || !!scene.id?.startsWith('health-');
    if (!level || (!must && !scene.id?.startsWith('weekly-') && this.d.atHome() === true)) return; // the weekly report goes even at home
    const data = scene.data as Record<string, unknown> | undefined;
    // only the scene's own short text: never a coordinate, a mail body or a key (none of them is in an alert's `error`)
    const message = clip(typeof data?.error === 'string' && data.error ? data.error : (scene.status ?? label), 300);
    const text = `${ICON[level]} ${clip(label, 80)}\n${message}`;
    const silent = level !== 'urgent'; // only urgent ones ring
    // the text first: the camera may take up to 15 s, and the alarm must not wait for it (finding 102)
    const title = clip(label, 80);
    const ok = await this.send('sendMessage', { chat_id: this.d.chatId, text, disable_notification: silent });
    if (must) {
      this.unsent.delete(title); // re-added last: the Map keeps insertion order, so the first key is the oldest
      if (!ok) this.unsent.set(title, { text, level, at: this.now() });
      if (this.unsent.size > RESEND_MAX) this.unsent.delete(this.unsent.keys().next().value!);
    }
    this.d.sent?.(level, title, ok);
    const photo = ok && scene.id?.startsWith('door-alarm-') && this.d.photo ? await this.d.photo().catch(() => null) : null;
    if (photo) {
      const form = new FormData();
      form.append('chat_id', String(this.d.chatId));
      form.append('caption', `📷 ${title}`);
      form.append('disable_notification', 'true'); // the text already rang
      form.append('photo', new Blob([new Uint8Array(photo)], { type: 'image/jpeg' }), 'door.jpg');
      await this.send('sendPhoto', form);
    }
  }

  /**
   * While a failure is kept: asks Telegram whether it answers and takes the token again (getMe, nothing reaches the
   * phone). Without it the failure would stay in `/status` until the next push, which at home can be days away. Once it
   * answers, each push that must arrive and failed in the past hour goes out, marked as late (finding 98).
   */
  async recheck(): Promise<void> {
    if (this.error && !(await this.send('getMe', {}))) return;
    for (const [title, u] of [...this.unsent]) {
      if (this.now() - u.at > RESEND_MS) {
        if (this.unsent.get(title) === u) this.unsent.delete(title);
        continue;
      }
      const at = new Date(u.at);
      const hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
      if (!(await this.send('sendMessage', { chat_id: this.d.chatId, text: `${u.text}\n(gửi lại, lúc ${hhmm})`, disable_notification: u.level !== 'urgent' }))) return;
      if (this.unsent.get(title) === u) this.unsent.delete(title); // a push of the same title that failed meanwhile stays
      this.d.sent?.(u.level, title, true);
    }
  }

  /** One Bot API call; true when it went through. The outcome is this call's own, never `error` read after an await. */
  private async send(method: string, body: Record<string, unknown> | FormData): Promise<boolean> {
    let failure: string | null;
    try {
      await this.d.api.call(method, body, 10_000);
      failure = null;
    } catch (e) {
      failure = (e as Error).message;
    }
    if (failure !== this.error) this.d.log(failure ? `[phone] Telegram alert failed: ${failure}` : '[phone] Telegram alerts go through again');
    this.error = failure;
    return failure === null;
  }
}
