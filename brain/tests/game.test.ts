import { describe, expect, it, vi } from 'vitest';
import type { AgentDeps } from '../src/agent';
import { Assistant } from '../src/assistant';
import type { SceneOut } from '../src/bus';
import { routeLocal } from '../src/local';
import { fakeOllama } from './fakeollama';
import { makeAgent } from './harness';

const state = (more: object = {}) => JSON.stringify({ v: 1, online: true, ts: new Date().toISOString(), agent: 'test', contract: 31, host: 'TEST-PC', ...more });
const GAME = state({ game: true });
const OFF = JSON.stringify({ v: 1, online: false });
const note = (id: string): SceneOut => ({ scene: 'alert', ttl: 60, id, data: { title: id } });

function home(aiOff = false) {
  let t = Date.parse('2026-12-25T16:00:00');
  const h = makeAgent({ deps: { now: () => t } });
  const assistant = new Assistant({ bus: h.bus, registry: h.registry, store: h.store, config: h.config, now: () => t, later: (fn) => fn(), gaming: () => h.agent.gaming(), pcAiOff: () => aiOff });
  (h.agent as unknown as { deps: AgentDeps }).deps.assistant = assistant;
  return { ...h, assistant, pass: (ms: number) => ((t += ms), assistant.tick()) };
}

