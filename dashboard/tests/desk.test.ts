// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { CommandRow, Part, StudyData, SystemInfo } from '../src/api';
import { MqttSource } from '../src/data/mqtt-source';
import type { MqttLikeClient } from '../src/data/mqtt-source';
import type { Snapshot } from '../src/data/types';
import { sentence } from '../src/desk/done';
import { SHINE, column, cover, left, same, stand, standing, until } from '../src/desk/Panels';
import type { Panel } from '../src/desk/Panels';
import { show } from '../src/desk/ring';
import { arrange, place, site } from '../src/desk/Show';
import { sky } from '../src/desk/sky';
import { agenda, headline } from '../src/desk/screens/Today';
import { level, summary, warnings } from '../src/desk/screens/System';
import { dayText, fold, inText, lunar } from '../src/desk/text';
import { HIDDEN, asked, fixable, turns, where } from '../src/desk/turns';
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
    expect([1, 28 * 60_000, 60 * 60_000, 185 * 60_000].map(inText)).toEqual(['1 phút nữa', '28 phút nữa', '1 giờ nữa', '3 giờ 5 phút nữa']);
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
    expect(l.map((t) => [t.id, t.voice, t.llm])).toEqual([['APP-1', false, 0], ['VOICE-1', true, 0]]);
  });
  it('"Sửa" stands on the last spoken sentence only, and never on a private one', () => {
    const heard = (id: string, ts: number) => ({ type: 'heard', id, text: `câu ${id}`, ts }) as const;
    let l = turns([], heard('VOICE-1', 1));
    expect(fixable(l)).toBeUndefined(); // not known yet whether it is private
    l = turns(l, { type: 'log', rows: [row('VOICE-1', { ts: 1 }), row('APP-1', { ts: 2 })] });
    expect(fixable(l)).toBe('VOICE-1'); // the typed one after it has none
    l = turns(turns(l, heard('VOICE-2', 9)), { type: 'log', rows: [row('VOICE-2', { ts: 9, text: HIDDEN, answer: HIDDEN })] });
    expect(l.at(-1)!.text).toBe('câu VOICE-2'); // its words are still on the screen
    expect(fixable(l)).toBeUndefined();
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
    { id: 2, text: 'Hôm nay là hạn: báo cáo', at: at(24, 19) },
  ] as never;
  const none = { next: null } as unknown as Snapshot;
  const say = (day: object, now: number, snap = none) => headline(day as never, agenda(snap, day as never, now), now);

  it('the day in order, and a deadline shows once: its own reminders stay out', () => {
    const snap = { next: { title: 'thi', detail: null, at: at(26, 7) } } as unknown as Snapshot;
    expect(agenda(snap, { study: { data: study }, reminders: { data: reminders } } as never, NOW).map((i) => i.title)).toEqual(['Giải tích', 'Mạng', 'gọi về nhà', 'thi']);
    // the deadlines did not load: the reminder is then all that is known about it
    expect(agenda(none, { study: { error: 'x' }, reminders: { data: reminders } } as never, NOW)).toHaveLength(2);
  });
  it('the class the brain sends as the next thing stands once', () => {
    const first = agenda(none, { study: { data: study }, reminders: { data: [] } } as never, NOW)[0]!;
    const snap = { next: { title: first.title, detail: 'D9', at: first.at } } as unknown as Snapshot;
    expect(agenda(snap, { study: { data: study }, reminders: { data: [] } } as never, NOW).filter((i) => i.title === first.title)).toHaveLength(1);
  });
  it('a countdown is said as one, not as a reminder whose text is "Hết giờ: …"', () => {
    const day = (text: string) => ({ study: { data: { classes: [], deadlines: [] } }, reminders: { data: [{ id: 1, text, at: NOW + 20 * 60_000 }] } });
    expect(say(day('Hết giờ: luộc trứng'), NOW)).toBe('20 phút nữa hết giờ luộc trứng.');
    expect(say(day('Hết giờ (20 phút)'), NOW)).toBe('20 phút nữa hết giờ hẹn 20 phút.');
    expect(agenda(none, day('Hết giờ: luộc trứng') as never, NOW)[0]).toMatchObject({ title: 'luộc trứng', sub: 'Sếp hẹn giờ' });
  });
  it('a deadline that has passed is still listed, and is not said to be today', () => {
    const late = { ...study, classes: [], deadlines: [{ id: 9, title: 'báo cáo lab', day: '2026-12-23' }] };
    expect(headline({ study: { data: late }, reminders: { data: [] } } as never, [], NOW)).toBe('Hôm nay sếp không còn việc nào em biết.');
  });
  it('past is not the same as done: only a class says when it ends', () => {
    const snap = { next: { title: 'họp nhóm', detail: null, at: at(24, 10) } } as unknown as Snapshot;
    const day = { study: { data: study }, reminders: { data: [{ id: 1, text: 'gọi mẹ', at: at(24, 10, 20) }] } } as never;
    expect(agenda(snap, day, NOW).slice(0, 3).map((i) => `${i.title}: ${i.past}`)).toEqual(['Giải tích: Đã xong', 'họp nhóm: Đã tới giờ', 'gọi mẹ: Em đã nhắc']);
  });
  it('a class stays out in a week it does not run', () => {
    const [mang, ...others] = study.classes;
    const day = (weeks: string[]) => ({ study: { data: { ...study, classes: [{ ...mang!, weeks }, ...others] } }, reminders: { data: [] } }) as never;
    expect(agenda(none, day(['2026-12-21', '2027-01-04']), NOW).map((i) => i.title)).toEqual(['Giải tích', 'Mạng']);
    expect(agenda(none, day(['2026-12-14', '2026-12-28']), NOW).map((i) => i.title)).toEqual(['Giải tích']);
  });
  it('the large sentence: the next thing, what runs now, a deadline, then nothing left', () => {
    const day = { study: { data: study }, reminders: { data: reminders } };
    expect(say(day, at(24, 17, 32))).toBe('28 phút nữa sếp học Mạng, phòng B2.');
    expect(say(day, at(24, 18, 5))).toBe('Sếp đang học Mạng, phòng B2, tới 20:30.');
    expect(say({ study: { error: 'x' }, reminders: { data: [{ id: 1, text: 'gọi về nhà.', at: at(24, 20) }] } }, at(24, 19, 55))).toBe('5 phút nữa em nhắc sếp: gọi về nhà.');
    expect(say({ ...day, reminders: { data: [] } }, at(24, 21))).toBe('Hôm nay là hạn báo cáo.');
    expect(say({ study: { data: { classes: [], deadlines: [] } }, reminders: { data: [] } }, NOW)).toBe('Hôm nay sếp không còn việc nào em biết.');
  });
  it('a class cancelled today is shown as cancelled and is never what is next; a moved one stands at its new time', () => {
    const change = (id: number, day: string, c: object) => ({ day, id, off: false, start: 18 * 60, end: 20 * 60 + 30, periods: null, room: 'B2', ...c });
    const day = (...changes: object[]) => ({ study: { data: { ...study, deadlines: [], changes } }, reminders: { data: [] } });
    const off = day(change(1, '2026-12-24', { off: true }));
    expect(agenda(none, off as never, NOW).map((i) => [i.title, !!i.off])).toEqual([['Giải tích', false], ['Mạng', true]]);
    expect(say(off, at(24, 18, 5))).toBe('Hôm nay sếp không còn việc nào em biết.');
    expect(say(day(change(1, '2026-12-24', { start: 14 * 60, end: 16 * 60, room: 'D5' })), at(24, 13, 50))).toBe('10 phút nữa sếp học Mạng, phòng D5.');
    const span = { study: { data: { ...study, deadlines: [], changes: [change(2, '2026-12-24', { start: 7 * 60, end: 9 * 60 + 30, room: null })], daysOff: [{ from: '2026-12-23', to: '2026-12-24', name: null }] } }, reminders: { data: [] } };
    expect(agenda(none, span as never, NOW).map((i) => [i.title, !!i.off])).toEqual([['Giải tích', false], ['Mạng', true]]); // a day off, but for one class
    expect(agenda(none, span as never, at(25, 6)).map((i) => !!i.off)).toEqual([false]); // over
    expect(say(day(change(1, '2026-12-31', { off: true })), at(24, 17, 50))).toBe('10 phút nữa sếp học Mạng, phòng B2.'); // next week's change
  });
  it('a reminder or a deadline just taken off is not what is next, and one that is sent is gone', () => {
    const day = (mark: string) => ({ study: { data: { ...study, classes: [], deadlines: [{ ...study.deadlines[0]!, mark }] } }, reminders: { data: [{ id: 1, text: 'gọi về nhà', at: at(24, 20), mark }] } });
    expect(say(day('wait'), NOW)).toBe('Hôm nay sếp không còn việc nào em biết.');
    expect(agenda(none, day('wait') as never, NOW).map((i) => !!i.off)).toEqual([true]);
    expect(agenda(none, day('sent') as never, NOW)).toEqual([]);
  });
  it('dropping a reminder that comes again says it goes for good', () => {
    const data = ['mỗi ngày', 'thứ hai hằng tuần', 'ngày 5 hằng tháng', null].map((every, id) => ({ id, text: 'x', at: at(24, 20) + id, every }));
    expect(agenda(none, { study: {}, reminders: { data } } as never, NOW).map((i) => i.drop?.label)).toEqual(['Bỏ hẳn', 'Bỏ hẳn', 'Bỏ hẳn', 'Bỏ']);
  });
  it('the buttons say the sentence for that one item: a to-do by its name, also when the name is a number', () => {
    const p = (kind: 'deadline' | 'reminder' | 'todo', title = 'x') => sentence({ kind, id: 3, title });
    expect([p('deadline'), p('reminder'), p('todo', 'mua sữa'), p('todo', '5'), p('todo', 'số 12'), p('todo', 'gọi mẹ rồi')]).toEqual(['xong hạn 3', 'huỷ nhắc 3', 'xong việc mua sữa', 'xong 5', 'xong số 12', 'xong việc gọi mẹ rồi rồi']);
  });
  it('never says the day is clear when a list did not load', () => {
    expect(say({ study: { error: 'x' }, reminders: { data: [] } }, NOW)).toBe('Em chưa xem được lịch hôm nay.');
    expect(say({ study: {}, reminders: { data: [] } }, NOW)).toBe('Em đang xem lịch hôm nay…');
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

describe('Hệ thống', () => {
  const part = (id: string, up: boolean | null = true, problem: string | null = null): Part => ({ id, where: 'pi', up, version: null, since: null, seen: null, problem });
  it('what is not known is never well, the owner\'s own mic-off is no fault, and a warning is not a break', () => {
    expect([part('gate', null, 'chưa biết'), part('mic', false, 'tắt'), part('backup', true, 'chỉ trên Pi'), part('same-version', false, 'khác'), part('ui')].map((p) => level(p, 'off'))).toEqual(['unknown', 'off', 'look', 'look', 'ok']);
    expect(level(part('mic', false, 'rút'), 'missing')).toBe('bad');
    expect(level(part('ui', false), 'off')).toBe('bad'); // only the mic's own "off"
  });
  it('one sentence for the whole', () => {
    expect(summary([part('ui'), part('mic', false)], 'off', 0)).toBe('Mọi phần của em đang chạy tốt.');
    expect(summary([part('ui'), part('gate', null)], 'on', 0)).toBe('Em chưa thấy phần nào hỏng, còn 1 phần em chưa rõ.');
    expect(summary([part('ollama', true, 'thiếu model')], 'on', 1)).toBe('Không phần nào hỏng, có 2 chỗ nên xem.');
    expect(summary([part('ollama', false), part('backup', false), part('gate', null)], 'on', 3)).toBe('Có 2 phần hỏng hoặc tắt: trả lời bằng AI riêng, sao lưu, còn 1 phần em chưa rõ.');
    expect(summary([], 'on', 0)).toContain('chưa rõ'); // an older brain sends none
  });
  it('the warning line: each trouble once, not what is only worth a look, and not the PC twice', () => {
    const s = {
      parts: [part('voice', false, 'Giọng nói trên Pi không chạy.'), part('pc-agent', false, 'Máy tính đang tắt.'), part('same-version', false, 'Khác bản.')],
      now: 11.5 * 86_400_000,
      health: { diskFreePct: 4, problems: [{ key: 'svc-vega-voice', title: 'x', detail: 'x' }, { key: 'watch', title: 'Pi 3 im lặng', detail: 'x', level: 'normal', since: 0 }] },
    } as unknown as SystemInfo;
    const snap = { mic: null, pc: { online: false, disk: null } } as unknown as Snapshot;
    expect(warnings(s, snap)).toMatchObject([{ title: 'Giọng nói trên Pi không chạy', urgency: 'medium' }, { title: 'Pi 3 im lặng, lần cuối thấy 1/1', urgency: 'normal' }]);
    const lost = { key: 'db-damaged', title: 'brain.db bị hỏng', detail: 'x', level: 'high', since: s.now } as const;
    expect(warnings({ ...s, health: { ...s.health!, problems: [lost] } }, snap)[0]).toMatchObject({ title: 'brain.db bị hỏng', urgency: 'high' }); // before a part that is down
    expect(warnings({ ...s, parts: undefined }, snap)).toHaveLength(2); // an older brain: the health problems as before
  });
});

describe('vừa chiếu vừa nói (brief 0050)', () => {
  it('the card being read is first, the next one waits nearest, and all stand side by side at the end', () => {
    expect([0, 1, 2].map((i) => place(i, 0, 3))).toEqual([0, 1, 2]);
    expect([0, 1, 2].map((i) => place(i, 2, 3))).toEqual([1, 2, 0]);
    expect([0, 1, 2].map((i) => place(i, 3, 3))).toEqual(['all', 'all', 'all']);
    expect(place(0, 1, 1)).toBe(0); // a song stays as it is
  });
  it('nothing leaves the window, covers the orb or covers another, with the orb in any corner and the window of any size', () => {
    const boxes = [];
    for (const [W, H] of [[1000, 660], [911, 485], [640, 440], [480, 400]] as const)
      for (const x of [168, W - 168])
        for (const y of [168, H - 168])
          for (const pics of [[true], [false], [false, false], [true, false, true], [false, false, false, false], [true, true, true, true]])
            for (let at = 0; at <= pics.length; at++)
              for (const say of ['Ngắn.', 'Một câu dài. '.repeat(20)]) {
                const orb = { x, y, r: 72 };
                const plan = arrange(W, H, orb, pics, at, say);
                const all = [{ ...plan.bar, w: plan.w }, ...plan.cards.flatMap((c) => (c ? [{ x: c.x, y: c.y, w: plan.w * c.s, h: c.h * c.s }] : []))];
                const hit = all.some((a, i) => a.x < 0 || a.y < 0 || a.x + a.w > W || a.y + a.h > H || Math.hypot(Math.max(a.x - x, 0, x - a.x - a.w), Math.max(a.y - y, 0, y - a.y - a.h)) < 72 || all.some((b, j) => j > i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
                if (hit || (W > 900 && !plan.cards[Math.min(at, pics.length - 1)])) boxes.push({ W, H, x, y, pics, at, say: say.length, all });
              }
    expect(boxes.slice(0, 2)).toEqual([]);
  });
  it('with nothing allowed to move, only the card being read is there', () => {
    const cards = arrange(1000, 660, { x: 832, y: 492, r: 72 }, [true, true, true], 1, 'Câu.', { calm: true }).cards;
    expect(cards.map(Boolean)).toEqual([false, true, false]);
  });
  it('only an https page can be opened', () => {
    expect(site('https://www.vat-ly.example/a?b')).toBe('vat-ly.example');
    for (const url of ['http://vat-ly.example/', 'javascript:alert(1)', '/show/abc', '']) expect(site(url), url).toBeNull();
  });
});

describe('the panels over the programs', () => {
  it('a panel and the timers stay in the window, off the orb and off each other, with the orb in any corner', () => {
    const wrong = [];
    for (const [W, H] of [[1000, 660], [911, 560]] as const)
      for (const r of [60, 72])
        for (const x of [124, 168, W - 168, W - 124])
          for (const y of [124, 168, H - 168, H - 124])
            for (const h of [96, 374, H - 48])
              for (const n of [1, 2, 3]) {
                const p = stand(W, H, { x, y, r }, 640, h);
                const { size, tops } = column(H, { x, y, r }, n);
                const all = [{ ...p, h }, ...tops.map((top) => ({ x: x - size / 2, y: top, w: size, h: size + 26 }))];
                if (size < 56 || p.w < 400 || all.some((a, i) => a.x < 0 || a.y < 0 || a.x + a.w > W || a.y + a.h > H || Math.hypot(Math.max(a.x - x, 0, x - a.x - a.w), Math.max(a.y - y, 0, y - a.y - a.h)) < r || all.some((b, j) => j > i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h))) wrong.push({ W, H, r, x, y, h, n, size, all });
              }
    expect(wrong.slice(0, 2)).toEqual([]);
  });
  it('a panel keeps off the text cursor and the mouse: over them, under them, or farther from the orb', () => {
    const orb = { x: 876, y: 536, r: 72 };
    const covers = (p: { x: number; y: number; w: number }, h: number, a: { x: number; y: number; w: number; h: number }) => p.x < a.x + a.w && a.x < p.x + p.w && p.y < a.y + a.h && a.y < p.y + h;
    const at = (x: number, y: number) => ({ x, y, w: 2, h: 22 });
    const usual = stand(1000, 660, orb, 492, 242);
    expect(stand(1000, 660, orb, 492, 242, at(100, 100))).toEqual(usual); // not in its way
    for (const a of [at(500, 440), at(500, 590), at(300, 380), at(740, 560)]) {
      const p = stand(1000, 660, orb, 492, 242, a);
      expect(covers(p, 242, a)).toBe(false);
      expect([p.x >= 0, p.y >= 0, p.x + p.w <= 1000, p.y + 242 <= 660, p.x + p.w < orb.x - orb.r]).toEqual([true, true, true, true, true]);
    }
    expect(stand(1000, 660, orb, 520, 600, at(500, 330))).toEqual(stand(1000, 660, orb, 520, 600)); // no room anywhere else
  });
  it('a timer that ran out shines on when the brain takes it off its list; one that was stopped goes at once', () => {
    const t = (id: number, end: number) => ({ id, text: `Hẹn ${id}`, start: 0, end });
    const [over, stopped, runs] = [t(1, 100_000), t(2, 160_000), t(3, 200_000)];
    expect(standing([runs], [over, stopped, runs], 100_200)).toEqual([runs, over]);
    expect(standing([over, runs], [], 100_000 + SHINE)).toEqual([runs]);
    expect(standing([t(1, 300_000)], [over], 100_200)).toEqual([t(1, 300_000)]); // the same one, set again
  });
  it('times and numbers read the Vietnamese way', () => {
    expect([358_000, 357_001, 1, 0, -5000, 3_600_000, 3_905_000].map(left)).toEqual(['5:58', '5:58', '0:01', '0:00', '0:00', '1:00:00', '1:05:05']);
    expect([show(-0.4), show(-5), show(71.46, 1), show(1240)]).toEqual(['0', '−5', '71,5', '1.240']);
  });
  it('how long until an item of the day', () => {
    const now = new Date(2026, 11, 26, 13, 15, 59);
    expect(['13:15', '13:16', '14:00', '15:15', '15:20'].map((at) => until(at, now))).toEqual(['ngay bây giờ', 'còn 1 phút', 'còn 45 phút', 'còn 2 giờ', 'còn 2 giờ 5 phút']);
  });
  it('newer numbers of the same things stay on their panel; another room, list or reminder is another panel', () => {
    const gauges = (title: string, ...labels: string[]): Panel => ({ kind: 'gauges', title, items: labels.map((label) => ({ label, value: 1, unit: '%', level: 'ok' })) });
    const weather = (hours: number): Panel => ({ kind: 'weather', title: 'Thời tiết', weather: { now: 27, min: 22, max: 31, code: 61, rain: Array.from({ length: hours }, () => ({ at: '16:00', pct: 40 })) } });
    const song = (title: string): Panel => ({ kind: 'music', title, artist: '', app: '', playing: true, pos_s: 0, dur_s: 1 });
    const remind: Panel = { kind: 'remind', id: 1, text: 'Uống thuốc', at: '13:15' };
    expect([same(gauges('Nhà', 'CPU'), gauges('Nhà', 'CPU')), same(weather(3), weather(3)), same(song('A'), song('B'))]).toEqual([true, true, true]);
    expect([same(gauges('Nhà', 'CPU'), gauges('Máy', 'CPU')), same(gauges('Máy', 'CPU'), gauges('Máy', 'CPU', 'RAM')), same(weather(3), weather(4)), same(remind, remind), same(song('A'), remind)]).toEqual([false, false, false, false, false]);
  });
  it('every WMO code has a sky', () => {
    expect([0, 2, 3, 45, 53, 63, 73, 81, 86, 95, 99, 42].map((c) => sky(c)[0])).toEqual(['clear', 'partly', 'cloudy', 'fog', 'drizzle', 'rain', 'snow', 'rain', 'snow', 'storm', 'storm', 'cloudy']);
  });
  it('a cover is only a JPEG or PNG inside the message', () => {
    expect(cover('data:image/png;base64,iVBORw0KGgo=')).toBeTruthy();
    for (const art of [undefined, '', 'https://a.example/x.jpg', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGI+', 'data:image/png;base64,AA==" onload="x']) expect(cover(art), String(art)).toBeUndefined();
  });
});
