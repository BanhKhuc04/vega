/**
 * Shopping list and to-do list: kept in SQLite on the Pi, read and changed by local commands (no AI) or by the AI's
 * list tools. An item is deleted once it is bought or done.
 */
import { L } from './assistant';
import type { Lang } from './assistant';
import type { ListItem, ListName, Store } from './store';
import { asksFor, clip, fold, stripWake } from './text';
import type { ToolCall } from './tools';

export const LIST_NAMES = ['shop', 'todo'] as const;
const MAX_ITEMS = 50;

const SHOP = String.raw`(?:danh sách|list)\s+(?:mua sắm|mua hàng|đi chợ|đi siêu thị|siêu thị|mua đồ|cần mua|mua)`;
const SHOP_EN = String.raw`(?:the\s+|my\s+)?(?:shopping|grocery)(?:\s+list)?`;
const TODO = String.raw`(?:danh sách\s+)?(?:việc cần làm|việc phải làm)`;
const TODO_EN = String.raw`(?:the\s+|my\s+)?(?:to-?do|task)(?:\s+list)?`;
const re = (s: string) => new RegExp(`^(?:${s})$`, 'iu');
/** [pattern, list, what the first group holds] */
const FORMS: [RegExp, ListName, 'add' | 'show' | 'done' | 'n'][] = [
  [re(String.raw`(?:thêm|ghi|cho)\s+(.+?)\s+vào\s+${SHOP}`), 'shop', 'add'],
  [re(String.raw`(?:thêm|cho)\s+((?!việc\s).+?)\s+vào\s+danh sách(?:\s+(?:nhé|đi|giúp|hộ|tôi|mình|em|với))*`), 'shop', 'add'],
  [re(String.raw`(?:(?:xem|đọc)\s+)?(?:giỏ hàng|(?:đồ|món|thứ) cần mua)(?:\s+(?:có|còn|gồm)\s+(?:những\s+)?gì)?(?:\s+(?:nữa|nhỉ|vậy|thế|em|ạ))*\s*\??`), 'shop', 'show'],
  [re(String.raw`add\s+(.+?)\s+to\s+${SHOP_EN}`), 'shop', 'add'],
  [re(String.raw`(?:xem\s+|đọc\s+)?${SHOP}(?:\s+(?:có gì|gồm những gì|của tôi))?\s*\??`), 'shop', 'show'],
  [re(String.raw`${SHOP}\s+(?:hiện\s+|đang\s+)?(?:còn|có|được)\s+(?:mấy|bao nhiêu)\s*(?:món|thứ|cái|đồ)?(?:\s+(?:rồi|nữa|nhỉ|vậy|thế|em|ạ|cần mua|phải mua))*\s*\??|(?:tôi\s+)?(?:còn|có)\s+(?:mấy|bao nhiêu)\s+(?:món|thứ|cái|đồ)\s+(?:(?:(?:nữa\s+)?(?:trong|ở)\s+${SHOP})|(?:chưa|cần|phải)\s+mua)(?:\s+(?:rồi|nữa|nhỉ|vậy|thế|em|ạ))*\s*\??`), 'shop', 'show'],
  [re(String.raw`(?:cần|phải)\s+mua\s+(?:những\s+)?gì(?:\s+(?:ấy|thế|nữa|nhỉ|vậy|không))*\s*\??`), 'shop', 'show'],
  [re(String.raw`(?:(?:show|read)\s+(?:me\s+)?)?${SHOP_EN}|what(?:'s| is) on ${SHOP_EN}\s*\??|what do i need to buy\s*\??`), 'shop', 'show'],
  [re(String.raw`(?:đã mua|mua)\s+(.+?)\s+rồi(?:[\s,]+(?:xoá|xóa|bỏ|gạch)(?:\s+(?:nó|đi|luôn|giúp|hộ|tôi|em|nhé|khỏi danh sách))*)?|đã mua\s+(.+?)`), 'shop', 'done'],
  [re(String.raw`(?:xoá|xóa|bỏ|gạch|lấy|loại)\s+(.+?)\s+(?:ra\s+)?(?:khỏi|trong|ở|từ|ra)\s+(?:${SHOP}|danh sách)`), 'shop', 'done'],
  [re(String.raw`(?:i\s+)?bought\s+(.+?)|remove\s+(.+?)\s+from\s+${SHOP_EN}`), 'shop', 'done'],
  [re(String.raw`(?:thêm|ghi)\s+việc(?:\s+cần làm)?\s*:?\s+(.+?)`), 'todo', 'add'],
  [re(String.raw`(?:thêm|ghi)\s+(.+?)\s+vào\s+${TODO}`), 'todo', 'add'],
  [re(String.raw`add\s+(?:a\s+)?(?:task|to-?do)\s*:?\s+(.+?)|add\s+(.+?)\s+to\s+${TODO_EN}`), 'todo', 'add'],
  [re(String.raw`(?:xem\s+|đọc\s+)?${TODO}(?:\s+(?:của tôi|hôm nay))?\s*\??|(?:hôm nay\s+)?(?:tôi\s+)?(?:còn|có)\s+việc\s+gì(?:\s+(?:cần|phải)\s+làm)?(?:\s+(?:nữa|không|nhỉ))*\s*\??`), 'todo', 'show'],
  [re(String.raw`(?:(?:show|read)\s+(?:me\s+)?)?${TODO_EN}|(?:my\s+)?tasks\s*\??`), 'todo', 'show'],
  [re(String.raw`(?:xong|đã xong|làm xong|hoàn thành|xoá|xóa|bỏ)\s+việc\s+(?:số\s+)?#?(\d{1,3})(?:\s+rồi)?|(?:done|finished|completed?|remove|delete)\s+(?:task|to-?do)\s+(?:number\s+)?#?(\d{1,3})`), 'todo', 'n'],
  [re(String.raw`(?:xong|đã xong|làm xong|hoàn thành)\s+(?!rồi$)(?:việc\s+)?(.+?)(?:\s+rồi)?|(?:xoá|xóa|bỏ)\s+việc\s+(.+?)|(?:done with|finished|completed)\s+(?:task\s+)?(.+?)`), 'todo', 'done'],
];
/** "đã mua sữa chưa", "đã mua sữa ở đâu": a question, which must not take the milk off the list ("sữa chua" is yogurt). */
const ASKED = /\?$|(?<!\p{L})(?:chưa|không|đâu|gì|nào|sao)$/iu;
/** "xoá sữa", "khỏi mua sữa nữa", "sữa mua rồi", "remove milk": only when an item of a list is called exactly that. */
const REMOVE = /^(?:(?:(?:xoá|xóa|bỏ|gạch|lấy|remove|delete)|(?:khỏi|không cần|đừng|thôi không|thôi)(?: cần| phải)? mua)\s+(.+?)(?:\s+(?:đi|nữa|ra|luôn|nhé|giúp|hộ|tôi|mình|em|đâu))*|((?:tôi|mình|anh|em)?\s*(?:đã\s+)?mua\s+.+?(?=\s+rồi)|.+?(?=\s+(?:đã\s+)?mua\s+(?:được\s+)?rồi|\s+có\s+rồi))\s+(?:(?:đã\s+)?mua\s+(?:được\s+)?|có\s+)?rồi(?:\s+(?:nhé|đấy|em|ạ))*)$/iu;

