import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { Agent } from '../src/agent';
import { Assistant } from '../src/assistant';
import { loadConfig, offNotes } from '../src/config';
import { adminText, clockText, helpText, routeLocal } from '../src/local';
import { parseAlarm, parseTimer } from '../src/remind';
import { Store } from '../src/store';
import { simRegistry } from '../bench/registry';
import { makeAgent, recordingBus } from './harness';

// Thursday 19 Nov 2026, 14:05 local time
const NOW = new Date(2026, 10, 19, 14, 5).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();
let seq = 0;
const owner = (text: string) => ({ id: `E-${++seq}`, text, origin: 'owner' as const });

describe('help and clock: local, offline', () => {
  const reg = simRegistry();
  const route = (t: string) => routeLocal(t, reg, { defaultRoom: 'bedroom' });
  it.each([
    ['bạn làm được gì', [{ name: 'help', args: {} }]],
    ['trợ giúp', [{ name: 'help', args: {} }]],
    ['/help', [{ name: 'help', args: {} }]],
    ['what can you do', [{ name: 'help', args: {} }]],
    ['mấy giờ rồi', [{ name: 'clock', args: { what: 'time' } }]],
    ['bây giờ là mấy giờ', [{ name: 'clock', args: { what: 'time' } }]],
    ['what time is it', [{ name: 'clock', args: { what: 'time' } }]],
    ['hôm nay thứ mấy', [{ name: 'clock', args: { what: 'date' } }]],
    ['hôm nay ngày bao nhiêu', [{ name: 'clock', args: { what: 'date' } }]],
    ["what's the date today", [{ name: 'clock', args: { what: 'date' } }]],
    ['danh sách báo thức', [{ name: 'list_reminders', args: {} }]],
    ['huỷ hẹn giờ 3', [{ name: 'cancel_reminder', args: { id: 3 } }]],
  ])('%s', (text, calls) => expect(route(text)).toEqual(calls));

  // brief 0037: the questions the owner really asked (Lệnh, 2026-12-09) were answered by the AI "send me the address"
  it.each(['làm sao để tôi mở admin', 'trang quản trị vegas', 'trang quản trị ở đâu', 'mở trang quản trị', 'admin ở đâu', 'open the admin page'])('%s: the admin page, no AI', (text) =>
    expect(route(text)).toEqual([{ name: 'admin_link', args: {} }]),
  );

  it('the admin page: its address when the Pi gives it, else the path', () => {
    expect(adminText('http://100.87.86.18:8080/admin.html', 'vi')).toBe('Trang quản trị: http://100.87.86.18:8080/admin.html (mở từ máy có Tailscale).');
    expect(adminText(null, 'en')).toBe('The admin page is at /admin.html, on the same address as the VEGAS screen.');
    expect(loadConfig({ ADMIN_URL: 'http://100.87.86.18:8080/admin.html' }).adminUrl).toBe('http://100.87.86.18:8080/admin.html');
    expect(loadConfig({ ADMIN_URL: 'javascript:alert(1)' }).adminUrl).toBeNull();
  });

  it('a time inside another question is not the clock', () => {
    expect(route('tôi dậy mấy giờ')).toBeNull(); // the memory answers that
    expect(route('nhắc tôi lúc mấy giờ')).toBeNull();
  });

  it('answers from the local clock, in the language of the command', () => {
    expect(clockText('time', NOW, 'vi')).toBe('Bây giờ là 14:05.');
    expect(clockText('time', NOW, 'en')).toBe("It's 14:05.");
    expect(clockText('date', NOW, 'vi')).toBe('Hôm nay là thứ Năm, 19/11/2026.');
    expect(clockText('date', NOW, 'en')).toBe('Today is Thursday, 19 November 2026.');
  });

  it('help lists only what is set up', () => {
    const bare = helpText({}, 'vi');
    expect(bare).toMatch(/^Mình làm được: bật\/tắt thiết bị/);
    expect(bare).not.toMatch(/nhắc việc|lịch và mail|nghiên cứu|có khách|bằng AI/);
    const full = helpText({ assistant: true, google: true, search: true, guests: true, ear: true, ai: true }, 'vi');
    expect(full).toMatch(/hẹn giờ 10 phút.*lịch và mail.*nghiên cứu.*có khách.*bật nghe âm thanh.*bằng AI\.$/);
    expect(helpText({}, 'en')).toMatch(/^I can: switch devices/);
  });

  it('through the agent: no AI call; help follows the config; a guest voice may ask the time', async () => {
    const t = makeAgent({ env: { TAVILY_API_KEY: 'tvly-test' }, deps: { now: () => NOW } });
    expect(await t.agent.handle(owner('mấy giờ rồi'))).toMatchObject({ path: 'local', llmCalls: 0, answer: 'Bây giờ là 14:05.' });
    const help = await t.agent.handle(owner('bạn làm được gì'));
    expect(help).toMatchObject({ path: 'local', llmCalls: 0 });
    expect(help.answer).toMatch(/nghiên cứu/); // TAVILY_API_KEY is set
    expect(help.answer).not.toMatch(/nhắc việc|lịch và mail|có khách/); // no assistant, no Google, no guest mode here
    expect((await t.agent.handle({ ...owner('mấy giờ rồi'), speaker: 'unknown' as const })).answer).toBe('Bây giờ là 14:05.');
    expect(t.llm.calls).toBe(0);
  });
});

