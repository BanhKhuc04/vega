/**
 * Brief 0053: the panels pc-agent shows over the programs (`vega/system/pc_panel`, contract v34). Pure functions, from what the
 * brain already knows to a panel, and the short sentences that go with them. All local: no AI, and no text of a panel is logged.
 */
import type { PanelPart, PcPanelBody, PcQueryResult } from '@vega/contract';
import { L } from './assistant';
import type { Lang } from './assistant';
import type { CalEvent } from './google';
import { CO2_HIGH } from './mood';
import { METRICS, cap, roomLabel } from './registry';
import type { Metric, Registry } from './registry';
import { dayOf } from './store';
import type { ClassRow, Deadline, ListItem, ListName, Reminder, Store, TimerRow } from './store';
import { clip, fold, spokenNumbers, stripWake } from './text';
import { atDay, classesOn, dayName, mondayOf, toMs, vnd } from './study';
import type { StudyCall } from './study';
import { weatherText } from './weather';
import type { Weather } from './weather';

/** The first contract with panels: an older pc-agent does not read the topic. */
export const PANEL_CONTRACT = 34;
/** The first one with the later panels. */
const SINCE: Partial<Record<PcPanelBody['kind'], number>> = { week: 38, due: 38, spend: 38, rows: 38, fact: 38 };
export const knowsPanel = (contract: number, kind: PcPanelBody['kind']): boolean => contract >= (SINCE[kind] ?? PANEL_CONTRACT);

type Panel<K extends PcPanelBody['kind']> = Extract<PcPanelBody, { kind: K }>;
/** A panel and what VEGAS says of it instead of the whole answer: the gist, at most two short sentences, never the list. */
export interface Shown<P extends PcPanelBody = PcPanelBody> {
  panel: P;
  parts: PanelPart[];
}
type Lit = NonNullable<PanelPart['lit']>;
const part = (say: string, ...lit: Lit): PanelPart => ({ say, ...(lit.length && { lit }) });
type Gauge = Panel<'gauges'>['items'][number];
type DayItem = Panel<'day'>['items'][number];

const MIN = 60_000;
const DAY_ITEMS = 8;
const GAUGES = 8;
const LIST_ITEMS = 12;
const DEADLINES = 3;
/** The same chance of rain from which the spoken answer mentions it. */
const RAIN_PCT = 30;
const AHEAD_MS = 24 * 3_600_000;
/** A name in a sentence that is read aloud. */
const SAID = 60;
const line = (s: string) => clip(s, 200) || '…';
const hhmm = (ms: number) => new Date(ms).toTimeString().slice(0, 5);

/** The hours of the next 24 in which rain is likely, each by the hour it begins. */
const rainy = (w: Weather, now: number) => w.hours.filter((h) => h.at > now && h.at <= now + AHEAD_MS && h.pct >= RAIN_PCT).map((h) => ({ from: h.at - 60 * MIN, pct: h.pct }));
const sky = (w: Weather, now: number): Panel<'weather'>['weather'] => {
  const rain = rainy(w, now).slice(0, 12).map((h) => ({ at: hhmm(h.from), pct: Math.min(100, Math.round(h.pct)) }));
  return { now: Math.round(w.tempC), min: Math.round(w.minC), max: Math.round(w.maxC), code: w.code, ...(rain.length && { rain }) };
};

/** When it may rain first; null when no hour says so. `until`: rain after that is not worth a word. */
function rainPart(w: Weather, now: number, lang: Lang, until = Infinity): PanelPart | null {
  const first = rainy(w, now)[0];
  if (!first || first.from >= until) return null;
  if (first.from <= now) return part(L(lang, 'Giờ này đang dễ mưa ạ.', 'Rain is likely right now.'), 'rain');
  const day = first.from < atDay(now, 1) ? '' : L(lang, ' ngày mai', ' tomorrow');
  return part(L(lang, `Khoảng ${hhmm(first.from)}${day} dễ mưa ạ.`, `Rain is likely around ${hhmm(first.from)}${day}.`), 'rain');
}

