/**
 * The orb's waves in two more shapes (docs/design.md), for the panels: a ring that fills as far as a number goes, and a
 * line that fills as far as a song has played. Plain canvas: `alive` draws 30 times a second, else once for each change.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import tokens from '../../../packages/brand/tokens.json';
import { calm, mix, onBeat } from './light';

const TURN = 2 * Math.PI;
/** The warning's waves, made from the tokens' `warn`, which has no waves of its own. */
const GOLD = { dark: ['#C9721B', '#FFC266', '#FFF0D2'], light: ['#E8AE4C', '#B97500', '#7E4B00'] };
export type Hue = 'blue' | 'teal' | 'violet' | 'red' | 'gold';
export const theme = () => (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
export const stops = (hue: Hue, of: 'light' | 'dark' = theme()) => (hue === 'gold' ? GOLD[of] : tokens.waves[of][hue]);

/** A number and its ring run up together, this long, once. */
const RUN = 600;
const ease = (k: number) => 1 - (1 - Math.min(1, k)) ** 3;
/** One set of colours on its way to another. */
const between = (a: readonly string[], b: readonly string[], f: number) =>
  f >= 1 ? b : a.map((from, i) => `#${mix(f / 2, [from, b[i]!, b[i]!]).split(',').map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`);

/** Closed waves of radius `r`, bright from the top round to `part` (0..1), faint beyond; the waves run together at the bright part's end. */
export function ring(g: CanvasRenderingContext2D, r: number, part: number, t: number, colors: readonly string[], { swing = 0.075, strands = 16, light = false } = {}) {
  const N = 144;
  const end = Math.round(Math.max(0, Math.min(1, part)) * N);
  g.globalCompositeOperation = light ? 'multiply' : 'lighter';
  g.lineCap = g.lineJoin = 'round';
  const at = (j: number, u: number): [number, number] => {
    const a = (j / N) * TURN;
    const tight = end < N && end > 0 ? Math.min(1, 0.12 + Math.abs(j - end) / 9) : 1;
    const y = Math.sin(6 * a + t + u * 3) * 0.5 + Math.sin(9 * a - t * 0.8 - u * 3.6) * 0.32 + Math.sin(4 * a + t * 0.6 + u * 2.2) * 0.35;
    const d = r * (1 + tight * (swing * y + (u - 0.5) * 0.13));
    return [Math.sin(a) * d, -Math.cos(a) * d];
  };
  for (let i = 0; i < strands; i++) {
    const u = i / (strands - 1);
    const mean = 1 - Math.abs(2 * u - 1);
    const color = mix(u, colors);
    // on white the same waves need more ink, the faint part above all
    for (const [a, b, alpha] of [[end, N, light ? 0.4 : 0.17], [0, end, light ? 0.55 + 0.45 * mean : 0.34 + 0.5 * mean]] as const) {
      if (a === b) continue;
      g.beginPath();
      for (let j = a; j <= b; j++) g.lineTo(...at(j, u));
      g.strokeStyle = `rgba(${color},${alpha})`;
      g.lineWidth = r * (0.014 + 0.012 * mean) * (light ? 1.3 : 1);
      g.stroke();
    }
  }
  if (end > 0 && end < N) {
    const [x, y] = at(end, 0.5);
    const spark = g.createRadialGradient(x, y, 0, x, y, r * 0.24);
    const c = mix(light ? 0.5 : 0.9, colors);
    spark.addColorStop(0, `rgba(${c},1)`);
    spark.addColorStop(0.22, `rgba(${c},.85)`);
    spark.addColorStop(0.3, `rgba(${c},${light ? 0 : 0.28})`); // on white a glow would be a smudge
    spark.addColorStop(1, `rgba(${c},0)`);
    g.fillStyle = spark;
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  g.globalCompositeOperation = 'source-over';
}

/** A canvas in CSS pixels that `draw` paints, ms after it came: 30 times a second while `alive` (or each `every` ms; `rest`: so slowly once nothing has changed for a while), else whenever `at` changes. */
export function Waves({ w, h, alive, every = 0, rest = every, draw, at, className }: { w: number; h: number; alive: boolean; every?: number; rest?: number; at: string | number; draw: (g: CanvasRenderingContext2D, t: number) => void; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const how = useRef(draw);
  how.current = draw;
  const time = useRef(0); // the waves' own: where they stopped is where they go on
  const k = Math.min(2, window.devicePixelRatio || 1);
  useEffect(() => {
    const g = canvas.current!.getContext('2d');
    if (!g) return;
    const paint = () => {
      g.setTransform(k, 0, 0, k, 0, 0);
      g.clearRect(0, 0, w, h);
      how.current(g, time.current);
    };
    paint();
    if (!alive || calm()) return;
    const began = performance.now();
    let last = began;
    return onBeat((ms) => {
      if (ms - last < (ms - began > 2500 ? rest : every)) return;
      time.current += Math.min(0.1, (ms - last) / 1000);
      last = ms;
      paint();
    });
  }, [alive, every, rest, at, w, h, k]);
  return <canvas ref={canvas} className={className} width={Math.round(w * k)} height={Math.round(h * k)} style={{ width: w, height: h }} aria-hidden="true" />;
}

interface DialProps {
  size: number;
  /** 0..1, or what it is at any moment, for a time that runs. */
  part: number | (() => number);
  hue?: Hue;
  alive: boolean;
  /** Only its bright part moves, and slowly: ten times a second, the waves stand. */
  slow?: boolean;
  /** Filled from the first moment. */
  still?: boolean;
  at?: number;
  swing?: number;
  children?: React.ReactNode;
}
/** A dial of `size` px with what `children` say in its middle. It fills up from nothing as it comes, and runs from one value and colour to the next. */
export function Dial({ size, part, hue = 'blue', alive, slow = false, still = false, at = 0, swing, children }: DialProps) {
  const look = theme();
  const goal = () => (typeof part === 'number' ? part : part());
  const step = `${typeof part === 'number' ? part : 'time'} ${hue}`;
  const run = useRef({ step: still || calm() ? step : '', at: -9, from: 0, shown: 0, colors: stops(hue, look) as readonly string[], was: stops(hue, look) as readonly string[], flow: 0, last: 0 });
  return (
    <div className="dial" style={{ width: size, height: size }}>
      <Waves
        w={size}
        h={size}
        alive={alive}
        every={slow ? 95 : 0}
        rest={slow ? 95 : 60}
        at={`${at} ${step}`}
        draw={(g, t) => {
          const r = run.current;
          if (!slow) r.flow += t - r.last;
          r.last = t;
          if (step !== r.step) Object.assign(r, { step, at: t, from: r.shown, was: r.colors });
          const ms = alive && !calm() ? (t - r.at) * 1000 : RUN;
          r.shown = r.from + (goal() - r.from) * ease(ms / RUN);
          r.colors = between(r.was, stops(hue, look), ms / 280);
          g.translate(size / 2, size / 2);
          ring(g, size * 0.395, r.shown, 1.3 + r.flow * 1.1, r.colors, { light: look === 'light', swing });
        }}
      />
      <div>{children}</div>
    </div>
  );
}

/** A number the Vietnamese way, with a real minus and never "-0". */
export const show = (n: number, digits = 0) => (Number(n.toFixed(digits)) || 0).toLocaleString('vi-VN', { maximumFractionDigits: digits }).replace('-', '−');
/** It runs up as it comes, with its ring; later from the value before. `start`: where a number without a ring begins, near enough to be true. */
export function Num({ value, digits = 0, start = 0 }: { value: number; digits?: number; start?: number }) {
  const el = useRef<HTMLSpanElement>(null);
  const now = useRef(start);
  useLayoutEffect(() => {
    const [from, began] = [now.current, performance.now()];
    const put = (v: number) => void (el.current!.textContent = show((now.current = v), Number.isInteger(value) ? 0 : digits)); // no tenths on the way to a whole number
    if (calm() || from === value) return put(value);
    put(from);
    const stop = onBeat((ms) => {
      put(ms - began < RUN ? from + (value - from) * ease((ms - began) / RUN) : value);
      if (now.current === value) stop();
    });
    return stop;
  }, [value, digits]);
  return <span ref={el} className="run" />;
}