/** "sữa, trứng và bánh mì" -> three items; the comma of "1,5 triệu" is part of the number. */
const DROPS = new Set('xoa bo gach lay loai ra khoi danh sach mua di cho sam trong roi da xong khong can nua co nha con het toi minh anh em me vo chong bo giup ho gium nhe nha a luon mon cai dum do thi thoi duoc hang o'.split(' '));
/** "có trứng rồi", "trứng không cần nữa", "trong danh sách mua bỏ trứng đi": bought or not wanted, and every other word is one of these. */
function dropsItem(text: string, items: ListItem[]): ListItem | undefined {
  const t = text.normalize('NFC');
  const no = /(?<!\p{L})(?:khỏi|đừng|không cần|thôi)(?: (?:cần|phải))?(?: mua)?(?!\p{L})/iu.test(t);
  const says = /(?<!\p{L})(?:xoá|xóa|bỏ|gạch|loại|lấy)(?!\p{L})/iu.test(t) || (/(?<!\p{L})(?:mua|có|còn|lấy)(?!\p{L}).*(?<!\p{L})rồi(?!\p{L})/iu.test(t) && !no) || /(?<!\p{L})mua(?!\p{L}).*rồi/iu.test(t) || no;
  // "hết trứng rồi" is out of eggs; "đừng bỏ trứng" keeps them
  if (!says || /(?<!\p{L})(?:hết (?!rồi)|chưa|thêm|(?:mẹ|bố|ba|vợ|chồng|chị|con) (?:có|còn) |đừng (?:xoá|xóa|bỏ|gạch))/iu.test(t) || ASKED.test(t.trim())) return undefined;
  const f = ` ${fold(t)} `;
  const hits = items.filter((i) => {
    const at = f.lastIndexOf(` ${fold(i.text)} `);
    return at >= 0 && `${f.slice(0, at)} ${f.slice(at + fold(i.text).length + 1)}`.split(' ').every((w) => !w || DROPS.has(w));
  });
  return hits.length === 1 ? hits[0] : undefined;
}

