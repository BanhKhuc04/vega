import { describe, expect, it } from 'vitest';
import type { ChatFn } from '../src/agent';
import type { SceneOut } from '../src/bus';
import { Ear, parseEarCommand } from '../src/ear';
import { levelOf } from '../src/phone';
import { makeAgent } from './harness';

let seq = 0;
const said = (text: string, speaker?: 'owner' | 'unknown') => ({ id: `VOICE-${++seq}`, text, origin: 'owner' as const, ...(speaker && { speaker }) });

function rig() {
  const published: boolean[] = [];
  const shown: { scene: SceneOut; label: string; speech: string }[] = [];
  const logs: string[] = [];
  const ear = new Ear({ publish: (on) => published.push(on), notify: (scene, label, speech) => shown.push({ scene, label, speech }), log: (m) => logs.push(m), lang: 'vi' });
  return { ear, published, shown, logs };
}

describe('M12 · the brain enforces the voice check', () => {
  it('an unknown voice cannot switch a light; the owner can; no tag (typed) is the owner', async () => {
    const t = makeAgent();
    const out = await t.agent.handle(said('bật đèn phòng khách', 'unknown'));
    expect(t.sets).toEqual([]);
    expect(out.answer).toContain('không nhận ra giọng chủ nhà');
    expect(t.store.lastCommands(1)[0]).toMatchObject({ origin: 'guest' });
    await t.agent.handle(said('bật đèn phòng khách', 'owner'));
    await t.agent.handle(said('tắt đèn phòng khách'));
    expect(t.sets).toEqual([
      { device: 'livingroom/light', on: true },
      { device: 'livingroom/light', on: false },
    ]);
  });

  it('an unknown voice may read a sensor, locally, without an AI call', async () => {
    const t = makeAgent({ temp: 25 });
    const out = await t.agent.handle(said('phòng mấy độ', 'unknown'));
    expect(out).toMatchObject({ path: 'local', answer: 'Phòng ngủ 25,0°C' });
    expect(t.llm.calls).toBe(0);
  });

  it('an unknown voice cannot confirm what the owner left pending', async () => {
    const t = makeAgent();
    expect((await t.agent.handle(said('tắt ổ cắm', 'owner'))).path).toBe('confirm');
    await t.agent.handle(said('có', 'unknown'));
    expect(t.sets).toEqual([]);
  });

  it('the AI is offered only the guest tools, and a tool it calls anyway is refused', async () => {
    let offered: string[] = [];
    const rogue: ChatFn = async (_p, req) => {
      offered = (req.tools ?? []).map((x) => x.function.name);
      return {
        message: { role: 'assistant', content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'set_device', arguments: '{"device":"livingroom/light","on":true}' } }] },
        usage: { in: 1, out: 1 },
      };
    };
    const t = makeAgent({ chat: rogue });
    await t.agent.handle(said('làm ơn cho căn phòng sáng sủa hơn chút', 'unknown'));
    expect(offered.sort()).toEqual(['convert', 'get_sensor']); // weather only with an assistant set up
    expect(t.sets).toEqual([]);
  });

  it('nothing private for an unknown voice: no memory, no reminders, no sound switch', async () => {
    const ear = rig();
    const t = makeAgent({ deps: { ear: ear.ear } });
    await t.agent.handle(said('nhớ là mật khẩu wifi là abc', 'unknown'));
    await t.agent.handle(said('tắt nghe âm thanh', 'unknown'));
    expect(ear.published).toEqual([]);
    expect(t.store.lastCommands(2).map((c) => c.origin)).toEqual(['guest', 'guest']);
  });
});

describe('M13 · sound events', () => {
  it('reads "bật / tắt nghe âm thanh" in Vietnamese and English, nothing else', () => {
    expect(['bật nghe âm thanh', 'Vegas ơi, bật chế độ nghe âm thanh', 'mở nghe sự kiện âm thanh', 'listen for sounds', 'turn on sound events'].map(parseEarCommand)).toEqual(Array(5).fill(true));
    expect(['tắt nghe âm thanh', 'ngừng nghe tiếng động', 'stop listening for sounds', 'turn off sound events'].map(parseEarCommand)).toEqual(Array(4).fill(false));
    expect(['bật đèn', 'âm thanh to quá', 'tắt âm thanh tivi đi', 'bật âm thanh'].map(parseEarCommand)).toEqual([null, null, null, null]);
  });

  it('on while the owner is away, off at home; a command holds until the next change', () => {
    const t = rig();
    t.ear.republish();
    t.ear.onPresence(false);
    t.ear.onPresence(false); // re-sent after a reconnect: no change
    t.ear.command(false, 'vi');
    t.ear.onPresence(false);
    expect(t.published).toEqual([false, true, false]);
    t.ear.onPresence(true);
    t.ear.command(true, 'vi');
    expect(t.published).toEqual([false, true, false, false, true]);
    expect(t.ear.events).toBe(true);
  });

  it('the owner switches it by voice or text', async () => {
    const ear = rig();
    const t = makeAgent({ deps: { ear: ear.ear } });
    const out = await t.agent.handle(said('bật nghe âm thanh', 'owner'));
    expect(out.answer).toMatch(/^Đã bật nghe âm thanh/);
    expect(ear.published).toEqual([true]);
    expect(t.llm.calls).toBe(0);
  });

  it('an event becomes an Alert, read aloud, logged; alarms reach the phone even at home', () => {
    const t = rig();
    t.ear.onSound(JSON.stringify({ v: 1, ts: '2026-11-28T10:00:00Z', event: 'doorbell', score: 0.82 }));
    t.ear.onSound(JSON.stringify({ v: 1, ts: '2026-11-28T10:00:00Z', event: 'smoke_alarm', score: 0.9 }));
    expect(t.shown.map((s) => [s.scene.scene, s.label, s.speech])).toEqual([
      ['alert', 'Có tiếng chuông cửa', 'Có tiếng chuông cửa.'],
      ['alert', 'Có tiếng báo khói hoặc báo cháy', 'Có tiếng báo khói hoặc báo cháy.'],
    ]);
    expect(t.shown[0]!.scene).toMatchObject({ ttl: 600, level: 'medium', data: { title: 'tiếng động', ref: 'độ chắc 82%' } });
    expect(t.shown.map((s) => levelOf(s.scene))).toEqual(['normal', 'urgent']);
    expect(t.logs).toEqual(['[ear] heard doorbell (0.82) while sound events are off', '[ear] heard smoke_alarm (0.90) while sound events are off']);
  });

  it('drops what is not in the contract', () => {
    const t = rig();
    t.ear.onSound('{oops');
    t.ear.onSound(JSON.stringify({ v: 1, ts: '2026-11-28T10:00:00Z', event: 'speech', score: 0.9 }));
    expect(t.shown).toEqual([]);
    expect(t.logs).toHaveLength(2);
  });
});
