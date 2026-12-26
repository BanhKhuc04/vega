/**
 * The living sky behind the weather (brief 0053, docs/design.md): sun or moon, clouds, fog, rain, snow, storm, by the WMO
 * code. Each layer is drawn once; panels.css then moves the layers by transform and opacity alone, so a sky costs next to nothing.
 */
import { memo, useLayoutEffect, useRef } from 'react';
import { mix } from './light';
import { stops } from './ring';

export type Kind = 'clear' | 'partly' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'storm';
/** The WMO code as a sky and as words. Codes nobody uses look cloudy: that claims the least. */
export function sky(code: number): [kind: Kind, words: string] {
  if (code === 0) return ['clear', 'Trời quang'];
  if (code <= 2) return ['partly', code === 1 ? 'Ít mây' : 'Có mây'];
  if (code === 45 || code === 48) return ['fog', 'Sương mù'];
  if (code >= 51 && code <= 57) return ['drizzle', 'Mưa phùn'];
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return ['rain', code === 65 || code === 82 ? 'Mưa to' : code === 61 || code === 80 ? 'Mưa nhỏ' : 'Mưa'];
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ['snow', 'Tuyết rơi'];
  if (code >= 95) return ['storm', 'Mưa dông'];
  return ['cloudy', 'Nhiều mây'];
}

type Draw = (g: CanvasRenderingContext2D, w: number, h: number) => void;
/** Drawn once. */
function Paint({ w, h, draw, className, style }: { w: number; h: number; draw: Draw; className?: string; style?: React.CSSProperties }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const k = Math.min(2, window.devicePixelRatio || 1);
  useLayoutEffect(() => {
    const g = canvas.current!.getContext('2d');
    g?.setTransform(k, 0, 0, k, 0, 0);
    if (g) draw(g, w, h);
  }, [w, h, k]); // not `draw`: it is the same drawing each time
  return <canvas ref={canvas} className={className} width={Math.round(w * k)} height={Math.round(h * k)} style={{ width: w, height: h, ...style }} />;
}
/** The same numbers for the same seed: a sky does not jump when it is drawn again. */
const dice = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const TURN = 2 * Math.PI;

/** One set of the sun's waves; three of them turn slowly against each other. */
const rays =
  (n: number, gold: boolean): Draw =>
  (g, w) => {
    const colors = gold ? ['#FF9A1F', '#FFD257', '#FFF6D6'] : stops('blue', 'dark');
    g.translate(w / 2, w / 2);
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 12; i++) {
      const u = i / 11;
      const mean = 1 - Math.abs(2 * u - 1);
      g.beginPath();
      for (let j = 0; j <= 180; j++) {
        const a = (j / 180) * TURN;
        const y = Math.sin((6 + n) * a + u * 3 + n) * 0.5 + Math.sin((9 + n) * a - u * 3.6) * 0.32 + Math.sin(4 * a + u * 2.2 - n) * 0.35;
        const r = w * (0.245 + n * 0.034) * (1 + 0.1 * y + (u - 0.5) * 0.12);
        g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath();
      g.strokeStyle = `rgba(${mix(u, colors)},${(0.2 + 0.36 * mean) * (1 - n * 0.26)})`;
      g.lineWidth = 0.9 + 0.7 * mean;
      g.stroke();
    }
  };
