/**
 * Ways of asking that the other readers took for something else, found by asking VEGAS 126 everyday sentences on 2027-01-01
 * (bench/cases-all.jsonl): several things in one breath, "the one before", clothes for the weather. No AI, no state here.
 */
import { cap } from './registry';
import { dayOf } from './store';
import { atDay } from './study';
import type { Weather } from './weather';

const nfc = (s: string) => s.normalize('NFC').trim();
const END = String.raw`(?:[\s,]+(?:vậy|thế|nhỉ|nhé|nha|đi|em|ạ|với|giúp|hộ|tôi|luôn|rồi|ấy|đấy|hả|à))*[\s?.!]*$`;
const DAY = /(?<!\p{L})(?:(?:sáng|trưa|chiều|tối) )?(?:ngày mai|hôm nay|mai|nay)(?!\p{L})|(?<!\p{L})(?:thứ (?:hai|ba|tư|năm|sáu|bảy|[2-7])|chủ nhật)(?!\p{L})/iu;
/** Said of the thing just named, so the answer about it already holds this. */
const OF_IT = new RegExp(`^(?:lúc |vào |học |là |thì )*(?:mấy giờ|phòng nào|ở phòng nào|ở đâu|khi nào)${END}`, 'iu');

/** "mai học gì, mấy giờ, có mưa không": each question by itself, with the day of the first; null: one thing was said. */
export function askedTogether(text: string): string[] | null {
  const parts = nfc(text).split(/\s*[,;]\s*(?:(?:và|rồi|với|còn|xong)\s+)?|\s+(?:và|rồi|với lại|xong)\s+/iu).map((p) => p.replace(/^(?:với|và|cả|còn)\s+/iu, '').trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 5) return null;
  const day = DAY.exec(parts[0]!)?.[0];
  const out = parts.flatMap((p, i) => (i && OF_IT.test(p) ? [] : [i && day && !DAY.test(p) && /(?<!\p{L})(?:mưa|trời|học|nắng|lạnh|nóng|lịch)(?!\p{L})/iu.test(p) ? `${day} ${p}` : p]));
  return out.length > 1 ? out : null;
}

/** "bỏ cái đó đi", "quên chuyện đó đi": whatever was just written down. */
const UNDO = new RegExp(String.raw`^(?:(?:à|ừ|ờ|thôi|em)[\s,]+)*(?:bỏ|xoá|xóa|huỷ|hủy|quên)\s+(?:(?:cái|chuyện|việc|khoản|hạn|điều|lời nhắc|món)\s+)?(?:đó|đấy|này|ấy|vừa rồi|vừa nãy|vừa ghi|kia)${END}`, 'iu');
export const undoes = (text: string): boolean => UNDO.test(nfc(text));

/** "thêm cả bánh mì nữa", right after the list: one more for it. */
export function oneMore(text: string): string | null {
  const m = /^(?:(?:à|ừ|ờ|và|với)[\s,]+)*(?:(?:thêm|cho)\s+(?:cả\s+)?(?=.*\snữa(?!\p{L}))|(?:thêm\s+)?cả\s+)(.{2,60}?)(?:\s+(?:nữa|luôn|nhé|nha|đi|em|ạ))*[\s.!]*$/iu.exec(nfc(text));
  return m && !/\d|(?<!\p{L})(?:phút|giờ|tiếng|lần|ngày|bài|lịch|lý do|câu|chữ|một chút|tí|việc|hạn|danh sách|vào)(?!\p{L})/iu.test(m[1]!) ? m[1]!.trim() : null;
}

