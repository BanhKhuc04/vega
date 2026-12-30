import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { MqttClient } from 'mqtt';
import { SYSTEM_PC_CLOSE, SYSTEM_PC_CLOSE_RESULT, SYSTEM_PC_VOLUME, SYSTEM_PC_VOLUME_RESULT } from '@vega/contract';
import { makeAgent, script } from './harness';
import { pcAppKey, routeClose, routeLocal } from '../src/local';
import { HIDDEN } from '../src/privacy';
import { PC_ACT, PHYSICAL, REMOTE_DENY } from '../src/tools';
import { BRAIN_QOS1, BRAIN_SUBSCRIPTIONS, mqttBus } from '../src/bus';
import { parseScenes } from '../src/scenes';
import { simRegistry } from '../bench/registry';

let seq = 0;
const owner = (text: string) => ({ id: `UI-${++seq}`, text, origin: 'owner' as const });
const route = (t: string) => routeLocal(t, simRegistry(), { defaultRoom: 'bedroom' });
const close = (t: string) => routeClose(t, simRegistry());
const OFF = 'Máy tính đang tắt hoặc chưa chạy VEGAS.';
const state = (online: boolean) => JSON.stringify(online ? { v: 1, online, ts: '2026-12-23T01:00:00Z', agent: '0.24.0', contract: 24, host: 'DESKTOP-1' } : { v: 1, online });
const SPACE = { drive: 'D:', items: [{ path: 'D:\\Games', gb: 412.3 }, { path: 'D:\\Videos', gb: 220.8 }], partial: true };

describe('brief 0041 · the local router, no AI', () => {
  it.each([
    ['thư mục nào nặng nhất', { name: 'pc_query', args: { what: 'space' } }],
    ['ổ C đầy vì gì', { name: 'pc_query', args: { what: 'space' } }],
    ["what's using my disk", { name: 'pc_query', args: { what: 'space' } }],
    ['khoá máy tính', { name: 'pc_power', args: { action: 'lock' } }],
    ['lock my pc', { name: 'pc_power', args: { action: 'lock' } }],
    ['tắt máy tính', { name: 'pc_power', args: { action: 'shutdown' } }],
    ['cho máy tính ngủ', { name: 'pc_power', args: { action: 'sleep' } }],
    ['âm lượng 30', { name: 'pc_volume', args: { level: 30 } }],
    ['chỉnh âm lượng 50%', { name: 'pc_volume', args: { level: 50 } }],
    ['đặt âm lượng ở mức 0', { name: 'pc_volume', args: { level: 0 } }],
    ['volume 20', { name: 'pc_volume', args: { level: 20 } }],
    ['tắt tiếng', { name: 'pc_volume', args: { mute: true } }],
    ['bật tiếng', { name: 'pc_volume', args: { mute: false } }],
    ['unmute', { name: 'pc_volume', args: { mute: false } }],
  ])('%s', (text, call) => expect(route(text)).toEqual([call]));

  it('"đóng Chrome", "tắt Zalo", "close Spotify": the name as the owner said it; "tắt" only for an app of the list', () => {
    expect(close('đóng Chrome')).toEqual([{ name: 'pc_close', args: { app: 'Chrome' } }]);
    expect(close('Vegas ơi, tắt Zalo đi')).toEqual([{ name: 'pc_close', args: { app: 'Zalo' } }]);
    expect(close('close Spotify')).toEqual([{ name: 'pc_close', args: { app: 'Spotify' } }]);
    expect(close('đóng ứng dụng Photoshop')).toEqual([{ name: 'pc_close', args: { app: 'Photoshop' } }]);
    expect(close('đóng Notepad++')).toEqual([{ name: 'pc_close', args: { app: 'Notepad++' } }]);
    // with an AI, only an app of the list: "đóng" is also to pay or give, which the AI tells apart
    expect(routeClose('đóng Chrome', simRegistry(), false)).toEqual([{ name: 'pc_close', args: { app: 'Chrome' } }]);
    expect(routeClose('đóng Photoshop', simRegistry(), false)).toBeNull();
    for (const t of ['đóng tab', 'đóng tài khoản', 'đóng tiền điện', 'đóng góp ý kiến', 'đóng học phí', 'đóng thùng hàng', 'tắt đèn', 'tắt nhạc', 'tắt tiếng', 'tắt Photoshop', 'đóng cửa', 'đóng cửa sổ', 'close the window', 'đóng tất cả', 'tắt hết', 'đóng rèm', 'tắt chế độ tập trung', 'đóng C:\\x.exe', 'đóng chrome và zalo'])
      expect(close(t), t).toBeNull();
  });

  it('what was there keeps its meaning', () => {
    expect(route('tăng âm lượng')).toEqual([{ name: 'media', args: { key: 'vol_up' } }]);
    expect(route('tắt đèn')).toEqual([{ name: 'set_device', args: { device: 'livingroom/light', on: false } }]);
    expect(route('kiểm tra ổ cứng')).toEqual([{ name: 'pc_query', args: { what: 'disks' } }]);
    expect(route('ổ C còn bao nhiêu')).toEqual([{ name: 'pc_query', args: { what: 'disks', drive: 'C' } }]);
    expect(route('âm lượng 150')).toBeNull();
    expect(route('khoá cửa') ?? []).not.toContainEqual(expect.objectContaining({ name: 'pc_power' }));
  });

  it('"mở cảnh xem phim" runs the scene (the real scenes.yaml), with no AI', async () => {
    const scenes = parseScenes(readFileSync(new URL('../../infra/pi/scenes.yaml', import.meta.url), 'utf8')).scenes;
    const h = makeAgent({ env: { LLM_ROUTER: 'none' }, deps: { scenes } });
    const out = await h.agent.handle(owner('mở cảnh xem phim'));
    expect(out.calls).toEqual([{ name: 'run_scene', args: { name: 'xem phim' } }]);
    expect(h.opened).toEqual([]);
  });
});

