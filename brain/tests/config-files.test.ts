import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { ApiDeps } from '../src/api';
import { loadConfig } from '../src/config';
import { ConfigFiles, checkConfig } from '../src/config-files';
import { Rules, parseRules } from '../src/rules';
import { parseScenes } from '../src/scenes';
import type { Scene } from '../src/scenes';
import { Store } from '../src/store';
import { voiceServer } from '../src/voice';
import { simRegistry } from '../bench/registry';

const TOKEN = 'console-token-0123456789';
let server: Server | null = null;
afterEach(() => void server?.close());

const REPO_SCENES = '- name: xem phim\n  then:\n    - { device: livingroom/light, on: false }\n';
const GOOD = '- name: xem phim\n  say: [movie night]\n  then:\n    - { device: livingroom/light, on: false }\n    - { device: kitchen/plug, on: true }\n';

/** The API with a real ConfigFiles, its repo files in a temp folder, and scenes and rules rebuilt like service.ts does. */
async function start() {
  const dir = mkdtempSync(join(tmpdir(), 'vega-config-'));
  writeFileSync(join(dir, 'scenes.yaml'), REPO_SCENES);
  writeFileSync(join(dir, 'devices.yaml'), 'devices: []\n');
  const config = loadConfig({ BRAIN_DB: ':memory:', CONSOLE_TOKEN: TOKEN });
  const store = new Store(':memory:');
  const registry = simRegistry();
  const scenes: Scene[] = parseScenes(REPO_SCENES).scenes;
  const rules = new Rules([], { registry, setDevice: () => {}, log: () => {} });
  const configFiles = new ConfigFiles({
    store,
    registry,
    files: { scenes: join(dir, 'scenes.yaml'), rules: null, pc: null, devices: join(dir, 'devices.yaml') },
    apply: (name, text) => (name === 'scenes' ? void scenes.splice(0, scenes.length, ...parseScenes(text).scenes) : rules.replace(parseRules(text).rules)),
    log: () => {},
  });
  const api: ApiDeps = { config, store, registry, health: null, locator: null, configFiles, command: async () => ({ id: 'c', answer: '' }) };
  server = voiceServer({ config, store, log: () => {}, onSpent: () => {}, api });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = async (path: string, method = 'GET', body?: object, headers: Record<string, string> = {}) => {
    const r = await fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...headers }, ...(body && { body: JSON.stringify(body) }) });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  return { call, scenes, rules, store };
}

