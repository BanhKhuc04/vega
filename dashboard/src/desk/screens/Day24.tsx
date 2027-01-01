/** The Pi 4's last 24 hours on Hệ thống: its heat and its memory, each on its own fixed scale, so a calm day looks calm. */
import { useState } from 'react';
import { api, useLoad } from '../../api';
import type { Series } from '../../api';
import { hhmm } from '../text';

const DAY = 86_400_000;
const EVERY = 5 * 60_000; // a point of the record
type Point = [at: number, value: number];
const LINES = [
  { metric: 'pi_temp', name: 'Nhiệt độ Pi 4', unit: '°', from: 30, to: 90, look: 70 },
  { metric: 'pi_mem', name: 'RAM Pi 4', unit: '%', from: 0, to: 100, look: 85 },
] as const;

/** Unbroken runs: where the record stops for a quarter of an hour (the Pi was off), the line stops too. */
export function runs(points: readonly Point[]): Point[][] {
  const out: Point[][] = [];
  for (const p of points) {
    const last = out.at(-1);
    if (last && p[0] - last.at(-1)![0] <= 3 * EVERY) last.push(p);
    else out.push([p]);
  }
  return out;
}

function Line({ line, points, now }: { line: (typeof LINES)[number]; points: Point[]; now: number }) {
  const [at, setAt] = useState<number | null>(null); // the point under the mouse, or under the arrow keys
  const { name, unit, from, to, look } = line;
  const x = (t: number) => Math.max(0, ((t - now + DAY) / DAY) * 100);
  const y = (v: number) => 100 - ((Math.max(from, Math.min(to, v)) - from) / (to - from)) * 100;
  const say = (v: number) => `${Math.round(v)}${unit}`;
  const lo = points.reduce((a, b) => (b[1] < a[1] ? b : a));
  const hi = points.reduce((a, b) => (b[1] > a[1] ? b : a));
  const last = points.at(-1)!;
  const shown = at === null ? null : (points[Math.min(at, points.length - 1)] ?? null);
  const nearest = (t: number) => points.reduce((best, p, i) => (Math.abs(p[0] - t) < Math.abs(points[best]![0] - t) ? i : best), 0);
  return (
    <figure>
      <figcaption>
        <b>{name}</b>
        <span className="num">{`thấp ${say(lo[1])} lúc ${hhmm(lo[0])}, cao ${say(hi[1])} lúc ${hhmm(hi[0])}`}</span>
      </figcaption>
      <div
        className="plot"
        role="img"
        tabIndex={0}
        aria-label={`${name} 24 giờ qua: thấp ${say(lo[1])}, cao ${say(hi[1])}, gần nhất ${say(last[1])}`}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt(nearest(now - DAY + ((e.clientX - r.left) / r.width) * DAY));
        }}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
          if (!by) return;
          e.preventDefault();
          setAt((i) => Math.max(0, Math.min(points.length - 1, (i ?? points.length) + by)));
        }}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="limit" d={`M0 ${y(look)}H100`} />
          {runs(points).map((run) => {
            const d = run.map(([t, v]) => `${x(t).toFixed(2)} ${y(v).toFixed(2)}`).join('L');
            return (
              <g key={run[0]![0]}>
                <path className="wash" d={`M${x(run[0]![0]).toFixed(2)} 100L${d}L${x(run.at(-1)![0]).toFixed(2)} 100Z`} />
                <path className="line" d={`M${d}`} />
              </g>
            );
          })}
        </svg>
        <small className="limit" style={{ bottom: `${100 - y(look)}%` }}>{`nên xem từ ${say(look)}`}</small>
        {shown && (
          <>
            <i className="cross" style={{ left: `${x(shown[0])}%` }} />
            <i className="dot" style={{ left: `${x(shown[0])}%`, top: `${y(shown[1])}%` }} />
            <span className="tip num" style={x(shown[0]) > 50 ? { right: `${100 - x(shown[0])}%` } : { left: `${x(shown[0])}%` }}>
              <b>{say(shown[1])}</b> {hhmm(shown[0])}
            </span>
          </>
        )}
      </div>
      <div className="axis num" aria-hidden="true">
        {[24, 18, 12, 6].map((h) => (
          <span key={h}>{hhmm(now - h * 3_600_000)}</span>
        ))}
        <span>bây giờ</span>
      </div>
    </figure>
  );
}

export function Day24({ now }: { now: number }) {
  const { data } = useLoad(() => api<{ series: Series[] }>('/api/history?hours=24'), EVERY);
  const lines = LINES.flatMap((line) => {
    const points = data?.series.find((s) => s.device === 'pi' && s.metric === line.metric)?.points.filter((p) => p[0] >= now - DAY) ?? [];
    return points.length > 1 ? [<Line key={line.metric} line={line} points={points} now={now} />] : [];
  });
  return lines.length ? (
    <section className="day24" aria-label="24 giờ qua">
      <h2>24 giờ qua</h2>
      <div>{lines}</div>
    </section>
  ) : null; // the record has only begun: two points are ten minutes
}
