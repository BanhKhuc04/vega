import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { Agent } from '../src/agent';
import type { ChatFn } from '../src/agent';
import { Assistant } from '../src/assistant';
import { loadConfig, offNotes } from '../src/config';
import { adminText, clockText, helpText, routeLocal } from '../src/local';
import { parseAlarm, parseRepeating, parseTimer } from '../src/remind';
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
    expect(adminText('http://100.64.0.10:8080/admin.html', 'vi')).toBe('Trang quản trị: http://100.64.0.10:8080/admin.html (mở từ máy có Tailscale).');
    expect(adminText(null, 'en')).toBe('The admin page is at /admin.html, on the same address as the VEGAS screen.');
    expect(loadConfig({ ADMIN_URL: 'http://100.64.0.10:8080/admin.html' }).adminUrl).toBe('http://100.64.0.10:8080/admin.html');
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
    expect(bare).toMatch(/^Em làm được: bật\/tắt thiết bị/);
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
    expect(await t.agent.handle(owner('kể chuyện cười đi'))).toMatchObject({ path: 'no_llm', answer: expect.stringMatching(/^Hiện em chỉ hiểu lệnh thiết bị/) });
    expect(await t.agent.handle(owner('tell me a joke, what is funny'))).toMatchObject({ path: 'no_llm', answer: expect.stringMatching(/^I only understand device commands/) });
  });
});

