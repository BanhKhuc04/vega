import { describe, expect, it } from 'vitest';
import { LlmUnavailable } from '../src/llm';
import { chipLabel } from '../src/tools';
import { makeAgent, script } from './harness';
import type { ChatFn } from '../src/agent';

const owner = (text: string, id = 'UI-1') => ({ id, text, origin: 'owner' as const });

describe('Agent · local path', () => {
  it('"phòng mấy độ, bật đèn giúp": right temperature, light on, no LLM call', async () => {
    const t = makeAgent({ temp: 26.8 });
    const out = await t.agent.handle(owner('phòng mấy độ, bật đèn giúp'));
    expect(out).toMatchObject({ path: 'local', llmCalls: 0, answer: 'Phòng ngủ 26,8°C · Đã bật đèn phòng khách' });
    expect(t.llm.calls).toBe(0);
    expect(t.sets).toEqual([{ device: 'livingroom/light', on: true }]);
    expect(t.results).toEqual([{ id: 'UI-1', text: 'Phòng ngủ 26,8°C · Đã bật đèn phòng khách' }]);
    const last = t.scenes.at(-1)!;
    expect(last).toMatchObject({ scene: 'idle', data: { caption: 'Phòng ngủ 26,8°C · Đã bật đèn phòng khách' } });
    const chips = t.thinks().at(-1)!.data!.chips!.map((c) => c.label);
    expect(chips).toEqual(['Parse intent', 'Local match', 'get_sensor temp bedroom', 'set_device livingroom/light']);
  });

  it('an offline device is reported, not switched', async () => {
    const t = makeAgent();
    t.registry.apply('vega/livingroom/light/availability', 'offline');
    expect((await t.agent.handle(owner('bật đèn'))).answer).toBe('Đèn phòng khách đang mất kết nối.');
    expect(t.sets).toEqual([]);
  });

  it('said differently (M11): understood by meaning, no LLM; a high-risk plug still asks first', async () => {
    const t = makeAgent();
    expect(await t.agent.handle(owner('cho đèn sáng lên'))).toMatchObject({ path: 'local', llmCalls: 0 });
    expect(t.sets).toEqual([{ device: 'livingroom/light', on: true }]);
    expect(await t.agent.handle(owner('tắt ổ cắm bếp giúp, sợ cháy', 'UI-2'))).toMatchObject({ path: 'confirm', llmCalls: 0 });
    expect(t.llm.calls).toBe(0);
    expect(t.sets).toHaveLength(1);
  });

  it('the sleep scene turns low-risk lights off and takes the screen', async () => {
    const t = makeAgent();
    const out = await t.agent.handle(owner('đi ngủ'));
    expect(t.sets).toEqual([{ device: 'livingroom/light', on: false }]); // the high-risk plug is left alone
    expect(t.scenes.at(-1)).toMatchObject({ scene: 'sleep' });
    expect(out.answer).toBe('Chế độ ngủ: đã tắt 1 đèn');
  });
});

