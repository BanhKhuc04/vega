import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { systemHealth } from '@vega/contract';
import { loadConfig } from '../src/config';
import { HealthWatch } from '../src/health';
import { Parts, probeAi } from '../src/parts';
import type { AiProbe, Part } from '../src/parts';

const MIN = 60_000;
const T0 = Date.parse('2026-12-25T06:00:00Z');
const STARTED = '2026-12-25T05:58:34.400260176Z';
const iso = (ms: number) => new Date(ms).toISOString();
const NAMES = ['mosquitto', 'vega-ui', 'vega-brain', 'vega-voice', 'vega-vision'];

function setup(opts: { ai?: AiProbe; localAi?: boolean; url?: string } = {}) {
  const s = {
    now: T0,
    mqtt: true,
    pc: { online: true, agent: '26.1+c0cce69', at: T0 - 5 * MIN } as { online: boolean; agent?: string; game?: boolean; ollamaUpdating?: boolean; at: number | null } | null,
    ai: opts.ai ?? { gate: true, ollama: true, version: '0.12.3', models: [{ name: 'qwen3.5:4b', loaded: true }] },
    probes: 0,
  };
  const config = loadConfig({ VEGA_COMMIT: 'c0cce69aaaaa', LLM_OLLAMA_MODEL: 'qwen3.5:4b', LLM_OLLAMA_PRICE_IN: '0', LLM_OLLAMA_PRICE_OUT: '0', LLM_OLLAMA_BASE_URL: opts.url ?? 'http://100.64.0.9:11434/v1', LLM_OLLAMA_API_KEY: 'gate-secret', ...(opts.localAi !== false && { LLM_LOCAL: 'ollama' }) });
  const health = new HealthWatch({ backupMaxH: 36, notify: () => {}, log: () => {}, diskFreePct: () => 50, now: () => s.now });
  const back = { n: 0 };
  const parts = new Parts({ config, health, pc: () => s.pc, aiBack: () => void back.n++, mqtt: () => s.mqtt, probe: async () => (s.probes++, s.ai), now: () => s.now });
  const report = (change: Record<string, object | null> = {}) =>
    health.onHealth(JSON.stringify({ v: 1, ts: iso(s.now), services: NAMES.filter((n) => change[n] !== null).map((name) => ({ name, state: 'running', health: 'healthy', restarts: 0, version: name === 'mosquitto' ? '2.1.4' : name === 'vega-voice' ? '24afb34' : 'c0cce69', started: STARTED, ...change[name] })) }));
  const get = (id: Part['id']) => parts.list().find((p) => p.id === id)!;
  return { s, parts, health, report, get, back };
}

