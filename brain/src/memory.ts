/**
 * What VEGA remembers (M9, brief 0015). Items live in SQLite on the Pi. Saying, asking about and forgetting them is handled
 * here without any AI. Towards a cloud AI only `relevant()` normal items go, and every known name goes out as its alias
 * (`Aliases`); private items never do.
 */
import { L } from './assistant';
import type { Lang } from './assistant';
import { kindOf, levelOf, namesIn } from './privacy';
import type { MemoryLevel, MemoryRow, Store } from './store';
import { clip, fold, stripWake } from './text';
import type { ToolCall } from './tools';

const DAY = 86_400_000;
const EVENT_DAYS = 30;
const RELEVANT_MAX = 5;
/** About 400 tokens of memory per request, at most. */
const RELEVANT_CHARS = 1600;

/** Words that carry no topic: a question and a memory sharing only these are not related. */
const STOP = new Set(
  'dan ve ay nhi hom no bao noi nho cho chi toi minh ban la gi may nao dau khi bao ai co khong the nhe a oi vega vegas cua va voi o trong luc da se dang thi ma nhu nay do vay roi cho de duoc mot cac nhung i my me you your is are was the a an of to in at on for and or what when where who how which do does did have has it that this'.split(' '),
);
/** Where a thing was put is one word, however it is said: "xe tôi để đâu" finds "tôi gửi xe ở tầng hầm". */
const PUT = /(?<!\p{L})(?:để(?= (?:ở|đâu|chỗ|trong|trên|dưới))|gửi(?= (?:xe|ở|đâu|chỗ))|đậu|đỗ|cất)(?!\p{L})/giu;
const words = (s: string) => new Set(fold(s.normalize('NFC').replace(PUT, 'catgiu')).split(' ').filter((w) => w.length > 1 && !STOP.has(w)));
const overlap = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;
/** Brief 0045 A3: the same sentence, or one sharing ≥ 70 % of its topic words with `b`: a duplicate, not a new fact. */
export function similar(a: string, b: string): boolean {
  if (fold(a) === fold(b)) return true;
  const [x, y] = [words(a), words(b)];
  const all = new Set([...x, ...y]).size;
  return all > 0 && overlap(x, y) / all >= 0.7;
}
/** A time or day: with it, "remember …" asks for a reminder. */
const WHEN = /\d{1,2}\s*(?:giờ|gio|h|am|pm|:\d{2})(?:\s|$|[.,])|(?:^|\s)(?:lúc|vào lúc|ngày mai|sáng mai|chiều mai|tối mai|tối nay|chiều nay|tomorrow|tonight|at noon|on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))(?:\s|$|[.,])/iu;
const QUESTION = /\?|(?:^|\s)(?:gì|mấy|nào|đâu|bao giờ|khi nào|ai|bao nhiêu|what|when|who|where|which|how)(?:\s|$)/iu;