describe('Agent · LLM path (mock)', () => {
  it('a sentence the local router does not know goes to the LLM, which calls the right tool; chips match the tools', async () => {
    const t = makeAgent({ temp: 27.2 });
    const out = await t.agent.handle(owner('với cái nóng thế này mình có nên mặc áo khoác không'));
    expect(out.path).toBe('llm');
    expect(out.calls).toEqual([{ name: 'get_sensor', args: { metric: 'temp' } }]);
    expect(out.answer).toBe('Phòng ngủ 27,2°C');
    expect(out.llmCalls).toBe(2); // pick the tool, then write the answer
    const chips = t.thinks().at(-1)!.data!.chips!;
    const toolChips = chips.filter((c) => !c.label.startsWith('LLM ') && c.label !== 'Parse intent').map((c) => c.label);
    expect(toolChips).toEqual(out.calls.map(chipLabel));
    expect(chips.every((c) => c.state === 'done')).toBe(true);
  });

  it('an invalid tool call from the model is refused and reported back to it', async () => {
    const t = makeAgent({
      chat: async (_p, req) =>
        req.messages.at(-1)!.role === 'tool'
          ? { message: { role: 'assistant', content: 'sorry' }, usage: { in: 1, out: 1 } }
          : { message: { role: 'assistant', content: null, tool_calls: [{ id: 'x', type: 'function', function: { name: 'set_device', arguments: '{"device":"garage/door","on":true}' } }] }, usage: { in: 1, out: 1 } },
    });
    const out = await t.agent.handle(owner('mở cửa gara'));
    expect(out.calls).toEqual([]);
    expect(t.sets).toEqual([]);
    expect(out.answer).toBe('sorry');
  });

  it('no internet: the question gets "offline" at once, local commands keep working', async () => {
    const t = makeAgent({ chat: async () => Promise.reject(new LlmUnavailable('offline', 'fetch failed')) });
    const q = await t.agent.handle(owner('kể chuyện cười'));
    expect(q).toMatchObject({ path: 'offline', answer: expect.stringMatching(/^Mất kết nối AI/) });
    expect(t.scenes.at(-1)).toMatchObject({ scene: 'idle', data: { caption: expect.stringMatching(/^Mất kết nối AI/) } });
    const l = await t.agent.handle(owner('bật đèn'));
    expect(l).toMatchObject({ path: 'local', answer: 'Đã bật đèn phòng khách' });
  });

  it('the AI fails after a tool ran (finding 69): the answer says what was done, and no "try again"', async () => {
    for (const kind of ['offline', 'error'] as const) {
      const s = script([{ name: 'set_device', args: { device: 'livingroom/light', on: true } }]);
      let n = 0;
      const flaky: ChatFn = async (p, req, o) => {
        if (++n === 2) throw new LlmUnavailable(kind, 'p: timeout');
        return s(p, req, o);
      };
      const t = makeAgent({ chat: flaky });
      const out = await t.agent.handle(owner('viết giúp mình một bài thơ ngắn', `O-${kind}`));
      expect(t.sets).toHaveLength(1);
      expect(out.answer, kind).toMatch(/Đã làm: Đã bật đèn phòng khách\.$/);
      expect(out.answer, kind).not.toMatch(/thử lại/);
    }
  });

  it('what an earlier turn did is still named when the AI fails later (review of #171)', async () => {
    const s = script([{ name: 'set_device', args: { device: 'livingroom/light', on: true } }], [{ name: 'get_sensor', args: { room: 'bedroom', metric: 'temp' } }], [{ name: 'nope', args: {} }]);
    let n = 0;
    const flaky: ChatFn = async (p, req, o) => {
      if (++n === 3) throw new LlmUnavailable('error', 'p: timeout');
      return s(p, req, o);
    };
    const t = makeAgent({ chat: flaky });
    const out = await t.agent.handle(owner('viết giúp mình một bài thơ về căn phòng', 'O-3'));
    expect(out.path).toBe('error');
    expect(out.answer).toBe('AI bị lỗi giữa chừng. Đã làm: Đã bật đèn phòng khách · Phòng ngủ 27,4°C.');
  });

  it('a confirmation card still names what already ran: light on, plug held, then the AI fails (finding 69b)', async () => {
    const s = script([{ name: 'set_device', args: { device: 'livingroom/light', on: true } }], [{ name: 'set_device', args: { device: 'kitchen/plug', on: false } }], [{ name: 'nope', args: {} }]);
    let n = 0;
    const flaky: ChatFn = async (p, req, o) => {
      if (++n === 3) throw new LlmUnavailable('error', 'p: timeout');
      return s(p, req, o);
    };
    const t = makeAgent({ chat: flaky });
    const out = await t.agent.handle(owner('viết giúp mình một bài thơ về căn phòng', 'O-5'));
    expect(out.path).toBe('confirm');
    expect(out.answer).toBe('Đã làm: Đã bật đèn phòng khách. Xác nhận: tắt ổ cắm bếp? Trả lời "có" trong 30 giây.');
  });

  it('a local command that runs one thing and holds another names both (finding 69b)', async () => {
    const t = makeAgent({ chat: script() });
    const out = await t.agent.handle(owner('bật đèn phòng khách và tắt ổ cắm bếp', 'O-6'));
    expect(out.path).toBe('confirm');
    expect(out.answer).toBe('Đã làm: Đã bật đèn phòng khách. Xác nhận: tắt ổ cắm bếp? Trả lời "có" trong 30 giây.');
  });

  it('a card with nothing done before it is just the question', async () => {
    const t = makeAgent({ chat: script() });
    expect((await t.agent.handle(owner('tắt ổ cắm bếp', 'O-7'))).answer).toBe('Xác nhận: tắt ổ cắm bếp? Trả lời "có" trong 30 giây.');
  });

  it('a guest at home never covers the owner\'s open card on the kiosk (finding 84)', async () => {
    const t = makeAgent({ chat: script() });
    await t.agent.handle(owner('tắt ổ cắm bếp', 'K-1'));
    const homeCard = t.scenes.at(-1);
    await t.agent.handle({ id: 'G-1', text: 'mấy giờ rồi', origin: 'owner' as const, speaker: 'unknown' as const });
    expect(t.scenes.at(-1)).toEqual(homeCard);
    expect((await t.agent.handle(owner('có', 'K-2'))).path).toBe('confirmed');
  });

  it('the turn limit and the daily budget name what ran, not the last batch (finding 86)', async () => {
    const add = { name: 'list_add' as const, args: { list: 'shop', items: ['trứng'] } };
    const light = { name: 'set_device' as const, args: { device: 'livingroom/light', on: true } };
    const show = { name: 'list_show' as const, args: { list: 'todo' } };
    const t = makeAgent({ chat: script([add], [light], [show], [show], [show], [show], [show]) });
    const out = await t.agent.handle(owner('viết giúp mình một bài thơ ngắn', 'M-1'));
    expect(out.answer).toMatch(/^Dừng: quá nhiều bước\. Đã làm: .*trứng.* · Đã bật đèn phòng khách · /);

    const s = script([add], [light], [show]);
    let n = 0;
    let spend = () => {};
    const costly: ChatFn = async (p, req, o) => {
      const r = await s(p, req, o);
      if (++n === 2) spend();
      return r;
    };
    const b = makeAgent({ chat: costly });
    spend = () => b.store.logUsage({ ts: Date.now(), commandId: 'x', task: 'chat', provider: 'mock', model: 'm', tokensIn: 1, tokensOut: 1, usd: 99 });
    const over = await b.agent.handle(owner('viết giúp mình một bài thơ ngắn', 'B-1'));
    expect(over.path).toBe('budget');
    expect(over.answer).toMatch(/^Hết ngân sách AI hôm nay: chỉ chạy lệnh cục bộ\. Đã làm: .*trứng.* · Đã bật đèn phòng khách\.$/);
  });

  it('a guest or the other channel leaves the owner\'s card alone; the owner\'s own next command ends it (finding 70)', async () => {
    const t = makeAgent({ chat: script() });
    expect((await t.agent.handle(owner('tắt ổ cắm bếp', 'K-1'))).path).toBe('confirm');
    await t.agent.handle({ id: 'G-1', text: 'mấy giờ rồi', origin: 'owner' as const, speaker: 'unknown' as const });
    await t.agent.handle({ id: 'T-1', text: 'mấy giờ rồi', origin: 'owner' as const, remote: true });
    expect((await t.agent.handle({ id: 'T-2', text: 'có', origin: 'owner' as const, remote: true })).path).toBe('cancelled'); // not Telegram's card
    expect((await t.agent.handle(owner('có', 'K-2'))).path).toBe('confirmed');
    expect((await t.agent.handle(owner('tắt ổ cắm bếp', 'K-3'))).path).toBe('confirm');
    await t.agent.handle(owner('mấy giờ rồi', 'K-4'));
    expect((await t.agent.handle(owner('có', 'K-5'))).path).toBe('cancelled');
  });

  it('a card on Telegram does not replace the screen\'s open card, and each "có" confirms its own (finding 70b)', async () => {
    const t = makeAgent({ chat: script() });
    expect((await t.agent.handle(owner('tắt ổ cắm bếp', 'K-1'))).path).toBe('confirm');
    expect((await t.agent.handle({ id: 'T-1', text: 'bật ổ cắm bếp', origin: 'owner' as const, remote: true })).path).toBe('confirm');
    const screen = await t.agent.handle(owner('có', 'K-2'));
    expect([screen.path, screen.calls]).toEqual(['confirmed', [{ name: 'set_device', args: { device: 'kitchen/plug', on: false } }]]);
    const tg = await t.agent.handle({ id: 'T-2', text: 'có', origin: 'owner' as const, remote: true });
    expect([tg.path, tg.calls]).toEqual(['confirmed', [{ name: 'set_device', args: { device: 'kitchen/plug', on: true } }]]);
  });

  it('a Telegram card or answer never covers the home card on the kiosk: Confirm there fires what it shows (review of #182)', async () => {
    const t = makeAgent({ chat: script() });
    await t.agent.handle(owner('tắt ổ cắm bếp', 'K-1'));
    const homeCard = t.scenes.at(-1);
    expect(homeCard).toMatchObject({ scene: 'alert', data: { confirm: true } });
    expect((await t.agent.handle({ id: 'T-1', text: 'bật ổ cắm bếp', origin: 'owner' as const, remote: true })).path).toBe('confirm');
    expect((await t.agent.handle({ id: 'T-2', text: 'bật đèn phòng khách', origin: 'owner' as const, remote: true })).path).toBe('local');
    expect(t.scenes.at(-1)).toEqual(homeCard);
    // once the home card is answered, Telegram runs show on the kiosk again
    await t.agent.handle(owner('có', 'K-2'));
    await t.agent.handle({ id: 'T-3', text: 'tắt đèn phòng khách', origin: 'owner' as const, remote: true });
    expect(t.scenes.at(-1)).not.toEqual(homeCard);
  });

  it('without an AI provider only local commands work, and it says so', async () => {
    const t = makeAgent({ env: { LLM_ROUTER: 'none' } });
    expect(await t.agent.handle(owner('kể chuyện cười'))).toMatchObject({ path: 'no_llm', llmCalls: 0 });
    expect(t.llm.calls).toBe(0);
  });
});

