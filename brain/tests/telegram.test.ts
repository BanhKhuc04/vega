/** Brief 0033: the Telegram channel against a fake Bot API, and the agent's rules for remote commands. */
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config';
import { Memory } from '../src/memory';
import { Registry } from '../src/registry';
import { Store } from '../src/store';
import { TelegramApi, TelegramBot } from '../src/telegram';
import type { Reply } from '../src/telegram';
import { SttFailed } from '../src/voice';
import { OWNER, TOKEN, fakeTelegram } from './faketelegram';
import { makeAgent, script } from './harness';

let seq = 0;
const cmd = (text: string, remote = false) => ({ id: `${remote ? 'tg' : 'UI'}-${++seq}`, text, origin: 'owner' as const, ...(remote && { remote }) });

function bot(opts: { chatId?: number | null; reply?: (text: string) => Partial<Reply>; stt?: ((a: Uint8Array, m: string) => Promise<string>) | null } = {}) {
  const tg = fakeTelegram();
  const logs: string[] = [];
  const commands: string[] = [];
  const b = new TelegramBot({
    api: tg.api,
    chatId: opts.chatId === undefined ? OWNER : opts.chatId,
    command: async (text) => (commands.push(text), { id: `tg-${commands.length}`, answer: `ok: ${text}`, ...opts.reply?.(text) }),
    stt: opts.stt === undefined ? null : opts.stt,
    lang: 'vi',
    log: (m) => logs.push(m),
  });
  return { tg, b, logs, commands };
}

