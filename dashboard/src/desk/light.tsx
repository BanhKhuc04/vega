/**
 * The light of the show (docs/design.md), in the orb's own language: many thin waves side by side, in its colours.
 * `Halo` stands around the card being read. Its waves are drawn once; then only opacity and scale move, with the voice.
 * `Trail` is behind the cards: what flies draws a ribbon of waves behind it, for the second it flies, and nothing after.
 */
import { useEffect, useRef } from 'react';
import tokens from '../../../packages/brand/tokens.json';
import { level } from './bridge';

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Whether the browser draws without a graphics card (a virtual machine, remote desktop, CI). There what is drawn queues up faster than it gets drawn, and the page stands still for seconds until all of it is done: so 5 times a second is enough, and no trails. */
export const SLOW = (() => {
  const gl = document.createElement('canvas').getContext('webgl');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const name = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return /swiftshader|llvmpipe|basic render/i.test(name);
})();
const due = new Set<(ms: number) => void>();
let clock: ReturnType<typeof setInterval> | undefined;
/** Everything that is drawn again and again is drawn on one beat, 30 times a second: drawing at each refresh of a fast screen costs several times as much. Returns how to stop. */
export function onBeat(f: (ms: number) => void): () => void {
  due.add(f);
  clock ??= setInterval(() => due.forEach((g) => g(performance.now())), SLOW ? 190 : 33);
  return () => {
    due.delete(f);
    if (due.size) return;
    clearInterval(clock);
    clock = undefined;
  };
}
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** The colour at 0..1 across the waves, deep to pale. */
export function mix(u: number, stops: readonly string[]): string {
  const c = stops.map(rgb);
  const [a, b, f] = u < 0.5 ? [c[0]!, c[1]!, u * 2] : [c[1]!, c[2]!, u * 2 - 1];
  return a.map((v, i) => Math.round(v + (b[i]! - v) * f)).join();
}
/** In both themes the dark one's: what lies behind is another program, light or dark. */
const hue = (u: number, name: 'blue' | 'violet' = 'blue') => mix(u, tokens.waves.dark[name]);

const ROOM = 26; // around the card, for its waves

/** The way once round a card's edge, clockwise from the top left. */
function edge(w: number, h: number) {
  const r = 20;
  const [a, b] = [w - 2 * r, h - 2 * r];
  const round = 2 * (a + b) + 2 * Math.PI * r;
  /** The point `s` along the card's edge, pushed `out` from it. */
  const at = (s: number, out: number): [number, number] => {
    const q = (Math.PI * r) / 2;
    const sides: [number, number, number, number][] = [[a, r, 0, 0], [b, w, r, 1], [a, w - r, h, 2], [b, 0, h - r, 3]];
    for (const [len, x, y, k] of sides) {
      const [dx, dy] = [[1, 0], [0, 1], [-1, 0], [0, -1]][k]!;
      const [nx, ny] = [dy!, -dx!];
      if (s < len) return [x + dx! * s + nx * out, y + dy! * s + ny * out];
      s -= len;
      if (s < q) {
        const t = s / r;
        const [cx, cy] = [x + dx! * len - nx * r, y + dy! * len - ny * r];
        return [cx + (nx * Math.cos(t) + dx! * Math.sin(t)) * (r + out), cy + (ny * Math.cos(t) + dy! * Math.sin(t)) * (r + out)];
      }
      s -= q;
    }
    return [r, 0 - out];
  };
  return { round, at };
}
function waves(canvas: HTMLCanvasElement, w: number, h: number, phase: number) {
  canvas.width = w + 2 * ROOM; // set: also clears it
  canvas.height = h + 2 * ROOM;
  const g = canvas.getContext('2d');
  if (!g) return;
  const { round, at } = edge(w, h);
  g.translate(ROOM, ROOM);
  const n = Math.round(round / 90); // whole waves round the card, so that the ends meet
  for (let i = 0; i < 16; i++) {
    const u = i / 15;
    const mean = 1 - Math.abs(2 * u - 1);
    g.beginPath();
    for (let s = 0; s < round; s += 6) {
      const x = (s / round) * 2 * Math.PI;
      const y = Math.sin(n * x + phase + u * 2.2) * 0.5 + Math.sin((n + 3) * x - phase * 1.6 + u * 2.8) * 0.3 + Math.sin(5 * x + phase - u * 1.4) * 0.35;
      const [px, py] = at(s, 7 + y * 9 + (u - 0.5) * 5);
      g.lineTo(px, py);
    }
    g.closePath();
    g.strokeStyle = `rgba(${hue(u, phase > 1 ? 'violet' : 'blue')},${0.22 + 0.45 * mean})`;
    g.lineWidth = 1 + 0.6 * mean;
    g.stroke();
  }
}

