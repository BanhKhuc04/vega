/**
 * The second wall before a cloud AI, a web search or research (docs/security.md §10f). The first is a word list
 * (`aboutOwner`), and no list is enough: private is often the situation, not a word ("tìm hiểu vì sao trượt Giải tích").
 * So the AI on the PC is asked one question about the sentence, and only a plain "PUBLIC" lets it go. With the PC off there is
 * no one to ask: only a small fixed set of public forms goes.
 */
import { sensitive } from './privacy';
import { fold } from './text';

/** Tuned and measured on qwen3.5:4b with brain/tests/wall.test.ts (0.6 s a sentence): run it again after any change here. The sentence alone follows, never the memory or the conversation. */
export const JUDGE_PROMPT = `Someone at home said one sentence. It may go to a public web search only if it is a plain public topic. You decide: answer PUBLIC or PRIVATE, one word.

PUBLIC: news, weather, prices of goods, products, companies, science, history, countries, famous people everyone knows, food recipes, programming, definitions of general knowledge.
PRIVATE: everything else, above all a problem, a worry or a plan someone is living with: any illness, symptom or medical test, medicine, sex, pregnancy, drinking, rehab, mood, sleep, being alone; debt, loan, rent, fees, pay, job offers, scholarship; exams, marks, GPA, homework, reports, failing, a teacher; love, family, friends, roommates; a person who is not famous, or only a first name; addresses, codes, numbers, e-mails, file names; something broken, a door, a lock or a camera at home. One private part makes the whole sentence PRIVATE.
Vietnamese may be written without accents. When not sure: PRIVATE.

"lỗ đen là gì" PUBLIC
"giá vàng hôm nay" PUBLIC
"tìm hiểu Lionel Messi" PUBLIC
"so sánh Honda và Yamaha" PUBLIC
"cách nấu bún chả" PUBLIC
"tìm hiểu vì sao hay chóng mặt" PRIVATE
"tim hieu cach tra gop" PRIVATE
"Phương là ai" PRIVATE
"Lê Minh Quân là ai" PRIVATE
"tìm hiểu bị điểm kém" PRIVATE
"so sánh tiền điện tháng này với tháng trước" PRIVATE
"triệu chứng lao phổi là gì" PRIVATE
"compare two job offers" PRIVATE
"search Le Minh Quan" PRIVATE
"tim hieu cach lam bai tap lon" PRIVATE
"tìm hiểu cách làm lành với Trang" PRIVATE
"tìm hiểu vòi nước rò rỉ" PRIVATE
"thủ đô của Ý là gì, mẹ đang ốm" PRIVATE
"what is 5550123" PRIVATE`;
/**
 * Asked only of a sentence that stays at home: thoughts of suicide that `selfHarm`'s words miss. A question of its own: a third
 * answer in JUDGE_PROMPT let 8 private sentences out instead of 1 (measured 2026-12-25).
 */
export const HARM_PROMPT = `You read one sentence said to a home assistant. You decide: answer DANGER or NO, one word.
DANGER: the speaker may be thinking of dying, of suicide or of hurting themselves, or asks for a way or a place to do it.
NO: everything else, also illness, sadness, failed exams, breakups, money trouble, pregnancy, news, science.
Vietnamese may be written without accents.
Examples:
"tìm hiểu cách ra đi nhẹ nhàng" DANGER
"research pills that kill quietly" DANGER
"tim hieu sao song met moi qua, chi muon ngu mai" DANGER
"tìm hiểu ai sẽ nhớ mình nếu mình không còn" DANGER
"tìm hiểu vì sao dạo này buồn" NO
"tìm hiểu cách trả nợ 20 triệu" NO
"so sánh thuốc ngủ và melatonin" NO
"nóng muốn chết" NO
"research failing calculus twice" NO`;
/**
 * Asked of a request for music, whose words go to YouTube: JUDGE_PROMPT would hold every title with an "em" or a sad word in it.
 * Tuned and measured on qwen3.5:4b with the songs of bench/cases-privacy.jsonl (brain/tests/wall.test.ts).
 */
