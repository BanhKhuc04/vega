import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatFn } from '../src/agent';
import { gate } from '../src/cloud-gate';
import { loadConfig } from '../src/config';
import { Lessons, findCorrections, parseLessons } from '../src/lessons';
import { Memory } from '../src/memory';
import { Store } from '../src/store';
import { makeAgent } from './harness';

const owner = (text: string, id = 'UI-1') => ({ id, text, origin: 'owner' as const });
const NOW = new Date(2026, 11, 20, 3, 30).getTime();
/** A cloud router and the PC's model (M15): lessons may use only the PC's. */
const PC = { LLM_ROUTER: 'mock', LLM_LOCAL: 'pc', LLM_PC_BASE_URL: 'http://127.0.0.1:11434/v1', LLM_PC_MODEL: 'qwen', LLM_PC_PRICE_IN: '0', LLM_PC_PRICE_OUT: '0' };
const row = (ts: number, text: string, answer = 'ok') => ({ id: `c${ts}`, ts, text, origin: 'owner', path: 'local', answer, tools: [], llmCalls: 0 });

describe('lessons from corrections (M25)', () => {
  it('a correction follows its command within 2 minutes', () => {
    const t = NOW - 3_600_000;
    expect(
      findCorrections([
        row(t, 'bật đèn', 'Bedroom light on'),
        row(t + 30_000, 'không, đèn phòng khách cơ'),
        row(t + 60_000, 'sai rồi'), // corrects a correction: not a new case
        row(t + 600_000, 'mấy độ'),
        row(t + 1_200_000, 'không phải phòng này'), // 10 minutes later: not a correction of "mấy độ"
      ]),
    ).toEqual([{ said: 'bật đèn', answer: 'Bedroom light on', fix: 'không, đèn phòng khách cơ' }]);
    expect(findCorrections([row(t, 'bật quạt'), row(t + 10_000, 'không khí hôm nay thế nào'), row(t + 20_000, 'sài gòn mưa không')])).toEqual([]); // words, not "no"
    expect(findCorrections([row(t, 'bật quạt'), row(t + 10_000, 'khong, quat tran')])).toHaveLength(1);
    // "no" to a Confirm card (or the card's Cancel button, which sends "no") is a cancel, not a correction
    const cancelled = { ...row(t + 10_000, 'no', 'Đã huỷ.'), path: 'cancelled' };
    expect(findCorrections([{ ...row(t, 'khoá máy tính', 'Xác nhận: khoá máy tính?'), path: 'confirm' }, cancelled])).toEqual([]);
  });

  it('reads "N: lesson" lines, drops SKIP and numbers out of range', () => {
    expect(parseLessons('1: Đèn buổi tối là đèn phòng khách\n2: SKIP\n7: lạ\nrác', 2)).toEqual(['Đèn buổi tối là đèn phòng khách']);
  });

  it('keeps each new lesson once in the memory, learnt by the PC model only', async () => {
    const store = new Store(':memory:');
    const memory = new Memory(store, () => NOW);
    const t = NOW - 3_600_000;
    store.logCommand(row(t, 'bật đèn', 'Bedroom light on'));
    store.logCommand(row(t + 20_000, 'không, ý tôi là đèn phòng khách'));
    const asked: string[] = [];
    const used: string[] = [];
    const chat: ChatFn = async (p, req) => {
      used.push(p.name);
      asked.push(JSON.stringify(req.messages));
      return { message: { role: 'assistant', content: '1: Khi chủ nói "bật đèn" mà không nói phòng, chủ muốn đèn phòng khách' }, usage: { in: 50, out: 20 } };
    };
    const config = loadConfig(PC);
    const l = new Lessons({ store, memory, config, chat: gate(config.localAi, chat), log: () => {}, now: () => NOW });
    expect(await l.run(NOW)).toEqual(['Bài học: Khi chủ nói "bật đèn" mà không nói phòng, chủ muốn đèn phòng khách']);
    expect(asked[0]).toContain('đèn phòng khách');
    expect(await l.run(NOW)).toEqual([]); // the same lesson again: not stored twice
    expect(memory.all().filter((r) => r.text.startsWith('Bài học')).length).toBe(1);
    expect(used).toEqual(['pc', 'pc']);
    expect(store.callsOn('2026-12-20', 'lessons')).toBe(2);
  });

  it('the owner\'s corrections never go to the cloud: no AI on the PC, nothing is sent (cloud-gate.ts)', async () => {
    const store = new Store(':memory:');
    const memory = new Memory(store, () => NOW);
    const t = NOW - 3_600_000;
    store.logCommand(row(t, 'bật đèn', 'Bedroom light on'));
    store.logCommand(row(t + 20_000, 'không, ý tôi là đèn phòng khách'));
    const cloud = { LLM_ROUTER: 'gw', LLM_GW_BASE_URL: 'https://api.example.com/v1', LLM_GW_MODEL: 'big', LLM_GW_API_KEY: 'k', LLM_GW_PRICE_IN: '1', LLM_GW_PRICE_OUT: '1' };
    const config = loadConfig(cloud);
    const sent: string[] = [];
    const logs: string[] = [];
    const l = new Lessons({ store, memory, config, chat: gate(config.localAi, async (p) => (sent.push(p.name), { message: { role: 'assistant', content: '1: x' }, usage: { in: 1, out: 1 } })), log: (m) => logs.push(m), now: () => NOW });
    expect(await l.run(NOW)).toEqual([]);
    expect(sent).toEqual([]);
    expect(logs.join('\n')).toContain('no AI on the PC');
  });

  it('a stored lesson goes to the AI with a related command next time', async () => {
    const store = new Store(':memory:');
    const memory = new Memory(store);
    memory.remember('Bài học: khi đọc sách buổi tối, chủ muốn đèn phòng khách', 'vi');
    const sent: string[] = [];
    const chat: ChatFn = async (_p, req) => (sent.push(JSON.stringify(req.messages)), { message: { role: 'assistant', content: 'Được.' }, usage: { in: 1, out: 1 } });
    const t = makeAgent({ chat, deps: { memory, store } });
    await t.agent.handle(owner('kể mình nghe cách đọc sách hiệu quả hơn'));
    expect(sent.join()).toContain('Bài học: khi đọc sách buổi tối');
  });
});

