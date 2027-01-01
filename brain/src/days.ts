/** Dates and the weather of a day, told at once with no AI: "thứ sáu là ngày mấy", "còn mấy ngày nữa là Tết dương", "chủ nhật có mưa không". */
import { lunar } from './quick';
import { dayOf } from './store';
import { NEXT_WD, atDay, dayName, flat, parseDay, toMs } from './study';
import { cap } from './registry';
import { weatherText } from './weather';
import type { DayForecast, Weather } from './weather';

const WEEKDAY = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const END = String.raw`(?:\s+(?:nhỉ|vậy|thế|em|ạ|ha|hả|đấy|rồi))*[\s?.!]*$`;
const START = String.raw`^\s*(?:(?:em|vegas|ơi|cho|tôi|mình|hỏi|thế|à|vậy)[\s,]+)*`;

const date = (ms: number, now: number) => {
  const d = new Date(ms);
  return `ngày ${d.getDate()} tháng ${d.getMonth() + 1}${d.getFullYear() === new Date(now).getFullYear() ? '' : ` năm ${d.getFullYear()}`}`;
};
const daysTo = (ms: number, now: number) => Math.round((ms - atDay(now)) / 86_400_000);
/** The day `text` names and nothing beside it, from today on. */
function named(text: string, now: number): number | null {
  const t = text.trim().replace(NEXT_WD, '$1nxt');
  const d = parseDay(flat(t), now);
  return d && d.index === 0 && d.length === t.length ? toMs(d.day) : null;
}
/** The next day whose lunar day is `day` (and, in `month`, whose month is this one). */
function lunarNext(day: number, now: number): number {
  let n = 0;
  while (lunar(atDay(now, n)).day !== day) n++;
  return atDay(now, n);
}

const YEAR = (now: number, y = 0, m = 0, d = 1) => new Date(new Date(now).getFullYear() + y, m, d).getTime();
/** What people count the days to, besides a date or a weekday. */
const FEASTS: [RegExp, string, (now: number) => number][] = [
  [/^(?:cuối tuần|thứ bảy)$/iu, 'cuối tuần', (now) => atDay(now, (6 - new Date(now).getDay() + 7) % 7)],
  [/^(?:năm mới|tết dương(?: lịch)?|tết tây|năm sau|sang năm)$/iu, 'năm mới', (now) => YEAR(now, 1)],
  [/^(?:noel|nô en|giáng sinh)$/iu, 'Giáng sinh', (now) => (YEAR(now, 0, 11, 25) >= atDay(now) ? YEAR(now, 0, 11, 25) : YEAR(now, 1, 11, 25))],
  [/^(?:hết|cuối) tháng(?: này)?$/iu, 'hết tháng', (now) => YEAR(now, 0, new Date(now).getMonth() + 1, 0)],
  [/^(?:hết|cuối) năm(?: nay)?$/iu, 'hết năm', (now) => YEAR(now, 0, 12, 0)],
  [/^(?:ngày )?rằm$/iu, 'rằm tới', (now) => lunarNext(15, now)],
  [/^(?:mùng|mồng) (?:một|1)$/iu, 'mùng 1 âm lịch tới', (now) => lunarNext(1, now)],
];
const UNTIL = new RegExp(`${START}(?:(?:còn )?(?:mấy|bao nhiêu) (?:ngày|hôm) (?:nữa )?(?:(?:thì|là|mới|đến|tới) )*|còn (?:bao lâu|bao nhiêu lâu) (?:nữa )?(?:(?:thì|là|mới|đến|tới) )*|(?:bao giờ|khi nào|bao lâu nữa) (?:(?:thì|là|mới) )*(?:đến |tới |sang )?)(.+?)${END}`, 'iu');
const WHICH_DATE = new RegExp(`${START}(.+?) (?:là|rơi vào|vào) (?:(?:ngày )?(?:bao nhiêu|mấy|nào)|ngày (?:bao nhiêu|mấy|nào))${END}`, 'iu');
const WHICH_WEEKDAY = new RegExp(`${START}(.+?) (?:là|rơi vào|vào) thứ (?:mấy|gì)${END}`, 'iu');

/** The answer about a date, or null when `text` is anything else. */
export function dateAnswer(text: string, now: number): string | null {
  const s = text.normalize('NFC').trim();
  const wd = WHICH_WEEKDAY.exec(s);
  const told = wd && !/^(?:hôm nay|(?:ngày )?mai|ngày (?:kia|mốt))$/iu.test(wd[1]!) ? named(wd[1]!, now) : null;
  if (told !== null) return `${cap(date(told, now))} là ${WEEKDAY[new Date(told).getDay()]!.toLowerCase()} ạ.`;
  const which = WHICH_DATE.exec(s);
  if (which) {
    const what = which[1]!.replace(/ tháng này$/iu, '');
    const feast = FEASTS.find(([r]) => r.test(what) && !/tuần|hết|cuối/iu.test(what));
    if (feast) return `${cap(feast[1])} là ${WEEKDAY[new Date(feast[2](now)).getDay()]!.toLowerCase()}, ${date(feast[2](now), now)} ạ.`;
    // only a weekday: "ngày 5" is a date already
    const at = /^(?:thứ|chủ nhật)/iu.test(what) ? named(what, now) : null;
    if (at !== null) return `${cap(what)} là ${date(at, now)} ạ.`;
  }
  const until = UNTIL.exec(s)?.[1];
  if (!until) return null;
  const feast = FEASTS.find(([r]) => r.test(until));
  const at = feast ? feast[2](now) : named(until, now);
  if (at === null) return null;
  const n = daysTo(at, now);
  const what = feast ? feast[1] : until;
  return n <= 0 ? `Hôm nay là ${what} rồi ạ.` : n === 1 ? `Mai là ${what} rồi ạ.` : `Còn ${n} ngày nữa là ${what} ạ${feast || /^(?:thứ|chủ nhật)/iu.test(until) ? `, ${date(at, now)}` : ''}.`;
}

