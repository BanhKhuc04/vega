/**
 * A student's day (brief 0047), no AI: deadlines ("thứ sáu nộp báo cáo lab"), the timetable ("thứ 3 tiết 1-3 Giải tích
 * phòng D9") and spending ("ăn trưa 35k"). Parsed here, kept in the brain's SQLite, answered with built sentences. No AI
 * tool reads these tables, so they never reach any model.
 */
import { L } from './assistant';
import { greetVi, isMorning, startsDay } from './greet';
import type { Lang } from './assistant';
import { clash, dayOf } from './store';
import type { ClassRow, DaysOff, Deadline, Store } from './store';
import { remindsAtHour } from './remind';
import { readTable, runsOn } from './timetable';
import type { Timetable } from './timetable';
import { LONGEST_MIN, hours, parseSession, runningFocus, studiedText, subjectName } from './sessions';
import type { SessionCall } from './sessions';
import { asksFor, clip, fold, spokenNumbers } from './text';
import type { RainHour } from './weather';

export const CATEGORIES = ['ăn uống', 'đi lại', 'học tập', 'nhà ở', 'giải trí', 'mua sắm', 'khác'] as const;
export type Category = (typeof CATEGORIES)[number];

export type NewClass = Omit<ClassRow, 'id'>;

export type DayPart = 'sáng' | 'trưa' | 'chiều' | 'tối';
export type StudyCall =
  | SessionCall
  | { do: 'deadline_add'; title: string; day: string; said?: string } // `said`: read off the screen, held until the owner agrees
  | { do: 'deadline_list'; from: string; to: string; label: string }
  | { do: 'deadline_done'; id?: number; title?: string; dropped?: true } // `dropped`: deleted, not met
  | { do: 'plan' }
  | { do: 'plan_save'; sessions: Session[]; said: string } // held until the owner agrees, with the very hours that were read (0049 K6)
  | { do: 'plan_list' }
  | { do: 'plan_clear' }
  | { do: 'class_add'; class: NewClass }
  | ({ do: 'class_paste' } & Timetable)
  | { do: 'class_save'; classes: NewClass[]; said: string } // held until the owner agrees, like plan_save
  | { do: 'class_next'; subject: string } // "Giải tích học phòng nào", no day said
  | { do: 'class_list'; when: string; from?: string; part?: DayPart } // 'now', a day (or a part of it), or 'week': the week of `from`, else the whole timetable
  | { do: 'wake'; when: string } // when to get up on that day, from its first class
  /** The days from `from` to `to` by their classes: with none, with none in the morning, with any, or the fullest. */
  | { do: 'days_with'; kind: 'free' | 'late' | 'busy' | 'busiest'; from: string; to: string; label: string }
  | { do: 'day_free'; when: string; part?: DayPart }
  | { do: 'class_end'; when: string }
  | { do: 'prepare'; when: string } // the first class of that day and what is due on it
  /** Is there `subject` from `from` to `to` (`label`), or, with no `to`, when is it next. */
  | { do: 'class_find'; subject: string; from: string; to?: string; label?: string }
  /** One class on one day. `change` null: understood as a change, but not to what; `day` or `subject` missing: asked for. */
  | { do: 'class_change'; subject?: string; day?: string; change: 'off' | 'usual' | { start?: number; end?: number; periods?: string; room?: string } | null }
  /** No classes from `from` to `to`; `to` missing: asked for. */
  | { do: 'days_off'; from: string; to?: string; name?: string }
  | { do: 'off_save'; from: string; to: string; name?: string; said: string } // more than a day: held until the owner agrees
  | { do: 'days_on'; from: string; to?: string } // `to` missing: to the end of the days off that `from` is in
  | { do: 'off_clear'; name?: string }
  | { do: 'class_clear'; subject?: string }
  | { do: 'class_remind'; on: boolean }
  | { do: 'evening_remind'; on: boolean }
  | { do: 'rain_tomorrow'; part?: string }
  | { do: 'rain_later' } // past the forecast
  | { do: 'start_day' }
  | { do: 'spend_add'; amount: number; note: string; category: Category; more?: { amount: number; note: string; category: Category }[]; day?: string } // `day`: not today
  | { do: 'spend_when' }
  | { do: 'spend_sum'; from: string; to: string; label: string; category?: Category }
  | { do: 'spend_undo' }
  | { do: 'spend_limit' } // not kept here: said so;

/** An hour of work planned for the deadline `id`. */
export interface Session {
  id: number;
  at: number;
}

const DAY_MS = 86_400_000;
const WEEKDAY = ['chủ nhật', 'thứ hai', 'thứ ba', 'thứ tư', 'thứ năm', 'thứ sáu', 'thứ bảy'];
/** Brief 0047 D4: the deadline's reminders, the evening before and the morning of. */
const EVENING_H = 20;
const MORNING_H = 7;

/** Lower case without accents, one character for one (so an index in it is an index in the text): "Thứ Sáu" → "thu sau". */
export const flat = (s: string) => [...s.toLowerCase()].map((c) => (c === 'đ' ? 'd' : c.normalize('NFD').replace(/\p{M}/gu, ''))).join('');
export const atDay = (ms: number, plus = 0) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + plus).getTime();
};
export const toMs = (day: string) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))).getTime();
const B = '(?<![a-z0-9])';
const E = '(?![a-z0-9])';
const W = (s: string) => new RegExp(`${B}(?:${s})${E}`);
/** Same, with the accents kept: words that collide once folded ("thi"/"thì", "chi"/"chị", "hạn"/"hàn"). */
const WA = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, 'iu');

/** Folded, but a word whose marks make it another one is blanked: "món" is not "môn", "cơ học" not "có học", "ổn" not "ôn". */
const MARKED: Record<string, string> = { mon: 'môn', lop: 'lớp', tiet: 'tiết', co: 'có', hoc: 'học', on: 'ôn', thi: 'thi' };
export const flatStrict = (s: string) => flat(s.replace(/\p{L}+/gu, (w) => (flat(w) !== w.toLowerCase() && (MARKED[flat(w)] ?? w.toLowerCase()) !== w.toLowerCase() ? '#'.repeat(w.length) : w)));
/** Dishes, sports and the weather, also without marks: "mai an mon gi", "co mon gi ngon", "thoi tiet gi", "co tiet kiem". */
const NOT_LESSON = /(?<![a-z])(?:(?:an|nau|goi|uong|mua|choi|tap)\s+(?:(?:them|may|nhung)\s+)?mon|mon\s+(?:gi|nao)\s+(?:de\s+)?(?:ngon|an)|mon\s+an|thoi\s+tiet|tiet\s+(?:kiem|muc))(?![a-z])/;

const WD = String.raw`thu\s*(hai|ba|tu|nam|sau|bay|[2-7])|t([2-7])|(chu\s*nhat|cn)`;
const WD_NUM: Record<string, number> = { hai: 1, ba: 2, tu: 3, nam: 4, sau: 5, bay: 6 };
/** "thứ sáu" / "t6" / "cn" groups → 0–6 (0 = Sunday). */
const weekdayOf = (word?: string, digit?: string, sun?: string): number => (sun ? 0 : digit ? Number(digit) - 1 : (WD_NUM[word!] ?? Number(word) - 1));
/** "thứ sáu", "thứ sáu tuần sau", "thứ sáu này", and "thứ sáu tới" (which `parseStudy` marks as "nxt"). */
const WD_WHEN = String.raw`(?:${WD})(?:\s+(tuan\s+(?:sau|toi)|nxt|nay))?`;
/** "thứ sáu tới": folded, "tới" is also "tôi" ("thứ sáu tôi phải nộp…"), so it is marked first, letter for letter. */
export const NEXT_WD = /(?<![\p{L}\p{N}])((?:thứ\s*(?:hai|ba|tư|năm|sáu|bảy|[2-7])|t[2-7]|chủ\s*nhật|cn)\s+)tới(?!\p{L})/giu;
export const mondayOf = (now: number) => atDay(now, -((new Date(now).getDay() + 6) % 7));

/** A real date, or null ("31/2"). A date without a year that has passed this year is next year's. */
function dateOf(d: number, m: number, y: number | undefined, now: number): string | null {
  const year = y === undefined ? new Date(now).getFullYear() : y < 100 ? 2000 + y : y;
  const t = new Date(year, m - 1, d);
  if (t.getMonth() !== m - 1 || t.getDate() !== d) return null;
  if (y === undefined && t.getTime() < atDay(now)) return dateOf(d, m, year + 1, now);
  return dayOf(t.getTime());
}

const DAY_RE = new RegExp(
  [
    WD_WHEN,
    String.raw`(?:ngay\s+)?(\d{1,2})\s*[/-]\s*(\d{1,2})(?:\s*[/-]\s*(\d{2,4}))?`,
    String.raw`(?:ngay\s+)?(\d{1,2})\s+thang\s+(\d{1,2})(?:\s+nam\s+(\d{4}))?`,
    String.raw`ngay\s+(\d{1,2})`,
    String.raw`(hom nay|ngay mai|mai|ngay kia|ngay mot|tuan sau|tuan toi)`,
  ]
    .map((x) => `${B}(?:${x})${E}`)
    .join('|'),
);

/** The first day word in the folded text: the day and where the words are. Brief 0047 D3. */
export function parseDay(f: string, now: number): { day: string; index: number; length: number } | null {
  const m = DAY_RE.exec(f);
  if (!m) return null;
  const [, wdWord, wdDigit, wdSun, which, d1, m1, y1, d2, m2, y2, d3, word] = m;
  let day: string | null = null;
  if (wdWord || wdDigit || wdSun) {
    // "thứ sáu 15/1": the date says which Friday
    const rest = f.slice(m.index + m[0].length);
    const date = /^[\s,]*(?:ngay\s+\d|\d{1,2}\s*(?:\/|thang\s))/.test(rest) ? parseDay(rest, now) : null;
    if (date) return { day: date.day, index: m.index, length: m[0].length + date.index + date.length };
    const wd = weekdayOf(wdWord, wdDigit, wdSun);
    const ahead = (wd - new Date(now).getDay() + 7) % 7;
    // "thứ năm tới" said on a Thursday is not today
    day = dayOf(which?.startsWith('tuan') ? atDay(mondayOf(now), 7 + ((wd + 6) % 7)) : atDay(now, which === 'nxt' && ahead === 0 ? 7 : ahead));
  } else if (d1) day = dateOf(Number(d1), Number(m1), y1 ? Number(y1) : undefined, now);
  else if (d2) day = dateOf(Number(d2), Number(m2), y2 ? Number(y2) : undefined, now);
  else if (d3) {
    const n = new Date(now);
    day = dateOf(Number(d3), n.getMonth() + 1, n.getFullYear(), now);
    if (day && toMs(day) < atDay(now)) day = dateOf(Number(d3), n.getMonth() + 2 > 12 ? 1 : n.getMonth() + 2, n.getMonth() + 2 > 12 ? n.getFullYear() + 1 : n.getFullYear(), now);
  } else if (word) day = dayOf(atDay(now, word === 'hom nay' ? 0 : /mai/.test(word) ? 1 : /kia|mot/.test(word) ? 2 : 7));
  return day ? { day, index: m.index, length: m[0].length } : null;
}

