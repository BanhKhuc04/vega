/**
 * "Nhắc tôi 3 giờ chiều gọi mẹ" / "remind me in 10 minutes to stretch" → when + what (Brief 0006, G7).
 * Common forms are parsed here (no AI call); anything else goes to the LLM's `add_reminder` tool, but never a sentence that
 * means repetition (`parseRepeating`): that one is read here or asked about.
 */
import type { Reminder } from './store';
import { NEXT_WD, atDay, flat, parseDay, toMs } from './study';
import { fold, spokenNumbers } from './text';

const PREFIX =
  /^\s*(?:(?:hey\s+)?vegas?\s*(?:ơi|oi)?\s*[,.]?\s*)?(?:(?:hãy|hay|làm ơn|lam on|please)\s+)?(?:(?:nhắc|nhac)(?:\s+(?:nhở|nho))?(?:\s+(?:giúp|hộ|giùm|dùm))?(?:\s+(?:tôi|toi|mình|minh|em|anh|tớ))?|remind\s+me)(?=\s|$)\s*/i;
/** "thêm lịch họp 3h chiều mai", "add event …" (M14): the same time words make a calendar event, held for the owner's Confirm. */
const EVENT_PREFIX =
  /^\s*(?:(?:hey\s+)?vegas?\s*(?:ơi|oi)?\s*[,.]?\s*)?(?:(?:hãy|hay|làm ơn|lam on|please)\s+)?(?:(?:thêm|them|tạo|tao|đặt|dat)\s+(?:(?:một|mot)\s+)?(?:lịch|lich|sự kiện|su kien)|add\s+(?:an?\s+)?event)(?=\s|$)\s*/i;
const END = String.raw`(?=$|[\s,.!?])`;
const UNIT = String.raw`(phút|phut|ph|p|giờ|gio|tiếng|tieng|h|minutes?|mins?|hours?|hrs?)`;
/** After an hour: "1 tiếng rưỡi", "an hour and a half", "1 hour 30 minutes" (two groups: half, minutes). */
const EXTRA = String.raw`(?:\s+(rưỡi|ruoi|and an? half)${END}|\s+(?:(?:and|và|va)\s+)?(\d{1,2})\s*(?:phút|phut|p|minutes?|mins?)${END})?`;
const HOURS = /^(giờ|gio|tiếng|tieng|h|hours?|hrs?)$/i;
/** Minutes of "rưỡi" or "30 phút" after an hour unit; null when they follow a minute unit ("10 phút rưỡi": not handled here). */
const extraMin = (hours: boolean, ruoi?: string, mins?: string) => (!ruoi && !mins ? 0 : !hours ? null : ruoi ? 30 : Number(mins));
const REL = new RegExp(String.raw`(?:^|\s)(?:sau|trong|in|after)\s+(\d{1,4}|một|mot|an?|nửa|nua|half an?)\s*${UNIT}${END}${EXTRA}(?:\s+(?:nữa|nua))?`, 'i');
const SOON_FIRST = new RegExp(String.raw`^\s*((?:\d{1,4}|một|mot|nửa|nua)\s*${UNIT}${END}${EXTRA}\s+(?:nữa|nua))\s*,?\s+(?:(?:thì|thi|vegas ơi|em)\s+)*(\S.*)$`, 'isu');
/** "nhắc tôi 10 phút nữa uống nước", "nhắc tôi uống nước 10 phút nữa": no "sau". "học thêm 30 phút nữa" is how long, not when. */
const SOON = new RegExp(String.raw`(?<=^|\s)(?<!(?:thêm|them|sau|trong)\s+)((?:\d{1,4}|một|mot|nửa|nua)\s*${UNIT}${END}${EXTRA}\s+(?:nữa|nua))${END}`, 'iu');
const PERIOD = String.raw`(sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem|am|pm|a\.m\.|p\.m\.)`;
const ABS = new RegExp(
  String.raw`(?:^|\s)((?:vào\s+|vao\s+)?(?:lúc|luc)\s+|at\s+)?(\d{1,2})(?:\s*(:|h|g|giờ|gio)\s*(\d{2}|rưỡi|ruoi)?)?(?:\s*(?:phút|phut))?(?:\s*${PERIOD})?(?:\s+(mai|nay))?${END}`,
  'gi',
);
/** English parts of the day, as the Vietnamese period to24 understands (finding 55): "tomorrow night at 8" is 20:00. */
const EN_PERIOD: Record<string, string> = { morning: 'sáng', afternoon: 'chiều', evening: 'tối', night: 'đêm', tonight: 'đêm' };
const DAY = new RegExp(
  String.raw`(?:^|\s)((?:tomorrow|this)\s+(?:morning|afternoon|evening|night)|tonight|ngày mai|ngay mai|tomorrow|hôm nay|hom nay|today|(?:${PERIOD.slice(1, -1)})\s+(?:mai|nay))${END}`,
  'i',
);
/** A bare lowercase "mai" right after "nhắc tôi" and before a time ("nhắc tôi mai 6 giờ gọi mẹ", finding 56) or a task ("nhắc tôi mai đi khám"); elsewhere, or as "Mai", it may be a name or "hoa mai". */
const LEAD_MAI = /^(mai)\s+(?=(?:(?:vào|vao)\s+)?(?:(?:lúc|luc)\s+)?\d|(?:phải|đi|nộp|mang|đóng|trả|họp|thi|đón)(?!\p{L}))/u;

/**
 * Words of a day that is not today or tomorrow. `placeDay` reads the Vietnamese weekdays and dates ("thứ hai", "ngày 25",
 * "25/12"); the others ("mùng 5", "rằm", "Dec 25", "kém một khắc", "next week") are the LLM's (findings 91, 92). Unaccented
 * "kem"/"thieu" only before a number ("mua kem dâu" is ice cream), "rằm" only accented, and "may" only next to a day number
 * ("may giat" is a washing machine).
 */
const UNPLACED = new RegExp(
  String.raw`(?:^|\s)(?:thứ\s*(?:hai|ba|tư|năm|sáu|bảy|[2-7])|thu\s*(?:hai|ba|tu|nam|sau|bay|[2-7])|chủ nhật|chu nhat|cn|ngày\s*(?:\d+|kia|mốt)|ngay\s*(?:\d+|kia|mot)|tuần|tuan|tháng|\d{1,2}\s*[\/.-]\s*\d{1,2}(?:\s*[\/.-]\s*\d{2,4})?|(?:mùng|mồng|mung|mong)\s*\d+|tết|tet|rằm|giáng sinh|giang sinh|noel|christmas|xmas|january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|\d{1,2}\s+may|may\s+\d{1,2}|(?:kém|thiếu)\s+\S+|(?:kem|thieu)\s+(?:\d+|nam|muoi|mot khac)|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next|week|month)${END}`,
  'i',
);

const MAX_AHEAD_MS = 366 * 86_400_000;
const DAY_MS = 86_400_000;

