/**
 * Phone alerts (M10, brief 0014 P8–P9; Telegram since brief 0033): what VEGA shows on its own also goes to the owner's
 * Telegram chat. Health problems always go, with sound; CI failures and reminders only when the owner is not home (the
 * screen at the desk already shows them), silently; the morning briefing goes as a silent one-liner. A failure is kept for
 * `/status` and never breaks the command or notification that triggered it.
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
}

export type PushLevel = 'urgent' | 'normal' | 'low';

/** Which of VEGA's own screens reach the phone, and how loudly. null = not pushed. */
export function levelOf(s: SceneOut): PushLevel | null {
  if (s.id?.startsWith('health-') || s.id?.startsWith('alarm-') || s.id?.startsWith('door-alarm-')) return 'urgent';
  if (s.scene === 'alert' || s.id?.startsWith('door-')) return 'normal'; // door-: who opened the front door (brief 0025)
  if (s.scene === 'briefing' || s.id?.startsWith('weekly-')) return 'low';
  return null;
}

const ICON: Record<PushLevel, string> = { urgent: '🚨', normal: '🔔', low: '🌅' };

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

export class PhonePush {
  /** The last failure ("HTTP 401", "timeout"…), null once a push goes through. */
  error: string | null = null;

  constructor(private readonly d: PhoneDeps) {}

  /** Sends `scene` (titled `label`) when its level and the owner's whereabouts call for it. Never throws. */
  async push(scene: SceneOut, label: string): Promise<void> {
    const level = levelOf(scene);
    if (!level || (level !== 'urgent' && !scene.id?.startsWith('weekly-') && this.d.atHome() === true)) return; // the weekly report goes even at home
    const data = scene.data as Record<string, unknown> | undefined;
    // only the scene's own short text: never a coordinate, a mail body or a key (none of them is in an alert's `error`)
    const message = clip(typeof data?.error === 'string' && data.error ? data.error : (scene.status ?? label), 300);
    const text = `${ICON[level]} ${clip(label, 80)}\n${message}`;
    const silent = level !== 'urgent'; // only urgent ones ring
    const photo = scene.id?.startsWith('door-alarm-') && this.d.photo ? await this.d.photo().catch(() => null) : null;
    if (photo) {
      const form = new FormData();
      form.append('chat_id', String(this.d.chatId));
      form.append('caption', text);
      form.append('disable_notification', String(silent));
      form.append('photo', new Blob([new Uint8Array(photo)], { type: 'image/jpeg' }), 'door.jpg');
      await this.send('sendPhoto', form);
    } else await this.send('sendMessage', { chat_id: this.d.chatId, text, disable_notification: silent });
    this.d.sent?.(level, clip(label, 80), this.error === null);
  }

  /**
   * While a failure is kept: asks Telegram whether it answers and takes the token again (getMe, nothing reaches the
   * phone). Without it the failure would stay in `/status` until the next push, which at home can be days away.
   */
  async recheck(): Promise<void> {
    if (this.error) await this.send('getMe', {});
  }

  private async send(method: string, body: Record<string, unknown> | FormData): Promise<void> {
    let failure: string | null;
    try {
      await this.d.api.call(method, body, 10_000);
      failure = null;
    } catch (e) {
      failure = (e as Error).message;
    }
    if (failure !== this.error) this.d.log(failure ? `[phone] Telegram alert failed: ${failure}` : '[phone] Telegram alerts go through again');
    this.error = failure;
  }
}
