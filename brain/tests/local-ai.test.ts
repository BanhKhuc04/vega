import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatFn } from '../src/agent';
import { SYSTEM_PROMPT } from '../src/agent';
import { LlmUnavailable, chat } from '../src/llm';
import { mockChat } from '../src/mock';
import { fakeOllama } from './fakeollama';
import { makeAgent, script } from './harness';

const owner = (text: string, id = 'UI-1') => ({ id, text, origin: 'owner' as const });
/** A sentence the local router does not know: the router picks get_sensor, then the answer is written. */
const ASK = 'với cái nóng thế này mình có nên mặc áo khoác không';
/** General knowledge, none of the owner's data (brief 0043): the cloud's work. */
const PUBLIC = 'thủ đô của Úc là gì';
/** A cloud AI (https, off the owner's machines): the in-process mock answers for it, but cloud-gate.ts sees a cloud. */
const CLOUD = { LLM_ROUTER: 'cloud', LLM_CLOUD_BASE_URL: 'https://cloud.example.com/v1', LLM_CLOUD_MODEL: 'big', LLM_CLOUD_API_KEY: 'k', LLM_CLOUD_PRICE_IN: '0', LLM_CLOUD_PRICE_OUT: '0' };
/** The answer to a private question while only the cloud is left (the owner's rule). */
const OFF = 'Máy tính đang tắt nên em chưa trả lời được câu này ạ: lời của sếp em không gửi lên mạng. Lịch, thời tiết, nhắc việc và đồ trong nhà thì sếp vẫn hỏi em được.';
/** Real HTTP to the fake PC, the mock for the cloud. */
const send: ChatFn = (p, req, o) => (p.name === 'cloud' ? Promise.resolve(mockChat(req)) : chat(p, req, o));

/** Real HTTP to the fake PC, the mock for the cloud; records who answered each turn. `cloudDown`: no internet. */
function recorder(opts: { cloudDown?: boolean } = {}) {
  const who: string[] = [];
  const fn: ChatFn = (p, req, o) => {
    who.push(p.name);
    if (opts.cloudDown && p.name !== 'ollama') return Promise.reject(new LlmUnavailable('offline', `${p.name}: fetch failed`));
    return send(p, req, o);
  };
  return { who, fn };
}

let pc: Awaited<ReturnType<typeof fakeOllama>> | null = null;
afterEach(async () => {
  await pc?.close();
  pc = null;
  vi.unstubAllGlobals();
});
/** The PC switched off or asleep: nobody answers, so the probe runs out of time. */
function silent() {
  const real = fetch;
  vi.stubGlobal('fetch', (u: string, i?: RequestInit) => (String(u).endsWith('/models') ? Promise.reject(new DOMException('timed out', 'TimeoutError')) : real(u, i)));
}
/** The PC with Ollama; `off`: it was there once, now switched off. */
async function thePc(off = false) {
  const p = await fakeOllama();
  if (off) {
    await p.close();
    silent();
  } else pc = p;
  return { ...p, env: { ...CLOUD, ...p.env } };
}

