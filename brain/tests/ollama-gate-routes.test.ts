/**
 * Every call the brain makes to the PC's Ollama must pass the gate's allow-list (infra/pc/ollama_gate.py ROUTES). Rolling out
 * PR 245 missed GET /v1/models (Reachability), and private answers were down until PR 261 added it. This runs the brain's
 * own call sites against a recording fetch, so a new endpoint fails here before it fails on the PC.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Provider } from '../src/config';
import { Reachability, chat, unload } from '../src/llm';

const ROOT = join(__dirname, '..', '..');
const gate = readFileSync(join(ROOT, 'infra', 'pc', 'ollama_gate.py'), 'utf8');
const ROUTES = new Set([.../^ROUTES = \{([\s\S]*?)^\}/m.exec(gate)![1]!.matchAll(/\("([A-Z]+)", "([^"]+)"\)/g)].map((m) => `${m[1]} ${m[2]}`));

/** What the brain asks for, as "METHOD /path"; the answer is a minimal valid one of either API. */
function recorder() {
  const seen: string[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    seen.push(`${init?.method ?? 'GET'} ${new URL(String(url)).pathname}`);
    const body = { choices: [{ message: { role: 'assistant', content: 'ok' } }], message: { role: 'assistant', content: 'ok' }, usage: {}, data: [] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { seen, fetchImpl };
}

const PC: Provider = { name: 'ollama', baseUrl: 'http://100.64.0.11:11434/v1', model: 'qwen3.5:4b', priceIn: 0, priceOut: 0, apiKey: 'gate-token' };

describe("the Ollama gate lets through every call the brain makes (PR 245, PR 261)", () => {
  it('reads the allow-list from the gate', () => {
    expect(ROUTES.size).toBeGreaterThanOrEqual(5);
    expect(ROUTES).toContain('POST /api/chat');
  });

  it('chat on the OpenAI API and on the native one (NUM_CTX), the reachability probe, and taking the model off the card', async () => {
    const r = recorder();
    await chat(PC, { messages: [{ role: 'user', content: 'hi' }] }, { fetchImpl: r.fetchImpl }).catch(() => {});
    await chat({ ...PC, numCtx: 8192 }, { messages: [{ role: 'user', content: 'hi' }] }, { fetchImpl: r.fetchImpl }).catch(() => {});
    await new Reachability(PC, () => 0, { fetchImpl: r.fetchImpl }).up();
    vi.stubGlobal('fetch', r.fetchImpl);
    await unload(PC);
    vi.unstubAllGlobals();
    expect(r.seen).toEqual(['POST /v1/chat/completions', 'POST /api/chat', 'GET /v1/models', 'POST /api/chat']);
    for (const call of r.seen) expect(ROUTES, `${call} is not in ollama_gate.py ROUTES`).toContain(call);
  });

  it('no other code builds a request on a provider\'s base URL (a new one belongs in the test above)', () => {
    const src = join(ROOT, 'brain', 'src');
    const sites = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts'))
      .flatMap((f) => readFileSync(join(src, f), 'utf8').split('\n').filter((l) => /\$\{[^}]*\.baseUrl/.test(l)).map(() => f.replace(/\\/g, '/')));
    // llm.ts: chat, unload and Reachability (covered above); voice.ts: speech to text, a separate service on the PC, never Ollama
    expect(sites.sort()).toEqual(['llm.ts', 'llm.ts', 'llm.ts', 'voice.ts']);
  });
});
