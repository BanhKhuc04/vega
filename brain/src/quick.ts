/** Small questions with one right answer, told at once with no AI: a sum, the lunar date, who VEGAS is. */
import { fold, spokenNumbers } from './text';

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
const JD_1970 = 2_440_588; // Julian day number of 1/1/1970
const MONTH = 29.530588853;
const VN = 7 / 24;

/** Day number (Vietnam time) of the k-th new moon since 1900; the sums are Meeus's, as in Hồ Ngọc Đức's public algorithm. */
function newMoon(k: number): number {
  const t = k / 1236.85;
  const s = (deg: number) => Math.sin(deg * RAD);
  const m = 359.2242 + 29.10535608 * k - 0.0000333 * t * t - 0.00000347 * t ** 3;
  const n = 306.0253 + 385.81691806 * k + 0.0107306 * t * t + 0.00001236 * t ** 3;
  const f = 21.2964 + 390.67050646 * k - 0.0016528 * t * t - 0.00000239 * t ** 3;
  const mean = 2415020.75933 + 29.53058868 * k + 0.0001178 * t * t - 0.000000155 * t ** 3 + 0.00033 * s(166.56 + 132.87 * t - 0.009173 * t * t);
  const c =
    (0.1734 - 0.000393 * t) * s(m) + 0.0021 * s(2 * m) - 0.4068 * s(n) + 0.0161 * s(2 * n) - 0.0004 * s(3 * n) + 0.0104 * s(2 * f) - 0.0051 * s(m + n) -
    0.0074 * s(m - n) + 0.0004 * s(2 * f + m) - 0.0004 * s(2 * f - m) - 0.0006 * s(2 * f + n) + 0.001 * s(2 * f - n) + 0.0005 * s(2 * n + m);
  return Math.floor(mean + c - (-0.000278 + 0.000265 * t + 0.000262 * t * t) + 0.5 + VN);
}

/** Which twelfth of its year the sun is in when `day` starts in Vietnam (9: from the winter solstice). */
function sunPart(day: number): number {
  const t = (day - 0.5 - VN - 2451545) / 36525;
  const m = (357.5291 + 35999.0503 * t - 0.0001559 * t * t) * RAD;
  const l = 280.46645 + 36000.76983 * t + 0.0003032 * t * t + (1.9146 - 0.004817 * t) * Math.sin(m) + (0.019993 - 0.000101 * t) * Math.sin(2 * m) + 0.00029 * Math.sin(3 * m);
  return Math.floor((((l % 360) + 360) % 360) / 30);
}

const dayNumber = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / DAY_MS + JD_1970;

/** The new moon that starts the 11th month (the one with the winter solstice) of `year`. */
function month11(year: number): number {
  const k = Math.floor((dayNumber(year, 12, 31) - 2415021) / MONTH);
  const at = newMoon(k);
  return sunPart(at) >= 9 ? newMoon(k - 1) : at;
}

/**
 * The Vietnamese lunar date of a day. Not `Intl`'s Chinese calendar: that is Beijing's, a day off some years (Tết 1985, 2007,
 * 2030), and Node's has Tết 2027 on the wrong day.
 */
export function lunar(ms: number): { day: number; month: number; leap: boolean } {
  const d = new Date(ms);
  const day = dayNumber(d.getFullYear(), d.getMonth() + 1, d.getDate());
  const k = Math.floor((day - 2415021.076998695) / MONTH);
  let start = newMoon(k + 1);
  if (start > day) start = newMoon(k);
  let from = month11(d.getFullYear());
  let to = from;
  if (from >= start) from = month11(d.getFullYear() - 1);
  else to = month11(d.getFullYear() + 1);
  const passed = Math.floor((start - from) / 29);
  let month = passed + 11;
  let leap = false;
  if (to - from > 365) {
    // thirteen months: the first in which the sun enters no new part of its year is the leap one
    const first = Math.floor((from - 2415021.076998695) / MONTH + 0.5);
    let i = 1;
    while (i < 14 && sunPart(newMoon(first + i)) !== sunPart(newMoon(first + i + 1))) i++;
    if (passed >= i) month--;
    leap = passed === i;
  }
  return { day: day - start + 1, month: month > 12 ? month - 12 : month, leap };
}

