import { FILLERS, pcAppKey } from './local';
import { fold } from './text';

/**
 * "mở file báo cáo lab", "open the document Calculus" (contract v28): the words of the document's name, '' when none was said,
 * null when the sentence is not such an order. The word file, tệp or tài liệu must come right after the verb: "mở báo cáo"
 * stays an app, a page or a song. Read before any AI, whoever speaks: a file name of the owner's never leaves the house.
 */
const ORDER = /^(.*?)(?<!\p{L})(?:mở|mo|open)\s+(?:(?:giúp|hộ|giùm|dùm|cho|tôi|em|mình|anh|sếp|lại|ra|lên|xem|cái|the|my|a)\s+)*(file|tệp(?: tin)?|tep(?: tin)?|tập tin|tap tin|tài liệu|tai lieu|documents?)(?!\p{L})(.*)$/isu;
const LEAD = new Set(['lam', 'on', 'ho', 'nho', 'sep', 'e', 'o', 'u', 'hai', 'da', 'vang', 'can', 'could', 'you', 'giup']);
/** "mở tài liệu này" names nothing. */
const THIS = new Set(['nay', 'do', 'kia', 'ay', 'this', 'that']);
/** "mở file dwg bằng gì": asks how, orders nothing. */
const HOW = /(?:bằng (?:gì|app nào|app gì|phần mềm nào|phần mềm gì|cách nào)|thế nào|kiểu gì|làm sao)$/iu;
// words around the name; one cut too many only makes the name match more ("excel": any type of that name, not xlsx alone)
const HEAD = /^(?:(?:có tên là|có tên|tên là|tên|called|named|word|excel|powerpoint|pdf)(?:\s+|$))+/iu;
const TAIL = /(?:(?:^|\s+)(?:(?:ở |có )?(?:trên|trong) (?:máy tính|máy|pc)|on (?:the|my) (?:computer|pc)|(?:giúp|hộ|giùm|dùm|cho|của)(?: (?:tôi|em|mình|anh|sếp))?|for me|được không|mới nhất|gần nhất|gần đây nhất|lên|ra|xem|(?:đi|nhé|nha|với|ạ)(?: em)?|(?:em|vegas) ơi|please))+$/iu;

export function openFile(text: string): string | null {
  const m = ORDER.exec(text.normalize('NFC').trim());
  if (!m || !fold(m[1]!).split(' ').every((w) => !w || FILLERS.has(w) || LEAD.has(w))) return null;
  const said = m[3]!
    .split(/[!?]|\.(?=\s|$)/)[0]!
    .replace(/[^\p{L}\p{N} ._+&'-]/gu, ' ') // pc-agent compares words only, so a "(1)" loses nothing
    .replace(/\s+/g, ' ')
    .trim();
  if (HOW.test(said) || pcAppKey(`${m[2]} ${said.replace(TAIL, '')}`)) return null; // "mở file explorer"
  const name = said.replace(TAIL, '').replace(HEAD, '').trim();
  return fold(name).split(' ').every((w) => !w || FILLERS.has(w) || THIS.has(w)) ? '' : name;
}
