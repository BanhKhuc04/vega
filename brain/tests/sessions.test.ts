import { describe, expect, it } from 'vitest';
import { Assistant } from '../src/assistant';
import type { AgentDeps } from '../src/agent';
import { routeIntent } from '../src/intent';
import { routeLocal } from '../src/local';
import { parseStudy } from '../src/study';
import { makeAgent } from './harness';

const NOW = new Date(2026, 11, 24, 10, 0).getTime(); // Thursday
const MIN = 60_000;
let seq = 0;
const owner = (text: string) => ({ id: `UI-${++seq}`, text, origin: 'owner' as const });

/** An agent with a real assistant on one clock; `restart` gives a new assistant on the same store. */
function home() {
  const clock = { now: NOW };
  const log: string[] = [];
  const t = makeAgent({ deps: { now: () => clock.now, log: (m) => log.push(m) }, config: { ratePerMin: 100 } });
  t.store.addClass({ weekday: 1, start: 420, end: 570, periods: null, subject: 'Giải tích', room: null });
  const restart = () => {
    const a = new Assistant({ bus: t.bus, registry: t.registry, store: t.store, config: t.config, now: () => clock.now, later: () => {} });
    (t.agent as unknown as { deps: AgentDeps }).deps.assistant = a;
    return a;
  };
  const h = { ...t, clock, log, a: restart(), restart: () => (h.a = restart()) };
  const say = async (text: string) => (await t.agent.handle(owner(text))).answer;
  const rows = () => t.store.studySessions(0, Infinity).map((s) => [s.subject, s.minutes]);
  return Object.assign(h, { say, rows });
}