/** Memory commands of the owner, read before the device router. null = not one. */
export function parseMemoryCommand(text: string): ToolCall | null {
  const t = stripWake(text).trim();
  let m = /^(?:hãy\s+|làm ơn\s+)?(?:quên|xoá|xóa)\s+(?:hết|tất cả)(?:\s+(?:trí nhớ|những gì (?:bạn )?nhớ))?\s*[.!]?$|^forget everything\s*[.!]?$/iu.exec(t);
  if (m) return { name: 'forget_all', args: {} };
  m = /^(?:quên|forget)\s+(?:mục|item)\s*#?(\d{1,6})\s*[.!]?$/iu.exec(t);
  if (m) return { name: 'forget', args: { id: Number(m[1]) } };
  m = /^(?:mục|item)\s*#?(\d{1,6})\s+(riêng tư|bí mật|thường|private|normal)\s*[.!]?$/iu.exec(t);
  if (m) return { name: 'memory_level', args: { id: Number(m[1]), level: /^(riêng tư|bí mật|private)$/iu.test(m[2]!) ? 'private' : 'normal' } };
  // "quên mất tắt đèn", "quên tắt đèn rồi": the owner forgot something, VEGA must not; a forget by words is confirmed anyway
  m = /^(?:hãy\s+)?(?:quên|forget)\s+(?!mất\s|to\s)(?:đi\s+)?(?:là\s+|rằng\s+|that\s+|about\s+|chuyện\s+|điều\s+)?(.{2,200})$/iu.exec(t);
  if (m && !/\srồi\s*(?:[.,!]|$)/iu.test(t)) return { name: 'forget', args: { query: m[1]!.replace(/[.!]+$/, '').trim() } };
  if (/^(?:bạn|vegas?|em)?\s*(?:nhớ|biết)\s+(?:được\s+)?(?:gì|những gì)\s+về\s+(?:tôi|mình|tao|anh|chị)\s*\??$|^what do you (?:remember|know) about me\??$|^(?:bạn nhớ những gì|what do you remember)\??$/iu.test(t)) {
    return { name: 'memory_list', args: {} };
  }
  m = /^(?:hãy\s+|làm ơn\s+)?(ghi nhớ|(?:em )?(?:ghi lại|lưu lại|lưu|ghi chú(?: lại)?|note(?: lại)?|nhớ)(?: (?:giúp|hộ|giùm|dùm|cho))?(?: (?:tôi|mình|anh))? (?:là|rằng)|nhớ (?:hộ|giùm|dùm) (?:tôi|mình|anh)|nhớ giúp (?:tôi|mình)|nhớ bí mật(?: là| rằng)?|nhớ mãi(?: là| rằng)?|nhớ (?:là|rằng)|remember (?:that|this)|remember)\s*:?\s*(.{2,300})$/iu.exec(t);
  if (m) {
    const how = m[1]!.toLowerCase();
    let what = m[2]!.trim();
    if (/^(?:gì|sao|ai|thế nào|cái gì)(?!\p{L})/iu.test(what)) return null; // "ghi chú là gì"
    // "remember to call mom at 5", "nhớ giúp tôi gọi mẹ lúc 5 giờ": a reminder, for the reminder parser or the AI's add_reminder
    if ((how === 'remember' || /^nhớ (?:giúp|hộ|giùm|dùm) (?:tôi|mình|anh)$/.test(how)) && !/^(?:là|rằng)\s/iu.test(what) && (/^to\s/iu.test(what) || WHEN.test(what))) return null;
    const secret = how.includes('bí mật') || /^(?:bí mật|secret(?:ly)?)\s*[:,]?\s*/iu.test(what) || /\s*\((?:bí mật|secret)\)$/iu.test(what);
    what = what.replace(/^(?:là|rằng)\s+/iu, '').replace(/^(?:bí mật|secret(?:ly)?)\s*[:,]?\s*/iu, '').replace(/\s*\((?:bí mật|secret)\)$/iu, '');
    what = what.replace(/(?:[\s,]+(?:nhé|nha|nghe|ạ|giùm|giúp|hộ)(?:\s+(?:em|tôi|mình|anh|vegas|với))*)+[\s.!]*$/iu, '') || what; // "… mã cổng 45 nhé em"
    return { name: 'remember', args: { text: clip(what, 300), ...(secret && { secret: true }), ...(how.includes('mãi') && { pinned: true }) } };
  }
  return null;
}

/** Real names ⇄ aliases for everything sent to a cloud AI (T5). */
export class Aliases {
  private readonly pairs: [string, string][];
  constructor(rows: { name: string | null; alias: string | null }[]) {
    // one item may teach several names: `name` and `alias` hold parallel lists, one per line. Longest first: "Nguyễn Văn Lan" before "Lan"
    this.pairs = rows
      .flatMap((r) => {
        const names = r.name?.split('\n') ?? [];
        const aliases = r.alias?.split('\n') ?? [];
        return names.flatMap((n, i): [string, string][] => (n && aliases[i] ? [[n, aliases[i]!]] : []));
      })
      .sort((a, b) => b[0].length - a[0].length);
  }
  get size(): number {
    return this.pairs.length;
  }
  list(): [string, string][] {
    return this.pairs;
  }
  hide(s: string): string {
    let out = s;
    // a name that is also an everyday word ("Mai" / "ngày mai") is only hidden as written; any other name in any case ("lan ơi")
    // shortcut: COMMON_WORDS is a short hand-made list; a lowercase "mai" meaning the person still goes out as is
    for (const [name, alias] of this.pairs) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc(name)}(?![\\p{L}\\p{N}])`, COMMON_WORDS.has(name.toLowerCase()) ? 'gu' : 'giu'), alias);
    return out;
  }
  reveal(s: string): string {
    let out = s;
    for (const [name, alias] of this.pairs) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc(alias)}(?![\\p{L}\\p{N}])`, 'gu'), name);
    return out;
  }
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Given names that are also common words: "mai" (tomorrow), "nam" (south), "hoa" (flower), "an toàn"… */
const COMMON_WORDS = new Set(
  'an bình công đông đức hà hải hạ hạnh hoa hoà hòa hồng hương khoa long mai minh nam ngọc phúc quang sơn tâm thanh thành thu trung vân việt xuân yên'.split(' '),
);