describe('M15 · AI on the PC (brief 0019)', () => {
  it('budget spent and the PC on: the PC model answers, free, and the screen shows LOCAL AI', async () => {
    const p = await thePc();
    const r = recorder();
    const t = makeAgent({ env: p.env, config: { budgetUsdDay: 0 }, chat: r.fn, temp: 27.2 });
    const out = await t.agent.handle(owner(ASK));
    expect(out).toMatchObject({ path: 'llm', answer: 'Phòng ngủ 27,2°C', llmCalls: 2 });
    expect(r.who).toEqual(['ollama', 'ollama']); // the cloud is never asked
    expect(t.results).toEqual([{ id: 'UI-1', text: 'Phòng ngủ 27,2°C', localAi: true }]);
    expect(t.usage.at(-1)).toMatchObject({ spentUsd: 0, calls: 2 });
    expect(t.thinks().flatMap((s) => s.data!.chips!.map((c) => c.label))).not.toContain('BUDGET');
  });

  it('what is read aloud is capped at 256 tokens, and one cut off ends with its last whole sentence', async () => {
    const p = await thePc();
    const asked: (number | undefined)[] = [];
    const says = (content: string, out: number): ChatFn => async (q) => (asked.push(q.maxOut), { message: { role: 'assistant', content }, usage: { in: 1, out } });
    const say = async (env: Record<string, string>, content: string, out: number) => (await makeAgent({ noPcState: true, env: { ...p.env, ...env }, chat: says(content, out) }).agent.handle(owner(ASK))).answer;
    const none = { LLM_OLLAMA_REASONING_EFFORT: 'none' };
    expect(await say(none, 'Trời 27.5 độ thì thôi ạ. Áo mỏng là đủ, còn nếu sếp ra', 256)).toBe('Trời 27.5 độ thì thôi ạ.');
    expect(await say(none, 'Áo mỏng là đủ ạ', 20)).toBe('Áo mỏng là đủ ạ');
    expect(await say({ LLM_OLLAMA_REASONING_EFFORT: 'low' }, 'Áo mỏng là đủ ạ', 300)).toBe('Áo mỏng là đủ ạ');
    expect(asked).toEqual([256, 256, 512]);
  });

  it('budget spent and the PC off: a private question is refused before any budget talk, local commands still run', async () => {
    const p = await thePc(true);
    const r = recorder();
    const t = makeAgent({ noPcState: true, env: p.env, config: { budgetUsdDay: 0 }, chat: r.fn });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'no_llm', answer: OFF, llmCalls: 0 });
    expect(r.who).toEqual([]);
    expect(t.results[0]).not.toHaveProperty('localAi');
    expect(await t.agent.handle(owner('bật đèn', 'UI-2'))).toMatchObject({ path: 'local', answer: 'Đã bật đèn phòng khách' });
  });

  it('no internet and the PC on: a public question goes to the PC, and for a minute the cloud is not even tried', async () => {
    const p = await thePc();
    const r = recorder({ cloudDown: true });
    let now = Date.now();
    const t = makeAgent({ env: p.env, chat: r.fn, temp: 27.2, deps: { now: () => now } });
    await t.agent.handle(owner(PUBLIC));
    expect(r.who).toEqual(['cloud', 'ollama']);
    expect(t.results[0]).toMatchObject({ localAi: true });
    r.who.length = 0;
    now += 30_000;
    await t.agent.handle(owner(PUBLIC, 'UI-2'));
    expect(r.who).toEqual(['ollama']);
    now += 61_000; // the internet may be back: the cloud is tried again
    r.who.length = 0;
    await t.agent.handle(owner(PUBLIC, 'UI-3'));
    expect(r.who).toEqual(['cloud', 'ollama']);
  });

  it('no internet and the PC off: a private question is never tried on the cloud; a public one says "offline"', async () => {
    const p = await thePc(true);
    const r = recorder({ cloudDown: true });
    const t = makeAgent({ noPcState: true, env: p.env, chat: r.fn });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'no_llm', answer: OFF });
    expect(r.who).toEqual([]);
    expect(await t.agent.handle(owner(PUBLIC, 'UI-2'))).toMatchObject({ path: 'offline', answer: expect.stringMatching(/^Mất kết nối AI/) });
    expect(r.who).toEqual(['cloud']);
  });

  it('brief 0043 AI split, the PC on: the PC routes and answers everything that is not public; the cloud is never asked', async () => {
    const p = await thePc();
    const r = recorder();
    const t = makeAgent({ env: p.env, chat: r.fn, temp: 27.2 });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'llm', answer: 'Phòng ngủ 27,2°C', llmCalls: 2 });
    expect(r.who).toEqual(['ollama', 'ollama']);
    expect(t.results[0]).toMatchObject({ localAi: true });
    expect(await t.agent.handle(owner('bật đèn', 'UI-2'))).toMatchObject({ path: 'local' });
    expect(t.results[1]).not.toHaveProperty('localAi'); // a local command: the chip goes away
  });

  it('the owner\'s rule, the PC off: a private question never goes to the cloud (said honestly), a public one does', async () => {
    const p = await thePc(true);
    const r = recorder();
    const t = makeAgent({ noPcState: true, env: p.env, chat: r.fn, temp: 27.2 });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'no_llm', answer: OFF, llmCalls: 0 });
    expect(r.who).toEqual([]);
    expect(t.results[0]).not.toHaveProperty('localAi');
    await t.agent.handle(owner(PUBLIC, 'UI-2'));
    expect(r.who).toEqual(['cloud']);
    expect(await t.agent.handle(owner('bật đèn', 'UI-3'))).toMatchObject({ path: 'local', answer: 'Đã bật đèn phòng khách' });
  });

  it('no PC model at all and only a cloud: a private question is refused, with the reason', async () => {
    const r = recorder();
    const t = makeAgent({ env: CLOUD, chat: r.fn, temp: 27.2 });
    expect((await t.agent.handle(owner(ASK))).answer).toBe('Chưa có AI trên máy tính nên em chưa trả lời được câu này ạ: lời của sếp em không gửi lên mạng. Lịch, thời tiết, nhắc việc và đồ trong nhà thì sếp vẫn hỏi em được.');
    expect(r.who).toEqual([]);
  });

  it('the PC model fails mid-answer: never retried on the cloud, said as it is, and not asked again for a minute', async () => {
    const p = await thePc();
    p.state.failChat = true;
    const r = recorder();
    const t = makeAgent({ env: p.env, chat: r.fn, temp: 27.2 });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'no_llm', answer: OFF.replace('Máy tính đang tắt', 'AI trên máy tính đang lỗi') });
    expect(r.who).toEqual(['ollama']);
    expect(t.results[0]).not.toHaveProperty('localAi');
    r.who.length = 0;
    await t.agent.handle(owner(ASK, 'UI-2'));
    expect(r.who).toEqual([]);
  });

  it('no cloud provider at all: the PC does everything while on, "no AI" while off', async () => {
    const p = await thePc();
    const r = recorder();
    const t = makeAgent({ env: { ...p.env, LLM_ROUTER: 'none' }, chat: r.fn, temp: 27.2 });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'llm', answer: 'Phòng ngủ 27,2°C' });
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
    expect(r.who).toEqual(['cloud']);
    expect(sent[0]).not.toContain('áo khoác'); // the earlier, private turn stays home
    expect(t.results[1]).not.toHaveProperty('localAi');
  });

  it('read aloud: an answer the PC model wrote without a tool stays off the cloud voice; a public one from the cloud need not', async () => {
    const p = await thePc();
    const who: string[] = [];
    const chat: ChatFn = (prov) => (who.push(prov.name), Promise.resolve({ message: { role: 'assistant', content: `câu của ${prov.name}` }, usage: { in: 1, out: 1 } }));
    let now = Date.now();
    const t = makeAgent({ env: p.env, chat, deps: { now: () => now } });
    now += 10 * 60_000; // past the first minutes after a start, when every text is private
    const mine = await t.agent.handle(owner(ASK));
    const open = await t.agent.handle(owner(PUBLIC, 'UI-2'));
    expect([who, mine.calls, open.calls]).toEqual([['ollama', 'cloud'], [], []]);
    expect([mine, open].map((o) => t.agent.isPrivateAnswer(o.answer))).toEqual([true, false]);
  });

  it('only VEGAS is closed on the PC (the owner quit it): its AI still answers, and an order for the PC says what is closed', async () => {
    const p = await thePc();
    const r = recorder();
    const t = makeAgent({ env: p.env, chat: r.fn, temp: 27.2 });
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    expect((await t.agent.handle(owner(ASK))).path).toBe('llm');
    expect(new Set(r.who)).toEqual(new Set(['ollama']));
    expect((await t.agent.handle(owner('máy đang mở những app nào', 'UI-2'))).answer).toBe('VEGAS trên máy tính đang đóng, sếp mở lại nó giúp em nhé.');
    expect((await t.agent.handle(owner('máy tính có đang bật không', 'UI-3'))).answer).toBe('Máy tính đang bật nhưng VEGAS trên đó đang đóng ạ.');
    // work nobody asked for stays off: a game would not be known
    expect(await t.agent.pcModelReady()).toBe(false);
  });

  it('VEGAS and its AI both closed, the PC on: said so, and nothing goes to the cloud', async () => {
    const p = await fakeOllama();
    await p.close(); // the port refuses
    const r = recorder();
    const t = makeAgent({ env: { ...CLOUD, ...p.env }, chat: r.fn, temp: 27.2 });
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    expect((await t.agent.handle(owner(ASK))).answer).toMatch(/^VEGAS và AI trên máy tính đều đang đóng nên em/);
    expect(r.who).toEqual([]);
  });

  it('brief 0043 AI split, the PC off (pc_state): a private question is refused, nothing sent', async () => {
    const p = await thePc(true);
    const r = recorder();
    const t = makeAgent({ env: p.env, chat: r.fn, temp: 27.2 });
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'no_llm', answer: OFF });
    expect(r.who).toEqual([]);
    // private PC data is never asked of the cloud: the PC is off, so nothing is sent at all
    expect((await t.agent.handle(owner('hôm nay tôi làm gì', 'UI-2'))).answer).toContain('Nhật ký máy tính đang tắt');
    expect((await t.agent.handle(owner('máy đang mở những app nào', 'UI-3'))).answer).toBe('Máy tính đang tắt hoặc chưa mở VEGAS ạ.');
    expect(r.who).toEqual([]);
  });

  it('a call to the PC model may take 30 s (LLM_LOCAL_TIMEOUT_MS); past it, the owner is told, never the cloud', async () => {
    const p = await thePc();
    const waited: [string, number | undefined][] = [];
    const fn: ChatFn = (prov, req, o) => {
      waited.push([prov.name, o?.timeoutMs]);
      return prov.name === 'ollama' ? Promise.reject(new LlmUnavailable('offline', 'ollama: timeout')) : send(prov, req, o);
    };
    const t = makeAgent({ env: p.env, chat: fn, temp: 27.2 });
    expect(t.config.localAiTimeoutMs).toBe(30_000);
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'error', answer: expect.stringMatching(/^AI trên máy tính (?:trả lời chậm quá|còn đang nạp model)/) }); // the warm-up may still run
    expect(waited).toEqual([['ollama', 30_000]]);
    expect(t.results[0]).not.toHaveProperty('localAi');
  });

  it('C2: a public turn on the cloud gets the public tools only; "owner_data" asks the turn again on the PC, and is refused when the PC is off', async () => {
    const p = await thePc();
    const seen: [string, string[]][] = [];
    const fn: ChatFn = (prov, req, o) => {
      seen.push([prov.name, (req.tools ?? []).map((t) => t.function.name)]);
      if (prov.name !== 'ollama' && req.tools?.some((t) => t.function.name === 'owner_data')) return script([{ name: 'owner_data', args: {} }])(prov, req, o);
      return send(prov, req, o);
    };
    const t = makeAgent({ env: p.env, chat: fn, temp: 27.2 });
    await t.agent.handle(owner(PUBLIC));
    expect(seen[0]![0]).toBe('cloud');
    expect(seen[0]![1].every((n) => ['web_search', 'convert', 'owner_data'].includes(n))).toBe(true);
    expect(seen[0]![1]).toContain('owner_data');
    expect(seen.slice(1).map((s) => s[0])).toEqual(['ollama']); // given back: the PC's AI, never the cloud with tools
    seen.length = 0;
    silent();
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    expect(await t.agent.handle(owner(PUBLIC, 'UI-2'))).toMatchObject({ path: 'no_llm', answer: OFF });
    expect(seen.map((s) => s[0])).toEqual(['cloud']); // the PC off: the cloud never gets the owner's tools
  });

  /** The PC model picks `first`, then runs out of time; the cloud records what it was sent. */
  function midTurn(first: { name: string; args: Record<string, unknown> }) {
    const pick = script([first]);
    const cloud: string[] = [];
    let pcCalls = 0;
    const fn: ChatFn = (p, req, o) => {
      if (p.name !== 'ollama') return (cloud.push(JSON.stringify(req.messages)), send(p, req, o));
      return ++pcCalls === 1 ? pick(p, req, o) : Promise.reject(new LlmUnavailable('offline', 'ollama: timeout'));
    };
    return { fn, cloud };
  }

  it('the PC model runs out of time after a pc_query: the PC text never goes to the cloud, the brain says so itself', async () => {
    const p = await thePc();
    const m = midTurn({ name: 'pc_query', args: { what: 'disks' } });
    const t = makeAgent({ env: p.env, chat: m.fn });
    t.pcq.reply = () => ({ ok: true, disks: [{ drive: 'C:', type: 'fixed', totalGb: 512, freeGb: 33.3 }] });
    const out = await t.agent.handle(owner('ổ nào trên máy mình sắp đầy rồi nhỉ'));
    expect(out).toMatchObject({ path: 'error', answer: 'Em nghĩ chưa ra kịp ạ, lát sếp hỏi lại em nhé.' });
    expect(t.queries).toEqual(['disks']);
    expect(m.cloud).toEqual([]);
  });

  it('the PC model runs out of time after a home tool: the reading never goes to the cloud; what ran is said', async () => {
    const p = await thePc();
    const m = midTurn({ name: 'get_sensor', args: { metric: 'temp', room: 'bedroom' } });
    const t = makeAgent({ env: p.env, chat: m.fn, temp: 27.2 });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'error', answer: 'AI trên máy tính trả lời chậm quá nên em chưa có câu trả lời, sếp hỏi lại sau nhé. Đã làm: Phòng ngủ 27,2°C.' });
    expect(m.cloud).toEqual([]);
  });

  it('the PC comes on (pc_state): one tiny call loads the model, once per switch-on, with the tools and system prompt every private turn starts with', async () => {
    const p = await thePc();
    const t = makeAgent({ env: p.env, temp: 27.2 });
    await vi.waitFor(() => expect(p.hits.chat).toBe(1)); // the harness's pc_state online
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: true, ts: new Date().toISOString(), agent: 'test', contract: 24, host: 'TEST-PC' }));
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: true, ts: new Date().toISOString(), agent: 'test', contract: 24, host: 'TEST-PC' }));
    await vi.waitFor(() => expect(p.hits.chat).toBe(2));
    const warm = p.last.chat as { max_tokens: number; messages: unknown[]; tools: unknown[] };
    expect(warm).toMatchObject({ max_tokens: 1, messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: 'ok' }] });
    // Ollama reuses what it has read only while the start is the same: the first real question must begin exactly like this
    const s = script();
    const u = makeAgent({ env: p.env, temp: 27.2, chat: s });
    await u.agent.handle(owner(ASK));
    expect(warm.tools.length).toBeGreaterThan(10);
    expect(s.reqs[0]!.tools).toEqual(warm.tools);
    expect(s.reqs[0]!.messages[0]).toEqual(warm.messages[0]);
  });

  it('the owner starts speaking to the PC: the model is loaded while they talk, not again right after it was used', async () => {
    const p = await thePc();
    let now = Date.now();
    const t = makeAgent({ env: p.env, temp: 27.2, deps: { now: () => now } });
    await vi.waitFor(() => expect(p.hits.chat).toBe(1)); // pc_state online
    t.agent.coreListening();
    await t.agent.handle(owner(ASK)); // two turns
    expect(p.hits.chat).toBe(3);
    now += 5 * 60_000;
    t.agent.coreListening();
    t.agent.coreListening(); // the wake word twice: one load
    await vi.waitFor(() => expect(p.hits.chat).toBe(4));
    now += 5 * 60_000;
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    t.agent.coreListening();
    await new Promise((r) => setTimeout(r, 50));
    expect(p.hits.chat).toBe(4);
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

  it('LLM_<NAME>_NUM_CTX: Ollama\'s own /api/chat with options.num_ctx (its /v1 API stays at 4096); a tool turn round-trips', async () => {
    const p = await thePc();
    const t = makeAgent({ env: { ...p.env, LLM_OLLAMA_NUM_CTX: '8192', LLM_OLLAMA_REASONING_EFFORT: 'none' }, temp: 27.2 });
    expect(t.config.providers.ollama).toMatchObject({ numCtx: 8192 });
    expect(await t.agent.handle(owner(ASK))).toMatchObject({ path: 'llm', answer: 'Phòng ngủ 27,2°C', llmCalls: 2 });
    expect(p.hits.chat).toBe(0);
    expect(p.hits.native).toBe(3); // the warm-up on pc_state online, pick the tool, write the answer
    const body = p.last.native as { options: Record<string, number>; think: boolean; stream: boolean; messages: { role: string; tool_calls?: { function: { arguments: unknown } }[]; tool_name?: string }[] };
    expect(body).toMatchObject({ stream: false, think: false, options: { num_ctx: 8192, temperature: 0 } });
    expect(body.messages.find((m) => m.tool_calls)!.tool_calls![0]!.function.arguments).toBeTypeOf('object');
    expect(body.messages.find((m) => m.role === 'tool')!.tool_name).toBe('get_sensor');
    for (const bad of ['1024', '8k', '999999']) expect(makeAgent({ env: { ...p.env, LLM_OLLAMA_NUM_CTX: bad } }).config.providers.ollama).toBeUndefined();
  });

  it('a model that reads far too slowly is loaded again after the answer, at most once in 10 minutes', async () => {
    let now = Date.now();
    let ms = 3300; // for 440 tokens: 133 a second, as measured on 2026-12-26
    const bodies: { messages: unknown[]; keep_alive?: number }[] = [];
    vi.stubGlobal('fetch', async (u: unknown, i?: { body?: string }) => {
      if (!String(u).endsWith('/api/chat')) return new Response(JSON.stringify({ data: [{ id: 'm' }] }));
      bodies.push(JSON.parse(i!.body!) as (typeof bodies)[number]);
      return new Response(JSON.stringify({ message: { content: 'Dạ sếp.' }, done: true, prompt_eval_count: 440, prompt_eval_duration: ms * 1e6, eval_count: 2 }));
    });
    const env = { LLM_ROUTER: 'ollama', LLM_LOCAL: 'ollama', LLM_OLLAMA_BASE_URL: 'http://127.0.0.1:9/v1', LLM_OLLAMA_MODEL: 'm', LLM_OLLAMA_PRICE_IN: '0', LLM_OLLAMA_PRICE_OUT: '0', LLM_OLLAMA_NUM_CTX: '8192' };
    const t = makeAgent({ env, chat, noPcState: true, deps: { now: () => now } });
    const unloads = () => bodies.filter((b) => b.keep_alive === 0 && !b.messages.length).length;
    const ask = async () => (await t.agent.handle(owner('buồn ngủ ghê')), await new Promise((r) => setTimeout(r, 20)));
    await ask();
    expect(unloads()).toBe(1);
    expect(bodies.at(-1)!.messages).toHaveLength(2); // and warm again
    await ask();
    expect(unloads()).toBe(1);
    now += 11 * 60_000;
    await ask();
    expect(unloads()).toBe(2);
    now += 11 * 60_000;
    ms = 500;
    await ask();
    expect(unloads()).toBe(2);
    vi.unstubAllGlobals();
  });

  it('NUM_CTX: a photo goes as bare base64 in images', async () => {
    const c = makeAgent({ env: { LLM_ROUTER: 'mock', LLM_PC_BASE_URL: 'http://127.0.0.1:11434/v1', LLM_PC_MODEL: 'm', LLM_PC_PRICE_IN: '0', LLM_PC_PRICE_OUT: '0', LLM_PC_NUM_CTX: '8192' } }).config;
    let url = '';
    let body: { messages: { content: string; images?: string[] }[] } = { messages: [] };
    const fetchImpl = (async (u: string, init: { body: string }) => ((url = u), (body = JSON.parse(init.body) as typeof body), new Response(JSON.stringify({ message: { content: 'một con mèo' }, prompt_eval_count: 9, eval_count: 3 })))) as unknown as typeof fetch;
    const r = await chat(c.providers.pc!, { messages: [{ role: 'user', content: [{ type: 'text', text: 'có gì?' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/AA==' } }] }] }, { fetchImpl });
    expect(url).toBe('http://127.0.0.1:11434/api/chat');
    expect(body.messages[0]).toEqual({ role: 'user', content: 'có gì?', images: ['/9j/AA=='] });
    expect(r).toEqual({ message: { role: 'assistant', content: 'một con mèo' }, usage: { in: 9, out: 3 } });
  });

  it('NUM_CTX: the words so far while Ollama writes, cut anywhere on the way; a stream that breaks off is no answer', async () => {
    const pc = makeAgent({ env: { LLM_ROUTER: 'mock', LLM_PC_BASE_URL: 'http://127.0.0.1:11434/v1', LLM_PC_MODEL: 'm', LLM_PC_PRICE_IN: '0', LLM_PC_PRICE_OUT: '0', LLM_PC_NUM_CTX: '8192' } }).config.providers.pc!;
    const bytes = new TextEncoder().encode(['Lá ', 'cây ', 'xanh'].map((content) => JSON.stringify({ message: { content }, done: false })).concat(JSON.stringify({ message: { content: '' }, done: true, prompt_eval_count: 9, eval_count: 3 })).join('\n') + '\n');
    const ask = async (all: Uint8Array) => {
      const parts: string[] = [];
      let stream: unknown;
      const body = new ReadableStream<Uint8Array>({ start: (c) => { for (let i = 0; i < all.length; i += 7) c.enqueue(all.slice(i, i + 7)); c.close(); } });
      const res = chat(pc, { messages: [{ role: 'user', content: 'x' }] }, { onText: (s) => parts.push(s), fetchImpl: (async (_: string, init: { body: string }) => ((stream = (JSON.parse(init.body) as { stream: unknown }).stream), new Response(body))) as unknown as typeof fetch });
      return { res: await res.catch((e: Error) => e), parts, stream };
    };
    expect(await ask(bytes)).toEqual({ res: { message: { role: 'assistant', content: 'Lá cây xanh' }, usage: { in: 9, out: 3 } }, parts: ['Lá ', 'Lá cây ', 'Lá cây xanh'], stream: true });
    expect((await ask(bytes.slice(0, 120))).res).toBeInstanceOf(Error);
  });

  it('NUM_CTX: a prompt over 90% of it is a warning in the log, with numbers only', async () => {
    const c = makeAgent({ env: { LLM_ROUTER: 'mock', LLM_PC_BASE_URL: 'http://127.0.0.1:11434/v1', LLM_PC_MODEL: 'm', LLM_PC_PRICE_IN: '0', LLM_PC_PRICE_OUT: '0', LLM_PC_NUM_CTX: '8192' } }).config;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ask = (n: number) => chat(c.providers.pc!, { messages: [{ role: 'user', content: 'bí mật' }] }, { fetchImpl: (async () => new Response(JSON.stringify({ message: { content: 'ok' }, prompt_eval_count: n }))) as unknown as typeof fetch });
    await ask(7372);
    expect(warn).not.toHaveBeenCalled();
    await ask(7373);
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/pc: the prompt is 7373 tokens, 90% of num_ctx 8192/));
    warn.mockRestore();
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
