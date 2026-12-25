import { afterEach, describe, expect, it } from 'vitest';
import { CONTRACT_VERSION } from '@vega/contract';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { authorized } from '../src/api';
import type { ApiDeps } from '../src/api';
import { loadConfig } from '../src/config';
import { Locator } from '../src/locate';
import { routeLocal } from '../src/local';
import { Store, dayOf } from '../src/store';
import { voiceServer } from '../src/voice';
import { simRegistry } from '../bench/registry';
import { Settings } from '../src/settings';
import { Ops } from '../src/ops';
import { Modules } from '../src/modules';
import { Memory } from '../src/memory';

const TOKEN = 'console-token-0123456789';
let server: Server | null = null;
afterEach(() => void server?.close());

async function start(env: Record<string, string> = { CONSOLE_TOKEN: TOKEN }) {
  const config = loadConfig({ BRAIN_DB: ':memory:', ...env });
  const store = new Store(':memory:');
  const presence: boolean[] = [];
  const locator = new Locator({ store, home: { lat: 21.0285, lon: 105.8542, radiusM: 150 }, homeRegions: ['Nhà'], presence: (h) => presence.push(h), log: () => {} });
  const commands: string[] = [];
  const registry = simRegistry();
  const api: ApiDeps = {
    config,
    store,
    registry,
    health: null,
    locator,
    settings: new Settings({ config, store, now: Date.now, log: () => {} }),
    modules: new Modules({ config, store, now: Date.now }),
    // ops.sh is played by the test: it answers every order at once unless `opsAnswer` says otherwise
    ops: new Ops({ publish: (_t, m) => setTimeout(() => opsReply(m), 5), now: Date.now, log: () => {} }),
    command: async (text) => {
      commands.push(text);
      return { id: 'c1', answer: `ok: ${text}` };
    },
  };
  const orders: string[] = [];
  const opsReply = (m: string) => {
    orders.push(m);
    const id = (JSON.parse(m) as { id: string }).id;
    api.ops!.onResult(JSON.stringify({ v: 1, ts: new Date().toISOString(), id, ok: true }));
  };
  server = voiceServer({ config, store, log: () => {}, onSpent: () => {}, api });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = (path: string, init: RequestInit & { token?: string | null } = {}) =>
    fetch(`${base}${path}`, { ...init, headers: { ...(init.token !== null && { authorization: `Bearer ${init.token ?? TOKEN}` }), 'content-type': 'application/json' } });
  return { call, store, commands, locator, presence, registry, api, orders };
}