/** A period for a question: today, tomorrow, this or next week or month, a weekday; `fallback` days ahead otherwise. */
export function rangeOf(f: string, now: number, past: boolean): { from: string; to: string; label: string } | null {
  const d = (ms: number) => dayOf(ms);
  if (W('hom nay').test(f)) return { from: d(now), to: d(now), label: 'Hôm nay' };
  if (W('hom qua').test(f)) return { from: d(atDay(now, -1)), to: d(atDay(now, -1)), label: 'Hôm qua' };
  if (W('tuan nay').test(f)) return { from: d(past ? mondayOf(now) : now), to: d(atDay(mondayOf(now), 6)), label: 'Tuần này' };
  if (W(`(?<!(?:${WD})\\s+)tuan (?:sau|toi)`).test(f)) return { from: d(atDay(mondayOf(now), 7)), to: d(atDay(mondayOf(now), 13)), label: 'Tuần sau' };
  if (W('tuan truoc').test(f)) return { from: d(atDay(mondayOf(now), -7)), to: d(atDay(mondayOf(now), -1)), label: 'Tuần trước' };
  const n = new Date(now);
  if (W('thang nay').test(f)) return { from: d(past ? new Date(n.getFullYear(), n.getMonth(), 1).getTime() : now), to: d(new Date(n.getFullYear(), n.getMonth() + 1, 0).getTime()), label: 'Tháng này' };
  if (W('thang truoc').test(f)) return { from: d(new Date(n.getFullYear(), n.getMonth() - 1, 1).getTime()), to: d(new Date(n.getFullYear(), n.getMonth(), 0).getTime()), label: 'Tháng trước' };
  if (!past && W('ngay kia').test(f)) return { from: d(atDay(now, 2)), to: d(atDay(now, 2)), label: 'Ngày kia' };
  if (W('hom kia').test(f)) return { from: d(atDay(now, -2)), to: d(atDay(now, -2)), label: 'Hôm kia' };
  if (W('ngay mai|mai').test(f)) return { from: d(atDay(now, 1)), to: d(atDay(now, 1)), label: 'Mai' };
  const wd = new RegExp(`${B}(?:${WD_WHEN})${E}`).exec(f);
  if (wd) {
    const day = parseDay(wd[0], now)!.day;
    return { from: day, to: day, label: `${cap(WEEKDAY[new Date(toMs(day)).getDay()]!)} ${short(day)}` };
  }
  // "ngày mốt", "ngày 28", "28/12"; not the "1-3" of "tiết 1-3"
  const date = past ? null : parseDay(f, now);
  if (date && /ngay|thang|\//.test(f.slice(date.index, date.index + date.length))) return { from: date.day, to: date.day, label: `Ngày ${short(date.day)}` };
  return null;
}

// --- the owner's words → a StudyCall ---

const QUESTION = WA('gì|gi|nào|nao|không|khong|chưa|bao giờ|mấy|sao|hả|nhỉ|bao nhiêu|bao nhieu');
// "kiểm tra" alone is "check" ("kiểm tra giúp mình mấy cái repo"): only a test when named as one
const DEADLINE_WORD = WA('(?<!(?:giới|vô|hữu|quyền|gia|đáo|thời|kỳ|gioi|vo|huu|quyen|gia|dao|thoi|ky) )(?:hạn|han)(?! (?:hán|chế|hẹp|han|che|hep))|deadline|nộp|nop|thi|bài kiểm tra|bai kiem tra|kiểm tra (?:giữa|cuối|\\d+)|kiem tra (?:giua|cuoi|\\d+)');
/** Without marks "thi" is mostly "thì": an exam after a day or its subject, or before a day, never in an "if". */
const THEN = /(?<=(?<![a-z0-9])(?!(?:toi|minh|em|phai|can|se|co|lich|ky|di|mai|kia|mot|nay|sau|hai|ba|tu|nam|bay|nhat|cn|on|sap|cac|[\d/]+)\s)[a-z0-9/]+\s+)thi(?!\s+(?:thu|ngay|mai|tuan|cuoi|giua|hom|vao|\d|t\d|cn|chu)(?![a-z]))(?![a-z])|(?<![a-z])thi(?=\s+(?:sao|the nao)(?![a-z]))|(?<=(?<![a-z])neu\s.*)thi(?![a-z])/gi;
/** "sữa hết hạn uống được không" is about food or medicine, not the owner's deadlines. */
const EXPIRED = /(?<!\p{L})(?:(?:hết|quá|còn) hạn|hạn (?:sử dụng|dùng))(?! nộp).*(?<!\p{L})(?:ăn|uống|dùng|xài|bôi|sao)(?!\p{L})/iu;
const namesDeadline = (text: string) => !EXPIRED.test(text) && DEADLINE_WORD.test(flat(text) === text.toLowerCase() ? text.replace(THEN, ' ') : text);
/** Words around a deadline's title: "hạn nộp đồ án là 15/1" → "đồ án". */
const LEAD = /^(?:(?:tuần|tuan|tháng|thang)\s+(?:này|nay|sau|tới|toi)|(?:tôi|toi|mình|minh|tớ|em)(?=\s+(?:phải|phai|cần|sẽ|có|nộp|nop|thi)(?:\s|$))|phải|phai|cần|sẽ|có|(?:hạn|han)(?:\s+(?:nộp|nop|chót|chot|cuối|cuoi))?|deadline|nộp|nop|là|la|vào|vao|ngày|ngay|:|,|-)(?:\s+|$)/iu;
const TAIL = /(?:^|\s+)(?:hạn|han|nộp|nop|là|la|vào|vao|ngày|ngay|nhé|nhe|nha|nhá|trước|truoc|:|,|-|\.)$/iu;
const NOT_OURS = /^(?:(?:(?:đã\s+|làm\s+)?xong|hoàn thành|xoá|xóa|bỏ|thêm|ghi)\s+việc:?|nhắc|nhac|remind|thêm lịch|them lich|tạo lịch|tao lich|đặt lịch|dat lich|nhớ|nho là|nhớ là)(?:\s|$)/iu;
/** "thêm nộp báo cáo thứ sáu vào việc cần làm", "xoá sữa 35k khỏi danh sách mua": the lists' (lists.ts), whatever the item says. */
const ON_A_LIST = /^(?:thêm|ghi|cho|xoá|xóa|bỏ|gạch)\s.+\s(?:vào|khỏi)\s+(?:danh sách\s+(?:mua|đi chợ|việc)|việc (?:cần|phải) làm)(?!\p{L})/iu;
/** "đặt hạn mức tháng này 3 triệu", "tháng này chỉ được tiêu 3 triệu": a limit, neither a deadline nor money spent. */
const LIMIT = WA('hạn mức|han muc|ngân sách|ngan sach|định mức|(?:giới hạn|gioi han|mức)\\s+(?:chi tiêu|chi tieu|chi|tiêu|tháng|thang|tuần|tuan|ngày|ngay)|(?:tiêu|chi|xài)\\s+(?:tối đa|nhiều nhất|không quá|dưới|quá)|chỉ\\s+(?:được|nên|cho)\\s+(?:phép\\s+)?(?:tiêu|chi|xài)');
const SETS = /^(?:đặt|dat|để|cài|cai|tạo|tao|thêm|them|sửa|sua|đổi|doi|tăng|tang|giảm|giam|xoá|xóa|xoa|bỏ|bo|huỷ|hủy|huy)\s/iu;

function deadlineTitle(text: string): string {
  let t = text.replace(/\s+/g, ' ').trim();
  for (let prev = ''; prev !== t; ) {
    prev = t;
    t = t.replace(LEAD, '').replace(TAIL, '').trim();
  }
  return clip(t, 100);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = `(${MONTHS.join('|')})[a-z]*\\.?`;
const monthNo = (m: string) => MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1;
const DUE_WORD = W('han|deadline|nop|truoc|due|closes|until|cham nhat|muon nhat');
const AN_HOUR = /(?:(?:lúc|vào|at)\s+)?(?<![\d/])\d{1,2}(?:\s*[:h]\s*\d{2}(?::\d{2})?|\s*h(?!\p{L})|\s*giờ(?:\s+\d{1,2}(?:\s+phút)?)?)(?:\s*(?:AM|PM|sáng|trưa|chiều|tối|đêm)(?!\p{L}))?/giu;
/** Words round a deadline in a message or on a course page that are no part of its name. */
const NOTICE_LEAD = /^(?:(?:các em|các bạn|cả lớp|lớp mình|mọi người|sinh viên|mn|thông báo|lưu ý|chú ý|nhắc nhở|nhớ|hãy|vui lòng|yêu cầu|phải|cần|gửi|hoàn thành|đến hạn|hết hạn|tới hạn|hạn cuối|due|is due|due date|closes|opened|submit|submission|@\S+)(?!\p{L})|[^\p{L}\p{N}]+)\s*/iu;
const NOTICE_TAIL = /(?:\s+(?:trước|muộn nhất|chậm nhất|là|vào|lúc|đến|đến hạn|hết hạn|hạn cuối|nhé|nha|ạ|is due|due|due date|by|on|before|until)|[^\p{L}\p{N})]+)$/iu;
/** Where the name ends ("… nộp trên Teams nha", "Quiz 3 closes"), and what may stand before it ("thầy bảo deadline …"). */
const NOTICE_REST = /[\s,:]+(?:(?:được |sẽ )?(?:dời|chuyển|lùi|gia hạn)|nộp(?=\s+(?:trên|qua|chậm|muộn|tại|ở|trước|vào|\s|$))|chậm nhất|muộn nhất|trên (?:lms|teams|moodle|classroom|elearning|drive)|nhé|nha|closes|is due|phòng)(?!\p{L}).*$/iu;
const NOTICE_TALK = /^.*(?<!\p{L})(?:deadline|hạn nộp|nộp)\s+(?=\p{L})/iu;
function noticeTitle(text: string): string {
  let t = text.replace(/\s+/g, ' ').trim().replace(NOTICE_REST, '').replace(NOTICE_TALK, '');
  for (let prev = ''; prev !== t; ) {
    prev = t;
    t = deadlineTitle(t.replace(NOTICE_LEAD, '').replace(NOTICE_TAIL, ''));
  }
  return /\p{L}{2}/u.test(t) ? t : '';
}
/** The deadline in words that stand on the screen: its day, what is due ('' when not said there), and the word for a day that counts from today ("mai"). */
export function readDue(input: string, now: number): { title: string; day: string; word?: string } | null {
  const text = input
    .normalize('NFC')
    .replace(/[<>\p{C}]+/gu, ' ')
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, y, m, d) => `${Number(d)}/${Number(m)}/${y}`)
    .replace(/(\d{1,2})\s+tháng\s+(\d{1,2}),?\s+(?:năm\s+)?(\d{4})/giu, '$1/$2/$3')
    .replace(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH},?\\s+(\\d{4})\\b`, 'gi'), (_, d, m, y) => `${d}/${monthNo(m)}/${y}`)
    .replace(new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?`, 'gi'), (_, m, d, y) => `${d}/${monthNo(m)}${y ? `/${y}` : ''}`)
    .replace(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b,?/gi, ' ')
    .replace(AN_HOUR, ' ')
    .replace(/\s+/g, ' ');
  const f = flat(text);
  const days: { day: string; index: number; end: number; exact: boolean; due: boolean }[] = [];
  for (let from = 0; ; ) {
    const d = parseDay(f.slice(from), now);
    if (!d) break;
    const index = from + d.index;
    const end = index + d.length;
    days.push({ day: d.day, index, end, exact: /\d\s*(?:[/-]|thang)\s*\d/.test(f.slice(index, end)), due: DUE_WORD.test(f.slice(Math.max(0, index - 40), index)) });
    from = end;
  }
  const rank = (d: (typeof days)[number]) => Number(d.exact) * 2 + Number(d.due);
  const best = days.sort((a, b) => rank(b) - rank(a) || a.index - b.index)[0];
  if (!best) return null;
  // the sentence it stands in; a point inside "8.1" or "v2.0" ends none
  const start = Math.max(...[...text.slice(0, best.index).matchAll(/[.!?;|•](?=\s)/g)].map((m) => m.index + 1), 0);
  const stop = /[.!?;|•](?:\s|$)/.exec(text.slice(best.end));
  const title = noticeTitle(`${text.slice(start, best.index).replace(/\($/, '')} ${text.slice(best.end, stop ? best.end + stop.index : undefined).replace(/^\s*\((?:thứ [^)]*|chủ nhật|cn|t\d)\)|^\)/iu, '')}`);
  return { title, day: best.day, ...(!best.exact && { word: text.slice(best.index, best.end) }) };
}

/** One line of a timetable: weekday, periods or clock times, subject, room. */
const CLASS_RE = new RegExp(
  String.raw`^\s*(?:[-•*+]\s*)?(?:${WD})\s*[,:.-]?\s*(?:tu\s+)?(?:(?:tiet|t)\s*(\d{1,2})(?:\s*(?:-|–|den|toi)\s*(?:tiet\s*)?(\d{1,2}))?|(\d{1,2})\s*(?:h|gio|g|:)\s*(\d{2})?\s*(?:-|–|den|toi)\s*(\d{1,2})\s*(?:h|gio|g|:)?\s*(\d{2})?)\s*[,:.-]?\s*(\S.*)$`,
);
/** Brief 0047 D6: when tiết n starts, as minutes of the day (tiết 1–6 from 07:00, 7–12 from 12:30, 13–15 from 18:00; 50 minutes each). */
// shortcut: one fixed table for every school; add a setting if the owner's school keeps other hours
export const periodStart = (n: number) => (n <= 6 ? 420 : n <= 12 ? 750 : 1080) + 50 * ((n - 1) % 6);

function parseClass(line: string): NewClass | null {
  const f = flat(line);
  const m = CLASS_RE.exec(f);
  if (!m) return null;
  const [, wdWord, wdDigit, wdSun, p1, p2, h1, min1, h2, min2] = m;
  const weekday = weekdayOf(wdWord, wdDigit, wdSun);
  let start: number;
  let end: number;
  let periods: string | null = null;
  if (p1) {
    const a = Number(p1);
    const b = p2 ? Number(p2) : a;
    if (a < 1 || b < a || b > 15) return null;
    [start, end, periods] = [periodStart(a), periodStart(b) + 50, a === b ? String(a) : `${a}-${b}`];
  } else {
    start = Number(h1) * 60 + Number(min1 ?? 0);
    end = Number(h2) * 60 + Number(min2 ?? 0);
    if (end <= start || end > 24 * 60 || Number(min1 ?? 0) > 59 || Number(min2 ?? 0) > 59) return null;
  }
  let rest = line.slice(m.index + m[0].length - m[m.length - 1]!.length).trim();
  if (namesDeadline(rest)) return null; // "thứ 6 tiết 3 kiểm tra giữa kỳ" is a deadline, not a weekly class
  let room: string | null = null;
  const r = /\s*(?:[,(-]\s*)?(?:phòng|phong|p\.|tại|tai)\s*(\S+)\)?\s*$/iu.exec(rest) ?? /\s+\(?(\p{L}{1,3}\d[\w.-]*)\)?$/u.exec(rest);
  if (r) {
    room = clip(r[1]!, 30);
    rest = rest.slice(0, r.index);
  }
  const subject = clip(rest.replace(/^[\s,:.-]+|[\s,:.-]+$/g, '').replace(/^(?:học\s+)?môn\s+|\s+(?:ở|tại)$/giu, ''), 80);
  return subject ? { weekday, start, end, periods, subject, room } : null;
}

/** A line that is only a weekday ("Thứ 2", "Thứ hai:", "**CN**"): the day of the lines under it that name none. */
const DAY_HEADING = new RegExp(String.raw`^\W*(?:${WD})\W*$`);
/** A line that names a day itself, by a weekday first or anywhere in full, or by a date: never given the heading's day. */
const NAMES_DAY = new RegExp(String.raw`^\W*(?:${WD})${E}|${B}(?:thu\s*(?:hai|ba|tu|nam|sau|bay|[2-7])|chu\s*nhat|\d{1,2}/\d{1,2})${E}`);
/** Under a weekday, "Sáng:" is still that day; any other line ending in ":" starts something else. */
const DAY_PART = /^\W*(?:buoi\s+)?(?:sang|trua|chieu|toi)\W*$/;
/** What a day's plan says and a timetable does not, read only under a heading: "9h-10h họp nhóm", "tiết 4-6 nghỉ". */
const NOT_A_CLASS = /^(?:họp|gặp|hẹn|khám|gọi|ăn|đi|đón|nghỉ|trống)(?!\p{L})/iu;

export const MAX_CLASSES = 60;
/**
 * A pasted timetable: one class per line or between semicolons, its parts apart by spaces, tabs or commas. `unread`: every
 * line that will not be stored, word for word: not understood, or at the start time of another class in the same text.
 * With `headings`, a weekday on its own line is the day of the lines under it, until a line that speaks of another day; none
 * is after a line about exams or deadlines ("Lịch thi:"), whose dates are not weekly. A copied table goes to `readTable`.
 */
export function readTimetable(input: string, headings = true, week?: string): Timetable {
  const table = readTable(input, week);
  if (table) return table;
  const classes: NewClass[] = [];
  const unread: string[] = [];
  let under: string | null = null;
  for (const line of input.normalize('NFC').split(/[\r\n;]+/).map((l) => l.trim()).filter(Boolean)) {
    const text = spokenNumbers(line.replace(/[\s.!]+$/, ''));
    const f = flat(text);
    if (headings && DAY_HEADING.test(f)) {
      under = f.replace(/^\W+|\W+$/g, '');
      continue;
    }
    let c = parseClass(text);
    if (c) {
      if (under && parseClass(`${under} tiết 1 x`)?.weekday !== c.weekday) under = null; // whose day is the next line? not guessed
    } else if (under && !NAMES_DAY.test(f)) {
      c = parseClass(`${under} ${text.replace(/^[-•*+]\s*/, '')}`);
      if (c && NOT_A_CLASS.test(c.subject)) c = null;
    }
    if (!c) {
      if (namesDeadline(text) && !/^\W*(?:tiet\s*|t)?\d/.test(f)) headings = false;
      if (!headings || NAMES_DAY.test(f) || parseDay(f, 0) || (/:$/.test(f) && !DAY_PART.test(f))) under = null;
    }
    if (c && classes.some((k) => sameClass(k, c))) continue;
    if (c && classes.length < MAX_CLASSES && !classes.some((k) => sameStart(k, c))) classes.push(c);
    else unread.push(line);
  }
  return { classes, unread };
}
const sameStart = (a: NewClass, b: NewClass) => a.weekday === b.weekday && a.start === b.start;
const sameClass = (a: NewClass, b: NewClass) => sameStart(a, b) && a.end === b.end && String(a.weeks) === String(b.weeks) && fold(a.subject) === fold(b.subject) && fold(a.room ?? '') === fold(b.room ?? '');
/** What is not stored yet. A class at the start time of a stored one, in a week of both, takes its place (Store.addClass): `replaces`. */
export function newClasses(store: Store, classes: NewClass[]): { fresh: NewClass[]; replaces: ClassRow[] } {
  const stored = store.classes();
  const fresh = classes.filter((c) => !stored.some((k) => sameClass(k, c)));
  return { fresh, replaces: stored.filter((k) => fresh.some((c) => clash(k, c))) };
}
const STARTS_WITH_DAY = new RegExp(`^\\s*(?:[-•*+]\\s*)?(?:${WD})${E}`);

const AMOUNT = /(?<![\w.,])(\d+(?:[.,]\d+)*)\s*(k|nghin|ngan|tr|trieu|cu|d|dong|vnd)(?:\s*(\d{1,3})(?:\s*(k|nghin|ngan)(?![a-z]))?)?(?![a-z])|(?<![\w.,])(\d{1,3}(?:[.,]\d{3})+|\d+000)\s*$/;
const UNIT: Record<string, number> = { k: 1e3, nghin: 1e3, ngan: 1e3, tr: 1e6, trieu: 1e6, cu: 1e6, d: 1, dong: 1, vnd: 1 };

/** "35k", "50 nghìn", "2tr5", "1 triệu 2", "1 triệu 50 nghìn", "35.000đ", "35000" → đồng; on the folded text. */
export function parseAmount(f: string): { amount: number; index: number; length: number } | null {
  const m = AMOUNT.exec(f);
  if (!m) return null;
  const [, num, unit, extra, thousands, bare] = m;
  const unitMs = unit ? UNIT[unit]! : 1;
  // đồng and a bare amount are whole: their dots and commas group thousands; with k or triệu they are decimals ("1,5tr")
  const n = unitMs === 1 ? Number((num ?? bare)!.replace(/[.,]/g, '')) : Number(num!.replace(',', '.'));
  const amount = Math.round(n * unitMs + (extra ? (thousands ? Number(extra) * 1e3 : (Number(extra) * unitMs) / 10 ** extra.length) : 0));
  return Number.isFinite(amount) && amount >= 1000 && amount <= 1e9 ? { amount, index: m.index, length: m[0].length } : null;
}

/** First category with a word in the note; the order settles overlaps ("mua sách" is study, "tiền nước" is home). */
const CATEGORY_WORDS: [Category, RegExp][] = [
  ['nhà ở', W('tien (?:dien|nuoc|nha|tro|mang|phong)|tro|thue nha|internet|wifi|gas|dien nuoc')],
  ['học tập', W('hoc phi|sach|giao trinh|photo|in tai lieu|tai lieu|vo|but|khoa hoc|hoc them|lab')],
  ['đi lại', W('xang|grab|xe om|taxi|xe buyt|bus|ve xe|gui xe|sua xe|rua xe|ve tau|ve may bay|gojek|xanh sm')],
  ['ăn uống', W('an|com|pho|bun|mi|mien|banh|canh|xoi|chao|cafe|ca phe|cf|tra sua|tra da|nuoc|uong|nhau|lau|che|kem|do an|trua|an vat|bia|sinh to|hoa qua|trai cay|di cho|rau|thit|gao|tom|hai san|trung ga')],
  ['giải trí', W('phim|game|netflix|spotify|youtube|karaoke|du lich|choi|xem')],
  ['mua sắm', W('quan|ao|giay|dep|tui|shopee|lazada|tiki|tiktok shop|my pham|do dung|mua')],
];
const CATEGORY_NAMES: [Category, RegExp][] = CATEGORIES.map((c) => [c, W(fold(c))]);
export const categoryOf = (note: string): Category => CATEGORY_WORDS.find(([, r]) => r.test(flat(note)))?.[0] ?? 'khác';

