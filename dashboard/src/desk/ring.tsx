/**
 * The orb's waves in two more shapes (docs/design.md), for the panels: a ring that fills as far as a number goes, and a
 * line that fills as far as a song has played. Plain canvas: `alive` draws 30 times a second, else once for each change.
 */
import { useEffect, useRef } from 'react';
import tokens from '../../../packages/brand/tokens.json';
import { calm, mix } from './light';

const TURN = 2 * Math.PI;
/** The warning's waves, made from the tokens' `warn`, which has no waves of its own. */
const GOLD = { dark: ['#C9721B', '#FFC266', '#FFF0D2'], light: ['#E8AE4C', '#B97500', '#7E4B00'] };
export type Hue = 'blue' | 'teal' | 'violet' | 'red' | 'gold';
export const theme = () => (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
export const stops = (hue: Hue, of: 'light' | 'dark' = theme()) => (hue === 'gold' ? GOLD[of] : tokens.waves[of][hue]);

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
    for (const [a, b, alpha] of [[end, N, 0.13], [0, end, 0.34 + 0.5 * mean]] as const) {
      if (a === b) continue;
      g.beginPath();
      for (let j = a; j <= b; j++) g.lineTo(...at(j, u));
      g.strokeStyle = `rgba(${color},${alpha})`;
      g.lineWidth = r * (0.014 + 0.012 * mean);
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

/** A canvas in CSS pixels that `draw` paints, ms after it came: 30 times a second while `alive`, else whenever `key` changes. */
export function Waves({ w, h, alive, draw, at, className }: { w: number; h: number; alive: boolean; at: string | number; draw: (g: CanvasRenderingContext2D, t: number) => void; className?: string }) {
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
    let last = performance.now();
    let raf = requestAnimationFrame(function frame(ms) {
      raf = requestAnimationFrame(frame);
      if (ms - last < 32) return;
      time.current += Math.min(0.1, (ms - last) / 1000);
      last = ms;
      paint();
    });
    return () => cancelAnimationFrame(raf);
  }, [alive, at, w, h, k]);
  return <canvas ref={canvas} className={className} width={Math.round(w * k)} height={Math.round(h * k)} style={{ width: w, height: h }} aria-hidden="true" />;
}

/** A dial of `size` px with what `children` say in its middle. It fills up from nothing as it comes. */
export function Dial({ size, part, hue = 'blue', alive, still = false, at = 0, swing, children }: { size: number; part: number; hue?: Hue; alive: boolean; /** Filled from the first moment. */ still?: boolean; at?: number; swing?: number; children?: React.ReactNode }) {
  const shown = useRef(still || calm() ? part : 0);
  const last = useRef(0);
  const look = theme();
  return (
    <div className="dial" style={{ width: size, height: size }}>
      <Waves
        w={size}
        h={size}
        alive={alive}
        at={`${at} ${part} ${hue}`}
        draw={(g, t) => {
          shown.current = !alive || calm() ? part : shown.current + (part - shown.current) * (1 - Math.exp(-(t - last.current) / 0.22));
          last.current = t;
          g.translate(size / 2, size / 2);
          ring(g, size * 0.395, shown.current, 1.3 + t * 1.1, stops(hue, look), { light: look === 'light', swing });
        }}
      />
      <div>{children}</div>
    </div>
  );
}