/** Parts of a day said by name → an hour; tried only when the sentence has no number. */
const MOMENTS: [string, string][] = [
  ['(?:nửa đêm|giữa đêm|nửa khuya)(?: nay)?', '12 giờ đêm'],
  ['(?:đúng ngọ|chính ngọ|giữa trưa)', '12 giờ trưa'],
  ['(?:giờ )?(?:ăn|cơm) trưa', '12 giờ trưa'],
  ['(?:sáng sớm|sớm)(?= mai)|sáng sớm', '6 giờ sáng'],
  ['đầu (?:giờ |buổi )?chiều', '2 giờ chiều'],
  ['cuối (?:giờ |buổi )?chiều|chiều muộn', '5 giờ chiều'],
  ['chiều tối|chập tối', '6 giờ chiều'],
  ['đêm muộn|tối muộn|khuya', '11 giờ đêm'],
];
const HOUR_WORD = 'một|hai|ba|bốn|năm|sáu|bảy|bẩy|tám|chín|mười một|mười hai|mười';
/** The ways a time is said → the ones read below: "4 giờ kém 15" → "3 giờ 45", "6 rưỡi" → "6 giờ 30", "cuối tuần" → "thứ bảy". */
function plainTime(input: string): string {
  let s = input.normalize('NFC');
  // "mốt", "bữa kia": two days from now; "mai mốt" is some day
  s = s.replace(/(?<!\p{L})(?:bữa (?:kia|mốt)|hôm mốt|(?<!(?:mai|mươi|ngày) )mốt)(?=\s+(?:thì |này )?(?:nhắc|báo|gọi|lúc|\d|sáng|trưa|chiều|tối)|$)/giu, 'ngày mốt');
  // "5 phút nữa gọi tôi": being called is all of it
  s = s.replace(/^(.*nữa)[\s,]+(?:thì\s+)?(?:gọi|kêu)\s+(?:tôi|mình|anh)(?:\s+(?:nhé|nha|với|đi|cái|em|ạ))*[\s.!]*$/iu, '$1 nhắc tôi Gọi sếp');
  // "giờ kém năm nhắc tôi": the minutes, before the numbers with a unit are read
  s = s.replace(new RegExp(String.raw`((?:giờ|\d)\s+(?:kém|thiếu)\s+)((?:(?:một|hai|ba|bốn|năm|lăm|sáu|bảy|tám|chín|mười|mươi|nhăm)(?!\p{L}|\s+khắc)\s*){1,3})`, 'giu'), (_, k: string, m: string) => `${k}${spokenNumbers(`${m.trim()} phút`)} `);
  if (!/\d/.test(s) || /(?:kém|thiếu)\s/iu.test(s)) s = spokenNumbers(s);
  s = s.replace(/(\d\s*(?:giờ|h)(?:\s*\d{2}|\s+rưỡi)?)\s+khuya(?!\p{L})/giu, '$1 đêm').replace(/(?<!\p{L})24\s*(?:giờ|h)(?=\s*(?:$|[,.]|đêm|nhắc|gọi|thì))(?!\s+nữa)/giu, '0 giờ');
  s = s
    .replace(new RegExp(String.raw`(?<!\p{L})(?<!thứ\s)(${HOUR_WORD})(?=\s+rưỡi(?!\p{L}))`, 'giu'), (w) => spokenNumbers(`${w} giờ`).split(' ')[0]!)
    // "6 giờ mười lăm": the minutes in words, only where nothing is counted by them ("8 giờ năm người họp")
    .replace(new RegExp(String.raw`(\d\s*giờ\s+)((?:(?:một|hai|ba|bốn|tư|năm|lăm|sáu|bảy|tám|chín|mười|mươi|mốt)(?!\p{L})\s*){1,3})(?=phút|$|[,.]|sáng|trưa|chiều|tối|đêm|mai|nhắc|gọi|thì)`, 'giu'), (_, h: string, m: string) => `${h}${spokenNumbers(`${m.trim()} phút`).replace(/^(\d) /, '0$1 ')} `)
    .replace(/(?<!\p{L})buổi\s+(?=(?:sáng|trưa|chiều|tối|đêm)(?!\p{L}))/giu, '')
    .replace(new RegExp(String.raw`(\d{1,2})\s*(?:giờ|gio|h)(\s+${PERIOD})?\s+(?:kém|thiếu)\s+([1-9]|[1-5]\d)(?:\s*(?:phút|phut|p))?${END}`, 'giu'), (_, h: string, part: string | undefined, _p, m: string) => {
      const hour = Number(h);
      return `${hour === 1 ? 12 : hour === 0 ? 23 : hour - 1} giờ ${String(60 - Number(m)).padStart(2, '0')}${part ?? ''}`;
    })
    .replace(/(?<![\d:.,/-])(\d{1,2})\s+rưỡi(?!\p{L})(?!\s+(?:nghìn|ngàn|triệu|tỷ|tiếng|cân|ký|kg|lít|mét|tháng|năm))/giu, '$1 giờ 30')
    .replace(/(?<!\p{L})cuối\s+tuần\s+(?:sau|tới)(?!\p{L})/iu, 'thứ bảy tuần sau')
    .replace(/(?<!\p{L})cuối\s+tuần(?:\s+này)?(?!\p{L})/iu, 'thứ bảy');
  if (!/\d/.test(s)) for (const [said, hour] of MOMENTS) s = s.replace(new RegExp(String.raw`(?<!\p{L})(?:${said})(?!\p{L})`, 'iu'), hour);
  s = s.replace(/(?<!\p{L})(?:đúng|khoảng|tầm|chừng|cỡ)\s+(?=\d{1,2}\s*(?:giờ|h|:))/giu, '');
  // "lát nữa" is no time: half an hour, which the answer says
  return /\d/.test(s) ? s : s.replace(/(?<!\p{L})(?:(?:một|1)\s+)?(?:lát|chút|tí|lúc)\s+nữa(?!\p{L})/iu, '30 phút nữa');
}

/** "3 ngày nữa", "sau hai hôm", "2 tuần nữa". */
const DAYS_ON = /(?<![\p{L}\p{N}])(?:(\d{1,3}|một|hai|ba|bốn|năm|sáu|bảy|mười)\s+(ngày|hôm|bữa|tuần)\s+nữa|sau\s+(\d{1,3}|một|hai|ba|bốn|năm|sáu|bảy|mười)\s+(ngày|hôm|bữa|tuần)(?:\s+nữa)?)(?!\p{L})/iu;
/** The weekday or date in `s`, in days from today; null: none, or one that is not sure ("1/2 quả bưởi", a name "Mai", "tuần sau"). */
function placeDay(s: string, now: number): { offset: number; index: number; length: number; weekday: boolean } | null {
  const on = DAYS_ON.exec(s);
  if (on) {
    const n = Number(spokenNumbers(`${on[1] ?? on[3]} phút`).split(' ')[0]);
    return n > 0 ? { offset: n * (/tuần/iu.test(on[2] ?? on[4]!) ? 7 : 1), index: on.index, length: on[0].length, weekday: false } : null;
  }
  const d = parseDay(flat(s.replace(NEXT_WD, '$1nxt')), now);
  if (!d) return null;
  const said = flat(s.slice(d.index, d.index + d.length));
  const weekday = /^(?:thu|t\d|chu|cn)/.test(said);
  if (!weekday && !/^ngay\s/.test(said) && !/thang/.test(said) && !(Number(/^\d+/.exec(said)?.[0] ?? 0) > 12)) return null;
  return { offset: Math.round((toMs(d.day) - atDay(now)) / DAY_MS), index: d.index, length: d.length, weekday: weekday && !/ (?:nay|tuan)/.test(said) };
}
/** The hour of a day said with no hour ("mai nhắc tôi mang ô"), which the answer says. */
const HOUR_OF: Record<string, number> = { sang: 8, trua: 12, chieu: 15, toi: 20, dem: 21 };

/** 12-hour clock + period of the day → 24-hour hour, or null if impossible ("13 giờ sáng"). */
function to24(h: number, period: string | null): number | null {
  if (!period) return h <= 23 ? h : null;
  if (h > 12) return null;
  const p = period.replace(/\./g, '');
  if (/^(sáng|sang|am)$/.test(p)) return h === 12 ? 0 : h;
  if (/^(trưa|trua)$/.test(p)) return h < 11 ? h + 12 : h;
  if (/^(đêm|dem)$/.test(p)) return h === 12 ? 0 : h >= 6 ? h + 12 : h;
  return h === 12 ? 12 : h + 12; // chiều, tối, pm
}

// the regexes are case-insensitive, so "Một" arrives capitalised: anything not one of these is nửa / half (0.5)
const wordNum = (w: string) => (/^\d+$/.test(w) ? Number(w) : /^(một|mot|an?)$/i.test(w) ? 1 : 0.5);

/**
 * `undefined`: not a reminder request. `null`: a reminder request whose time is not understood (the LLM handles it).
 * `at` is always in the future and at most a year ahead.
 */
export function parseReminder(input: string, now: number, prefix = PREFIX, fallback = /(?<!\p{L})nhắc(?!\p{L})/iu.test(input.normalize('NFC')) ? 'Nhắc việc' : 'Reminder', morning = false): { at: number; text: string } | null | undefined {
  // "45 phút nữa nhắc tôi học bài": the time said first
  input = plainTime(input);
  if (prefix === PREFIX) {
    const told = TOLD_FIRST.exec(input.trim());
    if (told && !ASKS.test(input)) input = `nhắc tôi ${told[1]!.replace(/^mai$/iu, 'ngày mai')} ${told[2]}`;
    const r = timeFirst(input, now);
    if (r) return r;
  }
  const first = SOON_FIRST.exec(input);
  const said = first?.at(-1) ?? '';
  const pre = first && prefix.exec(said);
  const r = readTime(pre ? `${pre[0]} sau ${first[1]} ${said.slice(pre[0].length)}` : input, now, prefix, fallback, morning);
  return r && { at: r.at, text: r.text };
}

