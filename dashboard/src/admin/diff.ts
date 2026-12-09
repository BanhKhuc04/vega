/** Changed lines between two texts, for "what will this save change" (brief 0035 T3). */
export interface DiffLine {
  kind: 'add' | 'del';
  /** 1-based: the line in the new text for `add`, in the old text for `del`. */
  line: number;
  text: string;
}

/** Longest-common-subsequence line diff; only the changed lines. Scenes and rules files are a few hundred lines at most. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  // shortcut: past 2000 × 2000 lines the table gets big; show it as everything replaced (no such config file exists)
  if (a.length * b.length > 4_000_000) return [...a.map((text, i) => ({ kind: 'del' as const, line: i + 1, text })), ...b.map((text, i) => ({ kind: 'add' as const, line: i + 1, text }))];
  // lcs[i][j]: common lines of a[i..] and b[j..]
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (i < a.length && (j === b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      // a tie removes first, so a changed line reads old then new
      out.push({ kind: 'del', line: i + 1, text: a[i]! });
      i++;
    } else {
      out.push({ kind: 'add', line: j + 1, text: b[j]! });
      j++;
    }
  }
  return out;
}

/** Offsets of line `n` (1-based) in `text`: where it starts and ends, to select it in the editor. */
export function lineRange(text: string, n: number): [number, number] {
  let start = 0;
  for (let k = 1; k < n; k++) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) return [text.length, text.length];
    start = nl + 1;
  }
  const end = text.indexOf('\n', start);
  return [start, end === -1 ? text.length : end];
}