export class Memory {
  constructor(
    private readonly store: Store,
    private readonly now: () => number = Date.now,
  ) {}

  all(): MemoryRow[] {
    return this.store.memories(this.now());
  }

  aliases(): Aliases {
    return new Aliases(this.all());
  }

  remember(text: string, lang: Lang, opts: { secret?: boolean; pinned?: boolean; auto?: boolean } = {}): { ok: boolean; text: string; id?: number } {
    const level = levelOf(text, opts);
    if (level === 'refuse') {
      return { ok: false, text: L(lang, 'Em không nhớ mật khẩu, mã OTP, số thẻ, số tài khoản hay số giấy tờ. Hãy cất chúng trong trình quản lý mật khẩu.', 'I do not keep passwords, one-time codes, card, account or ID numbers. Keep them in a password manager.') };
    }
    const kind = kindOf(text);
    const now = this.now();
    const row = this.store.addMemory({ kind, level, text, ...this.named(text), pinned: !!opts.pinned, created: now, expires: kind === 'event' && !opts.pinned ? now + EVENT_DAYS * DAY : null, ...(opts.auto && { auto: true }) });
    const how = level === 'private' ? L(lang, ' (riêng tư: không gửi cho AI)', ' (private: never sent to an AI)') : '';
    return { ok: true, id: row.id, text: L(lang, `Đã nhớ #${row.id}: ${clip(text, 120)}${how}.`, `Remembered #${row.id}: ${clip(text, 120)}${how}.`) };
  }

  /** The names `text` teaches and their aliases: a name already known keeps its alias, a new one gets the next free one. */
  private named(text: string): { name: string | null; alias: string | null } {
    const known = new Map(new Aliases(this.all()).list().map(([n, a]) => [fold(n), a]));
    const used = new Set(known.values());
    const found = namesIn(text).map((f) => {
      const alias = known.get(fold(f.name)) ?? nextAlias(f.type, used);
      used.add(alias);
      return { name: f.name, alias };
    });
    return found.length ? { name: found.map((f) => f.name).join('\n'), alias: found.map((f) => f.alias).join('\n') } : { name: null, alias: null };
  }

  /**
   * New wording for an item (brief 0035 T5, admin page): the same checks as remembering it, so no password gets in and a
   * name gets its alias. A private item stays private; a normal one turns private when the new text says so.
   */
  edit(id: number, text: string, lang: Lang): { ok: boolean; text: string; row?: MemoryRow } {
    const row = this.all().find((r) => r.id === id);
    if (!row) return { ok: false, text: L(lang, `Không có mục #${id}.`, `No item #${id}.`) };
    const level = levelOf(text, { secret: row.level === 'private' });
    if (level === 'refuse') return { ok: false, text: L(lang, 'Em không nhớ mật khẩu, mã OTP, số thẻ, số tài khoản hay số giấy tờ.', 'I do not keep passwords, one-time codes, card, account or ID numbers.') };
    const kind = kindOf(text);
    // an event is forgotten after 30 days: an edited one keeps its date, one that becomes an event starts its 30 days now
    const expires = kind !== 'event' || row.pinned ? null : row.kind === 'event' ? row.expires : this.now() + EVENT_DAYS * DAY;
    const set = { text, kind, level, expires, ...this.named(text) };
    this.store.editMemory(id, set);
    return { ok: true, text: L(lang, `Đã sửa #${id}.`, `Edited #${id}.`), row: { ...row, ...set } };
  }

  /** "bạn nhớ gì về tôi": everything, private included, shown to the owner only (never through an AI); `remote` (Telegram) hides private items. */
  list(lang: Lang, remote = false): string {
    const all = this.all();
    const rows = remote ? all.filter((r) => r.level !== 'private') : all;
    const hidden = all.length - rows.length;
    const more = hidden ? L(lang, ` (và ${hidden} điều riêng tư, xem trên màn)`, ` (and ${hidden} private, see the screen)`) : '';
    if (!rows.length && hidden) return L(lang, `Em chỉ nhớ ${hidden} điều riêng tư: xem trên màn hoặc trang quản trị.`, `I only remember ${hidden} private things: see the screen or the admin page.`);
    if (!rows.length) return L(lang, 'Em chưa nhớ gì về sếp. Nói "nhớ là …" để dặn em.', 'I do not remember anything about you yet. Say "remember that …".');
    const items = rows.map((r) => `#${r.id} ${clip(r.text, 80)}${r.level === 'private' ? ' 🔒' : ''}`);
    return clip(L(lang, `Em nhớ ${rows.length} điều${more}: ${items.join(' · ')}`, `I remember ${rows.length} things${more}: ${items.join(' · ')}`), 2000);
  }