describe('the owner plays a game on the PC (contract v31)', () => {
  it('holds what VEGAS says on its own, except what the owner set and alarms; one short line after', async () => {
    const h = home();
    h.store.addReminder(Date.parse('2026-12-25T16:05:00'), 'gọi mẹ', Date.parse('2026-12-25T15:00:00'));
    await h.pass(0);
    h.said.length = 0;
    h.agent.pcStateMsg(GAME);
    await h.pass(15_000);
    h.assistant.notify(note('ci'), 'CI failed: vega');
    h.assistant.notify(note('disk'), 'disk', 'Ổ C sắp đầy.');
    expect(h.said).toEqual([]);
    h.assistant.notify(note('alarm-smoke_alarm'), 'smoke', 'Có tiếng báo khói.');
    h.assistant.notify({ ...note('health'), level: 'high' }, 'pi', 'Pi 4 đang quá nóng.');
    await h.pass(5 * 60_000);
    expect(h.said).toEqual(['Có tiếng báo khói.', 'Pi 4 đang quá nóng.', 'Nhắc sếp: gọi mẹ']);
    h.said.length = 0;
    h.agent.pcStateMsg(state());
    expect(h.assistant.holding).toBe(true); // a hint waits until this line is said
    await h.pass(15_000);
    expect(h.assistant.holding).toBe(false);
    expect(h.said).toEqual(['Lúc sếp chơi có 1 lời nhắc: 16:05 gọi mẹ, 2 thông báo: CI failed: vega ….']);
    await h.pass(15_000);
    expect(h.said).toHaveLength(1);
  });

  it('names the next thing to do: the first of the reminders and the classes, today or tomorrow', async () => {
    const h = home();
    await h.pass(0);
    h.agent.pcStateMsg(GAME);
    h.store.addReminder(Date.parse('2026-12-25T16:01:00'), 'uống thuốc', 0);
    h.store.addReminder(Date.parse('2026-12-27T09:00:00'), 'quá xa', 0);
    await h.pass(2 * 60_000);
    const end = async () => {
      h.said.length = 0;
      h.agent.pcStateMsg(state());
      await h.pass(15_000);
      return h.said;
    };
    expect(await end()).toEqual(['Lúc sếp chơi có 1 lời nhắc: 16:02 uống thuốc.']);
    h.agent.pcStateMsg(GAME);
    h.store.addReminder(Date.parse('2026-12-25T16:03:00'), 'tắt bếp', 0);
    h.store.addReminder(Date.parse('2026-12-26T13:00:00'), 'nộp bài', 0);
    h.store.addClass({ weekday: 6, start: 7 * 60, end: 9 * 60, periods: '1-2', subject: 'Vật lý', room: 'A2' });
    await h.pass(2 * 60_000);
    expect(await end()).toEqual(['Lúc sếp chơi có 1 lời nhắc: 16:04 tắt bếp. Tiếp theo là 07:00 ngày mai học Vật lý, phòng A2.']);
  });

  it('the longest line still fits in a Windows notice, the next thing included', async () => {
    for (const held of [0, 3]) {
      const h = home();
      await h.pass(0);
      h.agent.pcStateMsg(GAME);
      await h.pass(15_000);
      for (let i = 0; i < 4; i++) h.store.addReminder(Date.parse('2026-12-25T16:02:00'), `${i} ${'nộp báo cáo '.repeat(12)}`, 0);
      h.store.addReminder(Date.parse('2026-12-26T13:00:00'), 'học bài '.repeat(20), 0);
      for (let i = 0; i < held; i++) h.assistant.notify(note(`n${i}`), 'x', 'Ổ C sắp đầy '.repeat(10));
      await h.pass(3 * 60_000);
      h.said.length = 0;
      h.agent.pcStateMsg(state());
      await h.pass(15_000);
      expect(h.said[0]).toMatch(/^Lúc sếp chơi có 4 lời nhắc: .* Tiếp theo là 13:00 ngày mai /);
      expect(h.said[0]!.length).toBeLessThanOrEqual(250);
      if (held) expect(h.scenes.at(-1)).toMatchObject({ scene: 'success', status: 'Sau khi chơi', data: { title: 'sau khi chơi', ref: '3 thông báo' } });
    }
  });

  it('a game with nothing held ends without a word; with the AI closed VEGAS offers to open it', async () => {
    for (const [aiOff, want] of [[false, []], [true, ['AI riêng đang tắt, sếp cần thì nói "mở lại AI riêng".']]] as const) {
      const h = home(aiOff);
      await h.pass(0);
      h.said.length = 0;
      h.agent.pcStateMsg(GAME);
      await h.pass(15_000);
      h.agent.pcStateMsg(state());
      await h.pass(15_000);
      expect(h.said).toEqual(want);
    }
  });

  it('a short MQTT cut is still the game; the PC turned off ends it', async () => {
    const h = home();
    h.agent.pcStateMsg(GAME);
    h.agent.pcStateMsg(OFF);
    await h.pass(60_000);
    expect(h.agent.gaming()).toBe(true);
    await h.pass(60_000);
    expect(h.agent.gaming()).toBe(false);
  });

  it('what Focus held while a game began waits for the end of the game', async () => {
    const h = home();
    await h.pass(0);
    h.assistant.startFocus(10);
    h.assistant.notify(note('disk'), 'disk', 'Ổ C sắp đầy.');
    h.said.length = 0;
    h.agent.pcStateMsg(GAME);
    await h.pass(10 * 60_000);
    expect(h.said).toEqual(['Hết giờ tập trung. Có 1 thông báo đang chờ.']); // the owner's own timer
    h.agent.pcStateMsg(state());
    await h.pass(15_000);
    expect(h.said.at(-1)).toBe('Lúc sếp chơi có 1 thông báo: Ổ C sắp đầy.');
  });

  it('loads no model unasked, watches nothing, and warms the model again after', async () => {
    const p = await fakeOllama();
    const asked = vi.spyOn(globalThis, 'fetch');
    const warm = () => asked.mock.calls.filter(([url]) => String(url).endsWith('/chat/completions')).length;
    try {
      const h = makeAgent({ env: { LLM_ROUTER: 'cloud', LLM_CLOUD_BASE_URL: 'https://cloud.example.com/v1', LLM_CLOUD_MODEL: 'big', LLM_CLOUD_API_KEY: 'k', LLM_CLOUD_PRICE_IN: '0', LLM_CLOUD_PRICE_OUT: '0', ...p.env } });
      h.agent.pcStateMsg(GAME);
      const before = [warm(), h.queries.length];
      h.agent.coreListening();
      expect(await h.agent.pcModelReady()).toBe(false);
      await h.agent.pcWatch.tick();
      const r = await h.agent.handle({ id: 'g1', text: 'với cái nóng thế này mình có nên mặc áo khoác không', origin: 'owner' });
      expect(r).toMatchObject({ path: 'no_llm', llmCalls: 0 });
      expect(r.answer).toMatch(/^Sếp đang chơi, AI riêng nhường card đồ hoạ cho game nên em chưa trả lời được/);
      expect(r.answer).not.toContain('mở lại');
      expect([warm(), h.queries.length]).toEqual(before);
      h.agent.pcStateMsg(state());
      await vi.waitFor(() => expect(warm()).toBe(before[0]! + 1));
      expect(await h.agent.pcModelReady()).toBe(true);
    } finally {
      asked.mockRestore();
      await p.close();
    }
  });
});

