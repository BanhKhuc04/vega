/**
 * A timetable copied as a table from a university's page or its Excel file (brief 0047 D12): read by the names of its
 * columns, with the weeks in which each class really runs. No AI: a cell that is not understood makes its row unread.
 */
import { MAX_CLASSES, atDay, flat, mondayOf, periodStart, toMs } from './study';
import type { NewClass } from './study';
import { clash, dayOf } from './store';
import { clip } from './text';

/** A class as read; `said`: its weeks in words, for the owner to check ("tuần 1-8 và 10-16, từ 4/1 đến 25/4"). */
export type ReadClass = NewClass & { said?: string };
export type Timetable = {
  classes: ReadClass[];
  /** Every line that will not be stored, word for word. */
  unread: string[];
  /** The table names weeks by number and not when they are: the date of this week is needed before anything is stored. */
  ask?: number;
  /** What the owner should know before saying yes. */
  notes?: string[];
};

/** Folded header → what the column holds. The first name that fits a column wins, and the first column with it. */
const COLUMNS = {
  day: /^thu$/,
  first: /^(?:tiet (?:bat dau|bd)|tu tiet|bd)$/,
  last: /^(?:tiet (?:ket thuc|kt)|den tiet|kt)$/,
  count: /^so tiet$/,
  periods: /^(?:cac )?tiet(?: hoc)?$/,
  clock: /^(?:gio|thoi gian)(?: hoc)?$/,
  room: /^(?:phong(?: hoc)?|giang duong)$/,
  subject: /^(?:ten )?(?:mon(?: hoc)?|mh|hoc phan|hp)$/,
  group: /^(?:ten )?lop (?:hoc phan|hp)$/, // the subject where no other column names it
  weeks: /^(?:cac )?tuan(?: hoc)?$/,
  gap: /^cach tuan$/,
  from: /^(?:ngay (?:bat dau|bd)|tu ngay|nbd)$/,
  to: /^(?:ngay (?:ket thuc|kt)|den ngay|nkt)$/,
} as const;
type Column = keyof typeof COLUMNS;
const plain = (s: string) => flat(s.normalize('NFC')).replace(/[\s_.:]+/g, ' ').trim();

const DAYS: Record<string, number> = { hai: 1, ba: 2, tu: 3, nam: 4, sau: 5, bay: 6, cn: 0, 'chu nhat': 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 0 };

/** "2-4", "3", and the two shapes that write each period: "678910", and one digit per place, "-----678---". */
function periodsOf(cell: string): [number, number] | null {
  const c = cell.replace(/\s*(?:-|–|,|đến)\s*(?=\d)/g, '-');
  let list: number[] | null = null;
  const range = /^(\d{1,2})-(\d{1,2})$/.exec(c);
  if (range) list = [Number(range[1]), Number(range[2])];
  else if (/^\d+(?:-\d+)+$/.test(c) && !/^-/.test(cell)) list = c.split('-').map(Number);
  else if (/^[-_\d]+$/.test(cell) && cell.length > 2) list = places(cell);
  if (!range && list && list.some((n, i) => i && n !== list![i - 1]! + 1)) return null; // with a gap: two classes in one row
  if (!list && /^\d+$/.test(cell)) {
    // "678910", "12" (one and two): the numbers one after another
    for (const width of [1, 2]) {
      let n = Number(cell.slice(0, width));
      const run = [n];
      let s = String(n);
      while (s.length < cell.length) s += String((run.push(++n), n));
      if (s === cell && run.length > 1) list = run;
    }
    if (!list && cell.length < 3) list = [Number(cell)];
  }
  if (!list?.length) return null;
  const [a, b] = [list[0]!, list[list.length - 1]!];
  return a >= 1 && b >= a && b <= 15 ? [a, b] : null;
}

/** One digit per place, the last digit of the place's own number: "1234--------", "12345678-0123". null when a digit stands elsewhere. */
function places(cell: string): number[] | null {
  const out: number[] = [];
  for (let i = 0; i < cell.length; i++) {
    if (/\d/.test(cell[i]!)) {
      if (Number(cell[i]) !== (i + 1) % 10) return null;
      out.push(i + 1);
    } else if (!/[-_ .]/.test(cell[i]!)) return null;
  }
  return out.length ? out : null;
}

