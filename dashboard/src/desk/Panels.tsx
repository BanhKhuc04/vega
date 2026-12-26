/**
 * The panels over the programs (brief 0053, docs/design.md): the day, the weather, the timers, a reminder, the PC and the
 * home in numbers, the music, a list. Same window, same flight and same light as the cards of Show.tsx: a panel comes out
 * of the orb and goes back into it. One large panel at a time beside the orb; the timers stand in a column over (or under)
 * it. What is shown comes from the brain and from Windows: it goes in as text, a cover only as a JPEG or PNG in the message.
 */
import './panels.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bell, CalendarDays, Check, Flag, GraduationCap, ListTodo, Music, Pause, Play, SkipBack, SkipForward, Square, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { PcPanelBody } from '@vega/contract';
import type { Desk, PanelAct } from './bridge';
import { Halo, Trail, mix } from './light';
import { Dial, Waves, stops, theme } from './ring';
import type { Hue } from './ring';
import { Sky, sky } from './sky';

type Of<K extends PcPanelBody['kind']> = Extract<PcPanelBody, { kind: K }>;
export interface Song {
  kind: 'music';
  title: string;
  artist: string;
  app: string;
  playing: boolean;
  pos_s: number;
  dur_s: number;
  art?: string;
}
export type Panel = Exclude<PcPanelBody, { kind: 'timers' }> | Song;
/** One of the brain's, its times as epoch ms. */
export interface Timer {
  id: number;
  text: string;
  start: number;
  end: number;
}
interface Spot {
  x: number;
  y: number;
  r: number;
}
interface Board {
  key: string;
  panel: Panel;
  /** When it came (ms), for a song that plays on. */
  since: number;
  gone: boolean;
}

const EDGE = 24;
const GAP = 12;
/** How long the way back into the orb takes. */
const OUT = 380;
/** A timer that has run out shines this long, whether or not the brain has already taken it off its list. */
export const SHINE = 6000;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(v, high));

/** 9:58, or 1:05:00 from an hour on. The last second reads 0:01. */
export function left(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}
/** A number the Vietnamese way, with a real minus and never "-0". */
export const show = (n: number, digits = 0) => (Number(n.toFixed(digits)) || 0).toLocaleString('vi-VN', { maximumFractionDigits: digits }).replace('-', '−');

const ideal = (p: Panel): number => {
  switch (p.kind) {
    case 'weather':
      return 580;
    case 'day':
      return 520;
    case 'gauges':
      return Math.max(340, dials(p.items.length) * 148 + 48);
    case 'remind':
    case 'music':
      return 500;
    case 'list':
      return 440;
  }
};
/** How many dials stand side by side. */
export const dials = (n: number) => (n <= 4 ? n : Math.ceil(n / 2));

/** Where a panel `h` high and up to `want` wide stands in a W × H window: on the free side of the orb, level with it. */
export function stand(W: number, H: number, orb: Spot, want: number, h: number): { x: number; y: number; w: number } {
  const [right, low] = [orb.x > W / 2, orb.y > H / 2];
  const clear = orb.r + EDGE + GAP;
  const w = Math.min(want, (right ? orb.x : W - orb.x) - clear - EDGE);
  return { w, x: right ? orb.x - clear - w : orb.x + clear, y: clamp(low ? orb.y + orb.r - h : orb.y - orb.r, EDGE, Math.max(EDGE, H - EDGE - h)) };
}
/** The timers' column: the dial's size and the middle and top of each, the first one next to the orb. */
export function column(H: number, orb: Spot, n: number): { size: number; tops: number[] } {
  const low = orb.y > H / 2;
  const clear = orb.r + EDGE;
  const free = (low ? orb.y : H - orb.y) - clear - GAP;
  const LABEL = 30;
  const size = clamp(Math.floor(free / Math.max(1, n)) - LABEL - GAP, 56, 108);
  return { size, tops: Array.from({ length: n }, (_, i) => (low ? orb.y - clear - (i + 1) * (size + LABEL) - i * GAP : orb.y + clear + i * (size + LABEL + GAP))) };
}

/** Every timer that is to be seen at `now`: the brain's, and one it has taken off because it ran out, while it shines. */
export function standing(items: Timer[], before: Timer[], now: number): Timer[] {
  return [...items, ...before.filter((t) => t.end <= now + 1500 && !items.some((i) => i.id === t.id))].filter((t) => now < t.end + SHINE).slice(0, 3);
}