const THING = String.raw`(?:đèn(?: (?:bàn|ngủ|trần|cây|led))?|quạt(?: (?:trần|hút|bàn|cây|treo tường))?|ổ cắm|điều ho[àa]|điều hòa|máy lạnh|ti ?vi|tv|rèm|loa|máy lọc(?: không khí)?)`;
const ROOM = String.raw`(?:phòng (?:khách|ngủ|tắm|bếp|ăn|học|làm việc|thờ|\d+)|nhà (?:tắm|bếp|vệ sinh|kho)|bếp|ban công|hành lang|cầu thang|sân|gác)`;
const ONE_ORDER = new RegExp(String.raw`^(?:(?:em|vegas|ơi|hãy|làm ơn|giúp|hộ|tôi|cho|ừ|à|ờ)[\s,]+)*(bật|tắt|mở|đóng)\s+(?:(?:giúp|hộ|cho|tôi|mình|anh|cái)\s+)*(${THING})(?:\s+(?:ở\s+|trong\s+)?(${ROOM}))?${END}`, 'iu');
export const isOneOrder = (text: string): boolean => ONE_ORDER.test(nfc(text));
const ALSO = new RegExp(String.raw`^(?:(?:à|ừ|ờ|và|rồi|thế|với|em)[\s,]+)*((?:cả|thêm)\s+)?(?:(bật|tắt|mở|đóng)\s+(?:cả\s+)?)?(?:cái\s+)?(${THING})?(?:(?:^|\s*)(?:ở\s+|trong\s+)?(${ROOM}))?(\s+(?:nữa|luôn))?${END}`, 'iu');
/** "cả quạt nữa", "phòng ngủ nữa", right after "bật đèn phòng khách": that order again, said in full in the owner's own words; null: something else. */
export function alsoThis(before: string, text: string): string | null {
  const order = ONE_ORDER.exec(nfc(before));
  const also = order && ALSO.exec(nfc(text));
  if (!also || !(also[1] || also[5]) || !(also[3] || also[4])) return null;
  const room = also[4] ?? order[3];
  return `${also[2] ?? order[1]} ${also[3] ?? order[2]}${room ? ` ${room}` : ''}`.toLowerCase();
}

/** "không phải đi học mà là đi chạy". */
export function notButThis(text: string): { not: string; but: string } | null {
  const m = new RegExp(String.raw`^(?:(?:à|ừ|ờ|ơ|nhầm|em)[\s,]+)*không phải\s+(?:là\s+)?(.{2,60}?)[\s,]+(?:mà\s+)?(?:là|mà)\s+(.{2,80}?)${END}`, 'iu').exec(nfc(text));
  return m && { not: m[1]!, but: m[2]! };
}

/** "lùi lại một ngày đi", of the deadline just told: by how many days; null: something else. */
export function putOff(text: string): number | null {
  const m = new RegExp(String.raw`^(?:(?:à|ừ|ờ|thôi|thế|em|cho)[\s,]+)*(lùi|dời|hoãn|đẩy)\s+(?:(?:nó|cái đó|hạn đó|hạn|lại|sang|thêm)\s+)*(\d{1,2}|một|hai|ba|bốn|năm)\s+(ngày|hôm|tuần)${END}`, 'iu').exec(nfc(text).replace(/ nữa(?!\p{L})/u, ''));
  if (!m) return null;
  return (Number(m[2]) || ['một', 'hai', 'ba', 'bốn', 'năm'].indexOf(m[2]!.toLowerCase()) + 1) * (m[3]!.toLowerCase() === 'tuần' ? 7 : 1);
}

/** "còn bao lâu", right after a reminder. */
export const howLongLeft = (text: string): boolean => new RegExp(String.raw`^(?:(?:thế|vậy|à)\s+)*còn (?:bao lâu|bao nhiêu lâu|mấy phút|mấy tiếng)(?:\s+nữa)?${END}`, 'iu').test(nfc(text));