/** "7:00 - 9:50", "06h45-09h10", "0645-1005" → minutes of the day. */
function clockOf(cell: string): [number, number] | null {
  const m = /^(\d{1,2})\s*[:hg]?\s*(\d{2})\s*(?:-|–|->|đến)\s*(\d{1,2})\s*[:hg]?\s*(\d{2})$/i.exec(cell);
  if (!m) return null;
  const [h1, m1, h2, m2] = m.slice(1).map(Number) as [number, number, number, number];
  const [a, b] = [h1 * 60 + m1, h2 * 60 + m2];
  return m1 < 60 && m2 < 60 && a < b && b <= 24 * 60 ? [a, b] : null;
}

const DATE = /(?<!\d)(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?!\d)/g;
/** The real dates in the text, in order; null when one is not real ("31/2/2027"). */
function datesOf(text: string): number[] | null {
  const out: number[] = [];
  for (const [, d, m, y] of text.matchAll(DATE)) {
    const t = new Date(Number(y), Number(m) - 1, Number(d));
    if (t.getMonth() !== Number(m) - 1 || t.getDate() !== Number(d)) return null;
    out.push(t.getTime());
  }
  return out;
}

/** A week by the number the school gives it (`label`) and by its place in time (`n`): 1 after 53 is 54. */
interface Week {
  n: number;
  label: number;
}
/** "--|42|43|--|01|": one place per week. The number of the first place, so that all rows agree on it. */
const slots = (cell: string) => {
  const cells = cell.replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
  const i = cells.findIndex((x) => /^\d{1,2}$/.test(x));
  return i < 0 ? null : { cells, zero: Number(cells[i]) - i };
};
function slotWeeks(cell: string, zero: number): Week[] | null {
  const s = slots(cell);
  if (!s) return null;
  // this row begins after New Year: its 1 is the week after 52 or 53
  const shift = zero - s.zero;
  if (shift !== 0 && shift !== 52 && shift !== 53) return null;
  const out: Week[] = [];
  for (const [i, x] of s.cells.entries()) {
    if (/^-*$/.test(x)) continue;
    const n = zero + i;
    if (!/^\d{1,2}$/.test(x) || ![n, n - 52, n - 53].includes(Number(x))) return null;
    out.push({ n, label: Number(x) });
  }
  return out;
}
/** "24-31,33-41", "1, 3, 5", "tuần 1 đến 8"; null for anything else in the cell ("1-15 (lẻ)") and for numbers that go back. */
function rangeWeeks(cell: string): Week[] | null {
  const out: Week[] = [];
  const rest = plain(cell).replace(/(\d{1,2})(?:\s*(?:->|-|–|den|toi)\s*(\d{1,2}))?(?!\d)/g, (_, a: string, b?: string) => {
    for (let n = Number(a); n <= Number(b ?? a); n++) out.push({ n, label: n });
    return b && Number(b) < Number(a) ? '?' : '';
  });
  if (!out.length || !/^(?:[\s,;+&]|tuan|va)*$/.test(rest) || out.some((w, i) => w.n < 1 || w.n > 53 || (i && w.n <= out[i - 1]!.n))) return null;
  return out;
}

