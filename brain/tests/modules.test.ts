import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { Modules, withPageConfig } from '../src/modules';
import { Store } from '../src/store';
import { simRegistry } from '../bench/registry';
import { makeAgent } from './harness';

const owner = (text: string) => ({ id: `UI-${text}`, text, origin: 'owner' as const });
const rows = (m: Modules, secrets: Record<string, boolean> = {}) => Object.fromEntries(m.list(simRegistry(), null, secrets).map((r) => [r.id, r]));

describe('Modules (brief 0034 M1–M4)', () => {
  it('web search off and on again at once: the agent says it is off, with no call', async () => {
    const t = makeAgent({ env: { TAVILY_API_KEY: 'tvly-test' } });
    const m = new Modules({ config: t.config, store: t.store, now: Date.now });
    expect(rows(m, { TAVILY_API_KEY: true }).search).toMatchObject({ state: 'on', live: true, restart: false });
    expect(m.setEnabled('search', false)).toEqual({ ok: true });
    expect(t.config.search).toBeNull();
    expect(rows(m, { TAVILY_API_KEY: true }).search).toMatchObject({ state: 'off', enabled: false, restart: false });
    const out = await t.agent.handle(owner('tìm kiếm cảm biến CO2'));
    expect(out).toMatchObject({ path: 'local', llmCalls: 0 });
    expect(out.answer).toMatch(/Tìm web đang tắt/);
    m.setEnabled('search', true);
    expect(t.config.search).not.toBeNull();
    expect(t.store.auditLog(5).map((a) => `${a.action} ${a.target} ${a.after}`)).toEqual(['module search true', 'module search false']);
  });

  it('a module built at start waits for a restart; off is kept for the next start; hardware is never switched', () => {
    const store = new Store(':memory:');
    const config = loadConfig({ WEATHER_LAT: '21', WEATHER_LON: '105.8' });
    const m = new Modules({ config, store, now: Date.now });
    m.setEnabled('weather', false);
    expect(config.weather).not.toBeNull(); // still running until vega-brain restarts
    expect(rows(m).weather).toMatchObject({ enabled: false, restart: true });
    const next = loadConfig({ WEATHER_LAT: '21', WEATHER_LON: '105.8' });
    new Modules({ config: next, store, now: Date.now });
    expect(next.weather).toBeNull();
    for (const id of ['plant', 'door', 'ac', 'vision', 'nope']) expect(m.setEnabled(id, false).ok, id).toBe(false);
    expect(rows(m).plant).toMatchObject({ switchable: false, state: 'missing' });
    expect(rows(m).telegram).toMatchObject({ state: 'missing', why: 'TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID' });
  });

  it('non-secret settings: checked like brain.env, saved for the next start, never a secret', () => {
    const store = new Store(':memory:');
    const m = new Modules({ config: loadConfig({}), store, now: Date.now });
    expect(m.setConfig('weather', 'WEATHER_LAT', '91').ok).toBe(false);
    expect(m.setConfig('weather', 'TAVILY_API_KEY', 'x').ok).toBe(false);
    expect(m.setConfig('github', 'GITHUB_REPOS', 'a/b, c/d').ok).toBe(true);
    expect(m.setConfig('weather', 'WEATHER_LAT', ' 21.03 ').ok).toBe(true);
    expect(m.setConfig('weather', 'WEATHER_LON', '105.85').ok).toBe(true);
    expect(rows(m).weather!.config).toEqual([
      { key: 'WEATHER_LAT', value: null, saved: '21.03' },
      { key: 'WEATHER_LON', value: null, saved: '105.85' },
    ]);
    const env = withPageConfig({ GITHUB_REPOS: 'x/y' }, { ...store.settings(), 'env.TAVILY_API_KEY': 'sneaky', 'env.LLM_LOCAL': 'Bad Value' });
    expect(env).toEqual({ GITHUB_REPOS: 'a/b, c/d', WEATHER_LAT: '21.03', WEATHER_LON: '105.85' });
    expect(loadConfig(env).weather).toMatchObject({ lat: 21.03, lon: 105.85 });
    m.setConfig('weather', 'WEATHER_LAT', null);
    expect(store.settings()['env.WEATHER_LAT']).toBeUndefined();
  });

  it('the Telegram chat id comes from brain.env only: the admin token cannot hand the bot to another chat', () => {
    const store = new Store(':memory:');
    const m = new Modules({ config: loadConfig({}), store, now: Date.now });
    expect(m.setConfig('telegram', 'TELEGRAM_CHAT_ID', '666').ok).toBe(false);
    // a value saved by an older version is dropped at the next start
    expect(withPageConfig({ TELEGRAM_CHAT_ID: '4242' }, { 'env.TELEGRAM_CHAT_ID': '666' }).TELEGRAM_CHAT_ID).toBe('4242');
    expect(rows(m).telegram).toMatchObject({ config: [], secrets: [{ key: 'TELEGRAM_BOT_TOKEN', set: false }, { key: 'TELEGRAM_CHAT_ID', set: false }] });
  });
});