describe('brief 0041 · pc_state: the PC off is said at once', () => {
  it('offline (its Last Will): no question, open, close, volume or power order goes out, and no 5 s wait', async () => {
    const h = makeAgent({ env: { LLM_ROUTER: 'none' } });
    h.agent.pcStateMsg(state(false));
    const t0 = Date.now();
    for (const t of ['kiểm tra ổ cứng', 'mở spotify', 'âm lượng 30', 'đóng Chrome', 'khoá máy tính', 'thư mục nào nặng nhất']) {
      const out = await h.agent.handle(owner(t));
      expect(out.answer, t).toBe(OFF);
      expect(out.path, t).not.toBe('confirm'); // no card for a PC that is off
    }
    expect(Date.now() - t0).toBeLessThan(1000);
    expect([h.queries, h.opened, h.closed, h.volumes, h.power]).toEqual([[], [], [], [], []]);
    h.agent.pcStateMsg(state(true));
    h.pcq.reply = () => ({ ok: true, disks: [{ drive: 'C:', label: 'x', kind: 'fixed', free_gb: 100, total_gb: 200 }] });
    expect((await h.agent.handle(owner('kiểm tra ổ cứng'))).answer).toBe('Ổ C còn 100 GB trống trên 200 GB.');
  });

  it('B2: a pc-agent older than v24 (no pc_state ever) is not off: asked and awaited as in v23; only online:false is off', async () => {
    const h = makeAgent({ env: { LLM_ROUTER: 'none' }, noPcState: true });
    h.pcq.reply = () => ({ ok: true, disks: [{ drive: 'C:', type: 'fixed', totalGb: 100, freeGb: 40 }] });
    expect((await h.agent.handle(owner('kiểm tra ổ cứng'))).answer).not.toBe('Máy tính đang tắt hoặc chưa chạy VEGAS.');
    expect(h.queries).toEqual(['disks']);
    await h.agent.handle(owner('khoá máy tính'));
    await h.agent.handle(owner('có'));
    expect(h.power).toEqual(['lock']);
    h.agent.pcStateMsg(state(false));
    expect((await h.agent.handle(owner('kiểm tra ổ cứng'))).answer).toBe('Máy tính đang tắt hoặc chưa chạy VEGAS.');
    expect(h.queries).toEqual(['disks']);
  });

  it('pcStatus for the admin page: online with version and host; off live = now; off retained after a restart = not known', () => {
    const now = Date.UTC(2026, 11, 23, 2);
    const h = makeAgent({ deps: { now: () => now } });
    h.agent.pcStateMsg(state(true));
    expect(h.agent.pcStatus()).toEqual({ online: true, agent: '0.24.0', contract: 24, host: 'DESKTOP-1', at: Date.parse('2026-12-23T01:00:00Z') });
    h.agent.pcStateMsg(state(false));
    expect(h.agent.pcStatus()).toMatchObject({ online: false, host: 'DESKTOP-1', at: now });
    const fresh = makeAgent();
    fresh.agent.pcStateMsg(state(false), true);
    expect(fresh.agent.pcStatus()).toMatchObject({ online: false, at: null });
    fresh.agent.pcStateMsg('not json');
    fresh.agent.pcStateMsg(JSON.stringify({ v: 1, online: true, host: 'x' }));
    expect(fresh.agent.pcStatus()).toMatchObject({ online: false });
  });
});

