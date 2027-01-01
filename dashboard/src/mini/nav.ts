import type { SceneMessage, Sky } from '@vega/contract';
import type { CoreState, Snapshot } from '../data/types';
import { ENV_STALE_MS } from '../ui/live';
import type { IconName } from './icons';

/**
 * The small front screen (2.8" 320×240, resistive touch) driven by one rotary knob with a push button, or by touch.
 * The knob arrives as keys (infra/pi/knob.py): turn = ArrowDown / ArrowUp, press = Enter, long press = Escape.
 * Touch: a swipe turns, a hold goes back (both as keys), a tap goes through `tap` below.
 * Everything here is pure so it runs in tests; mini/main.ts only paints it.
 */
export type Key = 'up' | 'down' | 'enter' | 'back';

export function keyOf(key: string): Key | null {
  if (key === 'ArrowDown' || key === 'ArrowRight') return 'down';
  if (key === 'ArrowUp' || key === 'ArrowLeft') return 'up';
  if (key === 'Enter' || key === ' ') return 'enter';
  if (key === 'Escape' || key === 'Backspace') return 'back';
  return null;
}

export const PAGES = ['home', 'system', 'next', 'actions'] as const;
export type Page = (typeof PAGES)[number];

export interface Action {
  label: string;
  command: string;
}
/** Quick commands: plain sentences the brain already understands when typed. */
export const ACTIONS: readonly Action[] = [
  { label: 'Bản tin sáng', command: 'bản tin sáng' },
  { label: 'Xem camera', command: 'xem camera' },
  { label: 'Tập trung 25 phút', command: 'tập trung 25 phút' },
  { label: 'Dừng tập trung', command: 'dừng tập trung' },
  { label: 'Chế độ ngủ', command: 'chế độ ngủ' },
];

export interface Choice {
  label: string;
  command: string | null;
}
export interface Prompt {
  title: string;
  choices: Choice[];
}

export interface NavState {
  page: number;
  inList: boolean;
  item: number;
  prompt: Prompt | null;
  choice: number;
}
export const initialNav = (): NavState => ({ page: 0, inList: false, item: 0, prompt: null, choice: 0 });

const wrap = (i: number, n: number) => ((i % n) + n) % n;

/** One knob event. `send` is a command to publish, or null. A question from the brain always comes first. */
export function step(s: NavState, key: Key, actions: readonly Action[] = ACTIONS): { state: NavState; send: string | null } {
  const d = key === 'down' ? 1 : key === 'up' ? -1 : 0;
  if (s.prompt) {
    if (d) return { state: { ...s, choice: wrap(s.choice + d, s.prompt.choices.length) }, send: null };
    const send = key === 'enter' ? (s.prompt.choices[s.choice]?.command ?? null) : null;
    return { state: { ...s, prompt: null, choice: 0 }, send };
  }
  if (s.inList) {
    if (d) return { state: { ...s, item: wrap(s.item + d, actions.length) }, send: null };
    const send = key === 'enter' ? (actions[s.item]?.command ?? null) : null;
    return { state: { ...s, inList: false }, send };
  }
  if (d) return { state: { ...s, page: wrap(s.page + d, PAGES.length) }, send: null };
  if (key === 'enter' && PAGES[s.page] === 'actions') return { state: { ...s, inList: true, item: 0 }, send: null };
  if (key === 'back') return { state: { ...s, page: 0 }, send: null };
  return { state: s, send: null };
}

/** A tap: on a listed choice or quick command (its index), or elsewhere on the left (-1) or right (1) half. */
export type Tap = { index: number } | { side: -1 | 1 };

/** A tapped choice or command is picked and sent at once; a side tap turns the page (not inside a list or question). */
export function tap(s: NavState, t: Tap, actions: readonly Action[] = ACTIONS): { state: NavState; send: string | null } {
  if (s.prompt) return 'index' in t ? step({ ...s, choice: t.index }, 'enter', actions) : { state: s, send: null };
  if ('index' in t) return PAGES[s.page] === 'actions' ? step({ ...s, inList: true, item: t.index }, 'enter', actions) : { state: s, send: null };
  if (s.inList) return { state: s, send: null };
  return step(s, t.side > 0 ? 'down' : 'up', actions);
}