export function weatherPanel(w: Weather | null, now: number, lang: Lang): Shown<Panel<'weather'>> | null {
  if (!w) return null;
  // no forecast by the hour: the day's chance; a dry one is said, as "có mưa không" asks for it
  const rain = rainPart(w, now, lang) ?? (w.rainPct >= RAIN_PCT ? (w.hours.length ? null : part(L(lang, `Khả năng mưa ${Math.round(w.rainPct)}%.`, `${Math.round(w.rainPct)}% chance of rain.`))) : w.code < 51 ? part(L(lang, 'Hôm nay khó mưa ạ.', 'Rain is unlikely today.')) : null);
  return {
    panel: { kind: 'weather', title: L(lang, 'Thời tiết', 'Weather'), weather: sky(w, now) },
    parts: [part(L(lang, `Trời ${Math.round(w.tempC)} độ, ${weatherText(w.code, 'vi')}.`, `${Math.round(w.tempC)}°C, ${weatherText(w.code, 'en')}.`), 'weather'), ...(rain ? [rain] : [])],
  };
}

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
export function dayPanel(d: DayData, lang: Lang): Shown<Panel<'day'>> | null {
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
  const ahead = timed.filter((x) => x.end >= now);
  const left = ahead.slice(0, room);
  const over = timed.filter((x) => x.end < now);
  const shown = [...over.slice(Math.max(0, over.length - (room - left.length))), ...left];
  const rest: DayItem[] = [
    ...d.events.filter((e) => e.allDay && today(e.start)).map((e) => ({ what: 'event' as const, text: line(e.title) })),
    ...d.todo.map((t) => ({ what: 'task' as const, text: line(t.text) })),
  ];
  const items = [...shown.map((x): DayItem => ({ what: x.what, text: line(x.text), at: hhmm(x.ms) })), ...due, ...rest].slice(0, DAY_ITEMS);
  if (!items.length && !d.weather) return null;
  const date = new Date(now).toLocaleDateString(L(lang, 'vi-VN', 'en-GB'), { weekday: 'long' });
  const parts = [dayGist(ahead.length + rest.length + d.deadlines.filter((x) => x.day === dayOf(now)).length)];
  const soon = d.deadlines[0];
  const second = (d.weather && rainPart(d.weather, now, lang, atDay(now, 1))) ?? (soon ? part(L(lang, `Hạn gần nhất là ${clip(soon.title, SAID)}, ${when(soon.day)}.`, `Next deadline: ${clip(soon.title, SAID)}, ${when(soon.day)}.`), shown.length) : null);
  if (second) parts.push(second);
  return { panel: { kind: 'day', title: `${L(lang, 'Hôm nay', 'Today')}, ${date} ${new Date(now).getDate()}/${new Date(now).getMonth() + 1}`, items, ...(d.weather && { weather: sky(d.weather, now) }) }, parts };

  /** How many are left today and the next one, or the one going on. */
  function dayGist(n: number): PanelPart {
    const still = over.length ? 'còn' : 'có';
    if (!n) return part(L(lang, `Hôm nay không ${still} việc gì ạ.`, 'Nothing left for today.'));
    const next = left.find((x) => x.ms > now) ?? left[0];
    const count = L(lang, `Hôm nay ${still} ${n} việc`, `${n} thing${n === 1 ? '' : 's'} ${over.length ? 'left ' : ''}today`);
    if (!next) return part(L(lang, `${count}, không việc nào có giờ.`, `${count}, none at a set time.`));
    const name = clip(next.text, SAID);
    return part(`${count}, ${next.ms > now ? L(lang, `tiếp theo là ${name} lúc ${hhmm(next.ms)}`, `next is ${name} at ${hhmm(next.ms)}`) : L(lang, `giờ đang là ${name}`, `now it is ${name}`)}.`, shown.indexOf(next));
  }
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
/** A gauge, and what is said of it when it is not fine. */
type Read = { gauge: Gauge; say: string };
/** Only what needs attention, the worst first; `fine` when nothing does. */
function gist(all: Read[], fine: PanelPart, lang: Lang): PanelPart[] {
  const bad = all.flatMap((x, i) => (x.gauge.level === 'ok' ? [] : [{ ...x, i }])).sort((a, b) => Number(b.gauge.level === 'bad') - Number(a.gauge.level === 'bad'));
  const [first, second, ...more] = bad.map((x) => part(x.say, ...(x.i < GAUGES ? [x.i] : [])));
  if (!first) return [fine];
  if (!more.length) return second ? [first, second] : [first];
  const others = bad.slice(1);
  const names = others.map((x) => x.gauge.label).join(', ');
  return [first, part(clip(L(lang, `${names} cũng cần để ý ạ`, `${names} need a look too`), 160) + '.', ...others.map((x) => x.i).filter((i) => i < GAUGES))];
}
type Disk = { drive: string; freeGb: number; usedPct: number; health?: string };
const driveGauge = (d: Disk, lang: Lang): Read => ({
  say:
    d.health === 'bad' || d.health === 'warning'
      ? L(lang, `Ổ ${d.drive[0]} có dấu hiệu hỏng, sếp nên sao lưu sớm.`, `Drive ${d.drive[0]} shows signs of failing: back it up soon.`)
      : L(lang, `Ổ ${d.drive[0]} chỉ còn ${Math.round(d.freeGb)} GB trống.`, `Drive ${d.drive[0]} has only ${Math.round(d.freeGb)} GB free.`),
  gauge: {
    label: L(lang, `Ổ ${d.drive[0]}`, `Drive ${d.drive[0]}`),
    value: Math.round(d.freeGb),
    unit: L(lang, 'GB trống', 'GB free'),
    pct: d.usedPct,
    level: d.health === 'bad' ? 'bad' : d.health === 'warning' ? 'warn' : over(d.usedPct, 90, 95),
  },
});
/** The PC as it just answered; `fullest`: its fullest drive, asked every 30 minutes (pcwatch.ts). The limits are those of `systemText`. */
export function pcGauges(r: Data, fullest: Disk | null, lang: Lang, drive?: string): Shown<Panel<'gauges'>> | null {
  const items: Read[] = [];
  const s = r.system;
  if (s) {
    const load = (label: string, v: number, warn: number, bad: number): Read => ({
      gauge: { label, value: Math.round(v), unit: '%', pct: v, level: over(v, warn, bad) },
      say: v >= bad ? L(lang, `${label} đang rất cao, ${Math.round(v)}%.`, `${label} is very high, ${Math.round(v)}%.`) : L(lang, `${label} đang hơi cao, ${Math.round(v)}%.`, `${label} is rather high, ${Math.round(v)}%.`),
    });
    items.push(load('CPU', s.cpu_pct, 60, 85), load('RAM', s.mem_pct, 80, 90));
    if (s.battery_pct !== undefined) items.push({ gauge: { label: L(lang, 'Pin', 'Battery'), value: Math.round(s.battery_pct), unit: '%', pct: s.battery_pct, level: s.battery_pct < 20 && !s.plugged ? 'warn' : 'ok' }, say: L(lang, `Pin còn ${Math.round(s.battery_pct)}%, sếp cắm sạc nhé.`, `Battery at ${Math.round(s.battery_pct)}%: plug it in.`) });
    if (fullest) items.push(driveGauge(fullest, lang));
  }
  for (const d of r.disks ?? [])
    if (d.total_gb > 0 && (!drive || d.drive === `${drive}:`)) items.push(driveGauge({ drive: d.drive, freeGb: d.free_gb, usedPct: Math.min(100, Math.max(0, Math.round((1 - d.free_gb / d.total_gb) * 100))), health: d.health }, lang));
  return items.length ? { panel: { kind: 'gauges', title: L(lang, 'Máy tính', 'PC'), items: items.slice(0, GAUGES).map((x) => x.gauge) }, parts: gist(items, part(L(lang, 'Máy ổn ạ.', 'The PC is fine.')), lang) } : null;
}

const NAME: Record<Metric, [string, string]> = { temp: ['Nhiệt độ', 'Temperature'], humidity: ['Độ ẩm', 'Humidity'], co2: ['CO₂', 'CO₂'] };
const UNIT: Record<Metric, string> = { temp: '°C', humidity: '%', co2: 'ppm' };
/** What the sensors at home report now, one of each kind in a room; one that is offline is left out, never its last value. */
const readings = (reg: Registry, lang: Lang) =>
  reg.rooms().flatMap((room) =>
    METRICS.flatMap((metric) => {
      const d = reg.sensors(metric, room).find((x) => x.online);
      return d ? [{ metric, room: roomLabel(reg, room, lang), value: reg.reading(d, metric)! }] : [];
    }),
  );

export function homeGauges(reg: Registry, lang: Lang): Shown<Panel<'gauges'>> | null {
  const all = readings(reg, lang);
  const one = new Set(all.map((x) => x.room)).size === 1;
  const items = all.map(({ metric, room, value }): Read => ({
    say: L(lang, `CO₂ ${one ? 'trong phòng' : room} đang cao, ${Math.round(value)} ppm, sếp mở cửa cho thoáng nhé.`, `CO₂ ${one ? 'in the room' : `in ${room}`} is high, ${Math.round(value)} ppm: open a window.`),
    gauge: {
      label: clip(one ? L(lang, ...NAME[metric]) : `${L(lang, ...NAME[metric])} ${room}`, 24),
      value: metric === 'temp' ? Math.round(value * 10) / 10 : Math.round(value),
      unit: UNIT[metric],
      ...(metric === 'humidity' && { pct: Math.min(100, Math.max(0, value)) }),
      level: metric === 'co2' ? over(value, CO2_HIGH, 1500) : 'ok',
    },
  }));
  // how warm it is has no level: said when there is one number to say
  const [t, another] = all.filter((x) => x.metric === 'temp');
  const fine = t && !another ? part(L(lang, `Trong nhà ổn ạ, ${Math.round(t.value)} độ.`, `All fine at home, ${Math.round(t.value)}°C.`), all.indexOf(t)) : part(L(lang, 'Trong nhà ổn ạ.', 'All fine at home.'));
  return items.length ? { panel: { kind: 'gauges', title: one ? cap(all[0]!.room) : L(lang, 'Nhà', 'Home'), items: items.slice(0, GAUGES).map((x) => x.gauge) }, parts: gist(items, fine, lang) } : null;
}

/** "Phòng khách 26,1 độ, độ ẩm 60%, CO₂ 800 ppm.": the answer to "nhà thế nào", from the same readings. */
export function homeText(reg: Registry, lang: Lang): string {
  const all = readings(reg, lang);
  if (!all.length) return L(lang, 'Trong nhà chưa có cảm biến nào đang báo số ạ.', 'No sensor at home is reporting right now.');
  const say = ({ metric, value }: (typeof all)[number]) =>
    metric === 'temp' ? L(lang, `${value.toFixed(1).replace('.', ',')} độ`, `${value.toFixed(1)}°C`) : metric === 'humidity' ? L(lang, `độ ẩm ${Math.round(value)}%`, `humidity ${Math.round(value)}%`) : `CO₂ ${Math.round(value)} ppm`;
  const rooms = [...new Set(all.map((x) => x.room))];
  return clip(rooms.map((r) => `${cap(r)} ${all.filter((x) => x.room === r).map(say).join(', ')}.`).join(' '), 480);
}

/** One or two are said by name, more only by how many. */
function listGist(list: ListName, items: ListItem[], lang: Lang): PanelPart {
  const n = items.length;
  const names = items.map((i) => clip(i.text, SAID)).join(', ');
  if (n <= 2) return part(list === 'shop' ? L(lang, `Cần mua ${names} ạ.`, `To buy: ${names}.`) : L(lang, `Còn ${n} việc: ${names}.`, `Still to do: ${names}.`), ...items.map((_, i) => i));
  return part(list === 'shop' ? L(lang, `Có ${n} món cần mua, sếp xem trên bảng nhé.`, `${n} things to buy, they are on the panel.`) : L(lang, `Còn ${n} việc cần làm, sếp xem trên bảng nhé.`, `${n} things to do, they are on the panel.`));
}

export const listPanel = (list: ListName, items: ListItem[], lang: Lang): Shown<Panel<'list'>> | null =>
  items.length ? { parts: [listGist(list, items, lang)], panel: { kind: 'list', title: list === 'shop' ? L(lang, 'Danh sách mua sắm', 'Shopping list') : L(lang, 'Việc cần làm', 'To do'), items: items.slice(0, LIST_ITEMS).map((i) => ({ text: line(i.text), done: false })) } } : null;

// --- v38: the week, the deadlines, the money, a list, one fact ---

/** One day that is not today: its classes, events, reminders and deadlines. */
export function otherDay(store: Store, events: CalEvent[], day: string, now: number): Shown<Panel<'day'>> | null {
  const on = (ms: number) => dayOf(ms) === day;
  const classes = classesOn(store, day).filter((k) => !k.off);
  const due = store.deadlines(day, day);
  const own = new Set(due.flatMap((d) => d.reminders));
  const timed = [
    ...classes.map((k) => ({ ms: toMs(day) + k.start * MIN, what: 'class' as const, text: `${k.subject}${k.room ? `, phòng ${k.room}` : ''}` })),
    ...events.filter((e) => !e.allDay && on(e.start)).map((e) => ({ ms: e.start, what: 'event' as const, text: `${e.title}${e.location ? `, ${e.location}` : ''}` })),
    ...store.pendingReminders().filter((r) => on(r.at) && !own.has(r.id)).map((r) => ({ ms: r.at, what: 'reminder' as const, text: r.text })),
  ].sort((a, b) => a.ms - b.ms);
  const items: DayItem[] = [
    ...timed.map((x) => ({ what: x.what, text: line(x.text), at: hhmm(x.ms) })),
    ...due.map((d) => ({ what: 'deadline' as const, text: line(`${d.title}, hạn hôm đó`) })),
    ...events.filter((e) => e.allDay && on(e.start)).map((e) => ({ what: 'event' as const, text: line(e.title) })),
  ].slice(0, DAY_ITEMS);
  if (!items.length) return null;
  const d = new Date(toMs(day));
  const name = dayName(day, now);
  const date = `${d.toLocaleDateString('vi-VN', { weekday: 'long' }).toLowerCase()} ${d.getDate()}/${d.getMonth() + 1}`;
  const first = classes[0];
  return {
    panel: { kind: 'day', title: cap(name === 'mai' ? `ngày mai, ${date}` : date), items },
    parts: [part(first ? `${cap(name)} sếp có ${classes.length} lớp, đầu tiên là ${clip(first.subject, SAID)} lúc ${hhmm(toMs(day) + first.start * MIN)}${first.room ? `, phòng ${first.room}` : ''}.` : `${cap(name)} sếp có ${items.length} việc ạ.`, first ? timed.findIndex((x) => x.what === 'class') : 0)],
  };
}

/** The panel that goes with an answer of study.ts, `text`; null: words are enough. */
export function studyPanel(c: StudyCall, text: string, store: Store, events: CalEvent[], now: number): Shown | null {
  switch (c.do) {
    case 'class_list': {
      if (c.when === 'now' || c.part) return null;
      if (c.when !== 'week') return otherDay(store, events, c.when, now);
      const monday = mondayOf(c.from ? toMs(c.from) : now);
      const days = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ day: dayOf(atDay(monday, i)), classes: classesOn(store, dayOf(atDay(monday, i))) }));
      const held = days.map((d) => d.classes.filter((k) => !k.off).length);
      const n = held.reduce((a, b) => a + b, 0);
      if (!days.some((d) => d.classes.length)) return null;
      const week = monday > mondayOf(now) ? 'Tuần sau' : monday < mondayOf(now) ? 'Tuần trước' : 'Tuần này';
      const most = Math.max(...held);
      const busy = held.filter((x) => x === most).length === 1 && most > 1 ? `, nhiều nhất là ${new Date(toMs(days[held.indexOf(most)]!.day)).toLocaleDateString('vi-VN', { weekday: 'long' }).toLowerCase()}` : '';
      return {
        panel: {
          kind: 'week',
          title: `${week}, ${[0, 6].map((i) => new Date(atDay(monday, i))).map((d) => `${d.getDate()}/${d.getMonth() + 1}`).join(' đến ')}`,
          days: days.map((d) => ({ day: d.day, items: d.classes.slice(0, 8).map((k) => ({ start: k.start, end: k.end, text: line(k.subject), ...(k.room && { room: line(k.room) }), ...(k.off && { off: true as const }) })) })),
        },
        parts: [part(n ? `${week} sếp có ${n} lớp trong ${held.filter(Boolean).length} ngày${busy}.` : `${week} sếp được nghỉ học ạ.`)],
      };
    }
    case 'deadline_list': {
      const all = store.deadlines(c.from, c.to);
      const first = all[0];
      if (!first) return null;
      return {
        panel: { kind: 'due', title: clip(c.label, 200), items: all.slice(0, 8).map((d) => ({ text: line(d.title), day: d.day })) },
        parts: [part(all.length === 1 ? `Sếp có 1 hạn là ${clip(first.title, SAID)}, ${dayName(first.day, now)}.` : `Sếp có ${all.length} hạn, gần nhất là ${clip(first.title, SAID)}, ${dayName(first.day, now)}.`, 0)],
      };
    }
    case 'spend_sum': {
      if (c.category) return null;
      const rows = store.spendByCategory(toMs(c.from), atDay(toMs(c.to), 1)).filter((r) => r.total > 0);
      const total = rows.reduce((a, r) => a + r.total, 0);
      if (!rows[0]) return null;
      return {
        panel: { kind: 'spend', title: clip(c.label, 200), items: rows.slice(0, 8).map((r) => ({ text: cap(r.category), vnd: Math.round(r.total) })) },
        parts: [part(`${c.label} sếp tiêu ${vnd(total)}${rows.length > 1 ? `, nhiều nhất là ${rows[0].category}, ${vnd(rows[0].total)}` : ` cho ${rows[0].category}`}.`, 0)],
      };
    }
    case 'plan_list':
      return rowsPanel('Kế hoạch học', [...text.matchAll(/(?<=: |; )((?:[^;:]|:\d)+? \d{1,2}:\d{2}) ([^;]+?)(?=;|\.$)/gu)].map((m) => ({ at: clip(m[1]!, 20), text: m[2]! })));
    default:
      return null;
  }
}

