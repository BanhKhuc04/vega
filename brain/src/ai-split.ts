/**
 * The owner's rule for which AI does what (brief 0043, "chia việc giữa các bộ não AI"): public work (the news, a web
 * search, research, general knowledge with none of the owner's data) goes to the cloud AI; everything else (chatting, the
 * home, the PC, memory, the calendar, the journal) prefers the AI on the owner's PC while it is on.
 *
 * `isPublicQuestion` errs on the owner's side: a word that may be about them, their home or their things keeps the question
 * private. A private question taken as public would leave the home; a public one taken as private is only answered by the
 * PC's AI, or by the cloud as before when the PC is off.
 */
import type { Registry } from './registry';
import { fold } from './text';

const PUBLIC = /\b(tin tuc|thoi su|tin moi|bao chi|news|headlines?|tra cuu|tim kiem|search|google|wikipedia|la gi|la ai|nghia la gi|nghia cua|dinh nghia|giai thich|tai sao|vi sao|what is|what are|what was|who is|who was|who are|when did|when was|when is|where is|where are|how does|how do|how many|how far|why do|why does|why is|explain|define|meaning of|history of|lich su|thu do|capital of|cong thuc|recipe|dich sang|translate)\b/;
/** The owner, their home, their data: any of these keeps the question at home. */
const MINE = /\b(toi|minh|tao|chung toi|chung ta|bon minh|nha|phong|den|quat|dieu hoa|may lanh|rem|cam bien|nhiet do|do am|co2|may tinh|pc|lich(?! su)|nhac toi|nhac viec|ghi nho|nho giup|ban nho|nhat ky|email|mail|tin nhan|cong viec cua|camera|o cung|i|im|ive|me|my|mine|we|our|ours|us|home|house|room|light|lights|fan|door|curtain|calendar|remind|reminder|journal|memory|remember|inbox|messages?|computer|laptop|camera|sensor|temperature|humidity|disk|drive)\b/;

export function isPublicQuestion(text: string, reg: Registry): boolean {
  const f = ` ${fold(text)} `;
  if (!PUBLIC.test(f) || MINE.test(f)) return false;
  // a device, a room, an alias named: about the home
  const names = reg.all().flatMap((d) => [d.id, d.room, d.roomName ?? '', ...d.aliases].map(fold)).filter((n) => n.length > 2);
  return !names.some((n) => f.includes(` ${n} `));
}