/** The question an alert scene asks, or null. Cancel is listed first so a stray press never confirms. */
export function promptOf(scene: SceneMessage): Prompt | null {
  if (scene.scene !== 'alert' || !scene.data) return null;
  const d = scene.data;
  // a Confirm card's title is a label ("confirm action"); the question itself is in error
  const title = (d.confirm ? d.error : undefined) ?? d.title ?? d.note ?? 'Xác nhận';
  if (d.confirm) return { title, choices: [{ label: 'Huỷ', command: 'no' }, { label: 'Đồng ý', command: 'yes' }] };
  if (d.snooze) return { title, choices: [{ label: 'Đã xem', command: null }, { label: 'Báo lại 10 phút', command: 'snooze' }] };
  return null;
}

const SCENE_LABEL: Record<SceneMessage['scene'], string> = {
  idle: 'Sẵn sàng',
  listen: 'Đang nghe',
  think: 'Đang nghĩ',
  research: 'Đang tìm hiểu',
  locate: 'Định vị',
  vision: 'Camera',
  briefing: 'Bản tin',
  focus: 'Tập trung',
  alert: 'Cảnh báo',
  success: 'Xong',
  sleep: 'Chế độ ngủ',
  media: 'Đang phát nhạc',
};

/** Heading and one line for a scene on the small screen; idle shows the pages instead. */
export function sceneText(scene: SceneMessage): { label: string; line: string } {
  const label = SCENE_LABEL[scene.scene];
  switch (scene.scene) {
    case 'listen':
      return { label, line: scene.data?.transcript ?? '…' };
    case 'think':
      return { label, line: scene.data?.plan ?? '' };
    case 'research':
      return { label, line: scene.data?.title ?? '' };
    case 'focus':
      return { label, line: scene.data?.minutes ? `${scene.data.minutes} phút` : '' };
    case 'alert':
      return { label, line: scene.data?.title ?? scene.data?.error ?? scene.data?.note ?? '' };
    case 'success':
      return { label, line: scene.data?.title ?? '' };
    default:
      return { label, line: scene.status ?? '' };
  }
}

const CORE_LABEL: Record<CoreState, string> = {
  idle: 'Sẵn sàng',
  listening: 'Đang nghe',
  thinking: 'Đang nghĩ',
  speaking: 'Đang nói',
  alert: 'Cảnh báo',
  sleep: 'Đang ngủ',
};

const n2 = (n: number) => String(n).padStart(2, '0');

export function inVi(ms: number): string {
  if (ms <= 0) return 'bây giờ';
  const min = Math.floor(ms / 60_000);
  const h = Math.floor(min / 60);
  return h ? `${h} giờ ${n2(min % 60)} phút nữa` : `${min} phút nữa`;
}

/** Short enough for a third of the 320 px screen: 50 phút, 31 giờ, 5 ngày. */
export function uptimeVi(s: number): string {
  const h = Math.floor(s / 3600);
  return h >= 48 ? `${Math.floor(h / 24)} ngày` : h ? `${h} giờ` : `${Math.floor(s / 60)} phút`;
}

const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v)}%`);
const deg = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(1).replace('.', ',')}°C`);

/** What the idle screen turns through, the clock first; as vega_mini.py (mini_model.py `idle_faces`, `idle_turn`). */
export interface Face {
  key: 'clock' | 'weather' | 'room' | 'next';
  hue: 'blue' | 'teal' | 'violet';
  icon?: IconName;
  big: string;
  under: string;
  line: string;
}
const SKY: Record<Sky, [string, IconName]> = { clear: ['Trời quang', 'sun'], cloudy: ['Có mây', 'cloud'], fog: ['Sương mù', 'cloud'], rain: ['Có mưa', 'droplet'], snow: ['Có tuyết', 'cloud'], storm: ['Có dông', 'cloud'] };
const WEEKDAY = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const clockOf = (d: Date) => `${n2(d.getHours())}:${n2(d.getMinutes())}`;

