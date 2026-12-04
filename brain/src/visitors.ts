/**
 * Guests today (M21, brief 0026): while on, door events when nobody is home are pushed as usual (normal level) instead of
 * as an alarm with a photo. "có khách" turns it on until midnight, "hết khách" off. Kept in memory: a restart ends it,
 * which errs on the side of the alarm.
 */
import { L } from './assistant';
import type { Lang } from './assistant';
import { fold } from './text';

const ON = new Set(['co khach', 'nha co khach', 'bat che do co khach', 'mo che do co khach', 'guest mode on', 'turn on guest mode', 'we have guests']);
const OFF = new Set(['het khach', 'khach ve roi', 'tat che do co khach', 'guest mode off', 'turn off guest mode', 'guests left']);

/** "có khách" -> true, "hết khách" -> false, anything else -> null. */
export function parseGuestCommand(text: string): boolean | null {
  const t = fold(text).replace(/^(?:vegas? oi|hey vegas?) /, '');
  return ON.has(t) ? true : OFF.has(t) ? false : null;
}

export class Visitors {
  private until = 0;

  active(now: number): boolean {
    return now < this.until;
  }

  command(on: boolean, lang: Lang, now: number): string {
    this.until = on ? new Date(now).setHours(24, 0, 0, 0) : 0;
    return on
      ? L(lang, 'Chế độ có khách đến hết hôm nay: cửa mở lúc vắng nhà chỉ báo thường, không báo khẩn.', 'Guest mode until midnight: door events while nobody is home are pushed as usual, not as an alarm.')
      : L(lang, 'Đã tắt chế độ có khách.', 'Guest mode is off.');
  }
}