describe('TelegramBot (fake Bot API)', () => {
  it('the owner\'s text runs as a command; the answer comes back as plain text with its sources, no link preview', async () => {
    const x = bot({ reply: () => ({ sources: [{ n: 1, title: 'Đà Lạt', url: 'https://example.com/dalat' }] }) });
    x.tg.text('thời tiết đà lạt');
    await x.b.poll();
    expect(x.commands).toEqual(['thời tiết đà lạt']);
    expect(x.tg.sent()).toEqual([{ chat_id: OWNER, text: 'ok: thời tiết đà lạt\n[1] Đà Lạt https://example.com/dalat', link_preview_options: { is_disabled: true } }]);
    expect(x.tg.sent()[0]).not.toHaveProperty('parse_mode');
    // acknowledged: the next getUpdates asks from the next id
    await x.b.poll();
    expect(x.tg.calls.filter((c) => c.method === 'getUpdates').map((c) => c.body.offset)).toEqual([0, 2]);
  });

  it('strangers, groups and old messages: nothing runs, no answer; each stranger logged once by id, never by text', async () => {
    const x = bot();
    x.tg.text('tắt hết đèn', 999);
    x.tg.text('tắt hết đèn lần nữa', 999);
    x.tg.text('mở cửa', -100123);
    x.tg.text('bật đèn', OWNER, Math.round(Date.now() / 1000) - 3600);
    await x.b.poll();
    expect(x.commands).toEqual([]);
    expect(x.tg.sent()).toEqual([]);
    expect(x.logs).toEqual(['[telegram] ignored chat 999', '[telegram] ignored chat -100123', expect.stringMatching(/^\[security\] telegram: ignored a message 3600 s old$/)]);
    expect(x.logs.join(' ')).not.toMatch(/đèn|cửa/);
  });

  it('a message sent while a slow command ran is not "too old": its age counts to when the bot read it (finding 97)', async () => {
    const tg = fakeTelegram();
    let now = Date.now();
    const logs: string[] = [];
    const commands: string[] = [];
    const b = new TelegramBot({
      api: tg.api,
      chatId: OWNER,
      command: async (text) => {
        commands.push(text);
        if (text.startsWith('nghiên cứu')) now += 65_000; // the queue is busy this long (research allows 45 s per LLM call)
        return { id: `tg-${commands.length}`, answer: `ok: ${text}` };
      },
      stt: null,
      lang: 'vi',
      log: (m) => logs.push(m),
      now: () => now,
    });
    const t = Math.round(now / 1000);
    tg.text('nghiên cứu giá điện mặt trời', OWNER, t);
    tg.text('tắt đèn phòng khách', OWNER, t + 2);
    await b.poll();
    expect(commands).toEqual(['nghiên cứu giá điện mặt trời', 'tắt đèn phòng khách']);
    expect(logs).toEqual([]);
  });

  it('a message sent during a slow command comes in the next round: still not "too old"; after a failed round, judged against now (review of #200)', async () => {
    const tg = fakeTelegram();
    let now = Date.now();
    const logs: string[] = [];
    const commands: string[] = [];
    const b = new TelegramBot({
      api: tg.api,
      chatId: OWNER,
      command: async (text) => {
        commands.push(text);
        if (text.startsWith('nghiên cứu')) {
          tg.text('tắt đèn phòng khách', OWNER, Math.round(now / 1000) + 2); // typed while this runs: the next getUpdates brings it
          now += 65_000;
        }
        return { id: `tg-${commands.length}`, answer: `ok: ${text}` };
      },
      stt: null,
      lang: 'vi',
      log: (m) => logs.push(m),
      now: () => now,
    });
    tg.text('nghiên cứu giá điện mặt trời', OWNER, Math.round(now / 1000));
    await b.poll();
    expect(commands).toEqual(['nghiên cứu giá điện mặt trời']);
    await b.poll();
    expect(commands).toEqual(['nghiên cứu giá điện mặt trời', 'tắt đèn phòng khách']);
    expect(logs).toEqual([]);

    // Telegram down for an hour: what was typed before it is old by the time it comes
    tg.text('bật đèn', OWNER, Math.round(now / 1000));
    tg.setFail('down');
    await expect(b.poll()).rejects.toThrow();
    tg.setFail(null);
    now += 3_600_000;
    await b.poll();
    expect(commands).toHaveLength(2);
    expect(logs).toEqual([expect.stringMatching(/^\[security\] telegram: ignored a message 3600 s old$/)]);
  });

  it('no chat id yet: listens only, the log names who wrote so the owner finds their id', async () => {
    const x = bot({ chatId: null });
    x.tg.text('xin chào');
    await x.b.poll();
    expect(x.commands).toEqual([]);
    expect(x.tg.sent()).toEqual([]);
    expect(x.logs).toEqual([`[telegram] ignored chat ${OWNER} (TELEGRAM_CHAT_ID not set: put this id there if it is yours)`]);
  });

  it('a confirm card gets Confirm / Cancel; Confirm sends "có" once and removes the buttons; a second press is expired', async () => {
    const x = bot({ reply: (t) => (t === 'tắt máy tính' ? { path: 'confirm', answer: 'Xác nhận: tắt máy tính?' } : { path: 'confirmed' }) });
    x.tg.text('tắt máy tính');
    await x.b.poll();
    const card = x.tg.calls.find((c) => c.method === 'sendMessage')!;
    expect(card.body.reply_markup).toEqual({ inline_keyboard: [[{ text: 'Confirm', callback_data: 'y:tg-1' }, { text: 'Cancel', callback_data: 'n:tg-1' }]] });
    const messageId = 100 + 1; // the owner's message took 100, the card 101
    x.tg.press('y:tg-1', messageId);
    x.tg.press('y:tg-1', messageId);
    await x.b.poll();
    expect(x.commands).toEqual(['tắt máy tính', 'có']);
    expect(x.tg.calls.filter((c) => c.method === 'editMessageReplyMarkup').map((c) => c.body)).toEqual([{ chat_id: OWNER, message_id: messageId, reply_markup: { inline_keyboard: [] } }]);
    expect(x.tg.calls.filter((c) => c.method === 'answerCallbackQuery').map((c) => c.body.text)).toEqual([undefined, 'Thẻ này đã hết hạn.']);
  });

  it('Cancel sends "không"; buttons of a card a newer command replaced do nothing; a stranger\'s press does nothing', async () => {
    const x = bot({ reply: () => ({ path: 'confirm' }) });
    x.tg.text('tắt máy tính');
    await x.b.poll();
    x.tg.press('n:tg-1', 101, 999);
    await x.b.poll();
    expect(x.commands).toEqual(['tắt máy tính']);
    x.tg.text('khoá máy tính');
    await x.b.poll();
    x.tg.press('y:tg-1', 101);
    x.tg.press('n:tg-2', 103);
    await x.b.poll();
    expect(x.commands).toEqual(['tắt máy tính', 'khoá máy tính', 'không']);
  });

  it('voice: transcribed with the brain\'s STT, the words echoed, then run; without STT a plain refusal', async () => {
    const stt = vi.fn(async () => 'bật đèn phòng ngủ');
    const x = bot({ stt });
    x.tg.voice('v1', new Uint8Array([1, 2, 3]));
    await x.b.poll();
    expect(stt).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]), 'audio/ogg');
    expect(x.commands).toEqual(['bật đèn phòng ngủ']);
    expect(x.tg.sent().map((m) => m.text)).toEqual(['🎤 bật đèn phòng ngủ', 'ok: bật đèn phòng ngủ']);

    const off = bot({ stt: null });
    off.tg.voice('v2', new Uint8Array([1]));
    off.tg.sticker();
    await off.b.poll();
    expect(off.commands).toEqual([]);
    expect(off.tg.sent().map((m) => m.text)).toEqual(['Chưa bật nghe giọng nói (STT_API_KEY), hãy gõ chữ.', 'Mình chỉ đọc chữ và tin nhắn thoại.']);
  });

  it('voice: too long, over the daily cap, or nothing heard: nothing runs', async () => {
    const x = bot({ stt: async () => Promise.reject(new SttFailed('minutes', '30 min of speech today reached')) });
    x.tg.voice('long', new Uint8Array([1]), 120);
    x.tg.voice('capped', new Uint8Array([1]));
    await x.b.poll();
    const y = bot({ stt: async () => '' });
    y.tg.voice('silence', new Uint8Array([1]));
    await y.b.poll();
    expect([...x.commands, ...y.commands]).toEqual([]);
    expect(x.tg.sent().map((m) => m.text)).toEqual(['Tin thoại dài quá: tối đa 60 giây.', 'Hết hạn mức nghe giọng nói hôm nay, hãy gõ chữ.']);
    expect(y.tg.sent().map((m) => m.text)).toEqual(['Mình không nghe rõ, nói lại nhé.']);
  });

  it('a message the owner forwards is not run: someone else wrote it (security.md §7)', async () => {
    const x = bot();
    x.tg.forward('tắt hết đèn', { forward_origin: { type: 'user', sender_user: { id: 999 }, date: 1 } });
    x.tg.forward('mở cửa', { forward_date: 1, forward_from: { id: 999 } }); // older Bot API fields
    await x.b.poll();
    expect(x.commands).toEqual([]);
    expect(x.tg.sent().map((s) => s.text)).toEqual(Array(2).fill('Tin chuyển tiếp không phải lệnh: hãy tự gõ điều bạn muốn.'));
    expect(x.logs).toEqual(Array(2).fill('[security] telegram: a forwarded message is not a command, not run'));
  });

  it('/start is help; over 500 characters is refused', async () => {
    const x = bot();
    x.tg.text('/start');
    x.tg.text('a'.repeat(501));
    await x.b.poll();
    expect(x.commands).toEqual(['trợ giúp']);
    expect(x.tg.sent().at(-1)!.text).toBe('Dài quá: tối đa 500 ký tự.');
  });

  it('the token never reaches an error: the URL it is in is masked', async () => {
    const x = bot();
    for (const f of [401, 'down'] as const) {
      x.tg.setFail(f);
      const e = (await x.b.poll().catch((err: unknown) => err)) as Error;
      expect(e.message).toMatch(f === 401 ? /^HTTP 401 Unauthorized/ : /ECONNREFUSED/);
      expect(e.message).not.toContain(TOKEN.split(':')[1]);
    }
  });

  it('a connection Telegram closed fails once at once: the call is tried again and goes through; a timeout is not', async () => {
    const urls: string[] = [];
    let fails = 1;
    const f = (async (url: string) => {
      urls.push(url);
      if (fails-- > 0) throw new TypeError('fetch failed');
      return new Response(JSON.stringify({ ok: true, result: [] }));
    }) as unknown as typeof fetch;
    const api = new TelegramApi(TOKEN, f);
    await expect(api.call('getUpdates')).resolves.toEqual([]);
    expect(urls).toHaveLength(2);

    let calls = 0;
    const slow = (async () => {
      calls++;
      throw new DOMException('timed out', 'TimeoutError');
    }) as unknown as typeof fetch;
    await expect(new TelegramApi(TOKEN, slow).call('getUpdates')).rejects.toThrow('timeout');
    expect(calls).toBe(1);
  });
});