/** What the shell says is on the screen. */
function usePanels() {
  const [boards, setBoards] = useState<Board[]>([]);
  const [timers, setTimers] = useState<Timer[]>([]);
  const [orb, setOrb] = useState<Spot | null>(null);
  useEffect(() => {
    const swap = (next: Board | null) => setBoards((all) => [...all.filter((b) => b.key !== next?.key).map((b) => ({ ...b, gone: true })), ...(next ? [next] : [])]);
    const panel = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; panel: Panel | null; orb?: Spot }>).detail;
      if (d.orb) setOrb(d.orb);
      swap(d.panel && { key: d.panel.kind === 'music' ? 'music' : d.id, panel: d.panel, since: performance.now(), gone: false });
    };
    const clocks = (e: Event) => {
      const d = (e as CustomEvent<{ items: Of<'timers'>['items']; orb?: Spot }>).detail;
      const items = d.items.map((t) => ({ ...t, start: Date.parse(t.start), end: Date.parse(t.end) }));
      if (d.orb) setOrb(d.orb);
      setTimers((before) => standing(items, before, Date.now()));
    };
    const cards = (e: Event) => (e as CustomEvent<{ at: number | null }>).detail.at !== null && swap(null); // an answer's cards go first
    const on = Object.entries({ 'vega:panel': panel, 'vega:timers': clocks, 'vega:show': cards });
    on.forEach(([name, f]) => window.addEventListener(name, f));
    return () => on.forEach(([name, f]) => window.removeEventListener(name, f));
  }, []);
  const leaving = boards.some((b) => b.gone);
  useEffect(() => {
    if (!leaving) return;
    const id = setTimeout(() => setBoards((all) => all.filter((b) => !b.gone)), OUT);
    return () => clearTimeout(id);
  }, [leaving, boards]);
  return { boards, timers, orb, close: () => setBoards((all) => all.map((b) => ({ ...b, gone: true }))) };
}

/** The time, each second on the second while `on`. */
function useSecond(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    let id = 0;
    const tick = () => {
      setNow(Date.now());
      id = window.setTimeout(tick, 1000 - (Date.now() % 1000));
    };
    tick();
    return () => clearTimeout(id);
  }, [on]);
  return on ? now : Date.now();
}