describe('brief 0034 Y1–Y4: scenes and rules edited on the admin page', () => {
  it('serves the repo file first, saves a checked text, and the scenes change without a restart', async () => {
    const { call, scenes } = await start();
    const first = await call('/api/config/scenes');
    expect(first.body).toMatchObject({ text: REPO_SCENES, source: 'repo', ts: null });
    const saved = await call('/api/config/scenes', 'PUT', { text: GOOD, base: first.body.hash });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ text: GOOD, source: 'page' });
    // hot reload: the same array the agent holds now has the new scene
    expect(scenes.map((s) => [s.name, s.then.length, s.say])).toEqual([['xem phim', 2, ['movie night']]]);
    expect((await call('/api/config/scenes')).body.text).toBe(GOOD);
  });

  it('a text with errors is never saved (422) and says on which line', async () => {
    const { call, scenes } = await start();
    const { body } = await call('/api/config/scenes');
    const bad = `${GOOD}- name: sleep\n  then:\n    - { device: nowhere, on: true }\n`;
    const r = await call('/api/config/scenes', 'PUT', { text: bad, base: body.hash });
    expect(r.status).toBe(422);
    const errors = (r.body.check as { errors: { line: number; text: string }[] }).errors;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ line: 6 });
    expect(errors[0]!.text).toMatch(/^scene 2 "sleep"/);
    expect((await call('/api/config/scenes')).body).toMatchObject({ source: 'repo', text: REPO_SCENES });
    expect(scenes[0]!.then).toHaveLength(1);
    // a YAML syntax error has its line too
    const syntax = await call('/api/config/scenes/check', 'POST', { text: '- name: a\n  then: [\n' });
    expect((syntax.body.errors as { line: number | null }[])[0]!.line).toBeGreaterThan(0);
  });

  it('409 when another tab saved since this one opened the text', async () => {
    const { call } = await start();
    const { body } = await call('/api/config/scenes');
    expect((await call('/api/config/scenes', 'PUT', { text: GOOD, base: body.hash })).status).toBe(200);
    const stale = await call('/api/config/scenes', 'PUT', { text: REPO_SCENES, base: body.hash });
    expect(stale.status).toBe(409);
    expect((stale.body.current as { text: string }).text).toBe(GOOD);
  });

  it('keeps 20 versions, restores one, and goes back to the repo file', async () => {
    const { call, scenes } = await start();
    for (let i = 1; i <= 22; i++) {
      const { body } = await call('/api/config/scenes');
      expect((await call('/api/config/scenes', 'PUT', { text: `- name: scene ${i}\n  then: [{ device: livingroom/light, on: true }]\n`, base: body.hash })).status).toBe(200);
    }
    const history = (await call('/api/config/scenes/history')).body as unknown as { id: number; repo: boolean }[];
    expect(history).toHaveLength(20);
    const third = history[2]!; // "scene 20"
    expect((await call('/api/config/scenes/restore', 'POST', { to: third.id })).status).toBe(200);
    expect(scenes.map((s) => s.name)).toEqual(['scene 20']);
    expect((await call('/api/config/scenes/restore', 'POST', { to: 999_999 })).status).toBe(404);
    const back = await call('/api/config/scenes/restore', 'POST', { to: 'repo' });
    expect(back.body).toMatchObject({ source: 'repo', text: REPO_SCENES });
    expect(scenes.map((s) => s.name)).toEqual(['xem phim']);
    expect(((await call('/api/config/scenes/history')).body as unknown as { repo: boolean }[])[0]!.repo).toBe(true);
  });

  it('rules: saved and replaced live; devices.yaml only to read; writes need JSON and never come from another site', async () => {
    const { call, rules } = await start();
    const { body } = await call('/api/config/rules');
    expect(body).toMatchObject({ text: '', source: 'repo', file: null });
    const text = '- name: night light\n  when: { at: "22:00" }\n  then: { device: livingroom/light, on: true }\n';
    expect((await call('/api/config/rules', 'PUT', { text, base: body.hash })).status).toBe(200);
    expect(rules.rules.map((r) => r.name)).toEqual(['night light']);
    expect((await call('/api/config/devices')).body).toMatchObject({ text: 'devices: []\n', source: 'repo' });
    expect((await call('/api/config/devices', 'PUT', { text: '', base: '' })).status).toBe(405);
    expect((await call('/api/config/rules/check', 'POST', { text }, { 'content-type': 'text/plain' })).status).toBe(403);
    expect((await call('/api/config/rules/check', 'POST', { text }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await call('/api/config/nope')).status).toBe(404);
  });
});

describe('checkConfig: a dry run that switches nothing', () => {
  it('names the devices each scene would switch, and those it cannot or that wait for Confirm', () => {
    const reg = simRegistry();
    const text = '- name: out\n  then:\n    - { device: livingroom/light, on: false }\n    - { device: kitchen/plug, on: toggle }\n    - { device: bedroom/env, on: true }\n    - { device: garage/heater, on: true }\n';
    const r = checkConfig('scenes', text, reg);
    expect(r.errors).toEqual([]);
    expect(r.items[0]!.touches).toEqual([
      { device: 'livingroom/light', on: false },
      { device: 'kitchen/plug', on: 'toggle', note: 'confirm' },
      { device: 'bedroom/env', on: true, note: 'skipped' },
      { device: 'garage/heater', on: true, note: 'missing' },
    ]);
  });

  it('rules: a high-risk device is skipped, two rules with one name are warned about', () => {
    const reg = simRegistry();
    const text = '- name: a\n  when: { at: "07:00" }\n  then: { device: kitchen/plug, on: true }\n- name: a\n  when: { device: livingroom/light, on: true }\n  then: [{ device: livingroom/light, on: false }]\n';
    const r = checkConfig('rules', text, reg);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual(['two rules are called "a"']);
    expect(r.items.map((i) => i.when)).toEqual(['at 07:00', 'livingroom/light on=true']);
    expect(r.items[0]!.touches[0]!.note).toBe('skipped');
  });
});

describe('Rules.replace', () => {
  it('an `at` rule that already fired today does not fire again after the rules are replaced', () => {
    const reg = simRegistry();
    const set: boolean[] = [];
    const now = new Date(2026, 11, 8, 22, 0, 10).getTime();
    const rules = new Rules(parseRules('- name: n\n  when: { at: "22:00" }\n  then: { device: livingroom/light, on: true }\n').rules, { registry: reg, setDevice: (_r, _i, on) => set.push(on), log: () => {}, now: () => now });
    rules.tick();
    rules.replace(parseRules('- name: n\n  when: { at: "22:00" }\n  then: { device: livingroom/light, on: true }\n').rules);
    rules.tick();
    expect(set).toEqual([true]);
  });
});