export function idleFaces(s: Snapshot, now: number): Face[] {
  const d = new Date(now);
  const n = s.next && s.next.at > now ? s.next : null;
  const at = n && new Date(n.at);
  const line = n && at ? [`${at.toDateString() === d.toDateString() ? '' : `${WEEKDAY[at.getDay()]} `}${clockOf(at)}`, n.title, n.detail].filter(Boolean).join(' · ') : '';
  const faces: Face[] = [{ key: 'clock', hue: 'blue', big: clockOf(d), under: `${WEEKDAY[d.getDay()]}, ${d.getDate()} tháng ${d.getMonth() + 1}`, line }];
  const w = s.weather;
  if (w && now - w.ts < 3 * 3_600_000) {
    const [words, icon] = SKY[w.sky];
    faces.push({ key: 'weather', hue: 'teal', icon, big: `${Math.round(w.tempC)}°`, under: words + (w.rainPct >= 20 ? ` · ${w.sky === 'rain' ? '' : 'mưa '}${Math.round(w.rainPct)} %` : ''), line: `Hôm nay ${Math.round(w.minC)}° đến ${Math.round(w.maxC)}°` });
  }
  const e = s.env && now - s.env.ts <= ENV_STALE_MS ? s.env : null;
  if (e && e.tempC !== null)
    faces.push({ key: 'room', hue: 'blue', icon: 'home', big: `${Math.round(e.tempC)}°`, under: e.roomName, line: [e.humidity === null ? '' : `ẩm ${Math.round(e.humidity)} %`, e.co2Ppm === null ? '' : `CO₂ ${Math.round(e.co2Ppm)} ppm`].filter(Boolean).join(' · ') });
  const min = n ? Math.floor((n.at - now) / 60_000) : 0;
  if (n && min >= 1 && min < 720) faces.push({ key: 'next', hue: 'violet', icon: 'clock', big: min < 60 ? `${min} phút` : `${Math.floor(min / 60)} giờ${min % 60 ? ` ${min % 60}` : ''}`, under: `nữa tới ${n.title}`, line: n.detail ?? '' });
  return faces;
}

/** Which face stands `idle` s into the idle screen: the clock for 14 s, each other one for 7. */
export function idleTurn(count: number, idle: number): number {
  const at = idle % (14 + 7 * (count - 1));
  return at < 14 ? 0 : 1 + Math.floor((at - 14) / 7);
}

export interface PageView {
  title: string;
  /** One big figure (or short text) under the title. */
  big: string;
  rows: [string, string][];
  warn?: boolean;
}

export function pageView(page: Page, s: Snapshot, now: number): PageView {
  switch (page) {
    case 'home': {
      // the same rule as the Idle screen: a sensor silent for 15 minutes shows no reading
      const e = s.env && now - s.env.ts <= ENV_STALE_MS ? s.env : s.env && { ...s.env, tempC: null, humidity: null, co2Ppm: null };
      const co2 = e?.co2Ppm ?? null;
      return {
        title: e?.roomName ?? 'Phòng',
        big: deg(e?.tempC),
        warn: co2 !== null && co2 >= s.co2Threshold,
        rows: [
          ['Độ ẩm', pct(e?.humidity)],
          ['CO₂', co2 === null ? '—' : `${Math.round(co2)} ppm`],
          ['Có người', s.presence === null ? '—' : s.presence ? 'Có' : 'Không'],
          ['VEGAS', s.conn === 'live' ? CORE_LABEL[s.core] : 'Chưa nối'],
        ],
      };
    }
    case 'system': {
      const p = s.pi;
      const rows: [string, string][] = [
        ['CPU', pct(p?.cpuPct)],
        ['RAM', pct(p?.memPct)],
        ['Chạy được', p?.uptimeS ? uptimeVi(p.uptimeS) : '—'],
        ['Mạng', s.net ? `${Math.round(s.net.latencyMs)} ms` : '—'],
      ];
      if (s.ai) rows.push(['AI hôm nay', `$${s.ai.spentUsd.toFixed(2)}/${Math.round(s.ai.budgetUsd * 100) / 100}`.replaceAll('.', ',')]); // fits a third of the screen
      if (s.ci && s.ci.failed > 0) rows.push(['CI lỗi', `${s.ci.failed} · ${s.ci.repo}`]);
      return { title: 'Pi 4', big: deg(p?.tempC), warn: (p?.tempC ?? 0) >= 75, rows };
    }
    case 'next': {
      if (!s.next) return { title: 'Việc tiếp theo', big: 'Chưa có việc nào', rows: [] };
      const d = new Date(s.next.at);
      const at = `lúc ${n2(d.getHours())}:${n2(d.getMinutes())}${s.next.detail ? ` · ${s.next.detail}` : ''}`;
      return { title: 'Việc tiếp theo', big: inVi(s.next.at - now), rows: [[at, s.next.title]] }; // the title is the bold line
    }
    case 'actions':
      return { title: 'Lệnh nhanh', big: '', rows: [] };
  }
}
