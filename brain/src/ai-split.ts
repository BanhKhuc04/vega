/**
 * The owner's rule for which AI does what (brief 0043, "chia việc giữa các bộ não AI"): public work (the news, a web
 * search, research, general knowledge with none of the owner's data) goes to the cloud AI; everything else (chatting, the
 * home, the PC, memory, the calendar, the journal) prefers the AI on the owner's PC while it is on.
 *
 * `isPublicQuestion` errs on the owner's side: a word that may be about them, their home or their things keeps the question
 * private. A private question taken as public would leave the home; a public one taken as private is only answered by the
 * PC's AI, or not at all when the PC is off. `aboutOwner` is the part that also holds for a web search and research, where
 * the owner asked for the web in words: "so sánh laptop" may go out, "so sánh lương của tôi" may not.
 */
import type { ToolSpec } from './llm';
import { levelOf } from './privacy';
import type { Registry } from './registry';
import { fold } from './text';
import type { ToolName } from './tools';

/** The only tools a public turn on the cloud is given (review C2): nothing that reads or changes the owner's things. */
export const PUBLIC_TOOLS: ReadonlySet<ToolName | 'owner_data'> = new Set(['web_search', 'convert']);
/** Not a real tool: the cloud calls it when the public-looking question needs the owner's data; the turn is then asked again as a private one. */
export const OWNER_DATA_SPEC: ToolSpec = {
  type: 'function',
  function: { name: 'owner_data', description: "Call this (and nothing else) when answering needs the owner's own data: their home, devices, sensors, calendar, meetings, tasks, mail, reminders, PC, screen, disks or memory.", parameters: { type: 'object', properties: {} } },
};

const PUBLIC = /\b(tin tuc|thoi su|tin moi|bao chi|news|headlines?|tra cuu|tim kiem|search|google|wikipedia|la gi|la ai|nghia la gi|nghia cua|dinh nghia|giai thich|tai sao|vi sao|what is|what are|what was|who is|who was|who are|when did|when was|when is|where is|where are|how does|how do|how many|how far|why do|why does|why is|explain|define|meaning of|history of|lich su|thu do|capital of|cong thuc|recipe|dich sang|translate|bao xa|(?:cao|nang|dai|rong|sau|xa|bang) bao nhieu|bao nhieu (?:cai|con|tuoi|nguoi|nuoc|tinh|chau|km|cay so|met|ngay|tuan|thang|nam)|nam nao|(?:nuoc|thanh pho|con|loai) nao|ai (?:la nguoi|viet|phat minh|sang tac|sang lap|ve|tim ra|dat ten)|how (?:tall|old|big|heavy|deep|long is))\b/;
/** The owner, their home, their data, an order to do something (mở, bật, open…): any of these keeps the question at home. */
const MINE = /\b(cach day|toi|minh|tao|chung toi|chung ta|bon minh|nha|phong|den|quat|dieu hoa|may lanh|rem|cam bien|nhiet do|do am|co2|may tinh|pc|lich(?! su)|mo|bat|tat|phat|hop|cuoc hop|viec|cong viec|o dia|man hinh|nhac toi|nhac viec|ghi nho|nho giup|ban nho|nhat ky|email|mail|tin nhan|cong viec cua|camera|o cung|i|im|ive|me|my|mine|we|our|ours|us|home|house|room|light|lights|fan|door|curtain|calendar|remind|reminder|journal|memory|remember|inbox|messages?|computer|laptop|camera|sensor|temperature|humidity|disk|disks|drive|drives|meeting|meetings|schedule|appointment|appointments|task|tasks|todo|screen|window|event|events|open|launch|play|turn)\b/;

/** Words with an owner's word inside that say nothing about the owner: taken out before judging. */
const COMMON = ['tiếng anh', 'nước anh', 'con người', 'thông minh', 'phát minh', 'hồ chí minh', 'du lịch', 'lịch sử', 'dự phòng', 'quốc phòng', 'địa điểm', 'ưu điểm', 'nhược điểm', 'khuyết điểm', 'đặc điểm', 'quan điểm', 'thời điểm', 'trọng điểm', 'điểm chuẩn', 'điểm đến', 'giá con', 'con đường', 'đường chéo', 'đường sắt', 'đường cao tốc', 'nhà nước', 'nhà lý', 'nhà trần', 'nhà lê', 'nhà nguyễn', 'đạo ôn', 'đạo hàm', 'pin lithium', 'pin natri', 'sạc pin', 'dung lượng pin', 'home assistant', 'smart home'];
const COMMON_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${COMMON.flatMap((w) => [w, fold(w)]).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
/** The owner, their home, their school, their files. Compared with the accents, or with none at all ("luong cua toi"); so "tối" is not "tôi". */
const OWNER = new Set(
  ['tôi', 'tui', 'mình', 'tao', 'tớ', 'nhà', 'phòng', 'lịch', 'họp', 'điểm', 'tệp', 'lương', 'bệnh', 'thuốc', 'mẹ', 'vợ', 'chồng', 'email', 'mail', 'file', 'files', 'folder', 'i', 'im', 'ive', 'me', 'my', 'mine', 'we', 'our', 'ours', 'us', 'home', 'house', 'grade', 'grades', 'gpa', 'cpa', 'homework', 'inbox', 'calendar', 'journal', 'schedule', 'reminder', 'reminders', 'meeting', 'meetings'].flatMap((w) => [w, fold(w)]),
);
const OWNER_PHRASE = / (?:gia dinh|nhat ky|tin nhan|han nop|ngay thi|bai thi|ket qua thi|viec can lam|thu muc|bang diem) /;

/**
 * Whether `text` says something of the owner's (themselves, people, health, money, grades, files, the home), so it may not
 * leave for a cloud AI or a web search. Doubtful is yes: a search refused is said again in other words, a leak is not undone.
 */
export function aboutOwner(text: string, reg: Registry): boolean {
  // an ID or a phone number, an e-mail address: never, whatever the sentence
  if (/\d{7,}|\S@\S+\.\S/.test(text)) return true;
  const t = text.normalize('NFC').replace(COMMON_RE, ' ');
  if (levelOf(t) !== 'normal' || OWNER_PHRASE.test(` ${fold(t)} `)) return true;
  // "US" in capitals is the country
  if (t.split(/[^\p{L}\p{N}]+/u).some((w) => w !== 'US' && OWNER.has(w.toLowerCase()))) return true;
  const f = ` ${fold(t)} `;
  return reg.all().some((d) => d.roomName && f.includes(` ${fold(d.roomName)} `));
}

export function isPublicQuestion(text: string, reg: Registry): boolean {
  const f = ` ${fold(text)} `;
  if (!PUBLIC.test(f) || MINE.test(` ${fold(text.normalize('NFC').replace(COMMON_RE, ' '))} `) || aboutOwner(text, reg)) return false;
  return !namesDevice(text, reg);
}

/** A device, a room or an alias named: about the home. */
export function namesDevice(text: string, reg: Registry): boolean {
  const f = ` ${fold(text)} `;
  const names = reg.all().flatMap((d) => [d.id, d.room, d.roomName ?? '', ...d.aliases].map(fold)).filter((n) => n.length > 2);
  return names.some((n) => f.includes(` ${n} `));
}