describe('Vietnamese answers when there is no AI', () => {
  it('a Vietnamese command gets the fallback in Vietnamese, an English one in English', async () => {
    const t = makeAgent({ env: { LLM_ROUTER: 'none' } });
    expect(await t.agent.handle(owner('kể chuyện cười đi'))).toMatchObject({ path: 'no_llm', answer: expect.stringMatching(/^Hiện mình chỉ hiểu lệnh thiết bị/) });
    expect(await t.agent.handle(owner('tell me a joke, what is funny'))).toMatchObject({ path: 'no_llm', answer: expect.stringMatching(/^I only understand device commands/) });
  });
});

describe('timers and alarms', () => {
  it('parses a countdown, with or without a name', () => {
    expect(parseTimer('hẹn giờ 10 phút', NOW)).toEqual({ at: NOW + 10 * 60_000, text: 'Hết giờ (10 phút)' });
    expect(parseTimer('Vegas ơi, đặt hẹn giờ 1 tiếng luộc trứng nhé', NOW)).toEqual({ at: NOW + 3_600_000, text: 'Hết giờ: luộc trứng' });
    expect(parseTimer('set a timer for 5 minutes', NOW)).toEqual({ at: NOW + 5 * 60_000, text: "Time's up (5 min)" });
    expect(parseTimer('hẹn giờ 1 tiếng rưỡi', NOW)).toEqual({ at: NOW + 90 * 60_000, text: 'Hết giờ (90 phút)' });
    expect(parseTimer('set a timer for 1 hour 30 minutes to stretch', NOW)).toEqual({ at: NOW + 90 * 60_000, text: "Time's up: stretch" });
    expect(parseTimer('set a timer for an hour and a half', NOW)).toEqual({ at: NOW + 90 * 60_000, text: "Time's up (90 min)" });
    expect(parseTimer('hẹn giờ Một tiếng', NOW)?.at).toBe(NOW + 60 * 60_000);
    expect(parseTimer('Set a timer for An hour', NOW)?.at).toBe(NOW + 60 * 60_000);
    expect(parseTimer('set a timer for an hour', NOW)).toEqual({ at: NOW + 60 * 60_000, text: "Time's up (1 h)" });
    expect(parseTimer('hẹn giờ 10 phút rưỡi', NOW)).toBeUndefined(); // half a minute: not for the 15 s tick, the LLM answers
    expect(parseTimer('hẹn giờ 0 phút', NOW)).toBeUndefined();
    expect(parseTimer('hẹn giờ 2000 phút', NOW)).toBeUndefined();
    expect(parseTimer('bật đèn', NOW)).toBeUndefined();
  });

  it('parses an alarm, once or every day', () => {
    expect(parseAlarm('báo thức 6 giờ sáng mỗi ngày', NOW)).toEqual({ at: at(20, 6), text: 'Báo thức', daily: true });
    expect(parseAlarm('đặt báo thức 6h30 sáng', NOW)).toEqual({ at: at(20, 6, 30), text: 'Báo thức' });
    expect(parseAlarm('set an alarm for 7am daily', NOW)).toEqual({ at: at(20, 7), text: 'Alarm', daily: true });
    expect(parseAlarm('báo thức', NOW)).toBeNull(); // no time: the LLM asks
    expect(parseAlarm('phòng mấy độ', NOW)).toBeUndefined();
  });

  function setup() {
    let t = NOW;
    const rec = recordingBus();
    const registry = simRegistry();
    const config = loadConfig({ LLM_ROUTER: 'mock' });
    const store = new Store(':memory:');
    const assistant = new Assistant({ bus: rec.bus, registry, store, config, now: () => t, later: () => {} });
    const agent = new Agent({ bus: rec.bus, registry, config, store, assistant, now: () => t });
    return { ...rec, store, assistant, agent, set: (ms: number) => (t = ms) };
  }

  it('a timer rings once with a spoken alert; a daily alarm rings every day at its time, and a snooze does not move it', async () => {
    const a = setup();
    expect(await a.agent.handle(owner('hẹn giờ 10 phút luộc trứng'))).toMatchObject({ path: 'local', llmCalls: 0, answer: 'Được, 14:15 mình sẽ nhắc: Hết giờ: luộc trứng (#1).' });
    expect(await a.agent.handle(owner('báo thức 6 giờ sáng mỗi ngày'))).toMatchObject({ path: 'local', llmCalls: 0, answer: 'Được, 06:00 mỗi ngày mình sẽ báo: Báo thức (#2).' });
    expect((await a.agent.handle(owner('danh sách báo thức'))).answer).toBe('#1 14:15 Hết giờ: luộc trứng; #2 06:00 mỗi ngày Báo thức');

    a.set(at(19, 14, 15));
    await a.assistant.tick();
    expect(a.said.at(-1)).toBe('Nhắc bạn: Hết giờ: luộc trứng');
    expect(a.store.pendingReminders().map((r) => r.id)).toEqual([2]);

    a.set(at(20, 6, 0));
    await a.assistant.tick();
    expect(a.said.at(-1)).toBe('Nhắc bạn: Báo thức');
    expect(a.store.pendingReminders()).toEqual([{ id: 2, at: at(21, 6), text: 'Báo thức', daily: 1 }]);
    await a.agent.handle(owner('snooze'));
    expect(a.store.pendingReminders().map((r) => [r.at, r.daily])).toEqual([[at(20, 6, 10), 0], [at(21, 6), 1]]);

    // VEGAS off for two days: the missed alarm rings once, then keeps its 06:00
    a.set(at(23, 9, 0));
    await a.assistant.tick();
    expect(a.store.pendingReminders().find((r) => r.id === 2)?.at).toBe(at(24, 6));
    expect((await a.agent.handle(owner('huỷ báo thức 2'))).answer).toBe('Đã huỷ lời nhắc #2.');
  });

  it('a database from before daily alarms gets the column, its reminders kept', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'vega-e-')), 'old.db');
    const old = new DatabaseSync(path);
    old.exec('CREATE TABLE reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0)');
    old.prepare('INSERT INTO reminders (at, text, created) VALUES (?, ?, ?)').run(NOW + 60_000, 'gọi mẹ', NOW);
    old.close();
    const store = new Store(path);
    expect(store.pendingReminders()).toEqual([{ id: 1, at: NOW + 60_000, text: 'gọi mẹ', daily: 0 }]);
    store.addReminder(at(20, 6), 'Báo thức', NOW, true);
    expect(store.pendingReminders().at(-1)).toMatchObject({ daily: 1 });
  });
});

describe('startup warnings', () => {
  it('names what is silently off, in the log and in /status', async () => {
    expect(offNotes(loadConfig({}))).toEqual(['no Telegram (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not set)', 'no web search (TAVILY_API_KEY not set)', 'door alarm only logged (DOOR_ALARM=log)']);
    const all = loadConfig({ TELEGRAM_BOT_TOKEN: '123456789:AAHfakeTokenForTests_abcdefghijklmnop', TELEGRAM_CHAT_ID: '4242', TAVILY_API_KEY: 'tvly-test', DOOR_ALARM: 'on' });
    expect(offNotes(all)).toEqual([]);
    const t = makeAgent();
    expect((await t.agent.handle(owner('/status'))).answer).toMatch(/no Telegram \(TELEGRAM_BOT_TOKEN \/ TELEGRAM_CHAT_ID not set\) · no web search/);
  });
});