describe('GET /api/lists', () => {
  it('both lists, oldest first', async () => {
    const { call, store } = await start();
    store.addListItem('shop', 'sữa', 1);
    store.addListItem('shop', 'trứng', 2);
    store.addListItem('todo', 'gọi thợ', 3);
    const { body } = await call('/api/lists');
    expect(body).toEqual({ shop: [{ id: 1, text: 'sữa' }, { id: 2, text: 'trứng' }], todo: [{ id: 3, text: 'gọi thợ' }] });
  });
});

describe('GET /api/study', () => {
  it('brief 0047: upcoming deadlines, the timetable, recent spending and the month by category', async () => {
    const { call, store } = await start();
    const now = Date.now();
    store.addDeadline('đồ án', '9999-01-01', [], now);
    store.addDeadline('đã qua', '2000-01-01', [], now);
    store.addClass({ weekday: 2, start: 420, end: 570, periods: '1-3', subject: 'Giải tích', room: 'D9' });
    store.addSpend(now, 35_000, 'ăn trưa', 'ăn uống');
    const { body } = await call('/api/study');
    expect(body).toMatchObject({
      deadlines: [{ title: 'đồ án', day: '9999-01-01' }],
      classes: [{ weekday: 2, subject: 'Giải tích', room: 'D9' }],
      spends: [{ amount: 35_000, note: 'ăn trưa', category: 'ăn uống' }],
      month: { total: 35_000, byCategory: [{ category: 'ăn uống', total: 35_000, n: 1 }] },
    });
  });
  it('POST /api/study/classes shows a pasted timetable and stores it only with save', async () => {
    const { call, store } = await start();
    const text = 'Thứ 2\ttiết 1-3\tGiải tích\tD9\nkỳ 2';
    const read = { classes: [{ weekday: 1, start: 420, end: 570, periods: '1-3', subject: 'Giải tích', room: 'D9' }], stored: 0, unread: ['kỳ 2'], replaces: [], saved: false };
    const send = (body: object) => call('/api/study/classes', 'POST', body);
    expect((await send({ text })).body).toEqual(read);
    expect((await send({ text, save: 'yes' })).body).toEqual(read);
    expect(store.classes()).toEqual([]);
    expect((await send({ text, save: true })).body).toEqual({ ...read, saved: true });
    expect((await send({ text, save: true })).body).toEqual({ ...read, classes: [], stored: 1, saved: true });
    expect(store.classes()).toHaveLength(1);
    expect((await send({ text: ' ' })).status).toBe(400);
    // a class that would go is shown first, and goes only with `replace`
    const other = 'Thứ 2 tiết 1-3 Cơ học D5';
    expect((await send({ text: other, save: true })).body).toMatchObject({ saved: false, replaces: [{ subject: 'Giải tích' }] });
    expect(store.classes().map((k) => k.subject)).toEqual(['Giải tích']);
    expect((await send({ text: other, save: true, replace: true })).body).toMatchObject({ saved: true });
    expect(store.classes().map((k) => k.subject)).toEqual(['Cơ học']);
    // weeks by number are never stored without a date
    const table = 'Thứ\tTiết\tMôn học\tTuần\n3\t1-3\tVật lý\t1-2,4';
    expect((await send({ text: table, save: true })).body).toMatchObject({ ask: 1, saved: false, classes: [{ said: 'tuần 1-2 và 4' }] });
    expect(store.classes()).toHaveLength(1);
    expect((await send({ text: table, week: '2027-02-31' })).status).toBe(400);
    expect((await send({ text: table, week: '2020-01-06' })).body).toMatchObject({ notes: [expect.stringContaining('chỉ ghi tiết'), expect.stringContaining('đã học hết')] });
    expect((await send({ text: table, week: '2099-01-05', save: true })).body).toMatchObject({ saved: true });
    expect(store.classes()[1]).toMatchObject({ subject: 'Vật lý', weeks: ['2099-01-05', '2099-01-12', '2099-01-26'] });
    for (const k of store.classes()) store.deleteClass(k.id);
    const long = Array.from({ length: 60 }, (_, i) => `thứ ${2 + (i % 6)} ${6 + Math.floor(i / 6)}h-${7 + Math.floor(i / 6)}h Thí nghiệm kỹ thuật điện tử số ${i} phòng D9-${i}`).join('\n');
    expect(Buffer.byteLength(long)).toBeGreaterThan(4096);
    expect((await send({ text: long })).body).toMatchObject({ classes: { length: 60 }, unread: [] });
    expect((await send({ text: 'x'.repeat(17_000) })).status).toBe(413);
    expect((await call('/api/command', 'POST', { text: 'x'.repeat(5000) })).status).toBe(413); // the others keep 4 KB
    expect((await call('/api/study/classes', 'POST', {}, { authorization: 'Bearer no' })).status).toBe(401);
  });
});
