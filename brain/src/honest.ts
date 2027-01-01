/**
 * What the AI wrote, put right before the owner reads or hears it. The prompts ask for the same, but on 2026-12-25 the 4B
 * model on the PC still called the owner "anh" after "anh không ngủ được", and said it would turn on a game mode that does not exist.
 */
import type { Lang } from './assistant';
import { fold } from './text';

/** A question nothing was looked up for, where the AI only said that it would. */
const NOT_KNOWN = { vi: 'Cái này em không biết ạ.', en: 'I do not know that.' };
const NOT_DONE = { vi: 'Câu này em chưa làm gì cả, sếp nói rõ việc cần làm giúp em nhé.', en: 'I have not done anything for this one. Please tell me exactly what to do.' };
/** Contract v31: pc-agent sees the game by itself; there is no switch. */
export const GAME_TEXT = { vi: 'Em không có chế độ chơi game để bật đâu sếp: thấy game mở là em tự nhường máy.', en: 'There is no game mode to turn on: when I see a game open, I make room for it by myself.' };

/** "chuyển sang chơi game", "bật chế độ game", "game mode"; not "mở game", which opens one. */
const GAME_MODE = /^(?:(?:vegas?|oi|em|anh|toi|minh|hay|giup|cho) )*(?:(?:bat|mo|vao|chuyen(?: sang)?|doi sang|kich hoat|tat|turn on|enable|start|switch to) )?(?:(?:che do (?:choi )?gam(?:e|ing))|(?:the )?gam(?:e|ing) mode|(?<=(?:chuyen|doi) sang )(?:choi )?gam(?:e|ing))(?: (?:di|nhe|nha|em|giup|anh|toi|minh|a|please))*$/;
export const asksGameMode = (text: string): boolean => GAME_MODE.test(fold(text));

const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';
const DO = String.raw`(?:bật|tắt|mở|đóng|chuyển|đặt|hẹn|nhắc|ghi|lưu(?! ý)|thêm|xoá|xóa|gửi|tìm|tra|kiểm tra|phát|chạy|khoá|khóa|chỉnh|điều chỉnh|tăng|giảm|gọi(?! sếp| là)|cài|dừng|tạm dừng|kích hoạt|khởi động|thiết lập|chuẩn bị|báo|theo dõi|cập nhật|nhớ|xem(?! nào| thử)|đọc|quét|làm(?! gì| phiền| quen| bạn)|thực hiện|xử lý|sắp xếp|tạo|lên lịch|nhường|dời|lùi|hoãn|đổi(?! ý)|sửa|gạch|huỷ|hủy|bỏ(?! qua| lỡ))`;
const ME = '(?:em|mình|tôi|vegas)';
const FILL = String.raw`(?:(?:ngay|liền|luôn|lập tức|tự động|tự|tiếp tục|xin|cũng|lại|giúp (?:sếp|anh|bạn)|cho (?:sếp|anh|bạn)) )*`;
const PROMISE = new RegExp(
  [
    `${B}${ME} ${FILL}(?:sẽ|đã|vừa(?: mới)?|đang|xin phép|sắp) ${FILL}${DO}${E}`,
    `${B}để (?:em|mình|tôi) ${FILL}${DO}${E}`,
    `${B}(?<!(?:muốn|cần|nhờ|bảo|để|cho) )${ME} ${FILL}(?!nhớ)${DO}${E}[^.!?]* (?:ngay|rồi|liền|đây|nhé|nha|cho sếp)${E}`,
    `${B}em (?:xin phép |sẽ )?(?:kiểm tra|tra cứu|xem lại|rà soát)${E}[^.!?]* (?:để|xem)${E}`,
    String.raw`^(?:(?:dạ|vâng|được|rồi|ok|oke|okay|xong|ạ)[,.! ]+|(?:sếp|anh|bạn)[,.!] *)*(?:đã|đang|sẽ) ${FILL}${DO}${E}`,
    `${B}(?:đã|sẽ|vừa|đang) được (?:bật|tắt|mở|lưu|thêm|gửi|khoá|khóa|kích hoạt|đặt)${E}`,
    `${B}chế độ [^.,!?]{0,40}${B}(?:đã|sẽ|đang) (?:bật|mở|chạy|kích hoạt|sẵn sàng)${E}`,
    "\\b(?:i['’]?ll|i will|i['’]?ve|i have|i['’]?m|i am|let me)\\s+(?:now |just |already |go ahead and |going to )*(?:turn|switch|set|open|clos|start|stopp?|add|sav|remind|remember|send|sent|play|activat|enabl|check|search|creat|schedul|lock|updat|do(?:ne|ing)? (?:it|that))",
  ].join('|'),
  'iu',
);
/** "Nếu sếp muốn thì em sẽ bật": an offer that waits for the owner. */
const OFFER = /(?<!\p{L})(?:nếu|khi nào|hễ) (?:sếp|anh|bạn|cần|muốn)[^.!?]*(?:muốn|cần|bảo|nói|đồng ý|thích)|(?<!\p{L})(?:muốn|cần|sếp (?:cứ )?(?:bảo|nói)) (?:là |thì )?(?:em|mình|tôi)(?!\p{L})|\bif you\b|(?:đúng|phải|được|chịu) (?:không|chứ)(?: ạ| sếp| anh)?\s*\?$/iu;
/** The text, with a question at its end ("Em bật đèn nhé?") cut off: only what comes before it can claim something. */
const stated = (s: string) => (s.endsWith('?') ? (s.includes(',') ? s.slice(0, s.lastIndexOf(',')) : '') : s);
const sentences = (s: string) => s.trim().split(/(?<=[.!?…])\s+|\n+/).filter(Boolean);