const split = (s: string) => s.split(/\s*(?:(?<!\d),|,(?!\d)|;|\s+(?:và|với|cùng)(?:\s+(?:cả|với))?\s+|\s+and\s+)\s*/iu).map((x) => x.replace(/^(?:thêm|more|some)\s+/iu, '').trim()).filter((x) => x.length > 0);

export class Lists {
  constructor(
    private readonly store: Store,
    private readonly now: () => number = Date.now,
  ) {}

  /** A list command of the owner, read before the device router. null = not one. */
  parse(text: string): ToolCall | null {
    if (asksFor(text)) return null; // "cho tôi biết cách thêm sữa vào danh sách mua"
    const t = stripWake(text).trim().replace(/[.!]+$/, '').trim();
    for (const [r, list, what] of FORMS) {
      const m = r.exec(t);
      if (!m) continue;
      const g = m.slice(1).find((x) => x !== undefined)?.trim();
      if (what === 'show') return { name: 'list_show', args: { list } };
      if (!g || (what === 'done' && ASKED.test(t) && !/ việc /iu.test(t))) return null;
      if (what === 'add') return { name: 'list_add', args: { list, items: split(g).map((x) => clip(x, 100)).slice(0, 20) } };
      if (what === 'n') return { name: 'list_done', args: { list, n: Number(g) } };
      return { name: 'list_done', args: { list, item: clip(g, 100) } };
    }
    // "cần mua kem đánh răng": no list named, no price, no time and no question
    const need = /^(?:(?:tôi|mình|anh|nhà|nhà mình|đang)\s+)*(?:cần|phải)\s+mua\s+(?:thêm\s+)?(\p{L}[\p{L}\s,]{1,60}?)(?:\s+(?:nhé|nha|rồi|nữa|em|ạ|đấy))*$/iu.exec(t);
    if (need && !/(?<!\p{L})(?:gì|nào|đâu|sao|không|chưa|khi|lúc|trước|sau|nếu|để|thì|vì|mai|nay|giờ|tuần|tháng|nghìn|triệu|trăm|nhà|đất|xe|vé|này|đó|lại|hết)(?!\p{L})/iu.test(need[1]!)) return { name: 'list_add', args: { list: 'shop', items: split(need[1]!).map((x) => clip(x, 100)).slice(0, 20) } };
    const m = REMOVE.exec(t);
    if (m) {
      const said = (m[1] ?? m[2])!.replace(/^(?:tôi |mình |anh |em )?(?:đã )?(?:mua |món |cái )/iu, '');
      const q = fold(said);
      for (const list of LIST_NAMES) if (this.store.listItems(list).some((i) => fold(i.text) === q)) return { name: 'list_done', args: { list, item: clip(said, 100) } };
    }
    const gone = dropsItem(t, this.store.listItems('shop'));
    if (gone) return { name: 'list_done', args: { list: 'shop', item: clip(gone.text, 100) } };
    return null;
  }

