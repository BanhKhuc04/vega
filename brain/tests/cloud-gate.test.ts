/**
 * The owner's rule as a CI barrier (cloud-gate.ts, docs/security.md §10f): the owner's data never goes to a cloud AI, not
 * even when the PC is off. Three layers: the gate itself, a scan of the brain's source for any other way out, and every
 * kind of private command run against a brain whose only AI is a cloud one. A change that opens a new path fails here.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ChatFn } from '../src/agent';
import { CloudRefused, cloudAllowed, gate, isLocal } from '../src/cloud-gate';
import type { Provider } from '../src/config';
import { Memory } from '../src/memory';
import { mockChat } from '../src/mock';
import { Store } from '../src/store';
import { FrameCache } from '../src/vision';
import type { Camera } from '../src/vision';
import { makeAgent } from './harness';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const sources = readdirSync(SRC)
  .filter((f) => f.endsWith('.ts'))
  .map((f) => ({ f, code: readFileSync(join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '') }));

const prov = (name: string, baseUrl: string): Provider => ({ name, baseUrl, model: 'm', priceIn: 0, priceOut: 0, api: 'chat', maxOut: 512 });
const answer = { message: { role: 'assistant' as const, content: 'ok' }, usage: { in: 1, out: 1 } };

describe('cloud-gate: the one place that decides', () => {
  it('local = the in-process mock, or LLM_LOCAL reached at a home address; everything else is a cloud', () => {
    expect(isLocal(prov('mock', 'mock://'), null)).toBe(true);
    expect(isLocal(prov('ollama', 'http://100.74.1.2:11434/v1'), 'ollama')).toBe(true);
    expect(isLocal(prov('ollama', 'http://localhost:11434/v1'), 'ollama')).toBe(true);
    expect(isLocal(prov('ollama', 'http://localhost:11434/v1'), null)).toBe(false); // not named as the PC's model
    expect(isLocal(prov('gw', 'https://api.example.com/v1'), 'gw')).toBe(false); // a cloud named in LLM_LOCAL
    expect(isLocal(prov('proxy', 'http://127.0.0.1:4000/v1'), 'ollama')).toBe(false); // a localhost proxy to a cloud
    expect(isLocal(prov('ollama', 'http://192.168.1.5:11434/v1'), 'ollama')).toBe(false); // the LAN is not home
    expect(isLocal(prov('ollama', 'http://100.200.1.2:11434/v1'), 'ollama')).toBe(false); // outside 100.64.0.0/10
    expect([cloudAllowed('public'), cloudAllowed('private')]).toEqual([true, false]);
  });

  it('private data to a cloud is refused before anything is sent; public data and local models pass', async () => {
    const sent: string[] = [];
    const g = gate('ollama', async (p) => (sent.push(p.name), answer));
    const cloud = prov('gw', 'https://api.example.com/v1');
    await expect(g(cloud, { messages: [] }, undefined, 'private')).rejects.toBeInstanceOf(CloudRefused);
    expect(sent).toEqual([]);
    await g(cloud, { messages: [] }, undefined, 'public');
    await g(prov('ollama', 'http://100.74.1.2:11434/v1'), { messages: [] }, undefined, 'private');
    expect(sent).toEqual(['gw', 'ollama']);
  });
});

describe('cloud-gate: no other way out (source scan)', () => {
  it('only cloud-gate.ts imports the HTTP chat client (ESLint no-restricted-imports says the same)', () => {
    const importers = sources.filter((s) => /import\s*\{[^}]*\bchat\b[^}]*\}\s*from\s*'\.\/llm'/.test(s.code)).map((s) => s.f);
    expect(importers).toEqual(['cloud-gate.ts']);
  });

  it("the calls that may carry data to a cloud as 'public' are exactly these", () => {
    const pub = sources.flatMap((s) => [...s.code.matchAll(/,\s*'public'\s*\)/g)].map(() => s.f));
    // agent.ts: the 1-token warm-up of the PC model ("ok"); research.ts: a web question and the pages found.
    // The AI loop's kind comes from isPublicQuestion (ai-split.ts, its own tests) and is not a literal.
    expect(pub.sort()).toEqual(['agent.ts', 'research.ts']);
  });

  it('every module that talks to the network is known, with what leaves the home', () => {
    const KNOWN: Record<string, string> = {
      'llm.ts': 'AI requests: only through cloud-gate.ts',
      'agent.ts': 'exchange rates (Fx): currency codes',
      'convert.ts': 'exchange rates: currency codes',
      'github.ts': 'GitHub API: reads CI runs, reruns a failed one on Confirm',
      'google.ts': "the owner's own Google account: reads the calendar and mail headers, adds or moves events on Confirm",
      'search.ts': 'web search (Tavily) and YouTube: the search words, public work',
      'telegram.ts': "Telegram: the owner's own chat, the channel they chose",
      'tts.ts': 'Azure speech: answer text; private answers are read by Piper only (security.md §10f, known gap)',
      'voice.ts': 'speech to text: the voice, only to STT_BASE_URL on the owner\'s machines (config.ts isHomeUrl, security.md §10f)',
      'vision.ts': 'vega-vision on the Pi itself (camera frames stay home)',
      'weather.ts': 'weather forecast: the home latitude and longitude',
    };
    const users = sources.filter((s) => /(?<![\w.-])fetch\b/.test(s.code)).map((s) => s.f).sort();
    expect(users).toEqual(Object.keys(KNOWN).sort());
  });
});

/** A brain whose only AI is a cloud one; the PC's model is set but off (the port refuses). Records who was asked. */
function cloudOnly(extra: { memory?: Memory; store?: Store } = {}) {
  const asked: string[] = [];
  const chat: ChatFn = async (p, req) => (asked.push(p.name), mockChat(req));
  const camera: Camera = { present: () => true, capture: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]) };
  const env = {
    LLM_ROUTER: 'cloud', LLM_VISION: 'cloud', LLM_RESEARCH: 'cloud',
    LLM_CLOUD_BASE_URL: 'https://cloud.example.com/v1', LLM_CLOUD_MODEL: 'big', LLM_CLOUD_API_KEY: 'k', LLM_CLOUD_PRICE_IN: '0', LLM_CLOUD_PRICE_OUT: '0',
    LLM_LOCAL: 'ollama', LLM_OLLAMA_BASE_URL: 'http://127.0.0.1:9/v1', LLM_OLLAMA_MODEL: 'qwen', LLM_OLLAMA_PRICE_IN: '0', LLM_OLLAMA_PRICE_OUT: '0',
  };
  const t = makeAgent({ env, chat, temp: 27.2, deps: { vision: { camera, frames: new FrameCache(60_000) }, ...extra } });
  t.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
  return { ...t, asked };
}
const owner = (text: string, id = 'UI-1') => ({ id, text, origin: 'owner' as const });