/** A text to write or to put in other words: the AI's own work, no tool of the home. */
const WRITES = /^(?:(?:em|hãy|giúp|hộ|tôi|mình|anh|giùm)\s+)*(?:viết|soạn|sáng tác|đặt(?= (?:tên|câu|tiêu đề)))\s+(?:(?:giúp|hộ|cho|tôi|mình|anh|lại|một|cái|đoạn|bài|câu|lời)\s+)*(?:tin nhắn|tin|đơn|thư|email|mail|lời|câu|đoạn|bài|thơ|tên|tiêu đề|caption|status|lý do)(?!\p{L})/iu;
const TRANSLATES = /^(?:(?:em|hãy|giúp|hộ|tôi)\s+)*dịch\s+.*(?:sang|ra)\s+tiếng\s+\p{L}+\s*[:,]?\s*\S/iu;
const REWORK = new RegExp(String.raw`^(?:(?:viết|nói|làm|cho|sửa|đổi)\s+)?(?:lại\s+)?(?:(?:kiểu|câu|giọng)\s+)?(?:.{0,24}(?:hơn|chút|tí)(?!\p{L})|(?:thêm|bỏ|bớt)\s+(?:lý do|đoạn|câu|phần|ý|lời).{0,40}).{0,16}$`, 'iu');
export const writesText = (text: string): boolean => WRITES.test(nfc(text)) || TRANSLATES.test(nfc(text));
const BOTH = new RegExp(String.raw`^(?:(?:à|ừ|ờ|thôi|thế|em)[\s,]+)*(bật|tắt|mở|đóng)\s+(?:lại\s+)?cả\s+(?:hai|2)(?:\s+(?:cái|thứ))?(?:\s+(?:đó|đấy|này|lại))?${END}`, 'iu');
/** "tắt cả hai đi", after two orders: those two things, by the names the owner gave them; null: something else. */
export function bothOf(before: readonly string[], text: string): string | null {
  const verb = BOTH.exec(nfc(text))?.[1];
  const things = before.slice(-2).map((b) => ONE_ORDER.exec(nfc(b))).map((m) => m && `${m[2]}${m[3] ? ` ${m[3]}` : ''}`.toLowerCase());
  return verb && things[0] && things[1] && things[0] !== things[1] ? `${verb} ${things[0]} và ${verb} ${things[1]}`.toLowerCase() : null;
}

/** The amounts in a text: a shorter or friendlier one must still say them ("ten minutes late" became "a minute late"). */
export const amounts = (text: string): string[] => [...new Set(nfc(text).match(/\d[\d.,:/]*\d|\d|(?<!\p{L})(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|half an hour|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười|rưỡi)(?: (?:minutes?|hours?|days?|weeks?|phút|giờ|tiếng|ngày|tuần|nghìn|triệu))?(?!\p{L})/giu) ?? [])];
export const CHANGE_PROMPT = `You edit a short text the owner is about to send. You get the text and the change wanted (friendlier, politer, shorter, a reason added). Answer with the new text alone: the same meaning, every fact and number kept, still in the language the text is in. No comment, no quotes.`;
export function changeText(text: string, change: string): string {
  const keep = amounts(text);
  // letters only Vietnamese has
  const vi = /[ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/iu.test(text);
  return `Text: ${text}\nChange: ${change}\nLanguage: ${vi ? 'Vietnamese' : 'the same as the text, not Vietnamese'}${keep.length ? `\nKeep these words exactly, do not round them: ${keep.map((k) => `"${k}"`).join(', ')}` : ''}`;
}
const SCRIPTS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Thai}]/u;
/** Letters of another script in the answer to a question that is not about one. */
export const otherScript = (answer: string, asked: string): boolean => SCRIPTS.test(answer) && !SCRIPTS.test(asked) && !/(?<!\p{L})(?:tiếng|chữ|hán tự|kanji|phiên âm|viết thế nào|dịch)(?!\p{L})/iu.test(nfc(asked));
const WEEKDAY: Record<string, string> = { hai: 'Monday', ba: 'Tuesday', tư: 'Wednesday', năm: 'Thursday', sáu: 'Friday', bảy: 'Saturday' };
/** In a sentence to put into English: the 4B model counts the days from Sunday and made "thứ sáu" Saturday, even when told. */
export const weekdays = (text: string): string =>
  /^.*dịch .*tiếng anh/iu.test(nfc(text)) ? nfc(text).replace(/(?<!\p{L})thứ (hai|ba|tư|năm|sáu|bảy)(?!\p{L})/giu, (_, d: string) => WEEKDAY[d.toLowerCase()]!) : text;
