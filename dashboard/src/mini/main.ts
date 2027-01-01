import '@fontsource/manrope/latin-200.css';
import '@fontsource/manrope/vietnamese-200.css';
import '@fontsource/manrope/latin-400.css';
import '@fontsource/manrope/vietnamese-400.css';
import '@fontsource/manrope/latin-500.css';
import '@fontsource/manrope/vietnamese-500.css';
import '@fontsource/manrope/latin-600.css';
import '@fontsource/manrope/vietnamese-600.css';
import { sceneExpiresAt } from '@vega/contract';
import type { SceneMessage } from '@vega/contract';
import { createDataSource } from '../data/datasource';
import { ACTIONS, PAGES, idleFaces, idleTurn, initialNav, keyOf, pageView, promptOf, sceneText, step, tap } from './nav';
import type { Face, Key, NavState } from './nav';
import { chip } from './icons';
import type { IconName } from './icons';
import { ring, stops } from '../desk/ring';
import type { Hue } from '../desk/ring';

/** Paints the small front screen (mini.html). Text only through textContent: scene data comes from the network. */
const source = createDataSource();
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = (tag: string, text = '', cls = '', i?: number) => {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  if (i !== undefined) e.dataset.i = String(i); // a touch target: see the pointer handlers
  return e;
};

let nav = initialNav();
let scene: SceneMessage | null = null;
let sceneUntil: number | null = null;
let toast = '';
let shownPage = nav.page; // to slide the next page in from the side it was turned to
// a minute with no key or touch: the intro, then the ambient clock (as vega_mini.py); a key or touch only wakes it
const IDLE_MS = 60_000;
let lastInput = Date.now();
let ambient = false;
let swallow = false; // a touch that only woke the screen: its lift does nothing either
function wake(): boolean {
  lastInput = Date.now();
  if (!ambient) return false;
  ambient = false;
  paint();
  return true;
}
let toastTimer: ReturnType<typeof setTimeout> | null = null;
const mine = new Set<string>();

// icon and colour of each reading and quick command (iOS system colours); a reminder's title gets the bell
const ROW_ICON: Record<string, [IconName, string]> = {
  'Độ ẩm': ['droplet', '#32ade6'],
  'CO₂': ['cloud', '#ff9500'],
  'Có người': ['user', '#5856d6'],
  VEGAS: ['ring', '#007aff'],
  CPU: ['cpu', '#ff9500'],
  RAM: ['db', '#af52de'],
  'Chạy được': ['clock', '#8e8e93'],
  Mạng: ['wifi', '#007aff'],
  'AI hôm nay': ['sparkles', '#ff2d55'],
  'CI lỗi': ['alert', '#ff3b30'],
};
const ACTION_ICON: Record<string, [IconName, string]> = {
  'bản tin sáng': ['sun', '#ff9500'],
  'xem camera': ['camera', '#34c759'],
  'tập trung 25 phút': ['target', '#5856d6'],
  'dừng tập trung': ['stop', '#8e8e93'],
  'chế độ ngủ': ['moon', '#5e5ce6'],
};
const SCENE_ICON: Partial<Record<SceneMessage['scene'], [IconName, string]>> = {
  listen: ['mic', '#007aff'],
  think: ['sparkles', '#af52de'],
  research: ['search', '#007aff'],
  locate: ['pin', '#ff3b30'],
  vision: ['camera', '#34c759'],
  briefing: ['sun', '#ff9500'],
  focus: ['target', '#5856d6'],
  alert: ['alert', '#ff3b30'],
  success: ['check', '#34c759'],
  sleep: ['moon', '#5e5ce6'],
  media: ['music', '#ff2d55'],
};
/** The orb's waves (desk/ring.tsx) in the scene, the intro and an empty page; as vega_mini.py draws them. */
const SCENE_HUE: Partial<Record<SceneMessage['scene'], Hue>> = { listen: 'teal', think: 'violet', research: 'violet', alert: 'red' };
const FLOW: Partial<Record<SceneMessage['scene'], number>> = { listen: 1.7, think: 0.8, research: 0.8 };
const calm = matchMedia('(prefers-reduced-motion: reduce)');
function orb(id: string, r: number, hue: Hue = 'blue', t = 1.3, part = 1): void {
  const c = $<HTMLCanvasElement>(id);
  const g = c.getContext('2d')!;
  g.setTransform(2, 0, 0, 2, c.width / 2, c.height / 2);
  g.clearRect(-c.width, -c.height, 2 * c.width, 2 * c.height);
  if (part > 0) ring(g, r, part, t, stops(hue, 'dark'), { swing: 0.14 });
}
let introAt = 0;
let faces: Face[] = [];
let faceKey = '';
/** The idle screen's turn: the next face comes in behind a wave of light, the one before leaves. */
function idle(s: ReturnType<typeof source.getSnapshot>, now: number): void {
  const since = Math.max(0, (performance.now() - introAt) / 1000 - 2.6);
  if (!faces.length || idleTurn(faces.length, since) === 0) faces = idleFaces(s, now); // looked at again when the clock is back: none of the others jumps
  const f = faces[idleTurn(faces.length, since)]!;
  const was = document.querySelector<HTMLElement>('#faces .face:not(.out)');
  const text = [f.key, f.big, f.under, f.line].join('|');
  if (was && was.dataset.text === text) return;
  const face = el('div', '', 'face');
  face.dataset.text = text;
  const big = el('div', f.big, 'big');
  if (/[a-zờú]/.test(f.big)) big.classList.add('words');
  if (f.icon) face.append(chip(f.icon, '#f5f5f5'));
  face.append(big, el('div', f.under, 'under'), el('div', f.line, 'line'));
  if (was && f.key !== faceKey) {
    was.classList.add('out');
    face.classList.add('in');
    const light = el('div', '', `sweep ${f.hue}`);
    $('faces').append(light);
    setTimeout(() => (was.remove(), light.remove()), calm.matches ? 0 : 900);
  } else was?.remove();
  faceKey = f.key;
  $('faces').append(face);
}
setInterval(() => ambient && idle(source.getSnapshot(), Date.now()), 500);
let orbFrame = 0;
function orbs(ms = performance.now()): void {
  cancelAnimationFrame(orbFrame);
  const now = scene && !$('scene').hidden ? scene.scene : null;
  const flow = calm.matches ? 0 : ((now && FLOW[now]) ?? 0);
  if (now) orb('sOrb', 38, SCENE_HUE[now], 1.3 + (ms / 1000) * flow);
  const k = calm.matches ? 9 : (ms - introAt) / 1000;
  if (ambient) orb('aOrb', 34, 'blue', 1.3 + k * 0.9, 1 - (1 - Math.min(1, k)) ** 3);
  if (flow || (ambient && k < 2.6)) orbFrame = requestAnimationFrame(orbs);
}
$('toast').prepend(chip('ring', '#f5f5f5'));