describe('timers and alarms', () => {
  it('parses a countdown, with or without a name', () => {
    expect(parseTimer('hẹn giờ 10 phút', NOW)).toEqual({ at: NOW + 10 * 60_000, text: 'Hết giờ (10 phút)', timer: true });
    expect(parseTimer('Vegas ơi, đặt hẹn giờ 1 tiếng luộc trứng nhé', NOW)).toEqual({ at: NOW + 3_600_000, text: 'Hết giờ: luộc trứng', timer: true });
    expect(parseTimer('set a timer for 5 minutes', NOW)).toEqual({ at: NOW + 5 * 60_000, text: "Time's up (5 min)", timer: true });
    expect(parseTimer('hẹn giờ 1 tiếng rưỡi', NOW)).toEqual({ at: NOW + 90 * 60_000, text: 'Hết giờ (90 phút)', timer: true });
    expect(parseTimer('set a timer for 1 hour 30 minutes to stretch', NOW)).toEqual({ at: NOW + 90 * 60_000, text: "Time's up: stretch", timer: true });
    expect(parseTimer('set a timer for an hour and a half', NOW)).toEqual({ at: NOW + 90 * 60_000, text: "Time's up (90 min)", timer: true });
    expect(parseTimer('hẹn giờ Một tiếng', NOW)?.at).toBe(NOW + 60 * 60_000);
    expect(parseTimer('Set a timer for An hour', NOW)?.at).toBe(NOW + 60 * 60_000);
    expect(parseTimer('set a timer for an hour', NOW)).toEqual({ at: NOW + 60 * 60_000, text: "Time's up (1 h)", timer: true });
    expect(parseTimer('hẹn giờ 10 phút rưỡi', NOW)).toBeUndefined(); // half a minute: not for the 15 s tick, the LLM answers
    expect(parseTimer('hẹn giờ 0 phút', NOW)).toBeUndefined();
    expect(parseTimer('hẹn giờ 2000 phút', NOW)).toBeUndefined();
    expect(parseTimer('bật đèn', NOW)).toBeUndefined();
  });

  it('parses an alarm, once or every day', () => {
    expect(parseRepeating('báo thức 6 giờ sáng mỗi ngày', NOW)).toEqual({ at: at(20, 6), text: 'Báo thức', daily: true });
    expect(parseAlarm('đặt báo thức 6h30 sáng', NOW)).toEqual({ at: at(20, 6, 30), text: 'Báo thức' });
    expect(parseRepeating('set an alarm for 7am daily', NOW)).toEqual({ at: at(20, 7), text: 'Alarm', daily: true });
    expect(parseAlarm('báo thức', NOW)).toBeNull(); // no time: the LLM asks
    expect(parseAlarm('phòng mấy độ', NOW)).toBeUndefined();
  });

  function setup(chat?: ChatFn) {
    let t = NOW;
    const rec = recordingBus();
    const registry = simRegistry();
    const config = loadConfig({ LLM_ROUTER: 'mock' });
    const store = new Store(':memory:');
    const assistant = new Assistant({ bus: rec.bus, registry, store, config, now: () => t, later: () => {} });
    const agent = new Agent({ bus: rec.bus, registry, config, store, assistant, now: () => t, ...(chat && { chat }) });
    return { ...rec, store, assistant, agent, set: (ms: number) => (t = ms) };
  }

  it('a timer rings once with a spoken alert; a daily alarm rings every day at its time, and a snooze does not move it', async () => {
    const a = setup();
    expect(await a.agent.handle(owner('hẹn giờ 10 phút luộc trứng'))).toMatchObject({ path: 'local', llmCalls: 0, answer: 'Dạ, 14:15 em nhắc sếp: Hết giờ: luộc trứng (#1).' });
    expect(await a.agent.handle(owner('báo thức 6 giờ sáng mỗi ngày'))).toMatchObject({ path: 'local', llmCalls: 0, answer: 'Dạ, 06:00 mỗi ngày em báo sếp: Báo thức (#2).' });
    expect((await a.agent.handle(owner('danh sách báo thức'))).answer).toBe('#1 14:15 Hết giờ: luộc trứng; #2 06:00 mỗi ngày Báo thức');

    a.set(at(19, 14, 15));
    await a.assistant.tick();
    expect(a.said.at(-1)).toBe('Nhắc sếp: Hết giờ: luộc trứng');
    expect(a.store.pendingReminders().map((r) => r.id)).toEqual([2]);

    a.set(at(20, 6, 0));
    await a.assistant.tick();
    expect(a.said.at(-1)).toBe('Nhắc sếp: Báo thức');
    expect(a.store.pendingReminders()).toEqual([{ id: 2, at: at(21, 6), text: 'Báo thức', daily: 1, repeat: null }]);
    await a.agent.handle(owner('snooze'));
    expect(a.store.pendingReminders().map((r) => [r.at, r.daily])).toEqual([[at(20, 6, 10), 0], [at(21, 6), 1]]);

    // VEGAS off for two days: the missed alarm rings once, then keeps its 06:00
    a.set(at(23, 9, 0));
    await a.assistant.tick();
    expect(a.store.pendingReminders().find((r) => r.id === 2)?.at).toBe(at(24, 6));
    expect((await a.agent.handle(owner('huỷ báo thức 2'))).answer).toBe('Em bỏ lời nhắc rồi ạ: Báo thức (#2).');
  });

  it('a reminder on some days only: said back with its days, rings on each, cancelled as a whole', async () => {
    const a = setup(); // Thursday 19 Nov 2026
    const say = async (text: string) => (await a.agent.handle(owner(text))).answer;
    expect(await say('nhắc tôi đổ rác 21h mỗi thứ hai và thứ năm')).toBe('Dạ, 21:00 thứ hai và thứ năm hằng tuần em nhắc sếp: đổ rác (#1). Lần đầu là ngày 19/11.');
    expect(await say('nhắc tôi trả nợ ngày 31 hằng tháng')).toBe('Dạ, 08:00 ngày 31 hằng tháng em nhắc sếp: trả nợ (#2). Lần đầu là ngày 30/11. Tháng nào thiếu ngày đó thì em nhắc ngày cuối tháng.');
    expect(await say('danh sách nhắc nhở')).toBe('#1 21:00 thứ hai và thứ năm hằng tuần đổ rác; #2 08:00 ngày 31 hằng tháng trả nợ');
    // the deadline words do not take it, and no AI is asked
    expect(await say('mỗi thứ sáu lúc 9 giờ tối nhắc tôi nộp báo cáo')).toContain('thứ sáu hằng tuần em nhắc sếp: nộp báo cáo (#3)');
    for (const [now, next] of [[at(19, 21), at(23, 21)], [at(23, 21), at(26, 21)]] as const) {
      a.set(now);
      a.said.length = 0;
      await a.assistant.tick();
      expect(a.said).toContain('Nhắc sếp: đổ rác');
      expect(a.store.pendingReminders().find((r) => r.id === 1)?.at).toBe(next);
    }
    expect(await say('snooze')).toContain('em nhắc lại: đổ rác');
    expect(a.store.pendingReminders().filter((r) => r.text === 'đổ rác').map((r) => [r.at, r.repeat])).toEqual([[at(23, 21, 10), null], [at(26, 21), 'w1,4']]);
    expect(await say('huỷ nhắc 1')).toBe('Em bỏ lời nhắc rồi ạ: đổ rác (#1).');
    expect(a.store.pendingReminders().map((r) => r.id)).not.toContain(1);
  });

  it('repetition that is not clear is asked about, never kept as once, not by the AI either', async () => {
    const a = setup();
    const out = await a.agent.handle(owner('nhắc tôi uống nước mỗi 2 tiếng'));
    expect(out).toMatchObject({ path: 'local', llmCalls: 0, calls: [], answer: expect.stringContaining('Em chưa lưu') });
    expect(a.store.pendingReminders()).toEqual([]);
    // said in a way only the AI reads: its add_reminder is refused, once its call knows no repetition
    const adds: ChatFn = (_p, req) =>
      Promise.resolve(
        req.messages.at(-1)!.role === 'tool'
          ? { message: { role: 'assistant', content: String(req.messages.at(-1)!.content) }, usage: { in: 1, out: 1 } }
          : { message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'add_reminder', arguments: JSON.stringify({ at: '2026-11-19T20:00', text: 'uống thuốc' }) } }] }, usage: { in: 1, out: 1 } },
      );
    const b = setup(adds);
    expect((await b.agent.handle(owner('8 giờ tối mỗi ngày em gọi tôi ra uống thuốc'))).llmCalls).toBeGreaterThan(0);
    expect(b.store.pendingReminders()).toEqual([]);
    await b.agent.handle(owner('8 giờ tối nay em gọi tôi ra uống thuốc'));
    expect(b.store.pendingReminders()).toHaveLength(1);
  });

  it('after a while on a VEGAS from before `repeat`, which rang it once and called it done, the series goes on', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'vega-e-')), 'back.db');
    const store = new Store(path);
    const now = Date.now();
    store.addReminder(now - 60_000, 'đổ rác', now, false, 'w0,1,2,3,4,5');
    store.addReminder(now - 60_000, 'gọi mẹ', now);
    store.close();
    const old = new DatabaseSync(path);
    old.exec('UPDATE reminders SET done = 1 WHERE done = 0 AND at <= ' + now + ' AND daily = 0');
    old.close();
    const back = new Store(path).pendingReminders();
    expect(back.map((r) => r.text)).toEqual(['đổ rác']);
    expect(back[0]!.at).toBeGreaterThan(now); // not said again for what the old one rang
  });

  it('a database from before daily alarms gets the column, its reminders kept', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'vega-e-')), 'old.db');
    const old = new DatabaseSync(path);
    old.exec('CREATE TABLE reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0)');
    old.prepare('INSERT INTO reminders (at, text, created) VALUES (?, ?, ?)').run(NOW + 60_000, 'gọi mẹ', NOW);
    old.close();
    const store = new Store(path);
    expect(store.pendingReminders()).toEqual([{ id: 1, at: NOW + 60_000, text: 'gọi mẹ', daily: 0, repeat: null }]);
    store.addReminder(at(20, 6), 'Báo thức', NOW, true);
    expect(store.pendingReminders().at(-1)).toMatchObject({ daily: 1 });
    store.addReminder(at(20, 6), 'đổ rác', NOW, false, 'w1');
    expect(store.pendingReminders().at(-1)).toMatchObject({ daily: 0, repeat: 'w1' });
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