/** `period`: the part of the day already said elsewhere. `named`: a day was said ("ngày mai"), or a time from now on. */
function readTime(input: string, now: number, prefix: RegExp, fallback: string, morning: boolean, period: string | null = null): { at: number; text: string; named: boolean } | null | undefined {
  const s = input.normalize('NFC').trim();
  const pre = prefix.exec(s);
  if (!pre) return undefined;
  let rest = s.slice(pre[0].length).replace(SOON, 'sau $1');
  const cut = (m: RegExpExecArray | RegExpMatchArray) => (rest = `${rest.slice(0, m.index!)} ${rest.slice(m.index! + m[0].length)}`);

  let dayOffset = 0;
  let explicitDay = false;
  const dm = DAY.exec(rest.toLowerCase()) ?? LEAD_MAI.exec(rest);
  if (dm) {
    const w = dm[1]!;
    if (/mai|tomorrow/.test(w)) dayOffset = 1;
    explicitDay = true;
    const pod = w.split(/\s+/).find((x) => x in EN_PERIOD || new RegExp(`^${PERIOD}$`).test(x));
    if (pod) period = EN_PERIOD[pod] ?? pod;
    cut(dm);
  }
  let weekday = false;
  if (UNPLACED.test(rest) || DAYS_ON.test(rest)) {
    const d = dm || AGAIN.test(rest) ? null : placeDay(rest, now);
    if (!d) return null;
    // "sáng thứ sáu 8 giờ": the part of the day before it goes with it; "8 giờ sáng thứ sáu" keeps its hour whole
    const lead = new RegExp(String.raw`(?:^|\s)(?:(?:vào|hôm)\s+)*(?:(?<!(?:\d|giờ|h)\s*)${PERIOD}\s+)?$`, 'iu').exec(rest.slice(0, d.index));
    if (lead?.[1]) period = lead[1].toLowerCase();
    rest = `${rest.slice(0, lead ? lead.index : d.index)} ${rest.slice(d.index + d.length)}`;
    if (UNPLACED.test(rest)) return null;
    [dayOffset, explicitDay, weekday] = [d.offset, true, d.weekday];
  }

  let at: number | null = null;
  let hourSaid = false;
  const rm = REL.exec(rest.toLowerCase());
  if (rm) {
    const n = wordNum(rm[1]!);
    const hours = HOURS.test(rm[2]!);
    const extra = extraMin(hours, rm[3], rm[4]);
    if (extra === null || extra > 59) return null;
    if (n > 0) at = now + n * (hours ? 3_600_000 : 60_000) + extra * 60_000;
    explicitDay = true;
    cut(rm);
  } else {
    for (const am of rest.toLowerCase().matchAll(ABS)) {
      const [, anchor, hh, sep, mm, per, nayMai] = am;
      if (!anchor && !sep && !per) continue; // a bare number ("gọi 2 người") is not a time
      const min = !mm ? 0 : /^(rưỡi|ruoi)$/.test(mm) ? 30 : Number(mm);
      const p = per ?? period;
      const h = to24(Number(hh), p);
      if (h === null || min > 59) return null;
      if (nayMai === 'mai') {
        dayOffset = 1;
        explicitDay = true;
      }
      // "12 giờ đêm mai" ends tomorrow, it does not begin it
      if (h === 0 && Number(hh) === 12 && dayOffset === 1 && /^(?:đêm|dem)$/i.test(p ?? '')) dayOffset = 2;
      const day = new Date(now);
      day.setDate(day.getDate() + dayOffset);
      // "lúc 3" at 14:00 means 15:00: without a period, try the afternoon hour too; an alarm without one is the morning,
      // and "0h" is midnight, never noon
      const hoursToTry = p || h >= 12 || h === 0 || morning ? [h] : dayOffset > 0 && h <= 5 ? [h + 12] : [h, h + 12];
      const on = (d: Date, hr: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), hr, min).getTime();
      at = hoursToTry.map((hr) => on(day, hr)).find((t) => t > now) ?? null;
      if (at === null && !explicitDay) {
        const next = new Date(day);
        next.setDate(next.getDate() + 1);
        // "3 giờ" said at 16:30 is 15:00 tomorrow, not 03:00; "6 giờ" at 23:30 stays 06:00, and an alarm always keeps the morning
        at = on(next, !morning && h >= 1 && h <= 5 ? hoursToTry.at(-1)! : h);
      }
      // "thứ ba 8 giờ sáng" said on a Tuesday at noon: the next one
      if (at === null && weekday) at = on(new Date(day.getFullYear(), day.getMonth(), day.getDate() + 7), h);
      // "12 giờ đêm nay", "1 giờ đêm nay": the night that is coming ends after midnight
      if (at === null && dm && dayOffset === 0 && h < 6 && /^(?:đêm|dem)$/i.test(p ?? '')) at = on(new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1), h);
      hourSaid = true;
      cut(am);
      break;
    }
    // a day alone, and nothing in the rest that could be its hour
    if (at === null && !hourSaid && explicitDay && prefix === PREFIX && !morning && !/\d|(?<!\p{L})(?:giờ|gio|rưỡi|lúc|trước|sau|khi|nếu|gì|nào|không|chưa|at|by|before|when|if)(?!\p{L})/iu.test(rest)) {
      const h = period ? HOUR_OF[fold(period)] : dayOffset > 0 ? 8 : undefined;
      const day = new Date(now);
      if (h !== undefined) at = new Date(day.getFullYear(), day.getMonth(), day.getDate() + dayOffset, h).getTime();
    }
  }
  if (at === null || at <= now || at - now > MAX_AHEAD_MS) return null;
  const text = rest
    .replace(/\s+/g, ' ')
    .replace(/^(?:\s|[,.:]|để|de|là|la|rằng|rang|to|that|lúc|luc|at|vào|vao)+(?=\s|$)/gi, '')
    .replace(/^[\s,.:]+/, '')
    .replace(/^(?:giúp|hộ|giùm|dùm)\s+(?:tôi|mình|anh)(?!\p{L})\s*/iu, '')
    // "gọi mẹ nhé em", "học bài cái nhé"; "gọi em" keeps its word
    .replace(/(?:[\s,.!?]+cái)?(?:(?:^|[\s,.!?]+)(?:nhé|nhe|nha|nhá|nghe|giúp|giup|giùm|dùm|hộ|với|voi|ạ|please)(?=[\s,.!?]|$)(?:\s+(?:em|tôi|mình|cái)(?!\p{L}))*)+[\s,.!?]*$/iu, '')
    .replace(/[\s,.!?]+$/, '')
    .trim();
  return { at, text: (text || fallback).slice(0, 200), named: explicitDay };
}

const TIME_HEAD = String.raw`(?:\d|(?:hai|ba|bốn|năm|sáu|bảy|mười)\s+(?:ngày|hôm|bữa|tuần)\s+nữa(?!\p{L})|(?:vào|vao|sau|lúc|luc|ngày|ngay|hôm|hom|mai|thứ|thu|t[2-7]|chủ|chu|cn|nửa|nua|một|mot|sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem)(?!\p{L}))`;
const ME = '(?:tôi|toi|mình|minh|em|anh|tớ)(?!\\p{L})';
/** "tối nay 9 giờ nhắc tôi gọi mẹ", "sáng mai 6 giờ gọi tôi dậy", "nửa tiếng nữa báo tôi": the time, who is told, what. */
const ONCE_FIRST = new RegExp(
  String.raw`^\s*(?:(?:hey\s+)?vegas?\s*(?:ơi|oi)?\s*[,.]?\s*)?(?:nhớ\s+)?(${TIME_HEAD}.{0,60}?)[\s,]+(?:(?:thì|thi|nhớ|nho|hãy|em|vegas?(?:\s+ơi)?)\s+)*(?:(?:nhắc|nhac)(?:\s+(?:nhở|nho))?(?!\s+lại)(?:\s+${ME})?|(?:báo|bao)\s+(?:cho\s+)?${ME}(?!\s+(?:biết|biet|tin|giá|gia|kết quả))|((?:gọi|goi|kêu)\s+${ME}\s+(?:dậy|day)|(?:đánh thức|danh thuc)(?:\s+${ME})?))(?!\p{L})\s*(.*)$`,
  'isu',
);
/** "9 giờ tối nhắc tôi kiểm tra xem cửa khoá chưa": the question is what to look at, not one to VEGAS. */
export const CHECKS = /^\s*(?:kiểm tra|xem lại|hỏi)(?!\p{L})/iu;
/** "mai tôi đi khám, nhắc tôi nhé": what it is about first. "sáng nay mẹ nhắc tôi" tells something. */
const TOLD_FIRST = /^((?:(?:sáng|trưa|chiều|tối|ngày)\s+)?mai|(?:trưa|chiều|tối)\s+nay)\s+(?:(?:tôi|mình|anh)\s+)?(\S.{2,70}?)(?<!(?<!\p{L})(?:mẹ|bố|vợ|chồng|cô|thầy|bạn|sếp|họ|ai|hay|đã|quên|không|đừng|khỏi|chưa|cứ|phải))[\s,]+(?:em\s+)?(?:nhớ\s+)?nhắc\s+(?:tôi|mình|anh)(?:\s+(?:nhé|nha|với|đi|giúp|hộ|em|ạ))*[\s.!]*$/iu;
/** Undefined unless what comes before "nhắc tôi" is a time and nothing else ("9 giờ tối mẹ nhắc tôi …" tells something). */
function timeFirst(s: string, now: number): { at: number; text: string } | undefined {
  const m = ONCE_FIRST.exec(s.trim());
  if (!m || ASKS.test(s) || (ASKS_LAST.test(s) && !CHECKS.test(m.at(-1)!))) return undefined;
  const [, , wake, what] = m;
  const head = m[1]!.replace(/^(sáng|trưa|chiều|tối|đêm)$/iu, '$1 nay'); // "tối nhắc tôi gọi mẹ"
  const read = (rest: string) => readTime(`nhắc tôi ${rest}`.replace(/^(nhắc tôi )mai(?!\p{L})/iu, '$1ngày mai'), now, PREFIX, '', !!wake);
  const plain = read(head);
  // "sáng mai gọi tôi dậy lúc 6 giờ": the day first, the hour after
  if (plain?.text !== '' && !(wake && !CLOCK_LEFT.test(head) && /^(?:(?:sáng|trưa|chiều|tối)\s+)?(?:ngày\s+mai|mai|nay|hôm\s+nay)$/iu.test(head) && CLOCK_LEFT.test(what!))) return undefined;
  const r = read(`${head} ${what}`);
  return r ? { at: r.at, text: r.text || (wake ? 'Báo thức' : 'Nhắc việc') } : undefined;
}

/** A reminder for an hour the owner said ("trước 8 giờ" is when something is due, not when to say it). */
export const remindsAtHour = (text: string, now: number) => CLOCK_LEFT.test(text) && !/(?<!\p{L})(?:trước|(?<!(?:gia|đáo|thời|kỳ|giới|quyền|hữu|vô|ngắn|dài|trung|quá|hết)\s)hạn)(?!\p{L})/iu.test(text) && !!parseReminder(text, now);

/** "Thêm lịch họp 3h chiều mai" → { at, text: "họp" }, same rules as parseReminder (M14). */
export const parseEvent = (input: string, now: number) => parseReminder(input, now, EVENT_PREFIX, 'Event');