describe('authorized', () => {
  it('only the exact bearer token', () => {
    expect(authorized(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(authorized(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(authorized(TOKEN, TOKEN)).toBe(false);
    expect(authorized(undefined, TOKEN)).toBe(false);
  });
});

describe('Console API', () => {
  it('off without CONSOLE_TOKEN, or with a short one', async () => {
    const { call } = await start({});
    expect((await call('/api/overview')).status).toBe(503);
    expect(loadConfig({ CONSOLE_TOKEN: 'short' }).consoleToken).toBeNull();
  });

  it('401 without or with a wrong token', async () => {
    const { call } = await start();
    expect((await call('/api/overview', { token: null })).status).toBe(401);
    expect((await call('/api/overview', { token: 'console-token-wrong-000000' })).status).toBe(401);
  });

  it('overview, devices with a command phrase for switches, reminders, commands, costs, access', async () => {
    const { call, store } = await start();
    const now = Date.now();
    store.addReminder(now + 3_600_000, 'gọi mẹ', now);
    store.logUsage({ ts: now, commandId: 'x', task: 'chat', provider: 'mock', model: 'm', tokensIn: 1, tokensOut: 1, usd: 0.002 });
    store.logStt(now, 'groq', 'w', 3, 0.0001);
    store.logCommand({ id: 'x', ts: now, text: 'trên bàn có gì', origin: 'owner', path: 'local', answer: 'a', tools: ['look'], llmCalls: 0 });
    const o = await (await call('/api/overview')).json();
    expect(o).toMatchObject({ reminders: 1, health: null, presence: null, usage: { day: dayOf(now), calls: 1 } });
    const devices = (await (await call('/api/devices')).json()) as { key: string; phrase?: string }[];
    const phrase = devices.find((d) => d.key === 'livingroom/light')!.phrase!;
    // the Console switches a device by sending "bật <phrase>": the local router must map it to exactly that device
    expect(routeLocal(`bật ${phrase}`, simRegistry(), { defaultRoom: 'bedroom' })).toEqual([{ name: 'set_device', args: { device: 'livingroom/light', on: true } }]);
    expect(((await (await call('/api/reminders')).json()) as unknown[]).length).toBe(1);
    expect(((await (await call('/api/commands?limit=5')).json()) as unknown[]).length).toBe(1);
    const costs = (await (await call('/api/costs?days=7')).json()) as { rows: { task: string }[] };
    expect(costs.rows.map((r) => r.task).sort()).toEqual(['chat', 'stt']);
    expect(await (await call('/api/access')).json()).toMatchObject({ google: null, webSearch: false, cameraLastUsed: now });
  });

  it('brief 0034 detail routes: one command with its AI calls, one device with events, costs per provider, AC fields', async () => {
    const { call, store, registry } = await start();
    const now = Date.now();
    store.logCommand({ id: 'k1', ts: now, text: 'kể chuyện', origin: 'owner', path: 'llm', answer: 'a', tools: [], llmCalls: 1 });
    store.logUsage({ ts: now, commandId: 'k1', task: 'chat', provider: 'mock', model: 'm', tokensIn: 10, tokensOut: 20, usd: 0.003 });
    store.logUsage({ ts: now, commandId: 'other', task: 'chat', provider: 'mock', model: 'm', tokensIn: 1, tokensOut: 1, usd: 0.001 });
    store.logStt(now, 'groq', 'w', 3, 0.0001);
    const c = await (await call('/api/command?id=k1')).json();
    expect(c).toMatchObject({ id: 'k1', usage: [{ provider: 'mock', tokensIn: 10, usd: 0.003 }] });
    expect(c.usage).toHaveLength(1);
    expect((await call('/api/command?id=nope')).status).toBe(404);
    store.addDeviceEvent({ ts: 5, device: 'livingroom/light', event: 'off', by: null, finger: null });
    expect(await (await call('/api/device?key=livingroom/light')).json()).toMatchObject({ key: 'livingroom/light', events: [{ ts: 5, event: 'off' }] });
    expect((await call('/api/device?key=nope')).status).toBe(404);
    const costs = (await (await call('/api/costs?days=7')).json()) as { providers: { provider: string; calls: number }[] };
    expect(costs.providers.map((p) => `${p.provider}:${p.calls}`).sort()).toEqual(['groq:1', 'mock:2']);
    registry.apply('vega/bedroom/ac/meta', JSON.stringify({ v: 1, kind: 'esp32', room_name: 'Bedroom', name: 'AC', ac_protocol: 'DAIKIN312' }));
    registry.apply('vega/bedroom/ac/state', JSON.stringify({ v: 1, power: true, mode: 'cool', target_c: 24, fan_speed: 'auto' }));
    const ac = ((await (await call('/api/devices')).json()) as { key: string; ac?: object }[]).find((d) => d.key === 'bedroom/ac');
    expect(ac?.ac).toEqual({ power: true, mode: 'cool', targetC: 24, fanSpeed: 'auto', learned: true });
  });

  it('POST /api/reminders/move: a waiting reminder to a future time; bad, past or unknown refused', async () => {
    const { call, store } = await start();
    const now = Date.now();
    const r = store.addReminder(now + 3_600_000, 'gọi mẹ', now);
    const move = (body: object) => call('/api/reminders/move', { method: 'POST', body: JSON.stringify(body) });
    expect((await move({ id: r.id, at: now - 1000 })).status).toBe(400);
    expect((await move({ id: r.id, at: now + 400 * 86_400_000 })).status).toBe(400);
    expect((await move({ id: 'x', at: now + 60_000 })).status).toBe(400);
    expect((await move({ id: r.id + 99, at: now + 60_000 })).status).toBe(404);
    expect((await move({ id: r.id, at: now + 7_200_000 })).status).toBe(200);
    expect(store.pendingReminders()).toMatchObject([{ id: r.id, at: now + 7_200_000 }]);

    // one on some days only keeps its days: only the clock time is taken
    const w = store.addReminder(now + 3_600_000, 'đổ rác', now, false, 'w1');
    const to = new Date(now + 86_400_000).setHours(21, 0, 0, 0);
    const moved = ((await (await move({ id: w.id, at: to })).json()) as { at: number }).at;
    expect([new Date(moved).getDay(), new Date(moved).getHours(), store.pendingReminders().find((x) => x.id === w.id)!.at]).toEqual([1, 21, moved]);
    expect(((await (await call('/api/reminders')).json()) as { id: number; every: string | null }[]).map((x) => [x.id, x.every]).sort()).toEqual([[r.id, null], [w.id, 'thứ hai hằng tuần']]);
  });

  it('brief 0034 T5 settings: unknown key or out of range 400; the budget applies at once and is logged; language waits for a restart', async () => {
    const { call, api } = await start({ CONSOLE_TOKEN: TOKEN, CONFIRM_TTL_S: '45' });
    const put = (key: string, value: unknown) => call('/api/settings', { method: 'PUT', body: JSON.stringify({ key, value }) });
    for (const [k, v] of [['NOPE', 1], ['BUDGET_USD_DAY', 6], ['BUDGET_USD_DAY', '1'], ['RATE_LIMIT_PER_MIN', 0], ['RATE_LIMIT_PER_MIN', 2.5], ['CONFIRM_TTL_S', 200], ['BRIEFING_AT', '7:00'], ['TTS_VOICE_VI', 'vi-VN-x"/><break/>Neural'], ['DOOR_ALARM', 'loud'], ['MOOD', 'off']] as const)
      expect((await put(k, v)).status, `${k}=${String(v)}`).toBe(400);
    type Row = { key: string; value: unknown; running: unknown; source: string; live: boolean };
    const rows = async () => ((await (await call('/api/settings')).json()) as { settings: Row[] }).settings;
    const row = async (k: string) => (await rows()).find((r) => r.key === k)!;
    expect(await row('BUDGET_USD_DAY')).toMatchObject({ value: 0.5, source: 'default', live: true });
    expect(await row('CONFIRM_TTL_S')).toMatchObject({ value: 45, source: 'env' });

    expect((await put('BUDGET_USD_DAY', 1.2)).status).toBe(200);
    expect(api.config.budgetUsdDay).toBe(1.2);
    expect(((await (await call('/api/overview')).json()) as { usage: { budgetUsd: number } }).usage.budgetUsd).toBe(1.2);
    expect(await row('BUDGET_USD_DAY')).toMatchObject({ value: 1.2, source: 'page' });
    expect(((await (await call('/api/audit')).json()) as unknown[])[0]).toMatchObject({ action: 'setting', target: 'BUDGET_USD_DAY', before: '0.5', after: '1.2' });

    expect((await put('VEGA_LANG', 'en')).status).toBe(200);
    expect(api.config.lang).toBe('vi');
    expect(await row('VEGA_LANG')).toMatchObject({ value: 'en', running: 'vi', live: false });

    // null drops the page's value: back to brain.env
    expect((await put('BUDGET_USD_DAY', null)).status).toBe(200);
    expect(api.config.budgetUsdDay).toBe(0.5);
    expect(await row('BUDGET_USD_DAY')).toMatchObject({ source: 'default' });
    expect((await call('/api/settings', { method: 'PUT', body: '{"key":"MOOD"}' })).status).toBe(400);
  });

  it('brief 0034 C1: saved settings apply at the next start; one saved under older bounds is ignored', () => {
    const store = new Store(':memory:');
    store.setSetting('BUDGET_USD_DAY', 2, 1);
    store.setSetting('RATE_LIMIT_PER_MIN', 99, 1);
    store.setSetting('VEGA_LANG', 'en', 1);
    const config = loadConfig({});
    const logs: string[] = [];
    new Settings({ config, store, now: Date.now, log: (m) => logs.push(m) });
    expect([config.budgetUsdDay, config.ratePerMin, config.lang]).toEqual([2, 10, 'en']);
    expect(logs.join()).toContain('RATE_LIMIT_PER_MIN');
  });

  it('brief 0034 N5: no GET route returns a secret, only whether it is set', async () => {
    const secret = { LLM_OPENAI_API_KEY: 'sk-secret-openai-0001', STT_API_KEY: 'gsk-secret-stt-0002', TAVILY_API_KEY: 'tvly-secret-0003', YOUTUBE_API_KEY: 'yt-secret-0004', GITHUB_TOKEN: 'ghp-secret-0005', GOOGLE_CLIENT_SECRET: 'gcs-secret-0006', GOOGLE_REFRESH_TOKEN: 'grt-secret-0007', MQTT_PASS: 'mqtt-secret-0008', AZURE_SPEECH_KEY: 'azure-secret-0009', TELEGRAM_BOT_TOKEN: '123456789:secretsecretsecretsecretsecretsecret00' };
    const { call } = await start({ CONSOLE_TOKEN: TOKEN, ...secret, LLM_OPENAI_MODEL: 'gpt', LLM_OPENAI_PRICE_IN: '1', LLM_OPENAI_PRICE_OUT: '1', STT_USD_PER_HOUR: '0.04', STT_BASE_URL: 'http://127.0.0.1:9/v1', AZURE_SPEECH_REGION: 'southeastasia', TTS_USD_PER_MCHARS: '0', GITHUB_REPOS: 'a/b', GOOGLE_CLIENT_ID: 'id' });
    const s = (await (await call('/api/settings')).json()) as { secrets: { key: string; set: boolean }[] };
    expect(s.secrets.filter((x) => x.set).map((x) => x.key)).toEqual(expect.arrayContaining(['LLM_OPENAI_API_KEY', 'STT_API_KEY', 'TAVILY_API_KEY', 'GITHUB_TOKEN', 'MQTT_PASS', 'TELEGRAM_BOT_TOKEN', 'AZURE_SPEECH_KEY', 'CONSOLE_TOKEN']));
    for (const path of ['/api/overview', '/api/devices', '/api/settings', '/api/access', '/api/audit', '/api/alerts', '/api/modules', '/api/commands', '/api/costs', '/api/reminders', '/api/lists', '/api/study', '/api/home', '/api/memory', '/api/config/scenes', '/api/config/rules']) {
      const text = await (await call(path)).text();
      for (const v of [...Object.values(secret), TOKEN]) expect(text, path).not.toContain(v);
    }
  });

  it('brief 0041: /api/system says the Pi 4\'s commit and contract, and what pc-agent last said about itself', async () => {
    const { call, api } = await start({ CONSOLE_TOKEN: TOKEN, VEGA_COMMIT: '15ed105abcde' });
    type Sys = { version: { commit: string | null; contract: number }; pc: unknown };
    expect(((await (await call('/api/system')).json()) as Sys)).toMatchObject({ version: { commit: '15ed105abcde', contract: CONTRACT_VERSION }, pc: null });
    api.pc = () => ({ online: true, agent: '0.24.0', contract: 24, host: 'DESKTOP-1', at: 5 });
    expect(((await (await call('/api/system')).json()) as Sys).pc).toEqual({ online: true, agent: '0.24.0', contract: 24, host: 'DESKTOP-1', at: 5 });
    const part = { id: 'gate' as const, where: 'pc' as const, up: null, version: null, since: null, seen: null, problem: 'x' };
    api.parts = () => [part];
    expect(((await (await call('/api/system')).json()) as { parts: unknown }).parts).toEqual([part]);
    expect(loadConfig({ VEGA_COMMIT: 'not a sha; rm -rf' }).commit).toBeNull();
    expect(loadConfig({}).commit).toBeNull();
  });

  it('brief 0043: the PC journal is cleared from the admin page, and the clearing is logged', async () => {
    const { call, store } = await start();
    store.addPcMinute('Chrome', Date.now());
    const r = await call('/api/pc/journal/clear', { method: 'POST', body: '{}' });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ rows: 1 });
    expect(store.pcJournal(dayOf(Date.now()))).toEqual([]);
    expect((await call('/api/pc/journal/clear', { method: 'POST', body: '{}', token: null })).status).toBe(401);
  });

  it('brief 0034 T6: /api/system; a restart needs a known name and ops.sh running, waits for its answer, and is logged', async () => {
    const { call, api, orders, registry } = await start();
    registry.apply('vega/balcony/plant/meta', JSON.stringify({ v: 1, kind: 'esp32', room_name: 'Balcony', name: 'Plant' }));
    const sys = (await (await call('/api/system')).json()) as { ops: { ready: boolean }; boards: { key: string }[] };
    expect(sys.ops.ready).toBe(false);
    expect(sys.boards.map((b) => b.key)).toContain('balcony/plant');
    const restart = (service: unknown) => call('/api/system/restart', { method: 'POST', body: JSON.stringify({ service }) });
    expect((await restart('vega-vision')).status).toBe(409);
    api.ops!.onState('{"v":1,"online":true}');
    for (const bad of ['vega-db', 'vega-ui; reboot', 1, null]) expect((await restart(bad)).status, String(bad)).toBe(400);
    expect(orders).toEqual([]);
    const r = await restart('vega-vision');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true });
    expect(JSON.parse(orders[0]!)).toMatchObject({ action: 'restart', service: 'vega-vision' });
    // the brain restarting itself cannot wait for the answer
    expect((await restart('vega-brain')).status).toBe(202);
    const audit = (await (await call('/api/audit')).json()) as { action: string; target: string; after: string }[];
    expect(audit.slice(0, 3).map((a) => `${a.action} ${a.target} ${a.after}`)).toEqual(['restart vega-brain sent', 'restart.result vega-vision ok', 'restart vega-vision asked']);
  });

  it('brief 0034 T7: /api/modules lists every module; a switch or a setting with a bad shape is refused', async () => {
    const { call, api } = await start({ CONSOLE_TOKEN: TOKEN, TAVILY_API_KEY: 'tvly-secret-0003' });
    const list = (await (await call('/api/modules')).json()) as { id: string; state: string }[];
    expect(list.map((m) => m.id)).toEqual(['search', 'youtube', 'tts', 'telegram', 'github', 'google', 'weather', 'ollama', 'zigbee', 'vision', 'plant', 'door', 'ac']);
    const put = (body: object) => call('/api/modules', { method: 'PUT', body: JSON.stringify(body) });
    for (const bad of [{}, { id: 'search' }, { id: 'search', enabled: 'no' }, { id: 'door', enabled: false }, { id: 'weather', key: 'WEATHER_LAT', value: 1 }, { id: 'weather', key: 'WEATHER_LAT', value: 'north' }]) expect((await put(bad)).status, JSON.stringify(bad)).toBe(400);
    const r = await put({ id: 'search', enabled: false });
    expect(await r.json()).toMatchObject({ id: 'search', state: 'off', secrets: [{ key: 'TAVILY_API_KEY', set: true }] });
    expect(api.config.search).toBeNull();
    // the key is still set in brain.env: Cài đặt keeps saying so
    const s = (await (await call('/api/settings')).json()) as { secrets: { key: string; set: boolean }[] };
    expect(s.secrets.find((x) => x.key === 'TAVILY_API_KEY')).toEqual({ key: 'TAVILY_API_KEY', set: true });
  });

  it('/api/home (M19): plant and door with the door history and finger names', async () => {
    const { call, store, registry } = await start({ CONSOLE_TOKEN: TOKEN, FINGER_NAMES: '3:Mẹ' });
    const j = (o: object) => JSON.stringify({ v: 1, ...o });
    registry.apply('vega/balcony/plant/meta', j({ kind: 'esp32', room_name: 'Balcony', name: 'Plant' }));
    registry.apply('vega/balcony/plant/state', j({ soil_pct: 34, watering: false, tank_empty: true }));
    registry.apply('vega/entry/door/meta', j({ kind: 'esp32', room_name: 'Entry', name: 'Front door' }));
    registry.apply('vega/entry/door/state', j({ locked: true, lockout: false }));
    store.addDeviceEvent({ ts: 1, device: 'entry/door', event: 'unlock', by: 'button', finger: null });
    store.addDeviceEvent({ ts: 2, device: 'entry/door', event: 'unlock', by: 'finger', finger: 3 });
    const h = (await (await call('/api/home')).json()) as { plants: unknown[]; doors: { locked: boolean; events: unknown[] }[] };
    expect(h.plants).toMatchObject([{ key: 'balcony/plant', soilPct: 34, tankEmpty: true }]);
    expect(h).toMatchObject({ guests: false });
    expect(h.doors).toMatchObject([{ key: 'entry/door', locked: true, events: [{ ts: 2, by: 'finger', finger: 3, who: 'Mẹ' }, { ts: 1, by: 'button', who: null }] }]);
  });

  it('/api/alerts (brief 0035 T6): the Telegram alerts kept by the store', async () => {
    const { call, store } = await start();
    expect(await (await call('/api/alerts')).json()).toEqual([]);
    store.logAlert(Date.now(), 'urgent', 'Pi 3 under-voltage', true);
    expect(await (await call('/api/alerts')).json()).toMatchObject([{ level: 'urgent', label: 'Pi 3 under-voltage', ok: true }]);
  });

  it('/api/habits (M24): lists the habits; hiding one needs a key', async () => {
    const { call, store } = await start();
    const day = (d: number) => new Date(Date.now() - d * 86_400_000).setHours(23, 30, 0, 0);
    for (let d = 1; d <= 7; d++) store.addDeviceEvent({ ts: day(d), device: 'livingroom/light', event: 'off', by: null, finger: null });
    const list = (await (await call('/api/habits')).json()) as { key: string; at: string }[];
    expect(list).toMatchObject([{ at: '23:30' }]);
    expect((await call('/api/habits/hide', { method: 'POST', body: JSON.stringify({ key: '' }) })).status).toBe(400);
    expect((await call('/api/habits/hide', { method: 'POST', body: JSON.stringify({ key: list[0]!.key }) })).status).toBe(200);
    expect(await (await call('/api/habits')).json()).toEqual([]);
  });

  it('/api/memory/keep and /api/examples (brief 0045): keep a learned item, list, export and forget corrections', async () => {
    const { call, api, store } = await start();
    const memory = new Memory(store);
    api.memory = memory;
    const own = memory.remember('tôi dậy lúc 6 giờ', 'vi').id!;
    const learned = memory.remember('tôi thích trà đá', 'vi', { auto: true }).id!;
    const keep = (id: unknown) => call('/api/memory/keep', { method: 'POST', body: JSON.stringify({ id }) });
    expect(((await (await call('/api/memory')).json()) as { auto: boolean }[]).map((m) => m.auto)).toEqual([false, true]);
    expect((await keep('x')).status).toBe(400);
    expect((await keep(own)).status).toBe(404); // the owner's own item is not a learned one
    expect((await keep(learned)).status).toBe(200);
    expect(memory.all().find((m) => m.id === learned)!.auto).toBe(false);
    store.addExample({ ts: 1, said: 'làm cái kia đi', key: 'lam cai kia di', fix: 'không, đèn phòng khách', calls: [{ name: 'set_device', args: { device: 'livingroom/light', on: true } }] });
    const ex = (await (await call('/api/examples')).json()) as { rows: { id: number; said: string }[]; jsonl: string };
    expect(ex.rows).toMatchObject([{ said: 'làm cái kia đi' }]);
    expect(JSON.parse(ex.jsonl)).toMatchObject({ messages: [{ role: 'system' }, { role: 'user', content: 'làm cái kia đi' }, { role: 'assistant' }] });
    const forget = (id: unknown) => call('/api/examples/forget', { method: 'POST', body: JSON.stringify({ id }) });
    expect((await forget(999)).status).toBe(404);
    expect((await forget(ex.rows[0]!.id)).status).toBe(200);
    expect(store.examples()).toEqual([]);
  });

  it('PUT /api/memory (brief 0035 T5): new wording with the same checks as remembering; the audit hides private text', async () => {
    const { call, api, store } = await start();
    const put = (body: object) => call('/api/memory', { method: 'PUT', body: JSON.stringify(body) });
    expect((await put({ id: 1, text: 'tôi dậy lúc 7 giờ' })).status).toBe(503);
    const memory = new Memory(store);
    api.memory = memory;
    memory.remember('tôi dậy lúc 6 giờ', 'vi');
    memory.remember('tôi thích cà phê đen', 'vi', { secret: true });
    const [wake, coffee] = memory.all();
    expect((await put({ id: wake!.id, text: '   ' })).status).toBe(400);
    expect((await put({ id: wake!.id, text: 'x'.repeat(301) })).status).toBe(400);
    expect((await put({ id: 999, text: 'tôi dậy lúc 7 giờ' })).status).toBe(404);
    // a password never gets in by an edit either
    expect((await put({ id: wake!.id, text: 'mật khẩu wifi là abc' })).status).toBe(400);
    const r = await put({ id: wake!.id, text: 'tôi dậy lúc 7 giờ' });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ id: wake!.id, text: 'tôi dậy lúc 7 giờ', level: 'normal' });
    expect(memory.all().find((m) => m.id === wake!.id)!.text).toBe('tôi dậy lúc 7 giờ');
    // a private item stays private, and its text stays out of the audit
    expect(await (await put({ id: coffee!.id, text: 'tôi thích trà' })).json()).toMatchObject({ level: 'private' });
    const audit = (await (await call('/api/audit')).json()) as { action: string; target: string; before: string; after: string }[];
    expect(audit.filter((a) => a.action === 'memory.edit').map((a) => [a.target, a.before, a.after])).toEqual([
      [`#${coffee!.id}`, '(riêng tư)', '(riêng tư)'],
      [`#${wake!.id}`, 'tôi dậy lúc 6 giờ', 'tôi dậy lúc 7 giờ'],
    ]);
  });

  it('forgetting an item edited on the admin page takes its words out of the audit too; the row of the edit stays', async () => {
    const { call, api, store } = await start();
    const memory = new Memory(store);
    api.memory = memory;
    const put = (id: number, text: string) => call('/api/memory', { method: 'PUT', body: JSON.stringify({ id, text }) });
    memory.remember('Lan thích hoa hồng, sinh nhật 3/5', 'vi');
    memory.remember('tôi dậy lúc 6 giờ', 'vi');
    const [lan, wake] = memory.all();
    await put(lan!.id, 'Lan thích hoa cúc, sinh nhật 3/5');
    await put(wake!.id, 'tôi dậy lúc 7 giờ');
    memory.forget({ id: lan!.id }, 'vi');
    const edits = () => store.auditLog().filter((a) => a.action === 'memory.edit').map((a) => [a.target, a.before, a.after]);
    expect(edits()).toEqual([
      [`#${wake!.id}`, 'tôi dậy lúc 6 giờ', 'tôi dậy lúc 7 giờ'], // another item keeps its wording
      [`#${lan!.id}`, null, null],
    ]);
    store.clearMemory(); // "quên hết"
    expect(edits()).toEqual([
      [`#${wake!.id}`, null, null],
      [`#${lan!.id}`, null, null],
    ]);
  });

  it('M27: photos to teach and test, kept per set and label; a label cannot leave its folder', async () => {
    const { call, api } = await start();
    expect(await (await call('/api/vision/set')).json()).toBeNull();
    const dir = mkdtempSync(join(tmpdir(), 'vset-'));
    try {
      let reloads = 0; // brief 0029: vega-vision relearns after a teach photo, not after a test photo
      api.visionSet = { dir, capture: async () => Buffer.from([0xff, 0xd8, 1, 0xff, 0xd9]), reload: async () => void reloads++ };
      const photo = (body: object) => call('/api/vision/photo', { method: 'POST', body: JSON.stringify(body) });
      expect(await (await photo({ label: ' Cốc  của Vanh ', set: 'teach' })).json()).toEqual({ label: 'Cốc của Vanh', n: 1 });
      expect((await photo({ label: '../etc', set: 'teach' })).status).toBe(400);
      expect((await photo({ label: 'cốc', set: 'other' })).status).toBe(400);
      await photo({ label: 'Cốc của Vanh', set: 'test' });
      expect(reloads).toBe(1);
      expect(await (await call('/api/vision/set')).json()).toEqual({ teach: { 'Cốc của Vanh': 1 }, test: { 'Cốc của Vanh': 1 }, unclear: { 'Cốc của Vanh': 0 }, learned: null });
      expect(readdirSync(join(dir, 'teach', 'Cốc của Vanh'))[0]).toMatch(/^\d+\.jpg$/);
      // a phone keyboard may send decomposed marks (NFD): same label, same folder
      await new Promise((r) => setTimeout(r, 2)); // another photo time
      expect(await (await photo({ label: 'Cốc của Vanh'.normalize('NFD'), set: 'teach' })).json()).toEqual({ label: 'Cốc của Vanh', n: 2 });
      expect(readdirSync(join(dir, 'teach'))).toEqual(['Cốc của Vanh']);
      expect((await photo({ label: '..'.normalize('NFD'), set: 'teach' })).status).toBe(400);
      api.visionSet = { dir, capture: async () => Promise.reject(new Error('unplugged')) };
      expect((await photo({ label: 'cốc', set: 'test' })).status).toBe(503);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('brief 0029 T3: unclear teach photos, what vega-vision learned, delete and learn again', async () => {
    const { call, api } = await start();
    const dir = mkdtempSync(join(tmpdir(), 'vset-'));
    try {
      let reloads = 0;
      let verdict: { ok: boolean; why: string } | null = { ok: false, why: 'blurred' };
      const learned = { learning: false, objects: [{ label: 'Ví', parent: null, photos: 2, used: 1 }] };
      api.visionSet = { dir, capture: async () => Buffer.from([0xff, 0xd8, 1, 0xff, 0xd9]), reload: async () => void reloads++, teach: async () => learned, check: async () => verdict };
      const post = (path: string, body: object) => call(path, { method: 'POST', body: JSON.stringify(body) });
      await post('/api/vision/photo', { label: 'Ví', set: 'teach' });
      await expect.poll(() => reloads).toBe(1); // checked first, then learned
      verdict = { ok: true, why: '' };
      await new Promise((r) => setTimeout(r, 2)); // another photo time
      await post('/api/vision/photo', { label: 'Ví', set: 'teach' });
      await post('/api/vision/photo', { label: 'Ví', set: 'test' });
      await expect.poll(() => reloads).toBe(2);
      const files = readdirSync(join(dir, 'teach', 'Ví'));
      expect(files.filter((f) => f.endsWith('.unclear'))).toHaveLength(1);
      expect(readFileSync(join(dir, 'teach', 'Ví', files.find((f) => f.endsWith('.unclear'))!), 'utf8')).toBe('blurred');
      expect(await (await call('/api/vision/set')).json()).toEqual({ teach: { Ví: 2 }, test: { Ví: 1 }, unclear: { Ví: 1 }, learned });

      expect(await (await post('/api/vision/delete', { label: 'Ví', unclear: true })).json()).toEqual({ label: 'Ví', deleted: 1 });
      expect(readdirSync(join(dir, 'teach', 'Ví'))).toHaveLength(1);
      expect(await (await post('/api/vision/delete', { label: 'Ví' })).json()).toEqual({ label: 'Ví', deleted: 2 });
      expect(existsSync(join(dir, 'teach', 'Ví')) || existsSync(join(dir, 'test', 'Ví'))).toBe(false);
      expect((await post('/api/vision/delete', { label: '../..' })).status).toBe(400);
      expect((await post('/api/vision/reload', {})).status).toBe(202);
      expect(reloads).toBe(5); // two photos, two deletes, the button

      api.visionSet = { dir, capture: async () => Buffer.from([0xff, 0xd8, 1, 0xff, 0xd9]), teach: async () => Promise.reject(new Error('down')) };
      expect((await (await call('/api/vision/set')).json()).learned).toBeNull(); // vega-vision down: counts still show
      expect((await post('/api/vision/reload', {})).status).toBe(503);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('400 on bad parameters, 404 on unknown routes', async () => {
    const { call, store } = await start();
    expect((await call('/api/commands?limit=0')).status).toBe(400);
    expect((await call('/api/commands?limit=abc')).status).toBe(400);
    expect((await call('/api/costs?days=999')).status).toBe(400);
    store.addReading({ device: 'bedroom/env', metric: 'temp', ts: Date.now() - 3_600_000, avg: 27, min: 26, max: 28 });
    store.addReading({ device: 'bedroom/env', metric: 'temp', ts: Date.now() - 30 * 3_600_000, avg: 20, min: 20, max: 20 });
    expect(await (await call('/api/history?hours=24')).json()).toEqual({ series: [{ device: 'bedroom/env', metric: 'temp', points: [[expect.any(Number), 27]] }] });
    expect((await call('/api/history?hours=0')).status).toBe(400);
    expect((await call('/api/nope')).status).toBe(404);
    expect((await call('/api/overview', { method: 'DELETE' })).status).toBe(404);
  });

  it('POST /api/command runs a command as the owner; refuses empty or long text and bad JSON', async () => {
    const { call, commands } = await start();
    const r = await call('/api/command', { method: 'POST', body: JSON.stringify({ text: ' huỷ nhắc 3 ' }) });
    expect(await r.json()).toEqual({ id: 'c1', answer: 'ok: huỷ nhắc 3' });
    expect(commands).toEqual(['huỷ nhắc 3']);
    expect((await call('/api/command', { method: 'POST', body: JSON.stringify({ text: '' }) })).status).toBe(400);
    expect((await call('/api/command', { method: 'POST', body: JSON.stringify({ text: 'x'.repeat(501) }) })).status).toBe(400);
    expect((await call('/api/command', { method: 'POST', body: '{nope' })).status).toBe(400);
  });

  it('a body over the limit gets 413, not a dropped connection, and runs nothing', async () => {
    const { call, commands } = await start();
    const r = await call('/api/command', { method: 'POST', body: JSON.stringify({ text: 'x'.repeat(10_000) }) });
    expect(r.status).toBe(413);
    expect(await r.json()).toEqual({ error: 'body too large (max 4096 bytes)' });
    expect(commands).toEqual([]);
  });

  it('POST /api/location: the position of the phone page, home or away; bad numbers refused', async () => {
    const { call, locator, presence } = await start();
    const post = (body: unknown) => call('/api/location', { method: 'POST', body: JSON.stringify(body) });
    expect(await (await post({ lat: 21.0286, lon: 105.8543, acc: 15.4 })).json()).toEqual({ home: true });
    expect(locator.latest).toMatchObject({ device: 'phone', lat: 21.0286, accM: 15 });
    await new Promise((r) => setTimeout(r, 5)); // a newer timestamp than the first point
    expect(await (await post({ lat: 21.05, lon: 105.86 })).json()).toEqual({ home: false });
    expect(presence).toEqual([true, false]);
    for (const bad of [{ lat: 91, lon: 0 }, { lat: '21', lon: 105 }, { lat: 21 }, { lat: 21, lon: 105, acc: -1 }]) expect((await post(bad)).status).toBe(400);
    expect((await call('/api/location', { method: 'POST', body: '{}', token: null })).status).toBe(401);
  });
});
