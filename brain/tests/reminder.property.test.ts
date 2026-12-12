import { describe, expect, it } from 'vitest';
import { parseReminder } from '../src/remind';
import { seeded } from './seeded';

// Reminder parsing (findings 54-56 and the weekday/date cases), over generated sentences: a day this parser cannot place
// is the LLM's (null), never a wrong concrete time; a relative time is exactly that far ahead; "H giờ kém M" is never H:00.
// Forms right today are plain `it`, so a regression shows; known-broken forms (findings 91, 92) have one `it.fails` each.
const NOWS = [[0, 5], [6, 30], [11, 59], [14, 0], [16, 30], [23, 50]].map(([h, m]) => new Date(2026, 11, 12, h!, m!).getTime());
const PREFIX = ['nhắc tôi', 'nhắc mình', 'Nhắc tôi', 'vega ơi nhắc tôi', 'làm ơn nhắc mình', 'remind me'];
const TASK = ['gọi mẹ', 'uống thuốc', 'đi chợ', 'họp nhóm', 'nộp bài'];
const TIME = ['lúc 8 giờ', '8 giờ sáng', '3 giờ chiều', 'lúc 7h30', '9h tối', '20:15'];
/** Days only the LLM can place, and that it gets today: weekdays, "ngày N", "ngày kia/mốt", weeks, months, English days. */
const DAYS = [
  'thứ hai', 'thứ 3', 'Thứ Tư', 'thứ năm', 'thứ sáu', 'thứ bảy', 'chủ nhật', 'Chủ Nhật', 'cn',
  'ngày 25', 'ngày 3', 'ngày kia', 'ngày mốt', 'tuần sau', 'tháng sau', 'cuối tuần',
  'monday', 'next friday', 'on sunday',
];
/** Finding 91: forms that are placed today or tomorrow instead. One `it.fails` each: when a fix makes one go red, drop its line here. */
const BROKEN_DAYS = ['ngày 25/12', '25/12', 'hôm 20/1', '1/6', 'mùng 5', 'mồng 1', 'mùng 10 tết'];
/** "kém" + minutes: digits go to the LLM today; finding 92: minutes in words are read as H:00. */
const KEM: [string, number][] = [['5', 5], ['10', 10], ['15', 15], ['20', 20], ['15 phút', 15]];
const BROKEN_KEM: [string, number][] = [['năm', 5], ['mười', 10], ['mười lăm', 15], ['một khắc', 15]];

/** Sentences with one of `days` before or after a time: the ones the parser places anyway. */
function dayLeaks(days: readonly string[], seed: number, n: number): string[] {
  const r = seeded(seed);
  const wrong = new Set<string>();
  for (let i = 0; i < n; i++) {
    const day = r.pick(days);
    const [a, b] = r.next() < 0.5 ? [day, r.pick(TIME)] : [r.pick(TIME), day];
    const t = `${r.pick(PREFIX)} ${a} ${b} ${r.pick(TASK)}`;
    const now = r.pick(NOWS);
    const got = parseReminder(t, now);
    if (got) wrong.add(`${t} → ${new Date(got.at).toString().slice(0, 21)}`);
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

  for (const day of BROKEN_DAYS) {
    it.fails(`finding 91: "${day}" goes to the LLM too`, () => {
      expect(dayLeaks([day], 0xdab1, 60)).toEqual([]);
    });
  }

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

  it('"H giờ kém M" with M in digits is never H:00 (the LLM or H-1:60-M)', () => {
    expect(kemWrong(KEM, 0xdab3, 300)).toEqual([]);
  });

  for (const kem of BROKEN_KEM) {
    it.fails(`finding 92: "kém ${kem[0]}" is never H:00`, () => {
      expect(kemWrong([kem], 0xdab3, 60)).toEqual([]);
    });
  }
});