const HEY = String.raw`(?:(?:hey\s+)?vegas?\s*(?:ơi|oi)?\s*[,.]?\s*)?`;
/** "hẹn 10 phút", "canh 5 phút": without "giờ" these are everyday words, so minutes and nothing that tells a story ("hẹn 2 tiếng nữa gặp", "canh 10 phút là chín"). */
const SHORT_TIMER = /^\s*(?:(?:vegas?|em)[\s,ơi]*)*(?:hẹn|canh|đếm|bấm)(?!\s+giờ)(?!\p{L})/iu;
const SHORT_REST = /(?:phút|tiếng|giây)(?:\s+(?:nữa|đi|nhé|nha|giúp|hộ|cho|tôi|mình|anh|em|với))*[\s.!]*$|phút\s+(?:để|cho|luộc|nấu|hấp|nướng|ủ|ngâm|rửa|sấy)(?!\p{L})/iu;
/** "hẹn giờ 10 phút", "hẹn giờ 1 tiếng luộc trứng", "set a timer for 5 minutes": a countdown, kept as a reminder. */
const TIMER = new RegExp(
  String.raw`^\s*${HEY}(?:(?:đặt|dat|set)\s+(?:(?:một|mot|an?)\s+)?)?(hẹn giờ|hen gio|hẹn|tính giờ|bấm giờ|bam gio|bấm|đếm ngược|dem nguoc|đếm|canh giờ|canh gio|canh|timer)(?:\s+(?:(?:cho|giúp|hộ)\s+)?(?:tôi|mình|anh))?(?:\s+(?:for|trong))?\s+(\d{1,4}|an?|một|mot|nửa|nua)\s*${UNIT}${END}${EXTRA}[\s,.:]*(?:nữa(?!\p{L})\s*)?(?:cho\s+(?:tôi|mình|anh)(?!\p{L})\s*)?(?:(?:để|de|cho|for|to)\s+)?(.*)$`,
  'iu',
);
/** "đặt báo thức cho tôi 6 giờ": whom it is for, never its name. */
const FOR_ME = String.raw`(?:cho|giúp|hộ)\s+(?:tôi|mình|anh)(?!\p{L})`;
const FOR_ME_LAST = new RegExp(String.raw`\s+${FOR_ME}((?:\s+(?:nhé|nha|với|đi|ạ))*[\s.!]*)$`, 'iu');
/** "đặt báo thức 6h30", "wake me up at 6". */
const ALARM_PREFIX = new RegExp(String.raw`^\s*${HEY}(?:(?:đặt|dat|set)\s+(?:${FOR_ME}\s+)?(?:(?:một|mot|an?)\s+)?)?(?:báo thức|bao thuc|(?<=(?:đặt|dat)\s+)(?:chuông|chuong)(?:\s+báo thức)?|alarm(?:\s+for)?|wake me up|(?:gọi|goi|kêu)\s+(?:tôi|toi|mình|minh|em|anh)\s+(?:dậy|day)|(?:đánh thức|danh thuc)(?:\s+(?:tôi|toi|mình|minh|em|anh))?)(?:\s+${FOR_ME})?(?=\s|$)\s*`, 'i');

/** A countdown of 1 minute to 24 hours: `undefined` if the text is not one (the 15 s reminder tick is too coarse for seconds). */
export function parseTimer(input: string, now: number): { at: number; text: string; timer: true } | undefined {
  if (SHORT_TIMER.test(input) && !SHORT_REST.test(input)) return undefined;
  const m = TIMER.exec(input.normalize('NFC').trim());
  if (!m) return undefined;
  const [, word, n, unit, ruoi, mins, rest] = m;
  const hours = HOURS.test(unit!);
  const extra = extraMin(hours, ruoi, mins);
  if (extra === null || extra > 59) return undefined;
  const minutes = wordNum(n!) * (hours ? 60 : 1) + extra;
  if (minutes < 1 || minutes > 24 * 60) return undefined;
  const vi = !/^timer$/i.test(word!);
  const name = rest!.replace(/(?:[\s,.!?]|nhé|nhe|nha|giúp|giup|please)+$/gi, '').trim();
  const done = vi ? 'Hết giờ' : "Time's up";
  const text = name ? `${done}: ${name}` : `${done} (${extra ? `${minutes} ${vi ? 'phút' : 'min'}` : `${wordNum(n!)} ${vi ? (hours ? 'tiếng' : 'phút') : hours ? 'h' : 'min'}`})`;
  return { at: now + minutes * 60_000, text: text.slice(0, 200), timer: true };
}

