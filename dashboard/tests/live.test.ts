// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveBinder, NO_DATA, NO_SENSOR, fmtAgo, fmtIn, liveText, statusLine } from '../src/ui/live';
import { CONN_LABEL, nextTier, renderCam, renderConn, renderLocalAi, renderMic, renderQuality } from '../src/ui/chrome';
import { emptySnapshot, sampleSnapshot } from '../src/data/sample';
import type { Snapshot } from '../src/data/types';
import { loadTemplate } from './dom';

const NOW = new Date(2026, 10, 18, 12, 0, 0).getTime();
const $ = (k: string) => document.querySelector<HTMLElement>(`[data-live="${k}"]`)!;

describe('formatters', () => {
  it('fmtAgo', () => {
    expect(fmtAgo(10_000)).toBe('vừa xong');
    expect(fmtAgo(4 * 60_000)).toBe('4 phút trước');
    expect(fmtAgo(3 * 3600_000)).toBe('3 giờ trước');
    expect(fmtAgo(50 * 3600_000)).toBe('2 ngày trước');
  });
  it('fmtIn', () => {
    expect(fmtIn(-5)).toBe('bây giờ');
    expect(fmtIn(20 * 60_000)).toBe('sau 20 phút');
    expect(fmtIn((3 * 60 + 6) * 60_000)).toBe('sau 3 giờ 06 phút');
  });
});