const PAID = WA('mua|trả|đóng|nộp|tiêu|xài|đổ|nạp|gửi xe|ăn|uống|tốn|mất|hết|chi');
/** A price, an opinion, a plan, money coming in or someone else's: "cái laptop này 25 triệu", "tôi muốn mua áo 300k", "mẹ cho 500k". */
const PRICE = WA(String.raw`(?<!(?:hôm|sáng|trưa|chiều|tối|tuần|tháng|năm) )(?:này|kia|đó|đấy|ấy)|đắt|rẻ|mắc|chặt chém|đáng|muốn|định|tính mua|dự định|sắp|sẽ|nếu|nghe nói|nghe bảo|lương|thưởng|trúng|(?:mẹ|bố|ba|má|bà|ông|chị|anh|cô|chú) (?:mới |vừa )?(?:cho|gửi|chuyển)|nợ (?:tôi|mình|anh)|(?:bạn|vợ|chồng|em trai|em gái|anh trai|chị gái|con) (?:tôi|mình|anh)|một (?:lượng|chỉ|mét|cân|ký|kg)|tỷ|tỉ|thì|cơ`);
/** Big money with no word of paying is a price too; better not written than millions wrongly in the month's total. */
const NOT_PAID = WA(String.raw`suýt|xém|may mà|may là|chưa|không|chẳng|đừng|khỏi|được giảm|nhặt được|tìm (?:lại|thấy|được|ra)|lấy lại|kiếm được|(?:trả|gửi|chuyển|đưa|biếu|tặng|lì xì|hoàn) (?:lại )?(?:cho )?(?:tôi|mình|anh(?= \d))|(?:ngày|hồi|thời|thuở) (?:xưa|trước|đó|nhỏ|bé|sinh viên)|xưa|trước (?:đây|kia)|bán được|hoàn tiền|hoàn lại|trả lại|để dành|dành dụm|tiết kiệm|dư|thừa|trong (?:ví|túi|người|tài khoản|thẻ)|số dư`);
/** "mẹ mua áo 300k", "bạn Nam ăn hết 50k": somebody else paid. */
const THEY_PAID = /^(?:(?:hôm qua|hôm nay|(?:sáng|trưa|chiều|tối) (?:nay|qua))[\s,]+)?(?:mẹ|bố|ba|má|bà|ông|chị|cô|chú|bác|dì|cậu|vợ|chồng|con|bạn|nó|họ|người ta|hàng xóm|thằng|đứa)(?:\s+(?!cho)\p{L}+){0,2}?\s+(?:(?:vừa|mới|đã|lại)\s+)*(?:mua|trả|đóng|nộp|tiêu|xài|đổ|nạp|gửi|ăn|uống|tốn|mất|hết|chi)(?!\p{L})/iu;
/** "tôi còn 200k", "trong ví còn lại 1 triệu": money left. "ăn 40k còn xăng 50k" joins two purchases. */
const LEFT_OVER = /(?<!\p{L})(?<!giảm\s+)còn(?:\s+(?:lại|đúng|mỗi|có|được|khoảng|tầm|chừng|hơn|gần|những|tận))*\s*$/iu;
const notSpent = (text: string, amount: number) => PRICE.test(text) || NOT_PAID.test(text) || THEY_PAID.test(text) || (WA('giá').test(text) && !PAID.test(text)) || (amount >= 5e6 && !PAID.test(text) && categoryOf(text) === 'khác');

type Spent = { amount: number; note: string; category: Category };
/** "ăn trưa 40k, đổ xăng 50k", "35k ăn sáng, 50k xăng": each amount with its own words. Null: an amount with no words. */
/** The day of a purchase: undefined today, null not sure (asked), '' still to come (nothing spent). */
function spendDay(text: string, f: string, now: number): string | undefined | null | '' {
  // "tiền trọ tháng 1", "đóng tiền điện tháng trước": the month of the bill, not of the paying
  const bill = /(?:tiền|học phí|cước|phí)(?:\s+\p{L}+){0,3}?\s+(tháng\s+(?:\d{1,2}|trước|này|sau|rồi))(?![\d/])/iu.exec(text);
  if (bill) {
    const [from, to] = [bill.index + bill[0].length - bill[1]!.length, bill.index + bill[0].length];
    text = text.slice(0, from) + ' '.repeat(to - from) + text.slice(to);
    f = f.slice(0, from) + ' '.repeat(to - from) + f.slice(to);
  }
  // "sáng qua nhà bạn ăn 50k" went there, this morning
  const yesterday = /(?<!\p{L})(?:hôm|tối|đêm|chiều|trưa|sáng)\s+qua(?!\p{L})(?!\s+(?:nhà|chợ|bên|quán|chỗ|đường|siêu thị|cửa hàng|trường|tiệm))/iu.test(text) || /(?<![a-z0-9])hom qua(?![a-z0-9])/.test(f);
  const today = /(?<!\p{L})(?:hôm|sáng|trưa|chiều|tối)\s+nay(?!\p{L})|(?<!\p{L})vừa(?! (?:rồi|qua))(?!\p{L})/iu.test(text);
  if (yesterday) return today ? null : dayOf(atDay(now, -1));
  if (/(?<!\p{L})(?:ngày mai|mai|ngày kia|ngày mốt|(?:tuần|tháng) (?:sau|tới))(?!\p{L})/u.test(text)) return '';
  if (/(?<!\p{L})(?:hôm|bữa|tuần|tháng|năm)\s+(?:nọ|trước|ngoái|rồi|kìa)(?!\p{L})|(?<!\p{L})dạo trước(?!\p{L})/iu.test(text)) return null;
  const month = /(?<![a-z0-9/])thang\s+(\d{1,2})(?![\d/])/.exec(f)?.[1];
  if (month && Number(month) !== new Date(now).getMonth() + 1 && !/ngay\s+\d/.test(f)) return null;
  const date = parseDay(f, now);
  const said = date && f.slice(date.index, date.index + date.length);
  if (said && /ngay|thang|\//.test(said)) {
    // "ngày 25", "20/12": the one of this month or year that has passed; one still ahead is asked
    const [day, mm] = date.day.split('-').slice(1).reverse();
    const past = `${new Date(now).getFullYear()}-${/thang|\//.test(said) ? mm : dayOf(now).slice(5, 7)}-${day}`;
    return past < dayOf(now) ? past : past === dayOf(now) ? undefined : null;
  }
  const r = rangeOf(f, now, true);
  if (!r || (r.from <= dayOf(now) && r.to >= dayOf(now))) return undefined;
  // "thứ hai" is read as the next one: the last one only when said to be past
  return r.from === r.to && /(?<!\p{L})vừa (?:rồi|qua)(?!\p{L})/iu.test(text) ? dayOf(atDay(toMs(r.from), -7)) : r.to < dayOf(now) && r.from === r.to ? r.from : null;
}

function spendItems(text: string, f: string): Spent[] | null {
  const found: { amount: number; index: number; end: number }[] = [];
  for (let from = 0; from < f.length; ) {
    const a = parseAmount(f.slice(from));
    if (!a) break;
    found.push({ amount: a.amount, index: from + a.index, end: from + a.index + a.length });
    if (LEFT_OVER.test(text.slice(0, from + a.index))) return null;
    from += a.index + a.length;
  }
  const clean = (s: string) => clip(s.replace(/(?<!\p{L})(?:hôm|tối|đêm|chiều|trưa|sáng)\s+qua(?!\p{L})/giu, ' ').replace(/\s+/g, ' ').replace(/^(?:[\s,;:-]|ghi|hết|het|mất|mat|tốn|ton|là|la|giá|gia|và|rồi|với|còn)+(?=\s|$)|^[\s,;:-]+|(?:[\s,;:-]|hết|het|mất|mat|tốn|ton|là|la|nhé|nhe|nha|và|rồi)+$/giu, '').trim(), 80);
  const whole = [{ amount: found[0]!.amount, note: clean(`${text.slice(0, found[0]!.index)} ${text.slice(found[0]!.end)}`) }];
  const before = !!clean(text.slice(0, found[0]!.index));
  const items = found.length === 1 ? whole : found.map((a, i) => ({ amount: a.amount, note: clean(before ? text.slice(found[i - 1]?.end ?? 0, a.index) : text.slice(a.end, found[i + 1]?.index)) }));
  return items.every((x) => x.note) ? items.map((x) => ({ ...x, category: categoryOf(x.note) })) : null;
}

