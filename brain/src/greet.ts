/** Greetings, read without an AI. On its own because both the device router and `study.ts` need it. */
import { fold } from './text';

/** A greeting and nothing else (review r2 R5): "xin chào", "chào em", "chào VEGAS", "chào buổi sáng", "hi", "hello Vegas". */
export const GREETING = /^(?:(?:xin )?chao(?: (?:em|ban|vegas?|buoi (?:sang|trua|chieu|toi)))*(?: (?:a|nhe|nha))?|(?:hi|hello|hey|good (?:morning|afternoon|evening))(?: there| vegas?)?)$/;
/** "tôi dậy rồi", "em ơi, sếp dậy rồi nhé", "chào buổi sáng, tôi dậy rồi". */
const WOKE = /^(?:(?:xin )?chao (?:(?:em|vegas?|buoi sang) )*)?(?:em oi )?(?:(?:toi|minh|tui|anh|chi|sep|tao) )?(?:da |vua |moi |vua moi )?(?:thuc |ngu )?day roi(?: (?:day|nhe|nha|em|a|vegas?))*$/;
/** 0 morning (from 4:00 to 11:00), 1 noon, 2 afternoon, 3 evening. */
export const dayPart = (now: number) => {
  const h = new Date(now).getHours();
  return h >= 4 && h < 11 ? 0 : h < 13 ? 1 : h < 18 ? 2 : 3;
};
export const isMorning = (now: number) => dayPart(now) === 0;
export const greetVi = (now: number) => `Chào buổi ${['sáng', 'trưa', 'chiều', 'tối'][dayPart(now)]} sếp, em nghe đây.`;
/** What starts the day (`Study` answers): a Vietnamese greeting in the morning, "tôi dậy rồi" at any hour. */
export function startsDay(text: string, now: number): boolean {
  const f = fold(text);
  // "tôi đây rồi" (here I am) and "dạy rồi" (taught) fold to the same words
  if (WOKE.test(f)) return text.toLowerCase().trim() === f || /(?<!\p{L})dậy(?!\p{L})/iu.test(text.normalize('NFC'));
  return isMorning(now) && f.includes('chao') && GREETING.test(f);
}