describe('the list of parts', () => {
  it('everything up: 12 parts in a fixed order, no problem, and nothing secret or private in it', async () => {
    const { s, parts, health, report, get } = setup();
    expect(report()).toBe(true);
    health.onBackup(JSON.stringify({ v: 1, ts: iso(T0 - 60 * MIN), ok: true, offsite: true }));
    parts.onMic('on', false);
    await parts.tick();
    const list = parts.list();
    expect(list.map((p) => p.id)).toEqual(['brain', 'voice', 'vision', 'mqtt', 'ui', 'pc-agent', 'mic', 'gate', 'ollama', 'backup', 'health', 'same-version']);
    expect(list.filter((p) => p.up !== true || p.problem !== null)).toEqual([]);
    // voice on an older commit is fine: an unchanged image is not replaced
    expect(get('voice')).toMatchObject({ version: '24afb34', since: Date.parse(STARTED), seen: s.now });
    expect(get('mqtt').version).toBe('2.1.4');
    expect(get('pc-agent')).toMatchObject({ version: 'c0cce69', since: T0 - 5 * MIN });
    expect(get('ollama').models).toEqual([{ name: 'qwen3.5:4b', loaded: true }]);
    expect(JSON.stringify(list)).not.toMatch(/gate-secret|100\.64|11434|http/);
  });

  it("Ollama's own update is not \"off\"; back from off it is told once, so its model is loaded before a question", async () => {
    const { s, parts, get, back } = setup();
    const look = async (ollama: boolean) => ((s.ai = { ...s.ai, ollama }), (s.now += MIN), await parts.tick(), get('ollama'));
    expect((await look(true)).up).toBe(true);
    expect(back.n).toBe(0);
    const closed = await look(false);
    expect(closed).toMatchObject({ up: false, problem: expect.stringMatching(/ trên máy tính không chạy\.$/) });
    expect(closed.off).toBeUndefined();
    s.pc = { ...s.pc!, game: true };
    expect(await look(false)).toMatchObject({ up: false, off: true }); // closed for a game: no fault
    s.pc = { ...s.pc!, game: false, ollamaUpdating: true };
    expect(await look(false)).toMatchObject({ up: null, problem: 'AI riêng đang tự cập nhật, chờ vài phút.' });
    s.pc = { ...s.pc!, ollamaUpdating: false };
    expect((await look(true)).up).toBe(true);
    await look(true);
    expect(back.n).toBe(1);
  });

  it('not known is never up, and always says why', async () => {
    const { s, parts, get } = setup();
    const unsure = () => parts.list().filter((p) => p.up === null);
    s.pc = null;
    expect(unsure().map((p) => p.id)).toEqual(['voice', 'vision', 'mqtt', 'ui', 'pc-agent', 'mic', 'gate', 'ollama', 'backup', 'health', 'same-version']);
    expect(unsure().every((p) => !!p.problem && p.seen === null)).toBe(true);
    s.pc = { online: false, agent: '26.1+c0cce69', at: null };
    parts.onMic('on', true); // retained from before: says nothing while the PC is off
    await parts.tick();
    expect(s.probes).toBe(0);
    expect(get('pc-agent').up).toBe(false);
    for (const id of ['mic', 'gate', 'ollama', 'same-version'] as const) expect(get(id)).toMatchObject({ up: null, problem: expect.stringContaining('tắt') as string });
    s.pc = { online: true, agent: '26.1', at: T0 };
    expect(get('same-version')).toMatchObject({ up: null, problem: expect.stringContaining('chưa so được') as string });
  });

  it('a silent report turns the containers into "not known", with when they were last seen', () => {
    const { s, report, get } = setup();
    report();
    s.now += 6 * MIN;
    expect(get('voice')).toMatchObject({ up: null, seen: T0, since: null });
    expect(get('health')).toMatchObject({ up: false, seen: T0 });
    expect(get('brain').up).toBe(true);
  });

  it('containers down, unhealthy, starting or missing', () => {
    const { report, get } = setup();
    report({ 'vega-voice': { state: 'exited', health: 'none' }, 'vega-vision': { health: 'unhealthy' }, 'vega-ui': { health: 'starting' }, mosquitto: null });
    expect(get('voice')).toMatchObject({ up: false, since: null, problem: 'Giọng nói trên Pi không chạy.' });
    expect(get('vision')).toMatchObject({ up: false, problem: 'Phần nhìn trên Pi đang chạy nhưng không trả lời.' });
    expect(get('ui')).toMatchObject({ up: null });
    expect(get('mqtt').up).toBe(false);
  });

  it('without MQTT the PC is not known, whatever it said last', async () => {
    const { s, parts, report, get } = setup();
    report();
    await parts.tick();
    s.mqtt = false;
    expect(get('mqtt').up).toBe(false);
    for (const id of ['pc-agent', 'mic', 'gate', 'ollama', 'same-version'] as const) expect(get(id).up, id).toBeNull();
  });

  it('gate and Ollama: asked once a minute, each blamed on its own, since when once a change was seen', async () => {
    const { s, parts, get } = setup();
    await parts.tick();
    s.now += 30_000;
    await parts.tick();
    expect(s.probes).toBe(1);
    expect(get('ollama')).toMatchObject({ up: true, since: null, seen: T0 });
    const down = (s.now += MIN);
    s.ai = { gate: true, ollama: false, version: null, models: [] };
    await parts.tick();
    expect(get('gate').up).toBe(true);
    expect(get('ollama')).toMatchObject({ up: false, since: down, problem: 'AI riêng trên máy tính không chạy.' });
    s.now += MIN;
    s.ai = { gate: false, ollama: null, version: null, models: [] };
    await parts.tick();
    expect(get('gate').up).toBe(false);
    expect(get('ollama')).toMatchObject({ up: null, problem: expect.stringContaining('Cổng gác') as string });
    s.now += MIN;
    s.ai = { gate: true, ollama: true, version: '0.12.3', models: [{ name: 'other:1b', loaded: false }] };
    await parts.tick();
    expect(get('ollama')).toMatchObject({ up: true, problem: expect.stringContaining('thiếu model') as string });
  });

  it('the AI on the PC not turned on is said, not probed; nor is a cloud named in LLM_LOCAL', async () => {
    for (const opts of [{ localAi: false }, { url: 'https://api.example.com/v1' }]) {
      const { s, parts, get } = setup(opts);
      await parts.tick();
      expect(s.probes).toBe(0);
      expect(get('gate')).toMatchObject({ up: null, problem: 'AI trên máy tính chưa được bật.' });
    }
  });

  it('microphone off or unplugged; backup failed, old or only on the Pi; two versions', () => {
    const { s, parts, health, get } = setup();
    parts.onMic('off', false);
    expect(get('mic')).toMatchObject({ up: false, since: null, problem: 'Sếp đang tắt mic.' });
    s.now += MIN;
    parts.onMic('missing', false);
    expect(get('mic')).toMatchObject({ up: false, since: s.now });
    health.onBackup(JSON.stringify({ v: 1, ts: iso(s.now), ok: true, offsite: false }));
    expect(get('backup')).toMatchObject({ up: true, problem: expect.stringContaining('chỉ nằm trên Pi') as string });
    health.onBackup(JSON.stringify({ v: 1, ts: iso(s.now), ok: false, offsite: false, error: 'x' }));
    expect(get('backup')).toMatchObject({ up: false, problem: 'Lần sao lưu gần nhất bị lỗi.' });
    health.onBackup(JSON.stringify({ v: 1, ts: iso(s.now - 40 * 60 * MIN), ok: true, offsite: true }));
    expect(get('backup')).toMatchObject({ up: false, problem: 'Bản sao lưu gần nhất đã quá cũ.' });
    s.pc = { online: true, agent: '26.1+24afb34', at: T0 };
    expect(get('same-version')).toMatchObject({ up: false, problem: 'Hai máy đang chạy hai bản khác nhau: Pi c0cce69, máy tính 24afb34.' });
  });
});

