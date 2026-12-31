import { describe, expect, it } from 'vitest';
import { savesDue } from '../src/onscreen';
import { dueOnScreen, parseStudy, readDue } from '../src/study';
import { Store } from '../src/store';
import type { PcQueryResult } from '@vega/contract';
import { makeAgent } from './harness';

const NOW = new Date(2026, 11, 31, 19).getTime(); // a Thursday
const due = (text: string) => {
  const d = readDue(text, NOW);
  return d && `${d.title} | ${d.day}${d.word ? ` | ${d.word}` : ''}`;
};

describe('a weekday and its date', () => {
  it('the date says which week', () => {
    const add = (t: string) => { const c = parseStudy(t, NOW); return c?.do === 'deadline_add' ? `${c.title} ${c.day}` : c; };
    expect(add('thứ sáu 15/1 nộp báo cáo lab')).toBe('báo cáo lab 2027-01-15');
    expect(add('hạn báo cáo nhóm thứ sáu 8/1')).toBe('báo cáo nhóm 2027-01-08');
    expect(add('nộp đồ án thứ hai ngày 18/1')).toBe('đồ án 2027-01-18');
    expect(add('nộp đồ án thứ hai, 18/1/2027')).toBe('đồ án 2027-01-18');
    expect(add('nộp đồ án thứ hai')).toBe('đồ án 2027-01-04');
  });
});

describe('"ghi hạn này": the deadline the mouse is on', () => {
  it('asked for in these words', () => {
    for (const t of ['ghi hạn này', 'lưu hạn này giúp tôi', 'Ghi lại deadline này', 'em ơi lưu cho tôi cái hạn này', 'thêm hạn nộp này', 'save this deadline']) expect(savesDue(t), t).toBe(true);
    for (const t of ['hạn này là gì', 'ghi hạn báo cáo thứ sáu', 'xoá hạn này', 'ghi việc này']) expect(savesDue(t), t).toBe(false);
  });

  it.each([
    ['Các em nhớ nộp báo cáo nhóm môn Kinh tế lượng trước 23h59 thứ sáu 8/1 nhé!', 'báo cáo nhóm môn Kinh tế lượng | 2027-01-08'],
    ['Thông báo: Hạn nộp bài tập lớn là 23:59 ngày 05/01/2027.', 'bài tập lớn | 2027-01-05'],
    ['Assignment 2 is due Friday, 8 January 2027, 11:59 PM', 'Assignment 2 | 2027-01-08'],
    ['Lab report due Jan 12', 'Lab report | 2027-01-12'],
    ['Đến hạn: Thứ sáu, 8 Tháng 1 2027, 11:59 PM', ' | 2027-01-08'],
    ['Opened: Friday, 1 January 2027, 12:00 AM Due: Friday, 15 January 2027, 11:59 PM', ' | 2027-01-15'],
    ['Buổi học 4/1 nghỉ. Tiểu luận Triết nộp chậm nhất 20/1 (thứ tư) trên LMS.', 'Tiểu luận Triết | 2027-01-20'],
    ['mai nộp slide thuyết trình nhé cả nhà', 'slide thuyết trình | 2027-01-01 | mai'],
    ['Due 2027-01-09', ' | 2027-01-09'],
    ['Mọi người ơi, thầy bảo deadline bài tập tuần 3 dời sang thứ hai 11/1, nộp trên Teams nha', 'bài tập tuần 3 | 2027-01-11'],
    ['BTVN chương 2: bài 5, 7, 9 trang 30, hạn 5/1', 'BTVN chương 2: bài 5, 7, 9 trang 30 | 2027-01-05'],
    ['Quiz 3 closes January 9, 2027 at 11:59 PM', 'Quiz 3 | 2027-01-09'],
    ['Lịch thi cuối kỳ Giải tích 1: 7h30 sáng 12/1/2027, phòng D9-301', 'Lịch thi cuối kỳ Giải tích 1 | 2027-01-12'],
    ['[THÔNG BÁO] V/v nộp học phí kỳ 2 trước ngày 15/01/2027', 'học phí kỳ 2 | 2027-01-15'],
  ])('%s', (text, want) => {
    expect(due(text)).toBe(want);
  });
  it('words with no day are no deadline', () => {
    for (const t of ['Giải tích 1 - chương 3', 'v2.0 released', '10:30 AM', '']) expect(due(t), t).toBeNull();
  });

  it('the name comes from beside the date, and nothing is kept without one, twice, or when it has passed', () => {
    const store = new Store(':memory:');
    expect(dueOnScreen(store, ['Due: Friday, 8 January 2027, 11:59 PM'], ['Assignment 2: Linked lists'], NOW)).toMatchObject({ hold: { do: 'deadline_add', title: 'Assignment 2: Linked lists', day: '2027-01-08' } });
    expect(dueOnScreen(store, ['Assignment 2'], ['Due: 8/1/2027'], NOW)).toMatchObject({ hold: { title: 'Assignment 2', day: '2027-01-08', said: 'Ghi hạn Assignment 2, thứ sáu 8/1 (còn 8 ngày).' } });
    expect(dueOnScreen(store, ['nộp slide mai'], [], NOW)).toMatchObject({ hold: { said: 'Ghi hạn slide, thứ sáu 1/1 (mai): ở đó viết "mai", em tính từ hôm nay.' } });
    store.addDeadline('Assignment 2', '2027-01-08', [], NOW);
    expect(dueOnScreen(store, ['Assignment 2 due 8/1/2027'], [], NOW)).toMatchObject({ text: expect.stringContaining('em ghi rồi') });
    expect(dueOnScreen(store, ['Nộp báo cáo trước 28/12'], [], NOW)).toMatchObject({ text: expect.stringContaining('đã qua') });
    expect(dueOnScreen(store, ['8/1/2027'], [], NOW)).toMatchObject({ text: expect.stringContaining('không rõ của bài nào') });
    expect(dueOnScreen(store, [], [], NOW)).toMatchObject({ text: expect.stringContaining('không thấy ngày') });
  });
});