export const rewrites = (text: string): boolean => REWORK.test(nfc(text)) && nfc(text).split(/\s+/).length <= 9;

/** "hôm nay tốn bao nhiêu tiền AI": VEGAS's own bill, never the owner's spending. */
export const asksAiCost = (text: string): boolean => /(?<!\p{L})(?:tiền|tốn|hết|phí|dùng)(?!\p{L}).*(?<!\p{L})AI(?!\p{L})|(?<!\p{L})AI(?!\p{L}).*(?<!\p{L})(?:tiền|tốn|hết|phí)(?!\p{L})|tiền ai(?:\s+hôm nay)?$/u.test(nfc(text)) && /(?<!\p{L})(?:bao nhiêu|mấy|chưa|không)(?!\p{L})|\?|^tiền/iu.test(nfc(text));

/** "RAM còn bao nhiêu": what is free, not what is used. */
export const asksRamLeft = (text: string): boolean => /(?<!\p{L})ram(?!\p{L}).*(?<!\p{L})(?:còn|trống)(?!\p{L})|(?<!\p{L})còn(?!\p{L}).*(?<!\p{L})ram(?!\p{L})/iu.test(nfc(text));

/** "ram là gì", "ổ cứng khác gì": what a thing is, not how this PC does. */
export const asksMeaning = (text: string): boolean => /(?<!\p{L})(?:là (?:cái )?gì|nghĩa là|để làm gì|dùng làm gì|khác (?:gì|nhau|với)|khác .{0,20}(?:chỗ nào|thế nào)|hoạt động (?:ra sao|thế nào))(?!\p{L})/iu.test(nfc(text)) && !/(?<!\p{L})(?:máy (?:tính )?(?:này|tôi|mình|anh)|của tôi|của máy|đang)(?!\p{L})/iu.test(nfc(text));

const PARTS = { sáng: [5, 12], trưa: [11, 14], chiều: [12, 18], tối: [18, 24] } as const;
/** "chiều nay tôi rảnh không": that part of that day. */
export function freePart(text: string, now: number): { name: string; from: number; to: number; day: 'today' | 'tomorrow' } | null {
  const t = nfc(text).toLowerCase();
  const m = /(?<!\p{L})(sáng|trưa|chiều|tối) (nay|mai)(?!\p{L})/u.exec(t);
  if (!m || !/(?<!\p{L})(?:rảnh|bận)(?!\p{L})/u.test(t) || /(?<!\p{L})(?:bạn|ai|mấy giờ|thứ)(?!\p{L})/u.test(t)) return null;
  const [a, b] = PARTS[m[1] as keyof typeof PARTS];
  const at = atDay(now, m[2] === 'mai' ? 1 : 0);
  return { name: m[0], from: new Date(at).setHours(a, 0, 0, 0), to: new Date(at).setHours(b, 0, 0, 0), day: m[2] === 'mai' ? 'tomorrow' : 'today' };
}

