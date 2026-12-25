import { parseScene } from '@vega/contract';
import { describe, expect, it } from 'vitest';
import type { SceneOut } from '../src/bus';
import { levelOf } from '../src/phone';
import { Store } from '../src/store';
import { Weekly, weekStats, weeklyLines } from '../src/weekly';

const SUNDAY_20 = new Date(2026, 11, 6, 20, 0).getTime(); // 6 Dec 2026 is a Sunday
const H = 3_600_000;

function fakeWeek(): Store {
  const s = new Store(':memory:');
  for (const [day, minutes, subject] of [[-6, 90, 'Giải tích'], [-3, 90, 'giải tích'], [-2, 120, 'Vật lý'], [-1, 75, ''], [-7, 60, 'Triết']] as const) s.addStudySession(SUNDAY_20 + day * 24 * H, minutes, subject);
  s.addDeadlineDone('bài tập lớn', SUNDAY_20 - 30 * H);
  s.addDeadlineDone('đồ án', SUNDAY_20 - 8 * 24 * H); // last week
  for (const [title, day] of [['báo cáo lab', '2026-12-11'], ['thi Triết', '2026-12-13'], ['tiểu luận', '2026-12-14']] as const) s.addDeadline(title, day, [], SUNDAY_20);
  const ev = (device: string, event: string, n: number) => {
    for (let i = 0; i < n; i++) s.addDeviceEvent({ ts: SUNDAY_20 - (i + 1) * H, device, event, by: null, finger: null });
  };
  ev('system/health', 'container-vega-voice', 2);
  ev('system/health', 'disk', 1);
  ev('balcony/plant', 'watered', 9);
  ev('entry/door', 'unlock', 14);
  s.setSuggestion('bat den|07:00', 'offered', SUNDAY_20 - 30 * H);
  s.setSuggestion('tat den|23:00', 'never', SUNDAY_20 - 30 * H);
  return s;
}

describe('weekly report (M22)', () => {
  it('the hours per subject since Monday, the deadlines met and those of next week, then the house; no AI cost', () => {
    const lines = weeklyLines(weekStats(fakeWeek(), SUNDAY_20, 'vi'), 'vi');
    expect(lines).toEqual([
      'Tuần này sếp học 6 giờ 15 phút: giải tích 3 giờ, Vật lý 2 giờ, không ghi môn 1 giờ 15 phút.',
      'Xong 1 hạn: bài tập lớn.',
      'Tuần sau có 2 hạn: báo cáo lab 11/12, thi Triết 13/12.',
      'Service đỏ: container-vega-voice ×2, disk ×1.',
      'Tưới 9 lần, mở cửa 14 lần.',
      '1 gợi ý luật chưa trả lời.',
    ]);
    expect(weeklyLines(weekStats(new Store(':memory:'), SUNDAY_20, 'vi'), 'vi')).toEqual(['Tuần này em chưa ghi buổi học nào.', 'Tuần sau không có hạn nào.']);
  });

  it('a full week fits what VEGAS may say at once, by whole sentences, and its words stay out of the log', () => {
    const store = fakeWeek();
    for (let i = 0; i < 9; i++) {
      store.addStudySession(SUNDAY_20 - 5 * H, 60 + i, `Môn học có tên rất dài số ${i}`);
      store.addDeadline(`một hạn nộp có tên rất dài số ${i}`, '2026-12-10', [], SUNDAY_20);
      store.addDeadlineDone(`một việc đã xong có tên dài số ${i}`, SUNDAY_20 - H);
    }
    const sent: { scene: SceneOut; speech: string }[] = [];
    const log: string[] = [];
    new Weekly({ store, notify: (scene, _l, speech) => sent.push({ scene, speech }), log: (m) => log.push(m), lang: 'vi', now: () => SUNDAY_20 }).tick();
    expect(sent[0]!.speech.length).toBeLessThanOrEqual(300);
    expect(sent[0]!.speech).toMatch(/^Tuần này sếp học .*\.$/);
    expect(parseScene({ v: 1, ...sent[0]!.scene }).ok).toBe(true);
    expect(log.join()).not.toMatch(/Môn|hạn nộp|Giải tích/i);
  });

  it('sent once on Sunday from 20:00, on the screen and to the phone even at home', () => {
    let t = SUNDAY_20 - 60_000;
    const sent: { scene: SceneOut; speech: string }[] = [];
    const w = new Weekly({ store: fakeWeek(), notify: (scene, _l, speech) => sent.push({ scene, speech }), log: () => {}, lang: 'en', now: () => t });
    w.tick();
    expect(sent).toEqual([]);
    t = SUNDAY_20;
    w.tick();
    w.tick();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.speech).toMatch(/^Studied this week: 6 h 15 min: /);
    expect(levelOf(sent[0]!.scene)).toBe('low');
  });

  it('a brain restarted after 20:00 on Sunday does not send it again; next Sunday it does (finding 103)', () => {
    let t = SUNDAY_20 + 3_600_000;
    const store = fakeWeek();
    const sent: string[] = [];
    const weekly = () => new Weekly({ store, notify: (_s, _l, speech) => sent.push(speech), log: () => {}, lang: 'en', now: () => t });
    weekly().tick();
    weekly().tick(); // three deploys that evening
    weekly().tick();
    expect(sent).toHaveLength(1);
    t += 7 * 86_400_000;
    weekly().tick();
    expect(sent).toHaveLength(2);
  });
});
