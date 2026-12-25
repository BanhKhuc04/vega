/**
 * Sound events (M13, brief 0023). pc-agent listens for a short list of sounds only while `vega/system/ear` says so: the
 * brain turns it on while the owner is away and off at home, and "bật / tắt nghe âm thanh" switches it by hand until the
 * owner next comes or goes. A sound it hears becomes an Alert screen, a phone push and a log line. Only the event's name
 * reaches the brain, never audio (0012 R7).
 */
import { soundEvent } from '@vega/contract';
import type { SoundName } from '@vega/contract';
import { L } from './assistant';
import type { Lang } from './assistant';
import type { SceneOut } from './bus';
import { fold, stripWake } from './text';

const NAMES: Record<SoundName, [vi: string, en: string]> = {
  smoke_alarm: ['Có tiếng báo khói hoặc báo cháy', 'Smoke or fire alarm'],
  doorbell: ['Có tiếng chuông cửa', 'Doorbell'],
  knock: ['Có tiếng gõ cửa', 'Knocking at the door'],
  glass_break: ['Có tiếng kính vỡ', 'Glass breaking'],
  water_running: ['Nước chảy lâu', 'Water running for a long time'],
  car_horn: ['Có còi xe trước nhà', 'Car horn outside'],
};
/** Pushed to the phone even when the owner is home: someone may be asleep (the `alarm-` id, see levelOf in phone.ts). */
const URGENT: ReadonlySet<SoundName> = new Set(['smoke_alarm', 'glass_break']);

// "nghe" / "listening" must be there: "bật âm thanh" is about the TV's sound, not this
const EAR_CMD = /^(?:(bat|mo|tat|ngung|dung) (?:che do )?nghe (?:su kien )?(?:am thanh|tieng dong)|(turn on|turn off|start|stop) (?:listening for sounds|sound events)|(listen) for sounds)$/;

/** "bật nghe âm thanh" -> true, "tắt nghe sự kiện âm thanh" / "stop listening for sounds" -> false, anything else -> null. */
export function parseEarCommand(text: string): boolean | null {
  const m = EAR_CMD.exec(fold(stripWake(text)));
  return m ? ['bat', 'mo', 'turn on', 'start', 'listen'].includes((m[1] ?? m[2] ?? m[3])!) : null;
}

export interface EarDeps {
  /** `vega/system/ear` (retained). */
  publish(events: boolean): void;
  /** The assistant's notify: the screen (held during Focus), read aloud, and the phone. */
  notify(scene: SceneOut, label: string, speech: string): void;
  log(msg: string): void;
  lang: Lang;
}

export class Ear {
  events = false;
  private home: boolean | null = null;

  constructor(private readonly d: EarDeps) {}

  /** After the broker (re)connects: the switch as the brain sees it, so a stale retained copy from an earlier run does not stay. */
  republish(): void {
    this.d.publish(this.events);
  }

  /** On when the owner leaves, off when they come home; only on a change, so a hand switch holds until then. */
  onPresence(home: boolean): void {
    if (home === this.home) return;
    this.home = home;
    this.set(!home, home ? 'owner home' : 'owner away');
  }

  private set(on: boolean, why: string): void {
    this.events = on;
    this.d.publish(on);
    this.d.log(`[ear] sound events ${on ? 'on' : 'off'} (${why})`);
  }

  /** "bật / tắt nghe âm thanh": switches and says so. */
  command(on: boolean, lang: Lang): string {
    this.set(on, 'command');
    return on
      ? L(lang, 'Đã bật nghe âm thanh: báo khói, chuông cửa, gõ cửa, kính vỡ, nước chảy lâu, còi xe.', 'Listening for sounds: smoke alarm, doorbell, knock, glass breaking, running water, car horn.')
      : L(lang, 'Đã tắt nghe âm thanh.', 'Stopped listening for sounds.');
  }

  /** `vega/system/sound` from pc-agent: Alert, phone, log. A message that is not in the contract is dropped. */
  onSound(payload: string): void {
    let raw: unknown;
    try {
      raw = JSON.parse(payload);
    } catch {
      return this.d.log('[ear] ignored sound event: invalid JSON');
    }
    const r = soundEvent.safeParse(raw);
    if (!r.success) return this.d.log('[ear] ignored sound event: does not match the contract');
    const { event, score } = r.data;
    const [vi, en] = NAMES[event];
    const text = L(this.d.lang, vi, en);
    this.d.log(`[ear] heard ${event} (${score.toFixed(2)})${this.events ? '' : ' while sound events are off'}`);
    this.d.notify(
      {
        scene: 'alert',
        ttl: 600,
        level: URGENT.has(event) ? 'high' : 'medium',
        id: `${URGENT.has(event) ? 'alarm' : 'sound'}-${event}`,
        status: L(this.d.lang, 'Tiếng động trong nhà', `Sound · ${event.replace('_', ' ')}`),
        data: {
          title: L(this.d.lang, 'tiếng động', 'sound event'),
          ref: `${L(this.d.lang, 'độ chắc', event)} ${Math.round(score * 100)}%`,
          error: text,
          note: (URGENT.has(event) ? L(this.d.lang, 'Kiểm tra ngay. ', 'Check it now. ') : '') + L(this.d.lang, 'Mic ở bàn nghe thấy. Không có âm thanh nào được lưu hay gửi đi.', 'Heard by the desk microphone. No audio is stored or sent.'),
        },
      },
      text,
      `${text}.`,
    );
  }
}
