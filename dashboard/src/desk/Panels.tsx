/**
 * The panels over the programs (brief 0053, docs/design.md): the day, the weather, the timers, a reminder, the PC and the
 * home in numbers, the music, a list. Same window, same flight and same light as the cards of Show.tsx: a panel comes out
 * of the orb and goes back into it. One large panel at a time beside the orb; the timers stand in a column over (or under)
 * it. What is shown comes from the brain and from Windows: it goes in as text, a cover only as a JPEG or PNG in the message.
 */
import './panels.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlarmClock, Bell, CalendarDays, Check, Flag, GraduationCap, ListTodo, Music, Pause, Pin, Play, SkipBack, SkipForward, Square, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { PcPanelBody } from '@vega/contract';
import type { Desk, PanelAct } from './bridge';
import { Edge, HOME, Halo, Trail, calm, mix } from './light';
import type { Leaving } from './light';
import { Dial, Num, Waves, show, stops, theme } from './ring';
import type { Hue } from './ring';
import { Sky, sky } from './sky';
import { daysTo, dayOf, dateText, vnd } from './text';
import { Week } from './Week';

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
/** Something with a place in the page, in CSS pixels. */
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** What VEGAS speaks about just now: items by their number, or a part of the weather. */
type Lit = (number | 'weather' | 'rain')[];
interface Board {
  key: string;
  /** The shell's name for it. */
  id: string;
  panel: Panel;
  /** When it came (ms), for a song that plays on. */
  since: number;
  /** out: on its way back into the orb; old: under the panel that takes its place. */
  phase?: 'out' | 'old';
  /** It took the place of another panel, which stood here: it grows out of that one, not out of the orb. */
  from?: Box;
  /** The owner has answered the reminder; the panel says so before it goes. */
  said?: 'done' | 'snooze';
  /** The shell counts: until then it stays. */
  leaving?: Leaving;
  /** The owner has clicked on it: it stays. */
  kept?: boolean;
  lit?: Lit;
  /** What must stay in sight, from the moment it came. */
  avoid?: Box;
}

const EDGE = 24;
const GAP = 12;
/** How long one panel takes to become the next one. */
const SWAP = 420;
/** How long an answered reminder shows that it was heard. */
const HEARD = { done: 480, snooze: 1500 };
/** A timer that has run out shines this long, whether or not the brain has already taken it off its list. */
export const SHINE = 6000;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(v, high));

/** 9:58, or 1:05:00 from an hour on. The last second reads 0:01. */
export function left(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}
const ideal = (p: Panel): number => {
  switch (p.kind) {
    case 'weather':
      return 580;
    case 'day':
      return 520;
    case 'gauges':
      return Math.max(340, dials(p.items.length) * 148 + 48);
    case 'remind':
      return 500;
    case 'music':
      return 560;
    case 'list':
      return 440;
    case 'week':
      return 740;
    case 'due':
    case 'rows':
    case 'spend':
      return 500;
    case 'fact':
      return 460;
  }
};
/** How many dials stand side by side. */
export const dials = (n: number) => (n <= 4 ? n : Math.ceil(n / 2));

/**
 * Where a panel `h` high and up to `want` wide stands in a W × H window: on the free side of the orb, level with it. Where
 * that would cover `avoid` (the text cursor or the mouse) it stands over it, under it, or farther from the orb; when it has
 * no room there either, where it covers least.
 */
