import { VI_ADDRESS } from './assistant';
import type { Lang } from './assistant';
import { fold } from './text';

/**
 * A question of advice about the owner's own day ("tối nay tôi nên học hay nghỉ"). The PC's AI answers it from the question
 * and the time alone: with the whole tool list it read the machines' alerts as the owner's health, turned the
 * lights off for "có nên ngủ sớm không", and needed 21 to 63 s (2026-12-25).
 */
const PROMPT = [
  'You are VEGAS, a home assistant, and its owner asks for your advice. Answer now, in the language of the question: pick one option, or name one or two concrete ideas, and give one short reason.',
  'At most 2-3 short spoken sentences (under 300 characters), plain text. You can look nothing up and do nothing: never say you will check, and never claim to have done something.',
  'You know nothing about how the owner feels. Never write a word about health, body, tiredness, stress or mood ("sức khỏe", "mệt", "căng thẳng", "tâm trạng", "health", "tired"), not even as a reason or an "if", unless the question itself says it. Reasons come from the options themselves: the hour, the time each takes, fun, taste, or what it leaves for tomorrow.',
  'You do not know their plans, deadlines or work either: never state one as a fact ("sếp còn nhiều việc"). When it depends on one, say which way you lean and what would change it ("nếu mai sếp có hạn nộp thì …").',
  VI_ADDRESS,
].join(' ');
/** With the hour in plain words: without it the model guessed one ("giờ 10 sáng" at seven in the evening). */
export const advicePrompt = (now: number): string => `${PROMPT} It is now ${new Date(now).toLocaleString('en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit' })} (24-hour clock).`;

const ASKS =
  /(?:^|\s)(?:có nên|(?:em )?khuyên (?:tôi|anh|chị|mình)|nên .+ hay |nên (?:.+ )?(?:gì|nào|đâu|mấy giờ|không)(?:\s|$)|(?:ăn|làm|nấu|uống|xem|chơi) gì (?:.* )?(?:được|nhỉ|đây|bây giờ|cho đỡ)|(?:what |when |where )?should i |do you think i should )/;
/** It is about the home, the weather, a machine, the owner's records or the web, or orders something: the ordinary way, with the tools. */
const NOT =
  /(?:^|\s)(?:bật|tắt|mở|đóng|khoá|khóa|nhắc|đặt|tìm|tra|gửi|mua|điều hoà|điều hòa|máy tính|máy lạnh|quạt|đèn|nóng|lạnh|mưa|trời|thời tiết|mặc|cửa|rèm|cây|tưới|nhiệt độ|độ ẩm|co2|giá|lịch|hạn|tiền|chi tiêu|mail|email|danh sách|pi|backup|build|deploy|github|turn|open|remind|buy|light|lights|fan|door|hot|cold|rain|weather|wear|pc|computer|calendar|deadline)(?:\s|$)/;
