/**
 * Brief 0053: the panels pc-agent shows over the programs (`vega/system/pc_panel`, contract v34). Pure functions, from what the
 * brain already knows to a panel, and the short sentences that go with them. All local: no AI, and no text of a panel is logged.
 */
import type { PcPanelBody, PcQueryResult } from '@vega/contract';
import { L } from './assistant';
import type { Lang } from './assistant';
import type { CalEvent } from './google';
import { CO2_HIGH } from './mood';
import { METRICS, roomLabel } from './registry';
import type { Metric, Registry } from './registry';
import { dayOf } from './store';
import type { ClassRow, Deadline, ListItem, ListName, Reminder, TimerRow } from './store';
import { clip, fold, spokenNumbers, stripWake } from './text';
import { atDay } from './study';
import type { Weather } from './weather';

/** The first contract with panels: an older pc-agent does not read the topic. */
export const PANEL_CONTRACT = 34;

type Panel<K extends PcPanelBody['kind']> = Extract<PcPanelBody, { kind: K }>;
type Gauge = Panel<'gauges'>['items'][number];
type DayItem = Panel<'day'>['items'][number];

const MIN = 60_000;
const DAY_ITEMS = 8;
const LIST_ITEMS = 12;
const DEADLINES = 3;
/** The same chance of rain from which the spoken answer mentions it. */
const RAIN_PCT = 30;
const AHEAD_MS = 24 * 3_600_000;
const line = (s: string) => clip(s, 200) || '…';
const hhmm = (ms: number) => new Date(ms).toTimeString().slice(0, 5);

/** `rain`: the hours of the next 24 in which rain is likely, each by when it begins. */
const sky = (w: Weather, now: number): Panel<'weather'>['weather'] => {
  const rain = w.hours
    .filter((h) => h.at > now && h.at <= now + AHEAD_MS && h.pct >= RAIN_PCT)
    .slice(0, 12)
    .map((h) => ({ at: hhmm(h.at - 60 * MIN), pct: Math.min(100, Math.round(h.pct)) }));
  return { now: Math.round(w.tempC), min: Math.round(w.minC), max: Math.round(w.maxC), code: w.code, ...(rain.length && { rain }) };
};

export const weatherPanel = (w: Weather | null, now: number, lang: Lang): Panel<'weather'> | null => w && { kind: 'weather', title: L(lang, 'Thời tiết', 'Weather'), weather: sky(w, now) };

export interface DayData {
  now: number;
  classes: (ClassRow & { off?: boolean })[];
  events: CalEvent[];
  /** Of the next days, as in the spoken briefing. */
  deadlines: Deadline[];
  /** Those waiting; `timers` (they have their own rings) are left out. */
  reminders: Reminder[];
  timers: number[];
  todo: ListItem[];
  weather: Weather | null;
}