/** What a timer is for, out of the text `parseTimer` wrote: "Hết giờ: luộc trứng" -> "luộc trứng", "Hết giờ (10 phút)" -> "10 phút"; null = not a timer. */
export const timerName = (text: string): string | null => {
  const m = /^(?:Hết giờ|Time's up)(?:: (.+)| \((.+)\))$/.exec(text);
  return m && (m[1] ?? m[2]!);
};
/** The end of a Vietnamese timer as a sentence's: "hết giờ luộc trứng", "hết 10 phút". */
export const timerEnd = (text: string): string | null => text.startsWith('Hết giờ') && timerName(text) ? `hết ${text.startsWith('Hết giờ:') ? 'giờ ' : ''}${timerName(text)}` : null;

/** An alarm at a clock time, once; same time rules as parseReminder. */
export const parseAlarm = (input: string, now: number) => parseReminder(input.replace(FOR_ME_LAST, '$1'), now, ALARM_PREFIX, /alarm|wake me/i.test(input) ? 'Alarm' : 'Báo thức', true);

// --- reminders that come again ---

const WHOLE = (s: string) => String.raw`(?<![\p{L}\p{N}])(?:${s})(?![\p{L}\p{N}])`;
const rx = (s: string, flags = 'iu') => new RegExp(WHOLE(s), flags);
const VI_PERIOD = 'sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem';
const DAY_WORD = 'hai|ba|tư|năm|sáu|bảy|bẩy|[2-7]';
const EN_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAY = String.raw`(?:thứ|thu)\s*(?:${DAY_WORD}|tu|nam|sau|bay)|t[2-7]|chủ\s*nhật|chu\s*nhat|cn|(?:${EN_DAYS.join('|')})s?`;
/** "mỗi", "hằng"; not the goods of "giao hàng ngày mai", nor "hàng" before "ngày mai". */
const EACH = String.raw`(?:mỗi|moi|mọi|từng|every|each|hằng|(?<!(?:giao|lấy|lay|nhận|nhan|mua|bán|ban|đặt|dat|gửi|gui|trả|tra|đơn|don|cửa|cua|khách|khach|ngân|ngan|nhập|nhap|xuất|xuat|kiểm|kiem|bốc|boc|xếp|xep|soạn|soan|ship)\s)(?:hàng|hang)(?!\s+\S+\s+(?:mai|kia|mốt|nay|này)(?![\p{L}\p{N}])))`;
const SOME = String.raw`\d+|hai|ba|bốn|năm|vài|mấy`;
const SPAN = 'ngày|ngay|tuần|tuan|tháng|thang|giờ|gio|tiếng|tieng|phút|phut';
/** Any word that means "again and again", read here or not. */
const AGAIN = rx(
  [
    String.raw`${EACH}\s+(?:(?:một|1|${SOME})\s+)?(?:buổi\s+)?(?:cuối\s+|đầu\s+|giữa\s+)?(?:${SPAN}|${VI_PERIOD}|năm|quý|days?|weeks?|weekday|weekend|months?|years?|hours?|minutes?|time|morning|afternoon|evening|night|other)`,
    String.raw`(?:mỗi|moi|từng|hằng|every|each|các)\s+(?:buổi\s+)?(?:(?:${VI_PERIOD})\s+)?(?:ngày\s+)?(?:${WEEKDAY})`,
    String.raw`mỗi\s+(?:khi|lần(?!\s+(?:\d|một|hai|ba)))`,
    String.raw`(?:${SPAN}|hôm|${VI_PERIOD}|năm|${WEEKDAY})\s+(?:nào|nao)\s+(?:cũng|cung)|tất cả (?:các )?ngày|(?:các\s+)?ngày\s+(?:thường|trong tuần)|các ngày\s+làm việc`,
    String.raw`(?:${SOME})\s+(?:${SPAN})\s+(?:một|1|mỗi)\s+lần`,
    String.raw`cách\s+(?:ngày|nhật|(?:${SOME})\s+(?:${SPAN}))|cứ\s+(?:cách\s+)?(?:${SOME})\s+(?:${SPAN})`,
    String.raw`lặp lại|định kỳ|đều đặn|thường xuyên|everyday|daily|weekly|monthly|yearly|hourly|weekdays|weekends|(?:${EN_DAYS.join('|')})s`,
  ].join('|'),
);
/** Ways to repeat that are not kept here: asked about, never stored as something near it. */
const NOT_KEPT = rx(
  [
    String.raw`trừ|except|until|yearly|hourly|(?:every|each)\s+(?:other|time)|first|last`,
    String.raw`cách\s+(?:ngày|nhật|(?:${SOME})\s+(?:${SPAN}))|cứ\s+(?:cách\s+)?(?:${SOME})\s+(?:${SPAN})`,
    String.raw`(?:${SOME})\s+(?:${SPAN})\s+(?:một|1|mỗi)\s+lần|(?:${EACH})\s+(?:${SOME}|1|một)\s+(?:${SPAN}|days?|weeks?|months?|hours?|minutes?)`,
    String.raw`(?:${EACH})\s+(?:giờ|gio|tiếng|tieng|phút|phut|năm|quý|hours?|minutes?|years?)|(?:giờ|tiếng|phút|năm)\s+nào\s+cũng|mỗi\s+(?:khi|lần(?!\s+(?:\d|một|hai|ba)))`,
    String.raw`(?:[2-9]|\d\d|hai|ba|bốn|vài|mấy)\s+(?:lần|lan|times)|twice`,
    String.raw`ngày\s+(?:làm việc(?!\s+nhà)|thường|trong tuần|lễ|nghỉ|chẵn|lẻ)|(?:các\s+)?ngày\s+trong\s+tuần`,
    String.raw`(?<!(?:mỗi|hàng|hằng)\s)(?:tuần|tháng)\s+(?:này|sau|tới|trước)`,
    String.raw`âm lịch|rằm|(?:mùng|mồng|mung|mong)\s*(?:\d|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)\S*|đầu tiên|(?:đầu|giữa)\s+(?:mỗi\s+|hằng\s+|hàng\s+)?(?:tuần|tháng)`,
    String.raw`(?:bắt đầu|kể)\s+từ|từ\s+(?:mai|tuần|tháng)|(?:đến|tới)\s+(?:khi|hết(?!\s+(?:thứ|chủ))|ngày|cuối|tháng|tết)|trong\s+(?:vòng\s+)?(?:${SOME}|1|một)\s+(?:ngày|tuần|tháng)`,
  ].join('|'),
);
/** After a number, these make it an hour ("thứ 2, 7 giờ tối"), not one more day. */
const HOUR_AFTER = String.raw`(?!\d|\s*(?:h|g|:|giờ|gio|rưỡi|ruoi|am|pm|${VI_PERIOD})(?!\p{L}))`;
const DAY_NUM: Record<string, number> = { hai: 1, ba: 2, tu: 3, nam: 4, sau: 5, bay: 6 };
const dayNumber = (word: string): number => {
  const w = fold(word).replace(/^thu ?(?!r)/, '');
  const en = EN_DAYS.findIndex((d) => w.startsWith(d));
  return en >= 0 ? en : /^(?:chu ?nhat|cn)$/.test(w) ? 0 : (DAY_NUM[w] ?? Number(w.replace('t', '')) - 1);
};

/** The weekdays named first in `s` and where: a list ("thứ hai, tư và sáu") or a span ("thứ 2 đến thứ 6"). null: a list that is not clear. */
function readDays(s: string): { days: number[]; from: number; to: number; span: boolean } | null | undefined {
  const weekend = rx(String.raw`(?:(?:vào|mỗi|on|every)\s+)*(?:cuối\s+tuần(?:\s+nào\s+cũng)?|weekends?)`).exec(s);
  if (weekend) return { days: [6, 0], from: weekend.index, to: weekend.index + weekend[0].length, span: false };
  const work = rx(String.raw`(?:(?:on|every)\s+)*weekdays?`).exec(s);
  if (work) return { days: [1, 2, 3, 4, 5], from: work.index, to: work.index + work[0].length, span: true };
  const first = rx(WEEKDAY).exec(s);
  if (!first) return undefined;
  const days = [dayNumber(first[0])];
  let to = first.index + first[0].length;
  let span = false;
  const join = String.raw`(\s*(?:,\s*(?:và|and)?|-|–|(?<!\p{L})(?:và|va|với|and|đến hết|đến|den|tới|to|through)(?!\p{L})|\s)\s*)`;
  // a short name only where nothing else follows that it could belong to: "thứ hai, năm người họp" is not Thursday
  const short = String.raw`(?:${DAY_WORD})(?=\s*(?:$|[,.;]|-)|\s+(?:${DAY_WORD}|\d|và|đến|tới|lúc|vào|thì|nhắc|${EACH}|${VI_PERIOD}|nào)(?!\p{L}))`;
  const next = new RegExp(String.raw`${join}(?:(?:mỗi\s+)?(${WEEKDAY})(?![\p{L}\p{N}])|(${short})(?!\p{L})${HOUR_AFTER})`, 'iuy');
  for (;;) {
    next.lastIndex = to;
    const m = next.exec(s);
    if (!m) break;
    const day = dayNumber(m[2] ?? m[3]!);
    if (/đến|den|tới|to|through|-|–/iu.test(m[1]!)) {
      span = true;
      for (let d = days.at(-1)!; d !== day; ) days.push((d = (d + 1) % 7));
    } else days.push(day);
    to = next.lastIndex;
  }
  if (new RegExp(String.raw`^\s*(?:,|-|–|và|đến|tới)\s*(?:${DAY_WORD})(?![\p{L}\p{N}])${HOUR_AFTER}`, 'iu').test(s.slice(to))) return null;
  return { days: [...new Set(days)], from: first.index, to, span };
}

/**
 * What `s` repeats on (`kind`: "d" every day, "w1,4" weekdays with 0 = Sunday, "m5,31" days of the month), with those words cut
 * out; undefined: it does not repeat; null: it does, but not in a way kept here.
 */
function readRepeat(s: string, alarm: boolean): { kind: string; rest: string; period: string | null } | null | undefined {
  const found = readDays(s);
  if (!AGAIN.test(s)) {
    if (!found || found.days.length < 2) return undefined;
    // "từ thứ hai đến thứ năm" alone: this week's, or every week's? The whole working week is every week's, and the answer says so
    const working = found.span && found.days.length === 5 && found.days.every((d) => d >= 1 && d <= 5);
    if (!alarm && !working) return found.span ? null : undefined;
    if (!found.span) return null;
  }
  if (found === null || NOT_KEPT.test(s)) return null;
  let rest = s;
  let period: string | null = null;
  if (found) {
    // "vào mỗi tối thứ hai": the words before the day go with it; "9 tối thứ hai" keeps its hour whole
    const lead = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:(?:vào|cứ|từ|các|on|from|ngày|buổi|${EACH})\s+)*(?:(?<!\d\s*)(${VI_PERIOD})\s+)?$`, 'iu').exec(s.slice(0, found.from));
    period = lead?.[1] ?? null;
    rest = `${s.slice(0, lead ? lead.index : found.from)} ${s.slice(found.to).replace(/^\s+(?:nào|nao)\s+(?:cũng|cung)(?!\p{L})/iu, '')}`;
  }
  const cut = (pattern: string) => {
    const m = rx(String.raw`(?:(?:vào|cứ|của|lặp lại|đều đặn|định kỳ)\s+)*(?:${pattern})(?:\s+(?:một|1)\s+lần)?(?:\s+(?:lặp lại|đều đặn|định kỳ))?`).exec(rest);
    if (m) rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`;
    return m;
  };
  let month: number[] | null = null;
  if (rx(String.raw`${EACH}\s+(?:cuối\s+)?(?:tháng|thang)|tháng nào cũng|cuối\s+tháng nào cũng`).test(rest)) {
    const end = cut(String.raw`(?:ngày\s+)?cuối(?:\s+cùng)?(?:\s+của)?\s+(?:${EACH}\s+)?tháng(?:\s+nào\s+cũng)?|${EACH}\s+cuối\s+tháng`);
    const on = end ? null : cut(String.raw`(?:(?:các|mỗi)\s+)*((?:ngày|ngay)\s*\d{1,2}${HOUR_AFTER}(?:\s*(?:,|và|va)\s*(?:ngày\s*)?\d{1,2}${HOUR_AFTER})*)`);
    month = end ? [31] : (on?.[1]!.match(/\d+/g) ?? []).map(Number);
    if (!month.length || month.some((n) => n < 1 || n > 31)) return null;
    cut(String.raw`${EACH}\s+(?:tháng|thang)|tháng nào cũng`);
  }
  cut(String.raw`${EACH}\s+(?:tuần|tuan|week)|tuần nào cũng|weekly`);
  const part = cut(String.raw`${EACH}\s+(?:buổi\s+)?(${VI_PERIOD}|morning|afternoon|evening|night)|(${VI_PERIOD})\s+nào\s+cũng`);
  if (part) period = EN_PERIOD[(part[1] ?? '').toLowerCase()] ?? part[1] ?? part[2]!;
  // "mỗi ngày 5 nhắc tôi…": the day of a month, or five of something every day?
  if (!month && new RegExp(String.raw`${EACH}\s+ngày\s+\d{1,2}(?!\d)(?=\s*(?:$|,|\d)|\s+(?:lúc|vào)(?!\p{L}))`, 'iu').test(rest)) return null;
  const everyDay = cut(String.raw`${EACH}\s+(?:ngày|ngay|day)|(?:ngày|hôm) nào cũng|everyday|daily`) ?? part;
  if (AGAIN.test(rest) || (found && month)) return null;
  const kind = month ? `m${[...new Set(month)].sort((a, b) => a - b).join(',')}` : found ? (found.days.length === 7 ? 'd' : `w${[...found.days].sort((a, b) => a - b).join(',')}`) : everyDay ? 'd' : null;
  return kind ? { kind, rest, period: period?.toLowerCase() ?? null } : null;
}

/** The next time after `now` a reminder of this kind rings, at the clock time of `at`; the 31st of a short month is its last day. */
export function nextRepeat(kind: string, at: number, now: number): number | null {
  const [t, n] = [new Date(at), new Date(now)];
  const on = kind.slice(1).split(',').map(Number);
  for (let i = 0; i <= 31; i++) {
    const d = new Date(n.getFullYear(), n.getMonth(), n.getDate() + i, t.getHours(), t.getMinutes());
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    if (d.getTime() > now && (kind === 'd' || (kind[0] === 'w' && on.includes(d.getDay())) || (kind[0] === 'm' && on.some((x) => Math.min(x, last) === d.getDate())))) return d.getTime();
  }
  return null;
}

/** "mỗi ngày", "thứ hai đến thứ sáu hằng tuần", "ngày 5 hằng tháng": the kind as said; null for a reminder that rings once. */
export function repeatText(r: { daily?: number; repeat?: string | null }, vi = true): string | null {
  if (!r.repeat) return r.daily ? (vi ? 'mỗi ngày' : 'daily') : null;
  const on = r.repeat.slice(1).split(',').map(Number);
  const and = (x: string[]) => (x.length > 1 ? `${x.slice(0, -1).join(', ')} ${vi ? 'và' : 'and'} ${x.at(-1)}` : x[0]!);
  if (r.repeat[0] === 'm') return vi ? `ngày ${and(on.map(String))} hằng tháng` : `on day ${and(on.map(String))} of every month`;
  const week = on.map((d) => (d + 6) % 7).sort((a, b) => a - b); // Monday first
  const name = (d: number) => (vi ? ['thứ hai', 'thứ ba', 'thứ tư', 'thứ năm', 'thứ sáu', 'thứ bảy', 'chủ nhật'][d]! : new Date(2024, 0, 1 + d).toLocaleDateString('en-GB', { weekday: 'long' }));
  const span = week.length > 2 && week.at(-1)! - week[0]! === week.length - 1;
  const days = span ? `${name(week[0]!)} ${vi ? 'đến' : 'to'} ${name(week.at(-1)!)}` : and(week.map(name));
  return vi ? `${days} hằng tuần` : `every ${days}`;
}

