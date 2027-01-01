import { describe, expect, it } from 'vitest';
import type { StudyData } from '../src/api';
import { weekOf, weekToShow } from '../src/desk/Week';

const at = (d: number, h = 12) => new Date(2027, 0, d, h).getTime(); // 1 Jan 2027 is a Friday
const study = (over: Partial<StudyData> = {}): Partial<StudyData> => ({
  classes: [
    { id: 1, weekday: 1, start: 420, end: 570, periods: null, subject: 'A', room: null },
    { id: 2, weekday: 0, start: 420, end: 570, periods: null, subject: 'B', room: null, weeks: ['2026-12-28'] },
  ],
  changes: [],
  daysOff: [],
  ...over,
});
const names = (w: ReturnType<typeof weekOf>) => w.map((d) => d.classes.map((c) => c.subject + (c.off ? '-' : '')).join());

describe('the week grid', () => {
  it('runs Monday to Sunday over the new year, and a class stands only in its own weeks', () => {
    const w = weekOf(study(), at(1));
    expect(w.map((d) => new Date(d.at).getDate())).toEqual([28, 29, 30, 31, 1, 2, 3]);
    expect(names(w)).toEqual(['A', '', '', '', '', '', 'B']);
    expect(names(weekOf(study(), at(3), 1))).toEqual(['A', '', '', '', '', '', '']);
  });
  it('a day off and one changed class', () => {
    const s = study({ daysOff: [{ from: '2026-12-28', to: '2026-12-28', name: null }], changes: [{ day: '2027-01-03', id: 2, off: false, start: 600, end: 660, periods: null, room: 'X' }] });
    const w = weekOf(s, at(1));
    expect(names(w)).toEqual(['A-', '', '', '', '', '', 'B']);
    expect(w[6]!.classes[0]).toMatchObject({ start: 600, room: 'X' });
  });
  it('the next week comes once nothing of this one is left; no class, no grid', () => {
    expect(weekToShow(study(), at(3, 8))?.title).toBe('Lịch học tuần này');
    expect(weekToShow(study(), at(3, 10))?.title).toBe('Lịch học tuần sau');
    expect(weekToShow({}, at(1))).toBeNull();
  });
});
