/**
 * The living sky behind the weather (brief 0053, docs/design.md): sun or moon, clouds, fog, rain, snow, storm, by the WMO
 * code. Each layer is drawn once; panels.css then moves the layers by transform and opacity alone, so a sky costs next to nothing.
 */
import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { onBeat } from './light';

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
/** Drawn once. `soft`: nothing sharp in it, so half the points are enough. */
function Paint({ w, h, draw, soft, className, style }: { w: number; h: number; draw: Draw; soft?: boolean; className?: string; style?: React.CSSProperties }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const k = Math.min(2, window.devicePixelRatio || 1) * (soft ? 0.5 : 1);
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

type Stops = [at: number, color: string][];
const glow = (g: CanvasRenderingContext2D, x: number, y: number, r: number, stops: Stops) => {
  const p = g.createRadialGradient(x, y, 0, x, y, r);
  stops.forEach(([at, color]) => p.addColorStop(at, color));
  g.fillStyle = p;
  g.fillRect(x - r, y - r, 2 * r, 2 * r);
};
/** Shafts of light, no two alike, without an edge; two sets turn slowly against each other. */
const shafts =
  (n: number): Draw =>
  (g, w) => {
    const c = w / 2;
    const far = g.createRadialGradient(c, c, 0, c, c, c);
    ([[0.1, 'rgba(255,240,196,1)'], [0.42, 'rgba(255,230,170,.5)'], [1, 'rgba(255,220,150,0)']] as Stops).forEach(([at, color]) => far.addColorStop(at, color));
    g.fillStyle = far;
    for (let i = 0; i < 360; i++) {
      const a = (i / 360) * TURN;
      const v = (0.5 + 0.5 * Math.sin((5 + n) * a + n)) * (0.55 + 0.45 * Math.sin((8 + n) * a + 2 + n)) * (0.7 + 0.3 * Math.sin(3 * a - n));
      g.globalAlpha = 0.7 * v ** 1.3;
      g.beginPath();
      g.moveTo(c, c);
      g.arc(c, c, c, a, a + TURN / 340);
      g.fill();
    }
  };
const sun: Draw = (g, w) => {
  const c = w / 2;
  glow(g, c, c, c, [[0, 'rgba(255,240,190,1)'], [0.26, 'rgba(255,224,146,.78)'], [0.42, 'rgba(255,212,126,.34)'], [0.68, 'rgba(255,202,120,.1)'], [1, 'rgba(255,190,100,0)']]);
  glow(g, c, c, w * 0.24, [[0, '#FFFFFF'], [0.55, '#FFFEF4'], [0.74, 'rgba(255,246,205,.95)'], [1, 'rgba(255,228,150,0)']]);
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
/** Puffs heaped on a round belly: each lit from the side the light is on (`sun`: -1 left, 1 right, 0 from above) and shaded away from it; a thin bright edge where the light comes past. */
const cloud =
  (seed: number, [light, dark]: readonly [string, string], sun: number, rim: string): Draw =>
  (g, w, h) => {
    const d = dice(seed);
    const puffs = Array.from({ length: 30 }, (_, i) => {
      const x = 0.15 + (0.7 * (i + d())) / 30;
      const tall = Math.sin(((x - 0.09) / 0.82) * Math.PI) ** 0.8 * (0.6 + 0.4 * Math.sin(i * 1.9 + seed));
      const r = h * (0.085 + 0.15 * tall);
      return [x * w, h * 0.7 - r * 0.5 - h * 0.36 * tall * d() ** 1.3, r] as const;
    });
    const dab = (x: number, y: number, r: number, color: string, full: number, alpha: number) => glow(g, x, y, r, [[0, `rgba(${color},${alpha})`], [full, `rgba(${color},${alpha})`], [1, `rgba(${color},0)`]]);
    const [a, b] = [light, dark].map((c) => c.split(',').map(Number)) as [number[], number[]];
    const body = a.map((v, i) => Math.round(v * 0.72 + b[i]! * 0.28)).join();
    for (const [x, y, r] of puffs) dab(x, y, r, body, 0.7, 1);
    for (let i = 0; i < 14; i++) dab(w * (0.2 + (0.6 * i) / 13), h * (0.64 + 0.05 * Math.sin(i * 1.7 + seed)), h * 0.1, body, 0.5, 1);
    g.globalCompositeOperation = 'source-atop';
    for (const [x, y, r] of [...puffs].sort((p, q) => p[1] - q[1])) {
      dab(x - r * 0.4 * sun, y + r * 0.5, r * 1.1, dark, 0.1, 0.4);
      dab(x + r * 0.32 * sun, y - r * 0.34, r * 0.86, light, 0.05, 0.9);
    }
    const under = g.createLinearGradient(-sun * h * 0.2, h * 0.4, 0, h * 0.9);
    under.addColorStop(0, `rgba(${dark},0)`);
    under.addColorStop(1, `rgba(${dark},.8)`);
    g.fillStyle = under;
    g.fillRect(0, 0, w, h);
    // the edge: the cloud's own shape, without the same shape moved a little away from the light
    const edge = Object.assign(document.createElement('canvas'), { width: g.canvas.width, height: g.canvas.height });
    const e = edge.getContext('2d')!;
    e.drawImage(g.canvas, 0, 0);
    e.globalCompositeOperation = 'destination-out';
    e.drawImage(g.canvas, -sun * h * 0.022 * (g.canvas.width / w), h * 0.028 * (g.canvas.width / w));
    e.globalCompositeOperation = 'source-in';
    e.fillStyle = `rgb(${rim})`;
    e.fillRect(0, 0, edge.width, edge.height);
    g.drawImage(edge, 0, 0, w, h);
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
type Row = [x: number, y: number, scale: number][];
/** Where they stand: the middle and the top as parts of the sky, and how large. The far row is paler and goes slower than the near one. */
const FEW: { far: Row; near: Row } = { far: [[0.5, 0.0, 0.5], [0.98, 0.42, 0.6]], near: [[0.98, 0.02, 0.62], [0.72, 0.3, 0.92]] };
const MANY: { far: Row; near: Row } = { far: [[0.2, -0.24, 1], [0.86, -0.22, 1.05], [0.53, -0.26, 1.1]], near: [[0.02, -0.1, 0.8], [0.99, -0.02, 0.84], [0.36, -0.06, 0.78], [0.7, 0.0, 0.9]] };
const FALL: Partial<Record<Kind, [n: number, len: number, alpha: number, secs: number][]>> = {
  drizzle: [[150, 8, 0.6, 1.5], [80, 13, 0.75, 1.1]],
  rain: [[170, 16, 0.55, 0.95], [110, 28, 0.75, 0.7], [44, 44, 0.95, 0.5]],
  storm: [[200, 22, 0.55, 0.8], [130, 36, 0.75, 0.56], [56, 56, 0.95, 0.42]],
};
/** Drops that run down the glass: where, how large, how long one takes, and when. */
const DROPS = [[0.13, 8, 6.5, 0], [0.31, 6, 8, 2.2], [0.47, 7, 7, 4.1], [0.62, 6, 9, 1.1], [0.79, 9, 7.5, 3.3], [0.92, 6, 8.5, 5.2]] as const;

/** `w` × `h` CSS pixels; lower than 200 it is a strip, with everything drawn smaller. */
export const Sky = memo(function Sky({ code, night, w, h }: { code: number; night: boolean; w: number; h: number }) {
  const box = useRef<HTMLDivElement>(null);
  // its motions are written in panels.css but go on the common beat: left to themselves they would move at each refresh of a fast screen
  useEffect(() => {
    const all = box.current!.getAnimations({ subtree: true });
    all.forEach((a) => a.pause());
    const began = performance.now();
    let last = began;
    return onBeat((ms) => {
      if (h < 200 && ms - began > 4000 && ms - last < 60) return; // the day's strip is beside the matter: half as often once it has been seen
      const dt = Math.min(100, ms - last);
      last = ms;
      for (const a of all) a.currentTime = Number(a.currentTime ?? 0) + dt;
    });
  }, [code, night, h]);
  const [kind] = sky(code);
  const low = h < 200;
  const cw = low ? 190 : 330;
  const colors = night ? NIGHT : CLOUDS[kind];
  const sunny = kind === 'clear' || kind === 'partly';
  // the middle of the sun or the moon
  const [sx, sy, size] = low ? [w * 0.48, h * 0.44, 210] : [w - 118, 118, 340];
  const about = (d: number) => ({ left: sx - d / 2, top: sy - d / 2 });
  const row = (which: 'far' | 'near') =>
    (sunny ? FEW : MANY)[which].map(([x, y, scale], i) => {
      const [cx, big] = [x * w, cw * scale * (kind === 'partly' && low ? 0.8 : 1)];
      const side = sunny ? Math.max(-1, Math.min(1, (sx - cx) / 120)) : 0;
      const at = { left: cx - big / 2, top: y * h - (low ? 14 : 0) };
      const seed = i * 71 + (which === 'far' ? 40 : 7);
      const rim = sunny ? (night ? '190,214,255' : '255,248,226') : colors[0];
      return (
        <div key={which + i} className={`cloud ${which} c${i % 2}`} style={at}>
          <Paint soft w={big} h={big * 0.56} draw={cloud(seed, colors, side, rim)} />
          {kind === 'storm' && which === 'near' && i > 0 && <Paint soft className={`lit l${i % 2}`} w={big} h={big * 0.56} draw={cloud(seed, ['236,240,255', '120,132,200'], i % 2 ? -1 : 1, '255,255,255')} />}
        </div>
      );
    });
  return (
    <div className={`sky k-${kind}${night ? ' night' : ''}`} style={{ width: w, height: h }} ref={box} aria-hidden="true">
      {night && sunny && [11, 23].map((s) => <Paint key={s} className={`stars s${s}`} w={w} h={h} draw={stars(s)} />)}
      {(sunny || kind === 'fog') && (
        <div className="sun">
          {!night && kind !== 'fog' && [0, 1].map((i) => <Paint key={i} soft className={`rays r${i}`} w={size * 1.9} h={size * 1.9} draw={shafts(i)} style={about(size * 1.9)} />)}
          <Paint soft={!night} w={size} h={size} draw={night ? moon : sun} style={about(size)} />
        </div>
      )}
      {kind !== 'clear' && row('far')}
      {kind === 'storm' && [5, 19].map((s, i) => <Paint key={s} className={`bolt l${i}`} w={low ? 90 : 170} h={h * 0.92} draw={bolt(s)} style={{ left: w * (i ? 0.44 : 0.7) }} />)}
      {kind !== 'clear' && row('near')}
      {kind === 'fog' && [0, 1, 2, 3].map((i) => <Paint key={i} soft className={`bank b${i % 2}`} w={w * 1.4} h={h * 0.62} draw={bank(i * 1.7)} style={{ left: -w * 0.2, top: h * (0.02 + i * 0.17) }} />)}
      {FALL[kind]?.map(([count, len, alpha, secs], i) => (
        <Paint key={i} className="fall" w={w} h={h * 2} draw={rain(i * 37 + 3, Math.round((count * w * h) / 190_000), low ? len * 0.7 : len, alpha)} style={{ top: -h, animationDuration: `${secs}s` }} />
      ))}
      {kind === 'snow' && [[70, 2, 9], [44, 3.4, 6.5], [20, 5.4, 4.6]].map(([count, r, secs], i) => <Paint key={i} className="fall" w={w} h={h * 2} draw={snow(i * 31 + 5, Math.round((count! * w * h) / 190_000), r!)} style={{ top: -h, animationDuration: `${secs}s` }} />)}
      {!low && (kind === 'storm' || kind === 'rain') && DROPS.map(([x, d, secs, wait]) => <i key={x} className="drop" style={{ left: x * w, width: d, height: d * 1.35, '--h': `${h}px`, animationDuration: `${secs}s`, animationDelay: `${wait - secs / 2}s` } as React.CSSProperties} />)}
      {kind === 'storm' && <i className="flash" />}
      {kind === 'storm' && <i className="glint" />}
    </div>
  );
});