/** "đổ xăng năm chục" is fifty thousand, "ăn tối trăm rưỡi" 150: said for something bought, not a level ("âm lượng năm chục"). */
const cash = (line: string) => {
  if (categoryOf(line) === 'khác' || WA('âm lượng|độ sáng|mức|lên|xuống|đến|tới|còn|mở|bật|tắt|tua').test(line)) return line;
  if (/(?<!\p{L})(?:một|hai|ba|bốn|năm|sáu|bảy|tám|chín)\s+(?:chục|trăm)$/iu.test(line)) return `${line} nghìn`;
  const m = /(?<!\p{L})(?:(một|hai|ba|bốn|năm|sáu|bảy|tám|chín)\s+)?(trăm|triệu)\s+(rưỡi|mốt|một|hai|ba|bốn|tư|năm|lăm|sáu|bảy|tám|chín)(?=$|\s+(?:rồi|nhé|nha|em|ạ)$)/iu.exec(line);
  if (!m) return line;
  const n = (w: string | undefined, none: number) => (w ? (/^(?:rưỡi|lăm|năm)$/iu.test(w) ? 5 : /^mốt$/iu.test(w) ? 1 : /^tư$/iu.test(w) ? 4 : ['', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'].indexOf(w.toLowerCase())) : none);
  return `${line.slice(0, m.index)}${(n(m[1], 1) * 100 + n(m[3], 0) * 10) * (/triệu/iu.test(m[2]!) ? 10 : 1)}k`;
};

// --- one class on one day: "mai nghỉ Giải tích", "thứ sáu này Giải tích dời sang 14 giờ" ---

const LINK = '(?:sang|qua|thành|thanh|đến|den|tới|toi|lên|len|xuống|xuong|vào|vao|lúc|luc|ở|tại|tai)';
const MOVE = new RegExp(String.raw`^(.*?)(?:^|\s)(?:đổi|doi|dời|chuyển|chuyen|học(?=\s+(?:ở|tại|phòng|lúc)\s)|hoc(?=\s+(?:o|tai|phong|luc)\s))(?=\s)(.*?)(?:\s${LINK}\s+(.+))?$`, 'iu');
const KEEP = /^(.*?)(?:^|\s)(?:(?:vẫn|van)\s+(?:(?:phải|phai|còn|con|đi|di)\s+)?(?:học|hoc|có|co)|(?:không|khong|thôi|thoi)\s+(?:nghỉ|nghi))(?:\s+(.*))?$/iu;
const AS_USUAL = /\s+(?:lại\s+)?(?:như\s+(?:cũ|thường(?:\s+lệ)?|bình thường)|bình thường|nhu\s+(?:cu|thuong|binh thuong)|binh thuong)$/iu;
const OFF = /^(.*?)(?:^|\s)(nghỉ(?:\s+học)?|nghi(?:\s+hoc)?|(?:không|khong)\s+(?:(?:phải|phai)\s+)?(?:học|hoc|có|co)|huỷ|hủy|huy)(?:\s+(.*))?$/iu;
/** What "nghỉ …" is followed by when it is no subject: a holiday, a break, work. Only asked when the timetable has no such subject. */
const REST = /^(?:\d|(?:lễ|tết|phép|làm|việc|ngơi|trưa|hè|đông|ốm|bệnh|ở|tại|sớm|bù|hết|cả|một|hẳn|noel|giáng sinh|chơi|ngủ|đi|để|tập|giữa|giải lao|tay|đến|tới|từ)(?!\p{L}))/iu;
const FILLER = /(?:^|\s+)(?:được|duoc|sẽ|thì|là|rồi|roi|nhé|nhe|nha|nhá|ạ|thôi|nữa|nua|luôn|vậy|em|:|,|-)$/iu;
const BEFORE_SUBJECT = /^(?:em|tôi|mình|minh|tớ|anh|sếp|môn|mon|lớp|lop|buổi|buoi|tiết|tiet|giờ|gio|lịch|lich|học|hoc|được|duoc|cho|thì|là|,|:|-)(?:\s+|$)/iu;
const CLOCK = /(?:^|\s)(?:tiet\s*(\d{1,2})(?:\s*(?:-|–|den|toi)\s*(?:tiet\s*)?(\d{1,2}))?|(\d{1,2})\s*(?:h|gio|g|:)\s*(\d{2})?(?:\s*phut)?(?:\s+(sang|trua|chieu|toi))?)(?![a-z0-9])/;

function strip(s: string, ...edges: RegExp[]): string {
  let t = s.replace(/\s+/g, ' ').trim();
  for (let prev = ''; prev !== t; ) {
    prev = t;
    for (const e of edges) t = t.replace(e, '').trim();
  }
  return t;
}
/** The subject as said is the stored one, or whole words of it: "giải tích" for "Giải tích 1". */
const sameSubject = (stored: string, said: string) => !!fold(said) && ` ${fold(stored)} `.includes(` ${fold(said)} `);

/** "14 giờ", "2 rưỡi chiều", "tiết 4-6", "phòng D5", or a time and a room; null when anything else is left over. */
function parseTarget(said: string): { start?: number; end?: number; periods?: string; room?: string } | null {
  const out: { start?: number; end?: number; periods?: string; room?: string } = {};
  let rest = said;
  const m = CLOCK.exec(flat(said));
  if (m) {
    const [, p1, p2, h, min, part] = m;
    if (p1) {
      const [a, b] = [Number(p1), Number(p2 ?? p1)];
      if (a < 1 || b < a || b > 15) return null;
      out.start = periodStart(a);
      if (p2) [out.end, out.periods] = [periodStart(b) + 50, `${a}-${b}`];
    } else {
      const hour = Number(h);
      // no class is at 2 in the morning: "2 giờ" is 14:00
      const pm = part === 'chieu' || part === 'toi' ? hour < 12 : part === 'sang' ? false : hour >= 1 && hour < 6;
      if (hour > 23 || Number(min ?? 0) > 59) return null;
      out.start = (hour + (pm ? 12 : 0)) * 60 + Number(min ?? 0);
    }
    rest = `${said.slice(0, m.index)} ${said.slice(m.index + m[0].length)}`;
  }
  rest = strip(rest, new RegExp(`^(?:${LINK}|giờ|gio|lịch|lich|học|hoc|,)(?:\\s+|$)`, 'iu'), new RegExp(`(?:^|\\s+)(?:${LINK}|,)$`, 'iu'));
  if (rest) {
    // "sang t7" is a day, not a room
    const r = /^(?:phòng|phong)\s+(\S+(?:\s+\S+)?)$/iu.exec(rest) ?? (W(WD).test(flat(rest)) ? null : /^(\p{L}{1,3}\d[\w.-]*)$/u.exec(rest));
    if (!r) return null;
    out.room = clip(r[1]!, 30);
  }
  return m || rest ? out : null;
}

/** "không nghỉ …" and "không phải đi học" are no question, "có phải đi học không" is. */
const asksOf = (text: string) => text.includes('?') || QUESTION.test(text.replace(/(?:không|khong)(?=\s+(?:(?:phải|còn|được|đi|phai|con|duoc|di)\s+)*(?:nghỉ|nghi|học|hoc|có|co)(?:\s|$))/giu, '')) || /\s(?:chứ|à)$/iu.test(text);

// --- no classes for a day or more: "thứ sáu này trường cho nghỉ", "nghỉ Tết từ 1/2 đến 14/2" ---

const HOLIDAY = 'tet(?: (?:nguyen dan|am lich|duong lich|ta|tay))?|he|le|dong|giua ky|noel|giang sinh|quoc khanh';
const SCHOOL = 'nha truong|truong|khoa|ca lop|ca truong|sinh vien';
/** The whole sentence but its days is made of these words, so "nghỉ làm", "nghỉ trưa" and "nghỉ 10 phút" are never days off. */
const OFF_WHO = `(?:(?:${SCHOOL}|${HOLIDAY}|nay|dip|ky|ca ngay|ca|em|toi|minh|sep|la|thi|duoc|cho|se|thong bao)\\s+)*`;
const OFF_ALL = new RegExp(`^${OFF_WHO}(?:nghi(?: hoc)?(?: (?:${HOLIDAY}))?|(?:khong|khoi)(?: phai)? di hoc)(?: (?:ca ngay|ca tuan|ca|het|o nha))*$`);
const ON_ALL = new RegExp(`^${OFF_WHO}(?:van (?:phai |duoc )?(?:di )?hoc|di hoc (?:lai|binh thuong|nhu thuong|nhu cu)|khong (?:con |duoc )?nghi(?: hoc)?|(?:bo|xoa|huy) (?:lich |ngay )?nghi(?: hoc)?)(?: (?:lai|binh thuong|nhu thuong|nhu cu|nua|ca ngay))*$`);
const OFF_CLEAR = new RegExp(`^(?:bo|xoa|huy) (?:(?:het|lich|dot|ky|ngay) )*nghi(?: hoc)?(?: (${HOLIDAY}))?$`);
const DAY_WORDS: Record<string, number> = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };

function parseDaysOff(text: string, f: string, now: number): StudyCall | null {
  // "văn học", "nghĩ" and "hội nghị" fold to the same words
  if (!W('nghi|di hoc|van hoc').test(f) || /(?<!\p{L})(?:văn|nghĩ|nghị)(?!\p{L})/iu.test(text) || asksOf(text)) return null;
  const g = f
    .replace(/(?<![a-z0-9])(mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)(?= thang \d)/g, (w) => String(DAY_WORDS[w]))
    .replace(/(?<![\d/-]|thang )(\d{1,2})\s*(?:-|–|den|toi)\s*(?:het\s+)?(?:ngay\s+)?(\d{1,2})\s*(?:\/|thang)\s*(\d{1,2})(?!\d)/, '$1/$3 den $2/$3') // "từ 1 đến 14/2"
    .replace(/(\d{1,2}\/\d{1,2})\s*[-–]\s*(?=\d{1,2}\/)/, '$1 den ');
  const a = parseDay(g, now);
  let span: { from: string; to?: string } | null = null;
  let rest = g;
  let range = false;
  const week = new RegExp(`${B}(?<!(?:${WD})\\s+)(?:het |ca )?tuan (?:nay|sau|toi)${E}`).exec(g);
  if (a && !g.startsWith('tuan', a.index)) {
    const head = g.slice(0, a.index);
    const said = g.slice(a.index, a.index + a.length);
    const after = g.slice(a.index + a.length);
    // "từ 20/12" said on 24/12 is this year's
    const from = toMs(a.day) > atDay(now, 275) ? `${Number(a.day.slice(0, 4)) - 1}${a.day.slice(4)}` : a.day;
    const link = /^\s*(?:-|–|den|toi)\s+(?:het\s+)?/.exec(after);
    const tail = link ? after.slice(link[0].length) : '';
    const b = link && parseDay(tail, now);
    if (b && b.index === 0) {
      const end = tail.slice(0, b.length);
      range = true;
      if (/tuan/.test(end)) span = { from: W(WD).test(said) && !/tuan/.test(said) ? parseDay(`${said} tuan sau`, now)!.day : from, to: b.day };
      else span = { from, to: /mai|kia|mot|hom nay/.test(end) ? b.day : parseDay(tail, toMs(from))!.day };
      rest = `${head} ${tail.slice(b.length)}`;
    } else {
      const open = /(?:^|\s)tu\s*$/.test(head);
      span = open ? { from } : { from, to: from };
      rest = `${head} ${after}`;
    }
  } else if (week) {
    const r = rangeOf(week[0], now, false)!;
    span = { from: r.from, to: r.to };
    rest = `${g.slice(0, week.index)} ${g.slice(week.index + week[0].length)}`;
  }
  rest = strip(rest.replace(/[,.:]/g, ' '), /^(?:tu|vao|em oi)(?:\s+|$)/, /(?:^|\s+)(?:tu|vao|nhe|nha|a|roi|em|day|thoi|luon)$/);
  const clear = !span && OFF_CLEAR.exec(rest);
  const holiday = W(HOLIDAY).exec(f);
  // "lễ" names no holiday in particular
  const name = holiday && holiday[0] !== 'le' ? { name: text.slice(holiday.index, holiday.index + holiday[0].length).replace(/^t/, 'T') } : {};
  if (clear) return { do: 'off_clear', ...(clear[1] && name) };
  if (!span) return null;
  if (ON_ALL.test(rest)) return { do: 'days_on', ...span };
  if (!OFF_ALL.test(rest)) return null;
  // "mai nghỉ", "mai nghỉ học" (which subject?) and "thứ sáu nghỉ Tết" (until when?) do not say a whole day off
  const whole = range || W(`${SCHOOL}|ca|di hoc|le`).test(rest) || (span.from !== span.to && W(`hoc|${HOLIDAY}`).test(rest));
  if (!whole) return null;
  return { do: 'days_off', ...span, ...name };
}

/** `f`: the folded text, as long as the text; `subjects`: those of the timetable, which tell a class from anything else moved or cancelled. */
function parseChange(text: string, f: string, now: number, subjects: string[]): StudyCall | null {
  const known = (s: string) => subjects.some((x) => sameSubject(x, s));
  // a room "T5" and "tiết 4-6" are not days
  const found = parseDay(f.replace(/(?<![a-z0-9])(?:phong\s+\S+|tiet\s+\d+(?:\s*-\s*\d+)?)/g, (x) => 'x'.repeat(x.length)), now);
  const day = found && !f.startsWith('tuan', found.index) ? found : null; // "tuần sau" alone names no day: asked for
  // "chiều mai Giải tích…" loses "chiều" with the day; "sang 3 giờ chiều mai" keeps it
  const before = day && text.slice(0, day.index).replace(/(?<!\d\s*(?:giờ|gio|h|g|:)\s*(?:\d{1,2}\s*)?)(?:^|(?<=\s))(?:buổi\s+)?(?:sáng|trưa|chiều|tối)\s*$/iu, '');
  const all = strip(day ? `${before} ${text.slice(day.index + day.length)}` : text, FILLER).replace(/\s+(?:vì|do|tại vì)\s.*$/iu, '');
  const pick = (...said: (string | undefined)[]) => said.map((s) => strip(s ?? '', FILLER, BEFORE_SUBJECT)).find(known);
  const call = (subject: string, change: (StudyCall & { do: 'class_change' })['change']): StudyCall => ({ do: 'class_change', subject: clip(subject, 80), ...(day && { day: day.day }), change });

  if (asksOf(text)) {
    const about = WA('nghỉ học|đi học').test(text) || (WA('nghỉ|vẫn (?:học|có)').test(text) && subjects.some((s) => ` ${fold(text)} `.includes(` ${fold(s)} `)));
    return about && day ? { do: 'class_list', when: day.day } : null;
  }
  const usual = strip(all, AS_USUAL);
  const keep = KEEP.exec(usual) ?? (usual !== all ? ['', usual.replace(/\s+(?:học|hoc)$/iu, '')] : null);
  if (keep) {
    const s = pick(keep[1], keep[2]);
    return s ? call(s, 'usual') : null;
  }
  const move = MOVE.exec(all);
  if (move) {
    const [, left, mid = '', to = ''] = move;
    const s = pick(left);
    if (s) return call(s, parseTarget(`${mid} ${to}`));
    // "đổi phòng Vật lý sang D5"
    const room = /^\s*(?:phòng|phong)\s+/iu.exec(mid)?.[0] ?? '';
    const s2 = pick(mid.slice(room.length));
    if (s2) return call(s2, parseTarget(room && !/^(?:phòng|phong)\s/iu.test(to) ? `phòng ${to}` : to));
  }
  const off = OFF.exec(all);
  if (!off) return null;
  const s = pick(off[1], off[3]);
  if (s) return call(s, 'off');
  if (!day || !/^ngh/iu.test(off[2]!) || strip(off[1]!, FILLER, BEFORE_SUBJECT)) return null;
  const said = strip(off[3] ?? '', FILLER, BEFORE_SUBJECT);
  if (said) return REST.test(said) ? null : call(said, 'off');
  return /h[oọ]c$/iu.test(off[2]!) ? { do: 'class_change', day: day.day, change: 'off' } : null; // "mai nghỉ học": which subject?
}

/** One word is also read with its marks, wherever they stand ("hoá", "hóa"): "họp" is not a part of "Toán tổ hợp". */
const letters = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim().split(' ').map((w) => [...w.normalize('NFD')].sort().join('')).join(' ')} `;
const namesSubject = (stored: string, said: string) => sameSubject(stored, said) && (fold(said).includes(' ') || flat(said) === said.toLowerCase() || letters(stored).includes(letters(said)));

const WHO = '(?:(?:em oi|em|toi|minh|to|anh|sep)\\s+)?';
const HAS = '(?:co|hoc)(?:\\s+(?:phai|di|hoc|lop|mon|tiet|buoi))*';
const WHEN = '(?:(?:vao\\s+)?(?:hom|ngay|buoi|luc|khi|thu)\\s+(?:nao|may)|bao gio)';
const END = '(?:\\s+(?:vay|the|a|nhi|em|ha|nua|tiep))*';
const ASK_DAY = [new RegExp(`^${WHO}${HAS}\\s+(.+?)\\s+(?:khong|ko|chu)${END}$`, 'd'), new RegExp(`^()(.+?)\\s+${HAS}\\s+(?:khong|ko|chu)${END}$`, 'd')];
const ASK_WHEN = [new RegExp(`^${WHEN}\\s+(?:thi\\s+)?${WHO}(?:lai\\s+)?${HAS}\\s+(.+?)${END}$`, 'd'), new RegExp(`^${WHO}(?:${HAS}\\s+)?(.+?)\\s+(?:${HAS}\\s+)?${WHEN}${END}$`, 'd')];

/** "mai có Cơ học không", "hôm nào có Giải tích", "bao giờ học Vật lý": only a subject of the timetable, and nothing else in the sentence. */
function parseAskSubject(text: string, f: string, now: number, subjects: string[]): StudyCall | null {
  const part = /(?<![a-z0-9])(?:sang|trua|chieu|toi)\s+(?:hom\s+)?nay(?![a-z0-9])/.exec(f);
  const week = new RegExp(`${B}(?<!(?:${WD})\\s+)(?:trong\\s+)?tuan (?:nay|sau|toi)${E}`).exec(f);
  const day = part ? { day: dayOf(now), index: part.index, length: part[0].length } : week ? null : parseDay(f, now);
  const at = day ?? (week && { index: week.index, length: week[0].length });
  const before = at ? text.slice(0, at.index).replace(/(?:^|(?<=\s))(?:buổi\s+)?(?:sáng|trưa|chiều|tối)\s*$/iu, '') : text;
  const rest = `${before} ${at ? text.slice(at.index + at.length) : ''}`.replace(/[\s?,]+/g, ' ').trim();
  const g = flat(rest);
  const subject = (res: RegExp[]) => {
    for (const re of res) {
      const at = re.exec(g)?.indices?.at(-1);
      const own = at ? rest.slice(...at) : '';
      if (!own || flat(own) === 'co') continue; // "mai co hoc khong"
      // "mai có học không" is not about "Cơ học"
      const s = [own, strip(own, BEFORE_SUBJECT)].find((x) => strip(x, BEFORE_SUBJECT) && subjects.some((k) => namesSubject(k, x)));
      if (s) return clip(s, 80);
    }
    return null;
  };
  const range = week && rangeOf(week[0], now, false);
  const next = !day && subject(ASK_WHEN);
  if (next) return { do: 'class_find', subject: next, from: range ? range.from : dayOf(now) };
  const there = at && subject(ASK_DAY);
  if (!there) return null;
  if (range) return { do: 'class_find', subject: there, from: range.from, to: range.to, label: range.label.toLowerCase() };
  return { do: 'class_find', subject: there, from: day!.day, to: day!.day, label: dayName(day!.day, now) };
}

const RAIN_TOMORROW = /^(?:(?:ngay )?mai (?:troi )?(?:(?:lieu )?co (?:the )?)?mua(?: khong| ko| chu| a| ha)(?: nhi| vay| a| em)?|troi (?:ngay )?mai (?:co )?mua khong|(?:troi )?co mua (?:ngay )?mai khong|(?:ngay )?mai (?:co )?(?:can|phai|nen) (?:mang|dem|mac) (?:theo )?(?:ao mua|o|du) khong)$/;
/** "mai có mưa không"; not "mai có mua không" (buy), which folds to the same words. */
const asksRainTomorrow = (text: string) => {
  const t = text.replace(/[\s?]+$/, '').replace(/\s+/g, ' ').toLowerCase();
  return RAIN_TOMORROW.test(flat(t)) && (t === flat(t) || !/(?<!\p{L})mua(?!\p{L})/u.test(t));
};

const RAIN = /^(?:(?:buoi )?(?:sang|trua|chieu|toi) )?(?:troi )?(?:(?:lieu )?co (?:the )?)?mua (?:khong|ko|chu|a|ha)(?: (?:nhi|vay|a|em))?$/;
/** What is left of "mai trời thế nào", "thời tiết ngày kia ra sao" without its day. */
const WEATHER = /^(?:(?:(?:du bao )?thoi tiet|troi)(?: (?:se )?(?:the nao|ra sao|sao|nhu the nao|co (?:dep|nang|lanh|nong) khong))?|(?:du bao )?thoi tiet)(?: (?:nhi|vay|a|em|ha))?$/;
/** Also "ngày kia có mưa không", "thứ hai có mưa không": the forecast kept knows today and tomorrow. */
function asksRain(text: string, f: string, now: number): 'rain_tomorrow' | 'rain_later' | null {
  if (asksRainTomorrow(text)) return 'rain_tomorrow';
  const d = parseDay(f, now);
  if (!d || d.day === dayOf(now) || (flat(text) !== text.toLowerCase() && !/(?<!\p{L})(?:mưa|trời|thời tiết)(?!\p{L})/iu.test(text))) return null;
  const rest = `${f.slice(0, d.index)} ${f.slice(d.index + d.length)}`.replace(/[\s?]+/g, ' ').trim();
  if (!RAIN.test(rest) && !WEATHER.test(rest)) return null;
  return d.day === dayOf(atDay(now, 1)) ? 'rain_tomorrow' : 'rain_later';
}

/** A study command of the owner, read before the lists and the device router; null = not one. `subjects`: of the timetable; `studied`: of the sessions too. */
export function parseStudy(input: string, now: number, subjects: string[] = [], studied: string[] = subjects): StudyCall | null {
  const lines = input.normalize('NFC').trim().replace(/[.!]+$/, '').split(/\r?\n/).map((l) => spokenNumbers(cash(l.trim()))).filter(Boolean);
  const text = lines[0] ?? '';
  const parts = input.split(/[\r\n;]+/).filter((l) => l.trim());
  const table = readTable(input);
  if (table) return { do: 'class_paste', ...table };
  if (parts.length > 1) {
    // days as headings may also be a list of things to do: here, unlike in the box for it, the text must speak of lessons
    const plain = readTimetable(input, false);
    const headed = readTimetable(input);
    const lessons = !NOT_OURS.test(text) && (W('thoi khoa bieu|tkb|lich hoc').test(flat(input)) || headed.classes.some((k) => k.periods) || headed.classes.every((k) => k.room));
    const t = headed.classes.length && (plain.classes.length || lessons) ? headed : plain;
    // a timetable in a shape not read here is still the owner's: said so, never left to an AI
    if (t.classes.length || parts.filter((l) => STARTS_WITH_DAY.test(flat(l.normalize('NFC'))) && !namesDeadline(l)).length > 1) return { do: 'class_paste', ...t };
    if (lines.length > 1) return null;
  }
  if (NOT_OURS.test(text) || ON_A_LIST.test(text)) return null;
  // without marks "trong tuần tôi có" is "tuần tới có"
  const f = flat(text.replace(/(?<=tuần )tôi(?!\p{L})/giu, 'anh').replace(NEXT_WD, '$1nxt'));
  const question = text.includes('?') || QUESTION.test(text);
  const adds = !question && !asksFor(text) && !WA('có nên|co nen|ở đâu|o dau').test(text); // a question or a topic to look up records nothing
  const rain = asksRain(text, f, now);
  if (rain === 'rain_tomorrow') return { do: rain, part: /(?<!\p{L})(sáng|trưa|chiều|tối)\s+mai(?!\p{L})/iu.exec(text)?.[1]?.toLowerCase() };
  if (rain) return { do: rain };
  if (startsDay(text, now)) return { do: 'start_day' };
  const session = parseSession(text, now, studied);
  if (session) return session;

  if (LIMIT.test(text) && !WA('ai|cloud|token|usd|đô').test(text) && (SETS.test(text) || parseAmount(f) || W('chi tieu|(?:thang|tuan) nay|hom nay').test(f))) return { do: 'spend_limit' };

  // brief 0049: the study plan, before the timetable ("lịch học" stays the timetable)
  const ask = f.replace(/[\s?]+$/, '');
  if (/^(?:lap|len|tao|xep)\s+(?:lai\s+)?ke hoach hoc(?: tap)?(?:\s+(?:lai|di|nhe|nha|a|em|(?:cho|giup)(?: (?:toi|minh|em|anh))?))*$/.test(ask)) return { do: 'plan' };
  if (/^(?:xoa|huy|bo)\s+(?:het\s+)?ke hoach hoc(?: tap)?(?:\s+(?:cua (?:toi|minh)|di|nhe))*$/.test(ask)) return { do: 'plan_clear' };
  if (/^(?:xem\s+|doc\s+)?ke hoach hoc(?: tap)?(?:\s+cua (?:toi|minh))?(?:\s+(?:co gi|co nhung gi|the nao|ra sao))?$/.test(ask)) return { do: 'plan_list' };

  // deadlines: done, list, add
  let m = /^(?:(?:đã|da)\s+)?(?:nộp xong|nop xong|xong|xoá|xóa|xoa|bỏ|bo|huỷ|hủy|huy)\s+(?:hạn|han|deadline)\s+(?:số\s+|so\s+)?#?(\d{1,6})$/iu.exec(text);
  const dropped = /^(?:x[oó]|b[oỏ]|hu)/iu.test(text) && { dropped: true as const }; // xoá, bỏ, huỷ
  if (m) return { do: 'deadline_done', id: Number(m[1]), ...dropped };
  m = /^(?:(?:đã|da)\s+nộp|(?:đã|da)\s+nop|nộp xong|nop xong|(?:đã|da)\s+thi xong|thi xong)\s+(.+?)(?:\s+(?:rồi|roi))?$/iu.exec(text) ?? /^(?:xoá|xóa|xoa|bỏ|bo|huỷ|hủy|huy)\s+(?:hạn|han|deadline)\s+(?:(?:nộp|nop)\s+)?(.+)$/iu.exec(text) ?? (question || parseAmount(f) ? null : /^(?:(?:tôi|anh|mình|em)\s+)?(?:(?:đã|vừa|mới)\s+)*(?:nộp|thi)\s+(?!tiền|phạt)(.+?)\s+(?:xong\s+)?rồi(?:\s+(?:nhé|nha|em|ạ))*$/iu.exec(text) ?? /^(?!(?:tôi|anh|mình|em|ai)\s)(.+?)\s+(?:(?:đã|tôi|anh|mình)\s+)*nộp\s+(?:xong\s+)?rồi(?:\s+(?:nhé|nha|em|ạ))*$/iu.exec(text));
  if (m && adds) return { do: 'deadline_done', title: clip(m[1]!, 100), ...dropped };
  // the answer to "sếp nộp chưa ạ?" (takeEveningMessage)
  if (!question && /^(?:(?:da|a|u|uh|ok|roi)\s+)?(?:(?:toi|minh|em|anh|sep)\s+)?(?:da\s+)?nop\s+(?:bai\s+)?(?:roi|xong)(?:\s+(?:roi|nhe|nha|a|em|day))*$/.test(ask)) return { do: 'deadline_done' };
  if (namesDeadline(text) && (question || W('xem|liet ke|danh sach|sap toi|sap den|cac han|nhung han|lich thi').test(f) || /^(?:hạn nộp|han nop|deadline|lịch thi|lich thi)(?:\s+(?:hôm nay|hom nay|mai|tuần này|tuan nay|tuần sau|tuan sau|tháng này|thang nay))?$/iu.test(text))) {
    if (!WA('tiêu|tieu|chi|xài|xai|học gì|hoc gi|điểm').test(text) && !parseAmount(f)) {
      const r = rangeOf(f, now, false) ?? { from: dayOf(now), to: dayOf(atDay(now, 30)), label: 'Sắp tới' };
      return { do: 'deadline_list', ...r };
    }
  }
  // "thứ sáu này 8 giờ sáng nhắc tôi nộp bài": the owner named the hour, so a reminder then, not a deadline with hours of its own
  if (adds && remindsAtHour(text, now)) return null;
  const day = adds && namesDeadline(text) ? parseDay(f, now) : null;
  if (day) {
    const title = deadlineTitle(`${text.slice(0, day.index)} ${text.slice(day.index + day.length)}`);
    // "deadline tuần sau", "hạn nộp tuần này": nothing but the day, so a question
    if (!title) {
      const r = rangeOf(f, now, false);
      if (r) return { do: 'deadline_list', ...r };
    } else if (toMs(day.day) >= atDay(now)) return { do: 'deadline_add', title, day: day.day };
  }

  // the timetable
  m = /^(tat|dung|bo|thoi|khong|bat)\s+(?:lai\s+)?nhac(?: nho)?(?: truoc)? gio hoc(?:\s+(?:nua|di|nhe|lai))*$/.exec(ask);
  if (m) return { do: 'class_remind', on: m[1] === 'bat' };
  // folded, "tối" is also "tôi" and "nhắc" is also "nhạc": those two are read with their marks
  m = /^(tat|dung|bo|thoi|khong|bat)\s+(?:lai\s+)?(?:gui\s+)?(?:tin nhan|tin|nhac nho|nhac|nhan tin|nhan)\s+(?:buoi\s+)?toi(?:\s+(?:nua|di|nhe|lai))*$/.exec(ask);
  if (m && (/tối/iu.test(text) || /buoi toi/.test(ask)) && !/nhạc/iu.test(text)) return { do: 'evening_remind', on: m[1] === 'bat' };
  if (/^(?:xoá|xóa|xoa)\s+(?:hết\s+|het\s+|toàn bộ\s+|toan bo\s+)?(?:thời khoá biểu|thời khóa biểu|thoi khoa bieu|tkb|lịch học|lich hoc)$/iu.test(text)) return { do: 'class_clear' };
  m = /^(?:xoá|xóa|xoa|bỏ|bo)\s+(?:môn|mon|lớp|lop)\s+(?:học\s+|hoc\s+)?(.+)$/iu.exec(text);
  if (m) return { do: 'class_clear', subject: clip(m[1]!, 80) };
  const change = namesDeadline(text) ? null : parseDaysOff(text, f, now) ?? parseChange(text, f, now, subjects);
  if (change) return change;
  // "mấy giờ tôi phải dậy": tomorrow, unless it is still night
  if (/(?<!\p{L})(?:phải|cần|nên)\s+(?:thức\s+)?dậy(?!\p{L})/iu.test(text) && WA('mấy giờ|lúc nào|khi nào').test(text)) return { do: 'wake', when: parseDay(f, now)?.day ?? dayOf(atDay(now, new Date(now).getHours() < 5 ? 0 : 1)) };
  const week = parseWeekAsk(text, f, now);
  if (week) return week;
  const about = parseAskSubject(text, f, now, subjects);
  if (about) return about;
  const one = parseClass(text);
  if (one && adds) return { do: 'class_add', class: one };
  if (W('hoc gi|hoc mon gi|hoc mon nao|hoc (?:may|bao nhieu|nhung) (?:mon|tiet|lop|buoi)|co may (?:mon|tiet|lop)|co tiet|co lop|co hoc|tiet (?:dau|cuoi)|lich hoc|thoi khoa bieu|tkb|hoc o dau|hoc phong nao|tiet gi|mon gi|may gio (?:(?:toi|minh|em|to) )?(?:vao |bat dau |tan |di )?hoc(?! bai)|hoc (?:luc )?may gio|may gio .*(?:den|toi|o) (?:truong|lop)').test(flatStrict(text)) && !NOT_LESSON.test(f) && (question || W('thoi khoa bieu|tkb|lich hoc').test(f))) {
    if (W('cuoi tuan').test(f)) return null; // two days of their own, not the week: the day note answers
    if (W('gio nay|bay gio|luc nay|hien tai|dang hoc|tiep theo|sap toi').test(f)) return { do: 'class_list', when: 'now' };
    const r = rangeOf(f, now, false);
    if (r && r.from === r.to) return { do: 'class_list', when: r.from };
    if (r && W('tuan').test(f)) return { do: 'class_list', when: 'week', from: r.from };
    // "Giải tích học phòng nào": the next time it is held, not "hôm nay không có lớp"
    const named = r ? [] : subjects.filter((x) => ` ${fold(text)} `.includes(` ${fold(x)} `)).sort((x, y) => y.length - x.length);
    if (named[0]) return { do: 'class_next', subject: named[0] };
    return { do: 'class_list', when: W('tuan|thoi khoa bieu|tkb|lich hoc').test(f) && !W('hom nay').test(f) ? 'week' : dayOf(now) };
  }

  // spending
  if (/^(?:(?:tôi\s+|em\s+)?(?:ghi\s+)?(?:nhầm|sai)(?:\s+rồi)?[\s,]+)?(?:xoá|xóa|xoa|huỷ|hủy|huy|bỏ|bo|hoàn tác|gỡ)\s+(?:cái\s+)?(?:khoản|khoan)\s+(?:chi tiêu\s+|chi\s+|tiền\s+)?(?:vừa nãy|gần nhất|mới nhập|cuối cùng|vừa rồi|vua roi|vừa ghi|vua ghi|vừa xong|vua xong|cuối|cuoi|mới ghi|moi ghi)(?:\s+(?:đi|nhé|giúp|hộ|tôi|em))*$/iu.test(text)) return { do: 'spend_undo' };
  // "điện hôm nay hết bao nhiêu": the meter, unless money is named
  if (/(?<!\p{L})điện(?!\p{L}|\s+thoại)/iu.test(text) && !WA('tiền|tien|đồng|nghìn|tiêu').test(text)) return null;
  if (WA('tiêu|tieu|xài|xai|chi tiêu|chi tieu|chi|tiền|tien').test(text) || (WA('hết|het|tốn|ton|mất|mat').test(text) && !WA('học|lớp|tiết|môn|thi|mấy giờ').test(text) && rangeOf(f, now, true))) {
    // "nước Nhật dùng tiền gì", "iPhone bao nhiêu tiền": money, but nobody's spending
    if (question && !rangeOf(f, now, true) && !WA('tiêu|tieu|xài|xai|chi|hết|het|tốn|ton|mất|mat|tôi|toi|mình|minh').test(text)) return null;
    if (question || W('tong|thong ke').test(f) || /^chi tieu (?:hom nay|hom qua|tuan nay|tuan truoc|thang nay|thang truoc)$/.test(f)) {
      const r = rangeOf(f, now, true) ?? rangeOf('thang nay', now, true)!;
      const named = CATEGORY_NAMES.find(([, re]) => re.test(f))?.[0];
      const guess = categoryOf(f);
      return { do: 'spend_sum', ...r, ...((named ?? (guess !== 'khác' ? guess : undefined)) && { category: named ?? guess }) };
    }
  }
  const amt = adds && !WA('đổi|doi|quy đổi|tỷ giá|ty gia|usd|đô|euro|eur|yên|yen').test(text) ? parseAmount(f) : null;
  if (amt) {
    // "15 phần trăm của 300 nghìn": a sum, no spending
    if (/(?:%|phần trăm)\s+của\s/iu.test(text.normalize('NFC')) || notSpent(text, amt.amount)) return null;
    const items = spendItems(text, f);
    if (!items) return null;
    const day = spendDay(text, f, now);
    if (day === '') return null;
    if (day === null) return { do: 'spend_when' };
    return { do: 'spend_add', ...items[0]!, ...(items.length > 1 && { more: items.slice(1) }), ...(day && { day }) };
  }
  return null;
}

// --- brief 0049: the study plan ---

const PLAN_DAYS = 14;
const PLAN_DEADLINES = 3;
const SESSION_MIN = 60;
/** How long after its reminder a planned session can be begun with "bắt đầu". */
const PLAN_START_MS = 45 * 60_000;
/** A deadline not marked done is still shown and asked about for this many days. */
export const LATE_DAYS = 3;
// shortcut: fixed hours, first choice first; make them settings if they do not suit the owner
const SLOTS = [19 * 60 + 30, 20 * 60 + 45, 14 * 60, 15 * 60 + 15, 9 * 60];

/**
 * Two one-hour sessions per deadline (soonest first), from today to the day before it: on two days, those with nothing
 * planned yet first, or both on the only day left. Not within 30 minutes of a class, at most two a day, none sooner than in
 * an hour. `taken`: sessions of other deadlines that stay.
 */
export function planSessions(deadlines: Pick<Deadline, 'id' | 'day'>[], classes: (day: number) => Pick<ClassRow, 'start' | 'end'>[], taken: number[], now: number): Session[] {
  const out: Session[] = [];
  const onDay = (day: number) => [...taken, ...out.map((x) => x.at)].filter((t) => atDay(t) === day);
  const free = (day: number): number | undefined => {
    const busy = onDay(day);
    if (busy.length >= 2) return undefined;
    const d = new Date(day);
    const learning = classes(day);
    return SLOTS.filter((m) => !learning.some((c) => m < c.end + 30 && m + SESSION_MIN > c.start - 30))
      .map((m) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, m).getTime())
      .find((t) => t >= now + SESSION_MIN * 60_000 && !busy.some((b) => Math.abs(b - t) < SESSION_MIN * 60_000));
  };
  for (const { id, day } of deadlines) {
    const days: number[] = [];
    for (let i = 0; atDay(now, i) < toMs(day); i++) if (free(atDay(now, i)) !== undefined) days.push(atDay(now, i));
    const pick = days.length === 1 ? [days[0]!, days[0]!] : [...days.filter((d) => !onDay(d).length), ...days.filter((d) => onDay(d).length)].slice(0, 2);
    for (const d of pick) {
      const t = free(d);
      if (t !== undefined) out.push({ id, at: t });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

// --- answers ---

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const short = (day: string) => `${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}`;
const hm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
const dec = (x: number, d: number) => String(Math.round(x * 10 ** d) / 10 ** d).replace('.', ',');
/** Said aloud: "35 nghìn", "1,25 triệu". VND only (brief 0047 D7). */
export const vnd = (n: number) => (n >= 1e6 ? `${dec(n / 1e6, 2)} triệu` : n >= 1000 ? `${dec(n / 1000, 1)} nghìn` : `${n} đồng`);
/** "thứ sáu 25/12 (mai)". */
function when(day: string, now: number): string {
  const ahead = Math.round((toMs(day) - atDay(now)) / DAY_MS);
  const rel = ahead === 0 ? 'hôm nay' : ahead === 1 ? 'mai' : ahead > 1 ? `còn ${ahead} ngày` : 'đã qua';
  return `${WEEKDAY[new Date(toMs(day)).getDay()]} ${short(day)} (${rel})`;
}
/** "hôm nay", "mai", "thứ năm", "thứ năm 7/1" once a week away. */
export function dayName(day: string, now: number): string {
  const ahead = Math.round((toMs(day) - atDay(now)) / DAY_MS);
  return ahead === 0 ? 'hôm nay' : ahead === 1 ? 'mai' : `${WEEKDAY[new Date(toMs(day)).getDay()]}${ahead < 0 || ahead > 6 ? ` ${short(day)}` : ''}`;
}
/** "tối nay 19:30", "mai 14:00", "thứ bảy 19:30", "thứ bảy 2/1 19:30". */
function sessionTime(at: number, now: number): string {
  const d = new Date(at);
  const ahead = Math.round((atDay(at) - atDay(now)) / DAY_MS);
  const day = ahead === 0 ? (d.getHours() >= 18 ? 'tối nay' : 'hôm nay') : ahead === 1 ? 'mai' : `${WEEKDAY[d.getDay()]}${ahead > 6 ? ` ${short(dayOf(at))}` : ''}`;
  return `${day} ${hm(d.getHours() * 60 + d.getMinutes())}`;
}
/** "Tết từ thứ hai 1/2 đến chủ nhật 14/2", "thứ sáu 25/12 (mai)". */
const offText = (x: Pick<DaysOff, 'from' | 'to'> & { name?: string | null }, now: number) => {
  const d = (day: string) => `${WEEKDAY[new Date(toMs(day)).getDay()]} ${short(day)}`;
  return `${x.name ? `${x.name} ` : ''}${x.from === x.to ? when(x.from, now) : `từ ${d(x.from)} đến ${d(x.to)}`}`;
};
/** "từ 4/1 đến 25/4": the first and the last day of a class that has weeks. */
const spanText = (weeks: string[], weekday: number) => `từ ${[weeks[0]!, weeks.at(-1)!].map((w) => short(dayOf(atDay(toMs(w), (weekday + 6) % 7)))).join(' đến ')}`;
const MAX_OFF = 120;
/** A guess at how long getting ready and the way take. shortcut: the same for every class, make it a setting if it does not suit the owner. */
const WAKE_BEFORE_MIN = 75;
const partOf = (min: number): DayPart => (min < 690 ? 'sáng' : min < 780 ? 'trưa' : min < 1080 ? 'chiều' : 'tối');
const PART = /^(?:(?:thế|vậy|còn|mà|rồi|thế còn)\s+)*(?:buổi\s+)?(sáng|trưa|chiều|tối)(?:\s+(?:mai|nay|đó|hôm đó|ấy))?(?:\s+(?:thì|sao|còn|có|học|gì|môn|lớp|tiết|nữa|không|nào|vậy|thế|nhỉ|ạ|em))+[\s?.]*$/iu;
/** "chiều có gì nữa", "buổi tối thì sao", right after the classes of a day: the part of that same day it asks about. */
export const partAsked = (text: string): DayPart | null => (PART.exec(text.normalize('NFC').trim())?.[1]?.toLowerCase() as DayPart | undefined) ?? null;

const ABOUT_DAY = /(?<!\p{L})(?:mai|hôm nay|ngày kia|tuần|thứ (?:hai|ba|tư|năm|sáu|bảy)|chủ nhật|(?:sáng|trưa|chiều|tối) (?:nay|mai)|(?:đi|có|phải|vào|tan|nghỉ|giờ) học|học (?:gì|mấy|lúc|ở|phòng|xong|bài)|lớp|tiết|môn|trường|bận|rảnh|kịp|dậy|nộp|thi|hạn|kế hoạch|có gì|nữa|(?:bài|việc|môn) (?:gì|nào)|(?:hôm|ngày|buổi) nào|làm gì trước|ưu tiên|gấp)(?!\p{L})/iu;
/** The sentence reaches past tomorrow: the 4B model reads two days better than seven, so the rest of the week is there only then. */
const ABOUT_WEEK = /(?<!\p{L})(?:tuần|ngày kia|mốt|thứ (?:hai|ba|tư|năm|sáu|bảy|[2-7])|chủ nhật|mấy (?:hôm|ngày)|(?:hôm|ngày|buổi) nào|sắp tới|khi nào|bao giờ|kế hoạch)(?!\p{L})/iu;
/**
 * The owner's days as ready lines, for the PC's AI only, when a sentence is about them; else null: the classes of today and
 * tomorrow (of 7 days when it asks further), what is due or late, and the planned study sessions.
 */
export function dayNote(store: Store, now: number, text: string): string | null {
  const said = text.normalize('NFC');
  if (!ABOUT_DAY.test(said)) return null;
  const due = store.deadlines(dayOf(now), dayOf(atDay(now, 14))).slice(0, 5);
  const late = overdue(store, now).filter((d) => d.day < dayOf(now));
  if (!store.classes().length && !due.length && !late.length) return null;
  const lines = Array.from({ length: ABOUT_WEEK.test(said) ? 7 : 2 }, (_, i) => dayOf(atDay(now, i))).map((d) => `${cap(dayName(d, now))}: ${heldOn(store, toMs(d)).map(classText).join('; ') || 'không có lớp'}.`);
  if (due.length) lines.push(`Hạn nộp: ${due.map((d) => `${d.title} ${when(d.day, now)}`).join('; ')}.`);
  if (late.length) lines.push(`Quá hạn, chưa đánh dấu xong: ${late.map((d) => `${d.title} ${when(d.day, now)}`).join('; ')}.`);
  const plan = new Study(store, () => now).planned().slice(0, 5);
  if (plan.length) lines.push(`Buổi học đã xếp: ${plan.map((x) => `${sessionTime(x.at, now)} làm ${x.deadline.title}`).join('; ')}.`);
  return `<memory>\nThe owner's timetable and deadlines: answer from these. Only other events are in calendar_list.\n${lines.join('\n').replace(/[<>]/g, ' ')}\n</memory>`;
}