describe('config: TELEGRAM_*', () => {
  it('token and owner id; token alone listens only; a wrong token is off with a warning', () => {
    expect(loadConfig({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '4242' }).telegram).toEqual({ token: TOKEN, chatId: 4242 });
    expect(loadConfig({ TELEGRAM_BOT_TOKEN: TOKEN }).telegram).toEqual({ token: TOKEN, chatId: null });
    expect(loadConfig({}).telegram).toBeNull();
    const bad = loadConfig({ TELEGRAM_BOT_TOKEN: 'secret' });
    expect(bad.telegram).toBeNull();
    expect(bad.warnings.join(' ')).toMatch(/Telegram is off/);
    expect(bad.warnings.join(' ')).not.toContain('secret');
    // a group id (negative) is never the owner
    const group = loadConfig({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '-100123' });
    expect(group.telegram).toEqual({ token: TOKEN, chatId: null });
  });
});

describe('remote commands in the agent (brief 0033 G7, G8, G10)', () => {
  const j = (o: object) => JSON.stringify({ v: 1, ...o });
  const door = (reg: Registry) => {
    reg.apply('vega/entry/door/meta', j({ kind: 'esp32', room_name: 'Entry', name: 'Front door', aliases: ['cửa chính'], risk: 'high' }));
    reg.apply('vega/entry/door/state', j({ locked: true, lockout: false }));
  };

  it('the door, fingerprints, the camera and the phone\'s position are refused from Telegram, logged [security]', async () => {
    const logs: string[] = [];
    const t = makeAgent({ deps: { log: (m) => logs.push(m) } });
    door(t.registry);
    expect(await t.agent.handle(cmd('mở cửa', true))).toMatchObject({ path: 'local', answer: 'Lệnh này chỉ làm được ở nhà hoặc trên trang quản trị.' });
    expect(await t.agent.handle(cmd('có', true))).toMatchObject({ path: 'cancelled', answer: 'Không có gì để xác nhận.' });
    expect(t.sent).toEqual([]);
    expect((await t.agent.handle(cmd('tôi đang ở đâu', true))).answer).toBe('Lệnh này chỉ làm được ở nhà hoặc trên trang quản trị.');
    expect(logs.filter((l) => l.startsWith('[security]'))).toEqual(['[security] refused unlock_door: not from Telegram', '[security] refused locate: not from Telegram']);
  });

  it('the AI is not even offered those tools remotely, and its call is refused anyway', async () => {
    const chat = script([{ name: 'look', args: {} }]);
    const t = makeAgent({ chat, env: { LLM_VISION: 'mock' } });
    await t.agent.handle(cmd('có ai ở nhà không', true));
    expect(chat.reqs[0]!.tools?.map((x) => x.function.name)).not.toContain('look');
    expect(t.results.at(-1)!.text).not.toMatch(/look|camera/i);
  });

  it('pc_power from Telegram waits for a Telegram "có"; a "có" on the screen does not confirm it, and the reverse', async () => {
    const t = makeAgent({ chat: script([{ name: 'pc_power', args: { action: 'shutdown' } }], [], [{ name: 'pc_power', args: { action: 'shutdown' } }]) });
    expect(await t.agent.handle(cmd('tắt máy tính', true))).toMatchObject({ path: 'confirm' });
    expect(await t.agent.handle(cmd('có'))).toMatchObject({ path: 'cancelled', answer: 'Không có gì để xác nhận.' });
    expect(t.power).toEqual([]);
    expect(await t.agent.handle(cmd('tắt máy tính'))).toMatchObject({ path: 'confirm' });
    // 70b: the screen's card sits beside Telegram's; each channel's "có" confirms only its own
    expect(await t.agent.handle(cmd('có', true))).toMatchObject({ path: 'confirmed' });
    expect(t.power).toEqual(['shutdown']);
    expect(await t.agent.handle(cmd('có', true))).toMatchObject({ path: 'cancelled', answer: 'Không có gì để xác nhận.' });
    expect(t.power).toEqual(['shutdown']);
    expect(await t.agent.handle(cmd('có'))).toMatchObject({ path: 'confirmed' });
    expect(t.power).toEqual(['shutdown', 'shutdown']);
  });

  it('pc_power from Telegram runs on the Telegram "có"', async () => {
    const t = makeAgent({ chat: script([{ name: 'pc_power', args: { action: 'shutdown' } }]) });
    await t.agent.handle(cmd('tắt máy tính', true));
    expect(await t.agent.handle(cmd('có', true))).toMatchObject({ path: 'confirmed' });
    expect(t.power).toEqual(['shutdown']);
  });

  it('private memory stays off Telegram: the list counts it, a recall refuses; on the screen both show', async () => {
    const store = new Store(':memory:');
    const memory = new Memory(store);
    memory.remember('tôi thích đèn vàng', 'vi');
    memory.remember('tôi dậy lúc 6 giờ', 'vi', { secret: true });
    const t = makeAgent({ deps: { memory, store } });
    const remote = (await t.agent.handle(cmd('bạn nhớ gì về tôi', true))).answer;
    expect(remote).toBe('Mình nhớ 1 điều (và 1 điều riêng tư, xem trên màn): #1 tôi thích đèn vàng');
    expect((await t.agent.handle(cmd('bạn nhớ gì về tôi'))).answer).toContain('6 giờ');
    expect((await t.agent.handle(cmd('tôi dậy mấy giờ', true))).answer).toBe('Điều đó riêng tư: xem trên màn hoặc trang quản trị.');
    expect((await t.agent.handle(cmd('tôi dậy mấy giờ'))).answer).toBe('Bạn đã dặn: tôi dậy lúc 6 giờ');
  });
});