/** Today in time order, then what has no hour: deadlines, all-day events, tasks. On a full day what is over goes first; the deadlines always stay. */
export function dayPanel(d: DayData, lang: Lang): Panel<'day'> | null {
  const { now } = d;
  const today = (ms: number) => ms >= atDay(now) && ms < atDay(now, 1);
  // a deadline's own reminders would say it twice
  const said = new Set([...d.timers, ...d.deadlines.flatMap((x) => x.reminders)]);
  const timed = [
    ...d.classes.filter((k) => !k.off).map((k) => ({ ms: atDay(now) + k.start * MIN, end: atDay(now) + k.end * MIN, what: 'class' as const, text: `${k.subject}${k.room ? L(lang, `, phòng ${k.room}`, `, room ${k.room}`) : ''}` })),
    ...d.events.filter((e) => !e.allDay && today(e.start)).map((e) => ({ ms: e.start, end: e.end, what: 'event' as const, text: `${e.title}${e.location ? `, ${e.location}` : ''}` })),
    ...d.reminders.filter((r) => today(r.at) && !said.has(r.id)).map((r) => ({ ms: r.at, end: r.at, what: 'reminder' as const, text: r.text })),
  ].sort((a, b) => a.ms - b.ms);
  const when = (day: string) => (day === dayOf(now) ? L(lang, 'hôm nay', 'today') : day === dayOf(atDay(now, 1)) ? L(lang, 'ngày mai', 'tomorrow') : `${Number(day.slice(8))}/${Number(day.slice(5, 7))}`);
  const due: DayItem[] = d.deadlines.slice(0, DEADLINES).map((x) => ({ what: 'deadline', text: line(`${clip(x.title, 160)}, ${L(lang, 'hạn', 'due')} ${when(x.day)}`) }));
  const room = DAY_ITEMS - due.length;
  const left = timed.filter((x) => x.end >= now).slice(0, room);
  const over = timed.filter((x) => x.end < now);
  const shown = [...over.slice(Math.max(0, over.length - (room - left.length))), ...left];
  const rest: DayItem[] = [
    ...d.events.filter((e) => e.allDay && today(e.start)).map((e) => ({ what: 'event' as const, text: line(e.title) })),
    ...d.todo.map((t) => ({ what: 'task' as const, text: line(t.text) })),
  ];
  const items = [...shown.map((x): DayItem => ({ what: x.what, text: line(x.text), at: hhmm(x.ms) })), ...due, ...rest].slice(0, DAY_ITEMS);
  if (!items.length && !d.weather) return null;
  const date = new Date(now).toLocaleDateString(L(lang, 'vi-VN', 'en-GB'), { weekday: 'long' });
  return { kind: 'day', title: `${L(lang, 'Hôm nay', 'Today')}, ${date} ${new Date(now).getDate()}/${new Date(now).getMonth() + 1}`, items, ...(d.weather && { weather: sky(d.weather, now) }) };
}

