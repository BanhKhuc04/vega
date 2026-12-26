import { pcPanelBody } from '@vega/contract';
import type { PcPanelBody } from '@vega/contract';
import { describe, expect, it } from 'vitest';
import type { AgentDeps } from '../src/agent';
import { Assistant } from '../src/assistant';
import { dayPanel, homeGauges, homeText, listPanel, panelAsk, pcGauges, timersPanel, weatherPanel } from '../src/panels';
import type { DayData } from '../src/panels';
import { Registry } from '../src/registry';
import { makeAgent } from './harness';

const at = (hm: string, day = '2026-12-28') => Date.parse(`${day}T${hm}:00`); // a Monday
const MIN = 60_000;
const weather = { tempC: 19.4, minC: 15.2, maxC: 22.6, rainPct: 70, rain12hPct: 70, code: 61, hours: [{ at: at('09:00'), pct: 90 }, { at: at('16:00'), pct: 70 }, { at: at('17:00'), pct: 45 }, { at: at('18:00'), pct: 10 }] };
const event = (title: string, start: number, end = start + 60 * MIN, allDay = false) => ({ id: title, calendar: 'c', title, start, end, allDay });

/** The agent with its assistant, a clock that moves and a pc-agent that knows panels, as service.ts puts them together. */
function home(opts: { contract?: number; online?: boolean } = {}) {
  let t = at('14:50');
  const now = () => t;
  const h = makeAgent({ deps: { now }, noPcState: true });
  const assistant = new Assistant({ bus: h.bus, registry: h.registry, store: h.store, config: h.config, now, later: (fn) => fn(), gaming: () => h.agent.gaming(), panel: (p) => h.agent.panel(p) });
  (h.agent as unknown as { deps: AgentDeps }).deps.assistant = assistant;
  const pc = (online: boolean, extra = {}) => h.agent.pcStateMsg(JSON.stringify(online ? { v: 1, online, ts: new Date(t).toISOString(), agent: 'test', contract: opts.contract ?? 34, host: 'PC', ...extra } : { v: 1, online }));
  if (opts.online !== false) pc(true);
  h.panels.length = 0;
  let n = 0;
  const say = async (text: string, cmd = {}) => (await h.agent.handle({ id: `c${++n}`, text, origin: 'owner', ...cmd })).answer;
  const sent = (): PcPanelBody[] => h.panels.splice(0).map((x) => pcPanelBody.parse(x.panel));
  return { ...h, assistant, pc, say, sent, now, pass: async (ms: number) => ((t += ms), assistant.tick()) };
}

describe('panels over the programs (brief 0053): the sentences', () => {
  it('reads a sentence only when it is the whole of what was said', () => {
    for (const s of ['hôm nay có gì', 'Hôm nay có gì không?', 'Vegas ơi, hôm nay có việc gì nhỉ']) expect(panelAsk(s), s).toEqual({ ask: 'day' });
    for (const s of ['lịch hôm nay có gì', 'hôm nay có gì mới trên báo', 'hôm nay có gì ăn', 'ngày mai có gì']) expect(panelAsk(s), s).toBeNull();
    for (const s of ['thời tiết hôm nay thế nào', 'hôm nay có mưa không']) expect(panelAsk(s), s).toEqual({ ask: 'weather' });
    for (const s of ['máy thế nào', 'máy tính của tôi sao rồi', 'may the nao']) expect(panelAsk(s), s).toEqual({ ask: 'pc' });
    for (const s of ['mây thế nào', 'máy lạnh thế nào', 'máy giặt thế nào']) expect(panelAsk(s), s).toBeNull();
    for (const s of ['nhà thế nào', 'trong nhà có ổn không']) expect(panelAsk(s), s).toEqual({ ask: 'home' });
    for (const s of ['nhà hàng thế nào', 'nhà văn đó thế nào']) expect(panelAsk(s), s).toBeNull();
    for (const s of ['xong', 'xong rồi', 'ok xong', 'em làm xong rồi nhé']) expect(panelAsk(s), s).toEqual({ ask: 'done' });
    for (const s of ['xong việc 2', 'xong báo cáo', 'học xong rồi', 'chưa xong']) expect(panelAsk(s), s).toBeNull();
    for (const s of ['tắt bảng', 'đóng bảng đi', 'tắt cái bảng này nhé']) expect(panelAsk(s), s).toEqual({ ask: 'close' });
    for (const s of ['tắt bảng điện', 'tắt đèn', 'tắt bảng và đèn']) expect(panelAsk(s), s).toBeNull();
    for (const s of ['huỷ hẹn giờ', 'tắt hẹn giờ đi']) expect(panelAsk(s), s).toEqual({ ask: 'stop_timer', all: false });
    expect(panelAsk('huỷ hết hẹn giờ')).toEqual({ ask: 'stop_timer', all: true });
    expect(panelAsk('huỷ hẹn giờ 3')).toBeNull(); // by number, as before
    for (const [s, minutes] of [['nhắc lại sau 10 phút', 10], ['nhắc lại 5 phút nữa', 5], ['15 phút nữa nhắc lại', 15], ['hoãn 1 tiếng', 60]] as const) expect(panelAsk(s), s).toEqual({ ask: 'snooze', minutes });
    for (const s of ['nhắc lại mỗi ngày lúc 8 giờ', 'nhắc tôi sau 10 phút gọi mẹ', 'nhắc lại sau 0 phút']) expect(panelAsk(s), s).toBeNull();
  });
});