type Rows = Panel<'rows'>['items'];
/** The whole answer is still read: these rows are its own words. */
export const rowsPanel = (title: string, items: Rows): Shown<Panel<'rows'>> | null =>
  items.length ? { panel: { kind: 'rows', title: line(title), items: items.slice(0, LIST_ITEMS).map((x) => ({ ...x, text: line(x.text), ...(x.note && { note: line(x.note) }) })) }, parts: [] } : null;

/** An answer an AI wrote as a list of three or more: its rows, under the line before them or what the owner asked. */
export function answerRows(said: string, answer: string): Shown<Panel<'rows'>> | null {
  const lines = answer.replace(/\*\*(.+?)\*\*/g, '$1').split('\n').map((l) => l.trim()).filter(Boolean);
  const at = lines.findIndex((l) => ROW.test(l));
  const rows = lines.flatMap((l) => ROW.exec(l)?.[1] ?? []);
  if (rows.length < 3) return null;
  const head = lines[at - 1]?.replace(/:$/, '');
  return rowsPanel(head && head.length <= 80 ? head : cap(clip(stripWake(said), 80)), rows.map((r) => {
    const m = /^([^:]{2,60}): (.+)$/su.exec(r); // "Ngủ sớm: trước 23 giờ"
    return m ? { text: m[1]!, note: m[2]! } : { text: r };
  }));
}
const ROW = /^(?:[-*•]|\d{1,2}[.)]) (.+)$/u;

