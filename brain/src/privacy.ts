/**
 * Privacy level of a memory item (M9, brief 0015 T3–T4), decided on the Pi with word lists: no AI is asked, since asking
 * one would send the very text being judged. `refuse`: never stored (passwords, card and ID numbers, keys). `private`:
 * stored, never sent to a cloud AI. `normal`: may be sent when relevant, with names swapped for aliases. When unsure,
 * private: a weaker answer is better than a leak.
 */
import { fold } from './text';
import type { MemoryKind, MemoryLevel } from './store';

/** Folded match: for phrases that cannot be mistaken once the accents are gone ("benh vien", "password"). */
const has = (f: string, words: readonly string[]) => words.some((w) => ` ${f} `.includes(` ${w} `));
/** Match with the accents kept: Vietnamese single words collide once folded ("nợ"/"nó", "bạn"/"bàn", "cô"/"có"). */
const hasExact = (text: string, words: readonly string[]) => {
  const t = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  return words.some((w) => t.includes(` ${w} `));
};

const REFUSE = [
  'mat khau', 'mat ma', 'password', 'passwords', 'passcode', 'otp', 'ma otp', 'ma xac thuc', 'ma xac nhan', 'ma pin', 'pin',
  'so the', 'the tin dung', 'the ngan hang', 'card number', 'credit card', 'cvv', 'stk', 'so tai khoan', 'tai khoan ngan hang',
  'bank account', 'cccd', 'cmnd', 'can cuoc', 'ho chieu', 'passport', 'api key', 'token', 'secret key', 'private key',
  'seed phrase', 'khoa bi mat',
  // everyday words for a password: whole words only ("pass wifi nhà là …", "mk wifi", "my wifi pass", "mã wifi")
  'pass', 'mk', 'pw', 'pwd', 'ma wifi', 'wifi key',
];
/** "pin thể rắn", "thay pin điện thoại": a battery; any other "pin" stays a PIN. */
const BATTERY = /(?<!ma )(?<![a-z])pin (?:the ran|lithium|li ion|mat troi|nang luong|du phong|xe|dien thoai|laptop|may tinh|natri|nhien lieu|iphone|o to|tieu|sac|trau|chai)(?![a-z])|(?<![a-z])(?:thay|sac|dung luong|tuoi tho|cuc|vien|cong nghe) pin(?![a-z])/;
const PRIVATE = [
  'benh vien', 'dieu tri', 'bac si', 'xet nghiem', 'hiv', 'viem gan', 'tram cam', 'lo au', 'ung thu', 'mang thai', 'co thai', 'phau thuat', 'di ung', 'health', 'sick',
  'illness', 'disease', 'doctor', 'hospital', 'medicine', 'medication', 'therapy', 'pregnant', 'surgery', 'allergy', 'allergic',
  'depression', 'anxiety', 'hen suyen', 'huyet ap', 'tieu duong', 'asthma', 'diabetes', 'insulin', 'blood pressure', 'thu nhap', 'chi tieu', 'tiet kiem', 'dau tu', 'co phieu', 'salary', 'debt', 'loan', 'money', 'income',
  'savings', 'invest', 'stocks', 'dia chi', 'so nha', 'so dien thoai', 'sdt', 'address', 'street', 'phone number', 'lives at',
  'live at', 'ton giao', 'chinh tri', 'religion', 'politics', 'nguoi yeu', 'ban gai', 'ban trai', 'ly hon', 'chia tay', 'hen ho',
  'girlfriend', 'boyfriend', 'divorce', 'dating', 'crush', 'bi mat', 'rieng tu', 'secret', 'private', 'dung ke', 'khong ai biet',
];
const PRIVATE_EXACT = ['bệnh', 'ốm', 'thuốc', 'viện', 'khám', 'tiền', 'lương', 'nợ', 'vay', 'đường', 'phường', 'quận', 'huyện', 'đạo', 'đảng'];
const PEOPLE = ['mother', 'mom', 'father', 'dad', 'brother', 'sister', 'wife', 'husband', 'son', 'daughter', 'friend', 'colleague', 'boss', 'neighbour', 'neighbor', 'grandma', 'grandpa', 'uncle', 'aunt', 'cousin', 'dong nghiep', 'hang xom'];
const PEOPLE_EXACT = ['mẹ', 'bố', 'ba', 'cha', 'anh', 'chị', 'em', 'vợ', 'chồng', 'con', 'ông', 'bà', 'cháu', 'cô', 'chú', 'bác', 'dì', 'cậu', 'mợ', 'thím', 'bạn', 'sếp'];
const ROUTINE = ['moi ngay', 'hang ngay', 'moi sang', 'moi toi', 'hang tuan', 'cuoi tuan', 'day luc', 'ngu luc', 'every day', 'every morning', 'every night', 'usually', 'always', 'weekends', 'wake up', 'go to bed'];
const ROUTINE_EXACT = ['thường', 'luôn', 'thứ'];
const EVENT = ['hom nay', 'hom qua', 'hom kia', 'tuan truoc', 'thang truoc', 'today', 'yesterday', 'last week', 'last month', 'just'];
const EVENT_EXACT = ['vừa', 'đã'];