describe('panels: what is in them', () => {
  const day = (d: Partial<DayData> = {}): DayData => ({ now: at('14:50'), classes: [], events: [], deadlines: [], reminders: [], timers: [], todo: [], weather: null, ...d });
  const lesson = (subject: string, start: number, extra = {}) => ({ id: start, weekday: 1, start: start * 60, end: start * 60 + 100, periods: null, subject, room: null, ...extra });

  it('P1: the day in time order, then the deadlines and the tasks; nothing twice', () => {
    const p = dayPanel(
      day({
        classes: [lesson('Giải tích', 7, { room: 'D9' }), lesson('Vật lý', 16), lesson('Nghỉ', 9, { off: true })],
        events: [event('Họp nhóm', at('15:30')), event('Mai', at('09:00', '2026-12-29')), event('Sinh nhật', at('00:00'), at('00:00', '2026-12-29'), true)],
        deadlines: [{ id: 1, title: 'Báo cáo', day: '2026-12-29', reminders: [5], plan: [] }],
        reminders: [{ id: 5, at: at('20:00'), text: 'Mai nộp Báo cáo' }, { id: 6, at: at('21:00'), text: 'gọi mẹ' }, { id: 7, at: at('15:00'), text: 'Hết giờ (10 phút)' }],
        timers: [7],
        todo: [{ id: 1, text: 'giặt đồ' }],
        weather,
      }),
      'vi',
    )!;
    expect(pcPanelBody.parse(p)).toEqual({
      kind: 'day',
      title: 'Hôm nay, Thứ Hai 28/12',
      items: [
        { what: 'class', text: 'Giải tích, phòng D9', at: '07:00' },
        { what: 'event', text: 'Họp nhóm', at: '15:30' },
        { what: 'class', text: 'Vật lý', at: '16:00' },
        { what: 'reminder', text: 'gọi mẹ', at: '21:00' },
        { what: 'deadline', text: 'Báo cáo, hạn ngày mai' },
        { what: 'event', text: 'Sinh nhật' },
        { what: 'task', text: 'giặt đồ' },
      ],
      weather: { now: 19, min: 15, max: 23, code: 61, rain: [{ at: '15:00', pct: 70 }, { at: '16:00', pct: 45 }] },
    });
  });

  it('P1: a full day keeps what is to come and the deadlines; an empty one has no panel', () => {
    const events = Array.from({ length: 12 }, (_, i) => event(`e${i}`, at(`${String(9 + i).padStart(2, '0')}:00`)));
    const p = dayPanel(day({ events, deadlines: [{ id: 1, title: 'Báo cáo', day: '2026-12-28', reminders: [], plan: [] }], todo: [{ id: 1, text: 'x'.repeat(400) }] }), 'vi')!;
    expect(pcPanelBody.parse(p)).toBeTruthy();
    expect(p.items.map((i) => i.text)).toEqual(['e5', 'e6', 'e7', 'e8', 'e9', 'e10', 'e11', 'Báo cáo, hạn hôm nay']);
    expect(dayPanel(day(), 'vi')).toBeNull();
  });

  it('P2: the weather with the hours it may rain, each by when it begins; none when it stays dry', () => {
    expect(pcPanelBody.parse(weatherPanel(weather, at('14:50'), 'vi'))).toMatchObject({ kind: 'weather', weather: { now: 19, rain: [{ at: '15:00', pct: 70 }, { at: '16:00', pct: 45 }] } });
    expect(weatherPanel({ ...weather, hours: [] }, at('14:50'), 'vi')!.weather).not.toHaveProperty('rain');
    expect(weatherPanel(null, 0, 'vi')).toBeNull();
  });

  it('P5: the PC as it answered, with its fullest drive; the home only from sensors that report', () => {
    const p = pcGauges({ system: { cpu_pct: 88.4, mem_pct: 61, uptime_h: 3 } }, { drive: 'C:', freeGb: 11.6, usedPct: 95 }, 'vi')!;
    expect(pcPanelBody.parse(p)).toEqual({
      kind: 'gauges',
      title: 'Máy tính',
      items: [
        { label: 'CPU', value: 88, unit: '%', pct: 88.4, level: 'bad' },
        { label: 'RAM', value: 61, unit: '%', pct: 61, level: 'ok' },
        { label: 'Ổ C', value: 12, unit: 'GB trống', pct: 95, level: 'bad' },
      ],
    });
    const disks = [{ drive: 'C:', label: '', kind: 'fixed' as const, total_gb: 100, free_gb: 50 }, { drive: 'E:', label: '', kind: 'fixed' as const, total_gb: 1000, free_gb: 700, health: 'warning' as const }];
    expect(pcGauges({ disks }, null, 'vi')!.items.map((i) => [i.label, i.pct, i.level])).toEqual([['Ổ C', 50, 'ok'], ['Ổ E', 30, 'warn']]);
    expect(pcGauges({ disks }, null, 'vi', 'E')!.items).toHaveLength(1);

    const reg = new Registry();
    const now = Date.now();
    const state = (id: string, body: object) => reg.apply(`vega/bedroom/${id}/state`, JSON.stringify({ v: 1, ts: new Date(now).toISOString(), ...body }), now);
    expect(homeGauges(reg, 'vi')).toBeNull();
    expect(homeText(reg, 'vi')).toBe('Trong nhà chưa có cảm biến nào đang báo số ạ.');
    state('climate', { temp_c: 26.14, humidity: 60 });
    state('air', { co2_ppm: 1200 });
    expect(pcPanelBody.parse(homeGauges(reg, 'vi'))).toMatchObject({ kind: 'gauges', items: [{ label: 'Nhiệt độ', value: 26.1, unit: '°C', level: 'ok' }, { label: 'Độ ẩm', value: 60, unit: '%', pct: 60 }, { label: 'CO₂', value: 1200, unit: 'ppm', level: 'warn' }] });
    expect(homeText(reg, 'vi')).toBe('bedroom 26,1 độ, độ ẩm 60%, CO₂ 1200 ppm.');
    reg.apply('vega/bedroom/climate/availability', 'offline', now);
    expect(homeGauges(reg, 'vi')!.items.map((i) => i.label)).toEqual(['CO₂']);
  });

  it('timers and lists stay within the contract however long they are', () => {
    const rows = [1, 2, 3, 4].map((id) => ({ id, at: at('15:00'), text: id === 1 ? 'Hết giờ: nấu (cơm)' : id === 2 ? "Time's up (10 min)" : 'y'.repeat(300), created: at('14:50') }));
    const p = pcPanelBody.parse(timersPanel(rows));
    expect(p.kind === 'timers' && p.items.map((i) => i.text).slice(0, 2)).toEqual(['nấu (cơm)', '10 min']);
    const l = pcPanelBody.parse(listPanel('shop', Array.from({ length: 30 }, (_, id) => ({ id, text: `món ${id}` })), 'vi'));
    expect(l.kind === 'list' && l.items).toHaveLength(12);
    expect(listPanel('todo', [], 'vi')).toBeNull();
  });
});

