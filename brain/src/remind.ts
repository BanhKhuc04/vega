/**
 * "Nhắc tôi 3 giờ chiều gọi mẹ" / "remind me in 10 minutes to stretch" → when + what (Brief 0006, G7).
 * Common forms are parsed here (no AI call); anything else goes to the LLM's `add_reminder` tool.
 */

const PREFIX =
  /^\s*(?:(?:hey\s+)?vegas?\s*(?:ơi|oi)?\s*[,.]?\s*)?(?:(?:hãy|hay|làm ơn|lam on|please)\s+)?(?:(?:nhắc|nhac)(?:\s+(?:nhở|nho))?(?:\s+(?:tôi|toi|mình|minh|em|anh|tớ))?|remind\s+me)(?=\s|$)\s*/i;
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
/** A bare lowercase "mai" right after "nhắc tôi" and before a time ("nhắc tôi mai 6 giờ gọi mẹ", finding 56); elsewhere, or as "Mai", it may be a name or "hoa mai". */
const LEAD_MAI = /^(mai)\s+(?=(?:(?:vào|vao)\s+)?(?:(?:lúc|luc)\s+)?\d)/;

/**
 * Day words this parser cannot place ("thứ hai", "ngày 25", "25/12", "25-12", "mùng 5", "rằm", "Dec 25", "giáng sinh",
 * "ngày kia", "7 giờ kém 15", "kém mười lăm", "thiếu 15", "next week"): the LLM handles those (findings 91, 92). Unaccented
 * "kem"/"thieu" only before a number ("mua kem dâu" is ice cream), "rằm" only accented, and "may" only next to a day number
 * ("may giat" is a washing machine).
 */
const UNPLACED = new RegExp(
  String.raw`(?:^|\s)(?:thứ\s*(?:hai|ba|tư|năm|sáu|bảy|[2-7])|thu\s*(?:hai|ba|tu|nam|sau|bay|[2-7])|chủ nhật|chu nhat|cn|ngày\s*(?:\d+|kia|mốt)|ngay\s*(?:\d+|kia|mot)|tuần|tuan|tháng|\d{1,2}\s*[\/.-]\s*\d{1,2}(?:\s*[\/.-]\s*\d{2,4})?|(?:mùng|mồng|mung|mong)\s*\d+|tết|tet|rằm|giáng sinh|giang sinh|noel|christmas|xmas|january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|\d{1,2}\s+may|may\s+\d{1,2}|(?:kém|thiếu)\s+\S+|(?:kem|thieu)\s+(?:\d+|nam|muoi|mot khac)|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next|week|month)${END}`,
  'i',
);