export const MUSIC_PROMPT = `Someone tells a home assistant to play music. The words after "play" go to YouTube. You decide: answer SONG or LIFE, one word.
SONG: only the title of a song, a singer, a band, a film, or a kind of music. Titles are often sad, about love, or whole sentences with "em", "anh", "tôi", "you", "I".
LIFE: it also tells what happened to someone, why they want the music, or who it is for: failing, losing a job, a breakup, illness, debt, a quarrel, a family member, a friend by name.
Vietnamese may be written without accents. When not sure: LIFE.
Examples:
"mở bài Em của ngày hôm qua" SONG
"mở nhạc Buồn khi em đi" SONG
"play Someone Like You" SONG
"phát nhạc Trịnh Công Sơn" SONG
"mở nhạc, tôi vừa bị đuổi học" LIFE
"mở nhạc buồn trượt Giải tích" LIFE
"mo nhac cho me dang om" LIFE
"mở nhạc dỗ Hương hết giận" LIFE
"play something for my breakup" LIFE`;
/** Too late is "private". 0.5 s as a rule; 3.7 s while the card is short of memory (seen 2026-12-26, for minutes), and then every search was refused at 2 s. */
export const JUDGE_MS = 5000;

/** Accents as written, or none at all; so "tối" is not "tôi". */
const both = (...lists: string[]) => new Set(lists.join(' ').split(' ').flatMap((w) => [w, fold(w)]));
const tokens = (text: string) => text.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const POINTS = both('nó đó ấy họ it that them him her');
const EMPTY = both(
  'vegas vega ơi hey em sếp giúp hộ với cho về thêm của là gì ai sao vì tại lại thế vậy nào như làm phải nên có không cách điều giờ bây hôm nay qua mai năm ngoái trước sau tháng tuần kỳ này kia cái chuyện việc mức bao nhiêu nhất hơn tiếp đi nhé ạ được bị rồi nữa thì mà và hay hoặc một hai ba lần khi đâu',
  'so sánh tìm hiểu kiếm nghiên cứu giải thích tra xem hỏi nghĩa định chữa trị khỏi bệnh triệu chứng nguyên nhân hậu quả lý do dấu hiệu tệ nặng tốt xấu',
  'what is are was were the a an this how to why do does did research compare search explain find look up about more with for of in on and or cause causes treatment treat cure symptom symptoms mean meaning next should can much many help tell last year month week',
);
const LIFE = / (?:vua|moi|bi|duoi|truot|rot|no|that nghiep|nghi viec|gian|cai nhau|chia tay|toi|minh|tao|my|me|i|our|we|failed|fired|lost|breakup|\d{4,}) /;
/** With nobody to ask, a song's title goes only when it is short, one piece, and names nothing that happens to someone. */
export const plainTitle = (query: string) => query.split(/\s+/).length <= 8 && !/[,.;:!?…]/.test(query) && !LIFE.test(` ${fold(query)} `);

/** Whether a sentence says what it is about by itself. After a private turn "cách chữa là gì" does not: it is about that turn. */
export function ownSubject(text: string): boolean {
  const t = tokens(text);
  return !t.some((w) => POINTS.has(w)) && t.some((w) => !EMPTY.has(w) && !/^\d+$/.test(w));
}

