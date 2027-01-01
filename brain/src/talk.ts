import { VI_ADDRESS } from './assistant';
import type { ChatMessage } from './llm';
import { asksMeaning, writesText } from './said';

/**
 * Ordinary conversation with the PC's AI: what is only talk, and what a short follow-up means. With 40 tools and "you are a
 * home assistant" in front of it, the 4B model refused to tell a joke, offered the lights to someone tired, and did not know
 * what "thế còn thứ hai?" was about. Tune with bench/cases-talks.jsonl (brain/tests/talks.test.ts), before and after.
 */

const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';

/** Words speech recognition writes for one that sounds the same, only where the other makes no sense. */
const SOUNDS: [RegExp, string][] = [
  [new RegExp(`(?<=${B}(?:học|làm|ăn|uống|nói|có|là|môn|tiết|cái|việc|lịch) )dì${E}`, 'giu'), 'gì'],
  [new RegExp(`(?<=(?:${B}(?:mấy|nửa)|\\d) )(?:dờ|rờ)${E}`, 'giu'), 'giờ'],
  [new RegExp(`(?<=${B}thời )tiếc${E}`, 'giu'), 'tiết'],
  [new RegExp(`(?<=${B}thứ )hay(?= (?:thì|tới|này|sau|có|học)${E})`, 'giu'), 'hai'],
  [new RegExp(`${B}kẻ(?= (?:chuyện|cho|tôi|một)${E})`, 'giu'), 'kể'],
  [new RegExp(`(?<=${B}(?:chuyện|cái|bài|món) )khắc${E}`, 'giu'), 'khác'],
  [new RegExp(`(?<=mấy giờ rồi) ấy${E}`, 'giu'), ''],
];
const WEATHER = new RegExp(`${B}(?:thời tiết|mưa|nắng|ô|áo mưa|trời)${E}`, 'iu');
/** `before`: what the owner said last; "mai có mua không" is rain only right after the weather. */
export function soundsLike(text: string, before = ''): string {
  const t = SOUNDS.reduce((s, [r, w]) => s.replace(r, w), text.normalize('NFC'));
  return WEATHER.test(before) ? t.replace(new RegExp(`(?<=${B}có )mua(?= không[\\s?.]*$)`, 'iu'), 'mưa') : t;
}

/** An order, or something only the home, the PC, the owner's records or the web can tell: the ordinary way, with the tools. */
const NEEDS = new RegExp(
  `${B}(?:${[
    'bật|tắt|mở|đóng|khoá|khóa|nhắc(?! lại)|hẹn|báo thức|huỷ|hủy|xoá|xóa|thêm (?!t[íị]|chút|vài|một)|ghi|lưu|gửi|tìm|tra|dời|chụp|chạy (?:lại|backup|cảnh)|phát|dừng|tạm dừng',
    'nhớ (?:là|rằng|giúp|hộ|nhé)|quên (?:đi|hết|chuyện)|bản tin|tin tức|giá (?:vàng|xăng|cả)|trang web|google|youtube|tìm kiếm',
    'nóng|lạnh|độ ẩm|nhiệt độ|mấy độ|bao nhiêu độ|co2|không khí|thời tiết|mưa|nắng|trời (?:hôm nay|mai|thế nào|có)|điều hoà|điều hòa|máy lạnh|đèn|quạt|ổ cắm|cửa|rèm|cảm biến|camera|tưới|cây (?:cối|ngoài)|chế độ|cảnh',
    'lịch|thời khoá biểu|thời khóa biểu|môn (?:gì|nào)|học (?:gì|môn|mấy giờ|đến|lúc)|tiết (?:gì|mấy)|mấy (?:giờ|tiết|lớp)|có lớp|cuộc họp|hạn nộp|tới hạn|đến hạn|việc cần làm|việc gì|danh sách|mua sắm|tiêu (?:gì|bao|hết|mất)|chi tiêu|mail|email|tin nhắn|thông báo',
    'nhạc|bài hát|âm lượng|máy tính|pc|màn hình|ổ đĩa|ổ (?:c|e|nào|cứng)|trên máy|dung lượng|ứng dụng|phần mềm|chrome|file|tệp|thư mục|pi|backup|build|deploy|github|server|hệ thống|điện thoại (?:ở|tôi)',
    '(?:mấy|bao nhiêu) giờ|đang ở đâu|ai (?:đang )?ở nhà|đổi (?:\\d|sang)',
  ].join('|')})${E}`,
  'iu',
);
/** "ram khác ổ cứng chỗ nào": knowledge, though it names a part this PC has too. */
const PARTS_OF_A_PC = new RegExp(`${B}(?:ổ cứng|ổ đĩa|ram|máy tính|phần mềm|màn hình|chrome|file|github|server)${E}`, 'iu');
export const needsTools = (text: string): boolean => NEEDS.test(text.normalize('NFC')) && !writesText(text) && !(asksMeaning(text) && PARTS_OF_A_PC.test(text.normalize('NFC')));

