/**
 * The orb on the page (docs/design.md): many thin closed waves laid side by side, in the voice states of the shared tokens:
 * shape, motion and brightness first, colour last. Its ripples follow the voice's real loudness, sent by the shell. It is
 * plain canvas and draws only while something moves: at rest it breathes for a moment, then stands still and costs nothing.
 */
import { useEffect, useRef } from 'react';
import tokens from '../../../packages/brand/tokens.json';
import { level } from './bridge';
import type { Voice, VoiceState } from './bridge';

const TURN = 2 * Math.PI;
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** The waves' colours from the inner edge to the outer one. On dark they add up to light, on light to ink. */
const WAVES = {
  dark: { blue: ['#1450E0', '#2E9BFF', '#7FD4FF'], teal: ['#0C8F86', '#40E8C8', '#D2FFF5'], violet: ['#5B35D6', '#A97CFF', '#EADFFF'] },
  light: { blue: ['#7FC4FF', '#1F86F0', '#0B4FC0'], teal: ['#6FDCC8', '#0FA08C', '#08695A'], violet: ['#C4A6FF', '#8250E6', '#5A2BC0'] },
};
/** How far the waves swing, how fast they flow, how strong they are. */
const WAVE: Partial<Record<VoiceState, [swing: number, flow: number, strength: number]>> = {
  idle: [0.07, 0.3, 0.62],
  ready: [0.075, 0.5, 0.8],
  listening: [0.016, 0.5, 1],
  thinking: [0.045, 0.15, 0.75],
  speaking: [0.085, 1.1, 1],
};
const STRANDS = 26;
const POINTS = 96;
/** At rest the orb breathes this long (ms), the last part of it fading out. */
const BREATHE = 12_000;

/** Every number that blends between two states, in one list; the waves' three colours come last. */
function look(state: VoiceState, theme: 'dark' | 'light'): number[] {
  const v = tokens.voice[state];
  const [swing, flow, strength] = WAVE[state] ?? [0, 0, 0];
  const hue = v.color === 'teal' ? 'teal' : v.color === 'violet' || v.color === 'bright' ? 'violet' : 'blue';
  const on = (b: boolean) => (b ? 1 : 0);
  return [
    v.shape === 'small' ? 0.92 : 1, swing, flow, strength, on(!WAVE[state]),
    on(v.motion === 'drain'), on(v.motion === 'spin'), on(v.motion === 'mic'), on(v.motion === 'voice'), on(v.shape === 'struck'), on(v.shape === 'notched'),
    ...WAVES[theme][hue].flatMap(rgb),
  ];
}

/** Whether the browser draws without a graphics card (a virtual machine, remote desktop, CI). There the waves queue up faster than they get drawn and the page stands still, so they are drawn 5 times a second. */
const SLOW = (() => {
  const gl = document.createElement('canvas').getContext('webgl');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const name = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return /swiftshader|llvmpipe|basic render/i.test(name);
})();

