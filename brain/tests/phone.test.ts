import { describe, expect, it } from 'vitest';
import { Assistant } from '../src/assistant';
import type { SceneOut } from '../src/bus';
import { loadConfig } from '../src/config';
import { PhonePush, levelOf } from '../src/phone';
import { Store } from '../src/store';
import { simRegistry } from '../bench/registry';
import { OWNER, TOKEN, fakeTelegram } from './faketelegram';
import { recordingBus } from './harness';

const health: SceneOut = { scene: 'alert', ttl: 300, level: 'high', status: 'System health', id: 'health-hot', data: { title: 'Pi too hot', ref: 'vega · pi', error: 'The Pi has been at 82 °C for 3 min.' } };
const silent: SceneOut = { scene: 'alert', ttl: 300, level: 'medium', status: 'Sức khoẻ hệ thống', id: 'health-watch', data: { title: 'Pi 3 im lặng', error: 'Không nhận tín hiệu từ Pi 3.' } };
const ciFail: SceneOut = { scene: 'alert', ttl: 300, status: 'CI failed', data: { title: 'build failed', ref: 'vega · main', error: 'test: 2 failing' } };
const briefing = { scene: 'briefing', ttl: 60, status: 'Morning briefing', data: {} } as unknown as SceneOut;
const answer = { scene: 'locate', ttl: 30, data: { target: { lat: 21.02, lon: 105.85 } } } as unknown as SceneOut;

function phone(home: boolean | null, photo?: () => Promise<Uint8Array | null>, clock = { now: new Date(2026, 11, 13, 2, 14).getTime() }) {
  const tg = fakeTelegram();
  const logs: string[] = [];
  const p = new PhonePush({ api: tg.api, chatId: OWNER, atHome: () => home, log: (m) => logs.push(m), now: () => clock.now, ...(photo && { photo }) });
  return { p, tg, logs, clock, sent: () => tg.calls.filter((c) => c.method !== 'getMe') };
}

describe('levelOf', () => {
  it('an alert of level high is urgent, any other normal, the briefing low, answers never', () => {
    expect(levelOf(health)).toBe('urgent');
    expect(levelOf(silent)).toBe('normal');
    expect(levelOf(ciFail)).toBe('normal');
    expect(levelOf(briefing)).toBe('low');
    expect(levelOf(answer)).toBeNull();
  });
});