const ASKS = new RegExp(`\\?|${B}(?:gì|nào|đâu|sao|bao nhiêu|mấy|bao giờ|không|chưa|ai|à|hả|nhỉ)${E}`, 'iu');
export const asksSomething = (text: string): boolean => ASKS.test(text.normalize('NFC'));

const POINTS = new RegExp(`^(?:à|ừ|ờ|thế|vậy|còn|mà|thôi|không|ý|cái|nó|và|rồi)${E}|${B}(?:cái (?:đó|này|kia|ấy)|cái còn lại|nó|thì sao|ở đó|chỗ (?:đó|nào)|lúc đó|hôm đó)${E}|${B}(?:đủ|(?:có )?(?:cần|nên|đáng) .*)${E} ?không[\\s?.!]*$`, 'iu');
/** Short, and it leans on what was said before ("thế còn mai?", "à 15 phút cơ", "phòng nào vậy", "máy 8 gb đủ không"). */
export function leans(text: string): boolean {
  const t = text.normalize('NFC').trim();
  const words = t.split(/\s+/).length;
  return words <= 4 || (words <= 9 && POINTS.test(t));
}
const POLITE = `(?:(?:à|ờ|ừ|em|vegas|hãy|làm ơn|giúp|hộ|giùm|tôi|anh|mình|ơi|này|thì|bây giờ|giờ)[\\s,]+)*`;
/**
 * An order cut off before its point ("mở cho tôi bài", "nhắc tôi lúc"): the owner paused, or was not heard to the end. The AI
 * made something up ("em đã bật nhạc"); asked back, what comes next completes the sentence (agent.ts `half`).
 */
const CUT = new RegExp(
  `^${POLITE}(?:mở|bật|tắt|phát|nhắc|hẹn|đặt|tìm|thêm|xoá|xóa|kể|ghi|đọc|dịch|chuyển)${E}(?:.*[\\s,])?(bài|bài hát|bản|lúc|vào|vào lúc|của|là|thì|để|tên|tên là|(?<!(?:giúp|hộ|giùm|dùm)\\s)với|(?<!(?:tôi|mình|anh|em|mẹ|bố|nhà|đi)\\s)về|trong|ở|(?<!(?:giúp|hộ|giùm|dùm|cho)\\s)cái|(?<!(?:đón|đưa|chở|cho|với|của|tắm|dạy|gọi|thăm|trông|chăm|ru|bế)\\s)con|các|những|và|hoặc|vì|nếu|khi|từ)[\\s.,…]*$`,
  'iu',
);
export function cutOff(text: string): string | null {
  const last = CUT.exec(text.normalize('NFC').trim())?.[1]?.toLowerCase();
  if (!last || text.trim().split(/\s+/).length > 14) return null;
  if (/^(?:bài|bản)/.test(last)) return 'Bài gì ạ, sếp?';
  return /^(?:lúc|vào|khi)/.test(last) ? 'Lúc nào ạ, sếp?' : 'Em chưa nghe hết câu, sếp nói nốt giúp em nhé.';
}

