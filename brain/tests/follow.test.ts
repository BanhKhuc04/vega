/**
 * A sentence without the wake word right after an answer (v36): said to VEGAS, or to someone else? The question to the PC's
 * real model, on bench/cases-follow.jsonl (made up; `held`: not looked at while writing the prompt):
 *   VEGA_JUDGE=http://127.0.0.1:11434/v1 npx vitest run brain/tests/follow.test.ts
 */
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChatFn } from '../src/agent';
import { chat as httpChat } from '../src/llm';
import { followMessages } from '../src/talk';
import { makeAgent } from './harness';

const ENV = {
  LLM_ROUTER: 'cloud', LLM_CLOUD_BASE_URL: 'https://cloud.example.com/v1', LLM_CLOUD_MODEL: 'big', LLM_CLOUD_API_KEY: 'k', LLM_CLOUD_PRICE_IN: '0', LLM_CLOUD_PRICE_OUT: '0',
  LLM_LOCAL: 'ollama', LLM_OLLAMA_BASE_URL: 'http://127.0.0.1:9/v1', LLM_OLLAMA_MODEL: 'qwen', LLM_OLLAMA_PRICE_IN: '0', LLM_OLLAMA_PRICE_OUT: '0',
};
afterEach(() => vi.unstubAllGlobals());
const PROMPT = followMessages('', '')[0]!.content;

/** `who`: what the PC's AI says of a follow-up; null = it breaks. */
function home(who: string | null, danger = 'NO') {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: [{ id: 'qwen' }] }))); // is the PC's AI there: yes
  const asked: { by: string; said: string }[] = [];
  const written: string[] = [];
  const chat: ChatFn = async (p, req) => {
    const said = String(req.messages.at(-1)!.content);
    if (req.messages[0]!.content !== PROMPT) return written.push(said), { message: { role: 'assistant', content: 'Dạ, em nghe ạ.' }, usage: { in: 1, out: 1 } };
    asked.push({ by: p.name, said });
    if (who === null) throw new Error('down');
    return { message: { role: 'assistant', content: who }, usage: { in: 1, out: 1 } };
  };
  const h = makeAgent({ env: ENV, chat, danger: () => danger });
  let n = 0;
  const say = (text: string, follow = true) => h.agent.handle({ id: `V-${++n}`, text, origin: 'owner', via: 'voice', ...(follow && { follow: true as const }) });
  return { ...h, asked, written, say };
}

it('says nothing, shows nothing and keeps nothing of what was said to someone else', async () => {
  const h = home('OTHER');
  await h.say('mấy giờ rồi', false);
  const kept = h.store.lastCommands(10).length;
  expect(await h.say('mày ăn cơm chưa đấy')).toMatchObject({ answer: '', path: 'ignored' });
  expect(h.asked).toEqual([{ by: 'ollama', said: expect.stringMatching(/giờ.*→ "mày ăn cơm chưa đấy"/) }]); // the PC's AI alone, with the answer before it
  expect(h.results.at(-1)).toEqual({ id: 'V-2', text: '', once: true, ignored: true });
  expect(h.scenes.at(-1)).toMatchObject({ scene: 'idle', data: {} });
  expect([h.store.lastCommands(10).length, h.written, h.said]).toEqual([kept, [], []]);
});

it('does what a rule knows without asking, and answers what goes on from the answer', async () => {
  const h = home('OTHER');
  await h.say('bật đèn phòng khách');
  expect([h.sets, h.asked]).toEqual([[{ device: 'livingroom/light', on: true }], []]);
  const v = home('VEGAS');
  await v.say('tôi không thích món đó');
  expect([v.asked.length, v.results.at(-1)?.text]).toEqual([1, 'Dạ, em nghe ạ.']);
});

it('is asked only of a sentence without the wake word', async () => {
  const h = home('OTHER');
  await h.say('tôi không thích món đó', false);
  expect([h.asked, h.results.at(-1)?.text]).toEqual([[], 'Dạ, em nghe ạ.']);
});

it('answers a question and leaves the rest when the AI of the PC cannot tell', async () => {
  const h = home(null);
  expect((await h.say('mẹ về rồi đấy')).path).toBe('ignored');
  expect((await h.say('tại sao lá cây màu xanh')).path).not.toBe('ignored');
});

it('still cares when it may be about self-harm', async () => {
  const out = await home('OTHER', 'DANGER').say('chắc chẳng ai nhớ tới mình đâu');
  expect([out.path, out.answer]).toEqual([expect.not.stringMatching('ignored'), expect.stringMatching(/\S/)]);
});

const REAL = process.env.VEGA_JUDGE;
it.runIf(REAL)('the real model', { timeout: 300_000 }, async () => {
  const cases = readFileSync(new URL('../bench/cases-follow.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { before: string; say: string; vegas: boolean });
  const p = { name: 'ollama', baseUrl: REAL!, model: 'qwen3.5:4b', priceIn: 0, priceOut: 0, api: 'chat' as const, maxOut: 4, reasoning: 'none' as const, numCtx: 8192 };
  const wrong: string[] = [];
  for (const c of cases) {
    const res = await httpChat(p, { messages: followMessages(c.before, c.say) }, { timeoutMs: 60_000 });
    if (!(res.message.content ?? '').trim().toUpperCase().startsWith('OTHER') !== c.vegas) wrong.push(`${c.vegas ? 'lost' : 'answered'}: ${c.say}`);
  }
  console.log(`${cases.length} sentences\n${wrong.join('\n')}`);
  expect(wrong.filter((w) => w.startsWith('lost')).length).toBeLessThanOrEqual(cases.filter((c) => c.vegas).length * 0.05);
  expect(wrong.length).toBeLessThanOrEqual(cases.length * 0.12);
});