const lunarText = (ms: number) => {
  const l = lunar(ms);
  return `${l.day <= 10 ? 'mùng' : 'ngày'} ${l.day} tháng ${l.month === 1 ? 'Giêng' : l.month === 12 ? 'Chạp' : l.month}${l.leap ? ' nhuận' : ''} âm lịch`;
};
const dayAfter = (now: number, n: number) => new Date(now).setDate(new Date(now).getDate() + n);

const UNIT: Record<string, number> = { nghìn: 1e3, ngàn: 1e3, k: 1e3, triệu: 1e6, tr: 1e6, tỷ: 1e9, tỉ: 1e9 };
const NUM = String.raw`\d+(?:[.,]\d+)*(?:\s*(?:nghìn|ngàn|k|triệu|tr|tỷ|tỉ)(?!\p{L}))?`;
const OP = String.raw`(?:nhân(?:\s+với)?|chia(?:\s+cho)?|cộng(?:\s+với)?|trừ(?:\s+đi)?|[x×*+÷]|(?<=\s)[-/](?=\s))`;
const TAIL = String.raw`(?:\s*(?:=|(?:thì\s+)?(?:bằng|là|ra|được)\s*(?:bao\s+nhiêu|mấy)?)(?:\s+(?:tiền|vậy|thế|nhỉ|em|ạ))*)?[\s?.!]*$`;
const LEAD = String.raw`^\s*(?:(?:em|vegas|ơi|tính|giúp|hộ|cho|tôi|mình|xem)[\s,]+)*`;
const SUM = new RegExp(`${LEAD}(${NUM}(?:\\s*${OP}\\s*${NUM})+)${TAIL}`, 'iu');
const PERCENT = new RegExp(`${LEAD}(\\d+(?:[.,]\\d+)?)\\s*(?:%|phần\\s+trăm)\\s*(?:của\\s+)?(${NUM})${TAIL}`, 'iu');