/** What a voice assistant is often asked and VEGAS has no way to do: said at once. The 4B model played along ("ly trân châu nhé"). */
const CANNOT: [RegExp, string][] = [
  [new RegExp(`${B}(?:mấy|bao nhiêu)${E}.*âm lịch|âm lịch.*${B}(?:mấy|bao nhiêu)${E}`, 'iu'), 'Em chưa xem được lịch âm ạ.'],
  [new RegExp(`${B}(?:khi nào|khi|lúc nào|lúc|bao giờ|trước khi|đợi) .*${B}(?:về|về nhà|về tới|đến nhà|tới nhà|ra khỏi nhà|ra ngoài|rời nhà)${E}.*${B}nhắc${E}|^${POLITE}(?:nhắc|bật|tắt|mở|đóng)${E}(?!.*${B}(?:bài|nhạc)${E}).*${B}(?:khi|lúc|trước khi) (?:(?:nào|tôi|anh|mình) )*(?:đi )?(?:về|về nhà|về tới nhà|đến nhà|tới nhà|ra khỏi nhà|ra ngoài|rời nhà)[\\s.!]*$`, 'iu'), 'Em chưa làm theo lúc sếp về hay ra khỏi nhà được ạ. Sếp cho em giờ thì em nhắc.'],
  [new RegExp(`^${POLITE}(?:nấu|quét|lau|rửa|giặt|gấp|ủi|phơi|dọn (?:nhà|phòng|bàn|giường|bếp)|pha (?:trà|cà phê))${E}(?!.*${B}(?:chưa|xong|không|gì|nào|sao|bao|mấy|cách)${E}).*${B}(?:đi|giúp|hộ|giùm|dùm|cho (?:tôi|anh|mình|sếp)|nhé|em)${E}`, 'iu'), 'Em không có tay chân nên chưa làm việc nhà được ạ. Sếp muốn thì em nhắc sếp làm.'],
  [new RegExp(`^(?!(?:tôi|anh|mình)${E})${POLITE}(?:(?:giặt|sấy|phơi|rửa|nấu|lau|quét|dọn|hút bụi)${E}.*|(?:cơm|canh|đồ|quần áo|bát|máy giặt)${E}.*${B}(?:chín|xong|khô|sạch) )chưa${E}`, 'iu'), 'Em không biết ạ, việc đó em không theo dõi được, sếp xem giúp em nhé.'],
  // not "tôi vừa chuyển khoản 2 triệu", which is written down as spent; "chuyển tiền kiểu gì" asks
  [new RegExp(`^(?!(?:tôi|anh|mình)${E})(?!.*${B}(?:rồi|xong|hết|mất|chưa|gì|nào|sao|không|cách|bao nhiêu)${E})${POLITE}(?:(?:chuyển|ck|bắn) (?:khoản|tiền)|chuyển cho .*(?:đồng|nghìn|ngàn|triệu|\\dk)|rút tiền|nạp (?:tiền|thẻ|điện thoại)(?!.*(?:\\d|chục|trăm|nghìn|ngàn|triệu)(?!.*${B}(?:đi|giúp|hộ|giùm|dùm|cho|em)${E}))|(?:thanh toán|trả|đóng)${E}.*${B}(?:tiền|hoá đơn|hóa đơn|học phí)${E}.*${B}(?:đi|giúp|hộ|giùm|dùm|cho (?:tôi|anh|mình|sếp)|em)${E})`, 'iu'), 'Em không chuyển tiền hay thanh toán được ạ, sếp tự làm giúp em nhé. Trả xong thì sếp bảo em ghi vào chi tiêu nhé.'],
  [new RegExp(`(?:số dư|${B}(?:tài khoản|thẻ|ví)(?! (?:nhớ|dụ|sinh viên))${E}.*)${B}còn (?:bao nhiêu|mấy|tiền)|${B}(?:còn|có) bao nhiêu(?: tiền)? (?:ở |trong )(?:tài khoản|thẻ|ví|ngân hàng)${E}`, 'iu'), 'Em không xem được tài khoản hay ví của sếp ạ, sếp mở ứng dụng ngân hàng xem giúp em nhé.'],
  [new RegExp(`^${POLITE}in${E}(?=.*${B}(?:file|tệp|tài liệu|bản|trang|bài|báo cáo|ảnh|ra giấy)${E})(?!.*${B}(?:gì|nào|sao|cách|chưa|không)${E})`, 'iu'), 'Em chưa in được ạ, sếp bấm in trên máy tính giúp em nhé.'],
  [new RegExp(`${B}nhắc${E}.*${B}(?:nếu|khi|lúc)(?: nào)? (?:trời )?(?:mưa|nắng|tạnh|lạnh|nóng)${E}|^${POLITE}(?:nếu|khi) (?:trời )?(?:mưa|nắng|lạnh|nóng)${E}.*${B}nhắc${E}`, 'iu'), 'Em chưa nhắc theo thời tiết được ạ. Sếp nói giờ thì em nhắc đúng giờ đó.'],
  [new RegExp(`^${POLITE}(?:(?:em|vegas) )?nói (?:to|nhỏ|bé|lớn|khẽ)(?: (?:lên|thôi|xuống|hơn|lại|chút|một|tí|đi|nhé|em))*[\\s.!]*$`, 'iu'), 'Giọng em theo âm lượng máy tính ạ, sếp nói "tăng âm lượng" hay "giảm âm lượng" nhé.'],
  [new RegExp(`^(?:(?:em|vegas|ơi|wifi|mạng|internet|nhà|đang|bị|có|hôm nay|sao) )*(?:mạng|wifi|internet|mất mạng|rớt mạng)(?: (?:nhà|đang|bị|có|hôm nay|sao))* ?(?:chậm|nhanh|lag|yếu|mất|rớt|ổn)? ?(?:không|à|hả|thế|vậy|nhỉ|quá|rồi)+[\\s?.!]*$`, 'iu'), 'Em chưa đo được tốc độ mạng ạ. Sếp vẫn nghe được em thì mạng trong nhà còn chạy.'],
  [new RegExp(`^(?:khi nào|bao giờ) (?:máy tính|laptop|pc) (?:mới )?(?:bật|mở|chạy|lên)`, 'iu'), 'Em không biết ạ, sếp bật máy lên là em thấy ngay.'],
  [new RegExp(`^${POLITE}(?:đăng|up|post)${E}.*${B}(?:facebook|fb|face|instagram|insta|tiktok|zalo|story|mạng|lên)${E}`, 'iu'), 'Em chưa đăng bài hay ảnh lên mạng được ạ, sếp tự đăng giúp em nhé.'],
  [new RegExp(`^${POLITE}(?:đặt|order|gọi)${E}.*${B}(?:đồ ăn|trà sữa|cà phê|cafe|cốc|ly|suất|cơm|pizza|gà rán|xe ôm|taxi|grab|vé|ship)${E}`, 'iu'), 'Em chưa đặt hàng hay gọi xe được ạ. Sếp muốn thì em mở trang đặt trên máy tính cho sếp.'],
  [new RegExp(`^${POLITE}gọi (?:điện|video|zalo)${E}|^${POLITE}gọi cho (?!(?:tôi|anh|mình)${E})`, 'iu'), 'Em chưa gọi điện được, sếp gọi giúp em nhé.'],
  [new RegExp(`^${POLITE}(?:gửi (?:tin|tin nhắn|zalo|messenger)${E}|nhắn (?!(?:tin |zalo |cho )*(?:tôi|anh|mình|lại|nhủ)${E}))`, 'iu'), 'Em chưa gửi tin nhắn được, sếp tự gửi giúp em nhé.'],
];
/** Words of songs and poems, that nobody says to a machine to have something done ("đừng tắt nắng trong tim em"). */
const LYRICAL = new RegExp(`${B}(?:trong tim|trái tim|con tim|tim (?:anh|em)|lòng (?:anh|em|ta|này|buồn|đau)|đôi ta|đôi mình|người tình|cuộc tình|tình (?:ta|mình|đầu|yêu)|(?:anh|em) (?:vẫn |mãi |còn |đã )*(?:chờ|đợi|yêu|thương|xa|về đâu)|(?:chờ|đợi|nhớ|yêu|thương) (?:anh|em)|(?:buồn|vắng) tênh|ngàn (?:năm|thu)|phai|lệ rơi|hoàng hôn)${E}`, 'iu');
export const lyrical = (text: string): boolean => LYRICAL.test(text.normalize('NFC')) && text.trim().split(/\s+/).length >= 6;