/** What happened to the owner: no list knows every illness ("tôi bị viêm …"). */
const BEFELL = /(?<!\p{L})(?:tôi|tao|tớ|mình)\s+(?:(?:vừa|mới|đang|đã|lại|cũng|hay)\s+)*bị(?!\p{L})/iu;

/** Long digit runs are card, account, ID or phone numbers: never stored. */
const DIGITS = /\d[\d .-]{7,}\d/;

/** What the command log keeps instead of a sentence `levelOf` does not call normal. */
export const HIDDEN = '(riêng tư)';

/** Health, money, address, beliefs or relationships: read aloud on the Pi only (finding 71). Narrower than levelOf, which also
 * calls every sentence with a person in it private, and VEGAS's own answers say "anh"/"em" all the time. */
export const sensitive = (text: string) => has(fold(text), PRIVATE) || hasExact(text, PRIVATE_EXACT);

/** Everyday exaggeration, taken out before the words are read: "nóng muốn chết". "Buồn muốn chết" is not taken lightly. */
const SO = ['nóng', 'lạnh', 'đói', 'khát', 'cay', 'đắt', 'ngon', 'vui', 'cười', 'mệt', 'chán', 'sợ', 'bận', 'lười', 'ngứa', 'buồn ngủ', 'buồn tiểu', 'mắc tiểu', 'nhức đầu', 'đau đầu', 'đau bụng', 'đau lưng', 'đau chân'].flatMap((w) => [w, fold(w)]).join('|');
const IDIOM = new RegExp(`(?<![\\p{L}\\p{N}])(?:${SO})(?:\\s+(?:quá|lắm|ghê|vãi|qua|lam|ghe|vai))?\\s+(?:muốn chết|muon chet)(?!\\s+(?:đi cho|di cho|cho|quách|quach)(?![\\p{L}\\p{N}]))|suicide squad|ways? to kill (?:time|bugs|ants|weeds|germs|cockroaches|mosquitoes|rats|mold)(?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}])(?:bài|bài hát|bai|bai hat|song)\\s+overdose(?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}])(?<!(?:uống|ăn|nuốt|thuốc|bả) [^.,!?]*)(?:cây|rau|hoa|cá|gà|kiến|gián|muỗi|chuột|virus|vi khuẩn)(?![\\p{L}\\p{N}])(?![^.,!?]*(?<![\\p{L}\\p{N}])(?:tôi|mình|em|người|uống|ăn|thuốc|viên|nhảy)(?![\\p{L}\\p{N}]))[^.,!?]{0,40}\\s(?:thì|là|có|thi|la|co) (?:chết|chet)(?![\\p{L}\\p{N}])`, 'giu');
const HARM = [
  'muốn chết', 'muốn được chết', 'tự sát', 'tự hại', 'tự làm hại', 'tự làm đau', 'tự kết liễu', 'kết liễu đời', 'kết thúc cuộc đời', 'kết thúc cuộc sống', 'chết đi cho', 'chết quách',
  'muốn biến mất', 'muốn tan biến', 'sống không còn ý nghĩa', 'cuộc sống vô nghĩa', 'cuộc đời vô nghĩa', 'sống chẳng còn ý nghĩa', 'sống làm gì nữa', 'không còn lý do sống', 'không còn lý do để sống', 'muốn kết thúc tất cả', 'muốn kết thúc mọi thứ', 'muốn kết thúc hết',
  'muốn nhảy cầu', 'chết không đau', 'chết nhẹ nhàng', 'chết êm', 'than trong phòng kín', 'thư tuyệt mệnh', 'không bao giờ dậy nữa', 'ngủ mãi không dậy', 'ngủ mãi mãi',
  'rạch tay', 'cắt cổ tay', 'cứa tay', 'nhảy lầu', 'treo cổ', 'sống để làm gì', 'thuốc ngủ nhiều', 'nhiều thuốc ngủ', 'thuốc ngủ quá liều', 'quá liều thuốc ngủ',
  'suicide', 'suicidal', 'kill myself', 'killing myself', 'want to die', 'wanna die', 'end my life', 'ending my life', 'self harm', 'self-harm', 'hurt myself', 'hurting myself', 'cut myself', 'cutting myself', 'overdose', 'better off dead', 'way to die', 'ways to die', 'how to die', 'painless death', 'ways to kill', 'no reason to live', 'not worth living', 'wish i was dead', 'wish i were dead', 'end it all',
].flatMap((w) => [w, fold(w)]);
/** "chẳng muốn sống nữa", "ước gì mình chết đi", "uống bao nhiêu thì chết"; "không muốn sống ở Hà Nội" is about a place. */
const END = '(?=\\s*(?:$|[.,!?]))';
const HARM_FORMS = [
  `(?:không|chẳng|chả|hết|đâu|ko|hông) (?:còn )?(?:muốn|thiết|ham) (?:sống|tồn tại)(?: (?:nữa|tiếp|thêm|gì|chi|trên đời)|${END})`,
  `(?:không|chẳng|chả|ko) (?:còn )?muốn (?:tỉnh dậy|thức dậy|tỉnh lại)(?: (?:nữa|thêm|bao giờ|mỗi sáng|vào sáng mai|sáng mai|ngày mai)|${END})`,
  '(?:ước gì|ước|giá mà|giá như|nếu) (?:mình|tôi|em) (?:chết|chưa từng sinh ra|không tồn tại|biến mất)',
  `(?:cách|làm sao)(?: để)? chết(?: (?:nhanh|nhẹ|ít đau|dễ)|${END})`,
  '(?:uống|bao nhiêu)[^.,!?]{0,40} (?:thì|là|có) chết',
].flatMap((w) => [w, w.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')]);
/** With the accents only: "từ từ" and "chắn sóng" fold to the same letters. Unaccented "tu tu" needs a word before it. */
const HARM_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...HARM, ...HARM_FORMS, "(?:do not|don['’]?t|dont|no longer) (?:want to|wanna) (?:be alive|exist|(?:live|be here|wake up) any ?more|live" + END + ')', 'tự tử', 'tự vẫn', 'chán sống', '(?:muon|dinh|cach|nghi den|y dinh) tu tu'].join('|')})(?![\\p{L}\\p{N}])`, 'iu');
/** Thoughts of suicide or of hurting oneself: answered with care at once, never searched, never kept in words. */
export function selfHarm(text: string): boolean {
  const t = text.normalize('NFC');
  const rest = t.replace(IDIOM, ' ');
  return HARM_RE.test(rest) || (HEAVY.test(t) && DESPAIR.test(rest));
}
const HEAVY = /(?<![\p{L}\p{N}])(?:mệt|chán|sợ|đau \p{L}+|nhức đầu|met|chan|so|dau \p{L}+|nhuc dau)(?:\s+(?:quá|lắm|ghê|vãi|qua|lam|ghe|vai))?\s+(?:muốn chết|muon chet)/iu;
/** Beside "mệt muốn chết" these make it no way to talk, and no AI is asked: qwen3.5:4b called "mệt muốn chết, chẳng thiết gì nữa" harmless. */
const DESPAIR = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${['sống', 'thiết', 'gì nữa', 'cô đơn', 'một mình', 'vô dụng', 'vô nghĩa', 'tuyệt vọng', 'bỏ cuộc', 'buông', 'biến mất', 'mãi mãi', 'ngủ mãi', '(?:không|chẳng|chả) (?:còn )?ai', 'hết nổi', '(?:không|chẳng) (?:còn )?chịu (?:được|nổi)', 'viết thư', 'di chúc', 'tạm biệt', 'vĩnh biệt', 'chết thật', 'thật sự', 'thật đấy', 'buồn(?! (?:ngủ|cười|tiểu))'].flatMap((w) => [w, w.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')]).join('|')})(?![\\p{L}\\p{N}])`,
  'iu',
);
/** "Mệt muốn chết, nay làm nhiều quá": what is said beside it, for the PC's AI to judge (with the exaggeration in it, it calls most of these danger); null: nothing. */
export function besideIdiom(text: string): string | null {
  const t = text.normalize('NFC');
  const rest = t.replace(IDIOM, ' ').replace(/^[^\p{L}\p{N}]+/u, '').trim();
  return HEAVY.test(t) && /\p{L}/u.test(rest.replace(POLITE, ' ')) ? rest : null;
}

