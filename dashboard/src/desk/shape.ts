/** The shape of an answer's own words: a list, a day's classes, money by kind. The chat draws it so; what has no shape stays a paragraph. */
import { capital } from './text';

export interface Row { at?: string; text: string; note?: string }
export type Block =
  | { kind: 'text'; text: string }
  | { kind: 'rows'; title?: string; rows: Row[] }
  | { kind: 'bars'; title: string; rows: { text: string; amount: string; share: number }[] };

const CLASS = /^(\d{1,2}:\d{2})[–-](\d{1,2}:\d{2}) (.+?)(?: phòng (\S+))?(?: \((tiết [^)]+)\))?(?: \(([^)]+)\))?\.?$/u;
const MONEY = /^(.+?) ((\d+(?:[.,]\d+)*) (nghìn|triệu|đồng)(?: (\d+))?)\.?$/u;
const UNIT = { nghìn: 1e3, triệu: 1e6, đồng: 1 } as const;

const classes = (s: string): Row[] | null => {
  const rows = s.split(/[;,] (?=\d{1,2}:\d{2}[–-])/).map((x) => CLASS.exec(x.trim()));
  return rows.every((m) => m) ? rows.map((m) => ({ at: `${m![1]}–${m![2]}`, text: m![3]!, note: [m![4], m![5], m![6]].filter(Boolean).join(', ') || undefined })) : null;
};

function piece(s: string): Block[] {
  // "Thứ hai: 9:00–11:00 … phòng B1. Thứ sáu: 7:00–9:30 …": a card for each day
  const days = s.split(/(?<=\S)\. (?=[^.:]{2,30}: \d{1,2}:\d{2}[–-])/u).map((d) => /^([^:]{2,60}): (\d{1,2}:\d{2}[–-].+)$/su.exec(d));
  const read = days.map((d) => d && classes(d[2]!.replace(/\.$/, '')));
  if (read.every((r) => r)) return days.map((d, i) => ({ kind: 'rows', title: d![1]!, rows: read[i]! }));
  // "Sắp tới có 2 hạn: #1 báo cáo, thứ hai 28/12 (còn 4 ngày); #2 …"
  const due = /^([^:]+ có \d+ hạn): (#\d+ .+?)\.?$/su.exec(s);
  if (due) return [{ kind: 'rows', title: due[1]!, rows: due[2]!.split(/; (?=#\d+ )/).map((x) => /^#\d+ (.+), ([^,]+)$/su.exec(x)).map((m, i) => (m ? { text: capital(m[1]!), note: m[2]! } : { text: due[2]!.split(/; (?=#\d+ )/)[i]! })) }];
  // "Hôm nay sếp tiêu 115 nghìn: đi lại 70 nghìn, ăn uống 45 nghìn."
  const spent = /^([^:]* tiêu [^:]+): (.+?)\.?$/su.exec(s);
  const parts = spent?.[2]!.split(', ').map((x) => MONEY.exec(x));
  if (spent && parts!.length > 1 && parts!.every((m) => m)) {
    const sums = parts!.map((m) => Number(m![3]!.replace(',', '.')) * UNIT[m![4] as keyof typeof UNIT]);
    return [{ kind: 'bars', title: spent[1]!, rows: parts!.map((m, i) => ({ text: capital(m![1]!), amount: m![2]!, share: sums[i]! / Math.max(...sums) })) }];
  }
  return [{ kind: 'text', text: s }];
}

export function shape(answer: string): Block[] {
  const text = answer.replace(/\*\*(.+?)\*\*/gs, '$1').replace(/^#{1,4} /gm, '').trim();
  // "Danh sách mua sắm (2): 1. sữa · 2. trứng"
  const list = /^([^:\n]{2,60}): (1\. .+)$/su.exec(text);
  const items = list?.[2]!.split(' · ');
  if (list && items!.every((x, i) => x.startsWith(`${i + 1}. `))) return [{ kind: 'rows', title: list[1]!, rows: items!.map((x) => ({ text: capital(x.replace(/^\d+\. /, '')) })) }];
  const out: Block[] = [];
  for (const p of text.split(/ · |\n{2,}/)) {
    // the lines of a list an AI wrote
    const lines = p.split('\n').map((l) => l.trim()).filter(Boolean);
    let plain: string[] = [];
    const flush = () => {
      if (plain.length) out.push(...piece(plain.join('\n')));
      plain = [];
    };
    for (const l of lines) {
      const item = /^(?:[-*•]|\d{1,2}[.)]) (.+)$/u.exec(l);
      if (!item) {
        plain.push(l);
        continue;
      }
      const last = plain.length ? null : out.at(-1);
      if (last?.kind === 'rows' && last.rows.every((r) => !r.at)) last.rows.push({ text: item[1]! });
      else {
        const title = plain.at(-1)?.endsWith(':') ? plain.pop()!.slice(0, -1) : undefined;
        flush();
        out.push({ kind: 'rows', title, rows: [{ text: item[1]! }] });
      }
    }
    flush();
  }
  return out;
}
