import { describe, expect, it } from 'vitest';
import { Mood, feel, feelingsQuestion, ownerTone } from '../src/mood';
import type { MoodInput, MoodState } from '../src/mood';
import { simRegistry } from '../bench/registry';
import type { ChatMessage } from '../src/llm';
import { makeAgent } from './harness';

const H = 3_600_000;
const base: MoodInput = { co2: null, awayMs: null, doneAgoMs: null, failedAgoMs: null, hour: 15, lang: 'vi' };

describe('feel (M26): 10 home scenarios give the right mood and reason', () => {
  const cases: [string, Partial<MoodInput>, MoodState['mood'], RegExp][] = [
    ['quiet afternoon', {}, 'calm', /ổn/],
    ['quiet night', { hour: 2 }, 'calm', /đêm/],
    ['stuffy bedroom', { co2: { where: 'Bedroom', ppm: 1180 } }, 'worried', /CO₂ Bedroom 1180 ppm/],
    ['CO₂ just under the line', { co2: { where: 'Bedroom', ppm: 990 } }, 'calm', /ổn/],
    ['task just done', { doneAgoMs: 60_000 }, 'happy', /làm xong/],
    ['task done long ago', { doneAgoMs: 30 * 60_000 }, 'calm', /ổn/],
    ['task just failed', { failedAgoMs: 30_000, doneAgoMs: 5 * 60_000 }, 'worried', /không làm được/],
    ['failed, then a later task worked', { failedAgoMs: 5 * 60_000, doneAgoMs: 30_000 }, 'happy', /làm xong/],
    ['owner away 7 h', { awayMs: 7 * H }, 'missing', /vắng 7 giờ/],
    ['away and CO₂ high: CO₂ first', { awayMs: 9 * H, co2: { where: 'Living room', ppm: 1600 } }, 'worried', /Living room 1600/],
  ];
  for (const [name, input, mood, reason] of cases)
    it(name, () => {
      const s = feel({ ...base, ...input });
      expect(s.mood).toBe(mood);
      expect(s.reason).toMatch(reason);
      expect(s.valence).toBeGreaterThanOrEqual(-1);
      expect(s.arousal).toBeLessThanOrEqual(1);
    });

  it('English reasons', () => expect(feel({ ...base, lang: 'en', awayMs: 8 * H }).reason).toBe('the owner has been away 8 h'));
});

describe('the owner tone and the feelings question', () => {
  it('reads tired, annoyed and glad; not words that only contain them', () => {
    expect(ownerTone('mệt quá, tắt đèn đi')).toBe('tired');
    expect(ownerTone('Sao mãi không bật vậy, bực ghê')).toBe('annoyed');
    expect(ownerTone('tuyệt, cảm ơn nhé')).toBe('glad');
    expect(ownerTone('bật điện phòng ngủ')).toBeNull(); // "điện" is not "điên"
    expect(ownerTone('nhiệt độ phòng ngủ')).toBeNull();
  });

  it('reads phrases typed without accents, not lone words that mean something else', () => {
    expect(ownerTone('met qua, tat den di')).toBe('tired');
    expect(ownerTone('sao mai khong bat vay, buc ghe')).toBe('annoyed');
    expect(ownerTone('tuyet voi, cam on nhe')).toBe('glad');
    expect(ownerTone('bat dien phong ngu')).toBeNull(); // "dien" is "điện"
    expect(ownerTone('do 5 met')).toBeNull(); // "met" alone is also "mét"
    expect(ownerTone('hay qua day')).toBeNull(); // "hãy qua đây", not "hay quá"
    expect(ownerTone('mét quá')).toBeNull(); // accented text: only the accented list counts
  });

  it('finds the questions about feelings', () => {
    for (const q of ['bạn có cảm xúc thật không', 'VEGAS có cảm xúc không?', 'bạn đang cảm thấy thế nào', 'do you really have feelings?', 'how are you feeling'])
      expect(feelingsQuestion(q), q).toBe(true);
    for (const q of ['bật đèn', 'cảm biến phòng ngủ thế nào', 'nhiệt độ có cao không']) expect(feelingsQuestion(q), q).toBe(false);
  });
});