const REPEAT_ALARM = new RegExp(String.raw`^\s*${HEY}(?:(?:đặt|dat|set)\s+(?:${FOR_ME}\s+)?(?:(?:một|mot|an?)\s+)?)?(?:(?:báo thức|bao thuc|hẹn giờ|hen gio)|(?:alarm|timer)(?:\s+for)?|wake me up|(?:đánh thức|danh thuc)(?:\s+(?:tôi|mình|em|anh))?|gọi (?:tôi|mình|em|anh) dậy)(?:\s+${FOR_ME})?(?=\s|$)\s*`, 'i');
/** "tạo lời nhắc đổ rác 21h mỗi thứ hai". */
const REPEAT_SET = new RegExp(String.raw`^\s*${HEY}(?:đặt|tạo|thêm)\s+(?:lời\s+|lịch\s+)?nhắc(?:\s+nhở)?(?:\s+(?:tôi|mình|em|anh))?(?=\s|$)\s*`, 'i');
/** The time said first: "mỗi tối 9 giờ nhắc tôi uống thuốc", also after "tôi muốn em". */
const TIME_FIRST = new RegExp(
  String.raw`^\s*${HEY}(?:(?:(?:tôi|mình|em|anh)\s+)?(?:muốn|cần|nhờ|nhớ|hãy)(?:\s+(?:em|vegas?))?\s*)?((?:(?:\d|(?:cứ|vào|lúc|từ|các|cuối|ngày|hôm|on|at|from|${VI_PERIOD}|${WEEKDAY}|${EACH})(?!\p{L})).{0,120}?)?)[\s,]*(?<!\p{L})(?:(?:thì|hãy|em|vegas?|please)\s+)*(?:(?:nhắc|nhac)(?:\s+(?:nhở|nho))?\s+(?:tôi|toi|mình|minh|em|anh|tớ)|remind\s+me)\s+(.+)$`,
  'iu',
);
const ASKS = /\?\s*$|(?<!\p{L})(?:mấy giờ|khi nào|bao giờ)(?!\p{L})/iu;
const ASKS_LAST = /(?<!\p{L})(?:gì|không|chưa|à|hả|nào|sao|gì vậy)[\s.!]*$/iu;
const CLOCK_LEFT = new RegExp(String.raw`\d\s*(?:h|giờ|gio|:\s*\d)(?!\p{L})|\d\s*(?:${VI_PERIOD}|am|pm)(?!\p{L})`, 'iu');

/** "ngày nào 9 giờ tối cũng" → "ngày nào cũng 9 giờ tối"; "từ nay" says nothing about when. */
const plainly = (input: string) =>
  spokenNumbers(input)
    .trim()
    .replace(/(?<!\p{L})(nào)\s+(.{1,30}?)\s+cũng(?!\p{L})/iu, '$1 cũng $2')
    // the working week: "ngày làm việc", "các ngày trong tuần", "mỗi ngày trừ cuối tuần"
    .replace(/(?<!\p{L})(?:(?:mỗi|các|những|mọi|tất cả|vào)\s+)*(?:ngày\s+(?:làm việc|đi làm|thường|trong tuần)|(?:ngày|hôm)\s+nào cũng|ngày)(?:\s+trong\s+tuần)?(?=\s)\s+(?:trừ|ngoại trừ|không tính)\s+(?:cuối tuần|thứ (?:bảy|7) (?:và |với )?chủ nhật)(?!\p{L})/iu, 'mỗi thứ hai đến thứ sáu')
    .replace(/(?<!\p{L})(?:(?:mỗi|các|những|mọi|tất cả|vào)\s+)*ngày\s+(?:làm việc|đi làm|thường|trong tuần)(?:\s+trong\s+tuần)?(?!\p{L})(?!\s+(?:lễ|nhà|này|sau|tới|trước))/iu, 'mỗi thứ hai đến thứ sáu')
    .replace(/(?<!\p{L})từ\s+(?:nay|giờ|bây giờ|hôm nay)(?:\s+trở đi)?(?!\p{L})[\s,]*/iu, '');

const BUT_DAYS = new RegExp(String.raw`(?:,\s*)?(?<!\p{L})(?:nhưng\s+)?(?:trừ|ngoại trừ|ngoài trừ|không tính)\s+(?:(?:các|những|ngày|hôm|ra|mỗi)\s+)*(?=(?:cuối\s+tuần|${WEEKDAY}|lễ|tết|nghỉ|mai|nay)(?![\p{L}\p{N}]))`, 'iu');
const NAME_OF_DAY = ['chủ nhật', 'thứ hai', 'thứ ba', 'thứ tư', 'thứ năm', 'thứ sáu', 'thứ bảy'];
/** "mọi ngày trừ chủ nhật" → every other day by its name: read as it stands, the day left out was the only one kept. */
function lessDays(s: string): string {
  const m = BUT_DAYS.exec(s);
  if (!m) return s;
  const [head, tail] = [s.slice(0, m.index), s.slice(m.index + m[0].length)];
  const out = readDays(tail);
  const base = readDays(head);
  if (!out || out.from !== 0 || base === null) return s;
  const days = (base?.days ?? [1, 2, 3, 4, 5, 6, 0]).filter((d) => !out.days.includes(d));
  const cut = base ? `${head.slice(0, base.from)} ${head.slice(base.to)}` : head;
  const rest = cut.replace(/(?<!\p{L})(?:(?:mỗi|mọi|các|hằng|hàng|tất cả|cả|những)\s+)+(?:ngày|tuần)(?:\s+trong tuần)?(?!\p{L})|(?<!\p{L})(?:ngày|hôm|sáng|tối)\s+nào\s+cũng(?!\p{L})/giu, ' ');
  return days.length ? `${rest} mỗi ${days.map((d) => NAME_OF_DAY[d]).join(', ')} ${tail.slice(out.to)}`.replace(/\s+/g, ' ').trim() : s;
}

/** Whether the words mean "again and again": such a sentence is never kept as a reminder that rings once. */
export function saysAgain(input: string): boolean {
  const s = plainly(input);
  return AGAIN.test(s) || BUT_DAYS.test(s) || !!readDays(s)?.span;
}

/**
 * "nhắc tôi đổ rác 21h mỗi thứ hai và thứ năm", "báo thức 6 giờ sáng thứ hai đến thứ sáu", "ngày 5 hằng tháng nhắc tôi đóng
 * tiền trọ" (8:00 when no hour is said). `undefined`: not a reminder, or one that does not repeat. `null`: it repeats, but when
 * is not clear: the owner is asked, no AI. An hour without a part of the day is read as on the clock, 1 to 5 as the afternoon
 * (an alarm: the morning), whatever the time is now.
 */
export function parseRepeating(input: string, now: number): { at: number; text: string; daily?: true; repeat?: string } | null | undefined {
  let s = lessDays(plainly(input)).replace(/\s+(?:được|đc)\s+không\s*\??$/iu, '');
  if (ASKS.test(s)) return undefined;
  // "ngày thường 7 giờ gọi tôi dậy": the time first; any other word in it ("mỗi sáng mẹ gọi tôi dậy") is somebody's story
  // "hằng ngày báo thức 6 giờ": the hour last
  if (/báo thức|dậy|đánh thức/iu.test(s)) s = s.replace(FOR_ME_LAST, '');
  s = s.replace(/^\s*((?:mỗi|hằng|hàng)\s+(?:ngày|sáng|trưa|chiều|tối))[\s,]+(?:báo thức|(?:gọi|kêu)\s+(?:tôi|mình|anh)\s+dậy|đánh thức(?:\s+(?:tôi|mình|anh))?)\s+(?:lúc\s+)?(\d.*)$/iu, 'báo thức $2 $1');
  const wake = ASKS_LAST.test(s) ? null : WAKE_LAST.exec(s);
  if (wake) s = `báo thức ${wake[1]}`;
  const alarm = REPEAT_ALARM.exec(s);
  const pre = PREFIX.exec(s) ?? REPEAT_SET.exec(s) ?? alarm;
  const first = pre ? null : TIME_FIRST.exec(s);
  if (!pre && (!first || ASKS_LAST.test(s))) return undefined;
  const r = readRepeat(pre ? s.slice(pre[0].length) : `${first![1]} ${first![2]}`, !!alarm);
  if (!r) return r === undefined && BUT_DAYS.test(s) ? null : r;
  const base = new Date(now).setHours(5, 59, 0, 0);
  const vi = !/remind me|alarm|timer|wake me/i.test(s);
  const at = (rest: string) => readTime(`nhắc tôi ${rest}`, base, PREFIX, alarm ? (vi ? 'Báo thức' : 'Alarm') : vi ? 'Nhắc việc' : 'Reminder', !!alarm, r.period);
  const t = at(r.rest) ?? (r.kind[0] === 'm' && !CLOCK_LEFT.test(r.rest) ? at(`${r.rest} lúc 8 giờ sáng`) : null);
  if (!t || t.named || CLOCK_LEFT.test(t.text)) return null;
  const next = nextRepeat(r.kind, t.at, now);
  if (next === null) return null;
  if (wake && t.text !== 'Báo thức') return undefined;
  const text = t.text.replace(/(?:[\s,]|(?<!\p{L})(?:giúp (?:tôi|mình|em)|vào|từ|các|cứ|và|lúc|on|at|from))+$/giu, '') || t.text;
  return { at: next, text, ...(r.kind === 'd' ? { daily: true as const } : { repeat: r.kind }) };
}