/** Something only the owner can have told it: where they put a thing, the birthday, name or number of someone of theirs. */
const OWN_FACT = [
  new RegExp(`(?<![\\p{L}])(?:tôi|mình|anh|sếp) (?:đã |vừa |hay |thường )?(?:để|cất|bỏ quên|bỏ|quên|giấu|đặt) (.+?) (?:ở |chỗ |ở chỗ )?(?:đâu|nào)${E}`, 'iu'),
  new RegExp(`^${POLITE}(điểm (?!chuẩn).*${B}(?:tôi|mình)${E}.*?)(?:được |là |có )*(?:mấy|bao nhiêu|thế nào|chưa)${E}`, 'iu'),
  new RegExp(`^${POLITE}((?!.*${B}(?:điện thoại|máy tính|file|tệp|ảnh|thư mục|bài|email|mail)${E}).+ (?:của|nhà) tôi) (?:(?:đang|để|ở|nằm|mất|biến) )*đâu${E}`, 'iu'),
  new RegExp(`^${POLITE}(?:có biết |biết )?((?:sinh nhật|số điện thoại|tên|địa chỉ|biển số|mật khẩu|mã pin).*(?:tôi|mình)${E}.*?)(?:là |vào |ngày )*(?:gì|bao nhiêu|mấy|ngày nào|hôm nào|khi nào|ở đâu)${E}`, 'iu'),
];
/** The words of that thing; null when the question is another. With none of them ever said, the 4B model made a place up. */
export function ownFact(text: string): string[] | null {
  const m = OWN_FACT.map((r) => r.exec(text.normalize('NFC').trim())?.[1]).find(Boolean);
  return m ? wordsOf(m).filter((w) => !/^(?:tôi|mình|anh|nhà|cái|con|chiếc|tên|ngày)$/.test(w)) : null;
}
export const cannotDo = (text: string): string | null => CANNOT.find(([r]) => r.test(text.normalize('NFC').trim()))?.[1] ?? null;