const classText = (c: NewClass) => `${hm(c.start)}–${hm(c.end)} ${c.subject}${c.room ? ` phòng ${c.room}` : ''}${c.periods ? ` (tiết ${c.periods})` : ''}`;

/** The classes of one day, soonest first, with what the owner changed for that day; a cancelled one has `off`. On a day off every class is, but one the owner changed after it. */
export function classesOn(store: Store, day: string): (ClassRow & { off?: boolean })[] {
  const changes = store.classChanges(day).filter((x) => x.day === day);
  const off = isOff(store, day);
  return store
    .classes()
    .filter((k) => runsOn(k, toMs(day)))
    .map((k) => ({ ...k, ...(off && { off }), ...changes.find((x) => x.id === k.id) }))
    .sort((a, b) => a.start - b.start);
}
const isOff = (store: Store, day: string) => store.daysOff(day).some((x) => x.from <= day);
const heldOn = (store: Store, ms: number) => classesOn(store, dayOf(ms)).filter((k) => !k.off);

type WeekAsk = Extract<StudyCall, { do: 'days_with' | 'day_free' | 'class_end' | 'prepare' }>;
/** Nothing but these words, so it is the owner's own days and nothing else: "mẹ tôi mai có bận không" has one more. */
const WEEK_WORDS = new Set(
  'hôm ngày bữa buổi nào khi lúc bao giờ mấy tuần này sau tới trong sắp tháng thứ hai ba tư năm sáu bảy chủ nhật cn nay mai kia mốt sáng trưa chiều tối tôi anh mình sếp được có phải cần nên là thì mà không ko nhỉ em ạ vậy thế cho biết xem còn học lớp tiết cuối hết xong tan về rảnh bận trống nghỉ dậy muộn trễ sớm ngủ nướng nhất nhiều kín nặng chuẩn bị soạn gì những đồ kịp đến đi việc gì cả'.split(' '),
);
/** "bạn tôi hỏi thứ bảy tôi rảnh không": only who asks. */
const SOMEONE_ASKS = /^(?:(?:bạn|mẹ|bố|ba|má|chị|anh|em|thầy|cô|người ta|nó)(?: (?:gái|trai|thân|cùng lớp))?(?: (?:tôi|anh|mình))? )(?:đang |vừa )?hỏi (?:là |xem |rằng )?/iu;