describe('liveText', () => {
  it('SIM sample snapshot reproduces the template wording and is labelled sample', () => {
    const t = liveText(sampleSnapshot(NOW), NOW);
    expect(t).toMatchObject({
      roomName: 'Bedroom', temp: '28,4', hum: '72', co2: '1.180', co2Warn: true, co2note: 'vượt ngưỡng · mở cửa sổ',
      presence: 'Có người', meshOn: '6', meshTotal: '6', meshKinds: 'esp8266 ×5 · esp32-s3 ×1',
      ci: '1 build lỗi', ciBad: true, ciSub: 'firmware-esp · 4 phút trước', next: '16:30 lab report', nextSub: 'computer networks',
      piText: 'PI · 52°C', coText: 'Nhiệt Pi · 52°C', meshText: 'Thiết bị · 6/6 trực tuyến', latText: 'Độ trễ · 38 ms', sample: true,
    });
  });
  it('an empty MQTT snapshot shows "—" and says why, never the sample figures, and is not sample data', () => {
    const t = liveText(emptySnapshot('mqtt'), NOW);
    expect(t).toMatchObject({
      sample: false, temp: '—', hum: '—', co2: '—', co2note: NO_SENSOR, co2Warn: false, presence: '—', presenceSub: NO_SENSOR,
      meshOn: '—', meshKinds: NO_SENSOR, ci: '—', ciSub: NO_DATA, ciBad: false, ai: '—', next: '—', nextSub: NO_DATA,
      piText: 'PI · —', coText: 'Nhiệt Pi · —', meshText: 'Thiết bị · —', latText: 'Độ trễ · —',
    });
  });
  it('a complete real snapshot is not labelled sample', () => {
    const s: Snapshot = { ...sampleSnapshot(NOW), isSample: false, sourceKind: 'mqtt', conn: 'live' };
    expect(liveText(s, NOW).sample).toBe(false);
  });
  it('a device going offline lowers the mesh count at once', () => {
    const s = sampleSnapshot(NOW);
    const off = { ...s, devices: s.devices.map((d, i) => (i === 0 ? { ...d, online: false } : d)) };
    expect(liveText(off, NOW)).toMatchObject({ meshOn: '5', meshTotal: '6', meshText: 'Thiết bị · 5/6 trực tuyến' });
  });
  it('CI news older than 5 minutes is marked stale', () => {
    expect(liveText({ ...sampleSnapshot(NOW), ci: { repo: 'me/vega', failed: 0, ts: NOW - 60_000 } }, NOW).ciSub).toBe('me/vega · 1 phút trước');
    expect(liveText({ ...sampleSnapshot(NOW), ci: { repo: 'me/vega', failed: 0, ts: NOW - 6 * 60_000 } }, NOW).ciSub).toBe('me/vega · 6 phút trước · số cũ');
  });
  it('room readings older than 15 minutes show as no reading, and raise no CO₂ warning', () => {
    const s = sampleSnapshot(NOW);
    expect(liveText({ ...s, env: { ...s.env!, ts: NOW - 14 * 60_000 } }, NOW)).toMatchObject({ temp: '28,4', co2Warn: true });
    const t = liveText({ ...s, env: { ...s.env!, ts: new Date(2026, 10, 18, 9, 5).getTime() } }, NOW);
    expect(t).toMatchObject({ temp: '—', hum: '—', co2: '—', co2Warn: false, co2note: 'không có số đo từ 09:05' });
  });
  it('green CI, below threshold, away', () => {
    const s = { ...sampleSnapshot(NOW), ci: { repo: 'x', failed: 0, ts: NOW }, presence: false };
    s.env = { ...s.env!, co2Ppm: 640 };
    expect(liveText(s, NOW)).toMatchObject({ ci: 'build đều qua', ciBad: false, co2Warn: false, co2note: 'trong ngưỡng', presence: 'Không có ai' });
  });
  it('plural failures and missing readings', () => {
    const s = { ...sampleSnapshot(NOW), ci: { repo: 'x', failed: 3, ts: NOW } };
    s.env = { ...s.env!, tempC: null };
    expect(liveText(s, NOW)).toMatchObject({ ci: '3 build lỗi', temp: '—' });
  });
  it('AI budget: used and left today; at the limit it says local only; a stale day counts as nothing spent', () => {
    const today = sampleSnapshot(NOW).ai!.day;
    const ai = (o: Partial<NonNullable<Snapshot['ai']>>): Snapshot => ({ ...sampleSnapshot(NOW), ai: { day: today, spentUsd: 0.0012, budgetUsd: 0.05, calls: 4, ...o } });
    expect(liveText(ai({}), NOW)).toMatchObject({ ai: 'đã dùng $0,0012', aiSub: 'còn $0,0488 / $0,05 · 4 lượt gọi', aiBad: false });
    expect(liveText(ai({ spentUsd: 0.0503, calls: 1 }), NOW)).toMatchObject({ ai: 'đã dùng $0,0503', aiSub: 'hết hạn mức ngày $0,05 · chỉ chạy cục bộ', aiBad: true });
    expect(liveText(ai({ day: '2020-01-01', spentUsd: 0.05 }), NOW)).toMatchObject({ ai: 'đã dùng $0,00', aiSub: 'còn $0,05 / $0,05 · 0 lượt gọi', aiBad: false });
    expect(liveText(emptySnapshot('mqtt'), NOW).ai).toBe('—'); // no brain yet: nothing to show
  });
  it('next event without detail shows the countdown', () => {
    const s = { ...sampleSnapshot(NOW), next: { title: 'call', detail: null, at: NOW + 20 * 60_000 } };
    expect(liveText(s, NOW)).toMatchObject({ next: '12:20 call', nextSub: 'sau 20 phút' });
  });
});

