/**
 * The orb on the page: the floating orb's recipe (pc-agent/orb.py) in one small shader, in the same voice states from the
 * shared tokens (UI review, section 5): shape, motion and brightness first, colour last. Its ripples follow the voice's real
 * loudness, sent by the shell. It draws only when something moves, and never in a hidden window. Without WebGL: a ring.
 */
import { useEffect, useRef, useState } from 'react';
import tokens from '../../../packages/brand/tokens.json';
import { NOISE } from '../noise.js';
import { level } from './bridge';
import type { Voice, VoiceState } from './bridge';

const VERT = 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.0,1.0);}';
const HIST = 24;
const FRAG = `precision highp float;
${NOISE}
varying vec2 v;
uniform float uT,uLight,uBody,uR,uAmp,uFreq,uArc,uLeft,uComet,uRim,uCore,uStruck,uNotch,uPx;
uniform vec3 uCol,uA,uB;
uniform float uHist[${HIST}];
float loud(float age){ // the voice's loudness ${'`'}age${'`'} seconds ago
  float x=clamp(age/0.05,0.0,${HIST - 1}.0); float a=0.0;
  for(int i=0;i<${HIST};i++){ a+=uHist[i]*max(0.0,1.0-abs(float(i)-x)); }
  return a;
}
float line(float d,float w){ return exp(-(d/w)*(d/w)); }
float rings(float r,float r0,float secs){
  float r1=1.0; float s=(r1-r0)/secs; float d=r-r0;
  float crest=pow(0.5+0.5*cos(6.2832*(d-s*uT)/0.18),3.0);
  float fade=pow(clamp(1.0-d/(r1-r0),0.0,1.0),1.3)*clamp(d/0.04,0.0,1.0);
  return loud(max(d,0.0)/s)*crest*fade*(r<0.48?0.45:1.0)*1.1;
}
void main(){
  float r=length(v); float R=0.52; float th=atan(v.y,v.x);
  vec2 u=r>0.0001?v/r:vec2(1.0,0.0);
  vec3 lit=vec3(0.0);
  // the plasma: a displaced sphere seen from the front, light on its rim
  float Rc=R*uR;
  float n0=snoise(vec3(u,0.0)*uFreq+vec3(0.0,0.0,uT*0.32))+0.15*snoise(vec3(u,0.3)*uFreq*2.1-vec3(0.0,0.0,uT*0.5));
  float edge=Rc*(1.0+n0*uAmp*1.4);
  float q=clamp(r/edge,0.0,1.0); float ca=sqrt(max(0.0,1.0-q*q));
  float n=snoise(vec3(u*q,ca)*uFreq+vec3(0.0,0.0,uT*0.32))+0.3*snoise(vec3(u*q,ca)*uFreq*2.1-vec3(0.0,0.0,uT*0.5));
  float f=pow(1.0-ca,2.3); float g=smoothstep(-0.6,0.8,n);
  float rim=clamp(f+g*0.45*f,0.0,1.0);
  vec3 col=mix(uB*0.2,uA*0.9,rim)+vec3(0.88,0.96,1.0)*pow(f,5.0)*0.5;
  float inside=smoothstep(edge+uPx,edge-uPx,r);
  lit+=uBody*inside*col*clamp(f*0.72+g*0.16*f+0.02,0.0,1.0)*2.2;
  lit+=uBody*uCol*(0.55*exp(-abs(r-edge)/0.045)+0.22*line(r-Rc*0.95,Rc*0.42));
  // the comet: a bright head running round just outside the core
  float ang=atan(v.x,v.y);
  float behind=mod(uT*6.2832/1.25-ang,6.2832); float tail=exp(-behind/1.1);
  lit+=uComet*line(r-R*1.24,0.012+0.028*tail)*tail*2.0*(0.5*uCol+0.5);
  lit*=uLight;
  // no core: a thin ring, struck through in red or with a red notch
  float bare=1.0-uBody; vec3 red=vec3(${hex(tokens.color.dark.red)});
  float notch=abs(ang);
  float cut=mix(1.0,clamp((notch-0.42)/0.05,0.0,1.0),uNotch);
  lit+=bare*line(r-R,max(0.013,uPx*1.2))*(0.35+uLight)*uCol*cut;
  float strike=line(abs(v.x-v.y)*0.7071,max(0.018,uPx*1.3))*clamp((R*1.15-abs(v.x+v.y)*0.7071)*40.0,0.0,1.0);
  float mark=max(uStruck*strike,uNotch*line(r-R,0.028)*clamp((0.32-notch)/0.04,0.0,1.0));
  lit=mix(lit,red,mark*0.9);
  // the time left to go on talking, and the voice's ripples
  float place=mod(ang/6.2832,1.0);
  lit+=uArc*line(r-R*1.36,max(0.018,uPx))*(place<=uLeft?0.95:0.18)*uCol;
  lit+=(uRim*rings(r,R*1.05,0.9)+uCore*rings(r,R*0.3,1.1))*(0.6*uCol+0.4);
  lit=clamp(lit,0.0,1.0)*smoothstep(1.0,0.9,r);
  // dark glass inside, so the wordmark reads on any background
  float glass=clamp((R*0.95-r)/(R*0.12),0.0,1.0)*0.88;
  float la=max(lit.r,max(lit.g,lit.b));
  gl_FragColor=vec4(lit+vec3(0.016,0.047,0.118)*glass*(1.0-la),la+glass*(1.0-la));
}`;