/** The owner's days by their classes: which is free, when it ends, what to get ready for. */
function parseWeekAsk(said: string, f: string, now: number): WeekAsk | { do: 'wake'; when: string } | null {
  const text = said.normalize('NFC').toLowerCase().replace(SOMEONE_ASKS, '').replace(/[?.!,]+/g, ' ').trim();
  if (!text.split(/\s+/).every((w) => WEEK_WORDS.has(w) || /^\d{1,2}$/.test(w))) return null;
  const named = parseDay(f, now);
  const which = WA('(?:hôm|ngày|bữa|buổi) nào|khi nào|bao giờ').test(text);
  const late = WA('dậy (?:muộn|trễ)|ngủ nướng').test(text);
  const range = rangeOf(f, now, false);
  const week = range && range.from !== range.to ? range : W('tuan (?:nay|sau|toi)').test(f) ? range : null;
  if (which && (!named || week)) {
    const kind = late ? 'late' : WA('(?:bận|nhiều (?:lớp|tiết)|kín|nặng) nhất|nhiều (?:lớp|tiết) nhất').test(text) ? 'busiest' : WA('rảnh|trống|được nghỉ').test(text) ? 'free' : WA('bận').test(text) ? 'busy' : null;
    return kind && { do: 'days_with', kind, ...(week ?? { from: dayOf(now), to: dayOf(atDay(now, 6)), label: 'Bảy ngày tới' }) };
  }
  const day = named?.day;
  if (!day) return null;
  if (WA('chuẩn bị|soạn').test(text) && WA('gì').test(text)) {
    const to = /(?<!\p{L})cho (.+)$/u.exec(text)?.[1];
    const next = to && !/hôm sau|ngày sau/u.test(to) ? parseDay(fold(to), now)?.day : undefined;
    return { do: 'prepare', when: next ?? (/(?<!\p{L})(?:tối (?!tôi)|hôm sau|ngày sau)/u.test(text) ? dayOf(atDay(toMs(day), 1)) : day) };
  }
  if ((late || WA('dậy sớm').test(text)) && WA('không|ko').test(text)) return { do: 'wake', when: day };
  if (WA('mấy giờ|khi nào|lúc nào|bao giờ').test(text) && WA('tan|xong|hết (?:lớp|tiết|học)|(?:được|đi) về').test(text)) return { do: 'class_end', when: day };
  // today and tomorrow have the calendar too: freeAsked in agent.ts
  if (WA('rảnh|bận').test(text) && WA('không|ko').test(text) && day > dayOf(atDay(now, 1)) && !WA('nhất').test(text)) {
    const part = /(?<!\p{L})(sáng|trưa|chiều|tối)(?= (?:thứ|chủ|ngày))/u.exec(text)?.[1] as DayPart | undefined;
    return { do: 'day_free', when: day, ...(part && { part }) };
  }
  return null;
}

/** "chiều thứ sáu" said on a Thursday is "chiều mai": the calendar is asked by those words. */
export function nearDay(text: string, now: number): string {
  const said = text.normalize('NFC').replace(SOMEONE_ASKS, '');
  const named = (i: number) => new RegExp(`(?<!\\p{L})${WEEKDAY[new Date(atDay(now, i)).getDay()]}(?: này)?(?!\\p{L})(?! (?:tuần|tới|sau|ngày|\\d))`, 'iu');
  return said.replace(named(0), 'hôm nay').replace(named(1), 'ngày mai');
}

