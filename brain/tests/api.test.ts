import { afterEach, describe, expect, it } from 'vitest';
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
    command: async (text) => {
      commands.push(text);
      return { id: 'c1', answer: `ok: ${text}` };
    },
  };
  server = voiceServer({ config, store, log: () => {}, onSpent: () => {}, api });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = (path: string, init: RequestInit & { token?: string | null } = {}) =>
    fetch(`${base}${path}`, { ...init, headers: { ...(init.token !== null && { authorization: `Bearer ${init.token ?? TOKEN}` }), 'content-type': 'application/json' } });
  return { call, store, commands, locator, presence, registry, api };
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