/** "Hết giờ: luộc trứng" -> "luộc trứng", "Hết giờ (10 phút)" -> "10 phút" (remind.ts `parseTimer` writes them). */
const timerName = (text: string) => text.replace(/^(?:Hết giờ|Time's up)(?:: (.+)| \((.+)\))$/, (_, name?: string, long?: string) => name ?? long!);

/** Every countdown still running, soonest first; empty: none left. */
export const timersPanel = (rows: TimerRow[]): Panel<'timers'> => ({
  kind: 'timers',
  items: rows.slice(0, 3).map((r) => ({ id: r.id, text: line(timerName(r.text)), start: new Date(r.created).toISOString(), end: new Date(r.at).toISOString() })),
});

export const remindPanel = (r: Reminder): Panel<'remind'> => ({ kind: 'remind', id: r.id, text: line(r.text), at: hhmm(r.at) });

const over = (v: number, warn: number, bad: number): Gauge['level'] => (v >= bad ? 'bad' : v >= warn ? 'warn' : 'ok');

type Data = Pick<PcQueryResult, 'system' | 'disks'>;
type Disk = { drive: string; freeGb: number; usedPct: number; health?: string };
const driveGauge = (d: Disk, lang: Lang): Gauge => ({
  label: L(lang, `Ổ ${d.drive[0]}`, `Drive ${d.drive[0]}`),
  value: Math.round(d.freeGb),
  unit: L(lang, 'GB trống', 'GB free'),
  pct: d.usedPct,
  level: d.health === 'bad' ? 'bad' : d.health === 'warning' ? 'warn' : over(d.usedPct, 90, 95),
});
/** The PC as it just answered; `fullest`: its fullest drive, asked every 30 minutes (pcwatch.ts). The limits are those of `systemText`. */
export function pcGauges(r: Data, fullest: Disk | null, lang: Lang, drive?: string): Panel<'gauges'> | null {
  const items: Gauge[] = [];
  const s = r.system;
  if (s) {
    items.push({ label: 'CPU', value: Math.round(s.cpu_pct), unit: '%', pct: s.cpu_pct, level: over(s.cpu_pct, 60, 85) });
    items.push({ label: 'RAM', value: Math.round(s.mem_pct), unit: '%', pct: s.mem_pct, level: over(s.mem_pct, 80, 90) });
    if (s.battery_pct !== undefined) items.push({ label: L(lang, 'Pin', 'Battery'), value: Math.round(s.battery_pct), unit: '%', pct: s.battery_pct, level: s.battery_pct < 20 && !s.plugged ? 'warn' : 'ok' });
    if (fullest) items.push(driveGauge(fullest, lang));
  }
  for (const d of r.disks ?? [])
    if (d.total_gb > 0 && (!drive || d.drive === `${drive}:`)) items.push(driveGauge({ drive: d.drive, freeGb: d.free_gb, usedPct: Math.min(100, Math.max(0, Math.round((1 - d.free_gb / d.total_gb) * 100))), health: d.health }, lang));
  return items.length ? { kind: 'gauges', title: L(lang, 'Máy tính', 'PC'), items: items.slice(0, 8) } : null;
}

const NAME: Record<Metric, [string, string]> = { temp: ['Nhiệt độ', 'Temperature'], humidity: ['Độ ẩm', 'Humidity'], co2: ['CO₂', 'CO₂'] };
const UNIT: Record<Metric, string> = { temp: '°C', humidity: '%', co2: 'ppm' };
/** What the sensors at home report now, one of each kind in a room; one that is offline is left out, never its last value. */
const readings = (reg: Registry) =>
  reg.rooms().flatMap((room) =>
    METRICS.flatMap((metric) => {
      const d = reg.sensors(metric, room).find((x) => x.online);
      return d ? [{ metric, room: roomLabel(reg, room), value: reg.reading(d, metric)! }] : [];
    }),
  );

export function homeGauges(reg: Registry, lang: Lang): Panel<'gauges'> | null {
  const all = readings(reg);
  const one = new Set(all.map((x) => x.room)).size === 1;
  const items = all.slice(0, 8).map(({ metric, room, value }): Gauge => ({
    label: clip(one ? L(lang, ...NAME[metric]) : `${L(lang, ...NAME[metric])} ${room}`, 24),
    value: metric === 'temp' ? Math.round(value * 10) / 10 : Math.round(value),
    unit: UNIT[metric],
    ...(metric === 'humidity' && { pct: Math.min(100, Math.max(0, value)) }),
    level: metric === 'co2' ? over(value, CO2_HIGH, 1500) : 'ok',
  }));
  return items.length ? { kind: 'gauges', title: one ? all[0]!.room : L(lang, 'Nhà', 'Home'), items } : null;
}

/** "Phòng khách 26,1 độ, độ ẩm 60%, CO₂ 800 ppm.": the answer to "nhà thế nào", from the same readings. */
export function homeText(reg: Registry, lang: Lang): string {
  const all = readings(reg);
  if (!all.length) return L(lang, 'Trong nhà chưa có cảm biến nào đang báo số ạ.', 'No sensor at home is reporting right now.');
  const say = ({ metric, value }: (typeof all)[number]) =>
    metric === 'temp' ? L(lang, `${value.toFixed(1).replace('.', ',')} độ`, `${value.toFixed(1)}°C`) : metric === 'humidity' ? L(lang, `độ ẩm ${Math.round(value)}%`, `humidity ${Math.round(value)}%`) : `CO₂ ${Math.round(value)} ppm`;
  const rooms = [...new Set(all.map((x) => x.room))];
  return clip(rooms.map((r) => `${r} ${all.filter((x) => x.room === r).map(say).join(', ')}.`).join(' '), 480);
}

export const listPanel = (list: ListName, items: ListItem[], lang: Lang): Panel<'list'> | null =>
  items.length ? { kind: 'list', title: list === 'shop' ? L(lang, 'Danh sách mua sắm', 'Shopping list') : L(lang, 'Việc cần làm', 'To do'), items: items.slice(0, LIST_ITEMS).map((i) => ({ text: line(i.text), done: false })) } : null;

// --- the sentences: only when they are the whole of what was said, so no longer sentence changes its meaning ---

export type PanelAsk = { ask: 'day' | 'weather' | 'pc' | 'home' | 'close' | 'music' } | { ask: 'done'; id?: number } | { ask: 'snooze'; minutes: number } | { ask: 'stop_timer'; all: boolean };

const END = String.raw`(?: (?:roi|nhe|nha|a|nhi|di|vay|em|the|luon))*$`;
const HOW = String.raw`(?: (?:hom nay|bay gio|dang|dao nay))*(?: (?:the nao|ra sao|sao|co on khong|on khong|on chu))`;
const whole = (s: string) => new RegExp(`^(?:em oi )?(?:${s})${END}`);
const DAY = whole(String.raw`(?:hom nay (?:toi |minh |anh |em )?co (?:nhung )?(?:viec )?gi(?: khong)?|what do i have today|what s my day like)`);
const WEATHER = whole(String.raw`(?:(?:thoi tiet|troi) hom nay|hom nay (?:thoi tiet|troi)|thoi tiet)(?: (?:the nao|ra sao))|hom nay (?:troi )?co mua khong`);
const PC = whole(String.raw`(?:cai )?(?:may tinh|may|pc)(?: cua (?:toi|minh|anh|em))?${HOW}`);
const HOME = whole(String.raw`(?:trong |can )?nha(?: cua| minh)?${HOW}`);
const DONE = whole(String.raw`(?:(?:ok|da|vang|uh?) )?(?:(?:toi|minh|anh|em) )?(?:da )?(?:lam )?xong(?: loi nhac(?: so)? (\d{1,6}))?|done`);
const CLOSE = whole(String.raw`(?:tat|dong|an|cat) (?:cai |het )?bang(?: (?:nay|do))?|(?:close|hide) (?:the |this )?panel`);
const MUSIC = whole(String.raw`(?:mo|bat|hien|xem|tat|dong|an) (?:cai )?the nhac(?: len| nay)?`);
const STOP = whole(String.raw`(?:tat|huy|dung|xoa|bo) (het |tat ca )?(?:cai |cac )?hen gio(?: (?:nay|do))?|(?:cancel|stop) (?:the |my )?timer`);
const AMOUNT = String.raw`(\d{1,4}) (phut|tieng|gio)`;
const AGAIN = whole(String.raw`(?:(?:nhac|bao) lai(?: (?:toi|minh|anh|em))?(?: sau)? ${AMOUNT}(?: nua)?|${AMOUNT} nua (?:nhac|bao) lai(?: (?:toi|minh|anh|em))?|hoan (?:lai |them )?${AMOUNT})`);

/** A sentence that asks for a panel or answers one, or null. */
export function panelAsk(text: string): PanelAsk | null {
  const raw = spokenNumbers(stripWake(text).toLowerCase());
  const f = fold(raw);
  if (DAY.test(f)) return { ask: 'day' };
  if (WEATHER.test(f)) return { ask: 'weather' };
  // "mây thế nào" and "nhạ thế nào" fold to the same letters
  if (PC.test(f) && /(?<!\p{L})(?:máy|may|pc)(?!\p{L})/u.test(raw)) return { ask: 'pc' };
  if (HOME.test(f) && /(?<!\p{L})(?:nhà|nha)(?!\p{L})/u.test(raw)) return { ask: 'home' };
  const done = DONE.exec(f);
  if (done) return { ask: 'done', ...(done[1] && { id: Number(done[1]) }) };
  if (CLOSE.test(f)) return { ask: 'close' };
  if (MUSIC.test(f)) return { ask: 'music' };
  const stop = STOP.exec(f);
  if (stop) return { ask: 'stop_timer', all: !!stop[1] };
  const m = AGAIN.exec(f);
  if (!m) return null;
  const [n, unit] = m.slice(1).filter((x) => x !== undefined);
  const minutes = Number(n) * (unit === 'phut' ? 1 : 60);
  return minutes >= 1 && minutes <= 24 * 60 ? { ask: 'snooze', minutes } : null;
}