function start(canvas: HTMLCanvasElement, now: () => Voice) {
  const g = canvas.getContext('2d');
  if (!g) return { wake() {}, stop() {} };
  const w = canvas.width;
  const R = w * 0.26;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const light = matchMedia('(prefers-color-scheme: light)');
  const theme = () => (light.matches ? 'light' : 'dark');
  let state = now().state;
  let cur = look(state, theme());
  let from = cur;
  let changed = -1e9;
  let rest = performance.now() + BREATHE;
  let total = 1; // the follow-up window's length, ms
  let t = 1.3; // the waves' own time: flows at the state's speed, so a change of speed never jumps
  let last = performance.now();
  let loud = 0;
  const born = [0, 0, 0]; // how loud it was when each ripple left the rim
  let raf = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const ring = (r: number, width: number, color: string, a0 = 0, a1 = TURN) => {
    g.beginPath();
    g.arc(0, 0, r, a0 - TURN / 4, a1 - TURN / 4);
    g.lineWidth = w * width;
    g.strokeStyle = color;
    g.stroke();
  };

  const draw = (left: number, breath: number, ms: number) => {
    const [size, swing, , strength, bare, drain, spin, mic, voice, struck, notched, ...c] = cur as [number, number, number, number, number, number, number, number, number, number, number, ...number[]];
    const dark = !light.matches;
    const ink = tokens.color[theme()];
    const mid = (a: number) => `rgba(${c[3]},${c[4]},${c[5]},${a})`;
    const secs = calm.matches ? 0.7 : ms / 1000;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, w, w);
    g.translate(w / 2, w / 2);
    g.lineCap = 'round';
    if (strength > 0) {
      const r0 = R * size * breath;
      const glow = g.createRadialGradient(0, 0, r0 * 0.72, 0, 0, r0 * 1.62);
      glow.addColorStop(0, mid(0));
      glow.addColorStop(0.3, mid((dark ? 0.3 : 0.17) * strength));
      glow.addColorStop(1, mid(0));
      g.fillStyle = glow;
      g.fillRect(-w / 2, -w / 2, w, w);
      g.globalCompositeOperation = dark ? 'lighter' : 'multiply';
      const amp = swing * (1 + voice * (loud * 0.8 - 0.3));
      for (let i = 0; i < STRANDS; i++) {
        const u = i / (STRANDS - 1);
        const mean = 1 - Math.abs(2 * u - 1); // the middle waves are the strongest
        g.beginPath();
        for (let j = 0; j < POINTS; j++) {
          const a = (j / POINTS) * TURN;
          const y = Math.sin(3 * a + t + u * 1.9) * 0.55 + Math.sin(5 * a - t * 0.8 + u * 2.6) * 0.28 + Math.sin(2 * a + t * 0.6 - u * 1.4) * 0.4;
          const r = r0 * (1 + amp * y + (u - 0.5) * 0.1);
          g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        g.closePath();
        const k = u < 0.5 ? 0 : 3;
        const f = u < 0.5 ? u * 2 : u * 2 - 1;
        const [red, green, blue] = [0, 1, 2].map((n) => Math.round(c[k + n]! + (c[k + n + 3]! - c[k + n]!) * f));
        // dimmed by alpha: a dimmed white would be the grey rim the owner saw
        g.strokeStyle = `rgba(${red},${green},${blue},${(0.2 + 0.42 * mean) * strength})`;
        g.lineWidth = w * (0.0032 + 0.0022 * mean);
        g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
    }
    if (drain > 0) {
      ring(R * 1.36, 0.017, mid(0.18 * drain));
      if (left > 0) ring(R * 1.36, 0.017, mid(drain), 0, TURN * left);
    }
    if (spin > 0) for (let i = 0; i < 46; i++) ring(R * 1.27, 0.021 * (1 - i / 60), mid(0.95 * (1 - i / 46) ** 1.6 * spin), secs * 5 - i * 0.045 - 0.05, secs * 5 - i * 0.045);
    const out = mic + voice; // ripples: always faintly there, so the state shows in silence too
    if (out > 0)
      born.forEach((_, i) => {
        const x = (secs * 0.55 + i / 3) % 1;
        if (x < 0.06) born[i] = loud;
        ring(R * (1.12 + x * 0.5), 0.008 * (1 - x * 0.5), mid((1 - x) * out * (0.35 + 0.65 * born[i]!) * (voice > mic ? 0.6 : 1)));
      });
    if (bare > 0) {
      g.globalAlpha = bare;
      const gap = 0.62 * notched;
      ring(R, 0.009, ink.grey, gap, TURN - gap);
      if (notched > 0) ring(R, 0.022, ink.bad, -0.42, 0.42);
      if (struck > 0) {
        g.beginPath();
        g.moveTo(-R * 0.8, R * 0.8);
        g.lineTo(R * 0.8, -R * 0.8);
        g.lineWidth = w * 0.014;
        g.strokeStyle = ink.bad;
        g.stroke();
      }
      g.globalAlpha = 1;
    }
  };

  const frame = (ms: number) => {
    raf = 0;
    const v = now();
    if (v.state !== state) {
      from = cur;
      state = v.state;
      changed = ms;
      rest = ms + BREATHE;
      if (v.until) total = Math.max(1, v.until - Date.now());
    }
    const time = tokens.time[state === 'listening' ? 'listen' : state === 'idle' ? 'rest' : 'change'];
    const k = calm.matches ? 1 : Math.min(1, (ms - changed) / time);
    const moves = k < 1 || (!calm.matches && tokens.voice[state].motion !== 'still' && (state !== 'idle' || ms < rest));
    if (moves && ms - last < (SLOW ? 190 : k < 1 ? 12 : state === 'idle' ? 46 : 29)) return void (raf = requestAnimationFrame(frame));
    const dt = Math.min(0.1, (ms - last) / 1000);
    last = ms;
    const e = 1 - (1 - k) ** 3;
    cur = look(state, theme()).map((goal, i) => from[i]! + (goal - from[i]!) * e);
    const fade = state === 'idle' ? Math.max(0, Math.min(1, (rest - ms) / 3000)) : 1;
    if (!calm.matches) t += dt * cur[2]! * fade;
    loud += ((state === 'listening' || state === 'speaking' ? level.value : 0) - loud) * (1 - Math.exp(-dt / 0.06));
    draw(v.until ? Math.max(0, Math.min(1, (v.until - Date.now()) / total)) : 1, state === 'idle' && !calm.matches ? 1 + 0.02 * fade * Math.sin(((rest - ms) / 6000) * TURN) : 1, ms);
    if (moves) raf = requestAnimationFrame(frame);
    else if (state === 'ready') timer = setTimeout(wake, 500); // without motion the time left still goes down, in steps
  };
  /** Something changed: draw again. */
  function wake() {
    clearTimeout(timer);
    raf ||= requestAnimationFrame(frame);
  }
  const back = () => {
    rest = performance.now() + BREATHE; // the window is in front again: a breath to show it is alive
    wake();
  };
  document.addEventListener('visibilitychange', back);
  calm.addEventListener('change', wake);
  light.addEventListener('change', wake);
  wake();
  return {
    wake,
    stop() {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', back);
      calm.removeEventListener('change', wake);
      light.removeEventListener('change', wake);
    },
  };
}

/** `size`: CSS pixels, square. The ring is about half of it; the rest is room for the glow and the ripples. */
export function Orb({ voice, size }: { voice: Voice; size: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const now = useRef(voice);
  now.current = voice;
  const orb = useRef<ReturnType<typeof start>>(null);
  useEffect(() => {
    orb.current = start(canvas.current!, () => now.current);
    return () => orb.current?.stop();
  }, [size]);
  useEffect(() => orb.current?.wake(), [voice.state, voice.until]);
  const px = Math.round(size * Math.min(2, window.devicePixelRatio || 1));
  return (
    <div className="orb" style={{ width: size, height: size }} data-state={voice.state} aria-hidden="true">
      <canvas key={size} ref={canvas} width={px} height={px} style={{ width: size, height: size }} />
      <Word />
    </div>
  );
}

/** VEGΛS, the strokes of packages/brand/vegas-lockup.svg. */
function Word() {
  return (
    <svg className="word" viewBox="82 21 130 22" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d="M84 23L92 41L100 23" />
      <path d="M111 23H127M111 32H124M111 41H127" />
      <path d="M152.8 25.1A9 9 0 1 0 156 32H148" />
      <path d="M167 41L175 23L183 41" />
      <path d="M210 23H198.5A4.5 4.5 0 0 0 194 27.5A4.5 4.5 0 0 0 198.5 32H205.5A4.5 4.5 0 0 1 210 36.5A4.5 4.5 0 0 1 205.5 41H194" />
    </svg>
  );
}

/** What the state is called ("Sẵn sàng · 0:05"); an error says what is wrong. */
export function caption(v: Voice, now: number): string {
  if (v.state === 'error' && v.problem) return v.problem.replace('\n', ', ');
  if (v.state === 'idle') return 'Nghỉ';
  const s = Math.max(0, Math.ceil(((v.until ?? now) - now) / 1000));
  return tokens.voice[v.state].caption.replace('{left}', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
}