  add(list: ListName, items: string[], lang: Lang): { ok: boolean; text: string } {
    const have = this.store.listItems(list);
    const known = new Set(have.map((i) => fold(i.text)));
    const added: string[] = [];
    for (const it of items) {
      const f = fold(it);
      if (!f || known.has(f) || have.length + added.length >= MAX_ITEMS) continue;
      known.add(f);
      added.push(it);
      this.store.addListItem(list, it, this.now());
    }
    const n = have.length + added.length;
    if (!added.length) return { ok: false, text: L(lang, `Đã có trong ${NAME[list].vi} rồi (${count(list, n, lang)}).`, `Already on the ${NAME[list].en} (${count(list, n, lang)}).`) };
    return { ok: true, text: L(lang, `Đã thêm ${added.join(', ')} vào ${NAME[list].vi} (${count(list, n, lang)}).`, `Added ${added.join(', ')} to the ${NAME[list].en} (${count(list, n, lang)}).`) };
  }

  show(list: ListName, lang: Lang): string {
    const items = this.store.listItems(list);
    if (!items.length) return list === 'shop' ? L(lang, 'Danh sách mua sắm đang trống.', 'The shopping list is empty.') : L(lang, 'Không còn việc nào cần làm.', 'Nothing left to do.');
    const lines = items.map((i, n) => `${n + 1}. ${clip(i.text, 80)}`).join(' · ');
    return clip(L(lang, `${cap(NAME[list].vi)} (${items.length}): ${lines}`, `${cap(NAME[list].en)} (${items.length}): ${lines}`), 2000);
  }

  /** Bought or done: by its number as `show` lists it, or by its words. */
  done(list: ListName, target: { n?: number; item?: string }, lang: Lang): { ok: boolean; text: string } {
    const items = this.store.listItems(list);
    const hit = target.n !== undefined ? items[target.n - 1] : target.item ? find(items, target.item) : undefined;
    if (!hit) {
      const what = target.n !== undefined ? `#${target.n}` : `"${clip(target.item ?? '', 60)}"`;
      return { ok: false, text: L(lang, `Không thấy ${what} trong ${NAME[list].vi}.`, `No ${what} on the ${NAME[list].en}.`) };
    }
    this.store.deleteListItem(hit.id);
    const left = count(list, items.length - 1, lang);
    return list === 'shop'
      ? { ok: true, text: L(lang, `Đã gạch ${hit.text} khỏi danh sách mua. Còn ${left}.`, `Crossed ${hit.text} off the shopping list. ${cap(left)} left.`) }
      : { ok: true, text: L(lang, `Xong việc: ${hit.text}. Còn ${left}.`, `Done: ${hit.text}. ${cap(left)} left.`) };
  }
}

const NAME: Record<ListName, { vi: string; en: string }> = { shop: { vi: 'danh sách mua sắm', en: 'shopping list' }, todo: { vi: 'việc cần làm', en: 'to-do list' } };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const count = (list: ListName, n: number, lang: Lang) =>
  list === 'shop' ? L(lang, `${n} món`, `${n} item${n === 1 ? '' : 's'}`) : L(lang, `${n} việc`, `${n} task${n === 1 ? '' : 's'}`);

/** Same words first, then an item holding the words or held by them ("sữa" finds "sữa tươi"). */
function find(items: ListItem[], query: string): ListItem | undefined {
  const q = fold(query);
  const has = (a: string, b: string) => ` ${a} `.includes(` ${b} `);
  return items.find((i) => fold(i.text) === q) ?? items.find((i) => has(fold(i.text), q) || has(q, fold(i.text)));
}
