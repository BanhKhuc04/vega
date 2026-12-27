/** Lower case, no diacritics (đ → d, CO₂ → co2), no punctuation, single spaces: "Phòng mấy độ?" → "phong may do". */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * The wake word left at the start of a transcript, as STT hears it (review r2 R6): "Hey Vegas", "Hai Vegas", "Hoi Vegas",
 * "Hây Vegas", "Hey Vega", "Vegas ơi", "Vê ga ơi,", "vê gát ơi". Only with the name: a bare "hi" is a greeting, not a wake word.
 */
const WAKE = /^\s*(?:(?:hey|hây|hay|hai|hoi|hôi|hơi|này|ê|ok|okay|hi|hello)[\s,]+)?(?:vegas?|v[êéeiì][\s-]?g(?:as?|át|ás|ác|ạt|ax))(?:[\s,]+(?:ơi|oi))?(?=[\s,.!?:]|$)[\s,.!?:]*/iu;
/** `text` without a leading wake word; the rest as said (an empty string when it was only the wake word). */
export const stripWake = (text: string) => text.normalize('NFC').replace(WAKE, '');

const UNIT_WORDS: Record<string, number> = { một: 1, hai: 2, ba: 3, bốn: 4, tư: 4, năm: 5, sáu: 6, bảy: 7, bẩy: 7, tám: 8, chín: 9 };
/** After "mười", "hai mươi": "lăm", "mốt" and "tư" instead of "năm", "một", "bốn"; "mười năm" is ten years. */
const AFTER_TEN: Record<string, number> = { ...UNIT_WORDS, năm: 0, lăm: 5, nhăm: 5, mốt: 1 };
/** Number words in a row. Not the day of "thứ ba"; "tư" only after a ten or a month ("đầu tư"); not the year of "năm 2027". */
const NUMBER_WORDS = (() => {
  const w = String.raw`(?:một|hai|ba|bốn|(?<=(?:mươi|chục|tháng|tiết)\s)tư|năm(?!\s\d)|sáu|bảy|bẩy|tám|chín|mười|mươi|chục|lăm|nhăm|mốt|trăm|linh|lẻ)(?![\p{L}\p{N}])`;
  return new RegExp(String.raw`(?<![\p{L}\p{N}])(?<!thứ\s)${w}(?:\s${w})*`, 'giu');
})();
/** A lone "ba" or "năm" is a number only next to one of these. */
const COUNTED_BEFORE = /(?<![\p{L}\p{N}])(?:tiết|ngày|tháng|số|tiết [\p{L}\d]+ (?:đến|tới))\s$/iu;
const COUNTED_AFTER = /^\s(?:giờ|phút|giây|tiếng|độ|phần trăm|nghìn|ngàn|triệu|củ|đồng)(?![\p{L}\p{N}])/iu;

/** "hai mươi tư" → 24, "ba lăm" → 35, "một trăm linh năm" → 105; null when the words are not one clear number ("hai ba", "một trăm hai"). */
function wordsToNumber(w: string[]): number | null {
  let i = 0;
  let n = 0;
  if (w[1] === 'trăm') {
    if (!UNIT_WORDS[w[0]!]) return null;
    [n, i] = [UNIT_WORDS[w[0]!]! * 100, 2];
    if (w.length === 2) return n;
    if (w[2] === 'linh' || w[2] === 'lẻ') return w.length === 4 && UNIT_WORDS[w[3]!] ? n + UNIT_WORDS[w[3]!]! : null;
  } else if (w.length === 1 && UNIT_WORDS[w[0]!]) return UNIT_WORDS[w[0]!]!;
  const ten = w[i] === 'mười' ? 1 : UNIT_WORDS[w[i]!];
  if (!ten) return null;
  i++;
  if (w[i] === 'mươi' || w[i] === 'chục') i++;
  else if (w[i - 1] !== 'mười') return w.length === i + 1 && /^(?:lăm|nhăm|mốt)$/.test(w[i]!) ? n + ten * 10 + AFTER_TEN[w[i]!]! : null;
  if (i === w.length) return n + ten * 10;
  return w.length === i + 1 && AFTER_TEN[w[i]!] ? n + ten * 10 + AFTER_TEN[w[i]!]! : null;
}

/**
 * Vietnamese numbers said as words, as digits: "tiết một đến ba" → "tiết 1 đến 3", "hai trăm nghìn" → "200 nghìn", "bảy giờ
 * rưỡi" → "7 giờ 30". Needs the accents ("bay", "nam" alone say nothing). Words that are not one clear number stay as said:
 * a guessed amount or date is worse than asking.
 */
export function spokenNumbers(text: string): string {
  const t = text.normalize('NFC').replace(/\s+/g, ' ');
  return t
    .replace(NUMBER_WORDS, (run: string, at: number) => {
      const w = run.toLowerCase().split(' ');
      const after = t.slice(at + run.length);
      const n = wordsToNumber(w);
      if (n === null || /^ (?:nghìn|ngàn|triệu) (?:linh|lẻ|không)(?!\p{L})/iu.test(after)) return run; // "một nghìn lẻ một đêm"
      return w.length > 1 || w[0] === 'mười' || COUNTED_BEFORE.test(t.slice(0, at)) || COUNTED_AFTER.test(after) ? String(n) : run;
    })
    .replace(/(\d ?giờ) rưỡi(?!\p{L})/giu, '$1 30')
    .replace(/(\d ?(?:triệu|củ)) rưỡi(?!\p{L})/giu, '$1 5');
}

/** Wraps outside content (a log, an email, a web page) so it cannot close its own tag. */
export const wrapExternal = (x: { source: string; content: string }) =>
  `<external source="${x.source.replace(/[^\w.-]/g, '')}">\n${x.content.replace(/<\/?external/gi, '‹external')}\n</external>`;

/** Cuts `s` to `max` characters on a word boundary, with an ellipsis. */
export function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > 0 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

const ASK_LEAD = String.raw`(?:(?:em|hãy|hay|nhờ em|giúp|giup|cho|chỉ|dạy|day|hỏi|hoi|bảo|bao|biết|biet|tôi|toi|mình|minh|anh|sếp|sep|muốn|muon|cần|can|định|dinh|đang|dang|thử|thu|please|can you|could you|i want to|tell me)[\s,]+)*`;
/** Not "cách mạng", "nghiên cứu khoa học" (subjects), "tim mạch" or "hướng dẫn viên". */
const ASK_FOR = String.raw`tìm|tim(?! (?:mạch|mach))|nghiên cứu(?! khoa học)|nghien cuu(?! khoa hoc)|so sánh|so sanh|tra cứu|tra cuu|giải thích|giai thich|tư vấn|tu van|hướng dẫn(?! viên)|huong dan(?! vien)|cách(?! (?:mạng|ly))|cach(?! (?:mang|ly))|làm sao|lam sao|làm thế nào|lam the nao|(?:vì|vi|tại|tai) sao|có nên|co nen|nên|should i|how|what|why|where|which|who|research(?! paper)|compare|look up|search|find|explain`;
const ASKS_FOR = new RegExp(String.raw`^${ASK_LEAD}(?:${ASK_FOR})(?=[\s,:]|$)`, 'iu');
/** The sentence begins by asking to find out or to be told: "tìm hiểu cách trả nợ 20 triệu". Its words are a topic: nothing in it is recorded. */
export const asksFor = (text: string): boolean => ASKS_FOR.test(stripWake(text.normalize('NFC')).trim());