const TOLD = /(?: ạ)?[.!]$/u;
/** An answer that is one number or one date: "12 nhân 8 bằng 96 ạ.", "50 USD = 1.315.000 đồng (tỷ giá …).", "Còn 36 ngày nữa là đến Tết, …". Null for any other. */
export function factPanel(answer: string): Shown<Panel<'fact'>> | null {
  const s = answer.replace(TOLD, '');
  const left = /^Còn (\d+ ngày) nữa là (?:đến )?(.+?)(?: ạ)?(?:, (.+))?$/u.exec(s);
  const sum = /^(.{1,80}?) (?:=|bằng) (.{1,40}?)(?: \((.+)\))?$/u.exec(s);
  const is = /^(.{2,60}?) là ((?:\d|thứ |chủ nhật).{0,39}?)(?:, (.+))?$/u.exec(s);
  const [title, value, note] = left ? [`Đến ${left[2]}`, left[1], left[3]] : (sum ?? is)?.slice(1) ?? [];
  return title && value && /\d|^thứ|^chủ nhật/u.test(value) ? { panel: { kind: 'fact', title: cap(title), value, ...(note && { note: cap(line(note)) }) }, parts: [] } : null;
}

// --- the sentences: only when they are the whole of what was said, so no longer sentence changes its meaning ---