it('contract v29: version and started are optional, a time from Docker is accepted', () => {
  const s = { name: 'mosquitto', state: 'running', health: 'healthy', restarts: 0 };
  const ok = (x: object) => systemHealth.safeParse({ v: 1, ts: iso(T0), services: [{ ...s, ...x }] }).success;
  expect([ok({}), ok({ version: '2.1.4', started: STARTED }), ok({ version: '' }), ok({ started: 'yesterday' })]).toEqual([true, true, false, false]);
});

describe('probeAi', () => {
  let server: Server | null = null;
  afterEach(() => void server?.close());
  const listen = async (answer: Parameters<typeof createServer>[1]) => {
    server = createServer(answer!);
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  };

  it('asks with the token, and lists the models with the loaded ones', async () => {
    const asked: string[] = [];
    const url = await listen((req, res) => {
      asked.push(`${req.method} ${req.url} ${req.headers.authorization}`);
      res.end(JSON.stringify(req.url === '/api/version' ? { version: '0.12.3' } : { models: req.url === '/api/ps' ? [{ name: 'a:1b' }] : [{ name: 'a:1b' }, { name: 'b:2b' }, { name: 7 }] }));
    });
    expect(await probeAi(url, 'k')).toEqual({ gate: true, ollama: true, version: '0.12.3', models: [{ name: 'a:1b', loaded: true }, { name: 'b:2b', loaded: false }] });
    expect(asked.sort()).toEqual(['GET /api/ps Bearer k', 'GET /api/tags Bearer k', 'GET /api/version Bearer k']);
  });

  it('tells a gate whose Ollama is off, one that refuses the token, and no gate at all', async () => {
    const off = await listen((req) => req.socket.destroy()); // what ollama_gate.py does
    expect(await probeAi(off)).toMatchObject({ gate: true, ollama: false });
    server!.close();
    expect(await probeAi(off, undefined, 500)).toMatchObject({ gate: false, ollama: null });
    const refuses = await listen((_req, res) => void res.writeHead(401).end());
    expect(await probeAi(refuses)).toMatchObject({ gate: true, ollama: null });
  });
});
