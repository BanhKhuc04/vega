/**
 * Study sessions (brief 0047 D10), no AI: "học Giải tích 45 phút" is a Focus with a subject, "học xong rồi" ends it, "tuần này
 * học được bao nhiêu" adds the minutes up. The running one is kept in the settings, so a restart does not lose it.
 */
import type { Lang } from './assistant';
import type { Store } from './store';
import { clip, fold } from './text';
import { flat, flatStrict, rangeOf } from './study';

export type SessionCall =
  | { do: 'session_start'; subject: string; minutes: number } // '' when no subject was said
  | { do: 'session_stop' }
  | { do: 'session_sum'; from: string; to: string; label: string; subject?: string };

const MIN = 60_000;
/** A shorter session is not counted. */
const LEAST_MIN = 5;
/** Focus takes 180 minutes at most, 25 when none are said. */
export const LONGEST_MIN = 180;
const USUAL_MIN = 25;

// --- the owner's words ---

const DURATION = /(?<![a-z0-9])(?:(?:trong|khoang)\s+)*(?:(\d{1,3})\s*(tieng|gio|h)(?:\s*(?:(ruoi)|(\d{1,2})(?:\s*(?:phut|p))?))?|(\d{1,3})\s*(?:phut|p)|(nua)\s+(?:tieng|gio))(?![a-z0-9])/;
const START = /^(?:(?:bay gio|gio|em|toi|minh|to|anh|sep|se|can|muon|phai|hay|vao|ngoi|bat dau|tap trung|che do|bat|mo|de|di|ok)\s+)*(?:hoc|on)(?:\s+(?:bai|mon|tap|thi))*(?:\s+|$)/;
/** Told, planned or said of every day: not an order to begin now. */
const NOT_NOW = /(?<!\p{L})(?:được|đã|vừa|rồi|hôm|mai|tối|chiều|sáng|trưa|nghỉ|mấy|gì|đâu|sao|thế nào|mỗi|hằng ngày|hàng ngày|lúc|nhắc|tuần|tháng|thứ (?:hai|ba|tư|năm|sáu|bảy|[2-7])|chủ nhật|không|đừng|từ \d|đến \d)(?!\p{L})/iu;
const EDGES = /^(?:(?:thêm|them|nữa|nua|môn|bài|về|để|trong|cho|của|là|:|,|-)(?:\s+|$))+|(?:(?:^|\s+)(?:trong|khoảng|thêm|them|nữa|nua|đi|nhé|nha|nào|thôi|ạ|em|với|luôn|ngay|giúp em|cho em|:|,|-))+$/giu;
const STOP = /^(?:(?:em|toi|minh|to|anh|sep|da|vua|ok|a|u|thoi)\s+)*(?:hoc\s+(?:bai\s+)?xong|xong\s+(?:buoi|gio)\s+hoc|(?:dung|ngung|ket thuc)\s+(?:(?:buoi|gio|phien)\s+)?hoc)(?:\s+(?:bai|mon))?(?:\s+(?!roi|nhe|nha|em|day)(.+?))?(?:\s+(?:roi|nhe|nha|a|day|em|oi|thoi|di))*$/;
const RANGE = /(?:trong\s+)?(?:hom nay|hom qua|tuan nay|tuan truoc|thang nay|thang truoc)/;
const SUM = /^(?:(?:em|toi|minh|to|anh|sep|thi|da)\s+)*(?:(?:tong\s+(?:so\s+|thoi gian\s+)?)?(?:gio\s+)?hoc(?:\s+(?:bai|mon))?(?:\s+(?!duoc|phi|bong|sinh|ky|vien|bao|may)(.+?))?(\s+duoc)?\s+(?:bao nhieu|bao lau|may(?=\s))(\s+(?:gio|tieng|phut|thoi gian))?|(?:tong|thong ke|xem)\s+(?:so\s+)?(?:gio|thoi gian)\s+hoc)(?:\s+(?:dong ho|roi|nhi|a|the|vay|em|ha))*$/;

const has = (list: readonly string[], said: string) => list.some((s) => ` ${fold(s)} `.includes(` ${fold(said)} `));