const sun: Draw = (g, w) => {
  const c = w / 2;
  const far = g.createRadialGradient(c, c, w * 0.1, c, c, c);
  [[0, 'rgba(255,226,140,.75)'], [0.35, 'rgba(255,190,90,.32)'], [1, 'rgba(255,170,60,0)']].forEach(([at, color]) => far.addColorStop(at as number, color as string));
  g.fillStyle = far;
  g.fillRect(0, 0, w, w);
  const core = g.createRadialGradient(c - w * 0.05, c - w * 0.06, 0, c, c, w * 0.215);
  [[0, '#FFFDF0'], [0.45, '#FFE98F'], [0.85, '#FFC042'], [1, '#FFAE2B']].forEach(([at, color]) => core.addColorStop(at as number, color as string));
  g.fillStyle = core;
  g.beginPath();
  g.arc(c, c, w * 0.215, 0, TURN);
  g.fill();
};
const moon: Draw = (g, w) => {
  const [c, r] = [w / 2, w * 0.2];
  const far = g.createRadialGradient(c, c, r * 0.6, c, c, c);
  far.addColorStop(0, 'rgba(170,205,255,.42)');
  far.addColorStop(1, 'rgba(120,170,255,0)');
  g.fillStyle = far;
  g.fillRect(0, 0, w, w);
  const face = g.createRadialGradient(c - r * 0.4, c - r * 0.4, 0, c, c, r * 1.1);
  face.addColorStop(0, '#FFFFFF');
  face.addColorStop(1, '#B9CBEA');
  g.fillStyle = face;
  g.beginPath();
  g.arc(c, c, r, 0, TURN);
  g.fill();
  for (const [x, y, s] of [[-0.35, -0.2, 0.2], [0.25, 0.3, 0.26], [0.3, -0.4, 0.13], [-0.2, 0.5, 0.12]] as const) {
    g.fillStyle = 'rgba(120,146,190,.38)';
    g.beginPath();
    g.arc(c + x * r, c + y * r, s * r, 0, TURN);
    g.fill();
  }
};
const stars =
  (seed: number): Draw =>
  (g, w, h) => {
    const d = dice(seed);
    for (let i = 0; i < 46; i++) {
      g.fillStyle = `rgba(225,236,255,${0.35 + 0.6 * d()})`;
      g.beginPath();
      g.arc(d() * w, d() * h, 0.5 + d() * d() * 1.5, 0, TURN);
      g.fill();
    }
  };
/** Puffs heaped on a flat base; then, only where the cloud is, each one's light from above and the shade underneath. */
const cloud =
  (seed: number, light: string, dark: string): Draw =>
  (g, w, h) => {
    const d = dice(seed);
    const puffs = Array.from({ length: 26 }, (_, i) => {
      const x = 0.13 + (0.74 * (i + d())) / 26;
      const tall = Math.sin(((x - 0.06) / 0.88) * Math.PI) ** 0.8 * (0.62 + 0.38 * Math.sin(i * 1.9 + seed));
      const r = h * (0.1 + 0.15 * tall);
      return [x * w, h * 0.8 - r - h * 0.36 * tall * d(), r] as const;
    });
    const dab = (x: number, y: number, r: number, color: string, full: number, alpha: number) => {
      const p = g.createRadialGradient(x, y, r * full, x, y, r);
      p.addColorStop(0, `rgba(${color},${alpha})`);
      p.addColorStop(1, `rgba(${color},0)`);
      g.fillStyle = p;
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
    };
    const body = mix(0.55, [dark, light, light].map((c) => `#${c.split(',').map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`));
    for (const [x, y, r] of puffs) {
      dab(x, y, r, body, 0.78, 1);
      dab(x, h * 0.72, h * 0.12, body, 0.6, 1);
    }
    g.globalCompositeOperation = 'source-atop';
    for (const [x, y, r] of [...puffs].sort((a, b) => a[1] - b[1])) {
      dab(x + r * 0.2, y + r * 0.42, r * 1.05, dark, 0.2, 0.34);
      dab(x - r * 0.2, y - r * 0.3, r * 0.9, light, 0.05, 0.95);
    }
    const under = g.createLinearGradient(0, h * 0.42, 0, h * 0.86);
    under.addColorStop(0, `rgba(${dark},0)`);
    under.addColorStop(1, `rgba(${dark},.92)`);
    g.fillStyle = under;
    g.fillRect(0, 0, w, h);
  };