describe('opening the AI of the PC again', () => {
  const { registry } = makeAgent();
  const route = (text: string) => routeLocal(text, registry, { defaultRoom: 'desk' });

  it('is an order in the whole sentence, never a question or another thing', () => {
    for (const s of ['mở lại AI riêng', 'open my own AI', 'mở lại Ollama', 'VEGAS ơi, bật AI riêng', 'mở lại ollama lên giúp em nhé', 'Mở lại ô la ma.', 'khởi động lại Ollama', 'bật lại AI trên máy tính', 'open Ollama', 'turn on my own AI'])
      expect(route(s), s).toEqual([{ name: 'open', args: { start: 'Ollama' } }]);
    for (const s of ['có nên mở lại Ollama không', 'Ollama là gì', 'tắt Ollama', 'đừng mở lại Ollama', 'mở lại nhạc', 'bật đèn', 'AI riêng đang bật không']) expect(route(s) ?? [], s).not.toContainEqual({ name: 'open', args: { start: 'Ollama' } });
  });

  it('goes to pc-agent as a Start Menu program; a private question while it is closed only offers it', async () => {
    const h = makeAgent();
    const r = await h.agent.handle({ id: 'o1', text: 'mở lại AI riêng', origin: 'owner' });
    expect(h.opened).toEqual([{ start: 'Ollama' }]);
    expect(r.answer).toBe('Em mở lại AI riêng rồi, khoảng một phút nữa nó trả lời được. Nếu nó tự cập nhật thì mất thêm vài phút.');
    const p = await fakeOllama();
    await p.close(); // the owner closed it
    const off = makeAgent({ env: { LLM_ROUTER: 'cloud', LLM_CLOUD_BASE_URL: 'https://cloud.example.com/v1', LLM_CLOUD_MODEL: 'big', LLM_CLOUD_API_KEY: 'k', LLM_CLOUD_PRICE_IN: '0', LLM_CLOUD_PRICE_OUT: '0', ...p.env } });
    const asked = await off.agent.handle({ id: 'o2', text: 'với cái nóng thế này mình có nên mặc áo khoác không', origin: 'owner' });
    expect(asked.answer).toContain('Sếp muốn em mở lại nó thì nói "mở lại AI riêng".');
    // with the PC's AI off nobody can judge a sentence (the second wall): this order is read before it, and asks no AI
    for (const [i, text] of ['mở lại Ollama', 'mở lại AI riêng'].entries()) {
      const again = await off.agent.handle({ id: `w${i}`, text, origin: 'owner' });
      expect(again).toMatchObject({ path: 'local', llmCalls: 0 });
      expect(again.answer).toMatch(/^Em mở lại AI riêng rồi/);
    }
    expect(off.opened.splice(0)).toEqual([{ start: 'Ollama' }, { start: 'Ollama' }]);
    off.agent.pcStateMsg(state({ ollamaUpdating: true }));
    const busy = await off.agent.handle({ id: 'o3', text: 'với cái lạnh thế này mình có nên mặc áo khoác không', origin: 'owner' });
    expect(busy.answer).toMatch(/^AI riêng trên máy tính đang tự cập nhật trong vài phút nên em chưa trả lời được/);
    expect(busy.answer).not.toContain('mở lại');
    expect(off.opened).toEqual([]);
  });
});