/** `known`: the subjects of the timetable and of earlier sessions. */
export function parseSession(said: string, now: number, known: readonly string[]): SessionCall | null {
  const text = said.replace(/(?<!\p{L})(một|hai|ba)(?=\s+tiếng(?!\p{L}))/giu, (w) => String(['một', 'hai', 'ba'].indexOf(w.toLowerCase()) + 1));
  const f = flat(text).replace(/[\s?]+$/, '');
  const range = RANGE.test(f) ? rangeOf(f, now, true) : null;
  if (range) {
    const m = SUM.exec(f.replace(RANGE, ' ').replace(/\s+/g, ' ').trim());
    // "hôm nay học mấy giờ" is the timetable's
    if (m && (m[2] || !/ may\s+gio/.test(f))) return { do: 'session_sum', ...range, ...(m[1] && { subject: m[1] }) };
  }
  const stop = STOP.exec(f);
  if (stop && !text.includes('?') && (!stop[1] || has(known, stop[1]))) return { do: 'session_stop' };

  if (text.includes('?') || NOT_NOW.test(text)) return null;
  const d = DURATION.exec(f);
  // "học Giải tích 7 giờ tối" is a time of the day
  if (d && /^\s*(?:sang|trua|chieu|toi|dem)(?![a-z])/.test(f.slice(d.index + d[0].length))) return null;
  // "30 phút nữa" is a time to come; "thêm 30 phút nữa" is a length
  if (d && /^\s*nua(?![a-z])/.test(f.slice(d.index + d[0].length)) && !/(?<!\p{L})(?:thêm|them)(?!\p{L})/iu.test(text)) return null;
  const rest = (d ? `${text.slice(0, d.index)} ${text.slice(d.index + d[0].length)}` : text).replace(/\s+/g, ' ').trim();
  const lead = START.exec(flatStrict(rest));
  if (!lead) return null;
  const subject = rest.slice(lead[0].length).replace(EDGES, '').trim();
  if (subject.split(' ').length > 6 || subject.length > 60) return null;
  if (!d) return /tap trung|bat dau/.test(lead[0]) && (!subject || has(known, subject)) ? { do: 'session_start', subject, minutes: USUAL_MIN } : null;
  const minutes = d[6] ? 30 : d[5] ? Number(d[5]) : Number(d[1]) * 60 + (d[3] ? 30 : Number(d[4] ?? 0));
  if (minutes < 1 || (minutes > LONGEST_MIN && d[2] && d[2] !== 'tieng')) return null; // "học 7 giờ"
  return { do: 'session_start', subject, minutes };
}

// --- the sessions ---

/** The running Focus as kept over a restart; `subject` only for a study session ('' when none was said). */
export interface SavedFocus {
  start: number;
  until: number;
  minutes: number;
  subject?: string;
}
const RUNNING = 'focus.running';
export const runningFocus = (store: Store): SavedFocus | undefined => store.settings()[RUNNING] as SavedFocus | undefined;
export const saveFocus = (store: Store, f: SavedFocus | undefined, now: number): void => store.setSetting(RUNNING, f, now);

export function knownSubjects(store: Store): string[] {
  const running = runningFocus(store)?.subject;
  return [...new Set([...store.classes().map((k) => k.subject), ...(running ? [running] : []), ...store.studySubjects()])];
}

/** The subject as the timetable or an earlier session writes it, when only one fits what was said. */
export function subjectName(store: Store, said: string): string {
  if (!said) return '';
  const known = knownSubjects(store);
  const same = known.find((s) => fold(s) === fold(said));
  const near = known.filter((s) => has([s], said));
  return same ?? (near.length === 1 ? near[0]! : said.charAt(0).toUpperCase() + said.slice(1));
}

/** Keeps the minutes really studied of a session that ends now; null when `f` is a Focus without study. */
export function endSession(store: Store, f: SavedFocus, now: number): string | null {
  if (f.subject === undefined) return null;
  const minutes = Math.floor((Math.min(now, f.until) - f.start) / MIN);
  const name = f.subject && ` ${f.subject}`;
  if (minutes < LEAST_MIN) return `Buổi học${name} chưa tới ${LEAST_MIN} phút nên em không tính.`;
  store.addStudySession(f.start, minutes, f.subject);
  return `Sếp học${name} được ${hours(minutes, 'vi')}.`;
}

export function hours(min: number, lang: Lang): string {
  const [h, m] = [Math.floor(min / 60), min % 60];
  return [h && `${h} ${lang === 'vi' ? 'giờ' : 'h'}`, (m || !h) && `${m} ${lang === 'vi' ? 'phút' : 'min'}`].filter(Boolean).join(' ');
}

const SHOWN = 4;
/** "6 giờ 15 phút: Giải tích 3 giờ, Vật lý 2 giờ…", the most studied first; null when nothing was. */
export function studiedText(store: Store, from: number, to: number, lang: Lang, subject?: string): string | null {
  const by = new Map<string, { name: string; minutes: number }>();
  for (const s of store.studySessions(from, to)) {
    if (subject && !has([s.subject], subject)) continue;
    const k = fold(s.subject);
    by.set(k, { name: s.subject, minutes: (by.get(k)?.minutes ?? 0) + s.minutes });
  }
  const rows = [...by.values()].sort((a, b) => b.minutes - a.minutes);
  if (!rows.length) return null;
  const total = hours(rows.reduce((n, r) => n + r.minutes, 0), lang);
  if (rows.length === 1) return rows[0]!.name ? `${rows[0]!.name} ${total}` : total;
  const more = rows.slice(SHOWN).reduce((n, r) => n + r.minutes, 0);
  const none = lang === 'vi' ? 'không ghi môn' : 'no subject';
  return `${total}: ${rows.slice(0, SHOWN).map((r) => `${clip(r.name, 30) || none} ${hours(r.minutes, lang)}`).join(', ')}${more ? `, ${lang === 'vi' ? 'môn khác' : 'others'} ${hours(more, lang)}` : ''}`;
}