describe('a broker back from a power cut says the PC is on', () => {
  it.each([
    ['it is off by now', undefined, false],
    ['it is on', { ok: true as const, system: { cpu_pct: 5, mem_pct: 40, uptime_h: 3 } }, true],
  ])('%s', async (_, reply, online) => {
    vi.useFakeTimers();
    try {
      const h = makeAgent({ noPcState: true });
      h.pcq.reply = () => reply as never;
      h.agent.pcStateMsg(state(true), true);
      expect(h.agent.pcStatus()).toMatchObject({ online: true });
      await vi.advanceTimersByTimeAsync(25_000);
      expect(h.queries).toEqual(['system']);
      expect(h.agent.pcStatus()).toMatchObject({ online });
      h.agent.pcStateMsg(state(true)); // live: nothing to ask
      await vi.advanceTimersByTimeAsync(25_000);
      expect(h.queries).toEqual(['system']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('brief 0041 · space, close, volume', () => {
  it('space: the heaviest folders, private like the open apps (not kept, not retained, never from Telegram)', async () => {
    const h = makeAgent();
    h.pcq.reply = () => ({ ok: true, space: SPACE });
    const out = await h.agent.handle(owner('thư mục nào nặng nhất'));
    expect(out.answer).toBe('Ổ D nặng nhất: D:\\Games (412 GB), D:\\Videos (221 GB) (chưa quét hết ổ).');
    expect(h.store.lastCommands(1)[0]!.answer).toBe(HIDDEN);
    expect(h.results.at(-1)).toMatchObject({ once: true });
    expect(h.agent.isPrivateAnswer(out.answer)).toBe(true);
    expect((await h.agent.handle({ ...owner('thư mục nào nặng nhất'), remote: true })).answer).toBe('Lệnh này chỉ làm được ở nhà hoặc trên trang quản trị.');
    expect(h.queries).toEqual(['space']);
  });

  it('pc_close: nothing reaches the PC before "có", then one order; not running is said plainly', async () => {
    const h = makeAgent({ env: { LLM_ROUTER: 'none' } });
    expect(await h.agent.handle(owner('đóng Chrome'))).toMatchObject({ path: 'confirm', answer: 'Xác nhận: đóng Chrome trên máy tính? Trả lời "có" trong 30 giây.' });
    expect(h.closed).toEqual([]);
    expect(await h.agent.handle(owner('có'))).toMatchObject({ path: 'confirmed', answer: 'Đã đóng Chrome trên máy tính.' });
    expect(h.closed).toEqual(['chrome']); // a name of PC_APPS goes as its key (B1)
    h.pcw.close = () => ({ ok: false, error: 'not_running' });
    await h.agent.handle(owner('close Spotify'));
    expect((await h.agent.handle(owner('có'))).answer).toBe('Spotify không chạy trên máy tính.');
  });

  it('B1: a name of PC_APPS goes as its key ("Edge" → edge, "VS Code" → vscode, "máy tính bỏ túi" → calculator), any other as said', async () => {
    const h = makeAgent({ env: { LLM_ROUTER: 'none' } });
    const answers: string[] = [];
    for (const t of ['đóng Edge', 'đóng VS Code', 'đóng Microsoft Word', 'đóng Obsidian']) {
      await h.agent.handle(owner(t));
      answers.push((await h.agent.handle(owner('có'))).answer);
    }
    expect(h.closed).toEqual(['edge', 'vscode', 'word', 'Obsidian']);
    expect(pcAppKey('Máy tính bỏ túi')).toBe('calculator'); // by the AI or a routine: "đóng máy tính…" alone is the PC
    expect(pcAppKey('chrome.exe')).toBeNull();
    expect(answers[2]).toBe('Đã đóng Microsoft Word trên máy tính.'); // the answer keeps the owner's words
  });

  it('pc_close is never from Telegram, never a guest, and never a name under 3 letters, by the router or the AI', async () => {
    const h = makeAgent({ chat: script([{ name: 'pc_close', args: { app: 'ab' } }]) });
    expect((await h.agent.handle({ ...owner('đóng Chrome'), remote: true })).answer).toBe('Lệnh này chỉ làm được ở nhà hoặc trên trang quản trị.');
    expect((await h.agent.handle({ ...owner('đóng Chrome'), speaker: 'unknown' })).path).not.toBe('confirm');
    await h.agent.handle(owner('đóng cái ab đi'));
    expect(h.closed).toEqual([]);
  });

  it('pc_volume: no card, one order, the brain\'s sentence', async () => {
    const h = makeAgent({ env: { LLM_ROUTER: 'none' } });
    expect((await h.agent.handle(owner('âm lượng 30'))).answer).toBe('Đã chỉnh âm lượng máy tính: 30%.');
    expect((await h.agent.handle(owner('tắt tiếng'))).answer).toBe('Đã tắt tiếng máy tính.');
    h.pcw.volume = () => ({ ok: false, error: 'failed' });
    expect((await h.agent.handle(owner('bật tiếng'))).answer).toBe('Máy tính không chỉnh được âm lượng.');
    expect(h.volumes).toEqual([{ level: 30 }, { mute: true }, { mute: false }]);
  });

  it('the AI\'s pc_volume and pc_close are checked: one of level or mute, 0-100; a program name, never a path', async () => {
    const h = makeAgent({ chat: script([{ name: 'pc_volume', args: { level: 150 } }, { name: 'pc_volume', args: { level: 10, mute: true } }, { name: 'pc_close', args: { app: 'C:\\Windows\\x.exe' } }]) });
    await h.agent.handle(owner('chỉnh loa máy tính giúp'));
    expect([h.volumes, h.closed]).toEqual([[], []]);
  });

  it('M3: no PC action from Telegram, by the local router or the AI (not even offered); a routine with a PC step is refused whole', async () => {
    const h = makeAgent({ env: { LLM_ROUTER: 'none' } });
    const NO = 'Lệnh này chỉ làm được ở nhà hoặc trên trang quản trị.';
    for (const t of ['âm lượng 30', 'tắt tiếng', 'tắt máy tính', 'khoá máy tính', 'mở chrome', 'mở youtube', 'tăng âm lượng', 'làm việc thôi'])
      expect((await h.agent.handle({ ...owner(t), remote: true })).answer, t).toBe(NO);
    expect([h.volumes, h.opened, h.power]).toEqual([[], [], []]);
    const offered: string[] = [];
    const ai = makeAgent({ chat: (p, req, o) => (offered.push(...(req.tools ?? []).map((t) => t.function.name)), script([{ name: 'pc_volume', args: { level: 80 } }, { name: 'play_music', args: { query: 'lofi' } }, { name: 'open', args: { url: 'https://example.com/' } }])(p, req, o)) });
    await ai.agent.handle({ ...owner('cho to tiếng nhạc lên chút được không'), remote: true });
    for (const t of ['pc_power', 'pc_close', 'pc_volume', 'open', 'play_music', 'media']) expect(offered).not.toContain(t);
    expect([ai.volumes, ai.opened]).toEqual([[], []]);
  });

  it('M3: every physical tool is either refused from Telegram or on the reviewed allow list (a new tool must pick a side)', () => {
    // home devices, reminders, lists and the calendar stay remote (behind the channel's Confirm card); the PC, door, camera do not
    const REMOTE_OK = new Set(['set_device', 'run_scene', 'add_reminder', 'cancel_reminder', 'remember', 'forget', 'forget_all', 'memory_level', 'calendar_add', 'calendar_move', 'ci_rerun', 'routine', 'water_plant', 'set_ac', 'ir_learn', 'list_add', 'list_done', 'study']);
    for (const t of PHYSICAL) expect(REMOTE_DENY.has(t) !== REMOTE_OK.has(t), t).toBe(true);
    for (const t of PC_ACT) expect(REMOTE_DENY.has(t), t).toBe(true);
  });

  it('the orders go out on their topics, not retained, in the contract shape', () => {
    const pubs: unknown[][] = [];
    const at = Date.UTC(2026, 11, 23, 2);
    const bus = mqttBus({ publish: (...args: unknown[]) => pubs.push(args) } as unknown as MqttClient, () => at);
    bus.pcClose('Chrome', 'UI-1.1');
    bus.pcVolume({ mute: true }, 'UI-2.2');
    const ts = new Date(at).toISOString();
    expect(pubs).toEqual([
      [SYSTEM_PC_CLOSE, JSON.stringify({ v: 1, ts, id: 'UI-1.1', app: 'Chrome' }), { qos: 1 }],
      [SYSTEM_PC_VOLUME, JSON.stringify({ v: 1, ts, id: 'UI-2.2', mute: true }), { qos: 1 }],
    ]);
    // B3: their answers at QoS 1 too, topics the brain already reads
    expect(BRAIN_QOS1.every((t) => BRAIN_SUBSCRIPTIONS.includes(t))).toBe(true);
    expect(BRAIN_QOS1).toEqual([SYSTEM_PC_CLOSE_RESULT, SYSTEM_PC_VOLUME_RESULT]);
    expect(() => bus.pcClose('C:\\x.exe', 'a')).toThrow();
  });
});