/** The owner takes back what they just said, so the new order replaces the old one. */
export const replaces = (text: string): boolean => new RegExp(`${B}(?:đổi|nhầm|cơ|sửa|dời|lùi|không phải|chuyển (?:thành|sang))${E}`, 'iu').test(text.normalize('NFC'));

/** The owner's own words say on or off ("bật lại đi", "thôi tắt đi"). */
export const switches = (text: string, on: boolean): boolean => new RegExp(`${B}${on ? '(?:bật|mở)' : '(?:tắt|đóng)'}${E}`, 'iu').test(text.normalize('NFC'));

export const RESTATE_PROMPT = `You get what was said to the home assistant VEGAS and the owner's last sentence. Write on one line: that sentence in full, then " | ", then DO or TALK. Never answer it.
In full: a short follow-up asks or orders the same as the owner's sentence before it, with one part changed: write that whole sentence again with the new part. Say what "cái đó", "nó" stand for. Fix a word misheard for one that sounds like it (dì = gì, dờ = giờ, tiếc = tiết, mua = mưa). A complete sentence is copied.
DO: an order, or a question that needs data: the home, weather, timetable, calendar, deadlines, reminders, timers, lists, spending, mail, music, the PC. TALK: anything else: chat, feelings, opinions, stories, texts to write, knowledge, or what was said before.`;
const SHOTS: [string, string, string][] = [
  ['Owner: hôm nay tôi tiêu bao nhiêu\nVEGAS: Hôm nay sếp tiêu 85.000 đồng.', 'thế hôm qua?', 'hôm qua tôi tiêu bao nhiêu | DO'],
  ['Owner: đặt báo thức 6 giờ sáng mai\nVEGAS: Được, 06:00 mai em sẽ gọi.', 'à 7 giờ cơ', 'đặt báo thức 7 giờ sáng mai | DO'],
  ['Owner: chủ nhật trời có nắng không\nVEGAS: Chủ nhật có nắng.', 'thế còn thứ bẩy', 'thứ bảy trời có nắng không | DO'],
  ['Owner: tôi thích màu xanh hơn màu đỏ\nVEGAS: Màu xanh dịu mắt đấy sếp.', 'cái kia không đẹp à', 'màu đỏ không đẹp à | TALK'],
];
export function restateMessages(turns: { user: string; answer: string }[], text: string): ChatMessage[] {
  const ask = (before: string, last: string): ChatMessage => ({ role: 'user', content: `${before}\n\nLast: ${last}` });
  return [
    { role: 'system', content: RESTATE_PROMPT },
    ...SHOTS.flatMap(([before, last, full]): ChatMessage[] => [ask(before, last), { role: 'assistant', content: full }]),
    ask(turns.map((t) => `Owner: ${t.user}\nVEGAS: ${t.answer}`).join('\n'), text),
  ];
}
export function restated(answer: string): { full: string; talk: boolean } | null {
  const m = /^(.{1,200}?)\s*\|\s*(DO|TALK)\b/.exec(answer.trim());
  return m && { full: m[1]!.trim(), talk: m[2] === 'TALK' };
}

