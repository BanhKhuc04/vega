import { describe, expect, it } from 'vitest';
import { parseScene } from '@vega/contract';
import type { SceneMessage } from '@vega/contract';
import { ACTIONS, PAGES, idleFaces, idleTurn, initialNav, inVi, keyOf, pageView, promptOf, sceneText, step, tap, uptimeVi } from '../src/mini/nav';
import type { Key, NavState } from '../src/mini/nav';
import { MockSource } from '../src/data/mock-source';

const scene = (o: Record<string, unknown>): SceneMessage => {
  const r = parseScene({ v: 1, ...o });
  if (!r.ok) throw new Error(r.error);
  return r.scene;
};

const run = (keys: Key[], s: NavState = initialNav()) => {
  const sent: string[] = [];
  for (const k of keys) {
    const r = step(s, k);
    s = r.state;
    if (r.send) sent.push(r.send);
  }
  return { s, sent };
};

describe('mini screen knob', () => {
  it('maps keys from the knob service and a keyboard', () => {
    expect(['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'a'].map(keyOf)).toEqual(['down', 'up', 'enter', 'back', null]);
  });

  it('turning cycles the pages both ways and long press goes home', () => {
    expect(run(['down']).s.page).toBe(1);
    expect(run(['up']).s.page).toBe(PAGES.length - 1);
    expect(run(['down', 'down', 'back']).s.page).toBe(0);
  });

  it('opens the quick commands, picks one and sends it', () => {
    const toActions: Key[] = ['up']; // actions is the last page
    const { s, sent } = run([...toActions, 'enter', 'down', 'enter']);
    expect(sent).toEqual([ACTIONS[1]!.command]);
    expect(s.inList).toBe(false);
    expect(run([...toActions, 'enter', 'up', 'back']).sent).toEqual([]); // long press leaves without sending
  });

  it('enter on a page without commands does nothing', () => {
    expect(run(['enter'])).toEqual({ s: initialNav(), sent: [] });
  });

  it('a confirmation from the brain takes the knob, defaults to cancel', () => {
    const q = promptOf(scene({ scene: 'alert', data: { title: 'Tắt PC?', confirm: true } }))!;
    expect(q.choices.map((c) => c.command)).toEqual(['no', 'yes']);
    const start = { ...initialNav(), prompt: q };
    expect(run(['enter'], start).sent).toEqual(['no']);
    expect(run(['down', 'enter'], start).sent).toEqual(['yes']);
    expect(run(['back'], start)).toMatchObject({ sent: [], s: { prompt: null } });
  });

  it('a reminder offers snooze; plain alerts and other scenes ask nothing', () => {
    expect(promptOf(scene({ scene: 'alert', data: { title: 'Uống nước', snooze: true } }))!.choices[1]!.command).toBe('snooze');
    expect(promptOf(scene({ scene: 'alert', data: { title: 'CI failed' } }))).toBeNull();
    expect(promptOf(scene({ scene: 'success', data: { title: 'Xong' } }))).toBeNull();
  });

  it("the brain's Confirm card asks its question (error), not its label (title)", () => {
    expect(promptOf(scene({ scene: 'alert', data: { title: 'confirm action', error: 'Lock the PC?', confirm: true } }))!.title).toBe('Lock the PC?');
  });

  it('scene text falls back when data is missing', () => {
    expect(sceneText(scene({ scene: 'listen', data: { transcript: 'bật đèn' } }))).toEqual({ label: 'Đang nghe', line: 'bật đèn' });
    expect(sceneText(scene({ scene: 'think' })).line).toBe('');
  });

  it('pages render from a snapshot', () => {
    const snap = new MockSource().getSnapshot();
    const now = Date.now();
    for (const p of PAGES) expect(pageView(p, snap, now).title).toBeTruthy();
    expect(pageView('next', { ...snap, next: null }, now).big).toBe('Chưa có việc nào');
    const at = new Date(2026, 11, 19, 16, 30).getTime();
    expect(pageView('next', { ...snap, next: { title: 'Họp', detail: 'B204', at } }, at).rows).toEqual([['lúc 16:30 · B204', 'Họp']]);
    expect(inVi(0)).toBe('bây giờ');
    expect(inVi(125 * 60_000)).toBe('2 giờ 05 phút nữa');
    expect([3000, 3600 * 31, 3600 * 24 * 5 + 99].map(uptimeVi)).toEqual(['50 phút', '31 giờ', '5 ngày']);
  });

  it('the idle screen turns through what is known and fresh, the clock first', () => {
    const now = new Date(2027, 0, 1, 16, 5).getTime();
    const s = { ...new MockSource().getSnapshot(), env: null, next: { title: 'Giải tích', detail: 'D9-102', at: now + 135 * 60_000 }, weather: { sky: 'rain' as const, tempC: 21.4, minC: 16, maxC: 24, rainPct: 60, ts: now } };
    expect(idleFaces(s, now)).toEqual([
      { key: 'clock', hue: 'blue', big: '16:05', under: 'Thứ Sáu, 1 tháng 1', line: '18:20 · Giải tích · D9-102' },
      { key: 'weather', hue: 'teal', icon: 'droplet', big: '21°', under: 'Có mưa · 60 %', line: 'Hôm nay 16° đến 24°' },
      { key: 'next', hue: 'violet', icon: 'clock', big: '2 giờ 15', under: 'nữa tới Giải tích', line: 'D9-102' },
    ]);
    expect(idleFaces({ ...s, weather: { ...s.weather, ts: now - 4 * 3_600_000 }, next: null }, now).map((f) => f.key)).toEqual(['clock']);
    expect([0, 13.9, 14, 20.9, 21, 28].map((t) => idleTurn(3, t))).toEqual([0, 0, 1, 1, 2, 0]);
    expect(idleTurn(1, 500)).toBe(0);
  });

  it('a sensor silent for 15 minutes shows no reading and no CO₂ warning', () => {
    const snap = new MockSource().getSnapshot();
    const now = snap.env!.ts;
    const env = { ...snap.env!, co2Ppm: 5000 };
    expect(pageView('home', { ...snap, env }, now)).toMatchObject({ warn: true });
    const old = pageView('home', { ...snap, env }, now + 16 * 60_000);
    expect(old).toMatchObject({ big: '—', warn: false });
    expect(old.rows[1]).toEqual(['CO₂', '—']);
  });

  it('touch: a tap picks the command or answer under it, a side tap turns, nothing else sends', () => {
    const actions = { ...initialNav(), page: PAGES.indexOf('actions') };
    expect(tap(actions, { index: 2 }).send).toBe(ACTIONS[2]!.command);
    expect(tap(initialNav(), { side: 1 }).state.page).toBe(1);
    expect(tap(initialNav(), { side: -1 }).state.page).toBe(PAGES.length - 1);
    expect(tap(initialNav(), { index: 0 })).toEqual({ state: initialNav(), send: null }); // no list on the home page
    expect(tap({ ...actions, inList: true }, { side: 1 }).state).toEqual({ ...actions, inList: true });
    const prompt = promptOf(scene({ scene: 'alert', data: { title: 'Tắt PC?', confirm: true } }))!;
    const asked = { ...initialNav(), prompt };
    expect(tap(asked, { index: 1 })).toEqual({ state: { ...asked, prompt: null, choice: 0 }, send: 'yes' });
    expect(tap(asked, { side: 1 })).toEqual({ state: asked, send: null }); // a stray tap never answers
  });
});