describe('"ghi hạn này", said to VEGAS', () => {
  const said = (t: string, id: string) => ({ id, text: t, origin: 'owner' as const });
  const page = (line: string): NonNullable<PcQueryResult['look']> => ({ app: 'Chrome', title: 'Zalo', lines: [{ t: line, b: [40, 300, 700, 30] }], cursor: [200, 310] });
  const setup = (line: string) => {
    const lines: string[] = [];
    const h = makeAgent({ deps: { now: () => NOW, log: (m) => lines.push(m) } });
    h.pcq.reply = (what) => (what === 'look' ? { ok: true, look: page(line) } : null);
    return { ...h, lines };
  };
  it('a card first, saved on "có", with no AI and none of its words in the log', async () => {
    const h = setup('Các em nộp báo cáo nhóm trước 23h59 thứ sáu 8/1 nhé');
    expect(await h.agent.handle(said('ghi hạn này', 'A'))).toMatchObject({ path: 'confirm', answer: 'Ghi hạn báo cáo nhóm, thứ sáu 8/1 (còn 8 ngày). Sếp đồng ý không?', llmCalls: 0 });
    expect(h.store.deadlines('2026-01-01', '2028-01-01')).toEqual([]);
    expect((await h.agent.handle(said('có', 'B'))).answer).toContain('Đã ghi hạn #1: báo cáo nhóm, thứ sáu 8/1');
    expect(h.store.deadlines('2026-01-01', '2028-01-01')).toMatchObject([{ title: 'báo cáo nhóm', day: '2027-01-08' }]);
    expect(h.llm.calls).toBe(0);
    expect(h.lines.join('\n')).not.toContain('báo cáo nhóm');
  });
  it('"không" keeps nothing, and from Telegram the screen is not read', async () => {
    const h = setup('Nộp báo cáo nhóm trước 8/1');
    await h.agent.handle(said('lưu deadline này', 'A'));
    await h.agent.handle(said('không', 'B'));
    await h.agent.handle({ ...said('ghi hạn này', 'C'), remote: true });
    expect(h.queries).toEqual(['look']);
    expect(h.store.deadlines('2026-01-01', '2028-01-01')).toEqual([]);
  });
});