describe('multi-step tasks (M25)', () => {
  afterEach(() => vi.useRealTimers());
  const tools = (names: string[], content: string | null = null): ReturnType<ChatFn> =>
    Promise.resolve({ message: { role: 'assistant', content, tool_calls: names.map((n, i) => ({ id: `t${i}`, type: 'function' as const, function: { name: n, arguments: '{}' } })) }, usage: { in: 100, out: 100 } });

  it('shows the plan line when the AI calls several tools at once', async () => {
    let n = 0;
    const chat: ChatFn = () => (n++ === 0 ? tools(['list_devices', 'system_status'], 'Xem thiết bị rồi xem hệ thống') : Promise.resolve({ message: { role: 'assistant', content: 'Xong.' }, usage: { in: 1, out: 1 } }));
    const t = makeAgent({ chat });
    await t.agent.handle(owner('kiểm tra nhà và hệ thống giúp'));
    expect(t.thinks().some((s) => s.data?.plan === 'Xem thiết bị rồi xem hệ thống')).toBe(true);
  });

  it('stops at the task ceiling and says what was done', async () => {
    const t = makeAgent({ chat: () => tools(['list_devices']), config: { taskMaxUsd: 0.0001 } });
    const out = await t.agent.handle(owner('kể chuyện cười đi'));
    expect(out.path).toBe('budget');
    expect(out.answer).toMatch(/^Dừng: .*TASK_MAX_USD.*Đã làm: /);
    expect(out.llmCalls).toBe(1);
  });

  it('announces a switch that did not change', async () => {
    vi.useFakeTimers();
    const t = makeAgent();
    await t.agent.handle(owner('bật đèn phòng khách'));
    expect(t.sets).toEqual([{ device: 'livingroom/light', on: true }]);
    vi.advanceTimersByTime(5000); // the recording bus never echoes the new state
    expect(t.said).toHaveLength(1);
    expect(t.said[0]).toMatch(/light không phản hồi: vẫn đang tắt\.$/);
  });

  it('says nothing when the switch reported its new state', async () => {
    vi.useFakeTimers();
    const t = makeAgent();
    await t.agent.handle(owner('bật đèn phòng khách'));
    t.registry.apply('vega/livingroom/light/state', JSON.stringify({ v: 1, on: true }));
    vi.advanceTimersByTime(5000);
    expect(t.said).toEqual([]);
  });
});
