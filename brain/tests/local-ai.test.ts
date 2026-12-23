import { afterEach, describe, expect, it } from 'vitest';
import type { ChatFn } from '../src/agent';
import { LlmUnavailable, chat } from '../src/llm';
import { fakeOllama } from './fakeollama';
import { makeAgent } from './harness';

const owner = (text: string, id = 'UI-1') => ({ id, text, origin: 'owner' as const });
/** A sentence the local router does not know: the router picks get_sensor, then the answer is written. */
const ASK = 'với cái nóng thế này mình có nên mặc áo khoác không';
/** General knowledge, none of the owner's data (brief 0043): the cloud's work. */
const PUBLIC = 'thủ đô của Úc là gì';

/** Real HTTP to the fake PC, the mock for the cloud; records who answered each turn. `cloudDown`: no internet. */
function recorder(opts: { cloudDown?: boolean } = {}) {
  const who: string[] = [];
  const fn: ChatFn = (p, req, o) => {
    who.push(p.name);
    if (opts.cloudDown && p.name !== 'ollama') return Promise.reject(new LlmUnavailable('offline', `${p.name}: fetch failed`));
    return chat(p, req, o);
  };
  return { who, fn };
}

let pc: Awaited<ReturnType<typeof fakeOllama>> | null = null;
afterEach(async () => {
  await pc?.close();
  pc = null;
});
/** The PC with Ollama; `off`: it was there once, now switched off (the port refuses). */
async function thePc(off = false) {
  const p = await fakeOllama();
  if (off) await p.close();
  else pc = p;
  return p;
}