const OUTSIDE = /(?<!\p{L})(?:trời|ngoài (?:trời|đường|kia)|thời tiết)(?!\p{L})/iu;
const FEEL = 'lạnh|rét|nóng|mát|ấm|nắng|mưa|đẹp|bão|nồm';
/** What is left of the question without its day: "trời có lạnh không", "thời tiết thế nào", "bao nhiêu độ". */
const ASKED = new RegExp(`^(?:(?:xem |dự báo )*thời tiết|(?:ngoài )?trời|ngoài (?:trời|đường|kia))?\\s*(?:(?:có|sẽ|liệu|thì) )*(?:(${FEEL})(?: (?:lắm|to|nhiều|không khí))?\\s*(?:không|ko|chứ|à|hả)|như thế nào|thế nào|(?:ra )?sao|(?:nhiệt độ (?:là )?)?(?:bao nhiêu|mấy) độ)?${END}`, 'iu');

/** The weather asked of one day or the weekend, outside; null = not asked, or a room is meant. `null` feel: all of it. */
export function weatherAsk(text: string, now: number): { days: string[]; feel: string | null; weekend?: true } | null {
  const s = text.normalize('NFC').trim().replace(new RegExp(START, 'iu'), '').replace(NEXT_WD, '$1nxt').replace(/\s+/g, ' ');
  if (s.split(' ').length > 12) return null;
  const weekend = /(?:^|\s)(?:cuối tuần(?: này)?)(?!\p{L})/iu.exec(s);
  const night = /(?:^|\s)(?:đêm nay|tối nay)(?!\p{L})/iu.exec(s);
  const d = weekend ?? night ? null : parseDay(flat(s), now);
  const [from, long] = weekend ? [weekend.index, weekend[0].length] : night ? [night.index, night[0].length] : d ? [d.index, d.length] : [0, 0];
  const said = s.slice(from, from + long);
  const rest = `${s.slice(0, from)} ${s.slice(from + long)}`.replace(/(?<!\p{L})(?:(?:sáng|trưa|chiều) nay|sáng|trưa|chiều|tối|ngày|vào)(?=\s|$)/giu, '').replace(/\s+/g, ' ').trim();
  const today = dayOf(atDay(now));
  // said without a word of the outside, "hôm nay lạnh không" may be the room
  if (!OUTSIDE.test(s) && (!long || /^hôm nay$/iu.test(said.trim()))) return null;
  const m = ASKED.exec(rest);
  if (!m || !rest) return null;
  if (weekend) {
    const wd = new Date(now).getDay();
    return { days: wd === 0 ? [today] : [6, 7].map((x) => dayOf(atDay(now, x - wd))), feel: m[1]?.toLowerCase() ?? null, weekend: true };
  }
  return { days: [d?.day ?? today], feel: m[1]?.toLowerCase() ?? null };
}

/** "Lạnh ạ", "Chắc không mưa ạ": the word asked about, answered first. */
function felt(feel: string, d: DayForecast): string {
  switch (feel) {
    case 'mưa':
    case 'bão':
      return d.rainPct >= 60 ? 'Dễ mưa ạ' : d.rainPct >= 30 ? 'Có thể mưa ạ' : 'Chắc không mưa ạ';
    case 'nắng':
      return d.rainPct >= 60 || d.code > 3 ? 'Chắc ít nắng ạ' : d.code <= 1 ? 'Có nắng ạ' : 'Có lúc nắng ạ';
    case 'đẹp':
      return d.rainPct < 30 && d.code <= 3 && d.minC >= 12 && d.maxC <= 34 ? 'Đẹp trời ạ' : 'Không đẹp lắm ạ';
    case 'nóng':
      return d.maxC >= 35 ? 'Nóng lắm ạ' : d.maxC >= 31 ? 'Khá nóng ạ' : 'Không nóng ạ';
    default:
      if (feel !== 'lạnh' && feel !== 'rét') return '';
      return d.minC < 14 ? 'Lạnh lắm ạ' : d.minC < 18 ? 'Lạnh ạ' : d.minC < 21 ? 'Hơi lạnh ạ' : 'Không lạnh ạ';
  }
}

/** `place`: another place than home, named first. */
export function weatherOn(ask: { days: string[]; feel: string | null }, w: Weather, now: number, place?: string): string {
  const days = ask.days.flatMap((day) => w.days.filter((d) => d.day === day));
  if (!days.length) return 'Em chỉ xem được thời tiết trong 7 ngày tới ạ.';
  const parts = days.map((d) => {
    const lead = ask.feel ? felt(ask.feel, d) : '';
    const rain = d.rainPct >= (ask.feel === 'mưa' ? 10 : 30) ? `, khả năng mưa ${Math.round(d.rainPct)}%` : '';
    const sky = ask.feel === 'mưa' ? '' : `${weatherText(d.code, 'vi')}, `;
    return `${days.length > 1 || !lead || place ? `${dayName(d.day, now)} ` : ''}${lead ? `${days.length > 1 ? lead.replace(/ ạ$/, '').toLowerCase() : place ? lead.toLowerCase() : lead}, ` : ''}${sky}${Math.round(d.minC)} đến ${Math.round(d.maxC)} độ${rain}`;
  });
  const at = !place ? '' : ask.days[0] === dayOf(now) && !ask.feel && days.length === 1 ? `${place} đang ${Math.round(w.tempC)} độ, ` : `${place} `;
  return `${at}${at ? parts.join('; ') : cap(parts.join('; '))}${/ ạ,/.test(parts[0]!) ? '' : ' ạ'}.`;
}