export type PanelAsk = { ask: 'day' | 'weather' | 'pc' | 'pc_on' | 'pi' | 'system' | 'who' | 'home' | 'close' | 'music' } | { ask: 'done'; id?: number } | { ask: 'snooze'; minutes: number; id?: number } | { ask: 'stop_timer'; all: boolean };

const END = String.raw`(?: (?:roi|nhe|nha|a|nhi|di|vay|em|the|luon))*$`;
const HOW = String.raw`(?: (?:hom nay|bay gio|dang|dao nay))*(?: (?:the nao|ra sao|sao|co on khong|on khong|on chu))`;
const whole = (s: string) => new RegExp(`^(?:em oi )?(?:${s})${END}`);
const DAY = whole(String.raw`(?:hom nay (?:toi |minh |anh |em )?co (?:nhung )?(?:viec )?gi(?: khong)?|(?:hom nay )?co (?:tin )?gi moi(?: khong)?|what do i have today|what s my day like)`);
const WEATHER = whole(String.raw`(?:(?:thoi tiet|troi) hom nay|(?:hom nay|(?:sang|trua|chieu|toi|dem) nay|nay) (?:thoi tiet|troi)|thoi tiet)(?: (?:the nao|ra sao))|(?:hom nay|(?:sang|trua|chieu|toi|dem)(?: nay)?|nay) (?:troi )?(?:lieu )?(?:co )?(?:the )?mua khong|troi co mua (?:hom nay|(?:sang|trua|chieu|toi|dem) nay) khong|co mua (?:hom nay|(?:sang|trua|chieu|toi|dem) nay) khong`);
const PC = whole(String.raw`(?:cai )?(?:may tinh|may|pc)(?: cua (?:toi|minh|anh|em))?${HOW}`);
const MY_PC = String.raw`(?:cai )?(?:may tinh|laptop|pc|may(?= (?:toi|minh|anh) ))(?: (?:cua|o nha|cua nha|toi|minh|anh|em|nay))*`;
const PC_ON = whole(String.raw`${MY_PC}(?: (?:con|dang|co|da))* (?:bat|mo|chay|tat|on|hoat dong)(?: (?:khong|chua|roi a|a|ha|hay (?:dang )?(?:tat|bat|khong)))|${MY_PC}(?: dang| co| con)+ (?:lam|chay|mo) gi(?: khong)?`);
const PC_HEAT = whole(String.raw`(?:nhiet do )?(?:cua )?(?:cai )?(?:${MY_PC}|cpu|gpu|card(?: do hoa| man hinh)?|chip|vga)(?: (?:cua|may tinh|laptop|pc|toi|minh))*(?: (?:dang|co|bay gio|hien tai|bi))*(?: (?:nhiet do|nong|mat|bao nhieu do|may do|bao nhieu|the nao|lam|qua))*(?: (?:khong|chua|a|ha))?`);
const PI = whole(String.raw`(?:nhiet do )?(?:cua )?(?:con |cai )?(?:pi|raspberry pi|may chu)(?: 4)?(?:${HOW}|(?: (?:dang|co|bay gio|hien tai))*(?: (?:nhiet do|nong|mat|bao nhieu do|may do|bao nhieu|lam|qua))+(?: khong| chua| a| ha)?)|nhiet do (?:cua )?(?:con )?(?:pi|may chu)`);
const SYSTEM = whole(String.raw`(?:tinh hinh )?(?:he thong|moi thu|tat ca|vegas)(?: (?:van|co|dang|con|chay|hoat dong|bi))*(?: (?:the nao|ra sao|sao|on khong|on chu|on ca chu|binh thuong khong|tot khong|loi gi khong|loi khong|van de gi khong|truc trac gi khong))|co (?:gi|cai gi) (?:hong|loi|truc trac|van de)(?: khong)?|(?:tinh hinh|trang thai) he thong|em (?:co |van )?on (?:khong|chu)|(?:co |dang |bi )+(?:loi|truc trac|su co)(?: gi| nao)?(?: khong)?`);
const WHO = whole(String.raw`(?:o |trong )?nha(?: (?:dang|con|bay gio|luc nay))* co ai(?: o nha| dang o)?(?: khong)?|co ai (?:dang )?o nha(?: khong)?`);
const HOME = whole(String.raw`(?:tinh hinh )?(?:trong |can |o )?nha(?: cua| minh)?${HOW}|(?:o |trong )?nha(?: minh)? co (?:gi|chuyen gi) khong`);
const DONE = whole(String.raw`(?:(?:ok|da|vang|uh?) )?(?:(?:toi|minh|anh|em) )?(?:da )?(?:lam )?xong(?: loi nhac(?: so)? (\d{1,6}))?|done`);
const CLOSE = whole(String.raw`(?:tat|dong|an|cat) (?:cai |het )?bang(?: (?:nay|do))?|(?:close|hide) (?:the |this )?panel`);
const MUSIC = whole(String.raw`(?:mo|bat|hien|xem|tat|dong|an) (?:cai )?the nhac(?: len| nay)?`);
const STOP = whole(String.raw`(?:tat|huy|dung|xoa|bo) (het |tat ca )?(?:cai |cac )?hen gio(?: (?:nay|do))?|(?:cancel|stop) (?:the |my )?timer`);
const AMOUNT = String.raw`(\d{1,4}) (phut|tieng|gio)`;
const AGAIN = whole(String.raw`(?:(?:nhac|bao) lai(?: (?:toi|minh|anh|em))?(?: loi nhac(?: so)? (\d{1,6}))?(?: sau)? ${AMOUNT}(?: nua)?|${AMOUNT} nua (?:nhac|bao) lai(?: (?:toi|minh|anh|em))?|hoan (?:lai |them )?${AMOUNT})`);