describe('M15 · AI on the PC (brief 0019)', () => {
  it('budget spent and the PC on: the PC model answers, free, and the screen shows LOCAL AI', async () => {
    const p = await thePc();
    const r = recorder();
    const t = makeAgent({ env: p.env, config: { budgetUsdDay: 0 }, chat: r.fn, temp: 27.2 });
    const out = await t.agent.handle(owner(ASK));
    expect(out).toMatchObject({ path: 'llm', answer: 'Bedroom 27.2°C', llmCalls: 2 });
    expect(r.who).toEqual(['ollama', 'ollama']); // the cloud is never asked
    expect(t.results).toEqual([{ id: 'UI-1', text: 'Bedroom 27.2°C', localAi: true }]);
    expect(t.usage.at(-1)).toMatchObject({ spentUsd: 0, calls: 2 });
    expect(t.thinks().flatMap((s) => s.data!.chips!.map((c) => c.label))).not.toContain('BUDGET');
  });

  it('budget spent and the PC off: today\'s behaviour, local commands only', async () => {
    const p = await thePc(true);
    const r = recorder();
    const t = makeAgent({ env: p.env, config: { budgetUsdDay: 0 }, chat: r.fn });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'budget', answer: 'Hết ngân sách AI hôm nay: chỉ chạy lệnh cục bộ.', llmCalls: 0 });
    expect(r.who).toEqual([]);
    expect(t.results[0]).not.toHaveProperty('localAi');
    expect(await t.agent.handle(owner('bật đèn', 'UI-2'))).toMatchObject({ path: 'local', answer: 'Living room light on' });
  });

  it('no internet and the PC on: a public question goes to the PC, and for a minute the cloud is not even tried', async () => {
    const p = await thePc();
    const r = recorder({ cloudDown: true });
    let now = Date.now();
    const t = makeAgent({ env: p.env, chat: r.fn, temp: 27.2, deps: { now: () => now } });
    await t.agent.handle(owner(PUBLIC));
    expect(r.who).toEqual(['mock', 'ollama']);
    expect(t.results[0]).toMatchObject({ localAi: true });
    r.who.length = 0;
    now += 30_000;
    await t.agent.handle(owner(PUBLIC, 'UI-2'));
    expect(r.who).toEqual(['ollama']);
    now += 61_000; // the internet may be back: the cloud is tried again
    r.who.length = 0;
    await t.agent.handle(owner(PUBLIC, 'UI-3'));
    expect(r.who).toEqual(['mock', 'ollama']);
  });

  it('no internet and the PC off: "offline" as today', async () => {
    const p = await thePc(true);
    const r = recorder({ cloudDown: true });
    const t = makeAgent({ env: p.env, chat: r.fn });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'offline', answer: expect.stringMatching(/^Mất kết nối AI/) });
    expect(r.who).toEqual(['mock']);
  });

  it('brief 0043 AI split, the PC on: the PC routes and answers everything that is not public; the cloud is never asked', async () => {
    const p = await thePc();
    const r = recorder();
    const t = makeAgent({ env: p.env, chat: r.fn, temp: 27.2 });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'llm', answer: 'Bedroom 27.2°C', llmCalls: 2 });
    expect(r.who).toEqual(['ollama', 'ollama']);
    expect(t.results[0]).toMatchObject({ localAi: true });
    expect(await t.agent.handle(owner('bật đèn', 'UI-2'))).toMatchObject({ path: 'local' });
    expect(t.results[1]).not.toHaveProperty('localAi'); // a local command: the chip goes away
  });

  it('cloud fine and the PC off: the cloud does everything, as today', async () => {
    const p = await thePc(true);
    const r = recorder();
    const t = makeAgent({ env: p.env, chat: r.fn, temp: 27.2 });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'llm', answer: 'Bedroom 27.2°C' });
    expect(r.who).toEqual(['mock', 'mock']);
    expect(t.results[0]).not.toHaveProperty('localAi');
  });

  it('the PC model fails mid-answer: that turn again on the cloud, and the PC counts as off', async () => {
    const p = await thePc();
    p.state.failChat = true;
    const r = recorder();
    const t = makeAgent({ env: p.env, chat: r.fn, temp: 27.2 });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'llm', answer: 'Bedroom 27.2°C' });
    expect(r.who).toEqual(['ollama', 'mock', 'mock']);
    expect(t.results[0]).not.toHaveProperty('localAi');
    r.who.length = 0;
    await t.agent.handle(owner(ASK, 'UI-2'));
    expect(r.who).toEqual(['mock', 'mock']);
  });

  it('no cloud provider at all: the PC does everything while on, "no AI" while off', async () => {
    const p = await thePc();
    const r = recorder();
    const t = makeAgent({ env: { ...p.env, LLM_ROUTER: 'none' }, chat: r.fn, temp: 27.2 });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'llm', answer: 'Bedroom 27.2°C' });
    expect(r.who).toEqual(['ollama', 'ollama']);
    const off = await thePc(true);
    const t2 = makeAgent({ env: { ...off.env, LLM_ROUTER: 'none' }, chat: r.fn });
    expect(await t2.agent.handle(owner(ASK))).toMatchObject({ path: 'no_llm', llmCalls: 0 });
  });

  it('brief 0043 AI split, the PC on: a public question goes to the cloud, without the memory or the conversation', async () => {
    const p = await thePc();
    const r = recorder();
    const sent: string[] = [];
    const t = makeAgent({ env: p.env, chat: (prov, req, o) => (sent.push(JSON.stringify(req.messages)), r.fn(prov, req, o)), temp: 27.2 });
    await t.agent.handle(owner(ASK));
    r.who.length = 0;
    sent.length = 0;
    await t.agent.handle(owner(PUBLIC, 'UI-2'));
    expect(r.who).toEqual(['mock']);
    expect(sent[0]).not.toContain('áo khoác'); // the earlier, private turn stays home
    expect(t.results[1]).not.toHaveProperty('localAi');
  });

  it('brief 0043 AI split, the PC off (pc_state): the cloud as before, the PC not even probed', async () => {
    const p = await thePc();
    const r = recorder();
    const t = makeAgent({ env: p.env, chat: r.fn, temp: 27.2 });
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'llm', answer: 'Bedroom 27.2°C' });
    expect(r.who).toEqual(['mock', 'mock']);
    expect(p.hits.models).toBe(0);
    // private PC data is never asked of the cloud: the PC is off, so nothing is sent at all
    expect((await t.agent.handle(owner('hôm nay tôi làm gì', 'UI-2'))).answer).toContain('Nhật ký máy tính đang tắt');
    expect((await t.agent.handle(owner('máy đang mở những app nào', 'UI-3'))).answer).toBe('Máy tính đang tắt hoặc chưa chạy VEGAS.');
    expect(r.who).toEqual(['mock', 'mock']);
  });

  it('a call to the PC model may take 30 s (LLM_LOCAL_TIMEOUT_MS); past it, that turn again on the cloud', async () => {
    const p = await thePc();
    const waited: [string, number | undefined][] = [];
    const fn: ChatFn = (prov, req, o) => {
      waited.push([prov.name, o?.timeoutMs]);
      return prov.name === 'ollama' ? Promise.reject(new LlmUnavailable('offline', 'ollama: timeout')) : chat(prov, req, o);
    };
    const t = makeAgent({ env: p.env, chat: fn, temp: 27.2 });
    expect(t.config.localAiTimeoutMs).toBe(30_000);
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'llm', answer: 'Bedroom 27.2°C' });
    expect(waited).toEqual([['ollama', 30_000], ['mock', 20_000], ['mock', 20_000]]);
    expect(t.results[0]).not.toHaveProperty('localAi');
  });

  it('LLM_<NAME>_REASONING_EFFORT: sent as reasoning_effort (none turns qwen3.5 thinking off); anything else drops the provider', async () => {
    const p = await thePc();
    const c = makeAgent({ env: { ...p.env, LLM_OLLAMA_REASONING_EFFORT: 'none' } }).config;
    expect(c.providers.ollama).toMatchObject({ reasoning: 'none' });
    let body: Record<string, unknown> = {};
    await chat(c.providers.ollama!, { messages: [{ role: 'user', content: 'chào' }] }, { fetchImpl: (async (_u: string, init: { body: string }) => ((body = JSON.parse(init.body) as Record<string, unknown>), new Response(JSON.stringify({ choices: [{ message: { content: 'chào' } }] })))) as unknown as typeof fetch });
    expect(body.reasoning_effort).toBe('none');
    expect(makeAgent({ env: { ...p.env, LLM_OLLAMA_REASONING_EFFORT: 'max' } }).config.providers.ollama).toBeUndefined();
    expect(makeAgent({ env: p.env }).config.providers.ollama).not.toHaveProperty('reasoning');
  });

  it('the PC is probed at most once a minute', async () => {
    const p = await thePc();
    let now = Date.now();
    const t = makeAgent({ env: p.env, temp: 27.2, deps: { now: () => now } });
    await t.agent.handle(owner(ASK));
    await t.agent.handle(owner(ASK, 'UI-2'));
    expect(p.hits.models).toBe(1);
    now += 61_000;
    await t.agent.handle(owner(ASK, 'UI-3'));
    expect(p.hits.models).toBe(2);
  });
});