describe('LiveBinder', () => {
  beforeEach(() => loadTemplate());
  const mk = (mode = 'idle') => {
    const hud = { zap: vi.fn((el: Element, t: string) => (el.textContent = t)), getMode: () => mode, barHtml: (v: number[]) => v.map((x) => `<i>${x}</i>`).join('') };
    return { hud, binder: new LiveBinder(hud) };
  };

  it('first paint writes directly, later changes zap while the screen is visible', () => {
    const { hud, binder } = mk();
    const s = sampleSnapshot(NOW);
    binder.render(s, NOW);
    expect(hud.zap).not.toHaveBeenCalled();
    expect($('temp').textContent).toBe('28,4');
    expect($('temp').dataset.count).toBe('28.4');
    expect($('co2').dataset.count).toBe('1180'); // countUp target for the intro
    binder.render({ ...s, env: { ...s.env!, tempC: 29.1 } }, NOW);
    expect(hud.zap).toHaveBeenCalledWith($('temp'), '29,1');
    hud.zap.mockClear();
    binder.render({ ...s, env: { ...s.env!, tempC: 29.1 } }, NOW);
    expect(hud.zap).not.toHaveBeenCalled(); // unchanged
  });

  it('writes silently when Idle is not on screen', () => {
    const { hud, binder } = mk('research');
    const s = sampleSnapshot(NOW);
    binder.render(s, NOW);
    binder.render({ ...s, env: { ...s.env!, tempC: 20.5 } }, NOW);
    expect(hud.zap).not.toHaveBeenCalled();
    expect($('temp').textContent).toBe('20,5');
  });

  it('toggles warn / bad classes, sparkline, sample tag and callouts', () => {
    const { binder } = mk();
    const s = sampleSnapshot(NOW);
    binder.render(s, NOW);
    expect($('co2row').classList.contains('warn')).toBe(true);
    expect($('cirow').classList.contains('bad')).toBe(true);
    expect(document.querySelector<HTMLElement>('#sampleTag')!.hidden).toBe(false);
    expect(document.querySelectorAll('#spark i')).toHaveLength(24);
    expect($('meshText').textContent).toBe('Thiết bị · 6/6 trực tuyến');
    const real: Snapshot = { ...s, isSample: false, env: { ...s.env!, co2Ppm: 500 }, ci: { repo: 'x', failed: 0, ts: NOW } };
    binder.render(real, NOW);
    expect($('co2row').classList.contains('warn')).toBe(false);
    expect($('cirow').classList.contains('bad')).toBe(false);
    expect(document.querySelector<HTMLElement>('#sampleTag')!.hidden).toBe(true);
  });

  it('the phone strip under the core shows the same temperature, CO2 and next event (review item 7)', () => {
    const { binder } = mk();
    binder.render(sampleSnapshot(NOW), NOW);
    const strip = document.querySelector('.keys')!;
    for (const k of ['temp', 'co2', 'next']) {
      const all = document.querySelectorAll<HTMLElement>(`[data-live="${k}"]`);
      expect(all).toHaveLength(2);
      expect(strip.querySelector(`[data-live="${k}"]`)!.textContent).toBe(all[0]!.textContent);
      expect(all[0]!.textContent).not.toBe('—');
    }
  });

  it('an empty snapshot shows none of the template sample figures (review 2026-12-24 item 1)', () => {
    const { binder } = mk();
    const before = document.body.innerHTML;
    binder.render(emptySnapshot('mqtt'), NOW);
    const text = document.body.textContent!;
    for (const fake of ['28,4', '1.180', '1180', 'lab report', 'thermal nominal', 'desk zone', 'Occupied']) expect(text).not.toContain(fake);
    expect($('temp').textContent).toBe('—');
    expect($('co2note').textContent).toBe(NO_SENSOR);
    expect($('co2row').classList.contains('warn')).toBe(false);
    expect($('cirow').classList.contains('bad')).toBe(false);
    expect(document.querySelectorAll('[data-count]')).toHaveLength(0); // the intro has no fake figure to count up to
    expect(document.querySelector<HTMLElement>('#sampleTag')!.hidden).toBe(true);
    expect(document.body.innerHTML).toBe(before); // the template itself already says the same before any data
  });

  it('a reading that goes stale drops its count-up target, so the intro cannot count to the old figure', () => {
    const { binder } = mk('research');
    const s = sampleSnapshot(NOW);
    binder.render(s, NOW);
    expect($('temp').dataset.count).toBe('28.4');
    binder.render({ ...s, env: { ...s.env!, ts: NOW - 60 * 60_000 } }, NOW);
    expect($('temp').textContent).toBe('—');
    expect($('temp').dataset.count).toBeUndefined();
  });
});