function showToast(text: string, ms = 8000): void {
  toast = text;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast = '';
    paint();
  }, ms);
}

function send(text: string): void {
  const id = source.sendCommand(text);
  if (id) mine.add(id);
  showToast(id ? `Đã gửi: ${text}` : 'Không gửi được: mất kết nối', id ? 4000 : 6000);
}

function paint(): void {
  const s = source.getSnapshot();
  const now = Date.now();
  if (scene && sceneUntil !== null && sceneUntil <= now) {
    scene = null;
    nav = { ...nav, prompt: null, choice: 0 }; // the brain stopped waiting for the answer
  }
  const busy = !!nav.prompt || !!toast || (!!scene && scene.scene !== 'idle');
  if (busy || now - lastInput < IDLE_MS) ambient = false;
  else if (!ambient) {
    ambient = true;
    introAt = performance.now();
    faces = [];
    nav = initialNav(); // it wakes on the home page
  }
  const d = new Date(now);
  $('ambient').hidden = !ambient;
  if (ambient) idle(s, now);
  $('clock').textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  $('conn').dataset.state = s.conn;

  const page = PAGES[nav.page]!;
  const v = pageView(page, s, now);
  $('title').textContent = v.title;
  const app = $('app');
  app.dataset.page = page;
  const none = page === 'next' && !v.rows.length;
  $('none').hidden = !none;
  $('noneText').textContent = v.big;
  if (none) orb('nOrb', 32);
  if (nav.page !== shownPage) {
    const n = PAGES.length;
    delete app.dataset.slide;
    void app.offsetWidth; // restart the animation when pages turn quickly
    app.dataset.slide = (nav.page - shownPage + n) % n <= n / 2 ? 'next' : 'prev';
    shownPage = nav.page;
  }
  const deg = /^(.*)(°C)$/.exec(v.big); // a small unit beside a big reading
  $('big').replaceChildren(...(deg ? [deg[1]!, el('small', deg[2])] : v.big ? [v.big] : []));
  const pill = $('pill');
  pill.hidden = !v.warn;
  pill.textContent = page === 'home' ? 'CO₂ cao' : 'Nóng';
  const body = $('body');
  body.replaceChildren();
  if (page === 'actions') {
    ACTIONS.forEach((a, i) => {
      const li = el('li', '', nav.inList && i === nav.item ? 'sel' : '', i);
      li.append(chip(...(ACTION_ICON[a.command] ?? (['ring', '#007aff'] as const))), el('span', a.label));
      body.append(li);
    });
    body.append(el('li', nav.inList ? 'Xoay để chọn · nhấn để gửi · giữ để thoát' : 'Chạm một lệnh để gửi · giữ để quay lại', 'hint'));
  } else {
    for (const [k, val] of v.rows) {
      const on = k === 'Có người' && val === 'Có';
      const warn = (k === 'CO₂' && !!v.warn) || k === 'CI lỗi';
      const li = el('li', '', on ? 'on' : warn ? 'warn' : '');
      const text = el('div');
      const num = /^(\d[\d.,]*)\s?(%|ppm|ms)$/.exec(val); // a reading drawn big with its unit small
      const b = num ? el('b', num[1], 'num') : el('b', val);
      if (num) b.append(el('small', num[2]));
      text.append(el('span', k), b);
      li.append(chip(...(ROW_ICON[k] ?? (['bell', '#ff3b30'] as const))), text);
      body.append(li);
    }
  }
  const tiles = page === 'actions' ? ACTIONS.length : v.rows.length;
  const cols = page === 'home' || page === 'next' || tiles === 4 ? 2 : 3;
  // the last row fills the width: no hole beside it
  if (tiles > 1) [...body.children].slice(0, tiles).forEach((li, i) => ((li as HTMLElement).style.gridColumn = `span ${6 / (i < tiles - (tiles % cols) ? cols : tiles % cols)}`));
  $('dots').replaceChildren(...PAGES.map((_, i) => el('i', '', i === nav.page ? 'on' : '')));

  const sc = $('scene');
  sc.hidden = !scene || scene.scene === 'idle' || !!nav.prompt; // a question shows over the dimmed page, not its scene
  if (scene && !sc.hidden) {
    const t = sceneText(scene);
    $('sIcon').querySelector('.chip')?.remove();
    $('sIcon').append(chip(...(SCENE_ICON[scene.scene] ?? (['ring', '#007aff'] as const))));
    $('sLabel').textContent = t.label;
    $('sLine').textContent = t.line;
  }

  const pr = $('prompt');
  pr.hidden = !nav.prompt;
  if (nav.prompt) {
    $('pTitle').textContent = nav.prompt.title;
    $('pChoices').replaceChildren(...nav.prompt.choices.map((c, i) => el('li', c.label, i === nav.choice ? 'sel' : '', i)));
  }

  const tt = $('toast');
  tt.hidden = !toast;
  $('toastText').textContent = toast;
  orbs();
}

