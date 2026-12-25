// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SCENES, parseScene } from '@vega/contract';
import type { SceneMessage, SceneName } from '@vega/contract';
import { renderScene } from '../src/scene/render';
import { loadTemplate, sectionsHtml } from './dom';

const EX = resolve(import.meta.dirname, '../../tools/sim/examples');
const example = (name: SceneName): SceneMessage => {
  const r = parseScene(readFileSync(resolve(EX, `${name}.json`), 'utf8'));
  if (!r.ok) throw new Error(`${name}.json: ${r.error}`);
  return r.scene;
};
const hooks = { setLog: vi.fn(), setVision: vi.fn() };
const $ = (s: string) => document.querySelector<HTMLElement>(s)!;
const bare = (scene: SceneName): SceneMessage => ({ v: 1, scene });

beforeEach(() => {
  loadTemplate();
  hooks.setLog.mockClear();
  hooks.setVision.mockClear();
});

describe('examples', () => {
  it('there is one valid example per template', () => {
    const files = readdirSync(EX).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).sort();
    expect(files).toEqual([...SCENES].sort());
  });
});

describe('renderScene fills the template from data', () => {
  it('idle / listen / think', () => {
    renderScene(example('idle'), document, hooks);
    expect($('#caption').textContent).toBe('Standing by · all quiet');
    expect($('#caption').dataset.text).toBe('Standing by · all quiet');
    renderScene(example('listen'), document, hooks);
    expect($('#transcript').dataset.text).toContain('temperature in the bedroom');
    expect($('#transcript').textContent).toBe('');
    renderScene(example('think'), document, hooks);
    expect([...document.querySelectorAll('#chips .chip')].map((c) => [c.textContent, (c as HTMLElement).dataset.s])).toEqual([
      ['Parse intent', 'done'], ['Query room sensors', 'done'], ['Draft answer', 'run'],
    ]);
    expect($('#plan').dataset.text).toBe('→ room.read(bedroom) · window.state()');
  });

  it('research: title, step, stat, chart, steps, source, compare, note, log', () => {
    renderScene(example('research'), document, hooks);
    expect($('#rtitle').textContent).toBe('Research: standing desk height for a 178 cm user');
    expect($('[data-tpl=research] .rstep').textContent).toBe('step 4/5 · comparing sources');
    expect($('#srcCount').dataset.to).toBe('9');
    expect($('#srcMeter').dataset.to).toBe('80');
    expect($('[data-p=stat] > .t').textContent).toContain('ergonomics guides');
    expect($('[data-p=stat] .hd .id').textContent).toBe('vg-0207');
    expect(document.querySelectorAll('#bars i')).toHaveLength(24);
    expect(document.querySelectorAll('#bars i.w').length).toBe(9); // values above 1000
    expect($('[data-p=co2] .thr').style.bottom).toBe('66.67%');
    expect($('[data-p=co2] .thr span').textContent).toBe('threshold 1,000 ppm');
    expect([...document.querySelectorAll('[data-p=co2] .yax span')].map((s) => s.textContent)).toEqual(['1,500', '1,000', '500', '0']);
    expect($('[data-p=co2] .t.x-only').textContent).toContain('Peak 1,300 ppm at 07:00');
    expect($('[data-p=co2] .row > .t').textContent).toBe('Above threshold 8 h');
    expect([...document.querySelectorAll('#steps li')].map((l) => (l as HTMLElement).dataset.s)).toEqual(['done', 'done', 'done', 'run', 'wait']);
    expect($('[data-p=source] .t.hl').textContent).toBe('Elbows at 90° when typing');
    expect($('[data-p=compare] .hd [data-scr]').textContent).toBe('compare // fixed vs electric');
    expect([...document.querySelectorAll('.cmp thead th')].map((t) => t.textContent)).toEqual(['Criterion', 'Fixed', 'Electric']);
    expect(document.querySelectorAll('.cmp tbody tr')).toHaveLength(3);
    expect(document.querySelector('.cmp tbody tr td.ok')?.textContent).toBe('62–128 cm');
    expect(document.querySelector('.cmp tbody tr td.w')?.textContent).toBe('One setting');
    expect($('#note').dataset.text).toContain('elbows sit at about 90°');
    expect($('[data-p=note] > span.id').textContent).toBe('sources [2] [5] · verified');
    expect(hooks.setLog).toHaveBeenCalledWith(expect.arrayContaining([['agent', 'Parsed request → desk height for 178 cm']]));
  });

  it('research chart without summary computes the peak', () => {
    renderScene({ v: 1, scene: 'research', data: { chart: { values: [10, 50, 20] } } }, document, hooks);
    expect($('[data-p=co2] .t.x-only').textContent).toBe('Peak 50 ppm at 01:00.');
    expect($('[data-p=co2] .row > .t').textContent).toBe('Within range all day');
  });

  it('locate / vision / briefing / focus / alert / success / sleep', () => {
    renderScene(example('locate'), document, hooks);
    expect($('[data-tpl=locate] .rhead h1').textContent).toBe('Locate: nearest pharmacy');
    expect($('#dist').dataset.to).toBe('0.8');
    expect(document.querySelectorAll('.turns li')).toHaveLength(3);
    expect($('[data-p=target] .coord').textContent).toContain('10.7712');
    renderScene(example('vision'), document, hooks);
    expect($('.vhud.tl').textContent).toContain('CAM-01 · DESK');
    expect($('.vhud.tl .rec')).not.toBeNull();
    renderScene(example('briefing'), document, hooks);
    expect($('.greet .k').textContent).toBe('Thu · 19 Nov · morning briefing');
    expect($('[data-p=b1] .hd [data-scr]').textContent).toBe('today // 2 events');
    expect(document.querySelector('[data-p=b1] .agenda li.hot b')?.textContent).toBe('15:30');
    expect($('[data-p=b2] .hd [data-scr]').textContent).toBe('inbox // 1 unread');
    expect($('[data-p=b4] .t').textContent).toBe('3 passing · 0 failing');
    renderScene(example('focus'), document, hooks);
    expect($('#timer').dataset.total).toBe('3000');
    expect($('#timer').textContent).toBe('50:00');
    renderScene(example('alert'), document, hooks);
    expect($('.alert-card .err').textContent).toContain('TS2345');
    expect($('.alert-card .hd [data-scr]').textContent).toBe('Khẩn // build failed');
    renderScene({ v: 1, scene: 'alert', level: 'normal', data: { title: 'nhắc sếp' } }, document, hooks);
    expect($('.alert-card .hd [data-scr]').textContent).toBe('Thông tin // nhắc sếp');
    renderScene({ v: 1, scene: 'alert', data: { title: 'xác nhận' } }, document, hooks);
    expect($('.alert-card .hd [data-scr]').textContent).toBe('Cần chú ý // xác nhận');
    renderScene(example('success'), document, hooks);
    expect(document.querySelectorAll('.checks li')).toHaveLength(3);
    renderScene(example('sleep'), document, hooks);
    expect($('#lightsOff').dataset.from).toBe('20');
    expect($('#lightsOff').textContent).toBe('20');
    expect($('[data-tpl=sleep] .hint').textContent).toBe('Lights off in 20 s · alarm 06:45 · do not disturb on');
  });

  it('never inserts network text as HTML', () => {
    const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    renderScene({ v: 1, scene: 'research', data: { title: evil, note: { text: evil }, steps: [{ label: evil, state: 'run' }], compare: { title: evil, columns: [evil, evil], rows: [{ label: evil, cells: [{ text: evil }] }] } } }, document, hooks);
    renderScene({ v: 1, scene: 'briefing', data: { agenda: [{ time: '1', title: evil }], room: evil } }, document, hooks);
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(document.querySelectorAll('script')).toHaveLength(0);
    expect($('#rtitle').textContent).toBe(evil);
  });
});