describe('cloud-gate: every kind of private command, only a cloud AI left', () => {
  it('home, memory, conversation, PC, screen, camera, teach photo: the cloud is never asked', async () => {
    const store = new Store(':memory:');
    const memory = new Memory(store);
    memory.remember('Tôi thích cà phê sữa đá buổi sáng', 'vi');
    const t = cloudOnly({ memory, store });
    t.pcq.reply = () => ({ ok: true, screen: { app: 'Chrome', title: 'Gmail', text: 'Mã OTP 123456' } });
    const said = [
      'với cái nóng thế này mình có nên mặc áo khoác không', // the home
      'sáng mai nên uống gì nhỉ', // the memory
      'thế còn buổi chiều thì sao', // the conversation
      'lịch hôm nay của tôi thế nào', // the calendar
      'đọc màn hình', // the screen
      'nhìn camera xem trong phòng có gì', // the camera
      'hôm nay tôi làm gì trên máy', // the PC journal
    ];
    for (const [i, text] of said.entries()) await t.agent.handle(owner(text, `UI-${i}`));
    expect(await t.agent.checkTeachPhoto(Buffer.from([0xff, 0xd8]), 'Ví')).toBeNull();
    expect(t.asked).toEqual([]);
  });

  it('a public question still goes to the cloud, without the memory', async () => {
    const t = cloudOnly();
    await t.agent.handle(owner('thủ đô của Úc là gì'));
    expect(t.asked).toEqual(['cloud']);
  });
});