const RAIN_WORDS = new Set('hom nay sang trua chieu toi dem lat nua tam ve ra duong di co bi dinh kha nang the troi mua khong ko nhi lieu em vay a phai can mang cam theo o ao du ti chut chot sap chua ha chac se roi ngoai toi minh anh'.split(' '));
/** "chiều về có bị mưa không", "chiều nay có cần mang ô không": rain, and only words that go with it. "mai" is not one: tomorrow is asked elsewhere. */
const asksRain = (raw: string, f: string) => /(?<!\p{L})(?:mưa|(?:mang|cầm) (?:theo )?(?:ô|dù|áo mưa))(?!\p{L})/u.test(raw) && /(?<!\p{L})(?:không|ko|chưa|nhỉ|à|hả)[\s?.!]*(?:\p{L}+[\s?.!]*)?$/u.test(raw) && f.split(' ').every((w) => RAIN_WORDS.has(w));

/** A sentence that asks for a panel or answers one, or null. */
export function panelAsk(text: string): PanelAsk | null {
  const raw = spokenNumbers(stripWake(text).toLowerCase());
  const f = fold(raw);
  if (DAY.test(f)) return { ask: 'day' };
  if (asksRain(raw.normalize('NFC'), f)) return { ask: 'weather' };
  // "hôm nay có mua không" (buy) folds to the same letters
  if (WEATHER.test(f) && !/(?<!\p{L})mua(?!\p{L})/u.test(raw === f ? '' : raw)) return { ask: 'weather' };
  // "mây thế nào" and "nhạ thế nào" fold to the same letters
  if (PC.test(f) && /(?<!\p{L})(?:máy|may|pc)(?!\p{L})/u.test(raw)) return { ask: 'pc' };
  if (PC_ON.test(f)) return { ask: 'pc_on' };
  if (PC_HEAT.test(f) && /(?:nong|nhiet do|may do|bao nhieu do|mat)/.test(f)) return { ask: 'pc' };
  if (SYSTEM.test(f)) return { ask: 'system' };
  if (PI.test(f)) return { ask: 'pi' };
  if (WHO.test(f)) return { ask: 'who' };
  if (HOME.test(f) && /(?<!\p{L})(?:nhà|nha)(?!\p{L})/u.test(raw)) return { ask: 'home' };
  const done = DONE.exec(f);
  if (done) return { ask: 'done', ...(done[1] && { id: Number(done[1]) }) };
  if (CLOSE.test(f)) return { ask: 'close' };
  if (MUSIC.test(f)) return { ask: 'music' };
  const stop = STOP.exec(f);
  if (stop) return { ask: 'stop_timer', all: !!stop[1] };
  const m = AGAIN.exec(f);
  if (!m) return null;
  const [n, unit] = m.slice(2).filter((x) => x !== undefined);
  const minutes = Number(n) * (unit === 'phut' ? 1 : 60);
  return minutes >= 1 && minutes <= 24 * 60 ? { ask: 'snooze', minutes, ...(m[1] && { id: Number(m[1]) }) } : null;
}