describe('statusLine (review 2026-12-24 item 2)', () => {
  const real = (o: Partial<Snapshot> = {}): Snapshot => ({ ...sampleSnapshot(NOW), isSample: false, sourceKind: 'mqtt', conn: 'live', ...o });
  it('says the real problems and offline devices, never a fixed "all fine"', () => {
    expect(statusLine(real(), [])).toBe('Mọi thứ ổn');
    expect(statusLine(real(), ['Pi 3 watchdog silent'])).toBe('Pi 3 watchdog silent');
    expect(statusLine(real(), ['a', 'b'])).toBe('2 vấn đề');
    const s = real();
    s.devices = s.devices.map((d, i) => (i < 2 ? { ...d, online: false } : d));
    expect(statusLine(s, ['Pi 3 watchdog silent'])).toBe('Pi 3 watchdog silent · 2 thiết bị mất kết nối');
    expect(statusLine({ ...s, devices: s.devices.slice(1) }, [])).toBe('1 thiết bị mất kết nối');
  });
  it('no answer from the brain: unknown, not nominal; SIM keeps its sample line', () => {
    expect(statusLine(real(), null)).toBe('Chưa rõ trạng thái');
    expect(statusLine(emptySnapshot('mqtt'), null)).toBe('Chưa rõ trạng thái');
    expect(statusLine(sampleSnapshot(NOW), null)).toBe('Mọi thứ ổn');
  });
});

describe('header chrome', () => {
  beforeEach(() => loadTemplate());
  it('connection chip for each state', () => {
    for (const conn of ['live', 'reconnecting', 'offline', 'sim'] as const) {
      renderConn({ conn });
      expect(document.querySelector('#connTxt')?.textContent).toBe(CONN_LABEL[conn]);
      expect((document.querySelector('#conn') as HTMLElement).dataset.state).toBe(conn);
    }
    expect(CONN_LABEL).toEqual({ live: 'Trực tuyến', reconnecting: 'Đang nối lại', offline: 'Mất kết nối', sim: 'Mô phỏng' });
  });
  it('mic chip: what the voice agent listens for (MIC: WAKE / MIC: EVENTS), MIC OFF / NO MIC, hidden while none runs', () => {
    const chip = document.querySelector<HTMLElement>('#micChip')!;
    expect(chip.hidden).toBe(true);
    renderMic({ mic: 'off', events: true });
    expect([chip.hidden, chip.textContent]).toEqual([false, 'Mic tắt']);
    renderMic({ mic: 'missing', events: null });
    expect([chip.hidden, chip.textContent]).toEqual([false, 'Không có mic']);
    renderMic({ mic: 'on', events: null });
    expect([chip.hidden, chip.textContent]).toEqual([false, 'Mic: từ gọi']);
    renderMic({ mic: 'on', events: true });
    expect([chip.hidden, chip.textContent]).toEqual([false, 'Mic: sự kiện']);
    renderMic({ mic: null, events: null });
    expect(chip.hidden).toBe(true);
  });
  it('camera chip: CAM OFF only while the Vision camera is unplugged (M7)', () => {
    const chip = document.querySelector<HTMLElement>('#camChip')!;
    expect(chip.hidden).toBe(true);
    renderCam({ camera: false });
    expect([chip.hidden, chip.textContent]).toEqual([false, 'Camera tắt']);
    renderCam({ camera: true });
    expect(chip.hidden).toBe(true);
    renderCam({ camera: null });
    expect(chip.hidden).toBe(true);
  });
  it('LOCAL AI chip: only while the last answer came from the PC model (M15)', () => {
    const chip = document.querySelector<HTMLElement>('#aiChip')!;
    expect(chip.hidden).toBe(true);
    renderLocalAi({ localAi: true });
    expect([chip.hidden, chip.textContent]).toEqual([false, 'AI cục bộ']);
    renderLocalAi({ localAi: false });
    expect(chip.hidden).toBe(true);
  });
  it('quality button shows the running tier and says when it was lowered automatically', () => {
    renderQuality('css', true);
    expect(document.querySelector('#qTxt')?.textContent).toBe('CSS');
    expect(document.querySelector('#qBtn')?.getAttribute('aria-label')).toContain('tự chọn');
    renderQuality('full', false);
    expect(document.querySelector('#qBtn')?.getAttribute('aria-label')).toBe('Chất lượng hình: full. Bấm để đổi');
  });
  it('cycles full -> lite -> css -> full', () => {
    expect(['full', 'lite', 'css'].map((q) => nextTier(q as 'full'))).toEqual(['lite', 'full', 'full']); // the button toggles full <-> lite
  });
});