const listed = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} và ${xs.at(-1)}` : (xs[0] ?? ''));
function weekText(s: Store, now: number, c: WeekAsk): string {
  if (c.do === 'days_with') {
    const days: { name: string; held: ClassRow[] }[] = [];
    for (let d = toMs(c.from); d <= toMs(c.to); d = atDay(d, 1)) days.push({ name: c.label === 'Tuần sau' ? WEEKDAY[new Date(d).getDay()]! : dayName(dayOf(d), now), held: heldOn(s, d) });
    const names = (xs: typeof days) => listed(xs.map((x) => x.name));
    const morning = (x: (typeof days)[number]) => x.held.some((k) => partOf(k.start) === 'sáng');
    const busy = days.filter((x) => (c.kind === 'late' ? morning(x) : x.held.length));
    const rest = days.filter((x) => !busy.includes(x));
    if (!busy.length) return `${c.label} sếp không có lớp ${c.kind === 'late' ? 'buổi sáng nào, hôm nào ngủ nướng cũng được' : 'nào cả'} ạ.`;
    if (c.kind === 'busy') return `${c.label} sếp có lớp ${names(busy)}${rest.length ? ', các hôm khác thì không' : ''} ạ.`;
    if (c.kind === 'busiest') {
      const load = (x: (typeof days)[number]) => x.held.reduce((sum, k) => sum + k.end - k.start, 0);
      const top = [...busy].sort((a, b) => load(b) - load(a))[0]!;
      return `${c.label} bận nhất là ${top.name}, sếp có ${top.held.length} lớp: ${top.held.map(classText).join('; ')}.`;
    }
    if (!rest.length) return `${c.label} hôm nào sếp cũng có lớp${c.kind === 'late' ? ' buổi sáng' : ''} ạ.`;
    if (busy.length < rest.length) return c.kind === 'late' ? `${c.label} sếp chỉ có lớp sáng ${names(busy)}, các hôm khác dậy muộn được ạ.` : `${c.label} sếp chỉ có lớp ${names(busy)}, các hôm khác không có lớp ạ.`;
    return c.kind === 'late' ? `${c.label} sếp dậy muộn được ${names(rest)}, sáng không có lớp ạ.` : `${c.label} sếp rảnh ${names(rest)}, không có lớp nào ạ.`;
  }
  const held = heldOn(s, toMs(c.when));
  const day = dayName(c.when, now);
  if (c.do === 'class_end') {
    const last = held.reduce<ClassRow | null>((a, k) => (!a || k.end > a.end ? k : a), null);
    return last ? `${cap(day)} sếp tan lúc ${hm(last.end)}, sau ${last.subject} ạ.` : `${cap(day)} sếp không có lớp nào ạ.`;
  }
  if (c.do === 'day_free') {
    const when = `${c.part ? `${c.part} ` : ''}${day}`;
    const on = held.filter((k) => !c.part || partOf(k.start) === c.part || partOf(k.end - 1) === c.part);
    return on.length ? `${cap(when)} sếp bận, có ${on.length} lớp: ${on.map(classText).join('; ')}.` : `Theo lịch học thì ${when} sếp rảnh, không có lớp nào ạ.`;
  }
  const due = s.deadlines(c.when, c.when).map((d) => d.title);
  const told = [held[0] && `có lớp đầu là ${classText(held[0])}${held.length > 1 ? `, cả ngày ${held.length} lớp` : ''}`, due.length && `phải nộp ${listed(due)}`].filter(Boolean);
  return told.length ? `${cap(day)} sếp ${told.join(', và ')}.` : `${cap(day)} sếp không có lớp hay hạn nộp nào, nên không phải chuẩn bị gì ạ.`;
}

/** The same holiday said again with other days: the new ones take its place. */
const sameHoliday = (store: Store, from: string, to: string, name?: string) => (name ? store.daysOff(from).filter((x) => x.from <= to && fold(x.name ?? '') === fold(name)) : []);

export class Study {
  constructor(
    private readonly store: Store,
    private readonly now: () => number = Date.now,
  ) {}

  /** Planned sessions still to come, soonest first. */
  planned(): { at: number; deadline: Deadline }[] {
    const pending = new Map(this.store.pendingReminders().map((r) => [r.id, r.at]));
    return this.store
      .deadlines(dayOf(this.now()), '9999-12-31')
      .flatMap((d) => d.plan.filter((id) => pending.has(id)).map((id) => ({ at: pending.get(id)!, deadline: d })))
      .sort((a, b) => a.at - b.at);
  }

  /** `hold`: what to do once the owner agrees. `focus`: the session to begin; the agent ends one itself, where Focus is. */
  run(c: StudyCall): { ok: boolean; text: string; hold?: StudyCall; focus?: { minutes: number; subject: string } } {
    const now = this.now();
    const s = this.store;
    switch (c.do) {
      case 'session_start': {
        if (c.minutes > LONGEST_MIN) return { ok: false, text: `Một buổi dài nhất ${hours(LONGEST_MIN, 'vi')}, sếp chia ra giúp em nhé.` };
        const subject = subjectName(s, c.subject);
        const end = new Date(now + c.minutes * 60_000);
        return { ok: true, text: `Bắt đầu học${subject && ` ${subject}`} ${hours(c.minutes, 'vi')}, tới ${hm(end.getHours() * 60 + end.getMinutes())}. Thông báo sẽ chờ tới khi hết giờ.`, focus: { minutes: c.minutes, subject } };
      }
      case 'session_stop': {
        // the timer may have ended it a moment ago
        const last = s.studySessions(atDay(now), atDay(now, 1)).at(-1);
        return { ok: true, text: `Em không thấy buổi học nào đang chạy.${last ? ` Buổi gần nhất hôm nay${last.subject && ` là ${last.subject},`} ${hours(last.minutes, 'vi')}, em đã ghi rồi.` : ''}` };
      }
      case 'session_sum': {
        const subject = c.subject && subjectName(s, c.subject);
        const done = studiedText(s, toMs(c.from), atDay(toMs(c.to), 1), 'vi', subject);
        const open = runningFocus(s)?.subject !== undefined ? ' Buổi đang học chưa tính.' : '';
        return { ok: true, text: `${done ? `${c.label} sếp học ${done}.` : `${c.label} em chưa ghi buổi học${subject ? ` ${subject}` : ''} nào, sếp ạ.`}${open}` };
      }
      case 'deadline_add': {
        const due = toMs(c.day);
        // brief 0047 D4: the reminders that still lie ahead, through the reminder path every reminder takes
        const reminders = [
          [due - DAY_MS + EVENING_H * 3_600_000, `Mai là hạn: ${c.title}`],
          [due + MORNING_H * 3_600_000, `Hôm nay là hạn: ${c.title}`],
        ] as const;
        const ids = reminders.filter(([at]) => at > now).map(([at, text]) => s.addReminder(at, text, now).id);
        const d = s.addDeadline(c.title, c.day, ids, now);
        const told = ids.length === 2 ? ' Em sẽ nhắc 20 giờ hôm trước và 7 giờ sáng hôm đó.' : ids.length ? ' Em sẽ nhắc 7 giờ sáng hôm đó.' : '';
        const offer = due > atDay(now) && due <= atDay(now, PLAN_DAYS) ? ' Nói "lập kế hoạch học" để em xếp giờ làm.' : '';
        return { ok: true, text: `Đã ghi hạn #${d.id}: ${c.title}, ${when(c.day, now)}.${told}${offer}` };
      }
      case 'deadline_list': {
        const list = s.deadlines(c.from, c.to);
        if (!list.length) return { ok: true, text: `${c.label} không có hạn nào, sếp ạ.` };
        return { ok: true, text: clip(`${c.label} có ${list.length} hạn: ${list.map((d) => `#${d.id} ${d.title}, ${when(d.day, now)}`).join('; ')}.`, 600) };
      }
      case 'deadline_done': {
        const all = s.deadlines(dayOf(atDay(now, -60)), '9999-12-31');
        let id = c.id;
        if (id === undefined && c.title === undefined) {
          const open = overdue(s, now);
          if (open.length !== 1) return { ok: false, text: open.length ? `Sếp nộp bài nào rồi ạ: ${open.map((d) => d.title).join(', ')}? Sếp nói "đã nộp ${open[0]!.title}" giúp em.` : 'Em không thấy hạn nào đang chờ sếp nộp ạ.' };
          id = open[0]!.id;
        }
        const q = c.title ? fold(c.title) : '';
        const has = (a: string, b: string) => ` ${a} `.includes(` ${b} `);
        const hit = id !== undefined ? all.find((d) => d.id === id) : (all.find((d) => fold(d.title) === q) ?? all.find((d) => has(fold(d.title), q) || has(q, fold(d.title))));
        if (!hit) return { ok: false, text: `Em không thấy hạn ${id !== undefined ? `#${id}` : `"${clip(c.title ?? '', 60)}"`} nào.` };
        for (const id of [...hit.reminders, ...hit.plan]) s.cancelReminder(id);
        s.deleteDeadline(hit.id);
        if (!c.dropped) s.addDeadlineDone(hit.title, now);
        return { ok: true, text: `${c.dropped ? 'Đã xoá' : 'Xong'} hạn ${hit.title}. Em đã bỏ lời nhắc của nó.` };
      }
      case 'plan': {
        const all = s.deadlines(dayOf(now), dayOf(atDay(now, PLAN_DAYS)));
        const name = (d: Deadline) => clip(d.title, 24);
        const today = all.filter((d) => d.day === dayOf(now)).map(name).join(', ');
        const next = all.filter((d) => d.day !== dayOf(now)).slice(0, PLAN_DEADLINES);
        if (!next.length) return { ok: true, text: today ? `${cap(today)} là hạn hôm nay nên em không xếp giờ nữa, sếp ạ.` : `Em chưa có hạn nào trong ${PLAN_DAYS} ngày tới, sếp ạ.` };
        const classes = s.classes();
        const others = this.planned().filter((x) => !next.some((d) => d.id === x.deadline.id));
        const sessions = planSessions(next, (d) => heldOn(s, d), others.map((x) => x.at), now);
        const note = today ? ` ${cap(today)} là hạn hôm nay.` : '';
        const full = next.filter((d) => !sessions.some((x) => x.id === d.id)).map(name);
        const none = full.length ? ` Em không còn giờ trống nào trước hạn ${full.join(', ')}.` : '';
        if (!sessions.length) return { ok: true, text: (none + note).trim() };
        const lines = next.flatMap((d) => {
          const mine = sessions.filter((x) => x.id === d.id);
          return mine.length ? [`${cap(name(d))}: ${mine.map((x) => sessionTime(x.at, now)).join(', ')}${mine.length === 1 ? ' (em mới tìm được 1 buổi)' : ''}.`] : [];
        });
        const blind = classes.length ? '' : ' Em chưa có thời khoá biểu nên có thể trùng giờ học.';
        return { ok: true, text: '', hold: { do: 'plan_save', sessions, said: lines.join(' ') + none + note + blind } };
      }
      case 'plan_save': {
        let n = 0;
        for (const d of s.deadlines(dayOf(now), '9999-12-31')) {
          const mine = c.sessions.filter((x) => x.id === d.id);
          if (!mine.length) continue;
          for (const id of d.plan) s.cancelReminder(id);
          s.setDeadlinePlan(d.id, mine.map((x) => s.addReminder(x.at, `Đến giờ làm ${d.title}, ${SESSION_MIN} phút. Hạn ${WEEKDAY[new Date(toMs(d.day)).getDay()]} ${short(d.day)}. Sếp nói "bắt đầu" là em tính giờ.`, now).id));
          n += mine.length;
        }
        return { ok: true, text: `Đã lưu ${n} buổi học, em sẽ nhắc sếp đúng giờ.` };
      }
      case 'plan_list': {
        const list = this.planned();
        if (!list.length) return { ok: true, text: 'Sếp chưa có buổi học nào trong kế hoạch. Nói "lập kế hoạch học" để em xếp giờ làm.' };
        return { ok: true, text: clip(`Sắp tới sếp có ${list.length} buổi học: ${list.map((x) => `${sessionTime(x.at, now)} ${x.deadline.title}`).join('; ')}.`, 600) };
      }
      case 'plan_clear': {
        const list = s.deadlines('0000-01-01', '9999-12-31').filter((d) => d.plan.length);
        const n = list.flatMap((d) => d.plan).filter((id) => s.cancelReminder(id)).length;
        for (const d of list) s.setDeadlinePlan(d.id, []);
        return { ok: true, text: n ? `Đã bỏ ${n} buổi học. Các hạn vẫn còn nguyên.` : 'Kế hoạch học vốn đang trống.' };
      }
      case 'class_add': {
        const line = `${WEEKDAY[c.class.weekday]} ${classText(c.class)}`;
        const { fresh, replaces } = newClasses(s, [c.class]);
        if (!fresh.length) return { ok: true, text: `Thời khoá biểu đã có lớp này rồi: ${line}.` };
        s.addClass(c.class);
        return { ok: true, text: `Đã thêm vào thời khoá biểu: ${line}.${replaces.length ? ` Lớp này thay lớp cũ cùng giờ: ${replaces.map(classText).join('; ')}.` : ''}` };
      }
      case 'class_paste': {
        const { fresh, replaces } = newClasses(s, c.classes);
        const list = (ks: (NewClass & { said?: string })[]) => ks.map((k) => `\n- ${cap(WEEKDAY[k.weekday]!)} ${classText(k)}${k.said ? `, ${k.said}` : k.weeks ? `, ${spanText(k.weeks, k.weekday)}` : ''}`).join('');
        const unread = c.unread.length ? `\nEm không đọc được ${c.unread.length} dòng, sẽ không lưu:${c.unread.map((l) => `\n- ${l}`).join('')}` : '';
        if (!c.classes.length) return { ok: false, text: `Em không đọc được lớp nào.${unread}\nMỗi lớp một dòng, ví dụ: thứ 3 tiết 1-3 Giải tích phòng D9.` };
        const notes = c.notes ? `\n${c.notes.join('\n')}` : '';
        if (c.ask) return { ok: false, text: `Em đọc được ${c.classes.length} lớp, nhưng bảng ghi tuần học mà không ghi ngày nên em chưa lưu gì. Sếp dán ở màn Hôm nay để chọn ngày, hoặc thêm một dòng "Tuần ${c.ask}: ngày/tháng/năm" lên đầu rồi gửi lại.${unread}` };
        const had = c.classes.length - fresh.length;
        if (!fresh.length) return { ok: true, text: `Thời khoá biểu đã có đủ ${had} lớp này rồi.${unread}` };
        const said = `Em đọc được ${fresh.length} lớp mới:${list(fresh)}${had ? `\n${had} lớp đã có sẵn, em không thêm lần nữa.` : ''}${replaces.length ? `\nSẽ thay lớp cũ cùng giờ:${list(replaces)}` : ''}${unread}${notes}\n`;
        return { ok: true, text: '', hold: { do: 'class_save', classes: fresh, said } };
      }
      case 'class_save':
        s.addClasses(newClasses(s, c.classes).fresh);
        return { ok: true, text: `Đã lưu ${c.classes.length} lớp vào thời khoá biểu.` };
      case 'class_next': {
        const min = new Date(now).getHours() * 60 + new Date(now).getMinutes();
        for (let i = 0; i < 60; i++) {
          const k = heldOn(s, atDay(now, i)).find((x) => fold(x.subject) === fold(c.subject) && (i > 0 || x.end > min));
          if (k) return { ok: true, text: `${dayName(dayOf(atDay(now, i)), now).replace(/^./u, (x) => x.toUpperCase())} ${classText(k)}${k.room ? '' : ', chưa ghi phòng'}.` };
        }
        return { ok: true, text: `Em không thấy buổi ${c.subject} nào sắp tới.` };
      }
      case 'class_list': {
        const all = s.classes();
        if (!all.length) return { ok: true, text: 'Em chưa có thời khoá biểu. Sếp nói "thứ 3 tiết 1-3 Giải tích phòng D9", hoặc dán cả danh sách, mỗi lớp một dòng.' };
        if (c.when === 'week') {
          // one week, or the whole timetable without what is over
          const monday = mondayOf(c.from ? toMs(c.from) : now);
          const inIt = (k: ClassRow) => runsOn(k, atDay(monday, (k.weekday + 6) % 7));
          const listed = all.filter((k) => (c.from ? inIt(k) : !k.weeks || k.weeks.at(-1)! >= dayOf(monday)));
          const days = [1, 2, 3, 4, 5, 6, 0].map((wd) => [wd, listed.filter((k) => k.weekday === wd)] as const).filter(([, ks]) => ks.length);
          const not = all.filter((k) => !inIt(k) && k.weeks!.at(-1)! >= dayOf(monday)).map((k) => k.subject);
          const week = monday > mondayOf(now) ? 'Tuần sau' : monday < mondayOf(now) ? 'Tuần trước' : 'Tuần này';
          const changed = s.classChanges(dayOf(now)).map((x) => {
            const k = { ...all.find((c) => c.id === x.id)!, ...x };
            return `${when(x.day, now)} ${k.off ? `nghỉ ${k.subject}` : classText(k)}`;
          });
          changed.unshift(...s.daysOff(dayOf(now)).map((x) => `nghỉ ${offText(x, now)}`));
          return { ok: true, text: clip([...(changed.length ? [`Thay đổi: ${changed.join('; ')}`] : []), ...days.map(([wd, ks]) => `${cap(WEEKDAY[wd]!)}: ${ks.map(classText).join(', ')}`), ...(not.length ? [`${week} không học ${[...new Set(not)].join(', ')}`] : []), ...(!days.length && !not.length ? ['Các lớp trong thời khoá biểu đã học hết'] : [])].join('. '), 900) };
        }
        const d = new Date(now);
        const today = heldOn(s, now);
        if (c.when === 'now') {
          const min = d.getHours() * 60 + d.getMinutes();
          const cur = today.find((k) => k.start <= min && min < k.end);
          if (cur) return { ok: true, text: `Giờ này sếp học ${cur.subject}${cur.room ? ` ở phòng ${cur.room}` : ''}, tới ${hm(cur.end)}.` };
          const next = today.find((k) => k.start > min);
          return { ok: true, text: next ? `Giờ này sếp không có lớp. Tiếp theo là ${classText(next)}.` : 'Giờ này sếp không có lớp, hôm nay cũng hết lớp rồi.' };
        }
        const ks = heldOn(s, toMs(c.when)).filter((k) => !c.part || partOf(k.start) === c.part || (c.part === 'trưa' && k.start < 780 && k.end > 660));
        const off = classesOn(s, c.when).filter((k) => k.off).map((k) => k.subject);
        const label = cap(`${c.part ? `${c.part} ` : ''}${dayName(c.when, now)}`.replace(/^(\S+) hôm nay$/, '$1 nay'));
        return { ok: true, text: `${ks.length ? `${label} sếp có ${ks.length} lớp: ${ks.map(classText).join('; ')}.` : `${label} sếp không có lớp nào.`}${off.length ? ` ${off.join(', ')} nghỉ.` : ''}` };
      }
      case 'wake': {
        const day = dayName(c.when, now);
        if (!s.classes().length) return { ok: true, text: 'Em chưa có thời khoá biểu nên chưa biết sếp cần dậy lúc nào ạ.' };
        const first = heldOn(s, toMs(c.when))[0];
        if (!first) return { ok: true, text: `${cap(day)} sếp không có lớp nào, nên không phải dậy sớm đâu ạ.` };
        const up = Math.max(0, first.start - WAKE_BEFORE_MIN);
        return { ok: true, text: `${cap(day)} ${hm(first.start)} sếp học ${first.subject}, nên dậy tầm ${hm(up)} là vừa ạ. Cần báo thức thì sếp bảo em nhé.` };
      }
      case 'days_with':
      case 'day_free':
      case 'class_end':
      case 'prepare':
        return { ok: true, text: s.classes().length ? weekText(s, now, c) : 'Em chưa có thời khoá biểu nên chưa trả lời được ạ.' };
      case 'class_find': {
        const mine = s.classes().filter((k) => sameSubject(k.subject, c.subject));
        const named = mine.filter((k) => fold(k.subject) === fold(c.subject));
        const pick = named.length ? named : mine;
        const names = [...new Set(pick.map((k) => k.subject))];
        const name = names.length === 1 ? names[0]! : c.subject;
        // its classes from `from` to `to`, soonest first
        const find = (from: string, to: string) => {
          const out: (ClassRow & { off?: boolean; day: string; at: number })[] = [];
          for (let d = toMs(from); d <= toMs(to); d = atDay(d, 1)) {
            if (!pick.some((k) => k.weekday === new Date(d).getDay())) continue;
            const day = dayOf(d);
            for (const k of classesOn(s, day)) if (pick.some((x) => x.id === k.id)) out.push({ ...k, day, at: new Date(d).setHours(0, k.start) });
          }
          return out;
        };
        const start = c.to ? dayOf(now) : c.from;
        const next = find(start, dayOf(atDay(toMs(start), MAX_OFF + 14))).find((k) => !k.off && k.at > now);
        const room = (k: ClassRow) => (k.room ? `, phòng ${k.room}` : '');
        const coming = next && `${dayName(next.day, now)} ${hm(next.start)}`;
        if (!c.to) return { ok: true, text: next ? `Buổi ${next.subject} tới là ${coming}${room(next)}.` : `Em không thấy buổi ${name} nào sắp tới, sếp ạ.` };
        const all = find(c.from, c.to);
        const held = all.filter((k) => !k.off);
        if (held.length) return { ok: true, text: `Có, ${held.map((k) => `${c.from === c.to ? '' : `${dayName(k.day, now)} `}${hm(k.start)} ${k.subject}${room(k)}${toMs(k.day) + k.end * 60_000 <= now ? ' (đã xong)' : ''}`).join('; ')}.` };
        return { ok: true, text: `Không, ${c.label} ${all.length ? `${name} được nghỉ` : `sếp không có ${name}`}${coming ? `; buổi tới là ${coming}` : ''}.` };
      }
      case 'class_change': {
        const all = s.classes();
        if (!all.length) return { ok: false, text: 'Em chưa có thời khoá biểu nên chưa đổi gì, sếp ạ.' };
        const { subject, day, change } = c;
        if (!subject) return { ok: false, text: 'Sếp nghỉ môn nào, hay nghỉ cả ngày? Ví dụ: mai nghỉ Giải tích, mai nghỉ học cả ngày.' };
        const mine = all.filter((k) => sameSubject(k.subject, subject));
        if (!mine.length) return { ok: false, text: `Thời khoá biểu không có môn "${clip(subject, 60)}". Em chưa đổi gì.` };
        if (!day) return { ok: false, text: `Sếp nói giúp em ngày nào, ví dụ: mai nghỉ ${mine[0]!.subject}. Em chưa đổi gì.` };
        const named = mine.filter((k) => fold(k.subject) === fold(subject)); // "Vật lý" is not "Thí nghiệm Vật lý" when both are there
        const hits = classesOn(s, day).filter((k) => (named.length ? named : mine).some((x) => x.id === k.id));
        const name = (named[0] ?? mine[0]!).subject;
        const date = when(day, now);
        const [k] = hits;
        if (!k && mine.some((x) => x.weekday === new Date(toMs(day)).getDay())) return { ok: false, text: `${cap(date)} vốn không có buổi ${name}, tuần đó môn này không học. Em chưa đổi gì.` };
        if (!k) return { ok: false, text: `${cap(date)} sếp không có lớp ${name}, môn này học ${[...new Set((named.length ? named : mine).map((x) => WEEKDAY[x.weekday]))].join(', ')}. Em chưa đổi gì.` };
        if (hits.length > 1) return { ok: false, text: `${cap(date)} sếp có ${hits.length} lớp ${name}: ${hits.map(classText).join('; ')}. Em không biết sếp nói lớp nào nên chưa đổi gì.` };
        if (!change) return { ok: false, text: 'Em chỉ đổi được giờ hoặc phòng trong cùng ngày, ví dụ: dời sang 14 giờ, đổi sang phòng D5. Em chưa đổi gì.' };
        const tell = () => `${date}, ${classText(classesOn(s, day).find((x) => x.id === k.id)!)}`;
        if (change === 'usual') {
          s.changeClass(day, k.id, isOff(s, day) ? { off: false } : null); // the one class held on a day off
          return { ok: true, text: `Vẫn học như thời khoá biểu: ${tell()}.` };
        }
        if (change === 'off') {
          s.changeClass(day, k.id, { off: true });
          return { ok: true, text: `Đã ghi ${date} nghỉ ${k.subject}. Các tuần khác vẫn như cũ.` };
        }
        const end = change.start === undefined ? undefined : (change.end ?? change.start + k.end - k.start);
        if (end !== undefined && end > 24 * 60) return { ok: false, text: 'Giờ đó thì lớp kéo qua nửa đêm. Em chưa đổi gì.' };
        s.changeClass(day, k.id, { ...change, end, off: false });
        return { ok: true, text: `Đã đổi riêng ${tell()}. Các tuần khác vẫn như cũ.` };
      }
      case 'days_off': {
        const { from, to, name } = c;
        if (!to) return { ok: false, text: `Sếp nghỉ tới ngày nào ạ? Ví dụ: nghỉ ${name ?? 'học'} từ 1/2 đến 14/2. Em chưa đổi gì.` };
        if (to < dayOf(now)) return { ok: false, text: 'Những ngày đó đã qua rồi. Em chưa đổi gì.' };
        const span = { from, to, name };
        const n = Math.round((toMs(to) - toMs(from)) / DAY_MS) + 1;
        if (n > MAX_OFF) return { ok: false, text: `Em chỉ ghi được kỳ nghỉ tối đa ${MAX_OFF} ngày, mà em nghe ra là ${offText(span, now)}. Em chưa đổi gì.` };
        const same = sameHoliday(s, from, to, name);
        if (!same.length && s.daysOff(from).some((x) => x.from <= from && x.to >= to) && !s.classChanges(from).some((x) => x.day <= to && !x.off)) return { ok: true, text: `Em đã ghi nghỉ ${offText(span, now)} rồi.` };
        const all = s.classes();
        const days = Array.from({ length: n }, (_, i) => atDay(toMs(from), i)).filter((d) => d >= atDay(now));
        const lost = days.flatMap((d) => all.filter((k) => runsOn(k, d)));
        if (n === 1) {
          s.setDaysOff([], [{ from, to, name: name ?? null }], span);
          return { ok: true, text: `Đã ghi nghỉ ${offText(span, now)} cả ngày. ${lost.length ? `Sếp được nghỉ ${lost.length} lớp: ${lost.map((k) => k.subject).join(', ')}.` : 'Hôm đó vốn không có lớp nào.'}` };
        }
        const old = same.map((x) => offText(x, now)).join(', ');
        return { ok: true, text: '', hold: { do: 'off_save', from, to, ...(name && { name }), said: `Nghỉ ${offText(span, now)}, ${n} ngày, sếp được nghỉ ${lost.length} buổi học.${old ? ` Thay cho lịch nghỉ ${old}.` : ''}` } };
      }
      case 'off_save':
        s.setDaysOff(sameHoliday(s, c.from, c.to, c.name).map((x) => x.id), [{ from: c.from, to: c.to, name: c.name ?? null }], c);
        return { ok: true, text: `Đã ghi nghỉ ${offText(c, now)}. Hết kỳ nghỉ, lịch học tự trở lại như cũ.` };
      case 'days_on': {
        const { from } = c;
        const to = c.to ?? s.daysOff(from).find((x) => x.from <= from)?.to ?? from;
        const hit = s.daysOff(from).filter((x) => x.from <= to);
        const off = s.classChanges(from).filter((x) => x.day <= to && x.off);
        // the days before and after stay off
        const left = hit.flatMap((x) => [
          { ...x, to: dayOf(atDay(toMs(from), -1)) },
          { ...x, from: dayOf(atDay(toMs(to), 1)) },
        ].filter((p) => p.from <= p.to));
        s.setDaysOff(hit.map((x) => x.id), left);
        for (const x of off) s.changeClass(x.day, x.id, null);
        const span = offText({ from, to }, now);
        if (from !== to) return { ok: true, text: hit.length || off.length ? `Đã bỏ nghỉ ${span}. Sếp đi học như thời khoá biểu.` : `Em không ghi nghỉ ngày nào ${span}.` };
        const ks = heldOn(s, toMs(from));
        return { ok: true, text: `${cap(span)} sếp vẫn đi học${ks.length ? `, ${ks.length} lớp: ${ks.map(classText).join('; ')}` : ', nhưng hôm đó không có lớp nào'}.` };
      }
      case 'off_clear': {
        const hit = s.daysOff(dayOf(now)).filter((x) => !c.name || fold(x.name ?? '') === fold(c.name));
        const list = hit.map((x) => offText(x, now)).join('; ');
        if (!hit.length) return { ok: false, text: `Em không có lịch nghỉ${c.name ? ` ${c.name}` : ''} nào.` };
        if (!c.name && hit.length > 1) return { ok: false, text: clip(`Sếp muốn bỏ lịch nghỉ nào ạ: ${list}? Em chưa đổi gì.`, 600) };
        s.setDaysOff(hit.map((x) => x.id), []);
        return { ok: true, text: `Đã bỏ lịch nghỉ ${list}. Sếp đi học như thời khoá biểu.` };
      }
      case 'class_remind':
        s.setSetting(REMIND_KEY, c.on ? undefined : false, now);
        return { ok: true, text: c.on ? `Em sẽ nhắc sếp ${REMIND_MIN} phút trước mỗi lớp.` : 'Em sẽ không nhắc trước giờ học nữa. Nói "bật nhắc giờ học" để bật lại.' };
      case 'evening_remind':
        s.setSetting(EVENING_KEY, c.on ? undefined : false, now);
        return { ok: true, text: c.on ? `Em sẽ nhắn sếp lúc ${EVENING_H} giờ về ngày mai.` : `Em sẽ không nhắn buổi tối nữa, chỉ nhắc riêng từng hạn. Nói "bật tin nhắn tối" để bật lại.` };
      case 'class_clear': {
        const q = c.subject ? fold(c.subject) : '';
        const ids = s.classes().filter((k) => !q || fold(k.subject) === q || fold(k.subject).includes(q)).map((k) => k.id);
        for (const id of ids) s.deleteClass(id);
        const n = ids.length;
        if (c.subject) return n ? { ok: true, text: `Đã xoá ${n} lớp ${c.subject}.` } : { ok: false, text: `Thời khoá biểu không có môn "${clip(c.subject, 60)}".` };
        return { ok: true, text: n ? `Đã xoá cả thời khoá biểu (${n} lớp).` : 'Thời khoá biểu vốn đang trống.' };
      }
      case 'rain_tomorrow': {
        const rain = rainText(s, now, 1, c.part) ?? rainText(s, now, 1);
        return rain ? { ok: true, text: rain } : { ok: false, text: 'Em chưa có dự báo mưa mới cho ngày mai, sếp ạ.' };
      }
      case 'rain_later':
        return { ok: true, text: 'Em chỉ có dự báo của hôm nay và ngày mai, sếp ạ.' };
      case 'start_day':
        return { ok: true, text: startDay(s, now) };
      case 'spend_add': {
        const items = [{ amount: c.amount, note: c.note, category: c.category }, ...(c.more ?? [])];
        for (const x of items) s.addSpend(c.day ? toMs(c.day) + DAY_MS / 2 : now, x.amount, x.note, x.category);
        const on = !c.day ? '' : c.day === dayOf(atDay(now, -1)) ? ' vào hôm qua' : ` vào ${WEEKDAY[new Date(toMs(c.day)).getDay()]} ${short(c.day)}`;
        const month = s.spendTotal(new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime(), atDay(now, 1));
        return { ok: true, text: `Đã ghi ${items.map((x) => `${vnd(x.amount)} ${x.note} (${x.category})`).join(', ')}${on}. Tháng này sếp đã tiêu ${vnd(month)}.` };
      }
      case 'spend_when':
        return { ok: false, text: 'Sếp chi khoản đó hôm nào ạ? Em chưa ghi gì. Sếp nói lại cả câu kèm ngày giúp em nhé, ví dụ "ngày 25 đổ xăng 50 nghìn".' };
      case 'spend_limit':
        return { ok: false, text: 'Em chưa đặt được hạn mức chi tiêu, nên em không ghi gì cả. Em chỉ ghi các khoản đã tiêu và cộng lại: sếp hỏi "tháng này tiêu bao nhiêu" là em trả lời.' };
      case 'spend_sum': {
        const rows = s.spendByCategory(toMs(c.from), atDay(toMs(c.to), 1));
        if (c.category) {
          const r = rows.find((x) => x.category === c.category);
          return { ok: true, text: r ? `${c.label} sếp tiêu cho ${c.category} ${vnd(r.total)}, ${r.n} lần.` : `${c.label} sếp chưa tiêu gì cho ${c.category}.` };
        }
        const total = rows.reduce((a, r) => a + r.total, 0);
        if (!total) return { ok: true, text: `${c.label} sếp chưa ghi khoản chi nào.` };
        return { ok: true, text: `${c.label} sếp tiêu ${vnd(total)}: ${rows.slice(0, 3).map((r) => `${r.category} ${vnd(r.total)}`).join(', ')}${rows.length > 3 ? ', còn lại khác' : ''}.` };
      }
      case 'spend_undo': {
        const r = s.deleteLastSpend();
        return r ? { ok: true, text: `Đã xoá khoản ${vnd(r.amount)} ${r.note}.` } : { ok: false, text: 'Chưa có khoản chi nào để xoá.' };
      }
    }
  }
}

