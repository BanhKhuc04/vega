import { describe, expect, it } from 'vitest';
import { parseReminder } from '../src/remind';
import { seeded } from './seeded';

// Reminder parsing (findings 54-56 and the weekday/date cases), over generated sentences: a day this parser cannot place
// is the LLM's (null), never a wrong concrete time; a relative time is exactly that far ahead; "H giờ kém M" is never H:00.
const NOWS = [[0, 5], [6, 30], [11, 59], [14, 0], [16, 30], [23, 50]].map(([h, m]) => new Date(2026, 11, 12, h!, m!).getTime());
const PREFIX = ['nhắc tôi', 'nhắc mình', 'Nhắc tôi', 'vega ơi nhắc tôi', 'làm ơn nhắc mình', 'remind me'];
const TASK = ['gọi mẹ', 'uống thuốc', 'đi chợ', 'họp nhóm', 'nộp bài'];
const TIME = ['lúc 8 giờ', '8 giờ sáng', '3 giờ chiều', 'lúc 7h30', '9h tối', '20:15'];
/** Days only the LLM can place: weekdays, dates, the lunar "mùng", day-month numbers. */
const DAYS = [
  'thứ hai', 'thứ 3', 'Thứ Tư', 'thứ năm', 'thứ sáu', 'thứ bảy', 'chủ nhật', 'Chủ Nhật', 'cn',
  'ngày 25', 'ngày 3', 'ngày kia', 'ngày mốt', 'tuần sau', 'tháng sau', 'cuối tuần',
  'mùng 5', 'mồng 1', 'mùng 10 tết', 'ngày 25/12', '25/12', 'hôm 20/1', '1/6',
  'monday', 'next friday', 'on sunday',
];

describe('reminder properties (seeded)', () => {
  // finding 91: "25/12", "ngày 25/12", "hôm 20/1", "mùng 5" pass as today or tomorrow. `it.fails` until it is fixed: then drop `.fails`
  it.fails('a day only the LLM can place never gives a concrete time', () => {
    const r = seeded(0xdab1);
    const wrong = new Set<string>();
    for (let i = 0; i < 600; i++) {
      const day = r.pick(DAYS);
      const [a, b] = r.next() < 0.5 ? [day, r.pick(TIME)] : [r.pick(TIME), day];
      const t = `${r.pick(PREFIX)} ${a} ${b} ${r.pick(TASK)}`;
      const now = r.pick(NOWS);
      const got = parseReminder(t, now);
      if (got) wrong.add(`${t} → ${new Date(got.at).toString().slice(0, 21)}`);
    }
    expect([...wrong].sort()).toEqual([]);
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

  // finding 92: "7 giờ kém mười lăm", "kém một khắc" (minutes in words) are read as 7:00. Drop `.fails` once fixed
  it.fails('"H giờ kém M" is never H:00 (the LLM or H-1:60-M)', () => {
    const r = seeded(0xdab3);
    const wrong = new Set<string>();
    const MINS: [string, number][] = [['5', 5], ['10', 10], ['15', 15], ['20', 20], ['năm', 5], ['mười', 10], ['mười lăm', 15], ['15 phút', 15], ['một khắc', 15]];
    for (let i = 0; i < 300; i++) {
      const h = r.int(1, 11);
      const [m, mins] = r.pick(MINS);
      const t = `${r.pick(PREFIX)} ${r.pick(['', 'lúc '])}${h} ${r.pick(['giờ', 'h'])} kém ${m}${r.pick(['', ' sáng', ' tối'])} ${r.pick(TASK)}`;
      const now = r.pick(NOWS);
      const got = parseReminder(t, now);
      if (got && new Date(got.at).getMinutes() !== 60 - mins) wrong.add(`${t} → ${new Date(got.at).toTimeString().slice(0, 5)}`);
    }
    expect([...wrong].sort()).toEqual([]);
  });
});
