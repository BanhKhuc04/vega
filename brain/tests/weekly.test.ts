import { describe, expect, it } from 'vitest';
import type { SceneOut } from '../src/bus';
import { levelOf } from '../src/phone';
import { Store } from '../src/store';
import { Weekly, weekStats, weeklyLines } from '../src/weekly';

const SUNDAY_20 = new Date(2026, 11, 6, 20, 0).getTime(); // 6 Dec 2026 is a Sunday
const H = 3_600_000;

function fakeWeek(): Store {
  const s = new Store(':memory:');
  for (let i = 0; i < 20; i++) s.logCommand({ id: `c${i}`, ts: SUNDAY_20 - i * 5 * H, text: 'bật đèn', origin: 'owner', path: i < 3 ? 'llm' : 'local', answer: 'ok', tools: [], llmCalls: i < 3 ? 2 : 0 });
  s.logCommand({ id: 'old', ts: SUNDAY_20 - 8 * 24 * H, text: 'x', origin: 'owner', path: 'llm', answer: '', tools: [], llmCalls: 1 }); // last week
  s.logUsage({ ts: SUNDAY_20 - 2 * H, commandId: 'c0', task: 'chat', provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1, usd: 0.25 });
  s.logUsage({ ts: SUNDAY_20 - 50 * H, commandId: 'c1', task: 'chat', provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1, usd: 0.17 });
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
  it('counts a fake week right and stays under 600 characters', () => {
    const st = weekStats(fakeWeek(), SUNDAY_20);
    expect(st.usd).toBeCloseTo(0.42);
    expect({ ...st, usd: 0 }).toEqual({ usd: 0, commands: 20, noAi: 17, red: [['container-vega-voice', 2], ['disk', 1]], waterings: 9, doorOpens: 14, unanswered: 1 });
    const text = weeklyLines(st, 'vi').join(' ');
    expect(text).toBe('AI tốn $0.42; 85% lệnh không cần AI (17/20). Service đỏ: container-vega-voice ×2, disk ×1. Tưới 9 lần, mở cửa 14 lần. 1 gợi ý luật chưa trả lời.');
    expect(text.length).toBeLessThan(600);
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
    expect(sent[0]!.speech).toMatch(/^AI cost \$0\.42; 85% of commands needed no AI/);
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