const WAKE_LAST = /^((?:mỗi|ngày|thứ|các|hằng|hàng|cuối tuần|từ|t[2-7]|sáng)(?!\p{L}).{0,60}?\d.{0,20}?)[\s,]+(?:thì\s+)?(?:báo thức|(?:gọi|kêu)\s+(?:tôi|mình|anh)\s+dậy|đánh thức(?:\s+(?:tôi|mình|anh))?)(?:\s+(?:cho|tôi|mình|anh|nhé|nha|đi|giúp|hộ|em|với|ạ))*[\s.!]*$/iu;

/** "cho tôi coi mấy cái nhắc", "tôi đang có nhắc gì không", "lời nhắc hôm nay có gì": the list of them. */
const NOTED = String.raw`(?:lời\s+nhắc|nhắc\s+nhở|nhắc\s+việc|nhắc|báo\s+thức)`;
const SHOWS = new RegExp(String.raw`^\s*${HEY}(?:(?:(?:cho|mở|xem|coi|đọc|liệt\s+kê|kể|hiện)\s+(?:(?:giúp|hộ|cho|tôi|mình|anh|xem|coi|ra|lại)\s+)*(?:(?:danh\s+sách|các|những|mấy|hết|tất\s+cả|cái|lời)\s+)*${NOTED}(?:\s+(?:hôm\s+nay|ra|xem|coi|nào|gì|đang\s+có|của\s+(?:tôi|mình|anh)|đi|nhé|với|cái))*)|(?:(?:hôm\s+nay|ngày\s+mai|mai)\s+)?(?:(?:tôi|mình|anh|em)\s+)?(?:(?:đang|còn|có|đặt)\s+)+(?:(?:những|các|mấy|cái)\s+)*${NOTED}\s+(?:gì|nào)(?:\s+(?:không|vậy|thế|nữa|chưa))*|${NOTED}\s+(?:hôm\s+nay|ngày\s+mai|mai)?\s*(?:(?:của\s+(?:tôi|mình|anh)|có|còn|gồm|là)\s+)+(?:những\s+)?gì(?:\s+(?:không|vậy|thế))*)[\s?.!]*$`, 'iu');
/** "lời nhắc tiếp theo là gì", "hẹn giờ còn bao lâu", "còn bao lâu nữa thì đến giờ nhắc". */
const NEXT_ONE = new RegExp(String.raw`^\s*${HEY}(?:(?:lời\s+)?nhắc|báo\s+thức|hẹn\s+giờ)\s+(?:(?:tiếp\s+theo|sắp\s+tới|kế\s+tiếp)(?:\s+(?:là|gì|lúc|mấy\s+giờ|khi\s+nào|vậy|thế|em|ạ))*|còn\s+(?:bao\s+lâu|mấy\s+phút)(?:\s+(?:nữa|vậy|thế|em|ạ))*)[\s?.!]*$|^\s*${HEY}còn\s+(?:bao\s+lâu|mấy\s+phút)\s+(?:nữa\s+)?(?:(?:thì|là|đến|tới)\s+)*(?:hết\s+giờ|giờ\s+nhắc|lời\s+nhắc|báo\s+thức)[\s?.!]*$`, 'iu');
/** "12 phút", "2 tiếng 5 phút", "3 ngày". */
export function spanVi(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} phút`;
  if (min >= 48 * 60) return `${Math.round(min / 1440)} ngày`;
  return `${Math.floor(min / 60)} tiếng${min % 60 ? ` ${min % 60} phút` : ''}`;
}
export const asksNextReminder = (text: string): boolean => NEXT_ONE.test(text.normalize('NFC'));
export const asksReminders = (text: string): boolean => SHOWS.test(text.normalize('NFC'));

const REMINDER_WORD = String.raw`(?:cái\s+|giờ\s+)?(?:lời\s+nhắc|loi\s+nhac|nhắc\s+nhở|nhắc|(báo\s+thức|bao\s+thuc|chuông|gọi\s+(?:tôi|mình|anh)\s+dậy|đánh\s+thức))(?!\p{L})(?:\s+(?:tôi|mình|về|việc|vụ|chuyện|lúc)(?!\p{L}))*`;
const SOME_DAY = String.raw`(?:(?:sáng|trưa|chiều|tối)\s+(?:mai|nay)|ngày\s+mai|mai|hôm\s+nay)`;
const DROP = new RegExp(String.raw`^\s*${HEY}(?:(?:thôi|à|ừ)[\s,]+)*(?:(${SOME_DAY})\s+(?:thì\s+)?)?(?:(?:huỷ|hủy|huy|xoá|xóa|xoa|bỏ|tắt)\s+(?:giúp\s+(?:tôi|mình)\s+)?|(đừng|không\s+cần|khỏi|dừng)\s+(?:đặt\s+)?)${REMINDER_WORD}\s*(.*)$`, 'iu');
/** "nhắc tôi 25 giờ gọi mẹ", "đặt báo thức 8 giờ 75": the hour as said; null when it exists, or is a length of time. */
export function noSuchHour(input: string): string | null {
  const s = spokenNumbers(input.normalize('NFC'));
  if (!/(?<!\p{L})(?:nhắc|báo thức|gọi (?:tôi|anh|mình) dậy|đánh thức)(?!\p{L})/iu.test(s) || /(?<!\p{L})(?:sau|trong|nữa|trước|thêm|hơn)(?!\p{L})/iu.test(s)) return null;
  const m = /(?<![\d:.,/])(\d{1,3})\s*(?:giờ|h|:)\s*(\d{2})?(?!\d)/iu.exec(s);
  return m && (Number(m[1]) > 24 || Number(m[2] ?? 0) > 59) ? m[0].trim() : null;
}

/** "mấy giờ nhắc tôi uống thuốc", "lời nhắc uống thuốc lúc mấy giờ", "báo thức mai mấy giờ". */
const WHEN_WORD = String.raw`(?:mấy\s+giờ|khi\s+nào|lúc\s+nào|bao\s+giờ|ngày\s+nào|hôm\s+nào)`;
const WHEN_FIRST = new RegExp(String.raw`^\s*${HEY}(?:lúc\s+|vào\s+)?${WHEN_WORD}\s+(?:(?:thì|em|sẽ|là|có)\s+)*${REMINDER_WORD}\s*(.*?)(?:\s*(?<!\p{L})(?:kêu|reo|đổ))?[\s?.!]*$`, 'iu');
const WHEN_AFTER = new RegExp(String.raw`^\s*${HEY}(?:(?:em|sẽ|cái)\s+)*${REMINDER_WORD}\s*(.*?)\s*(?:(?:là|lúc|vào|đặt|để|hẹn|kêu|reo|đổ)\s+)*${WHEN_WORD}(?:\s+(?:vậy|thế|nhỉ|ấy|em|ạ|đấy))*[\s?.!]*$`, 'iu');
/** "xoá cả hai lời nhắc", "bỏ 2 lời nhắc đầu tiên". */
const DROP_SOME = new RegExp(String.raw`^\s*${HEY}(?:huỷ|hủy|xoá|xóa|bỏ|tắt|dẹp)\s+(?:(?:giúp|hộ)\s+(?:tôi|mình)\s+)?(?:hết\s+)?(cả\s+)?(\d{1,2}|hai|ba|bốn|năm)\s+(?:cái\s+)?(?:lời\s+nhắc|nhắc\s+nhở|nhắc|(báo\s+thức))(?:\s+(?:(đầu)(?:\s+tiên)?|(cuối)(?:\s+cùng)?|đó|này|đấy|kia|ấy|đi|nhé|giúp|hộ|tôi|mình|luôn|trên))*[\s.!]*$`, 'iu');
/** "nhắc uống thuốc sớm hơn 10 phút", "cho uống thuốc lùi lại 20 phút": moved with no word for moving; only when it names one that is there. */
const SHIFT_BARE = new RegExp(String.raw`^\s*${HEY}(?:(?:cho|dời|lùi|đẩy|hoãn|chuyển)\s+)?(?:${REMINDER_WORD}\s*)?(.*?)\s*(?<!\p{L})(?:(sớm|trước)|muộn|trễ|lùi|dời|hoãn|chậm)(?:\s+(?:hơn|lên|lại|thêm|đi|xuống|ra))*\s+(\d{1,4}|nửa|một)\s*(phút|tiếng)(\s+rưỡi)?(?:\s+(?:nữa|hơn|đi|nhé|giúp|hộ|tôi|mình|em|với))*[\s.!]*$`, 'iu');

const MOVE_NAMED = new RegExp(String.raw`^\s*${HEY}(?:dời|đổi|chuyển|lùi)\s+(?:lại\s+)?(?:giờ\s+)?(.+?)\s+(?:sang|tới|đến|thành|qua|lại)\s+((?:lúc\s+)?(?:\d|(?:sáng|trưa|chiều|tối)\s).*)$`, 'iu');
/** "nhắc tôi gọi cho mẹ": something to be reminded of, and no word at all of when. */
const NO_WHEN = new RegExp(String.raw`^\s*${HEY}(?:(?:hãy|nhớ|em)\s+)*nhắc(?:\s+(?:nhở|giúp|hộ|giùm))?\s+(?:tôi|mình|anh)\s+(?!(?:về|đến|tới|rằng|là|lại|bài|nhở)(?!\p{L}))(.{3,80})$`, 'iu');
/** "mai gọi tôi dậy sớm": an alarm with no hour. */
const WAKE_WHEN = /^(?:(?:ngày )?mai )?(?:nhớ )?(?:gọi|đánh thức) (?:tôi|anh|mình|sếp) (?:dậy|thức dậy)(?: (?:sớm|nhé|em|với|nha|giúp|(?:ngày )?mai))*[\s.!]*$/iu;
export const lacksHour = (text: string): boolean => {
  if (WAKE_WHEN.test(text.normalize('NFC').trim())) return true;
  const what = NO_WHEN.exec(text.normalize('NFC'))?.[1];
  return !!what && !/\d|\?|(?<!\p{L})(?:khi|lúc|nếu|mỗi|hàng|hằng|trước|sau|nữa|lát|chút|mai|mốt|kia|thứ|chủ nhật|ngày|hôm|tuần|tháng|năm|tết|sáng|trưa|chiều|tối|đêm|khuya|giờ|phút|tiếng|gì|nào|ai|đâu|sao|không|chưa|thì|về nhà|đến nơi|sớm|muộn|trễ|hoài|mãi|quá|thế|vậy|nhiều|suốt|đúng|rồi)(?!\p{L})/iu.test(what);
};

const DROP_ALL = new RegExp(String.raw`^\s*${HEY}(?:huỷ|hủy|huy|xoá|xóa|xoa|bỏ|tắt|dọn|dẹp)\s+(?:giúp\s+(?:tôi|mình)\s+)?(?:hết|tất\s+cả|mọi|toàn\s+bộ|sạch)\s+(?:(?:các|những|mọi|cả)\s+)*(?:lời\s+nhắc(?:\s+nhở)?|nhắc\s+nhở|(báo\s+thức))(?:\s+(?:đi|nhé|giúp|hộ|tôi|mình|của|hiện|đang|có))*[\s.!]*$`, 'iu');
const MOVE = new RegExp(String.raw`^\s*${HEY}(?:dời|đổi|chuyển|lùi|hoãn|sửa|đẩy|để)\s+${REMINDER_WORD}\s*(.*)(?<=\s)(?:sang|tới|đến|thành|qua|lại|xuống|lên)\s+(.+)$`, 'iu');
/** "dời lời nhắc uống thuốc thêm 30 phút", "… sớm hơn 15 phút", "lùi báo thức nửa tiếng". */
const SHIFT = new RegExp(String.raw`^\s*${HEY}(?:dời|đổi|chuyển|lùi|lui|hoãn|đẩy|kéo|để|cho)\s+${REMINDER_WORD}\s*(.*?)\s*(?:(?<!\p{L})(sớm|muộn|trễ|lùi|chậm|thêm|lại|lên|xuống)(?:\s+(?:hơn|lên|lại|thêm))*\s+)?(\d{1,4}|nửa|một)\s*(phút|tiếng|giờ)(\s+rưỡi)?(?:\s+(?:nữa|(sớm)\s+hơn|sớm|hơn|muộn hơn|trễ hơn|sau|đi|nhé|giúp|hộ|tôi|mình))*[\s.!]*$`, 'iu');

export interface ReminderEdit {
  about: string;
  found: Reminder[];
  /** The new time, only with one reminder found. */
  at?: number;
  /** Moved, but it is not clear which (`found` has several or none). */
  move?: true;
  alarm?: true;
  /** "mai đừng báo thức", and it comes every day: one day cannot be left out. */
  oneDay?: true;
  all?: true;
  /** Asked when it rings; nothing changes. */
  when?: true;
}

/**
 * "huỷ lời nhắc uống thuốc", "đừng nhắc gọi mẹ nữa", "dời lời nhắc gọi mẹ sang 10 giờ" or "… thêm 30 phút": which of the
 * pending ones it means, and its new time. Null: not said like that, or the new time is not clear.
 */
export function reminderEdit(input: string, now: number, rows: Reminder[]): ReminderEdit | null {
  const s = input.normalize('NFC').trim();
  const whenAsked = WHEN_FIRST.exec(s) ?? WHEN_AFTER.exec(s);
  if (!whenAsked && (ASKS.test(s) || ASKS_LAST.test(s))) return null;
  const isAlarm = (r: Reminder) => /^(?:Báo thức|Alarm)/.test(r.text);
  const every = DROP_ALL.exec(s);
  if (every) return { about: '', all: true, ...(every[1] && { alarm: true }), found: every[1] ? rows.filter(isAlarm) : rows };
  const read = (time: string, from: number) => {
    const r = readTime(`nhắc tôi ${plainTime(time)}`, from, PREFIX, '', false);
    return r?.text === '' ? r : null;
  };
  const hm = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
  const find = (about: string, alarm: boolean) => {
    // a day alone ("báo thức sáng mai"), an hour, or words of it
    const day = new RegExp(`^${SOME_DAY}$`, 'iu').test(about) ? atDay(now, /mai/iu.test(about) ? 1 : 0) : null;
    const clock = about && day === null ? read(about, now) : null;
    const words = fold(about).split(' ').filter(Boolean);
    const has = (r: Reminder) => (day !== null ? atDay(r.at) === day || !!r.daily || !!r.repeat : clock ? hm(r.at) === hm(clock.at) : words.every((w) => ` ${fold(r.text)} `.includes(` ${w} `)));
    return { byDay: day !== null, r: { about, ...(alarm && { alarm: true as const }), found: rows.filter((r) => (!alarm || isAlarm(r)) && has(r)) } };
  };
  if (whenAsked) {
    const about = whenAsked[2]!.replace(/(?:(?:^|[\s,]+)(?:là|vậy|thế|nhỉ|ấy|em|ạ|đấy|được|đặt))*[\s?.!]*$/iu, '').trim();
    const { r } = find(about, !!whenAsked[1]);
    return r.found.length || about ? { ...r, when: true } : null;
  }
  const some = DROP_SOME.exec(s);
  if (some) {
    const of = [...(some[3] ? rows.filter(isAlarm) : rows)].sort((a, b) => a.at - b.at);
    const n = Number(spokenNumbers(`${some[2]} phút`).split(' ')[0]);
    const found = some[4] ? of.slice(0, n) : some[5] ? of.slice(-n) : of;
    if (of.length < n) return { about: '', found: rows }; // fewer than said: the list, not a guess
    // "bỏ 2 lời nhắc" of three: which two is asked with the list
    return { about: '', ...(some[3] && { alarm: true }), found, ...((some[4] || some[5] || n === of.length) && { all: true }) };
  }
  let shift = SHIFT.exec(s);
  // "sang 10 giờ", "xuống 9 giờ rưỡi", "7 giờ" are the new time, not how much later
  if (shift && (/(?:^|\s)(?:sang|tới|đến|thành|qua|lúc)$/iu.test(shift[2]!) || (shift[5]!.toLowerCase() === 'giờ' && (/^(?:lên|xuống)$/iu.test(shift[3] ?? '') || (wordNum(shift[4]!) > 3 && !shift[3] && !shift[7]))))) shift = null;
  const move = shift ? null : MOVE.exec(s);
  const drop = shift || move ? null : DROP.exec(s);
  if (drop) {
    const said = drop[4]!.replace(/(?:(?:^|[\s,.!]+)(?:nữa|đi|đâu|nhé|nha|ạ|giúp|hộ|tôi|mình|em))*[\s.!]*$/iu, '').trim();
    if (drop[1] && said) return null;
    const about = drop[1] ?? said;
    if (drop[2] && !drop[3] && !about) return null; // "đừng nhắc nữa": of what?
    const { byDay, r } = find(about, !!drop[3]);
    if (drop[2] && !r.found.length && !drop[3]) return null; // "đừng nhắc tới chuyện đó nữa"
    return { ...r, ...(byDay && r.found.some((x) => x.daily || x.repeat) && { oneDay: true }) };
  }
  const bare = shift || move ? null : SHIFT_BARE.exec(s);
  if (bare) {
    const { r } = find(bare[2]!.trim(), !!bare[1]);
    if (!r.found.length || (!bare[1] && !bare[2]!.trim())) return null;
    const by = (wordNum(bare[4]!) * (bare[5]!.toLowerCase() === 'phút' ? 1 : 60) + (bare[6] ? 30 : 0)) * (bare[3] ? -1 : 1);
    return { ...r, move: true, ...(r.found.length === 1 && { at: r.found[0]!.at + by * 60_000 }) };
  }
  // "đổi giờ uống thuốc sang 10 giờ": no word for a reminder, so only when one is called that
  const named = shift || move ? null : MOVE_NAMED.exec(s);
  if (named) {
    const { r } = find(named[1]!.trim(), false);
    const to = r.found.length ? read(named[2]!, now) : null;
    return to && !to.text ? { ...r, move: true, ...(r.found.length === 1 && { at: to.at }) } : null;
  }
  if (!shift && !move) return null;
  const { r } = find((shift ?? move)![2]!.trim(), !!(shift ?? move)![1]);
  const old = r.found.length === 1 ? r.found[0]! : null;
  if (shift) {
    const minutes = (wordNum(shift[4]!) * (shift[5]!.toLowerCase() === 'phút' ? 1 : 60) + (shift[6] ? 30 : 0)) * (/sớm|lên/iu.test(`${shift[3] ?? ''}${shift[7] ?? ''}`) ? -1 : 1);
    return { ...r, move: true, ...(old && { at: old.at + minutes * 60_000 }) };
  }
  const own = read(move![3]!, now);
  if (!own) return null;
  // an hour alone is on the reminder's own day, near its old time: 21:30 "sang 10 giờ" is 22:00
  const at = own.named || !old ? own : read(move![3]!, Math.max(now, old.at - 6 * 3_600_000));
  return at && { ...r, move: true, ...(old && { at: at.at }) };
}