const REMIND_MIN = 15;
/** Stored only while the owner has it off. */
const REMIND_KEY = 'class.remind';
const EVENING_KEY = 'evening.remind';
/** Kept over a restart, so that nothing is said twice: the start of the last class told (ms), the day of the last evening message. */
const REMIND_TOLD = 'class.told';
const EVENING_TOLD = 'evening.told';

/** The class whose reminder came due after `since`, said once, with the minutes really left; null when none, or it has begun. */
export function takeClassReminder(store: Store, since: number, now: number): string | null {
  const today = new Date(now);
  for (const c of heldOn(store, now)) {
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, c.start).getTime();
    const due = start - REMIND_MIN * 60_000;
    if (due <= since || due > now || now >= start) continue;
    const saved = store.settings();
    if (saved[REMIND_KEY] === false || start <= Number(saved[REMIND_TOLD] ?? 0)) continue;
    store.setSetting(REMIND_TOLD, start, now);
    return `${Math.ceil((start - now) / 60_000)} phút nữa sếp học ${c.subject}${c.room ? `, phòng ${c.room}` : ''}.`;
  }
  return null;
}

// --- rain (brief 0006 G5): the last forecast, kept by the assistant ---

const RAIN_KEY = 'rain.forecast';
const RAIN_OLD_MS = 3 * 3_600_000;
const RAIN_PCT = 50;

export function saveRain(store: Store, hours: RainHour[], now: number): void {
  store.setSetting(RAIN_KEY, { at: now, hours }, now);
}
/** Empty when the forecast is older than 3 hours. */
function rainHours(store: Store, now: number): RainHour[] {
  const saved = store.settings()[RAIN_KEY] as { at: number; hours: RainHour[] } | undefined;
  return saved && now - saved.at <= RAIN_OLD_MS ? saved.hours : [];
}

/** Rain in what is left of today (`plus` 0) or tomorrow (1); null without a fresh forecast. */
/** The hours a part of the day is, for the rain. */
const PART_HOURS: Record<string, [number, number]> = { sáng: [5, 11], trưa: [11, 14], chiều: [13, 18], tối: [18, 24], đêm: [21, 24] };
export function rainText(store: Store, now: number, plus: 0 | 1, part?: string): string | null {
  const [from, to] = PART_HOURS[part ?? ''] ?? [0, 24];
  const [start, end] = [atDay(now, plus) + from * 3_600_000, atDay(now, plus) + to * 3_600_000];
  const hours = rainHours(store, now).filter((h) => h.at > Math.max(now, start) && h.at <= end);
  if (!hours.length) return null;
  const day = cap(part ? `${part} ${plus ? 'mai' : 'nay'}` : plus ? 'mai' : 'hôm nay');
  const top = hours.reduce((a, h) => (h.pct > a.pct ? h : a));
  const pct = `${Math.round(top.pct)}%`;
  if (Math.round(top.pct) === 0) return `${day} không mưa.`;
  if (top.pct < 30) return `${day} ít khả năng mưa, cao nhất ${pct}.`;
  return `${day} có thể mưa, khả năng cao nhất ${pct} vào khoảng ${new Date(top.at).getHours() || 24} giờ${top.pct >= RAIN_PCT ? ', sếp mang áo mưa nhé' : ''}.`;
}

/** The first of tomorrow's classes that rain is likely for: the forecast hour that ends when it begins, or in which it begins. */
function rainBeforeClass(store: Store, classes: ClassRow[], now: number): string {
  const hours = rainHours(store, now);
  for (const k of classes) {
    const d = new Date(now);
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, k.start).getTime();
    const h = hours.find((x) => x.at >= start && x.at < start + 3_600_000);
    if (h && h.pct >= RAIN_PCT) return `Mai ${hm(k.start)} khả năng mưa ${Math.round(h.pct)}%, sếp mang áo mưa nhé.`;
  }
  return '';
}

/** Due today or in the last 3 days and not marked done: asked about each evening, then let go. */
export const overdue = (store: Store, now: number): Deadline[] => store.deadlines(dayOf(atDay(now, -LATE_DAYS)), dayOf(now));

/**
 * "Ghi hạn này" (`at`: what the mouse is on; `near`: the paragraphs round it, nearest first). No AI: the day is the one
 * written there, and nothing is kept before the owner agrees, for the words are somebody else's.
 */
export function dueOnScreen(store: Store, at: string[], near: string[], now: number): { text: string } | { hold: StudyCall } {
  const here = at.map((t) => readDue(t, now)).find((d) => d);
  const beside = here ? null : near.map((t) => readDue(t, now)).find((d) => d);
  const d = here ?? beside;
  if (!d) return { text: 'Em không thấy ngày hạn nào ở chỗ sếp đang trỏ ạ. Sếp trỏ vào dòng có ngày rồi nói lại, hoặc đọc hạn cho em ghi nhé.' };
  // "28/12" in an old notice is no deadline of next December
  if (toMs(d.day) < atDay(now) || toMs(d.day) > atDay(now, 180)) return { text: `Ngày ghi ở đó là ${short(d.day)}, em nghĩ là đã qua nên chưa ghi ạ.` };
  const undated = (list: string[]) => list.filter((t) => t.length <= 120 && !readDue(t, now)).map(noticeTitle).find((t) => t);
  const title = (beside && undated(at)) || d.title || undated(near);
  if (!title) return { text: `Em thấy hạn ${when(d.day, now)} nhưng không rõ của bài nào ạ. Sếp nói tên bài và ngày để em ghi nhé.` };
  if (store.deadlines(d.day, d.day).some((x) => fold(x.title) === fold(title))) return { text: `Hạn ${title}, ${when(d.day, now)}, em ghi rồi ạ.` };
  return { hold: { do: 'deadline_add', title, day: d.day, said: `Ghi hạn ${title}, ${when(d.day, now)}${d.word ? `: ở đó viết "${d.word}", em tính từ hôm nay` : ''}.` } };
}

/** "Bắt đầu", said when a planned session (brief 0049) was just announced: that session. Any other time it is not ours. */
export function startsPlan(store: Store, said: string, now: number): StudyCall | null {
  if (!/^(?:ok\s+|u\s+|roi\s+)?bat dau(?:\s+(?:di|luon|nhe|nha|thoi|a|em|nao|hoc|lam))*$/.test(fold(said))) return null;
  const at = (id: number) => store.reminderAt(id) ?? 0;
  const d = store.deadlines(dayOf(now), '9999-12-31').find((x) => x.plan.some((id) => at(id) <= now && now - at(id) < PLAN_START_MS));
  return d ? { do: 'session_start', subject: d.title, minutes: SESSION_MIN } : null;
}

/**
 * The message at 20:00: what is due and not marked done, then tomorrow: the deadlines of the next 3 days, tomorrow's classes, tonight's planned sessions still to
 * come, rain at the time of a class. null when there is nothing to say, when it is off or was given today, or when 20:00 is not between `since` and `now` (VEGAS was
 * off: the deadline's own reminder then comes late, as before). `told`: the reminders of the deadlines it names, not to be said again.
 */
export function takeEveningMessage(store: Store, since: number, now: number): { text: string; told: number[] } | null {
  const due = atDay(now) + EVENING_H * 3_600_000;
  if (due <= since || due > now) return null;
  const saved = store.settings();
  if (saved[EVENING_TOLD] === dayOf(now)) return null;
  store.setSetting(EVENING_TOLD, dayOf(now), now); // its moment is over, also when there is nothing to say
  if (saved[EVENING_KEY] === false) return null;
  const parts: string[] = [];
  const late = overdue(store, now);
  if (late.length) parts.push(`${cap(late.slice(0, 2).map((d) => `${clip(d.title, 36)} hạn ${d.day === dayOf(atDay(now, -1)) ? 'hôm qua' : dayName(d.day, now)}`).join(', '))}, sếp nộp chưa ạ?`);
  const all = store.deadlines(dayOf(atDay(now, 1)), dayOf(atDay(now, 3)));
  const ds = all.slice(0, 3); // a fourth one tomorrow keeps its own reminder
  if (ds.length) parts.push(`Hạn sắp tới: ${ds.map((d) => `${clip(d.title, 36)} ${d.day === dayOf(atDay(now, 1)) ? 'ngày mai' : WEEKDAY[new Date(toMs(d.day)).getDay()]}`).join(', ')}${all.length > 3 ? `, và ${all.length - 3} hạn nữa` : ''}.`);
  const ks = heldOn(store, atDay(now, 1));
  if (ks.length) parts.push(`Mai sếp có ${ks.length} lớp: ${ks.slice(0, 4).map((k) => `${hm(k.start)} ${clip(k.subject, 20)}`).join(', ')}${ks.length > 4 ? '…' : '.'}`);
  const tonight = new Study(store, () => now).planned().filter((x) => x.at > now && x.at < atDay(now, 1));
  if (tonight.length) parts.push(`Tối nay ${tonight.map((x) => `${hm(new Date(x.at).getHours() * 60 + new Date(x.at).getMinutes())} làm ${clip(x.deadline.title, 24)}`).join(', ')}.`);
  const rain = rainBeforeClass(store, ks, now); // never cut short: "70%" would become "7"
  return parts.length ? { text: `${clip(parts.join(' '), rain ? 287 - rain.length : 288)} ${rain}`.trim(), told: ds.flatMap((d) => d.reminders) } : null;
}

/** The day of the owner's first greeting, kept here so it also counts after a restart. */
const GREETED = 'greeted.day';
export const greetedToday = (store: Store, now: number): boolean => store.settings()[GREETED] === dayOf(now);

/** The first greeting of a morning: the next class with its room, rain, the nearest deadline. Any later one: a greeting. */
function startDay(store: Store, now: number): string {
  if (!isMorning(now) || greetedToday(store, now)) return greetVi(now);
  store.setSetting(GREETED, dayOf(now), now);
  const parts: string[] = [];
  const all = heldOn(store, now);
  const ks = all.filter((k) => atDay(now) + k.start * 60_000 > now);
  const first = ks[0] && `${hm(ks[0].start)} ${clip(ks[0].subject, 40)}${ks[0].room ? `, phòng ${clip(ks[0].room, 20)}` : ''}`;
  if (first) parts.push(`hôm nay sếp ${ks.length < all.length ? 'còn' : 'có'} ${ks.length} lớp${ks.length > 1 ? ', đầu tiên là' : ':'} ${first}.`);
  else if (store.classes().length) parts.push(all.length ? 'hôm nay sếp hết lớp rồi.' : 'hôm nay sếp không có lớp nào.');
  const rain = rainText(store, now, 0);
  if (rain) parts.push(rain);
  const next = store.deadlines(dayOf(now), dayOf(atDay(now, 30)))[0];
  if (next) parts.push(`Hạn gần nhất là ${clip(next.title, 60)}, ${when(next.day, now)}.`);
  if (!parts.length) return greetVi(now);
  return `Chào buổi sáng sếp, ${parts[0]!.charAt(0).toLowerCase()}${parts[0]!.slice(1)}${parts.slice(1).map((p) => ` ${p}`).join('')}`;
}

/**
 * Brief 0047 D8, for the briefing: today's classes, `weather`, the deadlines of the next 3 days; without what there is none of.
 * The names are cut so that all three fit in the 300 characters VEGAS may announce.
 */
export function briefingParts(store: Store, now: number, lang: Lang, weather = ''): string[] {
  const parts: string[] = [];
  const ks = heldOn(store, now);
  if (ks.length) parts.push(L(lang, `Hôm nay có ${ks.length} lớp: `, `${ks.length} class${ks.length === 1 ? '' : 'es'} today: `) + `${ks.slice(0, 3).map((k, i) => `${hm(k.start)} ${clip(k.subject, 18)}${i === 0 && k.room ? L(lang, ` phòng ${clip(k.room, 10)}`, ` room ${clip(k.room, 10)}`) : ''}`).join(', ')}.`);
  if (weather) parts.push(weather);
  const ds = store.deadlines(dayOf(now), dayOf(atDay(now, 3)));
  if (ds.length) parts.push(L(lang, 'Hạn: ', 'Due: ') + `${ds.slice(0, 3).map((d) => `${clip(d.title, 24)} ${short(d.day)}`).join(', ')}.`);
  return parts;
}