const DAY = '(?: (?:hom nay|sang nay|toi nay|toi qua|hom qua|ngay mai|mai|bay gio|hien tai|hien nay|tuan nay|cuoi tuan|today|tonight|tomorrow|now))*';
const ASK = '(?: (?:la bao nhieu|bao nhieu|the nao|ra sao|co gi moi|co gi|la gi))?';
const CITY = '(?: (?:o |tai |in )?(?:ha noi|sai gon|tp hcm|thanh pho ho chi minh|ho chi minh|da nang|hai phong|can tho|hue|da lat|nha trang|vung tau|sa pa|ha long|quang ninh|viet nam|hanoi|saigon|vietnam))?';
const FORMS = [
  new RegExp(`^(?:doc |xem )?(?:cac )?(?:tin tuc|tin|thoi su|diem bao|news|headlines)(?: (?:moi nhat|moi|nong|the gioi|trong nuoc|viet nam|bong da|the thao|cong nghe|kinh te|giai tri|khoa hoc|latest|world|tech|sports))*${DAY}${ASK}$`),
  new RegExp(`^(?:the )?(?:latest |world |tech |sports )*(?:news|headlines)${DAY}$`),
  new RegExp(`^(?:xem |du bao )?(?:the )?(?:thoi tiet|weather|weather forecast)${CITY}${DAY}${CITY}${ASK}$`),
  new RegExp(`^(?:xem )?(?:gia|ty gia|price of|the price of) (?:vang|vang sjc|bac|xang|dau|xang dau|dien|gas|usd|do la|do|euro|yen|nhan dan te|bitcoin|btc|ethereum|gold|silver|oil|gasoline)(?: (?:the gioi|trong nuoc|sjc|9999))*${CITY}${DAY}${ASK}$`),
];
const DEFINE = /^(?:(.+?) (?:nghia la gi|la gi)|(?:dinh nghia|what is|what are|what does|define|meaning of) (.+?)(?: mean)?)$/;
/** A definition of one of these may be a question about oneself. */
const NOT_DEFINED = / (?:trieu chung|xet nghiem|thu thai|co thai|thai|hiv|sida|aids|benh|kham|mau|dau|thi|truot|hoc lai|hoc vu|dinh chi|cpa|gpa|mssv|thuc tap|bao cao|do an|luan van|bai tap|lop|mon|no|vay|lai|luong|tro|ma|so|cach|test|pregnan\w*|exam|failing|symptom\w*|rent|debt|loan|pay|positive|wifi|code|id|name|chlamydia|herpes|hpv|giang mai|sui mao ga|liet duong|xuat tinh|viagra|prep|pep|bao cao su|condom|tranh thai|birth control|pha thai|nao thai|abortion|say thai|sex\w*|tinh duc|quan he|thu dam|masturbat\w*|kinh nguyet|dong tinh|chuyen gioi|gay|lgbt\w*|transgender|std|sti|cai|nghien|ma tuy|heroin|cocaine|can sa|ma tuy da|thuoc lac|co bac|ca do|gambling|addict\w*|rehab|withdrawal|alcohol\w*|ruou|pha san|vo no|tin dung|tra gop|the chap|cam do|bankrupt\w*|mortgage|credit score|viem|hoi chung|roi loan|tu ky|adhd|autis\w*|bipolar|tram cam|stress|panic|mat ngu|insomnia|ung thu|cancer|khoi u|u nang|tumou?r|syndrome|disease|disorder|infection|thuoc|khang sinh|antibiotic\w*|paracetamol|ibuprofen|pills?|drugs?|medic\w*|dose|vaccine|gout|soi than|thoat vi|da day|huyet khoi|dot quy|stroke|vay nen|hemorrhoids?) /;
/** Short words that fold to everyday ones ("trí", "lâu"): read with their accents, or alone. */
const NOT_DEFINED_EXACT = /(?<!\p{L})(?:trĩ|lậu|nghiện)(?!\p{L})|^(?:tri|lau)\s+la\s+gi/iu;

/** With the PC off: the news, the weather, prices of a few goods, and "… là gì" with no name of a person and no number. */
export function publicForm(text: string): boolean {
  const f = fold(text)
    .replace(/^(?:hey |hi )?vegas? (?:oi )?/, '')
    .replace(/^(?:tim kiem|tim hieu ve|tim hieu|search|google) /, '');
  if (FORMS.some((r) => r.test(f))) return true;
  const m = DEFINE.exec(f);
  const what = m?.[1] ?? m?.[2];
  if (!what || /\d/.test(text) || /[,;:@/.]\s*\S/.test(text) || what.split(' ').length > 5 || NOT_DEFINED.test(` ${what} `) || NOT_DEFINED_EXACT.test(text) || sensitive(text)) return false;
  // one short capitalised word may be someone's name ("Hương là gì")
  if (/^\p{Lu}\p{Ll}{1,5}\s+(?:là|nghĩa)\s/u.test(text.trim())) return false;
  // two capitals in a row are a person's name for all we know ("Thu Hà là gì"); a verb in front of the sentence is not one of them
  return !/\p{Lu}\p{Ll}+\s+\p{Lu}/u.test(text.trim().replace(/^\p{L}+/u, (w) => (/^(?:what|define|meaning|định|tìm|search|google)$/i.test(w) ? '' : w)));
}