/** Streaks on a strip twice as high as it moves: its lower half is its upper half again, so the loop has no seam. */
const rain =
  (seed: number, n: number, len: number, alpha: number): Draw =>
  (g, w, h) => {
    const d = dice(seed);
    g.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const [x, y, l, a] = [d() * (w + 40), (d() * h) / 2, len * (0.6 + 0.8 * d()), alpha * (0.5 + 0.5 * d())];
      for (const at of [y - h / 2, y, y + h / 2, y + h]) {
        const s = g.createLinearGradient(x, at, x - l * 0.16, at + l);
        s.addColorStop(0, 'rgba(190,220,255,0)');
        s.addColorStop(1, `rgba(215,234,255,${a})`);
        g.strokeStyle = s;
        g.lineWidth = 0.7 + len / 40;
        g.beginPath();
        g.moveTo(x, at);
        g.lineTo(x - l * 0.16, at + l);
        g.stroke();
      }
    }
  };
const snow =
  (seed: number, n: number, size: number): Draw =>
  (g, w, h) => {
    const d = dice(seed);
    for (let i = 0; i < n; i++) {
      const [x, y, r] = [d() * w, (d() * h) / 2, size * (0.5 + 0.7 * d())];
      for (const at of [y, y + h / 2]) {
        const p = g.createRadialGradient(x, at, 0, x, at, r);
        p.addColorStop(0, 'rgba(255,255,255,.95)');
        p.addColorStop(0.5, 'rgba(255,255,255,.6)');
        p.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = p;
        g.fillRect(x - r, at - r, 2 * r, 2 * r);
      }
    }
  };
/** Fog is the orb's waves lying flat, over a soft bank. */
const bank =
  (seed: number): Draw =>
  (g, w, h) => {
    const soft = g.createLinearGradient(0, 0, 0, h);
    soft.addColorStop(0, 'rgba(226,234,244,0)');
    soft.addColorStop(0.5, 'rgba(226,234,244,.34)');
    soft.addColorStop(1, 'rgba(226,234,244,0)');
    g.fillStyle = soft;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 14; i++) {
      const u = i / 13;
      g.beginPath();
      for (let x = 0; x <= w; x += 8) g.lineTo(x, h * (0.5 + (u - 0.5) * 0.34) + h * 0.16 * (Math.sin(x / 74 + seed + u * 2.4) * 0.6 + Math.sin(x / 41 - seed * 2 - u * 1.8) * 0.4));
      g.strokeStyle = `rgba(255,255,255,${0.1 + 0.26 * (1 - Math.abs(2 * u - 1))})`;
      g.lineWidth = 1.2;
      g.stroke();
    }
  };
const bolt =
  (seed: number): Draw =>
  (g, w, h) => {
    const d = dice(seed);
    const strike = (x: number, y: number, to: number, wide: number) => {
      const way: [number, number][] = [[x, y]];
      while (y < to) {
        x += (d() - 0.5) * w * 0.24;
        y += h * (0.04 + d() * 0.07);
        way.push([x, y]);
        if (wide > 2 && d() < 0.26) strike(x, y, y + h * 0.26, wide * 0.4);
      }
      for (const [lw, color] of [[wide * 6, 'rgba(140,160,255,.13)'], [wide * 2.6, 'rgba(176,196,255,.34)'], [wide, 'rgba(255,255,255,.98)']] as const) {
        g.beginPath();
        way.forEach((p) => g.lineTo(...p));
        g.lineWidth = lw;
        g.lineJoin = g.lineCap = 'round';
        g.strokeStyle = color;
        g.stroke();
      }
    };
    strike(w * 0.5, 0, h * 0.94, 2.4);
  };