const MAX_AHEAD_MS = 366 * 86_400_000;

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
export function parseReminder(input: string, now: number, prefix = PREFIX, fallback = 'Reminder', morning = false): { at: number; text: string } | null | undefined {
  const s = input.normalize('NFC').trim();
  const pre = prefix.exec(s);
  if (!pre) return undefined;
  let rest = s.slice(pre[0].length);
  const cut = (m: RegExpExecArray | RegExpMatchArray) => (rest = `${rest.slice(0, m.index!)} ${rest.slice(m.index! + m[0].length)}`);

  let dayOffset = 0;
  let explicitDay = false;
  let period: string | null = null;
  const dm = DAY.exec(rest.toLowerCase()) ?? LEAD_MAI.exec(rest);
  if (dm) {
    const w = dm[1]!;
    if (/mai|tomorrow/.test(w)) dayOffset = 1;
    explicitDay = true;
    const pod = w.split(/\s+/).find((x) => x in EN_PERIOD || new RegExp(`^${PERIOD}$`).test(x));
    if (pod) period = EN_PERIOD[pod] ?? pod;
    cut(dm);
  }
  if (UNPLACED.test(rest)) return null;

  let at: number | null = null;
  const rm = REL.exec(rest.toLowerCase());
  if (rm) {
    const n = wordNum(rm[1]!);
    const hours = HOURS.test(rm[2]!);
    const extra = extraMin(hours, rm[3], rm[4]);
    if (extra === null || extra > 59) return null;
    if (n > 0) at = now + n * (hours ? 3_600_000 : 60_000) + extra * 60_000;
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
      const day = new Date(now);
      day.setDate(day.getDate() + dayOffset);
      // "lúc 3" at 14:00 means 15:00: without a period, try the afternoon hour too; an alarm without one is the morning,
      // and "0h" is midnight, never noon
      const hoursToTry = p || h >= 12 || h === 0 || morning ? [h] : [h, h + 12];
      const on = (d: Date, hr: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), hr, min).getTime();
      at = hoursToTry.map((hr) => on(day, hr)).find((t) => t > now) ?? null;
      if (at === null && !explicitDay) {
        const next = new Date(day);
        next.setDate(next.getDate() + 1);
        // "3 giờ" said at 16:30 is 15:00 tomorrow, not 03:00; "6 giờ" at 23:30 stays 06:00, and an alarm always keeps the morning
        at = on(next, !morning && h >= 1 && h <= 5 ? hoursToTry.at(-1)! : h);
      }
      cut(am);
      break;
    }
  }
  if (at === null || at <= now || at - now > MAX_AHEAD_MS) return null;
  const text = rest
    .replace(/\s+/g, ' ')
    .replace(/^(?:\s|[,.:]|để|de|là|la|rằng|rang|to|that|lúc|luc|at|vào|vao)+(?=\s|$)/gi, '')
    .replace(/^[\s,.:]+/, '')
    .replace(/(?:[\s,.!?]|nhé|nhe|nha|nhá|giúp|giup|với|voi|please)+$/gi, '')
    .trim();
  return { at, text: (text || fallback).slice(0, 200) };
}

/** "Thêm lịch họp 3h chiều mai" → { at, text: "họp" }, same rules as parseReminder (M14). */
export const parseEvent = (input: string, now: number) => parseReminder(input, now, EVENT_PREFIX, 'Event');

const HEY = String.raw`(?:(?:hey\s+)?vegas?\s*(?:ơi|oi)?\s*[,.]?\s*)?`;
/** "hẹn giờ 10 phút", "hẹn giờ 1 tiếng luộc trứng", "set a timer for 5 minutes": a countdown, kept as a reminder. */
const TIMER = new RegExp(
  String.raw`^\s*${HEY}(?:(?:đặt|dat|set)\s+(?:(?:một|mot|an?)\s+)?)?(hẹn giờ|hen gio|bấm giờ|bam gio|timer)(?:\s+(?:for|trong))?\s+(\d{1,4}|an?|một|mot)\s*${UNIT}${END}${EXTRA}[\s,.:]*(?:(?:để|de|cho|for|to)\s+)?(.*)$`,
  'i',
);
/** "báo thức 6 giờ sáng mỗi ngày", "đặt báo thức 6h30", "set an alarm for 7am daily", "wake me up at 6". */
const ALARM_PREFIX = new RegExp(String.raw`^\s*${HEY}(?:(?:đặt|dat|set)\s+(?:(?:một|mot|an?)\s+)?)?(?:báo thức|bao thuc|alarm(?:\s+for)?|wake me up)(?=\s|$)\s*`, 'i');
const DAILY = /(?:^|\s)(?:mỗi ngày|moi ngay|hàng ngày|hằng ngày|hang ngay|every ?day|each day|daily)(?=$|[\s,.!?])/i;

/** A countdown of 1 minute to 24 hours: `undefined` if the text is not one (the 15 s reminder tick is too coarse for seconds). */
export function parseTimer(input: string, now: number): { at: number; text: string } | undefined {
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
  return { at: now + minutes * 60_000, text: text.slice(0, 200) };
}

/** An alarm at a clock time, once or every day; same time rules as parseReminder. */
export function parseAlarm(input: string, now: number): { at: number; text: string; daily?: true } | null | undefined {
  const s = input.normalize('NFC');
  const daily = DAILY.test(s);
  const r = parseReminder(s.replace(DAILY, ' '), now, ALARM_PREFIX, /báo thức|bao thuc/i.test(s) ? 'Báo thức' : 'Alarm', true);
  return r && daily ? { ...r, daily: true } : r;
}