describe('the Confirm window starts when the card is shown (finding 68)', () => {
  it('a 31 s AI turn, then "có" 2 s after the card: confirmed', async () => {
    let t = 1_700_000_000_000;
    const s = script([{ name: 'set_device', args: { device: 'kitchen/plug', on: false } }]);
    const slow: ChatFn = async (p, req, o) => ((t += 31_000), s(p, req, o));
    const a = makeAgent({ chat: slow, deps: { now: () => t } });
    expect((await a.agent.handle({ id: 'C-1', text: 'lo cái ổ cắm bếp giúp mình, mình sợ quên', origin: 'owner' })).path).toBe('confirm');
    t += 2_000;
    expect((await a.agent.handle({ id: 'C-2', text: 'có', origin: 'owner' })).path).toBe('confirmed');
  });

  it('a "có" said in time but queued behind a 34 s Telegram command still confirms; one said late does not (finding 99)', async () => {
    let now = 1_700_000_000_000;
    const s = script([{ name: 'list_add', args: { list: 'shop', items: ['trứng'] } }]);
    let slow = false;
    const chat: ChatFn = async (p, req, o) => (slow && (now += 17_000), s(p, req, o));
    const t = makeAgent({ chat, deps: { now: () => now } });
    const t0 = now;
    expect((await t.agent.handle({ id: 'K-1', text: 'tắt ổ cắm bếp', origin: 'owner', receivedAt: now })).path).toBe('confirm');
    now += 2_000;
    slow = true;
    await t.agent.handle({ id: 'T-1', text: 'viết giúp mình một bài thơ ngắn', origin: 'owner', remote: true, receivedAt: now }); // the service queue runs one at a time
    expect(now - t0).toBeGreaterThan(30_000); // past CONFIRM_TTL_S
    // said at t0+5, handed over by the queue only now
    expect((await t.agent.handle({ id: 'K-2', text: 'có', origin: 'owner', receivedAt: t0 + 5_000 })).path).toBe('confirmed');
    expect(t.sets.at(-1)).toEqual({ device: 'kitchen/plug', on: false });

    expect((await t.agent.handle({ id: 'K-3', text: 'tắt ổ cắm bếp', origin: 'owner', receivedAt: now })).path).toBe('confirm');
    const shown = now;
    now += 40_000;
    expect((await t.agent.handle({ id: 'K-4', text: 'có', origin: 'owner', receivedAt: shown + 31_000 })).path).not.toBe('confirmed');
  });
});