describe('missing fields fall back to the template defaults', () => {
  for (const scene of SCENES) {
    it(`${scene}: bare scene restores exactly what the template shipped with`, () => {
      const before = sectionsHtml();
      renderScene(example(scene), document, hooks);
      expect(sectionsHtml()[scene], 'example data should change something').not.toBe(before[scene]);
      renderScene(bare(scene), document, hooks);
      expect(sectionsHtml()).toEqual(before);
    });
  }
  it('alert buttons follow the data: Confirm/Cancel for a confirmation, Explain/Open for a failed build', () => {
    const shown = () => [...document.querySelectorAll<HTMLElement>('.alert-card .acts button')].filter((b) => !b.hidden).map((b) => `#${b.id}`); // in their order
    renderScene({ v: 1, scene: 'alert', data: { title: 'confirm action', confirm: true } }, document, hooks);
    expect(shown()).toEqual(['#aCancel', '#aConfirm', '#aSnooze']);
    renderScene({ v: 1, scene: 'alert', data: { title: 'build failed', explain: true, url: 'https://github.com/me/vega/actions/runs/4' } }, document, hooks);
    expect(shown()).toEqual(['#aExplain', '#aOpen', '#aSnooze']);
    expect($('#aOpen').dataset.url).toBe('https://github.com/me/vega/actions/runs/4');
    renderScene({ v: 1, scene: 'alert', data: { title: 'reminder', error: 'gọi mẹ', snooze: true } }, document, hooks);
    expect(shown()).toEqual(['#aLater', '#aSnooze']);
    renderScene({ v: 1, scene: 'alert', data: { title: 'plain' } }, document, hooks);
    expect(shown()).toEqual(['#aSnooze']);
    expect($('#aOpen').dataset.url).toBeUndefined();
  });
  it('a research run by the brain hides the chart and comparison panels it sends no data for', () => {
    renderScene({ v: 1, scene: 'research', data: { title: 'q', steps: [{ label: 'Plan', state: 'run' }] } }, document, hooks);
    expect($('[data-p=co2]').hidden).toBe(true);
    expect($('[data-p=compare]').hidden).toBe(true);
    renderScene({ v: 1, scene: 'research', data: { title: 'q', steps: [{ label: 'Plan', state: 'done' }], compare: { title: 'A vs B', columns: ['', 'A'], rows: [{ label: 'x', cells: [{ text: '1' }] }] } } }, document, hooks);
    expect($('[data-p=compare]').hidden).toBe(false);
    renderScene({ v: 1, scene: 'research' }, document, hooks);
    expect($('[data-p=co2]').hidden).toBe(false);
  });

  it('vision: a photo from the brain goes to the Vision engine, demo scenes keep the painted desk (M7)', () => {
    const objects = [{ label: 'Cốc', box: [0.1, 0.2, 0.3, 0.4] as [number, number, number, number] }];
    renderScene({ v: 1, scene: 'vision', data: { camera: 'CAM-01', frame: '/vision/frame/abcdefgh12', status: 'ok', objects } }, document, hooks);
    expect(hooks.setVision).toHaveBeenLastCalledWith(expect.objectContaining({ frame: '/vision/frame/abcdefgh12', objects, status: 'ok', camera: 'CAM-01' }));
    renderScene({ v: 1, scene: 'vision', data: { status: 'unplugged' } }, document, hooks);
    expect(hooks.setVision).toHaveBeenLastCalledWith(expect.objectContaining({ frame: undefined, objects: undefined, status: 'unplugged' }));
    renderScene({ v: 1, scene: 'vision', data: { camera: 'CAM-01', mode: 'live' } }, document, hooks); // M7.1
    expect(hooks.setVision).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'live', camera: 'CAM-01' }));
    renderScene({ v: 1, scene: 'vision', data: { camera: 'CAM-02' } }, document, hooks);
    expect(hooks.setVision).toHaveBeenLastCalledWith(null);
  });
  it('partial data only changes the fields given', () => {
    const before = $('[data-p=stat] > .t').textContent;
    renderScene({ v: 1, scene: 'research', data: { title: 'Only a title' } }, document, hooks);
    expect($('#rtitle').textContent).toBe('Only a title');
    expect($('[data-p=stat] > .t').textContent).toBe(before);
    expect(document.querySelectorAll('#steps li')).toHaveLength(5);
    expect(hooks.setLog).toHaveBeenLastCalledWith(null);
  });
  it('a second scene with fewer fields resets what the first one set', () => {
    renderScene(example('research'), document, hooks);
    renderScene({ v: 1, scene: 'research', data: { title: 'Second' } }, document, hooks);
    expect($('#rtitle').textContent).toBe('Second');
    expect($('#srcCount').dataset.to).toBe('12');
    expect($('[data-p=compare] .hd [data-scr]').textContent).toBe('compare // NDIR vs MOX');
    expect($('[data-p=compare] .hd [data-scr]').dataset.final).toBeUndefined();
  });
});