/** The sentences without a promise or a claim of something done, and those that had one. */
export function promises(answer: string): { kept: string[]; dropped: string[] } {
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const s of sentences(answer.normalize('NFC'))) (PROMISE.test(stated(s)) && !OFFER.test(s) ? dropped : kept).push(s);
  return { kept, dropped };
}

/** An order, or a bare "đúng rồi" to something offered: the owner waits for it to be done. */
const ORDERS = new RegExp(`${B}(?:${DO}|turn|switch|set|open|close|start|stop|add|save|remind|remember|send|play)${E}`, 'iu');
const ASKS = new RegExp(`\\?|${B}(?:gì|nào|đâu|sao|bao nhiêu|mấy|bao giờ|ai|what|where|when|who|how)${E}`, 'iu');
/** "làm sao để dậy sớm hơn" asks how, it orders nothing. */
const HOW = /^(?:làm (?:sao|thế nào|cách nào)|how )/iu;
/** The answer of a turn in which no tool was called: it did nothing, and says so if the AI claimed otherwise after an order. */
export function nothingDone(answer: string, lang: Lang, said: string): string {
  const { kept, dropped } = promises(answer);
  if (kept.length && !dropped.length) return answer.trim();
  // "tôi về nhà rồi": nothing was ordered, so what is left is the answer
  if (kept.join(' ').length > 20 && said.trim().split(/\s+/).length > 2 && (HOW.test(said.normalize('NFC')) || !ORDERS.test(said.normalize('NFC')))) return kept.join(' ');
  if (!kept.length && ASKS.test(said.normalize('NFC')) && !ORDERS.test(said.normalize('NFC'))) return NOT_KNOWN[lang];
  return [...kept, (/\bgam(?:e|ing)\b/i.test(dropped.join(' ')) ? GAME_TEXT : NOT_DONE)[lang]].join(' ');
}