describe('panels: when they go to the PC', () => {
  it('the panel comes with the answer, which stays as it was, with no AI', async () => {
    const h = home();
    h.assistant.weather = weather;
    h.store.addListItem('shop', 'sữa', h.now());
    expect(await h.say('hôm nay có gì')).toBe(h.assistant.briefing('vi').speech);
    expect(await h.say('thời tiết')).toBe(h.assistant.weatherSentence('vi'));
    expect(await h.say('danh sách mua sắm')).toMatch(/sữa/);
    expect(await h.say('nhà thế nào')).toMatch(/độ/);
    h.pcq.reply = (w) => (w === 'system' ? { ok: true, system: { cpu_pct: 20, mem_pct: 50, uptime_h: 3 } } : null);
    expect(await h.say('máy thế nào')).toMatch(/^Máy tính: CPU 20%/);
    expect(h.sent().map((p) => p.kind)).toEqual(['day', 'weather', 'list', 'gauges', 'gauges']);
    expect(h.llm.calls).toBe(0);
  });

  it('none for Telegram, a voice that is not the owner, text from outside, a game, an older or absent pc-agent', async () => {
    const asks = ['hôm nay có gì', 'thời tiết', 'danh sách mua sắm', 'nhà thế nào', 'hẹn giờ 10 phút'];
    const ask = async (h: ReturnType<typeof home>, cmd = {}) => {
      h.assistant.weather = weather;
      h.store.addListItem('shop', 'sữa', h.now());
      for (const s of asks) await h.say(s, cmd);
      return h.sent();
    };
    expect(await ask(home(), { remote: true })).toEqual([]);
    expect(await ask(home(), { via: 'voice', speaker: 'unknown' })).toEqual([]);
    expect(await ask(home(), { external: [{ source: 'mail', content: 'hello' }] })).toEqual([]);
    expect(await ask(home({ contract: 33 }))).toEqual([]);
    expect(await ask(home({ online: false }))).toEqual([]);
    const playing = home();
    playing.pc(true, { game: true });
    playing.sent();
    expect((await ask(playing)).map((p) => p.kind)).toEqual(['timers']); // its ring is right again after the game
  });

  it('P3: the whole set at every change, at the end and to a pc-agent that comes online; other reminders are no timers', async () => {
    const h = home();
    const texts = () => h.sent().map((p) => (p.kind === 'timers' ? p.items.map((i) => i.text) : p.kind));
    await h.say('hẹn giờ 10 phút');
    expect(h.panels[0]!.panel).toEqual({ kind: 'timers', items: [{ id: 1, text: '10 phút', start: new Date(at('14:50')).toISOString(), end: new Date(at('15:00')).toISOString() }] });
    expect(texts()).toEqual([['10 phút']]);
    await h.say('hẹn giờ 5 phút luộc trứng');
    expect(texts()).toEqual([['luộc trứng', '10 phút']]);
    await h.say('nhắc tôi 9 giờ tối gọi mẹ');
    await h.say('mấy giờ rồi');
    expect(texts()).toEqual([]);
    h.pc(false);
    h.pc(true);
    expect(texts()).toEqual([['luộc trứng', '10 phút']]);
    await h.pass(5 * MIN);
    expect(texts()).toEqual([['10 phút'], 'remind']); // the ring first, then the reminder
    expect(await h.say('huỷ hẹn giờ')).toBe('Đã huỷ lời nhắc #1.');
    expect(texts()).toEqual([[]]);
    expect(await h.say('huỷ hẹn giờ')).toBe('Không có hẹn giờ nào đang chạy ạ.');
    h.pc(false);
    h.pc(true);
    expect(texts()).toEqual([[]]); // rings left from before are taken away
  });

  it('P3: several timers and "huỷ hẹn giờ": it asks by their numbers, "hết" stops them all', async () => {
    const h = home();
    await h.say('hẹn giờ 10 phút');
    await h.say('hẹn giờ 5 phút luộc trứng');
    expect(await h.say('huỷ hẹn giờ')).toMatch(/#2.*#1/);
    expect(h.store.timers()).toHaveLength(2);
    await h.say('huỷ hết hẹn giờ');
    expect(h.store.timers()).toEqual([]);
  });

  it('P4: a due reminder; "nhắc lại sau 5 phút" puts off exactly that one, "xong" ends it', async () => {
    const h = home();
    h.store.addReminder(at('14:55'), 'gọi mẹ', h.now());
    h.store.addReminder(at('14:56'), 'đổ rác', h.now());
    await h.pass(5 * MIN);
    expect(h.sent()).toEqual([{ kind: 'remind', id: 1, text: 'gọi mẹ', at: '14:55' }]);
    expect(await h.say('nhắc lại sau 5 phút')).toBe('Được, 15:00 em nhắc lại: gọi mẹ.');
    await h.pass(MIN);
    expect(h.sent()).toEqual([{ kind: 'remind', id: 2, text: 'đổ rác', at: '14:56' }]);
    expect(await h.say('xong')).toBe('Dạ, xong rồi ạ.');
    expect(await h.say('nhắc lại sau 10 phút')).toBe('Không có lời nhắc nào để hoãn.');
    await h.pass(4 * MIN);
    expect(h.sent()).toEqual([{ kind: 'remind', id: 1, text: 'gọi mẹ', at: '15:00' }]);
    expect(h.store.pendingReminders()).toEqual([]);
    await h.pass(5 * 60 * MIN); // the panel waited for the owner to come back
    expect(await h.say('Xong', { via: 'voice' })).toBe('Dạ, xong rồi ạ.');
    expect(await h.say('xong')).not.toBe('Dạ, xong rồi ạ.'); // no reminder left: it means something else
  });

  it('P4: the exact sentences of the panel\'s buttons; its words are those read aloud, sent at the same moment', async () => {
    const h = home();
    const press = (text: string) => h.say(text, { via: 'voice' }); // no speaker tag
    await h.say('thêm việc lời nhắc 1');
    h.store.addReminder(at('14:55'), `nộp  bài ${'rất dài '.repeat(22)}`, h.now());
    h.store.addReminder(at('21:00'), 'gọi mẹ', h.now());
    h.said.length = 0;
    await h.pass(5 * MIN);
    const [p] = h.sent();
    expect(p).toMatchObject({ kind: 'remind', id: 1 });
    expect(h.said).toEqual([`Nhắc sếp: ${(p as { text: string }).text}`]); // pc-agent shows one of the two, matched by these words
    expect(await press('Nhắc lại sau 10 phút')).toMatch(/^Được, 15:05 em nhắc lại/);
    expect(await press('Xong lời nhắc 1')).toMatch(/#1 chưa tới giờ/); // put off: not over
    await h.pass(10 * MIN);
    await h.pass(60 * MIN);
    expect(await press('Xong lời nhắc 1')).toBe('Dạ, xong rồi ạ.');
    expect(await press('Nhắc lại sau 10 phút')).toBe('Không có lời nhắc nào để hoãn.');
    expect(await press('Xong lời nhắc 1')).toBe('Dạ, xong rồi ạ.'); // pressed twice
    expect(await press('Xong lời nhắc 2')).toMatch(/#2 chưa tới giờ/);
    expect(h.store.pendingReminders()).toHaveLength(1);
    expect(h.store.listItems('todo')).toHaveLength(1); // never taken for a task
    await press('hẹn giờ 5 phút');
    expect(await press('Hủy hẹn giờ 3')).toBe('Đã huỷ lời nhắc #3.');
    expect(h.sent().at(-1)).toEqual({ kind: 'timers', items: [] });
    expect(h.llm.calls).toBe(0);
  });

  it('P4: a timer put off runs again from now', async () => {
    const h = home();
    await h.say('hẹn giờ 10 phút');
    await h.pass(10 * MIN);
    h.sent();
    await h.say('nhắc lại sau mười phút');
    expect(h.sent()).toMatchObject([{ kind: 'timers', items: [{ id: 1, start: new Date(at('15:00')).toISOString(), end: new Date(at('15:10')).toISOString() }] }]);
  });

  it('P4: nothing during Focus, where "xong" and "nhắc lại" still mean the reminder on screen; its panel comes after; none in a game', async () => {
    const h = home();
    h.store.addReminder(at('14:51'), 'gọi mẹ', h.now());
    h.store.addReminder(at('14:55'), 'đổ rác', h.now());
    await h.pass(MIN);
    h.sent();
    h.assistant.startFocus(25);
    await h.pass(4 * MIN);
    expect(h.sent()).toEqual([]);
    expect(await h.say('nhắc lại sau 10 phút')).toMatch(/gọi mẹ/);
    await h.say('dừng tập trung');
    expect(h.sent()).toEqual([{ kind: 'remind', id: 2, text: 'đổ rác', at: '14:55' }]);
    h.pc(true, { game: true });
    h.sent();
    await h.pass(15 * MIN);
    expect(h.sent()).toEqual([]);
  });

  it('"tắt bảng" is no order to the home and no question for an AI', async () => {
    const h = home();
    expect(await h.say('tắt bảng')).toMatch(/tắt bảng.*máy tính/);
    expect(await h.say('mở thẻ nhạc')).toMatch(/máy tính/);
    expect(h.sets).toEqual([]);
    expect(h.llm.calls).toBe(0);
  });

  it('no text of a panel is logged, and a reminder read back stays out of what a cloud AI may see', async () => {
    const logs: string[] = [];
    const h = home();
    (h.agent as unknown as { log: (m: string) => void }).log = (m) => logs.push(m);
    h.store.addReminder(at('14:55'), 'khám răng', h.now());
    await h.pass(5 * MIN);
    h.agent.panel({ kind: 'list', title: '', items: [] }); // against the contract: only its kind is named
    await h.say('xong');
    expect(logs.join('\n')).not.toContain('khám răng');
  });
});
