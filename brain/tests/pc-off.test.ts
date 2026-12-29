import { describe, expect, it } from 'vitest';
import { Assistant } from '../src/assistant';
import type { GoogleApi } from '../src/google';
import { LlmUnavailable } from '../src/llm';
import { Memory } from '../src/memory';
import { makeAgent } from './harness';

// Tuesday 29 Dec 2026, 15:00, the PC off: what the owner says from the phone is answered on the Pi, with no AI at all
const NOW = new Date(2026, 11, 29, 15).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();

function home() {
  const now = () => NOW;
  const t = makeAgent({ noPcState: true, config: { lang: 'vi', ratePerMin: 1000 }, chat: (p) => Promise.reject(new LlmUnavailable('offline', p.name)), deps: { now, atHome: () => false } });
  const { deps } = t.agent as unknown as { deps: Record<string, unknown> };
  const hours = Array.from({ length: 48 }, (_, i) => ({ at: NOW + i * 3_600_000, pct: i === 4 ? 60 : 10 }));
  const a: Assistant = new Assistant({ bus: t.bus, registry: t.registry, store: t.store, config: t.config, google: { auth: { dead: false } } as unknown as GoogleApi, weather: async () => a.weather!, now, later: () => {} });
  a.weather = { tempC: 19, minC: 16, maxC: 22, rainPct: 60, rain12hPct: 60, hours, code: 3 };
  a.calendarAt = a.weatherAt = a.mailAt = NOW + 864e5;
  t.store.setSetting('rain.forecast', { at: NOW, hours }, NOW);
  Object.assign(deps, { assistant: a, memory: new Memory(t.store, now) });
  return { ...t, say: async (text: string) => (await t.agent.handle({ id: 'UI-1', text, origin: 'owner' })).answer };
}

describe('from the phone with the PC off', () => {
  it('an hour the owner names for a reminder is kept, also for homework; without one it stays a deadline', async () => {
    const h = home();
    expect(await h.say('thứ năm này 7 giờ tối nhắc tôi nộp báo cáo')).toContain('19:00');
    expect(h.store.pendingReminders()).toMatchObject([{ at: at(31, 19), text: 'nộp báo cáo' }]);
    expect(await h.say('thứ năm này nộp bài tập lý')).toContain('Đã ghi hạn');
    expect(await h.say('hạn nộp bài tập hoá thứ năm trước 8 giờ sáng')).toContain('Đã ghi hạn');
  });

  it('a reminder is cancelled and moved by its words, and the answer says which', async () => {
    const h = home();
    await h.say('nhắc tôi 9 giờ rưỡi tối tưới cây');
    expect(await h.say('dời lời nhắc tưới cây sang 10 giờ')).toMatch(/22:00.*tưới cây/);
    expect(h.store.pendingReminders()).toMatchObject([{ at: at(29, 22), text: 'tưới cây' }]);
    expect(await h.say('thôi đừng nhắc tưới cây nữa')).toContain('tưới cây');
    expect(h.store.pendingReminders()).toEqual([]);
    expect(await h.say('huỷ lời nhắc tưới cây')).toContain('không thấy lời nhắc nào');
  });

  it('a switch forgotten is switched, not a memory forgotten; asked about, it is only read', async () => {
    const h = home();
    await h.say('bật đèn phòng khách lên giúp tôi');
    h.sets.length = 0;
    expect(await h.say('đèn phòng khách tắt chưa')).toBe('Đèn phòng khách đang tắt ạ.'); // the simulator reports nothing back
    expect(await h.say('quạt trần còn chạy không')).toBe('Nhà chưa có quạt trần nào nối với em ạ.');
    expect(h.sets).toEqual([]);
    expect(await h.say('tôi quên tắt đèn phòng khách rồi, em tắt giúp tôi nhé')).toBe('Đã tắt đèn phòng khách');
    expect(await h.say('quên tắt ổ cắm bếp rồi, tắt hộ anh')).toContain('Xác nhận'); // a plug that asks first still does
  });

  it('rain is answered with rain; who is in, the PC and the Pi are answered from what is known', async () => {
    const h = home();
    expect(await h.say('hôm nay trời có mưa không')).toBe('Hôm nay có thể mưa, khả năng cao nhất 60% vào khoảng 19 giờ, sếp mang áo mưa nhé.');
    expect(await h.say('trời có mưa không')).toContain('60%');
    expect(await h.say('hôm nay trời thế nào')).toContain('19 độ');
    expect(await h.say('có ai ở nhà không')).toBe('Em không thấy ai ở nhà ạ.');
    h.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    expect(await h.say('máy tính bật chưa')).toContain('Máy tính đang tắt');
    h.registry.pi = { cpuPct: 12, tempC: 51, memPct: 40, uptimeS: 9 };
    expect(await h.say('con pi có ổn không')).toBe('Pi ổn ạ, 51 độ, CPU 12%, RAM 40%.');
    expect(await h.say('bật đèn khi tôi về tới nhà')).toContain('chưa làm theo lúc sếp về');
  });
});