export function stand(W: number, H: number, orb: Spot, want: number, h: number, avoid?: Box): { x: number; y: number; w: number } {
  const [right, low] = [orb.x > W / 2, orb.y > H / 2];
  const clear = orb.r + EDGE + GAP;
  const w = Math.min(want, (right ? orb.x : W - orb.x) - clear - EDGE);
  const home = { w, x: right ? orb.x - clear - w : orb.x + clear, y: clamp(low ? orb.y + orb.r - h : orb.y - orb.r, EDGE, Math.max(EDGE, H - EDGE - h)) };
  if (!avoid) return home;
  const covers = (p: typeof home) => Math.max(0, Math.min(p.x + w, avoid.x + avoid.w) - Math.max(p.x, avoid.x)) * Math.max(0, Math.min(p.y + h, avoid.y + avoid.h) - Math.max(p.y, avoid.y));
  const [over, under] = [avoid.y - GAP - h, avoid.y + avoid.h + GAP];
  const ways = [home, { ...home, y: low ? over : under }, { ...home, y: low ? under : over }, { ...home, x: right ? avoid.x - GAP - w : avoid.x + avoid.w + GAP }];
  const free = ways.filter((p) => p.x >= EDGE && p.x + w <= W - EDGE && (p === home || (p.y >= EDGE && p.y + h <= H - EDGE)));
  return free.reduce((best, p) => (covers(p) < covers(best) ? p : best), home);
}
/** The timers' column: the dial's size and the top of each, the first one next to the orb. The size is the one with which three have room: it does not change as one goes. */
export function column(H: number, orb: Spot, n: number): { size: number; tops: number[] } {
  const low = orb.y > H / 2;
  const clear = orb.r + EDGE;
  const free = (low ? orb.y : H - orb.y) - clear - GAP;
  const LABEL = 30;
  const size = clamp(Math.floor(free / 3) - LABEL - GAP, 56, 108);
  return { size, tops: Array.from({ length: n }, (_, i) => (low ? orb.y - clear - (i + 1) * (size + LABEL) - i * GAP : orb.y + clear + i * (size + LABEL + GAP))) };
}

/** Every timer that is to be seen at `now`: the brain's, and one it has taken off because it ran out, while it shines. */
export function standing(items: Timer[], before: Timer[], now: number): Timer[] {
  return [...items, ...before.filter((t) => t.end <= now + 1500 && !items.some((i) => i.id === t.id))].filter((t) => now < t.end + SHINE).slice(0, 3);
}

/** `next` says the same thing as `was`, in newer words: the panel stays and only what changed moves. */
export function same(was: Panel, next: Panel): boolean {
  if (was.kind === 'music' && next.kind === 'music') return true;
  if (was.kind === 'gauges' && next.kind === 'gauges') return was.title === next.title && was.items.map((i) => i.label).join() === next.items.map((i) => i.label).join();
  return was.kind === 'weather' && next.kind === 'weather' && was.title === next.title && was.weather.rain?.length === next.weather.rain?.length;
}
/** Until `at` ("14:00") from `now`, both of today. */
export function until(at: string, now: Date): string {
  const min = Number(at.slice(0, 2)) * 60 + Number(at.slice(3)) - now.getHours() * 60 - now.getMinutes();
  const [h, m] = [Math.floor(min / 60), min % 60];
  return min <= 0 ? 'ngay bây giờ' : `còn ${[h && `${h} giờ`, m && `${m} phút`].filter(Boolean).join(' ')}`;
}

/** What the shell says is on the screen. `box`: where the panel is at this moment. */
function usePanels(box: () => Box | undefined) {
  const [boards, setBoards] = useState<Board[]>([]);
  const [timers, setTimers] = useState<Timer[]>([]);
  const [orb, setOrb] = useState<Spot | null>(null);
  const [counts, setCounts] = useState(false);
  useEffect(() => {
    let n = 0;
    const change = (id: string | undefined, d: Partial<Board>) => setBoards((all) => all.map((b) => (b.phase || (id !== undefined && b.id !== id) ? b : { ...b, ...d })));
    const panel = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; panel: Panel | null; orb?: Spot; avoid?: [number, number, number, number] }>).detail;
      if (d.orb) setOrb(d.orb);
      if (!d.panel) return leave(true);
      const [x, y, w, h] = d.avoid ?? [];
      const next: Board = { key: `${d.id} ${n++}`, id: d.id, panel: d.panel, since: performance.now(), from: box(), avoid: h === undefined ? undefined : { x: x!, y: y!, w: w!, h } };
      setBoards((all) => {
        const up = all.find((b) => b.phase !== 'old'); // also one that has just begun its way back
        if (up && same(up.panel, next.panel)) return all.map((b) => (b === up ? { ...b, ...(b.id === d.id ? {} : { id: d.id, leaving: undefined, kept: false, lit: undefined }), panel: next.panel, since: next.since, phase: undefined } : b));
        return up && next.from ? [{ ...up, phase: 'old' }, next] : [{ ...next, from: undefined }];
      });
    };
    const clocks = (e: Event) => {
      const d = (e as CustomEvent<{ items: Of<'timers'>['items']; orb?: Spot }>).detail;
      const items = d.items.map((t) => ({ ...t, start: Date.parse(t.start), end: Date.parse(t.end) }));
      if (d.orb) setOrb(d.orb);
      setTimers((before) => standing(items, before, Date.now()));
    };
    const leaving = (e: Event) => {
      const { ms, kept = false } = (e as CustomEvent<{ ms: number | null; kept?: boolean }>).detail;
      setCounts(true);
      change(undefined, { kept, leaving: ms === null ? undefined : { ms: Math.max(1, ms), end: performance.now() + ms } });
    };
    const lit = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; lit: Lit | null }>).detail;
      change(d.id, { lit: d.lit?.length ? d.lit : undefined });
    };
    const cards = (e: Event) => (e as CustomEvent<{ at: number | null }>).detail.at !== null && leave(); // an answer's cards go first
    const on = Object.entries({ 'vega:panel': panel, 'vega:leaving': leaving, 'vega:panel-lit': lit, 'vega:timers': clocks, 'vega:show': cards });
    on.forEach(([name, f]) => window.addEventListener(name, f));
    return () => on.forEach(([name, f]) => window.removeEventListener(name, f));
  }, []);
  /** Back into the orb. `polite`: not before an answered reminder has said so. */
  const leave = (polite = false) => setBoards((all) => (all.some((b) => !b.phase && !(polite && b.said)) ? all.map((b) => (b.phase ? b : { ...b, phase: 'out' })) : all));
  useEffect(() => {
    const ids = boards.flatMap((b) => {
      if (b.phase) return setTimeout(() => setBoards((all) => all.filter((x) => x !== b)), b.phase === 'out' ? HOME : SWAP);
      return b.said ? setTimeout(leave, HEARD[b.said]) : [];
    });
    return () => ids.forEach(clearTimeout);
  }, [boards]);
  const answer = (said: 'done' | 'snooze') => setBoards((all) => all.map((b) => (b.phase ? b : { ...b, said })));
  return { boards, timers, orb, counts, leave, answer };
}