/** The clouds of a sky: the colours of their light and their shade, by day and by night. */
const CLOUDS: Record<Kind, [light: string, dark: string]> = {
  clear: ['', ''],
  partly: ['255,255,255', '148,182,222'],
  cloudy: ['222,232,246', '104,126,160'],
  fog: ['206,216,228', '136,152,174'],
  drizzle: ['172,188,212', '74,94,128'],
  rain: ['132,152,184', '42,58,92'],
  snow: ['226,236,250', '120,142,178'],
  storm: ['104,114,164', '22,26,56'],
};
const NIGHT: [string, string] = ['96,116,160', '22,32,62'];
/** Where they stand: the middle and the top as parts of the sky, and how large. Overcast: a far row, then a near one. */
const FEW: [number, number, number][] = [[0.95, 0.1, 0.62], [0.42, 0.02, 0.6], [0.72, 0.3, 0.86]];
const MANY: [number, number, number][] = [[0.2, -0.24, 1], [0.86, -0.22, 1.05], [0.53, -0.26, 1.1], [0.02, -0.1, 0.8], [0.99, -0.02, 0.84], [0.36, -0.06, 0.78], [0.7, 0.0, 0.9]];
const FALL: Partial<Record<Kind, [n: number, len: number, alpha: number, secs: number][]>> = {
  drizzle: [[150, 8, 0.6, 1.5], [80, 13, 0.75, 1.1]],
  rain: [[170, 16, 0.55, 0.95], [110, 28, 0.75, 0.7], [44, 44, 0.95, 0.5]],
  storm: [[200, 22, 0.55, 0.8], [130, 36, 0.75, 0.56], [56, 56, 0.95, 0.42]],
};

/** `w` × `h` CSS pixels. `low`: a strip, with everything drawn smaller. */
export const Sky = memo(function Sky({ code, night, w, h }: { code: number; night: boolean; w: number; h: number }) {
  const [kind] = sky(code);
  const low = h < 200;
  const size = low ? 190 : 330;
  const [light, dark] = night ? NIGHT : CLOUDS[kind];
  const cw = low ? 190 : 330;
  return (
    <div className={`sky k-${kind}${night ? ' night' : ''}`} style={{ width: w, height: h }} aria-hidden="true">
      {night && (kind === 'clear' || kind === 'partly') && [11, 23].map((s) => <Paint key={s} className={`stars s${s}`} w={w} h={h} draw={stars(s)} />)}
      {(kind === 'clear' || kind === 'partly' || kind === 'fog') && (
        <div className="sun" style={{ width: size, height: size, left: low ? w * 0.47 - size / 2 : w - size * 0.86, top: low ? h / 2 - size / 2 : -size * 0.14 }}>
          <Paint w={size} h={size} draw={night ? moon : sun} />
          {[0, 1, 2].map((i) => (
            <Paint key={i} className={`rays r${i}`} w={size} h={size} draw={rays(i, !night)} />
          ))}
        </div>
      )}
      {(kind === 'clear' ? [] : kind === 'partly' ? FEW : MANY).map(([x, y, scale], i) => (
        <Paint key={i} className={`cloud c${i % 4}`} w={cw * scale} h={cw * scale * 0.52} draw={cloud(i * 71 + 7, light, dark)} style={{ left: x * w - (cw * scale) / 2, top: y * h - (low ? 14 : 0) }} />
      ))}
      {kind === 'fog' && [0, 1, 2, 3].map((i) => <Paint key={i} className={`bank b${i % 2}`} w={w * 1.4} h={h * 0.62} draw={bank(i * 1.7)} style={{ left: -w * 0.2, top: h * (0.02 + i * 0.17) }} />)}
      {kind === 'storm' && [5, 19].map((s, i) => <Paint key={s} className={`bolt l${i}`} w={low ? 90 : 170} h={h * 0.92} draw={bolt(s)} style={{ left: w * (i ? 0.44 : 0.7) }} />)}
      {FALL[kind]?.map(([count, len, alpha, secs], i) => (
        <Paint key={i} className="fall" w={w} h={h * 2} draw={rain(i * 37 + 3, Math.round((count * w * h) / 190_000), low ? len * 0.7 : len, alpha)} style={{ top: -h, animationDuration: `${secs}s` }} />
      ))}
      {kind === 'snow' && [[70, 2, 9], [44, 3.4, 6.5], [20, 5.4, 4.6]].map(([count, r, secs], i) => <Paint key={i} className="fall" w={w} h={h * 2} draw={snow(i * 31 + 5, Math.round((count! * w * h) / 190_000), r!)} style={{ top: -h, animationDuration: `${secs}s` }} />)}
      {kind === 'storm' && <i className="flash" />}
    </div>
  );
});
