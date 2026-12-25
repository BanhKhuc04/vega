import { describe, expect, it } from 'vitest';
import { Store, dayOf } from '../src/store';
import { Study, atDay, briefingParts, mondayOf, newClasses, parseStudy, readTimetable, saveRain, takeClassReminder, takeEveningMessage, toMs } from '../src/study';
import { readTable } from '../src/timetable';
import { HCMUT_2020, HCMUT_2024, HCMUT_POSTGRAD, HUST, UIT } from './timetables';

const show = (t: ReturnType<typeof readTable>) => t!.classes.map((c) => `${c.weekday} ${c.start}-${c.end} ${c.subject} | ${c.room} | ${c.said ?? ''}`);
/** ISO week number: what HCMUT's undergraduate tables count in. */
const isoWeek = (ms: number) => {
  const thursday = atDay(mondayOf(ms), 3);
  const year = new Date(thursday).getFullYear();
  return 1 + Math.round((thursday - atDay(mondayOf(new Date(year, 0, 4).getTime()), 3)) / (7 * 86_400_000));
};

describe('a copied table', () => {
  it.each([
    ['HCMUT 2020', HCMUT_2020, 5, 1],
    ['HCMUT 2024', HCMUT_2024, 8, 2],
    ['HCMUT postgraduate', HCMUT_POSTGRAD, 3, 0],
    ['HUST', HUST, 4, 0],
    ['UIT', UIT, 3, 1],
  ])('%s: every class with a day and hours is read, the rest is given back', (_, text, classes, unread) => {
    const t = readTimetable(text);
    expect([t.classes.length, t.unread.length]).toEqual([classes, unread]);
  });

  it('HCMUT: hours from the table, weeks over New Year, the date of the first week asked for', () => {
    const t = readTable(HCMUT_2020)!;
    expect(t.ask).toBe(42);
    expect(t.classes.every((c) => c.weeks === undefined)).toBe(true);
    expect(t.unread[0]).toMatch(/^MI1003 · Giáo dục quốc phòng/);
    const known = readTable(HCMUT_2020, '2020-10-14')!; // any day of it
    expect(known.ask).toBeUndefined();
    expect(show(known)[1]).toBe('2 420-590 Giải tích 1 | H1-304 | tuần 42-44, 49-50, 52-53 và 1-3, từ 13/10 đến 19/1');
    expect(known.classes[1]!.weeks!.slice(-4)).toEqual(['2020-12-28', '2021-01-04', '2021-01-11', '2021-01-18']);
  });

  it('takes the date from the page when it says which week a day is in', () => {
    expect(readTable(HCMUT_2024)).not.toHaveProperty('ask');
    expect(show(readTable(HCMUT_2024))[0]).toBe('1 900-1070 Bóng đá (Học phần 2) | TT THE DUC THE THAO | tuần 2-5, 8-10, 16-17 và 19-23, từ 8/1 đến 3/6');
  });

  it('keeps one course in two rooms, each in its own weeks', () => {
    expect(show(readTable(HCMUT_POSTGRAD)).slice(0, 2)).toEqual([
      '0 570-720 Xử lý ngôn ngữ tự nhiên | Trực tuyến | tuần 1-5, từ 10/9 đến 8/10',
      '0 570-720 Xử lý ngôn ngữ tự nhiên | 601B4 | tuần 6-10, từ 15/10 đến 12/11',
    ]);
    const s = new Store(':memory:');
    s.addClasses(readTable(HCMUT_POSTGRAD)!.classes);
    expect(s.classes()).toHaveLength(3);
  });

  it('HUST: "0920-1145" and odd weeks', () => {
    const t = readTable(HUST, '2025-02-10')!;
    expect(readTable(HUST)!.ask).toBe(24);
    expect(show(t).slice(0, 2)).toEqual(['5 560-705 Tư tưởng Hồ Chí Minh | D3-5-501 | tuần 25, 27, 29, 31, 33, 35, 37, 39 và 41, từ 21/2 đến 13/6', '3 405-605 Technical Writing and Presentation | C7-103 | tuần 24-31 và 33-41, từ 12/2 đến 11/6']);
  });

  it('UIT: "678910" is five periods; every other week without a date is not guessed', () => {
    const t = readTable(UIT)!;
    expect(t.classes.map((c) => c.periods)).toEqual(['1-3', '6-10', '12-14']);
    expect(t.unread[0]).toMatch(/CE005\.R11/);
    expect(t.notes).toEqual([expect.stringContaining('chỉ ghi tiết'), expect.stringContaining('mọi tuần')]);
  });

  const table = (head: string, ...rows: string[]) => readTable([head, ...rows].join('\n').replace(/ \| /g, '\t'), '2027-01-04')!;
  it.each([
    ['1-8,10-16', 'tuần 1-8 và 10-16, từ 4/1 đến 19/4'],
    ['Tuần 1 đến 3', 'tuần 1-3, từ 4/1 đến 18/1'],
    ['1; 3; 5', 'tuần 1, 3 và 5, từ 4/1 đến 1/2'],
    ['1234567--012', 'tuần 1-7 và 10-12, từ 4/1 đến 22/3'],
    ['---4567890', 'tuần 4-10, từ 4/1 đến 15/2'], // the date asked for is that of week 4
    ['05/01/2027 - 26/01/2027', 'từ 11/1 đến 25/1'], // the class is on Mondays, the 4th is before it begins
    ['1-15 (lẻ)', null],
    ['8-1', null],
    ['60', null],
    ['', null],
    ['31/02/2027 - 01/03/2027', null],
  ])('weeks "%s"', (cell, said) => {
    const t = table('Thứ | Tiết | Môn học | Phòng | Tuần học', `2 | 1-3 | Giải tích | D9 | ${cell}`);
    expect(t.classes[0]?.said ?? null).toBe(said);
    expect(t.unread).toHaveLength(said ? 0 : 1);
  });

  it.each([
    ['2-4', '2-4'], ['3', '3'], ['12', '1-2'], ['10', '10'], ['1,2,3', '1-3'], ['1234--------', '1-4'], ['-----6789---', '6-9'],
    ['1,2,5', null], ['16', null], ['0-0', null], ['4-2', null], ['sáng', null],
  ])('periods "%s"', (cell, periods) => {
    expect(table('Thứ | Tiết | Môn học', `2 | ${cell} | Giải tích`).classes[0]?.periods ?? null).toBe(periods);
  });

  it('never works the hours out when the table has some that it cannot read, and never reads a row one column off', () => {
    const t = table('Thứ | Tiết | Giờ học | Môn học | Phòng', '2 | 1-3 | chiều | Giải tích | D9', '3 | 7:00 - 9:30 | Vật lý | D3', '4 | 1-3 | 7h30-9h45 | Cơ học | D5');
    expect(show(t)).toEqual(['3 450-585 Cơ học | D5 | ']);
    expect(t.unread).toEqual(['2 · 1-3 · chiều · Giải tích · D9', '3 · 7:00 - 9:30 · Vật lý · D3']);
  });

  it('every other week from a first to a last day', () => {
    const t = table('Môn học | Thứ | Tiết | Cách tuần | NBD | NKT', 'Mạng máy tính | 3 | 678 | 2 | 05/01/2027 | 28/02/2027');
    expect(t.classes[0]).toMatchObject({ said: 'hai tuần một buổi, từ 5/1 đến 16/2', weeks: ['2027-01-04', '2027-01-18', '2027-02-01', '2027-02-15'] });
  });

  it('weeks before and after New Year without places: the later ones are not guessed', () => {
    const t = table('Thứ | Tiết | Môn học | Tuần', '2 | 1-3 | Giải tích | 45-52', '3 | 1-3 | Vật lý | 1-3');
    expect([t.classes.map((c) => c.subject), t.unread.length]).toEqual([['Giải tích'], 1]);
  });

  it('is no table: lines as before', () => {
    expect(readTable('Thứ 2\ttiết 1-3\tGiải tích\tD9')).toBeNull();
    expect(readTimetable('thứ 3 tiết 1-3 Giải tích phòng D9').classes).toHaveLength(1);
  });
});