/** The time, each second (or each `step` ms) on the second while `on`. */
function useSecond(on: boolean, step = 1000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    let id = 0;
    const tick = () => {
      setNow(Date.now());
      id = window.setTimeout(tick, step - (Date.now() % step));
    };
    tick();
    return () => clearTimeout(id);
  }, [on, step]);
  return on ? now : Date.now();
}

/** Everything over the programs but the cards; `busy`: those are there, the timers wait in the orb. */
export function Panels({ desk, busy }: { desk: Desk | null; busy: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  const { boards, timers, orb: at, counts, leave, answer } = usePanels(() => {
    const b = list.current?.querySelector('li:not([data-phase="old"]) > article[data-key]')?.getBoundingClientRect();
    return b && { x: b.x, y: b.y, w: b.width, h: b.height };
  });
  const [{ W, H }, setSize] = useState(() => ({ W: window.innerWidth, H: window.innerHeight }));
  const [heights, setHeights] = useState<Record<string, number>>({});
  const now = useSecond(timers.length > 0 && !busy);
  const orb = at ?? { x: W - 124, y: H - 124, r: 60 };
  const open = boards.find((b) => !b.phase);
  const over = useRef<HTMLDivElement>(null); // the light under the mouse
  const flown = useRef('');
  const [seen, setSeen] = useState<Timer[]>([]); // also the ones on their way back
  const here = busy ? [] : standing(timers, [], now);
  const ids = here.map((t) => t.id).join();
  // always in the same order: one that is moved in the page would jump
  const all = [...here, ...seen.filter((t) => !here.some((i) => i.id === t.id))].sort((a, b) => a.id - b.id);
  useEffect(() => {
    const id = setTimeout(() => setSeen(here), HOME);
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
  // one panel becomes the next: both go from where the old one is to where the new one stands, the new one on top
  useLayoutEffect(() => {
    const h = open && heights[open.key];
    if (!open?.from || !h || flown.current === open.key) return;
    flown.current = open.key;
    if (calm()) return;
    const [a, b] = [open.from, { ...place(open), h }];
    for (const el of list.current!.querySelectorAll<HTMLElement>('li:is([data-swap], [data-phase="old"]) > *')) {
      const [w, tall] = [el.offsetWidth, el.parentElement!.querySelector('article')!.offsetHeight];
      const at = (q: Box) => `translateY(${q.y}px) scale(${q.w / w}, ${q.h / tall})`;
      const how: KeyframeAnimationOptions = { duration: SWAP - 20, easing: 'cubic-bezier(.25, .9, .3, 1)', fill: el.closest('[data-phase]') ? 'forwards' : 'none' };
      el.animate([{ transform: at(a) }, { transform: at(b) }], how);
      if (el.matches('article')) el.parentElement!.animate([{ transform: `translateX(${a.x}px)` }, { transform: `translateX(${b.x}px)` }], how);
    }
  });
  const act = (what: PanelAct, id?: number) => {
    // at once: the shell's answer comes a moment later
    if (what === 'close') leave();
    if (what === 'done' || what === 'snooze') answer(what);
    if (id === undefined) desk?.panel?.(what);
    else desk?.panel?.(what, id);
  };

  const { size, tops } = column(H, orb, here.length);
  const place = (b: Board) => stand(W, H, orb, ideal(b.panel), heights[b.key] ?? 300, b.avoid);
  const solid = JSON.stringify(
    busy ? null : [...(open && !open.said && heights[open.key] ? [place(open)].map((p) => [p.x, p.y, p.w, heights[open.key]!]) : []), ...here.map((_, i) => [orb.x - size / 2, tops[i]!, size, size + 26])].map((r) => r.map(Math.round)),
  );
  const told = useRef('[]');
  useEffect(() => {
    if (solid === 'null') return void (told.current = ''); // the cards say it now
    if (solid !== told.current) desk?.solid?.(JSON.parse((told.current = solid)) as number[][]);
  }, [solid, desk]);

  if (!boards.length && !all.length) return null;
  /** `h`: how high it is, for the point in the orb's middle that it shrinks to. */
  const spot = (x: number, y: number, w: number, h: number) => ({ '--w': `${w}px`, '--h': `${h}px`, '--x': `${Math.round(x)}px`, '--y': `${Math.round(y)}px` }) as React.CSSProperties;
  const home = boards.some((b) => b.phase === 'out');
  return (
    <section className="show panels" aria-label="Bảng của VEGAS">
      <div className="deck" data-side={orb.x > W / 2 ? 'right' : 'left'} style={{ width: W, height: H, '--ox': `${orb.x}px`, '--oy': `${orb.y}px` } as React.CSSProperties}>
        <Trail w={W} h={H} beat={`${boards.filter((b) => b.phase === 'out' || (!b.phase && !b.from)).map((b) => `${b.key} ${b.phase}`).join()} ${ids}`} all />
        {((open && !open.from) || home) && [0, 1].map((n) => (
          <div key={`${home} ${open?.key} ${n}`} className={home ? 'home' : 'launch'} style={{ left: orb.x - 2 * orb.r, top: orb.y - 2 * orb.r }}>
            <Burst n={n} size={4 * orb.r} hue="violet" />
          </div>
        ))}
        <ol ref={list}>
          {boards.map((b) => {
            const { x, y, w } = place(b);
            const h = heights[b.key] ?? 300;
            return (
              <li key={b.key} data-phase={b.phase} data-swap={b.from ? '' : undefined} style={spot(x, y, w, h)} inert={!!b.phase}>
                <Halo w={w} h={h} on={!b.phase && !!heights[b.key]} />
                <article
                  data-key={b.key}
                  data-kind={b.panel.kind}
                  data-lit={b.lit ? '' : undefined}
                  style={{ maxHeight: H - 2 * EDGE }}
                  onClick={(e) => (e.target as Element).closest('button') || act('keep')}
                  onPointerMove={(e) => {
                    const o = e.currentTarget.getBoundingClientRect();
                    if (over.current) over.current.style.transform = `translate(${e.clientX - o.x}px, ${e.clientY - o.y}px)`;
                  }}
                >
                  <Body panel={b.panel} w={w} since={b.since} said={b.said} lit={b.lit} act={act} buttons={!!desk?.panel} />
                  <div className="sheen" aria-hidden="true">
                    <div ref={b === open ? over : undefined} />
                  </div>
                  {desk?.panel && counts && !b.said && (
                    <button type="button" className="shut pin" aria-label="Giữ bảng" aria-pressed={!!b.kept} onClick={() => act('keep')}>
                      <Pin size={15} fill={b.kept ? 'currentColor' : 'none'} aria-hidden="true" />
                    </button>
                  )}
                  {desk?.panel && b.panel.kind !== 'remind' && (
                    <button type="button" className="shut" aria-label="Đóng bảng" onClick={() => act('close')}>
                      <X size={16} aria-hidden="true" />
                    </button>
                  )}
                </article>
                <Edge w={w} h={h} right={orb.x > W / 2} level={Math.round(orb.y - y)} leaving={b.leaving} />
              </li>
            );
          })}
          {all.map((t) => {
            const i = here.findIndex((x) => x.id === t.id);
            return (
              <li key={`t${t.id}`} className="timer" data-phase={i < 0 ? 'out' : undefined} style={spot(orb.x - 100, tops[Math.max(0, i)] ?? orb.y, 200, size)} inert={i < 0}>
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

interface Hands {
  act: (what: PanelAct) => void;
  buttons: boolean;
}
/** The class of a part of a panel that a spoken sentence may be about. */
const part = (lit: Lit | undefined, ...of: Lit) => `part${of.some((p) => lit?.includes(p)) ? ' lit' : ''}`;

function Body({ panel, w, since, said, lit, act, buttons }: Hands & { panel: Panel; w: number; since: number; said?: Board['said']; lit?: Lit }) {
  switch (panel.kind) {
    case 'day':
      return <Day panel={panel} w={w} lit={lit} />;
    case 'weather':
      return <Weather panel={panel} w={w} lit={lit} />;
    case 'remind':
      return <Remind panel={panel} said={said} act={act} buttons={buttons} />;
    case 'gauges':
      return <Gauges panel={panel} lit={lit} />;
    case 'list':
      return <List panel={panel} lit={lit} />;
    case 'week':
      return (
        <div className="week-of">
          <h2>{panel.title}</h2>
          <Week now={Date.now()} days={panel.days.map((d) => ({ at: dayOf(d.day), classes: d.items.map((c, id) => ({ id, subject: c.text, room: c.room ?? null, start: c.start, end: c.end, off: !!c.off })) }))} />
        </div>
      );
    case 'due':
      return <Due panel={panel} lit={lit} />;
    case 'spend':
      return <Spend panel={panel} lit={lit} />;
    case 'rows':
      return <Rows panel={panel} lit={lit} />;
    case 'fact':
      return <Fact panel={panel} w={w} />;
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

function Day({ panel: { title, items, weather }, w, lit }: { panel: Of<'day'>; w: number; lit?: Lit }) {
  const now = new Date(useSecond(true, 60_000));
  const clock = now.toTimeString().slice(0, 5);
  // the panel does not say which day it is: only its title does
  const today = /^hôm nay/i.test(title);
  const next = today ? items.findIndex((i) => i.at && i.at >= clock) : -1;
  /** Now stands before this one; -1: nothing has an hour. */
  const here = !today ? -1 : next !== -1 ? next : items.findLastIndex((i) => i.at) + 1 || -1;
  const mark = (
    <li key="now" className="mark" style={{ '--i': here } as React.CSSProperties}>
      <time>{clock}</time>
      <i />
      <span>Bây giờ</span>
    </li>
  );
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
          <span className={`now ${part(lit, 'weather', 'rain')}`}>
            <b>
              <Num value={weather.now} start={weather.now - 2} />°
            </b>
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
            return [
              i === here && mark,
              <li key={i} data-what={it.what} className={`${part(lit, i)} ${i === next ? 'next' : today && it.at && it.at < clock ? 'past' : ''}`} style={{ '--i': i } as React.CSSProperties}>
                <time>{it.at ?? ''}</time>
                <i>
                  <Icon size={16} aria-hidden="true" />
                </i>
                <span className="what">
                  <b>{it.text}</b>
                  <span>{i === next ? `${name} · ${until(it.at!, now)}` : name}</span>
                </span>
              </li>,
            ];
          })}
          {here === items.length && mark}
        </ul>
      ) : (
        <span className="none">Không có lịch, không có hạn nộp. Sếp nghỉ ngơi nhé.</span>
      )}
    </>
  );
}

function Weather({ panel: { title, weather }, w, lit }: { panel: Of<'weather'>; w: number; lit?: Lit }) {
  const rain = weather.rain ?? [];
  const most = rain.reduce((a, b) => (b.pct > a.pct ? b : a), { at: '', pct: 0 });
  const h = rain.length ? 396 : 250;
  return (
    <div className="weather over-sky" style={{ height: h }}>
      <Sky code={weather.code} night={isNight(title)} w={w} h={h} />
      <h2>{title}</h2>
      <b className={`big ${part(lit, 'weather')}`}>
        <Num value={weather.now} start={weather.now - 2} />°
      </b>
      <span className={`words-of ${part(lit, 'weather')}`}>
        <b>{sky(weather.code)[1]}</b>
        {show(weather.min)}° đến {show(weather.max)}°
      </span>
      {rain.length > 0 && (
        <div className={`hours ${part(lit, 'rain')}`}>
          <span>{most.pct >= 30 ? `Dễ mưa nhất lúc ${most.at}` : 'Ít khả năng mưa'}</span>
          <ul>
            {rain.map((r, i) => (
              <li key={r.at} className={r === most && most.pct >= 30 ? 'most' : undefined} style={{ '--i': i, '--v': Math.max(0.05, r.pct / 100) } as React.CSSProperties}>
                <span>{show(r.pct)}%</span>
                <i />
                <time>{r.at}</time>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** One timer beside the orb. Between two seconds its waves stand still; they move as it comes, in its last ten seconds and when it is over. Those ten seconds fill the ring once more, each of them a beat. */
function Clock({ timer: { text, start, end }, size, now, stop }: { timer: Timer; size: number; now: number; stop?: () => void }) {
  const [came, setCame] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setCame(false), 2500);
    return () => clearTimeout(id);
  }, []);
  const rest = end - now;
  const [over, last] = [rest <= 0, rest <= 10_000];
  const all = last ? 10_000 : Math.max(1, end - start);
  const second = Math.ceil(rest / 1000);
  const slow = !came && !last;
  return (
    <div className={`clock-of${over ? ' over' : last ? ` last beat${second % 2}` : ''}`} style={{ '--size': `${size}px` } as React.CSSProperties}>
      {over && [0, 1, 2].map((i) => <Burst key={i} n={i} size={size} hue="gold" />)}
      {/* a second of a short timer is a step that is seen: that one runs smoothly */}
      <Dial size={size} part={over ? 1 : () => clamp((end - Date.now()) / all, 0, 1)} hue={over ? 'gold' : last ? 'violet' : 'blue'} alive={!slow || all < 270_000} slow={slow} still={!came} at={second} swing={over ? 0.11 : undefined}>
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

/** A ring of waves that leaves the dial of a timer that is over, or the orb as a panel leaves it, or closes round the orb as one comes home; panels.css moves it. */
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

function Remind({ panel: { text, at }, said, act, buttons }: Hands & { panel: Of<'remind'>; said?: Board['said'] }) {
  const when = useRef('');
  if (said === 'snooze') when.current ||= new Date(Date.now() + 600_000).toTimeString().slice(0, 5);
  const Icon = said === 'done' ? Check : said ? AlarmClock : Bell;
  return (
    <div className="remind" role="alert" data-said={said}>
      <Dial size={104} part={1} hue={said === 'done' ? 'teal' : said ? 'blue' : 'gold'} alive swing={0.1}>
        <i key={said} className="icon">
          <Icon className={said ? undefined : 'bell'} size={said === 'done' ? 44 : 34} strokeWidth={said === 'done' ? 2.5 : 1.75} aria-hidden="true" />
        </i>
      </Dial>
      <span className="what">
        <span>Em nhắc sếp · {at}</span>
        <h2>{text}</h2>
      </span>
      {buttons && (
        <div className="acts" inert={!!said}>
          <button type="button" className="primary" onClick={() => act('done')}>
            <Check size={17} aria-hidden="true" /> Xong
          </button>
          <button type="button" onClick={() => act('snooze')}>
            Nhắc lại sau 10 phút
          </button>
        </div>
      )}
      {said && <p className="heard">{said === 'done' ? 'Xong rồi ạ' : `Em nhắc lại lúc ${when.current}`}</p>}
    </div>
  );
}

const LEVEL: Record<Of<'gauges'>['items'][number]['level'], [Hue, string]> = { ok: ['blue', ''], warn: ['gold', 'Nên để ý'], bad: ['red', 'Quá mức'] };

function Gauges({ panel: { title, items }, lit }: { panel: Of<'gauges'>; lit?: Lit }) {
  return (
    <>
      <h2>{title}</h2>
      <ul style={{ gridTemplateColumns: `repeat(${dials(items.length)}, minmax(0, 1fr))` }}>
        {items.map((g, i) => {
          const [hue, level] = LEVEL[g.level];
          const word = level && /trống|free/.test(g.unit) ? 'Sắp đầy' : level; // less room is what is wrong, not too much
          const digits = Math.abs(g.value) < 100 ? 1 : 0;
          return (
            <li key={i} className={part(lit, i)} data-level={g.level} style={{ '--i': i } as React.CSSProperties}>
              <Dial size={132} part={g.pct === undefined ? 1 : g.pct / 100} hue={hue} alive>
                <b style={{ fontSize: show(g.value, digits).length > 4 ? 24 : 32 }}>
                  <Num value={g.value} digits={digits} />
                </b>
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

function List({ panel: { title, items }, lit }: { panel: Of<'list'>; lit?: Lit }) {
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
            <li key={i} className={`${part(lit, i)}${it.done ? ' done' : ''}`} style={{ '--i': i } as React.CSSProperties}>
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

/** Each deadline with its days in a ring: a ring of two weeks that runs out. */
function Due({ panel: { title, items }, lit }: { panel: Of<'due'>; lit?: Lit }) {
  const now = Date.now();
  return (
    <>
      <h2>{title}</h2>
      <ul>
        {items.map((it, i) => {
          const n = daysTo(dayOf(it.day), now);
          return (
            <li key={i} className={part(lit, i)} style={{ '--i': i } as React.CSSProperties}>
              <Dial size={68} part={clamp(n / 14, 0.04, 1)} hue={n < 0 ? 'red' : n <= 2 ? 'gold' : 'blue'} alive={i === 0}>
                <b>{n < 0 ? '!' : <Num value={n} start={n + 3} />}</b>
              </Dial>
              <span className="what">
                <b>{it.text}</b>
                <span>
                  {n < 0 ? 'Đã qua hạn' : n === 0 ? 'Hôm nay là hạn' : n === 1 ? 'Ngày mai là hạn' : `Còn ${n} ngày`} · {dateText(dayOf(it.day))}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** The money in a ring, a piece and a colour for each kind; what the colour means is written beside it. */
function Spend({ panel: { title, items }, lit }: { panel: Of<'spend'>; lit?: Lit }) {
  const total = items.reduce((a, i) => a + i.vnd, 0);
  let from = 0;
  return (
    <>
      <h2>{title}</h2>
      <div className="spent">
        <div className="ring">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            {items.map((it, i) => {
              const share = (it.vnd / total) * 100;
              const gap = items.length > 1 ? Math.min(1.2, share / 2) : 0;
              const arc = <circle key={i} cx="50" cy="50" r="41" pathLength="100" strokeDasharray={`${share - gap} 100`} strokeDashoffset={-from} />;
              from += share;
              return arc;
            })}
          </svg>
          <span>
            Tổng
            <b className="num">{vnd(total)}</b>
          </span>
        </div>
        <ul>
          {items.map((it, i) => (
            <li key={i} className={part(lit, i)}>
              <i aria-hidden="true" />
              <span>{it.text}</span>
              <b className="num">{vnd(it.vnd)}</b>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

function Rows({ panel: { title, items }, lit }: { panel: Of<'rows'>; lit?: Lit }) {
  const timed = items.some((i) => i.at);
  return (
    <>
      <h2>{title}</h2>
      <ul data-timed={timed || undefined} className={items.length > 6 ? 'tight' : undefined}>
        {items.map((it, i) => (
          <li key={i} className={part(lit, i)} style={{ '--i': i } as React.CSSProperties}>
            <time>{timed ? it.at : i + 1}</time>
            <span className="what">
              <b>{it.text}</b>
              {it.note && <span>{it.note}</span>}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** One number or date, as large as it fits, over the waves. */
function Fact({ panel: { title, value, note }, w }: { panel: Of<'fact'>; w: number }) {
  const look = theme();
  return (
    <div className="fact">
      <Waves w={w} h={88} alive at="" className="band" draw={(g, t) => band(g, w, 88, t, look)} />
      <h2>{title}</h2>
      <b className="num" style={{ fontSize: clamp(Math.floor((w - 48) / (value.length * 0.56)), 30, 84) }}>
        {value}
      </b>
      {note && <p>{note}</p>}
    </div>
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

/** What was there goes out one way (`way`: 1 left, -1 right), and what comes follows it. */
function Pass({ id, way = 1, className, children }: { id: string; way?: number; className: string; children: React.ReactNode }) {
  const before = useRef(children);
  const [now, setNow] = useState<{ id: string; way: number; old?: React.ReactNode; was?: string }>({ id, way });
  if (now.id !== id) setNow({ id, way, old: calm() ? undefined : before.current, was: now.id });
  useEffect(() => void (before.current = children));
  useEffect(() => {
    if (!now.old) return;
    const t = setTimeout(() => setNow((n) => ({ ...n, old: undefined })), 460);
    return () => clearTimeout(t);
  }, [now.id]); // which stands for `now.old`
  return (
    <div className={`pass ${className}`} style={{ '--way': now.way } as React.CSSProperties}>
      {now.old && (
        <div key={now.was} className="old" aria-hidden="true">
          {now.old}
        </div>
      )}
      <div key={now.id} className={now.was === undefined ? undefined : 'new'}>
        {children}
      </div>
    </div>
  );
}
/** True for `ms` longer than `on`. */
function useLonger(on: boolean, ms: number): boolean {
  const [still, setStill] = useState(on);
  useEffect(() => {
    if (on) return setStill(true);
    const id = setTimeout(() => setStill(false), ms);
    return () => clearTimeout(id);
  }, [on, ms]);
  return on || still;
}
/** A cover's colours, a few points of it drawn large: the panel's background. */
function Tint({ art }: { art: string }) {
  const el = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const img = new Image();
    img.onload = () => el.current?.getContext('2d')?.drawImage(img, 0, 0, 6, 4);
    img.src = art;
  }, [art]);
  return <canvas ref={el} width={6} height={4} />;
}

function Playing({ song, since, w, act, buttons }: Hands & { song: Song; since: number; w: number }) {
  const { title, artist, app, playing, dur_s } = song;
  const [bad, setBad] = useState<string>();
  const art = cover(song.art) === bad ? undefined : cover(song.art);
  const tall = useRef(playing ? 1 : 0);
  const moves = useLonger(playing, 900); // the waves lie down, they do not stop
  const [, tick] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [playing]);
  const where = () => Math.min(dur_s, song.pos_s + (playing ? (performance.now() - since) / 1000 : 0));
  const pos = where();
  const look = theme();
  // its own shape, a video's is wide, and never larger than it is: that would blur it
  const [size, setSize] = useState({ w: 144, h: 144 });
  const box = art ? size : { w: 144, h: 144 };
  const wide = w - box.w - 32 - 24;
  const id = `${title}\n${artist}`;
  const way = useRef(1); // where the next song comes from
  useEffect(() => void (way.current = 1), [id]);
  const skip = (what: 'prev' | 'next') => () => {
    way.current = what === 'prev' ? -1 : 1;
    act(what);
  };
  return (
    <div className="music" style={{ '--cw': `${box.w}px`, '--ch': `${box.h}px` } as React.CSSProperties}>
      <Pass id={art ?? ''} className="tint">
        {art && <Tint art={art} />}
      </Pass>
      <Pass id={art ?? (song.art ? 'bad' : id)} way={way.current} className="cover">
        {art ? (
          <img
            src={art}
            alt=""
            onError={() => setBad(art)}
            onLoad={({ currentTarget: i }) => {
              const k = Math.min(224 / i.naturalWidth, 144 / i.naturalHeight, 1 / devicePixelRatio);
              setSize({ w: Math.round(i.naturalWidth * k), h: Math.round(i.naturalHeight * k) });
            }}
          />
        ) : (
          <>
            <Waves w={144} h={144} alive={moves} rest={66} at="" draw={(g, t) => band(g, 144, 144, t, 'dark', false)} />
            <Music size={36} aria-hidden="true" />
          </>
        )}
      </Pass>
      <div className="song">
        <span className="from">{playing ? `Đang phát · ${app}` : `Đang dừng · ${app}`}</span>
        <Pass id={id} way={way.current} className="titles">
          <h2>{title}</h2>
          <span className="by">{artist}</span>
        </Pass>
        {dur_s > 0 && (
          <>
            <Waves
              w={wide}
              h={26}
              alive={moves}
              rest={66}
              at={`${playing} ${song.pos_s} ${title}`}
              draw={(g, t) => {
                tall.current += ((playing ? 1 : 0) - tall.current) * (moves && !calm() ? 0.12 : 1);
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
            <button type="button" aria-label="Bài trước" onClick={skip('prev')}>
              <SkipBack size={18} fill="currentColor" aria-hidden="true" />
            </button>
            <button type="button" className="primary" data-playing={playing} aria-label={playing ? 'Tạm dừng' : 'Phát tiếp'} onClick={() => act('play_pause')}>
              <Pause size={20} fill="currentColor" aria-hidden="true" />
              <Play size={20} fill="currentColor" aria-hidden="true" />
            </button>
            <button type="button" aria-label="Bài sau" onClick={skip('next')}>
              <SkipForward size={18} fill="currentColor" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