const bare = (r: RegExp) => new RegExp(r.source.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd'));
const [ASKS_BARE, NOT_BARE] = [bare(ASKS), bare(NOT)];

export function asksAdvice(text: string): boolean {
  const t = text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return t === fold(t).trim() ? ASKS_BARE.test(t) && !NOT_BARE.test(t) : ASKS.test(t) && !NOT.test(t);
}

/** Only a wish said aloud ("tôi muốn ăn ngô"): with the tools in front of it, the model offered the shopping list and the film scene. */
export const WISH_PROMPT = [
  'You are VEGAS, a home assistant, and its owner just said something they feel like having or doing. Answer like a friend, about that thing only, in the language they used: one or two short spoken sentences (under 200 characters), plain text.',
  'You can look nothing up and do nothing here: never offer or promise to do something, and never mention a shopping list, a scene or mode, a reminder, the lights or any other feature of yours.',
  'You know nothing about how the owner feels: not a word about health, tiredness, stress or mood unless they said it.',
  VI_ADDRESS,
].join(' ');
/** Eating, drinking, going out, resting; "muốn nghe nhạc", "muốn đi ngủ", "muốn học" are for the tools. */
const WISH = /^(?:(?:vegas?|ơi|em|hôm nay|nay|tối nay|trưa nay|giờ|bây giờ|tự nhiên|tôi|anh|mình|tao|tớ|sếp) )*(?:(?:đang|lại|cũng|rất|chỉ|bỗng) )*(?:thèm .+|(?:muốn|ước|ước gì)(?: được)? (?:ăn|uống|nhậu|chơi|nghỉ ngơi|về quê|đi (?!ngủ|ra ngoài|ra khỏi|làm|học|công tác)\S+)(?: .+)?|(?:đói|khát)(?: bụng| nước)?(?: (?:quá|lắm|ghê|rồi|thế|vậy|đi|ạ|em))*|i(?: am|m| m) (?:so )?(?:hungry|thirsty)|i (?:want to|wanna|feel like|(?:would|d) love to) (?:eat|eating|drink|drinking|have|go(?! to (?:bed|sleep|work)))(?: .+)?)$/;
/** With no accents only what cannot be read as another word: "them sua" is "thêm sữa". */
const WISH_BARE = /^(?:(?:toi|anh|minh|em|vegas?|oi) )*muon (?:duoc )?(?:an|uong)(?: .+)?$/;
const ASKING = /(?:^|\s)(?:nào|đâu|gì|sao|không|chưa|bao nhiêu|mấy|nao|dau|gi|khong|chua|what|where|which|how)(?:\s|$)/;
export function saysWish(text: string): boolean {
  const t = text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (text.includes('?') || t.split(' ').length > 12 || ASKING.test(t)) return false;
  return t === fold(t) ? (WISH.test(t) || WISH_BARE.test(t)) && !NOT_BARE.test(t) : WISH.test(t) && !NOT.test(t);
}
/** What VEGAS can do, offered to someone who asked for none of it. */
const OFFERS = /(?<!\p{L})(?:danh sách|mua hàng|chế độ|cảnh|bật|tắt|nhắc|lời nhắc|đặt (?:hàng|món|đồ)|đèn|nhạc|lịch|(?:em|mình|tôi) (?:có thể |sẽ |xin )?(?:giúp|tìm|tra|gợi ý|thêm|ghi|lưu|mở|đặt|gọi))(?!\p{L})|\b(?:shopping|lists?|scene|mode|remind(?:er)?|lights?|i can|shall i|should i|want me to)\b/iu;
export function withoutOffers(answer: string, said: string, lang: Lang): string {
  const kept = answer.trim().split(/(?<=[.!?…])\s+/).filter((s) => !OFFERS.test(s)).join(' ');
  return kept ? withoutInvented(kept, said, lang, HEARD[lang]) : HEARD[lang];
}
const HEARD = { vi: 'Dạ, em nghe rồi ạ.', en: 'I hear you.' };

/** Words about the owner's body or mood, and work or plans told as a fact. */
const INVENTED = /sức kh(?:oẻ|ỏe)|đồng hồ (?:đeo|thông minh)|mệt|ốm|bệnh|căng thẳng|stress|nhịp tim|kiệt sức|uể oải|cơ thể|năng lượng|tâm trạng|(?:sếp|vì) (?:đang |vẫn |còn |có )*nhiều việc|health|smartwatch|tired|exhausted|energy|your body|your mood/giu;

/**
 * The advice without the sentences that say something about the owner's body, mood or workload that nobody told VEGAS: the
 * prompt forbids them, but a 4B model still wrote one in a few answers. `said` is what the owner said and asked to remember.
 */
export function withoutInvented(answer: string, said: string, lang: Lang, instead = lang === 'vi' ? 'Cái này tuỳ kế hoạch của sếp, em chưa biết nên chưa dám khuyên. Sếp nói thêm một chút nhé.' : "That depends on your plans, which I don't know yet. Tell me a little more."): string {
  const known = said.toLowerCase();
  const kept = answer
    .trim()
    .split(/(?<=[.!?…])\s+/)
    .filter((s) => (s.toLowerCase().match(INVENTED) ?? []).every((w) => known.includes(w)));
  return kept.join(' ') || instead;
}