describe('PhonePush (Telegram, brief 0033)', () => {
  it('brief 0035 T6: each push that goes out is reported with its level, title and outcome; one held back at home is not', async () => {
    const tg = fakeTelegram();
    const got: [string, string, boolean][] = [];
    const p = new PhonePush({ api: tg.api, chatId: OWNER, atHome: () => true, log: () => {}, sent: (l, label, ok) => got.push([l, label, ok]) });
    await p.push(health, 'Health: Pi too hot');
    await p.push(ciFail, 'CI: build failed'); // normal, at home: stays on the screen
    expect(got).toEqual([['urgent', 'Health: Pi too hot', true]]);
  });

  it('urgent: rings (no disable_notification), even when home; only the title and the short error', async () => {
    const x = phone(true);
    await x.p.push(health, 'Health: Pi too hot');
    expect(x.sent()).toEqual([{ method: 'sendMessage', url: expect.any(String), body: { chat_id: OWNER, text: '🚨 Health: Pi too hot\nThe Pi has been at 82 °C for 3 min.', disable_notification: false } }]);
  });

  it('a door alarm (M21) rings with its text first, then the camera photo follows silently; no photo = the text alone (finding 102)', async () => {
    const alarm: SceneOut = { scene: 'alert', ttl: 120, level: 'high', id: 'door-alarm-entry-door-lockout-1', data: { title: 'fingerprint lockout', ref: 'Entry Front door', error: 'Cửa: 5 lần quét sai' } };
    let shoot = () => {};
    const x = phone(true, () => new Promise((ok) => (shoot = () => ok(new Uint8Array([0xff, 0xd8, 0xff])))));
    const pushed = x.p.push(alarm, 'Entry Front door: fingerprint lockout');
    await new Promise((r) => setTimeout(r, 10)); // the camera is still taking its photo
    expect(x.sent()).toMatchObject([{ method: 'sendMessage', body: { chat_id: OWNER, text: '🚨 Entry Front door: fingerprint lockout\nCửa: 5 lần quét sai', disable_notification: false } }]);
    shoot();
    await pushed;
    expect(x.sent()[1]).toMatchObject({ method: 'sendPhoto', body: { chat_id: String(OWNER), caption: '📷 Entry Front door: fingerprint lockout', disable_notification: 'true', photo: '<file>' } });
    const y = phone(false, async () => null);
    await y.p.push(alarm, 'Entry Front door: fingerprint lockout');
    expect(y.sent()).toMatchObject([{ method: 'sendMessage', body: { text: '🚨 Entry Front door: fingerprint lockout\nCửa: 5 lần quét sai' } }]);
  });

  it('a health problem that is not urgent goes even when home, without a sound; one that failed is sent again, silently too', async () => {
    const x = phone(true);
    x.tg.setFail('down');
    await x.p.push(silent, 'Hệ thống: Pi 3 im lặng');
    x.tg.setFail(null);
    await x.p.recheck();
    await x.p.push({ ...silent, level: 'normal' }, 'Hệ thống: Pi 3 im lặng');
    expect(x.sent().map((c) => c.body)).toEqual([
      { chat_id: OWNER, text: '🔔 Hệ thống: Pi 3 im lặng\nKhông nhận tín hiệu từ Pi 3.\n(gửi lại, lúc 02:14)', disable_notification: true },
      { chat_id: OWNER, text: '🔔 Hệ thống: Pi 3 im lặng\nKhông nhận tín hiệu từ Pi 3.', disable_notification: true },
    ]);
  });

  it('home: CI failures and the briefing stay on the screen', async () => {
    const x = phone(true);
    await x.p.push(ciFail, 'CI failed');
    await x.p.push(briefing, 'Morning briefing');
    expect(x.sent()).toEqual([]);
  });

  it('away or unknown: CI failures and the briefing go silently', async () => {
    for (const home of [false, null]) {
      const x = phone(home);
      await x.p.push(ciFail, 'CI failed');
      await x.p.push(briefing, 'Morning briefing');
      expect(x.sent().map((c) => [c.body.text, c.body.disable_notification])).toEqual([
        ['🔔 CI failed\ntest: 2 failing', true],
        ['🌅 Morning briefing\nMorning briefing', true],
      ]);
    }
  });

  it('never sends an answer screen, so never a coordinate', async () => {
    const x = phone(false);
    await x.p.push(answer, 'where am I');
    expect(x.sent()).toEqual([]);
  });

  it('a failure is kept, logged once, never thrown, the token masked; the next success clears it', async () => {
    const x = phone(false);
    x.tg.setFail(401);
    await x.p.push(health, 'a');
    await x.p.push(health, 'b');
    expect(x.p.error).toMatch(/^HTTP 401 Unauthorized/);
    expect(x.p.error).not.toContain(TOKEN);
    expect(x.logs).toHaveLength(1);
    expect(x.logs[0]).toMatch(/^\[phone\] Telegram alert failed: HTTP 401/);
    x.tg.setFail(null);
    await x.p.push(health, 'c');
    expect(x.p.error).toBeNull();
    expect(x.logs.at(-1)).toBe('[phone] Telegram alerts go through again');
  });

  it('recheck: nothing while fine; while failing, getMe clears it without reaching the phone', async () => {
    const x = phone(false);
    await x.p.recheck();
    expect(x.tg.calls).toEqual([]);
    x.tg.setFail('down');
    await x.p.push(ciFail, 'a'); // not urgent: never re-sent
    expect(x.p.error).toMatch(/ECONNREFUSED/);
    expect(x.p.error).not.toContain(TOKEN);
    x.tg.setFail(null);
    await x.p.recheck();
    expect(x.p.error).toBeNull();
    expect(x.tg.calls.map((c) => c.method)).toEqual(['getMe']);
  });

  it('each urgent push that failed goes out once Telegram answers again, marked late, once per title (finding 98)', async () => {
    const door: SceneOut = { scene: 'alert', ttl: 120, level: 'high', id: 'door-alarm-1', data: { error: 'Cửa chính mở lúc 02:14, không ai ở nhà' } };
    const x = phone(false);
    x.tg.setFail('down');
    await x.p.push(health, 'Health: Pi too hot');
    await x.p.push(door, 'Door alarm');
    await x.p.push(door, 'Door alarm'); // the same alarm again: one copy
    await x.p.recheck(); // still down
    x.tg.setFail(null);
    x.clock.now += 120_000;
    await x.p.recheck();
    await x.p.recheck();
    expect(x.sent().map((c) => c.body)).toEqual([
      { chat_id: OWNER, text: '🚨 Health: Pi too hot\nThe Pi has been at 82 °C for 3 min.\n(gửi lại, lúc 02:14)', disable_notification: false },
      { chat_id: OWNER, text: '🚨 Door alarm\nCửa chính mở lúc 02:14, không ai ở nhà\n(gửi lại, lúc 02:14)', disable_notification: false },
    ]);
  });

  it('a door alarm that failed is still re-sent after another alarm gets through; its own later success, or an hour, drops it (review of #198)', async () => {
    const door: SceneOut = { scene: 'alert', ttl: 120, level: 'high', id: 'door-alarm-1', data: { error: 'Cửa chính mở lúc 02:14' } };
    const x = phone(false);
    x.tg.setFail('down');
    await x.p.push(door, 'Door alarm');
    x.tg.setFail(null);
    await x.p.push(health, 'Health: Pi too hot');
    await x.p.recheck();
    expect(x.sent().map((c) => c.body.text)).toEqual(['🚨 Health: Pi too hot\nThe Pi has been at 82 °C for 3 min.', '🚨 Door alarm\nCửa chính mở lúc 02:14\n(gửi lại, lúc 02:14)']);
    const y = phone(false);
    y.tg.setFail('down');
    await y.p.push(door, 'Door alarm');
    y.tg.setFail(null);
    await y.p.push(door, 'Door alarm');
    await y.p.recheck();
    expect(y.sent()).toHaveLength(1); // it got through itself: nothing to re-send
    const z = phone(false);
    z.tg.setFail('down');
    await z.p.push(door, 'Door alarm');
    z.tg.setFail(null);
    z.clock.now += 3_600_001;
    await z.p.recheck();
    expect(z.sent()).toEqual([]);
  });

  it('an alarm that fails while recheck re-sends another is kept, and goes out on the next recheck (review of #198)', async () => {
    const sent: string[] = [];
    let down = true;
    let open: (() => void) | undefined;
    const api = {
      call: async (method: string, body: Record<string, unknown>) => {
        const text = String(body.text ?? '');
        if (text.includes('gửi lại') && !open) {
          await new Promise<void>((r) => (open = r)); // the first re-send is slow: it got through before Telegram went down again
          sent.push(text);
          return {};
        }
        if (down) throw new Error('timeout');
        if (method === 'sendMessage') sent.push(text);
        return {};
      },
    } as never;
    const p = new PhonePush({ api, chatId: OWNER, atHome: () => false, log: () => {}, now: () => new Date(2026, 11, 13, 2, 14).getTime() });
    await p.push({ scene: 'alert', level: 'high', id: 'door-alarm-1', data: { error: 'Cửa chính mở' } } as SceneOut, 'Door alarm');
    down = false;
    const first = p.recheck();
    while (!open) await new Promise((r) => setTimeout(r, 0));
    down = true;
    await p.push(health, 'Health: Pi too hot');
    open();
    await first;
    down = false;
    await p.recheck();
    expect(sent).toEqual(['🚨 Door alarm\nCửa chính mở\n(gửi lại, lúc 02:14)', '🚨 Health: Pi too hot\nThe Pi has been at 82 °C for 3 min.\n(gửi lại, lúc 02:14)']);
  });
});

describe('Assistant.notify → phone', () => {
  it('pushes even during Focus, while the screen holds the alert unless it is urgent', () => {
    const pushed: string[] = [];
    const rec = recordingBus();
    const a = new Assistant({ bus: rec.bus, registry: simRegistry(), store: new Store(':memory:'), config: loadConfig({ BRAIN_DB: ':memory:' }), push: (_s, label) => pushed.push(label) });
    a.startFocus(25);
    a.notify(silent, 'Hệ thống: Pi 3 im lặng');
    expect(pushed).toEqual(['Hệ thống: Pi 3 im lặng']);
    expect(rec.scenes.filter((s) => s.scene === 'alert')).toEqual([]);
    a.notify(health, 'Health: Pi too hot'); // urgent: does not wait
    expect(rec.scenes.filter((s) => s.scene === 'alert')).toMatchObject([{ level: 'high' }]);
  });
});
