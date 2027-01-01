import { pcPanel, pcPanelBody } from '@vega/contract';
import type { PcPanelBody } from '@vega/contract';
import { describe, expect, it } from 'vitest';
import type { AgentDeps, ChatFn } from '../src/agent';
import { Assistant } from '../src/assistant';
import { answerRows, dayPanel, factPanel, homeGauges, homeText, listPanel, panelAsk, pcGauges, timersPanel, weatherPanel } from '../src/panels';
import type { DayData, Shown } from '../src/panels';
import { Registry } from '../src/registry';
import { makeAgent, script } from './harness';

const at = (hm: string, day = '2026-12-28') => Date.parse(`${day}T${hm}:00`); // a Monday
const MIN = 60_000;
const weather = { tempC: 19.4, minC: 15.2, maxC: 22.6, rainPct: 70, rain12hPct: 70, days: [], code: 61, hours: [{ at: at('09:00'), pct: 90 }, { at: at('16:00'), pct: 70 }, { at: at('17:00'), pct: 45 }, { at: at('18:00'), pct: 10 }] };
const event = (title: string, start: number, end = start + 60 * MIN, allDay = false) => ({ id: title, calendar: 'c', title, start, end, allDay });

/** The agent with its assistant, a clock that moves and a pc-agent that knows panels, as service.ts puts them together. */
function home(opts: { contract?: number; online?: boolean; chat?: ChatFn } = {}) {
  let t = at('14:50');
  const now = () => t;
  const h = makeAgent({ deps: { now }, noPcState: true, ...(opts.chat && { chat: opts.chat }) });
  const assistant = new Assistant({ bus: h.bus, registry: h.registry, store: h.store, config: h.config, now, later: (fn) => fn(), gaming: () => h.agent.gaming(), panel: (p) => h.agent.panel(p) });
  (h.agent as unknown as { deps: AgentDeps }).deps.assistant = assistant;
  const pc = (online: boolean, extra = {}) => h.agent.pcStateMsg(JSON.stringify(online ? { v: 1, online, ts: new Date(t).toISOString(), agent: 'test', contract: opts.contract ?? 34, host: 'PC', ...extra } : { v: 1, online }));
  if (opts.online !== false) pc(true);
  h.panels.length = 0;
  let n = 0;
  const say = async (text: string, cmd = {}) => (await h.agent.handle({ id: `c${++n}`, text, origin: 'owner', ...cmd })).answer;
  const sent = (): PcPanelBody[] => h.panels.splice(0).map((x) => pcPanelBody.parse(x.panel));
  /** The brain starts again: only the database is left. */
  const restart = () => void ((assistant as unknown as { lastFired: null }).lastFired = null);
  return { ...h, assistant, pc, say, sent, now, restart, pass: async (ms: number) => ((t += ms), assistant.tick()) };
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

describe('the panels since v38', () => {
  const study = (contract = 38) => {
    const h = home({ contract });
    h.store.addClasses([
      { weekday: 1, start: 420, end: 570, periods: null, subject: 'Toán', room: 'D9' },
      { weekday: 2, start: 780, end: 900, periods: null, subject: 'Lý', room: null },
      { weekday: 2, start: 420, end: 570, periods: null, subject: 'Hoá', room: 'B1' },
    ]);
    h.store.addDeadline('báo cáo', '2026-12-30', [], h.now());
    return h;
  };
  it('the week, a day, the deadlines and the money, each with its gist when asked aloud', async () => {
    const h = study();
    let n = 0;
    const ask = async (text: string) => {
      const r = await h.agent.handle({ id: `v${++n}`, text, origin: 'owner', via: 'voice' });
      return [h.panels.splice(0).map((x) => pcPanel.parse({ v: 1, ts: new Date(0).toISOString(), ...x }).panel)[0], r.speak] as const;
    };
    const [week, said] = await ask('lịch học tuần này');
    expect(week).toMatchObject({ kind: 'week', title: 'Tuần này, 28/12 đến 3/1', days: [{ day: '2026-12-28', items: [{ text: 'Toán', room: 'D9' }] }, { items: [{ text: 'Hoá' }, { text: 'Lý' }] }, {}, {}, {}, {}, { day: '2027-01-03', items: [] }] });
    expect(said).toBe('Tuần này sếp có 3 lớp trong 2 ngày, nhiều nhất là thứ ba.');
    const [day, first] = await ask('mai học gì');
    expect(day).toMatchObject({ kind: 'day', title: 'Ngày mai, thứ ba 29/12', items: [{ what: 'class', at: '07:00', text: 'Hoá, phòng B1' }, { at: '13:00', text: 'Lý' }] });
    expect(first).toBe('Mai sếp có 2 lớp, đầu tiên là Hoá lúc 07:00, phòng B1.');
    expect((await ask('sắp tới có hạn gì'))[0]).toMatchObject({ kind: 'due', items: [{ text: 'báo cáo', day: '2026-12-30' }] });
    await ask('ăn trưa 35k');
    await ask('đổ xăng 50 nghìn');
    const [spend, sum] = await ask('tháng này tiêu bao nhiêu');
    expect(spend).toMatchObject({ kind: 'spend', items: [{ text: 'Đi lại', vnd: 50000 }, { text: 'Ăn uống', vnd: 35000 }] });
    expect(sum).toContain('85 nghìn, nhiều nhất là đi lại');
    expect((await ask('12 nhân 8 bằng mấy'))[0]).toEqual({ kind: 'fact', title: '12 nhân 8', value: '96' });
  });
  it('an older pc-agent gets none of them, and the whole answer is read', async () => {
    const h = study(37);
    const r = await h.agent.handle({ id: 'a', text: 'lịch học tuần này', origin: 'owner', via: 'voice' });
    expect([h.panels.length, r.speak]).toEqual([0, undefined]);
  });
  it('rows only from a list of three, a fact only from one number or date', () => {
    expect(answerRows('kể 3 mẹo ngủ ngon', 'Sếp thử nhé:\n1. **Ngủ sớm**: trước 23 giờ\n2. Tắt đèn\n3. Bỏ cà phê')?.panel).toEqual({ kind: 'rows', title: 'Sếp thử nhé', items: [{ text: 'Ngủ sớm', note: 'trước 23 giờ' }, { text: 'Tắt đèn' }, { text: 'Bỏ cà phê' }] });
    expect(answerRows('kể 3 mẹo ngủ ngon', '- a\n- b\n- c')?.panel.title).toBe('Kể 3 mẹo ngủ ngon');
    expect(answerRows('x', 'Một câu thường.\n- a\n- b')).toBeNull();
    const fact = (s: string) => { const p = factPanel(s)?.panel; return p && [p.title, p.value, p.note]; };
    expect(fact('50 USD = 1.315.000 đồng (tỷ giá open.er-api.com, 01/01 09:00).')).toEqual(['50 USD', '1.315.000 đồng', 'Tỷ giá open.er-api.com, 01/01 09:00']);
    expect(fact('Còn 36 ngày nữa là đến Tết, mùng 1 rơi vào ngày 6/2/2027 ạ.')).toEqual(['Đến Tết', '36 ngày', 'Mùng 1 rơi vào ngày 6/2/2027']);
    expect(fact('Còn 3 ngày nữa là thứ hai ạ, 4/1.')).toEqual(['Đến thứ hai', '3 ngày', '4/1']);
    expect(fact('Hôm nay là 24 tháng Mười Một âm lịch ạ.')).toEqual(['Hôm nay', '24 tháng Mười Một âm lịch', undefined]);
    for (const s of ['Em là VEGAS, trợ lý trong nhà của sếp ạ.', 'Dạ không có gì ạ.', 'Không chia cho 0 được ạ.', 'Hôm nay là mùng 1 Tết ạ!']) expect(factPanel(s), s).toBeNull();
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
    )!.panel;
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
    const p = dayPanel(day({ events, deadlines: [{ id: 1, title: 'Báo cáo', day: '2026-12-28', reminders: [], plan: [] }], todo: [{ id: 1, text: 'x'.repeat(400) }] }), 'vi')!.panel;
    expect(pcPanelBody.parse(p)).toBeTruthy();
    expect(p.items.map((i) => i.text)).toEqual(['e5', 'e6', 'e7', 'e8', 'e9', 'e10', 'e11', 'Báo cáo, hạn hôm nay']);
    expect(dayPanel(day(), 'vi')).toBeNull();
  });

  it('P2: the weather with the hours it may rain, each by when it begins; none when it stays dry', () => {
    expect(pcPanelBody.parse(weatherPanel(weather, at('14:50'), 'vi')!.panel)).toMatchObject({ kind: 'weather', weather: { now: 19, rain: [{ at: '15:00', pct: 70 }, { at: '16:00', pct: 45 }] } });
    expect(weatherPanel({ ...weather, hours: [] }, at('14:50'), 'vi')!.panel.weather).not.toHaveProperty('rain');
    expect(weatherPanel(null, 0, 'vi')).toBeNull();
  });

  it('P5: the PC as it answered, with its fullest drive; the home only from sensors that report', () => {
    const p = pcGauges({ system: { cpu_pct: 88.4, mem_pct: 61, uptime_h: 3 } }, { drive: 'C:', freeGb: 11.6, usedPct: 95 }, 'vi')!.panel;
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
    expect(pcGauges({ disks }, null, 'vi')!.panel.items.map((i) => [i.label, i.pct, i.level])).toEqual([['Ổ C', 50, 'ok'], ['Ổ E', 30, 'warn']]);
    expect(pcGauges({ disks }, null, 'vi', 'E')!.panel.items).toHaveLength(1);

    const reg = new Registry();
    const now = Date.now();
    const state = (id: string, body: object) => reg.apply(`vega/bedroom/${id}/state`, JSON.stringify({ v: 1, ts: new Date(now).toISOString(), ...body }), now);
    expect(homeGauges(reg, 'vi')).toBeNull();
    expect(homeText(reg, 'vi')).toBe('Trong nhà chưa có cảm biến nào đang báo số ạ.');
    state('climate', { temp_c: 26.14, humidity: 60 });
    state('air', { co2_ppm: 1200 });
    expect(pcPanelBody.parse(homeGauges(reg, 'vi')!.panel)).toMatchObject({ kind: 'gauges', items: [{ label: 'Nhiệt độ', value: 26.1, unit: '°C', level: 'ok' }, { label: 'Độ ẩm', value: 60, unit: '%', pct: 60 }, { label: 'CO₂', value: 1200, unit: 'ppm', level: 'warn' }] });
    expect(homeText(reg, 'vi')).toBe('Phòng ngủ 26,1 độ, độ ẩm 60%, CO₂ 1200 ppm.');
    reg.apply('vega/bedroom/climate/availability', 'offline', now);
    expect(homeGauges(reg, 'vi')!.panel.items.map((i) => i.label)).toEqual(['CO₂']);
  });

  it('timers and lists stay within the contract however long they are', () => {
    const rows = [1, 2, 3, 4].map((id) => ({ id, at: at('15:00'), text: id === 1 ? 'Hết giờ: nấu (cơm)' : id === 2 ? "Time's up (10 min)" : 'y'.repeat(300), created: at('14:50') }));
    const p = pcPanelBody.parse(timersPanel(rows));
    expect(p.kind === 'timers' && p.items.map((i) => i.text).slice(0, 2)).toEqual(['nấu (cơm)', '10 min']);
    const l = pcPanelBody.parse(listPanel('shop', Array.from({ length: 30 }, (_, id) => ({ id, text: `món ${id}` })), 'vi')!.panel);
    expect(l.kind === 'list' && l.items).toHaveLength(12);
    expect(listPanel('todo', [], 'vi')).toBeNull();
  });
});

