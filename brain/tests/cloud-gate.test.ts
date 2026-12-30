/**
 * The owner's rule as a CI barrier (cloud-gate.ts, docs/security.md §10f): the owner's data never goes to a cloud AI, not
 * even when the PC is off. Three layers: the gate itself, a scan of the brain's source for any other way out, and every
 * kind of private command run against a brain whose only AI is a cloud one. A change that opens a new path fails here.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatFn } from '../src/agent';
import { CloudRefused, cloudAllowed, gate, isLocal } from '../src/cloud-gate';
import type { Provider } from '../src/config';
import { Memory } from '../src/memory';
import { mockChat } from '../src/mock';
import { Store } from '../src/store';
import { FrameCache } from '../src/vision';
import type { Camera } from '../src/vision';
import { makeAgent } from './harness';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SRC = join(ROOT, 'brain/src');
const stripTs = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
// every folder level (review L3): a module in brain/src/<sub>/ is scanned too; names are relative, with "/"
const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => ({ f: f.replaceAll('\\', '/'), code: stripTs(readFileSync(join(SRC, f), 'utf8')) }));

/** Any way of reaching llm.ts's chat: a named or namespace import, a re-export, import() or require(), with ' or ", .js or .ts or none, from any folder. */
const LLM = String.raw`\s*['"](?:\.{1,2}\/)+(?:[\w.-]+\/)*llm(?:\.[jt]s)?['"]`;
const CHAT_PATHS = [
  new RegExp(String.raw`import\s*\{[^}]*\bchat\b[^}]*\}\s*from` + LLM),
  new RegExp(String.raw`import\s*\*\s*as\s+\w+\s*from` + LLM),
  new RegExp(String.raw`export\s*(?:\*|\{[^}]*\bchat\b[^}]*\})\s*from` + LLM),
  new RegExp(String.raw`\b(?:import|require)\s*\(` + LLM + String.raw`\s*\)`),
];
const reachesChat = (code: string) => CHAT_PATHS.some((r) => r.test(code));
/** The shapes the review found slipping through the old regex and ESLint pattern (L3), plus the obvious relatives. */
const BYPASSES = [
  "import { chat } from './llm.js';",
  'import { chat } from "./llm";',
  "import { costUsd, chat as c } from '../llm.js';",
  "import * as llm from './llm';",
  "export { chat } from './llm.ts';",
  "export * from '../../llm';",
  "const { chat } = await import('./llm');",
  "const m = await import( \"../llm.js\" );",
  "const { chat } = require('./llm');",
];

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
  it('only cloud-gate.ts reaches the HTTP chat client, by any import shape, in any folder (ESLint says the same)', () => {
    expect(sources.filter((s) => reachesChat(s.code)).map((s) => s.f)).toEqual(['cloud-gate.ts']);
    // the scan itself: every known bypass is caught, the type-only and other-name imports the brain really has are not
    for (const b of BYPASSES) expect(reachesChat(b), b).toBe(true);
    for (const ok of ["import type { ChatRequest } from './llm';", "import { LlmUnavailable, costUsd } from './llm';", "import { chatLabel } from './chat';"]) expect(reachesChat(ok), ok).toBe(false);
  });

  it('ESLint refuses every bypass shape, in brain/src and in a sub-folder (review L3)', async () => {
    const { ESLint } = await import('eslint');
    const eslint = new ESLint({ cwd: ROOT });
    for (const [i, code] of BYPASSES.filter((b) => !b.includes('require(')).entries())
      for (const file of [`brain/src/leak${i}.ts`, `brain/src/sub/leak${i}.ts`]) {
        const [r] = await eslint.lintText(`${code}\nexport {};\n`, { filePath: join(ROOT, file) });
        const rules = r!.messages.map((m) => m.ruleId);
        expect(rules.some((id) => id === 'no-restricted-imports' || id === 'no-restricted-syntax'), `${file}: ${code} -> ${JSON.stringify(rules)}`).toBe(true);
      }
  }, 60_000);

  it("the calls that may carry data to a cloud as 'public' are exactly these", () => {
    const pub = sources.flatMap((s) => [...s.code.matchAll(/,\s*'public'\s*\)/g)].map(() => s.f));
    // research.ts: a web question and the pages found. show.ts: the same for a spoken search, whose sentence the wall called public.
    // howto.ts: a how-to question the wall called public and `ownLife` does not hold, and the pages found.
    // The AI loop's kind comes from isPublicQuestion (ai-split.ts, its own tests) and is not a literal.
    expect(pub.sort()).toEqual(['howto.ts', 'research.ts', 'show.ts']);
  });

  it('every module that talks to the network is known, with what leaves the home', () => {
    const KNOWN: Record<string, string> = {
      'llm.ts': 'AI requests: only through cloud-gate.ts',
      'agent.ts': 'exchange rates (Fx): currency codes',
      'convert.ts': 'exchange rates: currency codes',
      'github.ts': 'GitHub API: reads CI runs, reruns a failed one on Confirm',
      'google.ts': "the owner's own Google account: reads the calendar and mail headers, adds or moves events on Confirm",
      'parts.ts': "the gate and Ollama on the owner's PC (isHomeUrl): version and model names, no content",
      'picture.ts': "a page's picture for a card (brief 0050): only that the home asked for it; public addresses only, no word of the owner's",
      'search.ts': 'web search (Tavily) and YouTube: the search words, public work',
      'show.ts': "nothing itself: names picture.ts's `fetch`, which gets the addresses of public pages' pictures (brief 0050)",
      'telegram.ts': "Telegram: the owner's own chat, the channel they chose",
      'tts.ts': 'Azure speech: answer text; private answers are read by Piper only (security.md §10f, known gap)',
      'voice.ts': 'speech to text: the voice, only to STT_BASE_URL on the owner\'s machines (config.ts isHomeUrl, security.md §10f)',
      'vision.ts': 'vega-vision on the Pi itself (camera frames stay home)',
      'weather.ts': 'weather forecast: the home latitude and longitude',
    };
    const users = sources.filter((s) => /(?<![\w.-])fetch\b|from 'node:https'/.test(s.code)).map((s) => s.f).sort();
    expect(users).toEqual(Object.keys(KNOWN).sort());
  });

  it('the Python services: every module that may talk to the network is known, with what leaves the home (review L3)', () => {
    // a network library imported anywhere, at any indent (lazy imports included); comments and strings with "import" do not count
    const NET = /^\s*(?:import|from)\s+(?:urllib\.request|urllib3|requests|httpx|aiohttp|edge_tts|paho|websockets?|http\.client|socket|ssl|ftplib|smtplib|openai|anthropic|groq|google|huggingface_hub|ollama)\b/m;
    const KNOWN: Record<string, string> = {
      'pc-agent/agent.py': "the brain's own /voice/stt and /voice/tts on the Pi (VEGA_STT_URL, VEGA_TTS_URL), over Tailscale",
      'pc-agent/appwindow.py': "asks the Pi's own nginx whether /desk.html is there (the host of MQTT_URL); sends nothing",
      'pc-agent/ear.py': 'GitHub releases: downloads the public speaker model once, when the owner first enrols their voice; sends nothing',
      'pc-agent/game.py': "Ollama on this PC only (127.0.0.1, no proxy): takes its models off the graphics card; no word of the owner's",
      'pc-agent/main.py': "MQTT to the Pi's broker (wss through its nginx); socket: this PC's own name",
      'voice/server.py': 'edge-tts (Microsoft): answer text; private answers are read by Piper only (security.md §10f)',
      'infra/pi/mini-screen/vega_mini.py': "MQTT to the broker on the same Pi (127.0.0.1)",
    };
    // a virtualenv or cache is not ours (and large): skipped, not walked
    const walk = (d: string): string[] =>
      readdirSync(join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (/^(\.venv|venv|node_modules|__pycache__|\.pio)$/.test(e.name) ? [] : walk(`${d}/${e.name}`)) : [`${d}/${e.name}`]));
    const py = ['pc-agent', 'vision', 'voice', 'infra'].flatMap(walk).filter((f) => f.endsWith('.py') && !/\/(test_[^/]*|tests\/.*)$/.test(f));
    expect(py.length).toBeGreaterThan(20); // the walk found the services
    const users = py.filter((f) => NET.test(readFileSync(join(ROOT, f), 'utf8'))).sort();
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

describe('a web search and research are ways out too: nothing of the owner\'s goes to them', () => {
  afterEach(() => vi.unstubAllGlobals());
  /** A brain with a cloud AI, research and a web search; `pc`: what the PC's AI answers (none: the PC is off). */
  function wired(pc?: ToolUse) {
    const left: string[] = [];
    vi.stubGlobal('fetch', async (u: unknown, i?: { body?: string }) => {
      const url = String(u);
      if (url.startsWith('http://127.0.0.1:9')) return new Response(JSON.stringify({ data: [{ id: 'qwen' }] }));
      left.push(`${new URL(url).hostname} ${decodeURIComponent(url)} ${i?.body ?? ''}`);
      return new Response(JSON.stringify({ results: [{ title: 't', url: 'https://e.com', content: 'c' }], items: [] }));
    });
    let turn = 0;
    const chat: ChatFn = async (p, req) => {
      if (p.name === 'cloud') return (left.push('cloud'), mockChat(req));
      return { message: turn++ || !pc ? { role: 'assistant', content: 'Xong.' } : { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: pc.name, arguments: JSON.stringify(pc.args) } }] }, usage: { in: 1, out: 1 } };
    };
    const env = {
      LLM_ROUTER: 'cloud', LLM_RESEARCH: 'cloud', TAVILY_API_KEY: 'tvly-x', YOUTUBE_API_KEY: 'yt-x',
      LLM_CLOUD_BASE_URL: 'https://cloud.example.com/v1', LLM_CLOUD_MODEL: 'big', LLM_CLOUD_API_KEY: 'k', LLM_CLOUD_PRICE_IN: '0', LLM_CLOUD_PRICE_OUT: '0',
      LLM_LOCAL: 'ollama', LLM_OLLAMA_BASE_URL: 'http://127.0.0.1:9/v1', LLM_OLLAMA_MODEL: 'qwen', LLM_OLLAMA_PRICE_IN: '0', LLM_OLLAMA_PRICE_OUT: '0',
    };
    const store = new Store(':memory:');
    const memory = new Memory(store);
    memory.remember('anh Tuấn là đồng nghiệp của tôi', 'vi');
    const t = makeAgent({ env, chat, deps: { memory, store } });
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: !!pc }));
    return { ...t, left };
  }
  interface ToolUse { name: string; args: Record<string, unknown> }

  const PRIVATE = [
    'so sánh lương của tôi', 'tìm hiểu bệnh trầm cảm của tôi', 'tìm hiểu về bệnh trầm cảm', 'tim hieu benh gut cua toi', 'so sánh điểm Giải tích 4,5 với Vật lý 8',
    'tìm hiểu cách nộp muộn báo cáo lab của tôi', 'nghiên cứu lịch của mình tuần này', 'tìm hiểu tại sao phòng ngủ nóng', 'Vegas ơi, tìm hiểu vì sao mẹ hay mệt', 'tìm hiểu về Tuấn',
    '/research my salary', 'compare my grades', 'research why my house is cold', 'so sánh hai cái tệp hôm qua',
    'điểm Giải tích là gì', 'file điểm thi là gì', 'mật khẩu wifi là gì', 'bệnh trầm cảm là gì', 'hạn nộp báo cáo lab là gì', 'xem ngày thi là gì', 'what is my grade',
  ];
  const PRIVATE_SEARCHES = ['tìm kiếm lương của tôi', 'tìm kiếm file điểm thi Khúc Việt Anh', '/search my medical records', 'tìm trên web bệnh của tôi', 'tra trên mạng điểm thi của mình', 'google lương của tôi', 'search the web for my address', 'lên mạng tìm thuốc cho mẹ'];
  const PUBLIC = ['so sánh iPhone 16 và 17', 'tìm hiểu về lỗ đen', 'tìm hiểu về Hồ Chí Minh', 'so sánh ưu điểm của React và Vue', 'nghiên cứu cảm biến CO2 rẻ', 'research home assistant vs openhab', 'tìm kiếm điểm chuẩn bách khoa', 'tìm kiếm ổ cắm thông minh', 'search smart plug', 'giải thích thuyết tương đối'];

  it.each([...PRIVATE, ...PRIVATE_SEARCHES])('private, the PC on or off: %s', async (text) => {
    for (const pc of [undefined, { name: 'web_search', args: { query: 'giá vàng hôm nay' } }]) {
      const t = wired(pc);
      await t.agent.handle(owner(text));
      expect(t.left).toEqual([]);
    }
  });

  it.each([...PRIVATE, ...PRIVATE_SEARCHES])('said as a correction, private all the same: %s', async (text) => {
    for (const opener of ['không, ', 'không, ý tôi là ', 'không phải, tôi hỏi ', 'ý tôi là '])
      for (const pc of [undefined, { name: 'web_search', args: { query: 'giá vàng hôm nay' } }]) {
        const t = wired(pc);
        await t.agent.handle(owner(opener + text));
        expect(t.left, opener).toEqual([]);
      }
  });

  it('a public search said as a correction still goes out', async () => {
    for (const text of ['không, ý tôi là so sánh iPhone 16 và 17', 'không, tìm hiểu về lỗ đen', 'không, ý tôi là tìm kiếm điểm chuẩn bách khoa']) {
      const t = wired({ name: 'web_search', args: { query: 'x' } });
      await t.agent.handle(owner(text));
      expect(t.left, text).not.toEqual([]);
    }
  });

  it.each(PRIVATE_SEARCHES)('a search asked for by name is refused in one sentence, no AI: %s', async (text) => {
    const out = await wired({ name: 'web_search', args: { query: text } }).agent.handle(owner(text));
    expect(out).toMatchObject({ path: 'local', llmCalls: 0 });
    expect(out.answer).toMatch(/riêng tư|private/);
  });

  /** The PC on, its AI saying "PUBLIC" (harness.ts); wall.test.ts has the real answers, and the PC off. */
  const ON = { name: 'web_search', args: { query: 'x' } };
  it.each(PUBLIC)('public, still goes out: %s', async (text) => {
    const t = wired(ON);
    await t.agent.handle(owner(text));
    expect(t.left).not.toEqual([]);
  });

  it('the PC\'s AI cannot carry private words out in a search, an address or a song it makes up', async () => {
    for (const pc of [
      { name: 'web_search', args: { query: 'quà cho đồng nghiệp Tuấn' } },
      { name: 'open', args: { url: 'https://www.google.com/search?q=l%C6%B0%C6%A1ng+c%E1%BB%A7a+t%C3%B4i' } },
      { name: 'play_music', args: { query: 'nhạc cho người bị trầm cảm' } },
    ]) {
      const t = wired(pc);
      await t.agent.handle(owner('gợi ý gì hay hay đi'));
      expect(t.left, pc.name).toEqual([]);
      expect(t.opened, pc.name).toEqual([]);
    }
  });

  it('words the PC\'s AI chose wait for the owner\'s yes, shown as they are; a song with "em" in its title goes at once', async () => {
    const q = wired({ name: 'web_search', args: { query: 'giá vàng hôm nay' } });
    const card = await q.agent.handle(owner('vàng dạo này thế nào'));
    expect(card).toMatchObject({ path: 'confirm' });
    expect(card.answer).toContain('tìm trên mạng "giá vàng hôm nay"');
    expect(q.left).toEqual([]);
    expect((await q.agent.handle(owner('có'))).answer).toContain('trang cho "giá vàng hôm nay"');
    expect(q.left.join()).toContain('giá vàng');
    const m = wired({ name: 'play_music', args: { query: 'Em của ngày hôm qua' } });
    await m.agent.handle(owner('mở bài Em của ngày hôm qua'));
    expect(m.left.join()).toContain('Em');
  });
});