describe('the reminders of a whole term', () => {
  it('155 of 155 meetings and none of the 77 weeks between them that a class does not run', () => {
    let right = 0;
    let wrong = 0;
    let weekly = 0;
    const term = (text: string, week: string | undefined, weekOf: (ms: number) => number) => {
      const s = new Store(':memory:');
      s.addClasses(readTable(text, week)!.classes);
      // the numbers as they stand in the rows, not as the reader took them
      const listed = text.split('\n').map((l) => l.split('\t')).filter((c) => c.some((x) => /\|/.test(x)));
      const all = s.classes();
      for (const k of all) weekly += Math.round((toMs(k.weeks!.at(-1)!) - toMs(k.weeks![0]!)) / (7 * 86_400_000)) + 1;
      const last = Math.max(...all.map((k) => toMs(k.weeks!.at(-1)!)));
      for (let d = atDay(Math.min(...all.map((k) => toMs(k.weeks![0]!))), -14); d < atDay(last, 21); d = atDay(d, 1)) {
        for (const start of [...new Set(all.map((k) => k.start))].sort((a, b) => a - b)) {
          const at = new Date(d).setHours(0, start - 15);
          const said = takeClassReminder(s, at - 1000, at);
          if (!said) continue;
          const row = listed.some((c) => c.some((x) => said.includes(x.replace(/^\(.*?\) - /, '')) && x.length > 5) && c.some((x) => x.includes('|') && x.split('|').some((n) => n && Number(n) === weekOf(d))));
          if (row) right++;
          else wrong++;
        }
      }
    };
    term(HCMUT_2020, '2020-10-12', isoWeek);
    term(HCMUT_2024, undefined, isoWeek);
    term(HCMUT_POSTGRAD, undefined, (d) => Math.round((mondayOf(d) - toMs('2023-09-04')) / (7 * 86_400_000)) + 1);
    expect({ right, wrong, weekly }).toEqual({ right: 155, wrong: 0, weekly: 232 });
  });
});