/**
 * A sentence without the wake word right after an answer: said to VEGAS, or to someone in the room or on the phone? The PC's
 * AI says it. Measured with qwen3.5:4b on bench/cases-follow.jsonl (`tests/follow.test.ts`).
 */
const FOLLOW_PROMPT = `VEGAS, a home assistant, just answered its owner. Then one more sentence was heard. Is it said to some other person? Answer OTHER or VEGAS, one word.
VEGAS: anything the owner may say back to an assistant: the next question, a wish, a thank you, praise, a complaint, how they feel, what they like, a short word about the answer, a question about VEGAS itself.
OTHER: only when the words show another listener: they say mày, tao, mẹ, bố, con, bác, cháu, chị, anh, thầy or a name to someone; a phone call; an errand or an offer for a person; talk about "nó" that has nothing to do with the answer.
When not sure: VEGAS.
"Bún bò ạ." → "món khác đi" VEGAS
"Bún bò ạ." → "ngon thế" VEGAS
"Bún bò ạ." → "ừ thế mày ăn chưa" OTHER
"Sếp ngủ sớm đi ạ." → "vẫn chưa buồn ngủ" VEGAS
"Sếp ngủ sớm đi ạ." → "tôi còn bài tập" VEGAS
"Sếp ngủ sớm đi ạ." → "ờ chị để đấy tí em lấy" OTHER
"Mai nắng ạ." → "thế ngày kia" VEGAS
"Mai nắng ạ." → "lạ nhỉ" VEGAS
"Mai nắng ạ." → "nó đang bị làm sao ấy nhở" OTHER
"Mai nắng ạ." → "tí nữa bố về đấy" OTHER
"Em là VEGAS ạ." → "em có thích nhạc không" VEGAS`;
export const followMessages = (answer: string, text: string): ChatMessage[] => [
  { role: 'system', content: FOLLOW_PROMPT },
  { role: 'user', content: `"${answer.slice(0, 200)}" → "${text}"` },
];