const dm = (ms: number) => `${new Date(ms).getDate()}/${new Date(ms).getMonth() + 1}`;
/** "tuần 42-44, 49-50, 52-53 và 1-3". */
function weeksText(weeks: Week[]): string {
  const runs: [Week, Week][] = [];
  for (const w of weeks) {
    const last = runs.at(-1);
    if (last && w.n === last[1].n + 1 && w.label === last[1].label + 1) last[1] = w;
    else runs.push([w, w]);
  }
  const parts = runs.map(([a, b]) => (a === b ? `${a.label}` : `${a.label}-${b.label}`));
  return `tuần ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} và ${parts.at(-1)}` : parts[0]}`;
}

/** The day of this week (0 = Sunday, the last day of its week) in the week of `monday`. */
const inWeek = (monday: number, weekday: number) => atDay(monday, (weekday + 6) % 7);

/** Which week is when, said once outside the table: "Tuần 1: 4/1/2027", "Tuần: 19, Thứ Sáu, Ngày 10/5/2024". null when lines disagree. */
function weekOne(lines: string[], weeks: Week[]): number | null {
  const found = new Set<number>();
  for (const l of lines) {
    const named = [...plain(l).matchAll(/(?<![a-z])tuan(?: thu)? ?0*(\d{1,2})(?![\d/-])/g)].map((m) => Number(m[1]));
    const days = new Set((datesOf(l) ?? []).map(mondayOf));
    if (new Set(named).size !== 1 || days.size !== 1) continue;
    // in a table that goes over New Year "week 1" is its 54th: only a week that is in it can be placed
    const n = weeks.some((w) => w.n !== w.label) ? weeks.find((w) => w.label === named[0])?.n : named[0];
    if (n !== undefined) found.add(atDay([...days][0]!, -7 * (n - 1)));
  }
  return found.size === 1 ? [...found][0]! : null;
}

/**
 * null when no line is the header of a timetable. `known`: the date, any day of it, of the week that `ask` named.
 * Rows only: a table with one column per weekday, or a cell of several lines, is not read.
 */
export function readTable(input: string, known?: string): Timetable | null {
  const lines = input.normalize('NFC').split(/\r?\n/);
  // the box for commands puts pasted lines into one, "; " between them
  const all = (lines.length > 1 ? lines : input.normalize('NFC').split(/; /)).filter((l) => l.trim());
  const heads = all.map((l) => {
    const at: Partial<Record<Column, number>> = {};
    const cells = l.split('\t').map(plain);
    cells.forEach((c, i) => {
      const k = (Object.keys(COLUMNS) as Column[]).find((x) => COLUMNS[x].test(c));
      if (k && at[k] === undefined) at[k] = i;
    });
    at.subject ??= at.group;
    return at.day !== undefined && at.subject !== undefined && (at.periods ?? at.first ?? at.clock) !== undefined ? { at, width: cells.length } : null;
  });
  if (!heads.some(Boolean)) return null;

  const rows: { line: string; get: (k: Column) => string; at: Partial<Record<Column, number>>; whole: boolean }[] = [];
  let head: (typeof heads)[number] = null;
  const lastRow = all.findLastIndex((l) => l.includes('\t'));
  const outside: string[] = [];
  all.forEach((line, i) => {
    if (heads[i]) return void (head = heads[i]!);
    if (!head || i > lastRow) return void outside.push(line);
    const cells = line.split('\t');
    const { at, width } = head;
    // a row with cells missing (a merged cell, a cell of two lines) would be read one column off
    const whole = cells.slice(width).every((c) => !c.trim()) && cells.length >= width;
    rows.push({ line, at, whole, get: (k) => (at[k] === undefined ? '' : (cells[at[k]] ?? '')) });
  });

  const zeros = rows.flatMap((r) => (r.get('weeks').includes('|') ? (slots(r.get('weeks').trim())?.zero ?? []) : []));
  const byPlace = rows.some((r) => /^[-_ .\d]{6,}$/.test(r.get('weeks')) && !!places(r.get('weeks').trimEnd())); // shorter, "1-3" is a range
  const weeksIn = (cell: string) => {
    if (cell.includes('|')) return slotWeeks(cell.trim(), Math.max(...zeros));
    return byPlace ? (places(cell.trimEnd())?.map((n) => ({ n, label: n })) ?? null) : rangeWeeks(cell);
  };
  const numbered = rows.flatMap((r) => (datesOf(r.get('weeks'))?.length ? [] : (weeksIn(r.get('weeks')) ?? [])));
  const [lowest, high] = [Math.min(...numbered.map((w) => w.n)), Math.max(...numbered.map((w) => w.n))];
  // weeks 45-52 in one row and 1-3 in another: before them, or after New Year? not guessed
  const twoYears = !zeros.length && high - lowest >= 40;
  const low = twoYears ? Math.min(...numbered.map((w) => w.n).filter((n) => n > lowest + 13)) : lowest;
  const asked = low > 3 ? low : 1;
  let one = numbered.length ? weekOne(outside, numbered) : null;
  if (one === null && known && numbered.length) one = atDay(mondayOf(toMs(known)), -7 * (asked - 1));

  const classes: ReadClass[] = [];
  const unread: string[] = [];
  let fromPeriods = false;
  let everyWeek = false;
  for (const r of rows) {
    const c = r.whole ? readRow(r) : null;
    if (c && classes.length < MAX_CLASSES && !classes.some((k) => clash(k, c))) classes.push(c);
    else if (!c || !classes.some((k) => JSON.stringify(k) === JSON.stringify(c))) unread.push(r.line.trim().replace(/\s*\t\s*/g, ' · '));
  }
  const notes = [
    ...(fromPeriods ? ['Bảng chỉ ghi tiết nên giờ là em tính, tiết 1 lúc 7:00, tiết 7 lúc 12:30. Trường sếp giờ khác thì đừng lưu.'] : []),
    ...(everyWeek ? ['Bảng không ghi tuần học, nên em sẽ coi là học mọi tuần.'] : []),
  ];
  const ask = classes.length > 0 && numbered.length > 0 && one === null;
  if (ask) for (const c of classes) delete c.weeks; // counted from a week that is not known yet
  return { classes, unread, ...(ask && { ask: asked }), ...(notes.length > 0 && { notes }) };

  function readRow({ get, at }: (typeof rows)[number]): ReadClass | null {
    const cell = (k: Column) => get(k).trim();
    const weekday = DAYS[plain(cell('day')).replace(/^(?:thu |t(?=\d))/, '')];
    const subject = clip(cell('subject').replace(/^\([A-Z]{2,}\w*\)\s*-\s*/, '').replace(/\s+/g, ' '), 80);
    if (weekday === undefined || !subject) return null;

    let p = periodsOf(cell('periods'));
    if (!p && /^\d{1,2}$/.test(cell('first'))) {
      const a = Number(cell('first'));
      const b = at.last !== undefined ? Number(cell('last') || NaN) : at.count !== undefined ? a + Number(cell('count') || NaN) - 1 : a;
      if (a >= 1 && b >= a && b <= 15) p = [a, b];
    }
    // "Thời gian" holds the hours at one school and the dates at another
    const dated = datesOf(cell('clock'))?.length ? cell('clock') : '';
    const clock = clockOf(cell('clock'));
    if (at.clock !== undefined && !dated && cell('clock') && !clock) return null; // hours that are there and not understood: never the ones worked out
    if (!clock && !p) return null;
    const [start, end] = clock ?? [periodStart(p![0]), periodStart(p![1]) + 50];

    const weeks = weeksOf(weekday, cell, get('weeks'), dated, at);
    if (!weeks) return null;
    if (!clock) fromPeriods = true;
    if (!weeks.said) everyWeek = true;
    const room = cell('room').replace(/\s+/g, ' ');
    return { weekday, start, end, periods: p && (p[0] === p[1] ? String(p[0]) : `${p[0]}-${p[1]}`), subject, room: /\p{L}|\d/u.test(room) ? clip(room, 30) : null, ...weeks };
  }

  /** {}: every week, the table says nothing about weeks. null: it does, and this row is not understood. */
  function weeksOf(weekday: number, cell: (k: Column) => string, raw: string, dated: string, at: Partial<Record<Column, number>>): Pick<ReadClass, 'weeks' | 'said'> | null {
    const text = [cell('from'), cell('to'), dated, datesOf(raw)?.length ? raw : ''].join(' ').trim();
    const step = at.gap === undefined ? 1 : Number(cell('gap') || 1);
    if (step !== 1 && step !== 2) return null;
    if (text) {
      const days = datesOf(text);
      if (days?.length !== 2 || days[0]! > days[1]! || days[1]! > atDay(days[0]!, 400)) return null;
      const held: number[] = [];
      let d = inWeek(mondayOf(days[0]!), weekday);
      if (d < days[0]!) d = atDay(d, 7);
      for (; d <= days[1]!; d = atDay(d, 7 * step)) held.push(d);
      return held.length ? { weeks: held.map((x) => dayOf(mondayOf(x))), said: `${step === 2 ? 'hai tuần một buổi, ' : ''}từ ${dm(held[0]!)} đến ${dm(held.at(-1)!)}` } : null;
    }
    if (at.weeks !== undefined) {
      const weeks = weeksIn(raw);
      if (!weeks?.length || step !== 1 || weeks[0]!.n < low) return null;
      const said = weeksText(weeks);
      const mondays = weeks.map((w) => atDay(one ?? mondayOf(0), 7 * (w.n - 1)));
      return { weeks: mondays.map(dayOf), said: one === null ? said : `${said}, từ ${dm(inWeek(mondays[0]!, weekday))} đến ${dm(inWeek(mondays.at(-1)!, weekday))}` };
    }
    // every other week, or dates that are missing: which weeks is not known
    return step === 1 && at.from === undefined && at.to === undefined ? {} : null;
  }
}

/** Is there this weekly class on that day, by its weekday and its weeks. */
export const runsOn = (k: Pick<NewClass, 'weekday' | 'weeks'>, ms: number): boolean => k.weekday === new Date(ms).getDay() && (!k.weeks || k.weeks.includes(dayOf(mondayOf(ms))));
