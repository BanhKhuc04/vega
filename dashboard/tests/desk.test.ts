// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { problemText } from '../src/api';
import type { CommandRow, StudyData } from '../src/api';
import { MqttSource } from '../src/data/mqtt-source';
import type { MqttLikeClient } from '../src/data/mqtt-source';
import type { Snapshot } from '../src/data/types';
import { classesOn, summary, upcoming } from '../src/desk/screens/Today';
import { dayText, dueText, fold, lunar } from '../src/desk/text';
import { HIDDEN, asked, turns, where } from '../src/desk/turns';
import type { Turn } from '../src/desk/turns';

const at = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime(); // December 2026; the 24th is a Thursday
const NOW = at(24, 10, 30);

describe('dates in words', () => {
  it('Tết, and the days around a leap month, on the lunar calendar', () => {
    for (const [y, m, d] of [[2024, 2, 10], [2025, 1, 29], [2026, 2, 17], [2027, 2, 6], [2028, 1, 26], [2029, 2, 13], [2030, 2, 2]] as const) {
      expect(lunar(new Date(y, m - 1, d, 12).getTime()), `${y}`).toEqual({ day: 1, month: 1, leap: false });
      expect(lunar(new Date(y, m - 1, d - 1, 12).getTime()).month, `${y}`).toBe(12);
    }
    expect(lunar(new Date(2025, 6, 25, 12).getTime())).toEqual({ day: 1, month: 6, leap: true }); // 2025 had a leap sixth month
    expect(lunar(at(24, 12))).toEqual({ day: 16, month: 11, leap: false });
  });
  it('a day as people say it', () => {
    expect(dayText(at(24, 23), NOW)).toMatch(/hôm nay/i);
    expect(dayText(at(25), NOW)).toMatch(/ngày mai/i);
    expect(dueText('2026-12-24', NOW)).toBe('hôm nay');
    expect(dueText('2026-12-26', NOW)).toBe('còn 2 ngày');
  });
  it('the palette finds words typed without marks', () => expect(fold('Tập trung 25 phút Đèn')).toBe('tap trung 25 phut den'));
});

const row = (id: string, p: Partial<CommandRow> = {}): CommandRow => ({ id, ts: 5, text: `hỏi ${id}`, answer: `đáp ${id}`, ms: 12, llmCalls: 0, origin: 'owner', ...p }) as CommandRow;

describe('one timeline for typed and spoken', () => {
  it('joins a live question, its answer and the log by id', () => {
    let l: Turn[] = turns([], { type: 'sent', id: 'APP-1', text: 'mấy giờ rồi', ts: 1 });
    expect(l[0]).toMatchObject({ state: 'wait', voice: false });
    l = turns(l, { type: 'heard', id: 'VOICE-1', text: 'phòng ngủ mấy độ', ts: 2 });
    l = turns(l, { type: 'late', id: 'APP-1' });
    expect(l[0]!.state).toBe('late');
    l = turns(l, { type: 'answer', id: 'APP-1', text: '10:30', sources: [] });
    expect(turns(l, { type: 'late', id: 'APP-1' })[0]!.state).toBeUndefined(); // answered: no longer late
    l = turns(l, { type: 'log', rows: [row('VOICE-1'), row('APP-1'), row('rule', { origin: 'rule' as never })] });
    expect(l.map((t) => [t.id, t.voice, t.llm, t.ms])).toEqual([['APP-1', false, 0, 12], ['VOICE-1', true, 0, 12]]);
  });
  it('keeps the words on screen when the log hides a private answer', () => {
    const live = turns(turns([], { type: 'sent', id: 'a', text: 'đọc mail', ts: 1 }), { type: 'answer', id: 'a', text: 'có 2 thư', sources: [] });
    const rows = [row('a', { text: HIDDEN, answer: HIDDEN }), row('old', { ts: 0, answer: HIDDEN })];
    expect(turns(live, { type: 'log', rows }).map((t) => t.answer)).toEqual([HIDDEN, 'có 2 thư']);
  });
  it('says where an answer was written, never "local" when one call left the house', () => {
    const u = (...p: string[]) => where(p.map((provider) => ({ provider })) as never);
    expect([u(), u('ollama'), u('ollama', 'groq')]).toEqual(['none', 'local', 'cloud']);
  });
  it('knows a question that waits for a yes', () => {
    expect(asked('Xác nhận: khoá máy tính? Trả lời "có" trong 30 giây.')).toBe('khoá máy tính');
    expect(asked('Đã xác nhận: tắt đèn.')).toBeNull();
  });
});

describe('Hôm nay', () => {
  const study = {
    classes: [
      { id: 1, weekday: 4, start: 18 * 60, end: 20 * 60 + 30, subject: 'Mạng', room: 'B2' },
      { id: 2, weekday: 4, start: 7 * 60, end: 9 * 60 + 30, subject: 'Giải tích', room: null },
      { id: 3, weekday: 5, start: 7 * 60, end: 9 * 60, subject: 'Vật lý', room: null },
    ],
    deadlines: [{ id: 1, title: 'báo cáo', day: '2026-12-24' }],
  } as unknown as StudyData;
  const reminders = [
    { id: 1, text: 'gọi về nhà', at: at(24, 20) },
    { id: 2, text: 'đã qua', at: at(24, 9) },
  ] as never;

  it('today: classes in order; the summary counts only what is left', () => {
    expect(classesOn(study, NOW).map((c) => c.subject)).toEqual(['Giải tích', 'Mạng']);
    const items = upcoming({ next: { title: 'thi', at: at(26, 7) } } as unknown as Snapshot, reminders, NOW);
    expect(items.map((i) => i.title)).toEqual(['gọi về nhà', 'thi']);
    expect(summary({ study: { data: study }, reminders: { data: reminders } } as never, items, NOW)).toBe('Hôm nay sếp còn 1 lớp, 1 hạn nộp và 1 việc cần nhớ.');
  });
  it('nothing is claimed about a list that did not load', () => {
    expect(summary({ study: { error: 'x' }, reminders: { error: 'x' } } as never, [], NOW)).toBe('');
    expect(summary({ study: { error: 'x' }, reminders: { data: [] } } as never, [], NOW)).toBe('');
  });
});

it('commands typed in the app carry APP ids, so the brain log can count them', async () => {
  const publish = vi.fn();
  const on: Record<string, () => void> = {};
  const client = { on: (e: string, cb: () => void) => void (on[e] = cb), subscribe() {}, publish, end() {} } as unknown as MqttLikeClient;
  const src = new MqttSource({ url: 'ws://x', factory: async () => client, now: () => 1000, warn: vi.fn(), idPrefix: 'APP' });
  src.start();
  await Promise.resolve();
  await Promise.resolve();
  on.connect?.();
  src.sendCommand('mấy giờ rồi');
  expect(JSON.parse(publish.mock.calls.at(-1)![1] as string).id).toMatch(/^APP-/);
});

it('every health problem the brain can report has Vietnamese words', () => {
  const src = readFileSync(resolve(import.meta.dirname, '../../brain/src/health.ts'), 'utf8');
  const found = [...src.matchAll(/key: '([a-z-]+)', title: '([^']+)'/g)];
  expect(found.length).toBeGreaterThan(8);
  for (const [, key, title] of found) expect(problemText({ key: key!, title: title!, detail: 'ENGLISH' }, { backup: null } as never), key).not.toContain('ENGLISH');
});
