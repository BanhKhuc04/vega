import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkConfig } from '../src/config-files';
import { DEFAULT_PC, parsePc, routineCalls, routineCommand } from '../src/routines';
import { simRegistry } from '../bench/registry';
import { makeAgent } from './harness';

let seq = 0;
const owner = (text: string) => ({ id: `UI-${++seq}`, text, origin: 'owner' as const });
const j = (o: object) => JSON.stringify({ v: 1, ...o });
function agent() {
  const t = makeAgent();
  t.registry.apply('vega/bedroom/ac/meta', j({ kind: 'esp32', room_name: 'Bedroom', name: 'Điều hoà', aliases: ['điều hoà'], risk: 'low', oneway: true, ac_protocol: 'DAIKIN312' }));
  t.registry.apply('vega/bedroom/ac/state', j({ power: true, mode: 'cool', target_c: 24, fan_speed: 'auto' }));
  return t;
}

describe('the PC file (brief 0043)', () => {
  it('empty is the defaults; the repo file says the same; a bad step or a phrase used twice is an error', () => {
    expect(parsePc('')).toEqual({ ...DEFAULT_PC, errors: [] });
    const repo = parsePc(readFileSync(new URL('../../infra/pi/pc.yaml', import.meta.url), 'utf8'));
    expect(repo).toEqual({ ...DEFAULT_PC, errors: [] });
    expect(parsePc('routines:\n  - name: x\n    say: [abc]\n    steps: [{ format: c }]\n').errors).not.toEqual([]);
    expect(parsePc('routines:\n  - name: x\n    say: [abc]\n    steps: [{ volume: 130 }]\n').errors).not.toEqual([]);
    const twice = parsePc('routines:\n  - { name: a, say: [ngủ đi], steps: [{ mute: true }] }\n  - { name: b, say: [Ngủ đi], steps: [{ mute: false }] }\n');
    expect(twice.routines.map((r) => r.name)).toEqual(['a']);
    expect(twice.errors[0]).toContain('used by another routine');
    expect(parsePc('distractions: [Reddit]\ndistraction_min: 30\n')).toMatchObject({ distractions: ['reddit'], distractionMin: 30, routines: DEFAULT_PC.routines });
  });

  it('the admin page check lists each routine with its phrases and steps', () => {
    const c = checkConfig('pc', '', simRegistry());
    expect(c.errors).toEqual([]);
    expect(c.items[0]).toMatchObject({ name: 'đi ngủ', when: 'tôi đi ngủ · mình đi ngủ · good night · goodnight' });
    expect(c.items[0]!.touches.map((t) => t.device)).toEqual(['pc lock', 'mute', 'air conditioner', 'scene sleep']);
    expect(checkConfig('pc', 'routines:\n  - { name: a, say: [abc], steps: [{ scene: movie }] }\n', simRegistry()).warnings[0]).toContain('scene "movie"');
  });

  it('the whole command names the routine, Vietnamese or English; "đi ngủ" alone stays the sleep scene', () => {
    const r = DEFAULT_PC.routines;
    for (const t of ['tôi đi ngủ', 'Vegas ơi, tôi đi ngủ', 'good night', 'Goodnight!', 'good night nhé']) expect(routineCommand(t, r)?.name, t).toBe('đi ngủ');
    for (const t of ['làm việc thôi', 'work mode', "let's work"]) expect(routineCommand(t, r)?.name, t).toBe('làm việc');
    for (const t of ['đi ngủ', 'tắt đèn', 'tôi đi ngủ lúc mấy giờ']) expect(routineCommand(t, r), t).toBeNull();
    expect(routineCalls(r[0]!)).toEqual([
      { name: 'pc_power', args: { action: 'lock' } },
      { name: 'pc_volume', args: { mute: true } },
      { name: 'set_ac', args: { power: false } },
      { name: 'run_scene', args: { name: 'sleep', ac: false } },
    ]);
    expect(routineCalls(r[1]!)[0]).toEqual({ name: 'open', args: { app: 'vscode' } });
    expect(routineCalls({ name: 'x', say: ['x'], steps: [{ open: 'Photoshop' }, { scene: 'sleep' }] })).toEqual([{ name: 'open', args: { start: 'Photoshop' } }, { name: 'run_scene', args: { name: 'sleep' } }]);
  });
});

describe('routines in the brain (brief 0043)', () => {
  it('"tôi đi ngủ": one Confirm card naming every step, nothing done before "có"', async () => {
    const t = agent();
    const r = await t.agent.handle(owner('tôi đi ngủ'));
    expect(r.path).toBe('confirm');
    expect(r.answer).toContain('khoá máy tính, tắt tiếng máy tính, tắt điều hoà, cảnh ngủ');
    expect([t.power, t.volumes, t.sent]).toEqual([[], [], []]);
    const ok = await t.agent.handle(owner('có'));
    expect(t.power).toEqual(['lock']);
    expect(t.volumes).toEqual([{ mute: true }]);
    expect(t.sent).toEqual([expect.objectContaining({ device: 'bedroom/ac', power: false })]); // the sleep scene left the AC to the routine
    expect(t.scenes.some((s) => s.scene === 'sleep')).toBe(true);
    expect(ok.answer).toContain('Đã chạy "đi ngủ"');
    expect(ok.answer).not.toContain('Không được');
  });

  it('with the PC off, the other steps still run and the broken ones are named', async () => {
    const t = agent();
    t.agent.pcStateMsg(j({ online: false }));
    await t.agent.handle(owner('good night'));
    const r = await t.agent.handle(owner('có'));
    expect(t.power).toEqual([]);
    expect(t.sent).toHaveLength(1);
    expect(r.answer).toMatch(/Không được: khoá máy tính \(Máy tính đang tắt.*\); tắt tiếng máy tính \(Máy tính đang tắt/);
    expect(r.answer).toContain('Đã chạy "đi ngủ": tắt điều hoà, cảnh ngủ.');
  });

  it('a board offline breaks only its own step', async () => {
    const t = agent();
    t.registry.apply('vega/bedroom/ac/availability', 'offline');
    await t.agent.handle(owner('tôi đi ngủ'));
    const r = await t.agent.handle(owner('có'));
    expect(t.power).toEqual(['lock']);
    expect(r.answer).toMatch(/Không được: tắt điều hoà \(Mạch .* mất kết nối/);
  });

  it('Telegram cannot run a routine with any PC step (review M3: Telegram is for notices, not PC control)', async () => {
    const t = agent();
    expect((await t.agent.handle({ ...owner('tôi đi ngủ'), remote: true })).answer).toBe('Lệnh này chỉ làm được ở nhà hoặc trên trang quản trị.');
    expect((await t.agent.handle({ ...owner('làm việc thôi'), remote: true })).answer).toBe('Lệnh này chỉ làm được ở nhà hoặc trên trang quản trị.');
  });

  it('work mode opens the apps, sets the volume to 30 and starts Focus', async () => {
    const t = agent();
    await t.agent.handle(owner('làm việc thôi'));
    const r = await t.agent.handle(owner('có'));
    expect(t.opened).toEqual([{ app: 'vscode' }]);
    expect(t.volumes).toEqual([{ level: 30 }]);
    expect(r.answer).toContain('cảnh tập trung');
  });
});