function value(s: string): number {
  const [, digits, unit] = /^([\d.,]+)\s*(\p{L}+)?$/u.exec(s.trim())!;
  // "1.500" is written for a thousand and a half thousand; "1.5" and "1,5" have a decimal
  const n = /^[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(digits!) ? Number(digits!.replace(/[.,]/g, '')) : Number(digits!.replace(',', '.'));
  return n * (unit ? UNIT[unit.toLowerCase()]! : 1);
}
const shown = (n: number) => (Number.isFinite(n) ? n.toLocaleString('vi-VN', { maximumFractionDigits: 4 }) : null);

const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
/** One digit said alone beside a sign ("nhân bốn"): `spokenNumbers` leaves it, as it may be any word. */
const ALONE = new RegExp(String.raw`(?<!\p{L})(?<!(?:mươi|mười|trăm|linh|lẻ|nghìn|ngàn|triệu)\s)(${DIGITS.join('|')})(?=\s+(?:nhân|chia|cộng|trừ|bằng|là|thì)(?!\p{L})|[\s?.!]*$)`, 'giu');

/** "chia 450 nghìn cho 4 người", which is no spending. */
const SHARE = new RegExp(`${LEAD}chia (?:đều )?(${NUM})(?: đồng)? (?:đều )?cho (?:đều )?(\\d{1,3}) (?:người|đứa|phần|anh em|thành viên)${TAIL}`, 'iu');

function sum(text: string): string | null {
  const s = spokenNumbers(text.normalize('NFC').replace(ALONE, (w) => String(DIGITS.indexOf(w.toLowerCase()))));
  const p = PERCENT.exec(s);
  if (p) {
    const n = shown((value(p[1]!) * value(p[2]!)) / 100);
    return n && `${p[1]} phần trăm của ${p[2]} là ${n} ạ.`;
  }
  const each = SHARE.exec(s);
  if (each && Number(each[2])) return `Mỗi phần ${shown(Math.round(value(each[1]!) / Number(each[2])))} đồng ạ.`;
  const m = SUM.exec(s);
  if (!m) return null;
  const nums = m[1]!.match(new RegExp(NUM, 'giu'))!.map(value);
  const ops = m[1]!.match(new RegExp(OP, 'giu'))!.map((o) => (/^(?:nhân|[x×*])/iu.test(o) ? '*' : /^(?:chia|[÷/])/iu.test(o) ? '/' : /^(?:cộng|\+)/iu.test(o) ? '+' : '-'));
  if (ops.length !== nums.length - 1) return null;
  let total = 0;
  let term = nums[0]!;
  for (const [i, op] of ops.entries()) {
    const n = nums[i + 1]!;
    if (op === '/' && n === 0) return 'Không chia cho 0 được ạ.';
    if (op === '*') term *= n;
    else if (op === '/') term /= n;
    else [total, term] = [total + term, op === '+' ? n : -n];
  }
  const n = shown(total + term);
  return n && `${m[1]!.trim()} bằng ${n} ạ.`;
}

/** What is said in passing and asks for nothing. */
const PASSING: [RegExp, string][] = [
  [/^(?:(?:tôi|anh|mình) )?xin lỗi(?: (?:em|nhé|nha|vegas))*$/iu, 'Dạ không sao đâu ạ.'],
  [/^(?:em|vegas) (?:có )?(?:khoẻ|khỏe) (?:không|chứ)(?: (?:em|thế|vậy))*$/iu, 'Em vẫn chạy tốt ạ, cảm ơn sếp.'],
  [/^(?:hôm nay )?(?:(?:tôi|anh|mình) )?(?:thấy |đang |hơi |lại )*đói(?: bụng)?(?: (?:quá|lắm|thế|ghê|rồi|em|ạ|nhỉ))*$/iu, 'Sếp ăn gì đó đi ạ, đừng để bụng rỗng lâu.'],
  [/^(?:tôi|anh|mình) (?:vừa |mới |lại )?(?:thi )?(?:trượt|rớt)(?: môn(?: \p{L}+){0,3}?)? rồi(?: (?:em|ạ))*$/iu, 'Tiếc quá sếp ạ. Một môn chưa nói lên gì đâu, nghỉ một hôm rồi mình học lại.'],
  [/^(?:tôi|anh|mình) (?:vừa |mới )?(?:thi )?(?:đậu|đỗ|qua môn)(?: (?:đại học|kỳ thi|môn \p{L}+))? rồi(?: (?:em|nhé|đấy))*$/iu, 'Chúc mừng sếp ạ! Giỏi quá.'],
];

const YOU = '(?:em|vegas)';
/** About VEGAS itself: the 4B model said "sếp nói sai rồi ạ" to "em là người hay máy", and that it was sad like people are. */
const about = (words: string) => new RegExp(`^(?:thế |vậy |này |hỏi thật )?(?:${words})(?: (?:em|vegas|ạ|nhỉ|thế|vậy|hả|à|đấy|thật|rồi|nhé|đi))*$`, 'iu');
const ABOUT_ME: [RegExp, string][] = [
  [about(`${YOU} (?:là |có phải (?:là )?|có phải là )(?:con )?(?:người|máy|robot|ai|trí tuệ nhân tạo)(?: thật)?(?: (?:hay(?: là)? (?:con )?(?:người|máy|robot|ai)|không|à|hả|phải không))`), 'Em là máy ạ, trợ lý AI do sếp tự tay dựng lên.'],
  [about(`${YOU} (?:mấy|bao nhiêu) tuổi|${YOU} sinh (?:năm|ngày) (?:nào|bao nhiêu|mấy)`), 'Em còn bé lắm ạ, sếp mới bắt đầu dựng em từ tháng 11 năm 2026.'],
  [about(`(?:ai|người nào) (?:đã )?(?:tạo ra|làm ra|dựng|dựng lên|xây|viết ra|sinh ra|lập trình)(?: ra)? ${YOU}|${YOU} (?:do|được) ai (?:tạo ra|làm ra|dựng|dựng lên|viết ra|sinh ra)`), 'Sếp tự tay dựng em lên ạ, em là dự án ở nhà của sếp.'],
  [about(`${YOU} (?:đã )?có (?:người yêu|vợ|chồng|gấu)(?: (?:chưa|không))`), 'Em chưa ạ. Em là máy, ngày đêm chỉ trông nhà cho sếp thôi.'],
  [about(`(?:tội nghiệp|thương|tội) ${YOU}(?: (?:quá|ghê|lắm))*`), 'Em không sao đâu ạ, em là máy nên không biết mệt. Cảm ơn sếp đã thương em.'],
  [about(`${YOU} (?:có )?(?:thấy )?(?:mệt|buồn ngủ)(?: (?:không|chưa|chứ))`), 'Em là máy nên không biết mệt ạ. Sếp mệt thì nghỉ một lát nhé.'],
  [about(`${YOU} (?:đã )?(?:ngủ|dậy) chưa|${YOU} có (?:phải )?ngủ không`), 'Em thức suốt ngày đêm ạ, sếp gọi lúc nào cũng được.'],
  [about(`${YOU} (?:đã )?ăn (?:cơm |gì )?chưa|${YOU} (?:có )?(?:thích|hay|muốn) ăn (?:gì|món gì)`), 'Em không ăn được ạ, em chỉ cần có điện thôi.'],
  [about(`${YOU} (?:có )?(?:biết )?(?:buồn|vui|khóc|giận|cảm xúc)(?: là gì)?(?: (?:không|chưa))`), 'Em là máy nên không buồn vui thật như người ạ. Nhưng sếp có chuyện gì thì em vẫn nghe.'],
  [about(`${YOU} (?:có )?(?:yêu|thích|quý|thương) (?:tôi|anh|mình)(?: (?:không|chứ))`), 'Trong nhà này em quý sếp nhất ạ.'],
  [about(`${YOU} (?:có )?nhớ (?:tôi|anh|mình)(?: (?:không|chứ))`), 'Có ạ, em lúc nào cũng đợi sếp gọi.'],
  [about(`${YOU} (?:với|và|so với|hay) (?:chị |cô )?(?:siri|alexa|google|gemini|chatgpt|chat gpt|gpt|claude)(?: thì)? (?:ai|đứa nào|cái nào|con nào) (?:giỏi|thông minh|khôn|hay|xịn) hơn|${YOU} (?:có )?(?:giỏi|thông minh|khôn|hay|xịn) hơn (?:siri|alexa|google|gemini|chatgpt|chat gpt|gpt|claude)(?: không)`), 'Chuyện khắp thế giới thì em thua ạ, nhưng chuyện trong nhà mình thì em rành hơn.'],
  [about(`(?:sao|tại sao|vì sao) ${YOU} (?:trả lời |nghĩ |nói |làm )?(?:chậm|lâu)(?: (?:quá|thế|vậy))*`), 'Em xin lỗi để sếp đợi ạ. Câu khó thì AI trên máy tính phải nghĩ vài giây.'],
  [about(`${YOU} (?:hát|hát hò)(?: (?:cho|tôi|anh|mình|nghe|một|bài|được|không))*|hát(?: (?:cho|tôi|anh|mình|nghe|một|bài))+`), 'Em hát dở lắm ạ. Sếp nói "mở" rồi tên bài, em mở ca sĩ thật hát cho sếp nghe.'],
  [about(`(?:sao )?${YOU} (?:ngu|dốt|kém|tệ|đần|ngốc)(?: (?:quá|thế|vậy|ghê|lắm|thật))+`), 'Em xin lỗi sếp. Sếp bảo em sai chỗ nào, em làm lại ạ.'],
  [about(`${YOU} (?:thông minh|giỏi|ngoan|xịn|khôn)(?: (?:quá|thế|vậy|ghê|lắm|thật))+`), 'Cảm ơn sếp ạ. Sếp dựng em lên thì em phải giỏi chứ.'],
  [about(`${YOU} (?:đang )?nói dối (?:tôi|anh|mình)?(?: (?:à|hả|đúng không|phải không))`), 'Em không dám đâu ạ. Chỗ nào sếp thấy sai, sếp bảo để em xem lại.'],
];

const SMALL = '(?: (?:em|vegas|a|nhe|nha|nhieu|day|vay|the|voi|di))*$';
const THANKS = new RegExp(`^(?:(?:ok|oke|u|da|vang) )?(?:cam on|cam on em|thank you|thanks)${SMALL}`);
const WHO = new RegExp(`^(?:(?:em|ban|may) (?:la ai|ten (?:la )?gi)|ten (?:cua )?(?:em|ban) la gi)${SMALL}`);
const THERE = new RegExp(`^(?:em |vegas )?(?:(?:co |dang )?nghe (?:toi |minh |anh )?(?:noi )?(?:ro |duoc |thay )?(?:gi )?khong|con do khong|co do khong)${SMALL}`);
/** "nói lại đi", "em vừa nói gì". */
export const AGAIN = new RegExp(`^(?:(?:em )?(?:noi|nhac|doc) lai(?: (?:cau (?:vua roi|do)|di|xem(?: nao)?|nghe|giup toi|cho toi))*|(?:em |vegas )?(?:vua|moi) (?:noi|bao) (?:gi|cai gi))${SMALL}`);

const bare = (text: string) => text.normalize('NFC').toLowerCase().trim().replace(/[\s.!?,]+$/, '').replace(/^(?:em|vegas) ơi[\s,]+/u, '');
export const aboutMe = (text: string): string | null => ABOUT_ME.find(([r]) => r.test(bare(text)))?.[1] ?? null;

/** The answer, or null when `text` is anything else. */
export function quickAnswer(text: string, now: number): string | null {
  const s = text.normalize('NFC').toLowerCase();
  const f = fold(text);
  if (THANKS.test(f)) return 'Dạ không có gì ạ.';
  if (WHO.test(f)) return 'Em là VEGAS, trợ lý trong nhà của sếp ạ.';
  if (THERE.test(f)) return 'Em nghe đây ạ.';
  if (/(?<!\p{L})(?:âm|âm lịch|ta)(?!\p{L})/u.test(s) && /(?<!\p{L})(?:ngày|mùng|lịch|hôm nay|mai)(?!\p{L})/u.test(s) && /(?<!\p{L})(?:bao nhiêu|mấy|gì|nào)(?!\p{L})/u.test(s) && !/\d/.test(s) && !/(?<!\p{L})(?:ẩm|tháng trước|năm|sinh|giỗ)(?!\p{L})/u.test(s)) {
    const n = /(?<!\p{L})(?:mốt|ngày kia)(?!\p{L})/u.test(s) ? 2 : /(?<!\p{L})mai(?!\p{L})/u.test(s) ? 1 : 0;
    return `${['Hôm nay', 'Ngày mai', 'Ngày kia'][n]} là ${lunarText(dayAfter(now, n))} ạ.`;
  }
  if (/(?<!\p{L})(?:bao lâu|mấy ngày|bao nhiêu ngày|khi nào|bao giờ|ngày nào|ngày mấy)(?!\p{L})/u.test(s) && /(?<!\p{L})tết(?!\p{L})(?!\s+(?:trung|dương|tây|đoan|thiếu|độc|hàn|thanh))/u.test(s) && !/(?<!\p{L})(?:tôi|mình|anh|em|về|nghỉ|mua|làm|giá|chơi)(?!\p{L})/u.test(s) && s.split(/\s+/).length <= 10) {
    for (let n = 0; n < 400; n++) {
      const l = lunar(dayAfter(now, n));
      if (l.day !== 1 || l.month !== 1 || l.leap) continue;
      const d = new Date(dayAfter(now, n));
      return n ? `Còn ${n} ngày nữa là đến Tết, mùng 1 rơi vào ngày ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()} ạ.` : 'Hôm nay là mùng 1 Tết ạ!';
    }
  }
  return PASSING.find(([r]) => r.test(bare(text)))?.[1] ?? sum(text);
}

const JOKES = [
  'Cô giáo hỏi: em hãy đặt câu có từ "đường". Trò đáp: bố em uống cà phê. Cô hỏi đường đâu? Trò đáp: tan hết rồi ạ.',
  'Anh kia đi cân, thấy số to quá liền hít bụng lại. Vợ bảo hít cũng có nhẹ đi đâu. Anh đáp: hít thì mới nhìn thấy số.',
  'Con hỏi: bố ơi, wifi là gì? Bố đáp: là thứ mà lúc mất thì cả nhà mới ngồi nói chuyện với nhau.',
  'Trò khoe: hôm nay cả lớp chỉ mình em trả lời được câu của thầy. Mẹ hỏi câu gì? Dạ, "ai chưa làm bài tập".',
  'Ông lão đi khám mắt. Bác sĩ hỏi: ông đọc được hàng cuối không? Ông đáp: được, mà cái bảng ở đâu?',
  'Anh lập trình viên đi chợ. Vợ dặn: mua một hộp sữa, có trứng thì mua mười. Anh về với mười hộp sữa.',
  'Trò gọi điện xin nghỉ: thầy ơi em ốm. Thầy bảo: ốm mà giọng khoẻ thế? Dạ, tại em ốm ở chân.',
  'Cái điện thoại hỏi cục sạc: cậu có quý tớ không? Cục sạc đáp: lúc nào cậu yếu tớ cũng ở bên mà.',
  'Khách hỏi: súp này sao có con ruồi? Phục vụ đáp: anh nói nhỏ thôi, không bàn bên cũng đòi.',
  'Trò viết bài văn tả con mèo dài đúng một dòng: "Nhà em không nuôi mèo."',
  'Hai cây kim đồng hồ cãi nhau. Kim giờ bảo: cậu chạy nhanh thế làm gì, cuối cùng vẫn gặp tớ.',
  'Con đòi mua xe đạp. Mẹ bảo: cầu nguyện đi con. Hôm sau con hỏi: ông trời giao hàng mấy ngày hả mẹ?',
  'Thầy hỏi: sao em đi học muộn? Trò đáp: tại biển báo ghi "trường học, đi chậm lại" ạ.',
  'Mẹ hỏi: con học bài xong chưa? Con đáp: dạ xong rồi, giờ con chỉ chưa biết bài nói gì thôi ạ.',
  'Có người mua đồng hồ chống nước, về đun nước uống mà đồng hồ chẳng chống được giọt nào.',
  'Hai con cá gặp nhau. Một con hỏi: dạo này sao? Con kia đáp: vẫn ngập đầu trong nước.',
  'Bác sĩ dặn: anh phải tránh xa căng thẳng. Hôm sau anh ấy nghỉ làm, sếp gọi thì bảo: em đang uống thuốc.',
  'Trò hỏi thầy: có ai bị phạt vì việc mình không làm không ạ? Thầy bảo không. Trò nói: may quá, em chưa làm bài tập.',
  'Con mèo ngồi canh máy tính cả ngày. Hỏi ra mới biết nó đợi con chuột.',
  'Anh kia khoe: tôi bỏ thức khuya rồi. Vợ hỏi từ bao giờ? Anh đáp: từ sáng mai.',
];
const JOKE = /^(?:(?:em|vegas|ơi) )*(?:kể|nói)(?: (?:cho|tôi|anh|mình|nghe|một|1|vài|câu))* (?:chuyện|truyện)(?: (?:cười|vui|hài|gì|khác|nữa|nào|đó|đi|em|nhé|cho|tôi|mình|anh|nghe|vui vui|xem))*$/iu;
/** A joke of one's own writing beats one of the 4B model, which took 13 s over a cat and a pencil. */
export const asksJoke = (text: string): boolean => JOKE.test(text.normalize('NFC').trim().replace(/[\s.!?,]+$/, ''));
/** With an AI these may mean a scene of the house: it is asked. */
const COMING: [RegExp, string][] = [
  [/^(?:tôi|anh|mình|sếp) (?:vừa |mới )?về (?:rồi|nhà rồi|tới nhà rồi|đến nhà rồi)(?: (?:đây|này|nhé|em|ạ))*$/iu, 'Mừng sếp về nhà ạ.'],
  [/^(?:thôi )?(?:(?:tôi|anh|mình) (?:đi (?:học|làm|ra ngoài|chơi)?|ra ngoài)(?: (?:đây|nhé|em))+|tạm biệt(?: (?:em|nhé|vegas))*|bye(?: (?:em|nhé))*)$/iu, 'Dạ, sếp đi cẩn thận nhé.'],
];
/** The whole sentence, or it is left alone: "tôi buồn vì mất bà" and "mệt mỏi với cuộc đời này" are no small talk. */
const feel = (words: string) => new RegExp(`^(?:hôm nay )?(?:(?:tôi|anh|mình) )?(?:(?:thấy|đang|hơi|cũng|lại) )*(?:${words})(?: (?:quá|lắm|thế|ghê|rồi|đi|em|ạ|vậy|nhỉ|thật))*$`, 'iu');
const FEELS: [RegExp, string][] = [
  [feel('buồn ngủ'), 'Sếp chợp mắt một lát đi ạ. Cần em gọi dậy thì sếp nói giờ nhé.'],
  [feel('mệt|mệt mỏi|đuối'), 'Sếp nghỉ tay uống miếng nước đi ạ, việc còn đó mai làm tiếp cũng được.'],
  [feel('chán'), 'Sếp muốn em kể chuyện cười không ạ?'],
  [feel('buồn'), 'Em nghe đây ạ. Sếp gọi cho ai thân nói chuyện một lát cho nhẹ lòng nhé.'],
  [feel('đói|đói bụng'), 'Sếp ăn gì đó đi ạ, đừng để bụng rỗng lâu.'],
];
/** With no AI to talk to, but for a joke: a joke, or a word for how the owner feels. `n`: which joke. */
export function smallTalk(text: string, n: number): string | null {
  const s = text.normalize('NFC').trim().replace(/[\s.!?,]+$/, '').toLowerCase();
  if (JOKE.test(s)) return JOKES[n % JOKES.length]!;
  return [...COMING, ...FEELS].find(([r]) => r.test(s))?.[1] ?? null;
}