/** Everything over the programs but the cards; `busy`: those are there, the timers wait in the orb. */
export function Panels({ desk, busy }: { desk: Desk | null; busy: boolean }) {
  const { boards, timers, orb: at, close } = usePanels();
  const [{ W, H }, setSize] = useState(() => ({ W: window.innerWidth, H: window.innerHeight }));
  const [heights, setHeights] = useState<Record<string, number>>({});
  const list = useRef<HTMLOListElement>(null);
  const now = useSecond(timers.length > 0 && !busy);
  const orb = at ?? { x: W - 124, y: H - 124, r: 60 };
  const open = boards.find((b) => !b.gone);
  const [seen, setSeen] = useState<Timer[]>([]); // also the ones on their way back
  const here = busy ? [] : standing(timers, [], now);
  const ids = here.map((t) => t.id).join();
  const all = [...here, ...seen.filter((t) => !here.some((i) => i.id === t.id))];
  useEffect(() => {
    const id = setTimeout(() => setSeen(here), OUT);
    setSeen((old) => [...here, ...old.filter((t) => !here.some((i) => i.id === t.id))]);
    return () => clearTimeout(id);
  }, [ids]); // which stands for `here`
  useEffect(() => {
    const size = () => setSize({ W: window.innerWidth, H: window.innerHeight });
    const key = (e: KeyboardEvent) => e.key === 'Escape' && open && act('close');
    window.addEventListener('resize', size);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('resize', size);
      window.removeEventListener('keydown', key);
    };
  });
  // a panel is as high as what it says; measured before it is painted
  useLayoutEffect(() => {
    const next = Object.fromEntries([...list.current?.querySelectorAll<HTMLElement>('article[data-key]') ?? []].map((el) => [el.dataset.key!, el.offsetHeight]));
    if (JSON.stringify(next) !== JSON.stringify(heights)) setHeights(next);
  });
  const act = (what: PanelAct, id?: number) => {
    if (what === 'close' || what === 'done' || what === 'snooze') close(); // at once: the shell's answer comes a moment later
    if (id === undefined) desk?.panel?.(what);
    else desk?.panel?.(what, id);
  };

  const { size, tops } = column(H, orb, here.length);
  const place = (b: Board) => stand(W, H, orb, ideal(b.panel), heights[b.key] ?? 300);
  const solid = JSON.stringify(
    busy ? null : [...(open && heights[open.key] ? [place(open)].map((p) => [p.x, p.y, p.w, heights[open.key]!]) : []), ...here.map((_, i) => [orb.x - size / 2, tops[i]!, size, size + 26])].map((r) => r.map(Math.round)),
  );
  const told = useRef('[]');
  useEffect(() => {
    if (solid === 'null') return void (told.current = ''); // the cards say it now
    if (solid !== told.current) desk?.solid?.(JSON.parse((told.current = solid)) as number[][]);
  }, [solid, desk]);

  if (!boards.length && !all.length) return null;
  const phase = (gone: boolean) => (gone ? 'out' : undefined);
  return (
    <section className="show panels" aria-label="Bảng của VEGAS">
      <div className="deck" style={{ width: W, height: H, '--ox': `${orb.x}px`, '--oy': `${orb.y}px` } as React.CSSProperties}>
        <Trail w={W} h={H} beat={`${boards.map((b) => b.key + b.gone).join()} ${ids}`} all />
        {open && [0, 1].map((n) => (
          <div key={open.key + n} className="launch" style={{ left: orb.x - 2 * orb.r, top: orb.y - 2 * orb.r }}>
            <Burst n={n} size={4 * orb.r} hue="violet" />
          </div>
        ))}
        <ol ref={list}>
          {boards.map((b) => {
            const { x, y, w } = place(b);
            const h = heights[b.key] ?? 300;
            return (
              <li key={b.key} data-phase={phase(b.gone)} style={{ '--w': `${w}px`, '--x': `${Math.round(x)}px`, '--y': `${Math.round(y)}px` } as React.CSSProperties} inert={b.gone}>
                <Halo w={w} h={h} on={!b.gone && !!heights[b.key]} />
                <article data-key={b.key} data-kind={b.panel.kind} style={{ maxHeight: H - 2 * EDGE }}>
                  <Body panel={b.panel} w={w} since={b.since} act={act} buttons={!!desk?.panel} />
                  {desk?.panel && b.panel.kind !== 'remind' && (
                    <button type="button" className="shut" aria-label="Đóng bảng" onClick={() => act('close')}>
                      <X size={16} aria-hidden="true" />
                    </button>
                  )}
                </article>
              </li>
            );
          })}
          {all.map((t) => {
            const i = here.indexOf(t);
            const top = tops[Math.max(0, i)] ?? orb.y;
            return (
              <li key={`t${t.id}`} className="timer" data-phase={phase(i < 0)} style={{ '--w': '200px', '--x': `${Math.round(orb.x - 100)}px`, '--y': `${Math.round(top)}px` } as React.CSSProperties} inert={i < 0}>
                <article>
                  <Clock timer={t} size={size} now={now} stop={desk?.panel && (() => act('timer_stop', t.id))} />
                </article>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

function Body({ panel, w, since, act, buttons }: { panel: Panel; w: number; since: number; act: (what: PanelAct) => void; buttons: boolean }) {
  switch (panel.kind) {
    case 'day':
      return <Day panel={panel} w={w} />;
    case 'weather':
      return <Weather panel={panel} w={w} />;
    case 'remind':
      return <Remind panel={panel} act={act} buttons={buttons} />;
    case 'gauges':
      return <Gauges panel={panel} />;
    case 'list':
      return <List panel={panel} />;
    case 'music':
      return <Playing song={panel} since={since} w={w} act={act} buttons={buttons} />;
  }
}

/** Stars, by the clock here; tomorrow is always shown by day. */
const isNight = (title: string) => {
  const h = new Date().getHours();
  return (h < 6 || h >= 18) && !/ngày mai/i.test(title);
};

const WHAT: Record<Of<'day'>['items'][number]['what'], [string, LucideIcon]> = { class: ['Lịch học', GraduationCap], event: ['Lịch', CalendarDays], deadline: ['Hạn nộp', Flag], reminder: ['Nhắc', Bell], task: ['Việc', ListTodo] };

function Day({ panel: { title, items, weather }, w }: { panel: Of<'day'>; w: number }) {
  const clock = new Date().toTimeString().slice(0, 5);
  // the panel does not say which day it is: only its title does
  const next = /^hôm nay/i.test(title) ? items.findIndex((i) => i.at && i.at >= clock) : -1;
  const look = theme();
  return (
    <>
      <header className={weather ? 'over-sky' : undefined}>
        {weather ? (
          <Sky code={weather.code} night={isNight(title)} w={w} h={112} />
        ) : (
          <Waves w={w} h={88} alive at="" className="band" draw={(g, t) => band(g, w, 88, t, look)} />
        )}
        <h2>{title}</h2>
        {weather && (
          <span className="now">
            <b>{show(weather.now)}°</b>
            <span>
              {sky(weather.code)[1]}
              <br />
              {show(weather.min)}° đến {show(weather.max)}°
            </span>
          </span>
        )}
      </header>
      {items.length ? (
        <ul className={items.length > 5 ? 'tight' : undefined}>
          {items.map((it, i) => {
            const [name, Icon] = WHAT[it.what];
            return (
              <li key={i} data-what={it.what} className={i === next ? 'next' : it.at && next !== -1 && it.at < clock ? 'past' : undefined} style={{ '--i': i } as React.CSSProperties}>
                <time>{it.at ?? ''}</time>
                <i>
                  <Icon size={16} aria-hidden="true" />
                </i>
                <span className="what">
                  <b>{it.text}</b>
                  <span>{i === next ? `${name} · tiếp theo` : name}</span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <span className="none">Không có lịch, không có hạn nộp. Sếp nghỉ ngơi nhé.</span>
      )}
    </>
  );
}

function Weather({ panel: { title, weather }, w }: { panel: Of<'weather'>; w: number }) {
  const rain = weather.rain ?? [];
  const most = rain.reduce((a, b) => (b.pct > a.pct ? b : a), { at: '', pct: 0 });
  const h = rain.length ? 372 : 250;
  return (
    <div className="weather over-sky" style={{ height: h }}>
      <Sky code={weather.code} night={isNight(title)} w={w} h={h} />
      <h2>{title}</h2>
      <b className="big">{show(weather.now)}°</b>
      <span className="words-of">
        <b>{sky(weather.code)[1]}</b>
        {show(weather.min)}° đến {show(weather.max)}°
      </span>
      {rain.length > 0 && (
        <div className="hours">
          <span>{most.pct >= 30 ? `Dễ mưa nhất lúc ${most.at}` : 'Ít khả năng mưa'}</span>
          <ul>
            {rain.map((r) => (
              <li key={r.at} className={r === most && most.pct >= 30 ? 'most' : undefined}>
                <span>{show(r.pct)}%</span>
                <i style={{ '--v': Math.max(0.04, r.pct / 100) } as React.CSSProperties} />
                <time>{r.at}</time>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** One timer beside the orb. Between two seconds it stands still; it moves as it comes, in its last ten seconds and when it is over. */
function Clock({ timer: { text, start, end }, size, now, stop }: { timer: Timer; size: number; now: number; stop?: () => void }) {
  const [came, setCame] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setCame(false), 2500);
    return () => clearTimeout(id);
  }, []);
  const rest = end - now;
  const over = rest <= 0;
  return (
    <div className={`clock-of${over ? ' over' : ''}`} style={{ '--size': `${size}px` } as React.CSSProperties}>
      {over && [0, 1, 2].map((i) => <Burst key={i} n={i} size={size} hue="gold" />)}
      <Dial size={size} part={over ? 1 : clamp(rest / Math.max(1, end - start), 0, 1)} hue={over ? 'gold' : rest <= 10_000 ? 'violet' : 'blue'} alive={came || rest <= 10_000} still={!came} at={Math.ceil(rest / 1000)} swing={over ? 0.11 : undefined}>
        <time style={{ fontSize: rest >= 3_600_000 ? size * 0.17 : size * 0.23 }}>{over ? 'Hết giờ' : left(rest)}</time>
      </Dial>
      <span className="name">{text}</span>
      {stop && !over && (
        <button type="button" aria-label={`Tắt hẹn giờ ${text}`} title="Tắt hẹn giờ" onClick={stop}>
          <Square size={size * 0.16} fill="currentColor" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** A ring of waves that leaves the dial of a timer that is over, or the orb as a panel leaves it; panels.css moves it. */
function Burst({ n, size, hue }: { n: number; size: number; hue: Hue }) {
  return (
    <div className="burst" style={{ '--n': n } as React.CSSProperties}>
      <Waves w={size} h={size} alive={false} at="" draw={(g) => (g.translate(size / 2, size / 2), rings(g, size * 0.4, n, stops(n === 1 ? 'blue' : hue)))} />
    </div>
  );
}
function rings(g: CanvasRenderingContext2D, r: number, n: number, colors: readonly string[]) {
  for (let i = 0; i < 9; i++) {
    const u = i / 8;
    g.beginPath();
    for (let j = 0; j <= 144; j++) {
      const a = (j / 144) * 2 * Math.PI;
      const d = r * (1 + 0.1 * (Math.sin(7 * a + n * 2 + u * 3) * 0.6 + Math.sin(11 * a - n + u * 2) * 0.4) + (u - 0.5) * 0.12);
      g.lineTo(Math.cos(a) * d, Math.sin(a) * d);
    }
    g.closePath();
    g.strokeStyle = `rgba(${mix(u, colors)},.8)`;
    g.lineWidth = 1.4;
    g.stroke();
  }
}

function Remind({ panel: { text, at }, act, buttons }: { panel: Of<'remind'>; act: (what: PanelAct) => void; buttons: boolean }) {
  return (
    <div className="remind" role="alert">
      <Dial size={104} part={1} hue="gold" alive swing={0.1}>
        <Bell className="bell" size={34} strokeWidth={1.75} aria-hidden="true" />
      </Dial>
      <span className="what">
        <span>Em nhắc sếp · {at}</span>
        <h2>{text}</h2>
      </span>
      {buttons && (
        <div className="acts">
          <button type="button" className="primary" onClick={() => act('done')}>
            <Check size={17} aria-hidden="true" /> Xong
          </button>
          <button type="button" onClick={() => act('snooze')}>
            Nhắc lại sau 10 phút
          </button>
        </div>
      )}
    </div>
  );
}

const LEVEL: Record<Of<'gauges'>['items'][number]['level'], [Hue, string]> = { ok: ['blue', ''], warn: ['gold', 'Nên để ý'], bad: ['red', 'Quá mức'] };

function Gauges({ panel: { title, items } }: { panel: Of<'gauges'> }) {
  return (
    <>
      <h2>{title}</h2>
      <ul style={{ gridTemplateColumns: `repeat(${dials(items.length)}, minmax(0, 1fr))` }}>
        {items.map((g, i) => {
          const [hue, word] = LEVEL[g.level];
          const value = show(g.value, Math.abs(g.value) < 100 ? 1 : 0);
          return (
            <li key={i} data-level={g.level} style={{ '--i': i } as React.CSSProperties}>
              <Dial size={132} part={g.pct === undefined ? 1 : g.pct / 100} hue={hue} alive>
                <b style={{ fontSize: value.length > 4 ? 24 : 32 }}>{value}</b>
                <span>{g.unit}</span>
              </Dial>
              <span className="name">{g.label}</span>
              <span className="level">{word}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function List({ panel: { title, items } }: { panel: Of<'list'> }) {
  const done = items.filter((i) => i.done).length;
  return (
    <>
      <h2>
        {title}
        {items.length > 0 && <span>{done ? `${done}/${items.length} xong` : `${items.length} mục`}</span>}
      </h2>
      {items.length ? (
        <ul className={items.length > 7 ? 'tight' : undefined}>
          {items.map((it, i) => (
            <li key={i} className={it.done ? 'done' : undefined} style={{ '--i': i } as React.CSSProperties}>
              <i>{it.done && <Check size={13} strokeWidth={3} aria-label="Xong:" />}</i>
              <span>{it.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        <span className="none">Danh sách đang trống.</span>
      )}
    </>
  );
}

/** Waves lying flat: under the title of a day without a sky, and for a song without a cover. */
function band(g: CanvasRenderingContext2D, w: number, h: number, t: number, look: 'light' | 'dark', under = true) {
  g.globalCompositeOperation = look === 'light' ? 'multiply' : 'lighter';
  for (let i = 0; i < 16; i++) {
    const u = i / 15;
    g.beginPath();
    for (let x = 0; x <= w; x += 6) {
      const swell = under ? 0.16 + 0.84 * (x / w) ** 2 : 1;
      g.lineTo(x, h * (under ? 0.92 - 0.4 * (x / w) ** 2 : 0.5) + (u - 0.5) * h * 0.34 * swell + h * 0.24 * swell * (Math.sin(x / 88 + t * 0.9 + u * 2.6) * 0.6 + Math.sin(x / 47 - t * 0.7 - u * 2) * 0.4));
    }
    g.strokeStyle = `rgba(${mix(u, stops('blue', look))},${(0.1 + 0.4 * (1 - Math.abs(2 * u - 1))) * 0.8})`;
    g.lineWidth = 1.1;
    g.stroke();
  }
}

/** What has been played is waves, what is left a thin line; the waves lie down when the song pauses. */
function track(g: CanvasRenderingContext2D, w: number, h: number, part: number, t: number, tall: number, look: 'light' | 'dark') {
  const x1 = 8 + (w - 16) * clamp(part, 0, 1);
  g.lineCap = 'round';
  g.strokeStyle = look === 'light' ? 'rgba(11,20,51,.2)' : 'rgba(230,238,252,.22)';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(x1, h / 2);
  g.lineTo(w - 8, h / 2);
  g.stroke();
  g.globalCompositeOperation = look === 'light' ? 'multiply' : 'lighter';
  const colors = stops('blue', look);
  for (let i = 0; i < 9; i++) {
    const u = i / 8;
    g.beginPath();
    for (let x = 8; x <= x1; x += 3) {
      const near = Math.min(1, (x - 8) / 26, (x1 - x) / 26); // to a point at both ends
      g.lineTo(x, h / 2 + near * tall * (Math.sin(x / 13 - t * 3 + u * 2.4) * 0.62 + Math.sin(x / 7.5 - t * 4.2 - u * 1.8) * 0.3) * h * 0.4 + (u - 0.5) * 3);
    }
    g.lineTo(x1, h / 2);
    g.strokeStyle = `rgba(${mix(u, colors)},${0.4 + 0.45 * (1 - Math.abs(2 * u - 1))})`;
    g.lineWidth = 1.3;
    g.stroke();
  }
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = `rgb(${mix(look === 'light' ? 0.5 : 0.95, colors)})`;
  g.beginPath();
  g.arc(x1, h / 2, 5.5, 0, 2 * Math.PI);
  g.fill();
}

/** A cover is only a picture the shell drew itself: anything else is not loaded. */
export const cover = (art?: string) => (art && /^data:image\/(?:jpeg|png);base64,[\w+/]+=*$/.test(art) ? art : undefined);

function Playing({ song, since, w, act, buttons }: { song: Song; since: number; w: number; act: (what: PanelAct) => void; buttons: boolean }) {
  const { title, artist, app, playing, dur_s } = song;
  const art = cover(song.art);
  const [bad, setBad] = useState<string>();
  const tint = useRef<HTMLCanvasElement>(null);
  const tall = useRef(playing ? 1 : 0);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [playing]);
  const where = () => Math.min(dur_s, song.pos_s + (playing ? (performance.now() - since) / 1000 : 0));
  const pos = where();
  const look = theme();
  const wide = w - 176 - 24;
  return (
    <div className="music">
      <canvas ref={tint} className="tint" width={6} height={4} aria-hidden="true" />
      <div className="cover">
        {art && art !== bad ? (
          // its colours, a few points of them drawn large, are the panel's background
          <img key={art} src={art} alt="" onError={() => setBad(art)} onLoad={(e) => tint.current?.getContext('2d')?.drawImage(e.currentTarget, 0, 0, 6, 4)} />
        ) : (
          <>
            <Waves w={144} h={144} alive={playing} at="" draw={(g, t) => band(g, 144, 144, t, 'dark', false)} />
            <Music size={36} aria-hidden="true" />
          </>
        )}
      </div>
      <div className="song">
        <span className="from">{playing ? `Đang phát · ${app}` : `Đang dừng · ${app}`}</span>
        <h2>{title}</h2>
        <span className="by">{artist}</span>
        {dur_s > 0 && (
          <>
            <Waves
              w={wide}
              h={26}
              alive={playing}
              at={`${playing} ${song.pos_s} ${title}`}
              draw={(g, t) => {
                tall.current += ((playing ? 1 : 0) - tall.current) * (playing ? 0.12 : 1);
                track(g, wide, 26, where() / dur_s, t, tall.current, look);
              }}
            />
            <span className="times num">
              <time>{left(Math.floor(pos) * 1000)}</time>
              <time>{left(Math.floor(dur_s) * 1000)}</time>
            </span>
          </>
        )}
        {buttons && (
          <div className="keys">
            <button type="button" aria-label="Bài trước" onClick={() => act('prev')}>
              <SkipBack size={18} fill="currentColor" aria-hidden="true" />
            </button>
            <button type="button" className="primary" aria-label={playing ? 'Tạm dừng' : 'Phát tiếp'} onClick={() => act('play_pause')}>
              {playing ? <Pause size={20} fill="currentColor" aria-hidden="true" /> : <Play size={20} fill="currentColor" aria-hidden="true" />}
            </button>
            <button type="button" aria-label="Bài sau" onClick={() => act('next')}>
              <SkipForward size={18} fill="currentColor" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