/** "anh"/"bạn" is someone or something else: what comes after it, and before it. */
const OTHER_AFTER = {
  anh: /^\s+(?:ấy|ta|trai|em|chị|hai|cả(?! ngày| đêm| tuần)|họ|rể|này|kia|đó|nọ|chàng|hùng|đào|túc|dũng|linh|thảo|tài|bạn|thợ|shipper|giao hàng|bảo vệ|hàng xóm|đồng nghiệp|cùng lớp|quốc|là (?:một )?(?:quốc gia|nước|đảo)|tuấn|nam|minh|long|huy|hoàng|sơn|quang|hải|khoa|tùng|cường|việt|tú|hiếu|khánh|duy|phúc|lâm|vinh)(?!\p{L})/u,
  bạn: /^\s+(?:bè|thân|gái|trai|học(?! (?:xong|hết|bài|môn|tiết|lúc|vào|đến)(?!\p{L}))|cũ|cùng|của|ấy|đó|này|kia|đồng|đời|hữu|nào|trẻ|đọc)(?!\p{L})/u,
};
const OTHER_BEFORE = {
  anh: /(?<!\p{L})(?:tiếng|nước|người|các|những|mấy|hai|một|ông|chị|đàn|tinh|cậu)\s+$/iu,
  bạn: /(?<!\p{L})(?:người|kết|các|những|với|cùng|nhóm|tình|mấy|một|(?<!thứ )hai|đám|hội|cô|cậu|anh|chị|em|thằng|con|có|là|mời|gặp|rủ|nhiều|vài|gọi|từ)\s+$/iu,
};
/** Surely the owner, even while someone else called "anh" or "bạn" is talked about. */
const OWNER_AFTER = /^(?:\s+ơi(?!\p{L})|\s+(?:có )?(?:muốn|cần) em(?!\p{L}))/u;
const OWNER_BEFORE = /(?<!\p{L})(?:dạ|vâng|nhé|nha|ạ|thưa|chào|cảm ơn)\s+$/iu;
const WORD = /(?<![\p{L}\p{N}])(?:[Aa]nh|[Bb]ạn)(?![\p{L}\p{N}])/gu;

/** `said` speaks of another "anh" ("anh Tuấn", "anh trai tôi", "nước Anh") or of a friend. */
const another = (who: 'anh' | 'bạn', said: string) =>
  who === 'bạn' ? /(?<!\p{L})bạn(?!\p{L})/iu.test(said) : [...said.matchAll(WORD)].some((m) => fold(m[0]) === 'anh' && (OTHER_BEFORE.anh.test(said.slice(0, m.index)) || OTHER_AFTER.anh.test(said.slice(m.index + 3)) || /^\s+\p{Lu}\p{Ll}/u.test(said.slice(m.index + 3)) || (m[0] === 'Anh' && m.index > 0)));

/**
 * The owner is "sếp", whatever they call themselves ("anh không ngủ được" was answered "Anh muốn em làm gì trước?"). An
 * "anh" or "bạn" who is someone else stays, and so do names, titles in quotes and the song or film the owner named. `careful`
 * (or another "anh" in the owner's sentence): only where it can be nobody but the owner.
 */
export function callsSep(answer: string, said: string, careful = false): string {
  said = said.normalize('NFC');
  const strict = { anh: careful || another('anh', said), bạn: another('bạn', said) };
  // "bài anh ơi ở lại hay không": the first three words after "bài" are the title's
  const titles = [...said.matchAll(/(?<!\p{L})(?:bài hát|bài|ca khúc|phim|truyện|sách)\s+(\S+\s+\S+\s+[^\s.,!?]+)/giu)].map((m) => m[1]!.toLowerCase());
  return answer
    .normalize('NFC')
    .split(/("[^"]*"|“[^”]*”|«[^»]*»)/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/(?<!\p{L})(?:anh|bạn)\s*\/\s*(?:chị|anh)(?!\p{L})/giu, (m) => (/^\p{Lu}/u.test(m) ? 'Sếp' : 'sếp')).replace(WORD, (word, at: number, text: string) => {
            const who = word.toLowerCase() as 'anh' | 'bạn';
            const [before, after] = [text.slice(0, at), text.slice(at + word.length)];
            const start = /(?:^|[.!?…:\n])[\s(–-]*$/u.test(before) && (at > 0 || i === 0);
            const titled = titles.some((t) => [...text.toLowerCase().matchAll(new RegExp(t.replace(/[^\p{L}\p{N}\s]/gu, '.'), 'gu'))].some((m) => m.index <= at && at < m.index + t.length) && /(?<!\p{L})(?:bài|khúc|phim|truyện|sách|hát)\s+(?:\S+\s+){0,2}$/iu.test(before));
            if (titled || (word[0] !== who[0] && !start) || /^\s+\p{Lu}\p{Ll}/u.test(after) || OTHER_AFTER[who].test(after) || OTHER_BEFORE[who].test(before)) return word;
            if (strict[who] && !OWNER_AFTER.test(after) && !OWNER_BEFORE.test(before)) return word;
            return word[0] === who[0] ? 'sếp' : 'Sếp';
          }),
    )
    .join('');
}