function hex(h: string): string {
  return [1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(4)).join(',');
}
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

/** Every number the shader blends between two states, in one vector. */
const NAMES = ['uLight', 'uBody', 'uR', 'uAmp', 'uFreq', 'uArc', 'uComet', 'uRim', 'uCore', 'uStruck', 'uNotch'] as const;
function look(state: VoiceState): number[] {
  const v = tokens.voice[state];
  const core = 'core' in v ? v.core : tokens.voice.idle.core;
  const on = (b: boolean) => (b ? 1 : 0);
  return [
    v.light, on('core' in v), v.shape === 'small' ? 0.85 : 1, state === 'listening' ? 0.04 : 0.09, 1.2,
    on(v.motion === 'drain'), on(v.motion === 'spin'), on(v.motion === 'mic'), on(v.motion === 'voice'), on(v.shape === 'struck'), on(v.shape === 'notched'),
    ...rgb(tokens.color.dark[v.color as 'accent']), ...rgb(core[0]!), ...rgb(core[1]!),
  ];
}
/** How fast the plasma flows: a comet runs round a still core, a resting orb is slow. */
const FLOW: Partial<Record<VoiceState, number>> = { idle: 0.35, thinking: 1 };
const FPS: Partial<Record<VoiceState, number>> = { idle: 12 };

function start(canvas: HTMLCanvasElement, now: () => Voice): (() => void) | null {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(p);
  gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, canvas.width, canvas.height);
  const at = Object.fromEntries([...NAMES, 'uT', 'uLeft', 'uPx', 'uCol', 'uA', 'uB', 'uHist'].map((n) => [n, gl.getUniformLocation(prog, n)]));

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let state = now().state;
  let cur = look(state);
  let from = cur;
  let changed = -1e9;
  let total = 1; // the follow-up window's length, ms
  let t = 0;
  let last = performance.now();
  let drawn = '';
  let loud = 0;
  let heard = 0;
  const hist = new Float32Array(HIST);
  let raf = 0;

  const frame = (ms: number) => {
    raf = requestAnimationFrame(frame);
    const v = now();
    if (v.state !== state) {
      from = cur;
      state = v.state;
      changed = ms;
      if (v.until) total = Math.max(1, v.until - Date.now());
    }
    const time = tokens.time[state === 'listening' ? 'listen' : state === 'idle' ? 'rest' : 'change'];
    const k = calm.matches ? 1 : Math.min(1, (ms - changed) / time);
    const still = calm.matches || tokens.voice[state].motion === 'still';
    const gap = 1000 / (k < 1 ? 60 : (FPS[state] ?? 32));
    if (ms - last < gap - 4) return;
    const dt = Math.min(0.1, (ms - last) / 1000);
    last = ms;
    const left = v.until ? Math.max(0, Math.min(1, (v.until - Date.now()) / total)) : 1;
    const key = `${state} ${k} ${calm.matches && v.state === 'ready' ? left.toFixed(2) : ''}`;
    if (still && key === drawn) return;
    drawn = key;
    const goal = look(state);
    const e = 1 - (1 - k) ** 3;
    cur = goal.map((g, i) => from[i]! + (g - from[i]!) * e);
    if (!still) t += dt * (FLOW[state] ?? 1);
    loud += ((state === 'listening' || state === 'speaking' ? level.value : 0) - loud) * (1 - Math.exp(-dt / 0.06));
    for (heard += dt; heard >= 0.05; heard -= 0.05) hist.copyWithin(1, 0);
    hist[0] = loud;
    const breath = state === 'idle' && !still ? 1 + 0.03 * Math.sin((ms / 6000) * 2 * Math.PI) : 1;
    NAMES.forEach((n, i) => gl.uniform1f(at[n]!, cur[i]! * (n === 'uR' ? breath : 1) * (calm.matches && /Comet|Rim|Core/.test(n) ? 0 : 1)));
    gl.uniform3fv(at.uCol!, cur.slice(11, 14));
    gl.uniform3fv(at.uA!, cur.slice(14, 17));
    gl.uniform3fv(at.uB!, cur.slice(17, 20));
    gl.uniform1f(at.uT!, t);
    gl.uniform1f(at.uLeft!, left);
    gl.uniform1f(at.uPx!, 2 / canvas.width);
    gl.uniform1fv(at.uHist!, hist);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  raf = requestAnimationFrame(frame);
  return () => {
    cancelAnimationFrame(raf);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
}

/** `size`: CSS pixels, square. The ring is about half of it; the rest is room for the glow and the ripples. */
export function Orb({ voice, size }: { voice: Voice; size: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const now = useRef(voice);
  now.current = voice;
  const [flat, setFlat] = useState(false);
  useEffect(() => {
    const stop = start(canvas.current!, () => now.current);
    if (!stop) setFlat(true);
    return () => stop?.();
  }, [size]);
  const px = Math.round(size * Math.min(2, window.devicePixelRatio || 1));
  return (
    <div className={`orb${flat ? ' flat' : ''}`} style={{ width: size, height: size }} data-state={voice.state} aria-hidden="true">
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
