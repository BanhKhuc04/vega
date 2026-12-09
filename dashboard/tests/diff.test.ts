import { describe, expect, it } from 'vitest';
import { lineDiff, lineRange } from '../src/admin/diff';

describe('lineDiff: what a save of scenes.yaml / rules.yaml changes (brief 0035 T3)', () => {
  it('nothing changed: no lines', () => {
    expect(lineDiff('a\nb\nc', 'a\nb\nc')).toEqual([]);
  });

  it('one line changed: removed with its old number, added with its new one; the rest is not listed', () => {
    expect(lineDiff('name: xem phim\n  on: false\nend', 'name: xem phim\n  on: true\nend')).toEqual([
      { kind: 'del', line: 2, text: '  on: false' },
      { kind: 'add', line: 2, text: '  on: true' },
    ]);
  });

  it('lines added and removed around unchanged ones keep their own numbering', () => {
    expect(lineDiff('a\nb\nc\nd', 'a\nx\nc\nd\ne')).toEqual([
      { kind: 'del', line: 2, text: 'b' },
      { kind: 'add', line: 2, text: 'x' },
      { kind: 'add', line: 5, text: 'e' },
    ]);
    expect(lineDiff('', 'a')).toEqual([
      { kind: 'del', line: 1, text: '' },
      { kind: 'add', line: 1, text: 'a' },
    ]);
  });
});

describe('lineRange: select line N for "Tới dòng N"', () => {
  const t = 'one\ntwo\nthree';
  it('finds each line, and the end for a line past the last', () => {
    expect(lineRange(t, 1)).toEqual([0, 3]);
    expect(lineRange(t, 2)).toEqual([4, 7]);
    expect(lineRange(t, 3)).toEqual([8, 13]);
    expect(lineRange(t, 9)).toEqual([13, 13]);
  });
});
