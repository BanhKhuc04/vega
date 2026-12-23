import { describe, expect, it } from 'vitest';
import { routeLocal } from '../src/local';
import { simRegistry } from '../bench/registry';
import { makeAgent } from './harness';

describe('"how long did I use the PC today" (the AI once answered it with the uptime)', () => {
  it('is routed on the Pi as the journal\'s time, never to the AI', () => {
    const reg = simRegistry();
    for (const t of ['hôm nay tôi dùng máy tính bao lâu', 'hôm nay mình dùng máy bao lâu', 'thời gian dùng máy tính hôm nay', 'how long did I use the PC today'])
      expect(routeLocal(t, reg, { defaultRoom: 'bedroom' }), t).toEqual([{ name: 'pc_journal', args: { action: 'time' } }]);
    expect(routeLocal('hôm nay tôi làm gì', reg, { defaultRoom: 'bedroom' })).toEqual([{ name: 'pc_journal', args: { action: 'today' } }]);
  });

  it('journal on: the minutes used today', async () => {
    let t = new Date(2026, 11, 23, 8, 0).getTime();
    const h = makeAgent({ deps: { now: () => t } });
    h.config.pcJournal = true;
    h.store.addPcMinute('VS Code', t);
    t += 60_000;
    const r = await h.agent.handle({ id: 'u1', text: 'hôm nay tôi dùng máy tính bao lâu', origin: 'owner' });
    expect(r.answer).toContain('1 phút');
    expect(r.answer).not.toMatch(/bật liên tục/);
  });

  it('journal off: says it does not know, and gives the uptime as the uptime', async () => {
    const h = makeAgent();
    h.pcq.reply = (what) => (what === 'system' ? { ok: true, system: { cpu_pct: 10, mem_pct: 40, uptime_h: 9.2 } } : null);
    const r = await h.agent.handle({ id: 'u2', text: 'hôm nay tôi dùng máy tính bao lâu', origin: 'owner' });
    expect(r.answer).toBe('Chưa biết hôm nay dùng máy tính bao lâu: nhật ký máy tính đang tắt: bật trong trang quản trị, mục Cài đặt. Máy đã bật liên tục khoảng 9 giờ (thời gian máy bật, không phải thời gian dùng).');
    expect(h.llm.calls).toBe(0);
  });
});