describe('study sessions (brief 0047 D10)', () => {
  const start = (subject: string, minutes: number) => ({ do: 'session_start', subject, minutes });
  it.each([
    ['học Giải tích 45 phút', start('Giải tích', 45)],
    ['tập trung học Giải tích 45 phút', start('Giải tích', 45)],
    ['tập trung 45 phút để học Giải tích', start('Giải tích', 45)],
    ['em bắt đầu học môn Vật lý trong 1 tiếng rưỡi nhé', start('Vật lý', 90)],
    ['học tiếng Anh một tiếng', start('tiếng Anh', 60)],
    ['học Toán 2 bốn mươi lăm phút', start('Toán 2', 45)],
    ['học 30 phút Triết học', start('Triết học', 30)],
    ['học Giải tích nửa tiếng đi em', start('Giải tích', 30)],
    ['ôn thi Giải tích 1 giờ 30 phút', start('Giải tích', 90)],
    ['hoc giai tich 45p', start('giai tich', 45)],
    ['mình cần học bài 30 phút', start('', 30)],
    ['tập trung học Giải tích', start('Giải tích', 25)],
    ['học từ vựng 20 phút', start('từ vựng', 20)],
    ['học thêm 30 phút nữa', start('', 30)],
    ['học thêm Giải tích 30 phút', start('Giải tích', 30)],
    ['học xong rồi', { do: 'session_stop' }],
    ['em học xong Giải tích rồi', { do: 'session_stop' }],
    ['kết thúc buổi học', { do: 'session_stop' }],
  ])('%s', (text, call) => expect(parseStudy(text, NOW, ['Giải tích'])).toEqual(call));

  it.each([
    ['tuần này học được bao nhiêu', '2026-12-21', undefined],
    ['tuần này anh học được bao nhiêu tiếng rồi?', '2026-12-21', undefined],
    ['hôm nay học được mấy giờ', '2026-12-24', undefined],
    ['tuần trước tôi học Giải tích được bao lâu', '2026-12-14', 'giai tich'],
    ['tổng giờ học tháng này', '2026-12-01', undefined],
  ])('%s', (text, from, subject) => {
    const c = parseStudy(text, NOW, ['Giải tích']);
    expect(c).toMatchObject({ do: 'session_sum', from });
    expect((c as { subject?: string }).subject).toBe(subject);
  });

  it('not a session: a time of the day, the past, a habit, a question, other things learnt', () => {
    for (const t of ['học Giải tích 7 giờ tối', 'học Giải tích lúc 3 giờ', 'hôm qua học Giải tích 45 phút', 'mai học Giải tích 45 phút', 'tôi đã học 45 phút', 'học tiếng Anh 30 phút mỗi ngày có tốt không', 'học tiếng Anh bao lâu thì giỏi', 'học Giải tích', 'tối học Giải tích 45 phút', 'học 45 phút nghỉ mấy phút', 'mai học gì', 'hôm nay học mấy giờ', 'tháng này học phí bao nhiêu', 'học xong đại học rồi', 'nghỉ học', 'tập trung 45 phút', 'học nhóm 30 phút nữa', '30 phút nữa học bài', 'học Giải tích 1 tiếng nữa', '45 phút nữa nhắc tôi học bài', 'nhắc tôi học Giải tích 45 phút nữa', 'hôm nay học bao nhiêu tiết', 'học remote điều hoà', 'bắt đầu học tiếng Anh từ đâu'])
      expect(parseStudy(t, NOW, ['Giải tích'])?.do ?? '', t).not.toMatch(/^session/);
  });

  it('a session, ended by the owner, and the week added up; no AI, no subject in the log', async () => {
    const h = home();
    expect(await h.say('học giải tích 45 phút')).toBe('Bắt đầu học Giải tích 45 phút, tới 10:45. Thông báo sẽ chờ tới khi hết giờ.');
    expect(h.scenes.at(-1)).toMatchObject({ scene: 'focus', data: { minutes: 45 } });
    expect(h.a.focusing).toBe(true);
    expect(await h.say('tuần này học được bao nhiêu')).toBe('Tuần này em chưa ghi buổi học nào, sếp ạ. Buổi đang học chưa tính.');
    h.clock.now += 32 * MIN + 40_000;
    expect(await h.say('học xong rồi')).toBe('Sếp học Giải tích được 32 phút.');
    expect(h.a.focusing).toBe(false);
    expect(await h.say('học xong rồi')).toBe('Em không thấy buổi học nào đang chạy. Buổi gần nhất hôm nay là Giải tích, 32 phút, em đã ghi rồi.');
    expect(await h.say('tuần này học được bao nhiêu')).toBe('Tuần này sếp học Giải tích 32 phút.');
    h.store.addStudySession(NOW - 24 * 60 * MIN, 120, 'Vật lý');
    expect(await h.say('tuần này học được bao nhiêu')).toBe('Tuần này sếp học 2 giờ 32 phút: Vật lý 2 giờ, Giải tích 32 phút.');
    expect(await h.say('tuần này học Vật lý được bao nhiêu')).toBe('Tuần này sếp học Vật lý 2 giờ.');
    expect(await h.say('tuần này học Triết được bao nhiêu')).toBe('Tuần này em chưa ghi buổi học Triet nào, sếp ạ.');
    expect(await h.say('học Vật lý 4 tiếng')).toContain('dài nhất 3 giờ');
    expect(h.llm.calls).toBe(0);
    expect(h.log.join()).not.toMatch(/giải tích|vật lý/i);
  });

  it('the timer ends it: its whole length, said aloud; under 5 minutes nothing is kept', async () => {
    const h = home();
    await h.say('học Vật lý 45 phút');
    h.clock.now += 45 * MIN + 14_000; // the tick comes every 15 s
    await h.a.tick();
    expect(h.said).toContain('Hết giờ học. Sếp học Vật lý được 45 phút.');
    expect(h.rows()).toEqual([['Vật lý', 45]]);
    await h.say('học Triết 30 phút');
    h.clock.now += 4.9 * MIN;
    expect(await h.say('học xong rồi')).toBe('Buổi học Triết chưa tới 5 phút nên em không tính.');
    expect(h.rows()).toHaveLength(1);
  });

  it('a restart in the middle keeps the session and its end; one that ended meanwhile counts to its end only', async () => {
    const h = home();
    await h.say('học Giải tích 45 phút');
    h.clock.now += 20 * MIN;
    h.restart();
    expect(h.a.focusing).toBe(true);
    expect(h.a.focusScene()).toMatchObject({ ttl: 25 * 60 });
    h.clock.now += 35 * MIN; // 10 minutes over
    h.restart();
    await h.a.tick();
    expect(h.said).toContain('Hết giờ học. Sếp học Giải tích được 45 phút.');
    await h.say('học Vật lý 30 phút');
    h.clock.now += 9 * 60 * MIN; // off all day: kept, without a word hours later
    const said = h.said.length;
    h.restart();
    expect(h.a.focusing).toBe(false);
    expect(h.said).toHaveLength(said);
    expect(h.rows()).toEqual([['Giải tích', 45], ['Vật lý', 30]]);
    h.restart(); // and counted once
    expect(h.rows()).toHaveLength(2);
  });

  it('the next session, or a plain Focus, ends the one before it; a plain Focus is no study', async () => {
    const h = home();
    await h.say('học Giải tích 45 phút');
    h.clock.now += 10 * MIN;
    await h.say('học Vật lý 45 phút');
    h.clock.now += 20 * MIN;
    await h.say('tập trung 25 phút');
    expect(h.rows()).toEqual([['Giải tích', 10], ['Vật lý', 20]]);
    h.clock.now += 20 * MIN;
    expect(await h.say('dừng tập trung')).toBe('Hết giờ tập trung.');
    expect(h.rows()).toHaveLength(2);
  });

  it('"45 phút nữa nhắc tôi học bài" is a reminder, "30 phút nữa học bài" starts nothing', async () => {
    const h = home();
    await h.say('45 phút nữa nhắc tôi học bài');
    await h.say('nửa tiếng nữa thì nhắc anh học nhóm');
    expect(h.store.pendingReminders().map((r) => [(r.at - NOW) / MIN, r.text])).toEqual([[30, 'học nhóm'], [45, 'học bài']]);
    expect(h.llm.calls).toBe(0);
    // left to the PC's AI, not started by a pattern
    for (const t of ['30 phút nữa học bài', 'học nhóm 30 phút nữa', 'học bài 30 phút nữa']) expect(routeLocal(t, h.registry, { defaultRoom: 'bedroom' }) ?? routeIntent(t, h.registry, { defaultRoom: 'bedroom' }), t).toBeNull();
    expect(routeIntent('mình học bài 30 phút', h.registry, { defaultRoom: 'bedroom' })).toEqual([{ name: 'run_scene', args: { name: 'focus', minutes: 30 } }]);
  });

  it('a deadline met is kept for the Sunday message, one deleted is not', async () => {
    const h = home();
    await h.say('hạn đồ án 15/1');
    await h.say('hạn tiểu luận 16/1');
    expect(await h.say('đã nộp đồ án')).toContain('Xong hạn đồ án');
    expect(await h.say('xoá hạn tiểu luận')).toContain('Đã xoá hạn tiểu luận');
    expect(h.store.deadlinesDone(0)).toEqual(['đồ án']);
  });
});