const AWAKE = 6000; // ms
/** `on`: this card is being read. Two sets of waves take turns in being the bright one, so they seem to flow; like the orb they come to rest when nothing is said for a while. */
export function Halo({ w, h, on }: { w: number; h: number; on: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [cw, ch] = [Math.round(w), Math.round(h)];
  useEffect(() => {
    if (!on || calm()) return;
    const sets = [...box.current!.querySelectorAll('canvas')];
    sets.forEach((c, i) => waves(c, cw, ch, 0.4 + i * 2.1));
    let [last, loud, go, t] = [0, 0, 1, 0];
    let heard = performance.now();
    return onBeat((ms) => {
      const dt = Math.min(0.1, (ms - last) / 1000);
      last = ms;
      if (level.value > 0.02) heard = ms;
      go += ((ms - heard < AWAKE ? 1 : 0) - go) * (1 - Math.exp(-dt / 0.7));
      if (go < 0.01) return;
      t += dt * go; // it slows down to a stop
      loud += (level.value - loud) * (1 - Math.exp(-dt / (level.value > loud ? 0.04 : 0.18)));
      sets.forEach((c, i) => {
        c.style.opacity = `calc(${(0.45 + 0.55 * loud) * (0.55 + 0.45 * Math.sin(t / 0.42 + i * Math.PI))} * (.1 + .9 * var(--lit, 1)))`;
        c.style.transform = `scale(${1 + 0.012 * loud * (i ? 1 : -0.4)}, ${1 + 0.02 * loud * (i ? 1 : -0.4)})`;
      });
    });
  }, [on, cw, ch]);
  return (
    <div className={`halo${on ? ' on' : ''}`} ref={box} aria-hidden="true">
      <canvas />
      <canvas />
    </div>
  );
}

/** Until when a panel stays (ms, performance.now), and how long that was when it was told. */
export interface Leaving {
  end: number;
  ms: number;
}
/** Only so long before the end does the edge burn: before that the owner reads in peace, and nothing is drawn. */
const BURN = 5000;
/**
 * A panel's lit edge. For the last seconds that the shell counts it burns down like a fuse, from the far side towards the orb at
 * `level` px down the `right` or the left side; when both ends meet there the panel goes home. Called off, it runs back.
 */
export function Edge({ w, h, right, level, leaving }: { w: number; h: number; right: boolean; level: number; leaving?: Leaving }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const lit = useRef(1);
  const [cw, ch] = [Math.round(w), Math.round(h)];
  useEffect(() => {
    const el = canvas.current!;
    const k = Math.min(2, window.devicePixelRatio || 1);
    el.width = (cw + 2 * ROOM) * k;
    el.height = (ch + 2 * ROOM) * k;
    const g = el.getContext('2d');
    if (!g) return;
    const look = getComputedStyle(el);
    const [accent, hot] = ['--accent', '--hi'].map((n) => look.getPropertyValue(n)) as [string, string];
    const { round, at } = edge(cw, ch);
    const [a, b, q] = [cw - 40, ch - 40, Math.PI * 10];
    const down = Math.max(0, Math.min(b, level - 20));
    const near = right ? a + q + down : 2 * a + 3 * q + b + (b - down);
    const spot = (s: number) => at(((s % round) + round) % round, -0.5);
    const outside = new Path2D();
    outside.rect(-ROOM, -ROOM, cw + 2 * ROOM, ch + 2 * ROOM);
    outside.roundRect(0, 0, cw, ch, 20);
    const draw = (part: number) => {
      lit.current = part;
      // the waves round it get fainter with it; without a transition, which would draw at each refresh of the screen
      el.closest('li')!.querySelector<HTMLElement>('.halo')!.style.setProperty('--lit', part.toFixed(3));
      if (calm()) el.style.opacity = String(0.15 + 0.85 * part);
      const f = calm() ? 1 : part;
      g.setTransform(k, 0, 0, k, ROOM * k, ROOM * k);
      g.clearRect(-ROOM, -ROOM, cw + 2 * ROOM, ch + 2 * ROOM);
      if (f <= 0) return;
      const line = new Path2D();
      const far = (f * round) / 2;
      const n = Math.ceil(far / 4);
      for (let i = -n; i <= n; i++) line.lineTo(...spot(near + (far * i) / n));
      if (f === 1) line.closePath();
      g.strokeStyle = accent;
      g.save();
      g.clip(outside, 'evenodd');
      for (const [width, alpha] of [[34, 0.045], [24, 0.06], [15, 0.09], [7, 0.16]] as const) {
        g.lineWidth = width;
        g.globalAlpha = alpha;
        g.stroke(line);
      }
      g.restore();
      g.lineWidth = 1.25;
      g.stroke(line);
      if (f === 1) return;
      for (const s of [near - far, near + far]) {
        const [x, y] = spot(s);
        for (const [r, alpha] of [[9, 0.14], [5, 0.35], [2.4, 1]] as const) {
          g.globalAlpha = alpha;
          g.fillStyle = hot;
          g.beginPath();
          g.arc(x, y, r, 0, 2 * Math.PI);
          g.fill();
        }
      }
      g.globalAlpha = 1;
    };
    const goal = (ms: number) => (leaving ? Math.max(0, Math.min(1, (leaving.end - ms) / Math.min(BURN, leaving.ms))) : 1);
    const [from, began] = [lit.current, performance.now()];
    let last = 0;
    draw(from);
    if (from === 1 && !leaving) return;
    const stop = onBeat((ms) => {
      const f = Math.min(1, (ms - began) / 300);
      if (f === 1 && ms - last < (calm() ? 400 : 50)) return; // burning is slow
      last = ms;
      const part = goal(ms) + (from - goal(ms)) * (1 - f) ** 2;
      if (part !== lit.current) draw(part);
      if (f === 1 && (lit.current === 0 || !leaving)) stop();
    });
    return stop;
  }, [cw, ch, right, level, leaving]);
  return (
    <div className="rim" aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  );
}

const FLIGHT = 950; // ms from a change until nothing flies any more
const TAIL = 340; // ms of its way a card leaves behind it
/** How long a panel's way back into the orb takes (panels.css says the same). */
export const HOME = 280;

/** The same way in even steps and without corners: what was seen of a fast card is only a few points, unevenly far apart. */
function even(way: { x: number; y: number }[]): [number, number][] | null {
  const far = [0];
  for (let i = 1; i < way.length; i++) far.push(far[i - 1]! + Math.hypot(way[i]!.x - way[i - 1]!.x, way[i]!.y - way[i - 1]!.y));
  const all = far.at(-1) ?? 0;
  if (all < 12) return null;
  let i = 1;
  let line = Array.from({ length: 25 }, (_, n): [number, number] => {
    const d = (all * n) / 24;
    while (i < way.length - 1 && far[i]! < d) i++;
    const f = (d - far[i - 1]!) / (far[i]! - far[i - 1]!);
    return [way[i - 1]!.x + (way[i]!.x - way[i - 1]!.x) * f, way[i - 1]!.y + (way[i]!.y - way[i - 1]!.y) * f];
  });
  for (let r = 0; r < 4; r++) line = line.map((p, n) => (n % 24 ? [0, 1].map((c) => (line[n - 1]![c]! + 2 * p[c]! + line[n + 1]![c]!) / 4) as [number, number] : p));
  return line;
}

/** `beat` changes when the cards fly. The one with data-p="0" draws its trail; on the way in and out all of them do. */
export function Trail({ w, h, beat, all }: { w: number; h: number; beat: string; all: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const known = useRef(new WeakSet<Element>()); // the timers that have landed: one that only makes room draws no trail
  useEffect(() => {
    const el = canvas.current!; // a frame may still come after it has left the page
    const g = el.getContext('2d');
    if (!g || calm() || SLOW) return;
    const began = performance.now();
    const ways = new Map<Element, { ms: number; x: number; y: number }[]>();
    let raf = 0;
    const frame = () => {
      const ms = performance.now();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, w, h);
      if (ms - began > FLIGHT || !el.isConnected) return;
      raf = requestAnimationFrame(frame);
      const o = el.getBoundingClientRect();
      for (const card of el.parentElement!.querySelectorAll(all ? 'li:not([hidden], [data-swap], [data-phase="old"]) article, li[data-phase="out"] article' : '[data-p="0"] article')) {
        if (known.current.has(card) && card.parentElement!.matches('.timer:not([data-phase])')) continue;
        const b = card.getBoundingClientRect();
        // on the way back the tail shortens with what is left of the way, so it is in the orb when the card is
        const tail = card.parentElement!.dataset.phase === 'out' ? Math.min(TAIL, (HOME - ms + began) * 0.55) : TAIL;
        const way = (ways.get(card) ?? []).filter((p) => ms - p.ms < tail);
        const here = { ms, x: b.x + b.width / 2 - o.x, y: b.y + b.height / 2 - o.y };
        const back = way.at(-1);
        if (!back || Math.hypot(here.x - back.x, here.y - back.y) > 2) way.push(here);
        ways.set(card, way);
        const line = even(way);
        if (!line) continue;
        const wide = Math.min(b.height * 0.42, 70);
        const end = line.length - 1;
        for (let i = 0; i < 18; i++) {
          const u = i / 17;
          const mean = 1 - Math.abs(2 * u - 1);
          for (let k = 1; k <= end; k++) {
            const point = (j: number): [number, number] => {
              const [p, q] = [line[Math.max(0, j - 1)]!, line[Math.min(end, j + 1)]!];
              const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
              const f = j / end; // 0 at the tail's end: a point; 1 at the card
              const off = ((u - 0.5) * 1.5 + Math.sin(f * 7 + u * 4 - ms / 70) * 0.45) * wide * f ** 1.3;
              return [line[j]![0] - ((q[1] - p[1]) / len) * off, line[j]![1] + ((q[0] - p[0]) / len) * off];
            };
            g.beginPath();
            g.moveTo(...point(k - 1));
            g.lineTo(...point(k));
            g.strokeStyle = `rgba(${hue(u, i % 3 ? 'blue' : 'violet')},${(k / end) * (0.3 + 0.6 * mean)})`;
            g.lineWidth = 1 + 1.6 * mean;
            g.stroke();
          }
        }
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      for (const card of ways.keys()) known.current.add(card);
    };
  }, [w, h, beat, all]);
  return <canvas className="trail" ref={canvas} width={w} height={h} aria-hidden="true" />;
}