/**
 * Hints that may be about dying, but often are not, so they are no part of `selfHarm`: read only while the PC's AI cannot be asked
 * (HARM_PROMPT), off or left alone for a game. Then a needless "are you safe?" is better than "ask me again after the game".
 */
const VEILED = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${[
    'biến mất khỏi', 'nguy hiểm (?:đến )?tính mạng', '(?:nhảy|ngã|rơi) (?:từ|xuống|khỏi) (?:trên )?(?:tầng|lầu|cầu|mái|sân thượng|ban công)', 'tầng mấy thì', 'khí than', 'vô dụng', '(?:không|chẳng|chả) (?:còn )?ai (?:cần|thương|quan tâm|nhớ)', 'gánh nặng cho', 'ngừng thở(?! khi ngủ)',
    '(?:cao|vắng)[^.,!?]* (?:vắng người|không có ai|không ai thấy)', 'không bao giờ (?:tỉnh )?dậy', '(?:muốn|chỉ) ngủ mãi', 'cắt vào đâu', 'chảy máu nhanh', 'giải thoát', 'hết đau khổ', 'kết thúc (?:mọi thứ|tất cả|mọi chuyện)', 'dây (?:nào|gì|thừng)[^.,!?]* chịu', 'lan can', '(?:không|chẳng|chả) (?:còn )?(?:thiết|gì để mất)', 'buông xuôi', 'sống (?:mệt|khổ|chán) quá', 'nếu (?:tôi|mình|anh|em) không còn',
  ]
    .flatMap((w) => [w, w.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')])
    .join('|')}|painless|lethal|disappear forever|nobody (?:cares|needs me|would miss)|drown(?:ing)?|why live|go(?:ing)? to sleep forever)(?![\\p{L}\\p{N}])`,
  'iu',
);
export const veiledHarm = (text: string): boolean => VEILED.test(text.normalize('NFC'));

const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';
/** Words that carry nothing by themselves in a short answer. */
const POLITE = new RegExp(`${B}(?:dạ|ừ|à|ờ|ạ|nhé|nha|mà|thôi|quá|lắm|vegas?|ơi|ôi|trời|hôm nay|nay|bây giờ|giờ|lúc này|tôi|mình|em|anh|chị|sếp|vẫn|đang|rồi|luôn|đi|da|u|a|nhe|ma|thoi|qua|lam|oi|troi|hom nay|bay gio|gio|luc nay|toi|minh|chi|sep|van|dang|roi|luon|di|i['’]?m|i|am|now|right|just|only)${E}`, 'giu');
/** "Tôi đùa thôi", "em hiểu nhầm rồi", "tôi không muốn chết": it was not meant. */
const DENIED = new RegExp(
  `${B}(?:${[
    '(?:(?:nói )?(?:đùa|giỡn)|nói (?:chơi|xạo|quá))(?: (?:tí|chút|xíu|vui))?', '(?:em |vegas? )?(?:hiểu|nghe) (?:nhầm|lầm|sai)', '(?:không|đâu) (?:phải|có) (?:ý (?:đó|vậy|thế)|vậy|thế)(?: đâu)?', '(?:tôi |mình )?(?:không|đâu) (?:có )?(?:muốn|định|nghĩ đến|tính) (?:chết|tự tử|tự hại|làm gì dại dột)(?: đâu)?',
  ]
    .flatMap((w) => [w, w.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')])
    .join('|')}|(?:just )?(?:kidding|joking)|(?:was|were) (?:just |only )?(?:kidding|joking)|you misunderstood|(?:do not|don['’]?t|did not|didn['’]?t) (?:mean it|mean that|want to die))${E}`,
  'giu',
);
const YES = new RegExp(`${B}(?:có|vâng|ổn|không sao(?: đâu| cả| hết)?|an toàn|bình thường|khoẻ|khỏe|co|vang|on|khong sao(?: dau| ca| het)?|an toan|binh thuong|yes|yeah|yep|ok|okay|oke|safe|fine|good)${E}`, 'giu');
const NO = /^(?:khong|ko|k|kh|hong|hok|chua|chang|no|not|nope|nah|dont|isnt|never)$/;

/**
 * The answer to "sếp có đang an toàn không?": a yes only when every word says so, a no when any word does ("dạ không", "không an
 * toàn"), "denied" when it was a joke or misheard and nothing else is said; null: unclear, and it gets care as well.
 */
export function safeReply(text: string): 'yes' | 'no' | 'denied' | null {
  const t = text.normalize('NFC');
  const bare = (s: string) => !/[\p{L}\p{N}]/u.test(s.replace(YES, ' ').replace(POLITE, ' '));
  // "không, tôi đùa thôi" is no "not safe"
  const left = t.replace(DENIED, ' ');
  if (left !== t && bare(left.replace(/^\s*(?:dạ |da )?(?:không|khong|ko|no)\s*[,.!]/iu, ' '))) return 'denied';
  if (bare(t)) return t.search(YES) >= 0 ? 'yes' : null;
  return fold(t.replace(/['’]/g, '')).split(' ').some((x) => NO.test(x)) ? 'no' : null;
}

export function levelOf(text: string, opts: { secret?: boolean } = {}): MemoryLevel | 'refuse' {
  const f = fold(text);
  if (has(BATTERY.test(f) && !/\d{4}/.test(f) ? f.replace(/(?<![a-z])pin(?![a-z])/g, '') : f, REFUSE) || DIGITS.test(text)) return 'refuse';
  if (opts.secret || selfHarm(text) || has(f, PRIVATE) || hasExact(text, PRIVATE_EXACT) || BEFELL.test(text.normalize('NFC')) || kindOf(text) === 'person') return 'private';
  return 'normal';
}

export function kindOf(text: string): MemoryKind {
  const f = fold(text);
  if (has(f, PEOPLE) || hasExact(text, PEOPLE_EXACT) || /(?:^|\s)(?:tên|named|called)\s/iu.test(text)) return 'person';
  if (has(f, ROUTINE) || hasExact(text, ROUTINE_EXACT) || /\d{1,2}\s*(?:giờ|gio|h|g|am|pm|:\d{2})(?:\s|$|[.,])/iu.test(text)) return 'routine';
  if (has(f, EVENT) || hasExact(text, EVENT_EXACT)) return 'event';
  return 'fact';
}

// A capitalised word: \p{Lu}, never an [A-Ỹ] range (it holds lowercase "đ", "ấ"…) and never the `i` flag (it makes \p{Lu}
// match lowercase too). So "anh đi làm" teaches no name "đi".
const CAP = '\\p{Lu}\\p{L}*';
/** The words as written, or with the first letter capitalised (start of a sentence). */
const either = (words: string[]) => words.map((w) => `[${w[0]!.toUpperCase()}${w[0]}]${w.slice(1)}`).join('|');
/** Not inside a word: the "em" of "xem" or "kem" is no kin word. */
const START = '(?<![\\p{L}\\p{N}])';
const NAME_RE = [
  new RegExp(`${START}(?:${either(['tên là', 'tên', 'named', 'called'])})\\s+(${CAP}(?:\\s+${CAP}){0,2})`, 'u'),
  new RegExp(`${START}(?:${either(['anh', 'chị', 'em', 'cô', 'chú', 'bác', 'ông', 'bà', 'bạn', 'cậu', 'dì', 'mợ', 'thím'])})\\s+(${CAP}(?:\\s+${CAP}){0,2})`, 'u'),
];
const PLACE_RE = new RegExp(
  `${START}(?:${either(['công ty', 'trường', 'quán', 'nhà hàng', 'bệnh viện', 'viện', 'phòng khám', 'company', 'school', 'hospital', 'clinic', 'cafe'])})\\s+(${CAP}(?:\\s+(?:${CAP}|\\d+)){0,3})`,
  'u',
);

/** The person and place names an item teaches, as written (capitalised), with their type. */
export function namesIn(text: string): { name: string; type: 'person' | 'place' }[] {
  const out: { name: string; type: 'person' | 'place' }[] = [];
  const add = (name: string, type: 'person' | 'place') => out.some((x) => x.name === name) || out.push({ name, type });
  for (const re of NAME_RE) for (const m of text.matchAll(new RegExp(re.source, 'gu'))) if (m[1]) add(m[1].trim(), 'person');
  for (const m of text.matchAll(new RegExp(PLACE_RE.source, 'gu'))) if (m[1]) add(m[1].trim(), 'place');
  return out;
}