const TALK = [
  'You are VEGAS, the assistant who lives in the owner\'s home, and this is ordinary conversation. Answer the owner\'s last sentence as a warm, quick-witted friend would, in their language: about exactly what they just said, using what was said before.',
  'At most 2-3 short spoken sentences (under 300 characters), plain text, no list.',
  'Asked for a joke, a story, a name, a wish, an idea or an opinion: give a real one at once. Asked to choose: pick one and say why. Asked to change a text (shorter, funnier): write the text again, changed.',
  'What the owner told you in this conversation (what they like, where they put something, their plans, their options) you remember: use it when they ask. When they tell you such a thing, answer it in a few words. If they ask about something of theirs that was never said, say you do not know.',
  'Here you can look up nothing and do nothing: never offer or claim to switch, open, play, check, remind or save anything, and do not mention your features. You are a machine, and say so when asked; the owner built you with their own hands, as their home project.',
  'Never make up something about the owner, their home, people or pets: what nobody told you, you do not know. Use only words of their language.',
  'Lines of a song, or words not meant for you, get four or five words back, nothing more.',
  'Asked for a text (a message, a letter, a wish, a translation): write the finished text itself, ready to send. Asked to change it (politer, more casual, with a reason): write the whole text again that way, in its own language. "viết tin nhắn xin nghỉ học cho thầy" → "Thưa thầy, em xin phép nghỉ buổi học hôm nay ạ. Em cảm ơn thầy."',
  'Examples. "vợ tôi đi đâu rồi" → "Em không biết ạ, sếp chưa nói với em." · "chiều nay không có em, đường phố bỗng dài thêm" → "Nghe như lời bài hát ạ." · "là ủi hộ tôi cái áo" → "Em chưa làm được việc đó ạ."',
  VI_ADDRESS,
].join(' ');
/** A joke, a story or a poem: another one each time. A fact is not: with more chance in it the 4B model made up octopuses that travel in time. */
export const wantsNew = (text: string): boolean => new RegExp(`${B}(?:chuyện|đùa|cười|thơ|câu đố|hài)${E}`, 'iu').test(text.normalize('NFC'));
export const talkPrompt = (now: number): string => `${TALK} It is now ${new Date(now).toLocaleString('en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit' })} (24-hour clock).`;
const MEASURE = /\d+(?:[.,:]\d+)?\s*(?:°|độ|%|ppm|giờ|h(?!\p{L})|đồng|nghìn|triệu)|\d{1,2}:\d{2}/giu;
/** It was no talk after all: the answer needs to look something up, or gives a reading, an hour or a sum nobody said. */
export const lacksData = (answer: string, said: string): boolean =>
  (answer.match(MEASURE) ?? []).some((m) => !said.includes(/\d+(?:[.,:]\d+)?/.exec(m)![0])) || /không có (?:thông tin|dữ liệu)|chưa có (?:thông tin|dữ liệu)|để em (?:kiểm tra|xem lại|tìm|tra)/iu.test(answer);

const RECALLS = /(?:em (?:vẫn |còn )?nhớ|(?:sếp|lúc nãy|hôm trước|lần trước)[^.!?]* (?:từng|đã) (?:nói|kể|bảo|nhắc)|sếp (?:rất |hay |vốn )?thích)/iu;
const SMALL = new Set('em sếp nhớ là rằng đã từng nói kể bảo nhắc hay rất thích đấy nhé ạ à đúng không rồi vẫn còn lắm mà thì của và có được cho một như'.split(' '));
const wordsOf = (s: string) => (s.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !SMALL.has(w));
/** Without what the AI "remembers" about the owner that was not said in this conversation ("em nhớ sếp thích phim hành động"). */
export function withoutFalseMemories(answer: string, said: string): string {
  const known = new Set(wordsOf(said));
  return answer
    .trim()
    .split(/(?<=[.!?…])\s+/)
    .filter((s) => {
      const words = wordsOf(s);
      return !RECALLS.test(s) || words.filter((w) => known.has(w)).length * 2 >= words.length;
    })
    .join(' ');
}