describe('panels: what VEGAS says of them (round 2, D5 and D6)', () => {
  const day = (d: Partial<DayData> = {}): DayData => ({ now: at('14:50'), classes: [], events: [], deadlines: [], reminders: [], timers: [], todo: [], weather: null, ...d });
  /** Its sentences and what they light, each valid for its panel in the contract. */
  const gist = (x: Shown | null) => {
    pcPanel.parse({ v: 1, ts: new Date(0).toISOString(), id: 'a', panel: x!.panel, parts: x!.parts });
    expect(x!.parts.map((p) => p.say).join(' ').length).toBeLessThan(200);
    return x!.parts.map((p) => [p.say, ...(p.lit ? [p.lit] : [])]);
  };
  const dry = { ...weather, code: 1, rainPct: 5, hours: [{ at: at('16:00'), pct: 5 }] };

  it('the day: how many, the next one, then the rain, else the nearest deadline', () => {
    const events = [event('Họp', at('09:00')), event('Họp nhóm', at('15:30')), event('Ăn tối', at('19:00'))];
    const deadlines = [{ id: 1, title: 'Báo cáo', day: '2026-12-29', reminders: [], plan: [] }];
    const todo = [{ id: 1, text: 'giặt đồ' }];
    expect(gist(dayPanel(day({ events, deadlines, todo, weather }), 'vi'))).toEqual([['Hôm nay còn 3 việc, tiếp theo là Họp nhóm lúc 15:30.', [1]], ['Khoảng 15:00 dễ mưa ạ.', ['rain']]]);
    expect(gist(dayPanel(day({ events, deadlines, todo, weather: dry }), 'vi'))[1]).toEqual(['Hạn gần nhất là Báo cáo, ngày mai.', [3]]);
    expect(gist(dayPanel(day({ events: [event('Họp', at('14:00'), at('15:00'))] }), 'vi'))).toEqual([['Hôm nay có 1 việc, giờ đang là Họp.', [0]]]);
    expect(gist(dayPanel(day({ todo }), 'vi'))).toEqual([['Hôm nay có 1 việc, không việc nào có giờ.']]);
    expect(gist(dayPanel(day({ events: [events[0]!] }), 'vi'))).toEqual([['Hôm nay không còn việc gì ạ.']]);
    expect(gist(dayPanel(day({ weather: dry }), 'vi'))).toEqual([['Hôm nay không có việc gì ạ.']]);
    // rain after midnight is not today's; a long name is cut
    expect(gist(dayPanel(day({ events: [event('x '.repeat(200), at('15:30'))], weather: { ...weather, hours: [{ at: at('05:00', '2026-12-29'), pct: 80 }] } }), 'vi'))).toHaveLength(1);
  });

  it('the weather: now, then the rain or that it stays dry', () => {
    expect(gist(weatherPanel(weather, at('14:50'), 'vi'))).toEqual([['Trời 19 độ, mưa.', ['weather']], ['Khoảng 15:00 dễ mưa ạ.', ['rain']]]);
    const rain = (w: object, now = at('14:50')) => gist(weatherPanel({ ...weather, ...w }, now, 'vi'))[1];
    expect(rain({}, at('15:20'))).toEqual(['Giờ này đang dễ mưa ạ.', ['rain']]);
    expect(rain({ hours: [{ at: at('05:00', '2026-12-29'), pct: 80 }] })).toEqual(['Khoảng 04:00 ngày mai dễ mưa ạ.', ['rain']]);
    expect(rain(dry)).toEqual(['Hôm nay khó mưa ạ.']);
    expect(rain({ hours: [] })).toEqual(['Khả năng mưa 70%.']);
    expect(rain({ hours: [{ at: at('16:00'), pct: 5 }] })).toBeUndefined(); // it rained before
  });

  it('gauges: only what needs attention, the worst first', () => {
    const pc = (cpu_pct: number, mem_pct: number, usedPct = 40, battery_pct = 80) => gist(pcGauges({ system: { cpu_pct, mem_pct, uptime_h: 3, battery_pct } }, { drive: 'C:', freeGb: 11.6, usedPct }, 'vi'));
    expect(pc(20, 50)).toEqual([['Máy ổn ạ.']]);
    expect(pc(64, 50, 96)).toEqual([['Ổ C chỉ còn 12 GB trống.', [3]], ['CPU đang hơi cao, 64%.', [0]]]);
    expect(pc(88, 92, 96, 12)).toEqual([['CPU đang rất cao, 88%.', [0]], ['RAM, Ổ C, Pin cũng cần để ý ạ.', [1, 3, 2]]]);
    const disk = (health: 'warning' | 'unknown') => gist(pcGauges({ disks: [{ drive: 'E:', label: '', kind: 'fixed', total_gb: 100, free_gb: 5, health }] }, null, 'vi'));
    expect(disk('warning')).toEqual([['Ổ E có dấu hiệu hỏng, sếp nên sao lưu sớm.', [0]]]);
    expect(disk('unknown')).toEqual([['Ổ E chỉ còn 5 GB trống.', [0]]]);

    const reg = new Registry();
    const state = (room: string, id: string, body: object) => reg.apply(`vega/${room}/${id}/state`, JSON.stringify({ v: 1, ts: new Date(0).toISOString(), ...body }), 0);
    state('bedroom', 'climate', { temp_c: 26.14, humidity: 60 });
    state('bedroom', 'air', { co2_ppm: 700 });
    expect(gist(homeGauges(reg, 'vi'))).toEqual([['Trong nhà ổn ạ, 26 độ.', [0]]]);
    state('kitchen', 'climate', { temp_c: 28 });
    expect(gist(homeGauges(reg, 'vi'))).toEqual([['Trong nhà ổn ạ.']]);
    state('bedroom', 'air', { co2_ppm: 1600 });
    expect(gist(homeGauges(reg, 'vi'))).toEqual([['CO₂ phòng ngủ đang cao, 1600 ppm, sếp mở cửa cho thoáng nhé.', [2]]]);
  });

  it('a list: one or two by name, more only by how many', () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, text: `món ${i}` }));
    expect(gist(listPanel('shop', items(2), 'vi'))).toEqual([['Cần mua món 0, món 1 ạ.', [0, 1]]]);
    expect(gist(listPanel('todo', items(30), 'vi'))).toEqual([['Còn 30 việc cần làm, sếp xem trên bảng nhé.']]);
  });

  it('is read at the PC once its panel went there, before the answer, which keeps the whole of it', async () => {
    const h = home();
    const order: string[] = [];
    const { pcPanel: put, result } = h.bus;
    h.bus.pcPanel = (...a) => (order.push('panel'), put(...a));
    h.bus.result = (...a) => (order.push('answer'), result(...a));
    h.assistant.weather = weather;
    for (const s of ['sữa', 'trứng', 'gạo']) h.store.addListItem('shop', s, h.now());
    h.pcq.reply = (w) => (w === 'system' ? { ok: true, system: { cpu_pct: 20, mem_pct: 95, uptime_h: 3 } } : null);
    for (const [ask, gist, all] of [
      ['hôm nay có gì', 'Hôm nay không có việc gì ạ. Khoảng 15:00 dễ mưa ạ.', h.assistant.briefing('vi').speech],
      ['thời tiết', 'Trời 19 độ, mưa. Khoảng 15:00 dễ mưa ạ.', h.assistant.weatherSentence('vi')],
      ['danh sách mua sắm', 'Có 3 món cần mua, sếp xem trên bảng nhé.', expect.stringMatching(/sữa.*trứng.*gạo/)],
      ['máy thế nào', 'RAM đang rất cao, 95%.', expect.stringMatching(/CPU 20%, RAM 95%/)],
    ] as const) {
      expect(await h.say(ask, { via: 'voice' }), ask).toEqual(all);
      const [r, p] = [h.results.at(-1)!, h.panels.at(-1)!];
      expect(r, ask).toMatchObject({ text: all, speak: gist });
      expect(p.id).toBe(r.id);
      expect(p.parts!.map((x) => x.say).join(' ')).toBe(r.speak);
      expect(order.splice(0)).toEqual(['panel', 'answer']);
    }
    // nothing wrong: one sentence, no board over the owner's work (2027-01-01)
    h.pcq.reply = (w) => (w === 'system' ? { ok: true, system: { cpu_pct: 20, mem_pct: 50, uptime_h: 3 } } : null);
    for (const [ask, gist] of [['nhà thế nào', 'Trong nhà ổn ạ.'], ['máy thế nào', 'Máy ổn ạ.']] as const) {
      await h.say(ask, { via: 'voice' });
      expect(h.results.at(-1)!.speak, ask).toBe(gist);
      expect(order.splice(0), ask).toEqual(['answer']);
    }
  });

  it('the first greeting of the morning has it too; a later one only greets', async () => {
    const h = home();
    await h.pass(at('08:00', '2026-12-29') - at('14:50'));
    h.store.addListItem('todo', 'giặt đồ', h.now());
    h.store.addDeadline('Báo cáo', '2026-12-30', [], h.now());
    await h.say('chào buổi sáng', { via: 'voice' });
    expect(h.results.at(-1)!.speak).toBe('Chào buổi sáng sếp, hôm nay có 1 việc, không việc nào có giờ. Hạn gần nhất là Báo cáo, ngày mai.');
    await h.say('chào buổi sáng', { via: 'voice' });
    expect(h.results.at(-1)).not.toHaveProperty('speak');
  });

  it('nothing is cut short where the panel is not seen: typed on another screen, no panel sent, two questions at once', async () => {
    const speaks = async (h: ReturnType<typeof home>, text: string, cmd = {}) => {
      h.assistant.weather = weather;
      h.store.addListItem('shop', 'sữa', h.now());
      await h.say(text, cmd);
      return [h.results.at(-1)!.speak, h.panels.at(-1)?.parts];
    };
    const voice = { via: 'voice' };
    expect(await speaks(home(), 'thời tiết')).toEqual([undefined, undefined]);
    expect(await speaks(home({ online: false }), 'thời tiết', voice)).toEqual([undefined, undefined]);
    expect(await speaks(home({ contract: 33 }), 'thời tiết', voice)).toEqual([undefined, undefined]);
    const playing = home();
    playing.pc(true, { game: true });
    expect(await speaks(playing, 'danh sách mua sắm', voice)).toEqual([undefined, undefined]);
  });

  it('D7: the panel does not wait for what the AI writes, which stays the answer', async () => {
    const seen: number[] = [];
    const model = script([{ name: 'weather', args: {} }]);
    const h: ReturnType<typeof home> = home({ chat: (...a) => (seen.push(h.panels.length), model(...a)) });
    h.assistant.weather = weather;
    await h.say('chiều nay ra ngoài thì nên mặc gì nhỉ', { via: 'voice' });
    expect(seen).toEqual([0, 1]);
    expect(h.results.at(-1)).toMatchObject({ text: 'done' });
    expect(h.results.at(-1)).not.toHaveProperty('speak');
    expect(h.panels[0]).not.toHaveProperty('parts');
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
    expect(await h.say('huỷ hẹn giờ')).toBe('Em bỏ lời nhắc rồi ạ: Hết giờ (10 phút) (#1).');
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
    expect(await press('Hủy hẹn giờ 3')).toBe('Em bỏ lời nhắc rồi ạ: Hết giờ (5 phút) (#3).');
    expect(h.sent().at(-1)).toEqual({ kind: 'timers', items: [] });
    expect(h.llm.calls).toBe(0);
  });

  it('P4: "nhắc lại lời nhắc <số>" from the waiting panel still works after a restart, without its words', async () => {
    const h = home();
    const press = (id: number) => h.say(`Nhắc lại lời nhắc ${id} sau 10 phút`, { via: 'voice' });
    h.store.addReminder(at('14:55'), 'gọi mẹ', h.now());
    h.store.addReminder(at('14:55'), 'uống thuốc', h.now(), true);
    await h.pass(5 * MIN);
    h.restart();
    expect(await press(1)).toBe('Dạ, 15:05 em nhắc lại ạ.');
    expect(await press(1)).toBe('Lời nhắc này em đã hẹn lúc 15:05 rồi ạ.'); // pressed twice
    expect(await press(2)).toBe('Dạ, 15:05 em nhắc lại ạ.'); // a daily one keeps its own time
    expect(h.store.pendingReminders().filter((r) => r.text === 'uống thuốc').map((r) => r.at)).toEqual([at('15:05'), at('14:55', '2026-12-29')]);
    expect(await press(9)).toBe('Không có lời nhắc nào để hoãn.');
    expect(h.store.pendingReminders().map((r) => [r.id, r.at])).toContainEqual([1, at('15:05')]);
    h.sent();
    await h.pass(10 * MIN);
    expect(h.sent()).toMatchObject([{ kind: 'remind', id: 1, text: 'gọi mẹ', at: '15:05' }, { kind: 'remind', id: 3, text: 'uống thuốc' }]);
    expect(await press(3)).toBe('Dạ, 15:15 em nhắc lại ạ.'); // the one shown last, by its number
    expect(await h.say('nhắc lại sau 10 phút')).toBe('Không có lời nhắc nào để hoãn.');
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