describe('Mood', () => {
  const make = (on = true) => {
    let t = new Date(2026, 11, 7, 15).getTime();
    const sent: MoodState[] = [];
    const registry = simRegistry();
    const m = new Mood({ on, lang: 'vi', registry, publish: (s) => sent.push(s), now: () => t });
    return { m, sent, registry, step: (ms: number) => (t += ms) };
  };

  it('publishes on change only; done, away and CO₂ move it', () => {
    const { m, sent, registry, step } = make();
    m.tick();
    m.tick();
    expect(sent.map((s) => s.mood)).toEqual(['calm']);
    m.outcome(true);
    expect(m.current?.mood).toBe('happy');
    step(11 * 60_000);
    m.presence(false);
    expect(m.current?.mood).toBe('calm');
    step(6 * H);
    m.tick();
    expect(m.current).toMatchObject({ mood: 'missing', reason: 'chủ đi vắng 6 giờ' });
    m.presence(true);
    registry.apply('vega/bedroom/env/state', JSON.stringify({ v: 1, co2_ppm: 1300 }), Date.now());
    m.tick();
    expect(m.current?.mood).toBe('worried');
    expect(sent.map((s) => s.mood)).toEqual(['calm', 'happy', 'calm', 'missing', 'calm', 'worried']);
  });

  it('the honest answer says it is a simulation, with the reason', () => {
    const { m } = make();
    m.outcome(true);
    expect(m.honest('vi')).toMatch(/^Không phải cảm xúc thật: mình chỉ mô phỏng.*Lúc này: vui, vì vừa làm xong việc được giao\.$/);
    expect(m.honest('en')).toMatch(/^Not real feelings/);
  });

  it('MOOD=off: nothing published, no prompt line, and still an honest answer', () => {
    const { m, sent } = make(false);
    m.tick();
    m.outcome(true);
    expect(sent).toEqual([]);
    expect(m.prompt('mệt quá')).toBeNull();
    expect(m.honest('vi')).toMatch(/^Không\. .*MOOD=off/);
    m.republish();
    expect(sent).toEqual([{ mood: 'calm', valence: 0, arousal: 0, reason: 'MOOD=off' }]);
  });

  it('the AI prompt carries the mood and the owner tone', () => {
    const { m } = make();
    m.tick();
    expect(m.prompt('mệt quá, tắt hết đèn')).toMatch(/simulated mood .*calm.*The owner sounds tired/);
    expect(m.prompt('bật đèn')).not.toMatch(/owner sounds/);
  });
});

describe('the agent with a mood (M26)', () => {
  const owner = (text: string) => ({ id: 'UI-1', text, origin: 'owner' as const });
  it('answers the feelings question itself, honestly; a task done makes it glad; the AI gets the mood and the tone', async () => {
    const seen: ChatMessage[][] = [];
    const m = new Mood({ on: true, lang: 'vi', registry: simRegistry(), publish: () => {}, now: Date.now });
    const t = makeAgent({ chat: async (_p, req) => (seen.push(req.messages), { message: { role: 'assistant', content: 'Ừ.' }, usage: { in: 1, out: 1 } }), deps: { mood: m } });
    m.tick();
    expect(await t.agent.handle(owner('bạn có cảm xúc thật không'))).toMatchObject({ path: 'local', llmCalls: 0, answer: expect.stringMatching(/^Không phải cảm xúc thật.*bình thản/) });
    await t.agent.handle(owner('bật đèn'));
    expect(m.current?.mood).toBe('happy');
    await t.agent.handle(owner('mệt quá, kể chuyện cười đi'));
    expect(seen.at(-1)!.some((x) => x.role === 'system' && /simulated mood .*happy.*owner sounds tired/.test(String(x.content)))).toBe(true);
  });
});