const WEEK = new RegExp(String.raw`^(?:(?:xem|dự báo|cho tôi)\s+)*(?:thời tiết|trời)\s+(?:(?:cả |trong |của )?tuần (?:này|tới)|(?:mấy|vài|những|các|\d) (?:ngày|hôm) (?:tới|nữa|này))(?:\s+(?:thế nào|ra sao|như thế nào|có gì))?${END}`, 'iu');
const WEAR = /(?<!\p{L})(?:mặc|khoác)(?!\p{L}).*(?<!\p{L})(?:gì|nào|sao|không|chưa)(?!\p{L})/iu;
const MOST = new RegExp(String.raw`^(?:(?:trời|hôm nay|mai|ngày mai|ngoài trời|thế|lúc)\s+)*(lạnh|thấp|nóng|cao) nhất\s+(?:là\s+|xuống\s+|lên\s+)?(?:mấy|bao nhiêu) độ${END}`, 'iu');
const UMBRELLA = new RegExp(String.raw`^(?:(?:thế|vậy|có|thì)\s+)*(?:cần|phải|nên)?\s*(?:mang|cầm|mặc|đem)?\s*(?:theo\s+)?(?:áo mưa|ô|dù)\s+(?:không|ko)${END}`, 'iu');

/** What the forecast answers by itself; `tomorrow`: the weather of tomorrow was just talked about. */
export function weatherToo(text: string, w: Weather, now: number, tomorrow: boolean): string | null {
  const t = nfc(text);
  const day = (n: number) => w.days.find((d) => d.day === dayOf(atDay(now, n)));
  const name = (d: string) => (d === dayOf(now) ? 'hôm nay' : d === dayOf(atDay(now, 1)) ? 'mai' : ['chủ nhật', 'thứ hai', 'thứ ba', 'thứ tư', 'thứ năm', 'thứ sáu', 'thứ bảy'][new Date(`${d}T12:00`).getDay()]!);
  const ahead = w.days.filter((d) => d.day >= dayOf(now)).slice(0, 7);
  if (WEEK.test(t) && ahead.length > 2) {
    const wet = ahead.filter((d) => d.rainPct >= 60).map((d) => name(d.day));
    const cold = ahead.reduce((a, b) => (b.minC < a.minC ? b : a));
    const rain = !wet.length ? 'Chắc không mưa to ngày nào.' : wet.length > 4 ? 'Gần như ngày nào cũng dễ mưa.' : `Dễ mưa ${wet.join(', ')}.`;
    return `${ahead.length} ngày tới từ ${Math.round(cold.minC)} đến ${Math.round(Math.max(...ahead.map((d) => d.maxC)))} độ, lạnh nhất là ${name(cold.day)}. ${rain}`;
  }
  const n = /(?<!\p{L})mai(?!\p{L})/iu.test(t) ? 1 : /(?<!\p{L})(?:nay|giờ)(?!\p{L})/iu.test(t) ? 0 : tomorrow ? 1 : 0;
  const d = day(n);
  if (!d) return null;
  const when = cap(name(d.day));
  const most = MOST.exec(t);
  if (most) return /lạnh|thấp/iu.test(most[1]!) ? `${when} thấp nhất ${Math.round(d.minC)} độ ạ.` : `${when} cao nhất ${Math.round(d.maxC)} độ ạ.`;
  if (tomorrow && UMBRELLA.test(t)) return d.rainPct >= 30 ? `Có ạ, mai khả năng mưa ${Math.round(d.rainPct)}%.` : `Chắc không cần ạ, mai khả năng mưa chỉ ${Math.round(d.rainPct)}%.`;
  if (WEAR.test(t) && /(?<!\p{L})(?:mai|nay|đi học|đi làm|ra ngoài|ra đường)(?!\p{L})/iu.test(t)) {
    const coat = d.minC < 14 ? 'sếp mặc thật ấm, áo phao và khăn' : d.minC < 18 ? 'sếp mặc áo khoác dày' : d.minC < 22 ? 'sếp mặc thêm áo khoác mỏng' : d.maxC >= 32 ? 'sếp mặc đồ mỏng cho mát' : 'sếp mặc bình thường là được';
    return `${when} ${Math.round(d.minC)} đến ${Math.round(d.maxC)} độ, ${coat}${d.rainPct >= 30 ? ', và mang áo mưa' : ''} nhé.`;
  }
  return null;
}