describe('a class with weeks, everywhere it is spoken of', () => {
  // Giải tích on Fridays in the weeks of 21/12 and 4/1, not in that of 28/12; Vật lý every Friday
  const NOW = new Date(2026, 11, 24, 10, 0).getTime();
  const setup = () => {
    const s = new Store(':memory:');
    s.addClasses([
      { weekday: 5, start: 420, end: 570, periods: null, subject: 'Giải tích', room: 'D9', weeks: ['2026-12-21', '2027-01-04'] },
      { weekday: 5, start: 780, end: 900, periods: null, subject: 'Vật lý', room: 'D3' },
    ]);
    return { s, say: (t: string, now = NOW) => new Study(s, () => now).run(parseStudy(t, now, ['Giải tích', 'Vật lý'])!).text };
  };
  const JAN1 = new Date(2027, 0, 1).getTime();

  it('answers', () => {
    const { say } = setup();
    expect(say('mai học gì')).toContain('2 lớp');
    expect(say('ngày 1/1 học gì')).toBe('Thứ sáu 1/1 sếp có 1 lớp: 13:00–15:00 Vật lý phòng D3.');
    expect(say('ngày 1/1 có Giải tích không')).toMatch(/^Không, .*buổi tới là mai 7:00/);
    expect(say('hôm nào có Giải tích', new Date(2026, 11, 26, 9).getTime())).toContain('8/1');
    expect(say('tuần sau học gì')).toBe('Thứ sáu: 13:00–15:00 Vật lý phòng D3. Tuần sau không học Giải tích');
    expect(say('thời khoá biểu')).toContain('Giải tích');
    expect(say('thời khoá biểu', new Date(2027, 1, 1, 9).getTime())).not.toContain('Giải tích');
  });

  it('messages, rain and the study plan', () => {
    const { s } = setup();
    const eve = atDay(JAN1, -1) + 20 * 3_600_000;
    saveRain(s, [{ at: new Date(2027, 0, 1, 7).getTime(), pct: 90 }], eve);
    const text = takeEveningMessage(s, eve - 1000, eve)!.text;
    expect(text).toContain('Mai sếp có 1 lớp: 13:00 Vật lý');
    expect(text).not.toMatch(/Giải tích|mưa/);
    expect(briefingParts(s, JAN1 + 6 * 3_600_000, 'vi')[0]).toMatch(/^Hôm nay có 1 lớp: 13:00 Vật lý/);
    expect(takeClassReminder(s, JAN1 + 404 * 60_000, JAN1 + 405 * 60_000)).toBeNull();
    expect(takeClassReminder(s, JAN1 + 764 * 60_000, JAN1 + 765 * 60_000)).toContain('Vật lý');
  });

  it('the study plan uses an evening whose class does not run that week', () => {
    const plan = (day: number) => {
      const s = new Store(':memory:');
      s.addClass({ weekday: 5, start: 19 * 60, end: 21 * 60, periods: null, subject: 'Tiếng Anh', room: null, weeks: ['2026-12-21'] });
      const now = new Date(2026, 11, day, 16).getTime();
      s.addDeadline('đồ án', dayOf(atDay(now, 1)), [], now);
      return new Study(s, () => now).run({ do: 'plan' });
    };
    expect(plan(25).hold).toBeUndefined();
    expect(plan(32).hold).toMatchObject({ said: expect.stringContaining('19:30') });
  });

  it('one day off or changed', () => {
    const { s, say } = setup();
    expect(say('ngày 1/1 nghỉ Giải tích')).toContain('tuần đó môn này không học');
    expect(s.classChanges('2026-01-01')).toEqual([]);
    expect(say('ngày 1/1 nghỉ học cả ngày')).toContain('nghỉ 1 lớp: Vật lý');
    expect(say('mai nghỉ Giải tích')).toContain('Đã ghi');
    expect(say('mai học gì')).toContain('Giải tích nghỉ');
  });

  it('a second paste: only what meets in a week is replaced, and it is said', () => {
    const { s } = setup();
    const c = { weekday: 5, start: 420, end: 570, periods: null, subject: 'Cơ học', room: null };
    expect(newClasses(s, [{ ...c, weeks: ['2026-12-28'] }]).replaces).toEqual([]);
    expect(newClasses(s, [{ ...c, weeks: ['2027-01-04'] }]).replaces.map((k) => k.subject)).toEqual(['Giải tích']);
    expect(newClasses(s, [c]).replaces.map((k) => k.subject)).toEqual(['Giải tích']);
    s.addClass({ ...c, weeks: ['2026-12-28'] });
    expect(s.classes()).toHaveLength(3);
  });

  it('in the chat: the table is one line there, and a date is asked for before anything is held', () => {
    const { s } = setup();
    const chat = (t: string) => new Study(s, () => NOW).run(parseStudy(t, NOW)!);
    const rows = 'Thứ\tTiết\tMôn học\tTuần; 2\t1-3\tCơ học\t1-8';
    const no = chat(rows);
    expect([no.ok, no.hold]).toEqual([false, undefined]);
    expect(no.text).toContain('"Tuần 1: ngày/tháng/năm"');
    const yes = chat(`Tuần 1: 4/1/2027; ${rows}`);
    expect(yes.hold).toMatchObject({ do: 'class_save', said: expect.stringContaining('tuần 1-8, từ 4/1 đến 22/2') });
    expect(dayOf(NOW)).toBe('2026-12-24');
  });
});