function act(next: (s: NavState) => { state: NavState; send: string | null }): void {
  // a scene on screen (not a question): any press or tap goes back to the pages
  if (!nav.prompt && scene && scene.scene !== 'idle') {
    scene = null;
    return paint();
  }
  const asked = !!nav.prompt;
  const r = next(nav);
  nav = r.state;
  if (asked && !nav.prompt) scene = null; // answered (or dismissed): back to the pages, not to the alert card
  if (r.send) send(r.send);
  paint();
}
const press = (key: Key) => act((s) => step(s, key));

document.addEventListener('keydown', (e) => {
  const k = keyOf(e.key);
  if (!k || e.repeat) return;
  e.preventDefault();
  if (!wake()) press(k);
});
// a knob set up as a mouse wheel instead of keys works too
let wheel = 0;
document.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (wake()) return;
    wheel += e.deltaY;
    if (Math.abs(wheel) < 40) return;
    press(wheel > 0 ? 'down' : 'up');
    wheel = 0;
  },
  { passive: false },
);

// touch (and a mouse on a PC): swipe = turn, hold 0.6 s = back, tap = pick what is under the finger
let down: { x: number; y: number; t: number } | null = null;
document.addEventListener('pointerdown', (e) => {
  down = { x: e.clientX, y: e.clientY, t: e.timeStamp };
  swallow = wake() || swallow;
});
document.addEventListener('pointercancel', () => {
  down = null;
});
document.addEventListener('pointerup', (e) => {
  if (!down) return;
  if (swallow) {
    swallow = false;
    down = null;
    return;
  }
  const dx = e.clientX - down.x;
  const dy = e.clientY - down.y;
  const held = e.timeStamp - down.t;
  down = null;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) return press(dx < 0 ? 'down' : 'up');
  if (held >= 600) return press('back');
  const hit = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-i]') : null;
  act((s) => tap(s, hit ? { index: Number(hit.dataset.i) } : { side: e.clientX < innerWidth / 2 ? -1 : 1 }));
});
document.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press on touch opens it otherwise

source.subscribe(() => paint());
source.onScene((sc) => {
  const now = Date.now();
  const until = sceneExpiresAt(sc, now);
  if (until !== null && until <= now) return;
  scene = sc;
  sceneUntil = until;
  const q = promptOf(sc);
  nav = { ...nav, prompt: q, choice: 0 };
  paint();
});
source.onResult((id, text) => {
  if (mine.delete(id)) showToast(text);
  paint();
});
source.onAnnounce((text) => {
  showToast(text, 15_000);
  paint();
});
source.start();
paint();
setInterval(paint, 5_000); // clock and "25 phút nữa" keep moving; the ambient screen starts within 5 s of its minute