  forget(target: { id?: number; query?: string }, lang: Lang): { ok: boolean; text: string } {
    const row = this.find(target);
    if (!row) return { ok: false, text: L(lang, 'Em không thấy điều đó trong trí nhớ. Nói "em nhớ gì về tôi" để xem danh sách.', 'I cannot find that in my memory. Say "what do you remember about me" for the list.') };
    this.store.deleteMemory(row.id);
    return { ok: true, text: L(lang, `Đã quên #${row.id}: ${clip(row.text, 100)}.`, `Forgot #${row.id}: ${clip(row.text, 100)}.`) };
  }

  /** The item "quên mục 3" or "quên chuyện …" points at. */
  find(target: { id?: number; query?: string }): MemoryRow | undefined {
    if (target.id !== undefined) return this.all().find((r) => r.id === target.id);
    return target.query ? this.best(target.query, this.all(), 1) : undefined;
  }

  forgetAll(lang: Lang): string {
    const n = this.store.clearMemory();
    return L(lang, `Đã quên hết ${n} điều.`, `Forgot all ${n} things.`);
  }

  setLevel(id: number, level: MemoryLevel, lang: Lang): { ok: boolean; text: string } {
    const row = this.all().find((r) => r.id === id);
    if (!row) return { ok: false, text: L(lang, `Không có mục #${id}.`, `No item #${id}.`) };
    this.store.updateMemory(id, { level });
    return { ok: true, text: L(lang, `Mục #${id} giờ là ${level === 'private' ? 'riêng tư' : 'thường'}.`, `Item #${id} is now ${level}.`) };
  }

  /** A question the memory answers by itself ("tôi dậy mấy giờ"): the item, else null. */
  recall(question: string): MemoryRow | null {
    if (!QUESTION.test(question)) return null;
    const q = words(question);
    if (q.size === 0) return null;
    // "tôi đã dặn gì về xe": what was said to VEGAS, so one word is enough when one item only has it
    if (/(?<!\p{L})(?:tôi|mình|anh)\s+(?:đã\s+|có\s+)?(?:dặn|bảo|nhờ)(?!\p{L})/iu.test(question)) {
      const of = this.all().filter((r) => overlap(q, words(r.text)) > 0);
      if (of.length === 1) return of[0]!;
    }
    const hit = this.best(question, this.all(), 2);
    return hit && overlap(q, words(hit.text)) / q.size >= 0.5 ? hit : null;
  }

  /** Brief 0045 A1: the owner keeps an item VEGAS learned by itself; from now on it is like one they asked for. */
  keep(id: number): boolean {
    const row = this.all().find((r) => r.id === id && r.auto);
    return !!row && this.store.updateMemory(id, { auto: false });
  }

  /**
   * Normal items related to `text`, at most 5 and about 400 tokens (T6). Private items never. `auto`: the items VEGAS learned
   * by itself instead (brief 0045 A4), for the PC's AI only.
   */
  relevant(text: string, auto = false): MemoryRow[] {
    const q = words(text);
    const scored = this.all()
      .filter((r) => r.level === 'normal' && !!r.auto === auto)
      .map((r) => ({ r, n: overlap(q, words(r.text)) }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n || b.r.id - a.r.id);
    const out: MemoryRow[] = [];
    let chars = 0;
    for (const { r } of scored) {
      if (out.length >= RELEVANT_MAX || chars + r.text.length > RELEVANT_CHARS) break;
      out.push(r);
      chars += r.text.length;
    }
    return out;
  }

  /** The question is about something kept private (T11): the answer says that part stayed on the Pi. */
  touchesPrivate(text: string): boolean {
    const q = words(text);
    return this.all().some((r) => r.level === 'private' && overlap(q, words(r.text)) > 0);
  }

  private best(text: string, rows: MemoryRow[], min: number): MemoryRow | undefined {
    const q = words(text);
    let top: { r: MemoryRow; n: number } | undefined;
    for (const r of rows) {
      const n = overlap(q, words(r.text)) + ((r.name ?? '').split('\n').some((x) => x && q.has(fold(x))) ? 1 : 0);
      if (n >= min && (!top || n > top.n)) top = { r, n };
    }
    return top?.r;
  }
}

function nextAlias(type: 'person' | 'place', used: Set<string>): string {
  const prefix = type === 'person' ? 'Người' : 'Nơi';
  for (let i = 0; ; i++) {
    const letters = i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26)}`;
    if (!used.has(`${prefix} ${letters}`)) return `${prefix} ${letters}`;
  }
}
