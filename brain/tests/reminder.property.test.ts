import { describe, expect, it } from 'vitest';
import { parseReminder } from '../src/remind';
import { seeded } from './seeded';

// Reminder parsing (findings 54-56 and the weekday/date cases), over generated sentences: a day this parser cannot place
// is the LLM's (null), never a wrong concrete time; a relative time is exactly that far ahead; "H giờ kém M" is never H:00.
// A weekday or a date is that very day. "Mùng N", 25.12 and "kém một khắc" (findings 91, 92) are the LLM's too.
const NOWS = [[0, 5], [6, 30], [11, 59], [14, 0], [16, 30], [23, 50]].map(([h, m]) => new Date(2026, 11, 12, h!, m!).getTime());
const PREFIX = ['nhắc tôi', 'nhắc mình', 'Nhắc tôi', 'vega ơi nhắc tôi', 'làm ơn nhắc mình', 'remind me'];
const TASK = ['gọi mẹ', 'uống thuốc', 'đi chợ', 'họp nhóm', 'nộp bài'];
const TIME = ['lúc 8 giờ', '8 giờ sáng', '3 giờ chiều', 'lúc 7h30', '9h tối', '20:15'];
/** Days only the LLM can place, and that it gets today: "1/6" (a fraction?), lunar days, weeks, months, English days. */
const DAYS = [
  '1/6', 'mùng 5', 'mồng 1', 'mùng 10 tết', '25.12', 'rằm', 'rằm tháng giêng', 'Dec 25', '25 December', 'May 1', 'giáng sinh', 'noel',
  'tuần sau', 'tháng sau', 'monday', 'next friday', 'on sunday',
];
/** Days placed here, as [month, day] seen from Saturday 12 Dec 2026; that Saturday itself may also be the next one. */
const PLACED: Record<string, string> = {
  'ngày 25/12': '12-25', '25/12': '12-25', '25-12': '12-25', 'hôm 20/1': '1-20', 'ngày 25': '12-25', 'ngày 3': '1-3', 'ngày kia': '12-14', 'ngày mốt': '12-14',
  'thứ hai': '12-14', 'thứ 3': '12-15', 'Thứ Tư': '12-16', 'thứ năm': '12-17', 'thứ sáu': '12-18', 'chủ nhật': '12-13', 'Chủ Nhật': '12-13', 'cn': '12-13',
  'thứ bảy': '12-12 12-19', 'cuối tuần': '12-12 12-19',
};
/** "kém" + minutes, in digits or in words (finding 92): the LLM's, never H:00. */
const KEM: [string, number][] = [['5', 5], ['10', 10], ['15', 15], ['20', 20], ['15 phút', 15], ['năm', 5], ['mười', 10], ['mười lăm', 15], ['một khắc', 15]];

/** Sentences with one of `days` before or after a time: the ones placed on a day that `right` does not know. */
function dayLeaks(days: readonly string[], seed: number, n: number, right: Record<string, string> = {}): string[] {
  const r = seeded(seed);
  const wrong = new Set<string>();
  for (let i = 0; i < n; i++) {
    const day = r.pick(days);
    const [a, b] = r.next() < 0.5 ? [day, r.pick(TIME)] : [r.pick(TIME), day];
    const t = `${r.pick(PREFIX)} ${a} ${b} ${r.pick(TASK)}`;
    const now = r.pick(NOWS);
    const got = parseReminder(t, now);
    const on = got && `${new Date(got.at).getMonth() + 1}-${new Date(got.at).getDate()}`;
    if (right[day] ? !on || !right[day].split(' ').includes(on) : got) wrong.add(`${t} → ${got ? new Date(got.at).toString().slice(0, 21) : got}`);
  }
  return [...wrong].sort();
}

/** "H giờ kém M" sentences placed at a minute other than 60 - M (null, the LLM's, is fine). */
function kemWrong(mins: readonly [string, number][], seed: number, n: number): string[] {
  const r = seeded(seed);
  const wrong = new Set<string>();
  for (let i = 0; i < n; i++) {
    const h = r.int(1, 11);
    const [m, k] = r.pick(mins);
    const t = `${r.pick(PREFIX)} ${r.pick(['', 'lúc '])}${h} ${r.pick(['giờ', 'h'])} kém ${m}${r.pick(['', ' sáng', ' tối'])} ${r.pick(TASK)}`;
    const got = parseReminder(t, r.pick(NOWS));
    if (got && new Date(got.at).getMinutes() !== 60 - k) wrong.add(`${t} → ${new Date(got.at).toTimeString().slice(0, 5)}`);
  }
  return [...wrong].sort();
}

describe('reminder properties (seeded)', () => {
  it('a day only the LLM can place never gives a concrete time', () => {
    expect(dayLeaks(DAYS, 0xdab1, 600)).toEqual([]);
  });

  it('a weekday or a date is that very day', () => {
    expect(dayLeaks(Object.keys(PLACED), 0xdab4, 600, PLACED)).toEqual([]);
  });

  it('"sau N phút / N tiếng" is exactly that far ahead', () => {
    const r = seeded(0xdab2);
    const wrong: string[] = [];
    for (let i = 0; i < 300; i++) {
      const n = r.int(1, 600);
      const [unit, ms] = r.pick([['phút', 60_000], ['phut', 60_000], ['tiếng', 3_600_000], ['giờ', 3_600_000], ['minutes', 60_000], ['hours', 3_600_000]] as const);
      if (ms === 3_600_000 && n > 48) continue;
      const t = `${r.pick(PREFIX)} ${r.pick(['sau', 'trong', 'in'])} ${n} ${unit}${r.pick(['', ' nữa'])} ${r.pick(TASK)}`;
      const now = r.pick(NOWS);
      const got = parseReminder(t, now);
      if (!got || got.at - now !== n * ms) wrong.push(`${t} → ${got ? (got.at - now) / 60_000 + ' min' : got}`);
    }
    expect(wrong).toEqual([]);
  });

  it('"H giờ kém M", in digits or in words, is never H:00 (the LLM or H-1:60-M)', () => {
    expect(kemWrong(KEM, 0xdab3, 300)).toEqual([]);
  });
});
