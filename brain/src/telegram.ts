/**
 * Telegram (brief 0033): the owner talks to VEGAS from anywhere, and VEGAS's alerts reach the phone (phone.ts). Long polling
 * (`getUpdates`), so the Pi behind NAT opens no port. Only the owner's private chat is answered; its commands go through the
 * brain's queue as `remote` ones (agent.ts: some tools are refused, a card is confirmed only from the channel that raised it).
 * Plain `fetch`, no library. The token is part of every URL, so every error passes through `hide` before it is logged.
 */
import type { SourceRef } from '@vega/contract';
import type { Path } from './agent';
import { L } from './assistant';
import type { Lang } from './assistant';
import { MAX_AUDIO_BYTES, SttFailed } from './voice';

export interface TelegramConfig {
  token: string;
  /** The owner's chat id; null = listen only, logging who wrote (to find one's own id). */
  chatId: number | null;
}

const API = 'https://api.telegram.org';
/** A message older than this is not run (a restart after a day off must not replay old commands; like MQTT, §1). */
const MAX_AGE_S = 60;
const MAX_VOICE_S = 60;

export class TelegramApi {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  hide(s: string): string {
    return s.replaceAll(this.token, '***');
  }

  /** One Bot API method; throws an Error whose message never holds the token. */
  async call<T = unknown>(method: string, body: Record<string, unknown> | FormData = {}, timeoutMs = 15_000): Promise<T> {
    const init = body instanceof FormData ? { body } : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
    const r = await this.fetch(`${API}/bot${this.token}/${method}`, { method: 'POST', ...init, signal: AbortSignal.timeout(timeoutMs) });
    const j = (await r.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
    if (!r.ok || !j?.ok) throw new Error(this.hide(`HTTP ${r.status}${j?.description ? ` ${j.description}` : ''}`).slice(0, 120));
    return j.result as T;
  }

  /** A file the owner sent (a voice note), at most `max` bytes. */
  async download(fileId: string, max: number): Promise<Uint8Array<ArrayBuffer>> {
    const f = await this.call<{ file_path?: string; file_size?: number }>('getFile', { file_id: fileId });
    if (!f.file_path || (f.file_size ?? 0) > max) throw new Error('file too big');
    const r = await this.fetch(`${API}/file/bot${this.token}/${f.file_path}`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const b = new Uint8Array(await r.arrayBuffer());
    if (b.byteLength > max) throw new Error('file too big');
    return b;
  }

  private async fetch(url: string, init: RequestInit): Promise<Response> {
    try {
      try {
        return await this.fetchImpl(url, init);
      } catch (e) {
        // the call right after a 50 s long poll reuses a connection Telegram has closed and fails at once ("fetch failed"):
        // one more try opens a new one. A timeout is not retried: its time is spent.
        if ((e as Error).name === 'TimeoutError' || init.signal?.aborted) throw e;
        return await this.fetchImpl(url, init);
      }
    } catch (e) {
      // eslint-disable-next-line preserve-caught-error -- the cause's message holds the URL, so the token: never attached
      throw new Error((e as Error).name === 'TimeoutError' ? 'timeout' : this.hide((e as Error).message).slice(0, 80));
    }
  }
}

/** What the brain answered a command. */
export interface Reply {
  id: string;
  answer: string;
  path?: Path;
  sources?: SourceRef[];
}

export interface BotDeps {
  api: TelegramApi;
  chatId: number | null;
  /** Runs a command from the owner's Telegram through the brain's queue, as a remote command. */
  command(text: string): Promise<Reply>;
  /** Speech to text with the brain's caps (voice.ts `speechToText`); null = STT off. */
  stt: ((audio: Uint8Array<ArrayBuffer>, mime: string) => Promise<string>) | null;
  lang: Lang;
  log(msg: string): void;
  now?: () => number;
}

interface Chat {
  id: number;
  type: string;
}
interface Message {
  message_id: number;
  date: number;
  chat: Chat;
  from?: { id: number };
  text?: string;
  voice?: { file_id: string; duration?: number; mime_type?: string; file_size?: number };
  /** Set on a forwarded message (Bot API 7.0; older: forward_date / forward_from): someone else wrote it. */
  forward_origin?: unknown;
  forward_date?: number;
  forward_from?: unknown;
}
interface Update {
  update_id: number;
  message?: Message;
  callback_query?: { id: string; from: { id: number }; message?: Message; data?: string };
}

export class TelegramBot {
  private offset = 0;
  /** The confirm card awaiting a button: only its buttons work. */
  private card: { id: string; message: number } | null = null;
  private readonly ignored = new Set<number>();
  private stopped = false;
  private failure: string | null = null;
  /** When the previous getUpdates returned; unset at start and after a failed one, where every message is judged against now. */
  private prevAt: number | undefined;

  constructor(private readonly d: BotDeps) {}

  start(): void {
    void this.loop();
  }

  stop(): void {
    this.stopped = true;
  }

  private async loop(): Promise<void> {
    let wait = 1000;
    while (!this.stopped) {
      try {
        await this.poll(50);
        if (this.failure) this.d.log('[telegram] getUpdates works again');
        this.failure = null;
        wait = 1000;
      } catch (e) {
        const m = (e as Error).message;
        // 409: another process polls with the same token (a dev brain on the PC): brief 0033 risk 3
        if (m !== this.failure) this.d.log(`[telegram] getUpdates failed: ${m}`);
        this.failure = m;
        await new Promise((r) => setTimeout(r, wait));
        wait = Math.min(wait * 2, 60_000);
      }
    }
  }

  /** One `getUpdates` round; the updates are handled in order, each acknowledged by the next offset. */
  async poll(timeoutS = 0): Promise<void> {
    let ups: Update[];
    try {
      ups = await this.d.api.call<Update[]>('getUpdates', { offset: this.offset, timeout: timeoutS, allowed_updates: ['message', 'callback_query'] }, (timeoutS + 10) * 1000);
    } catch (e) {
      this.prevAt = undefined; // after an outage a message may be hours old: judged against now, as after a restart
      throw e;
    }
    // a message's age counts to when the bot could first have read it, the previous round's return: the commands of that
    // round, or of the ones before it in this round, may run for a minute (finding 97)
    const now = (this.d.now ?? Date.now)();
    const at = Math.min(now, this.prevAt ?? now);
    this.prevAt = now;
    for (const u of ups) {
      this.offset = u.update_id + 1;
      await this.onUpdate(u, at).catch((e: unknown) => this.d.log(`[telegram] update ${u.update_id} failed: ${this.d.api.hide((e as Error).message)}`));
    }
  }

  private async onUpdate(u: Update, at: number): Promise<void> {
    const q = u.callback_query;
    if (q) return this.onButton(q);
    const m = u.message;
    if (!m || !this.owner(m.chat, m.from)) return;
    const age = Math.round(at / 1000) - m.date;
    if (age > MAX_AGE_S) return this.d.log(`[security] telegram: ignored a message ${age} s old`);
    // security.md §7: words someone else wrote never drive tools, even when the owner passes them on
    if (m.forward_origin !== undefined || m.forward_date !== undefined || m.forward_from !== undefined) {
      this.d.log('[security] telegram: a forwarded message is not a command, not run');
      return void (await this.send(L(this.d.lang, 'Tin chuyển tiếp không phải lệnh: hãy tự gõ điều sếp muốn.', 'A forwarded message is not a command: please type what you want.')));
    }
    let text = m.text?.trim() ?? '';
    if (!text && m.voice) text = (await this.hear(m.voice)) ?? '';
    else if (!text) return void (await this.send(L(this.d.lang, 'Em chỉ đọc chữ và tin nhắn thoại.', 'I only read text and voice notes.')));
    if (!text) return;
    if (/^\/(start|help)\b/.test(text)) text = L(this.d.lang, 'trợ giúp', 'help');
    if (text.length > 500) return void (await this.send(L(this.d.lang, 'Dài quá: tối đa 500 ký tự.', 'Too long: at most 500 characters.')));
    this.card = null; // a new command ends the card, as on the screen
    await this.answer(await this.d.command(text));
  }

  private async onButton(q: NonNullable<Update['callback_query']>): Promise<void> {
    if (!this.owner(q.message?.chat, q.from)) return;
    const [k, id] = (q.data ?? '').split(':');
    const card = this.card;
    if (!card || card.id !== id || (k !== 'y' && k !== 'n')) {
      await this.d.api.call('answerCallbackQuery', { callback_query_id: q.id, text: L(this.d.lang, 'Thẻ này đã hết hạn.', 'This card has expired.') });
      return;
    }
    this.card = null;
    await this.d.api.call('answerCallbackQuery', { callback_query_id: q.id });
    await this.d.api.call('editMessageReplyMarkup', { chat_id: this.d.chatId, message_id: card.message, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    // the agent checks the expiry (CONFIRM_TTL_S) and that the card was raised from Telegram
    await this.answer(await this.d.command(k === 'y' ? L(this.d.lang, 'có', 'yes') : L(this.d.lang, 'không', 'no')));
  }

  /** The owner's private chat; anyone else is logged once by id (never what they wrote) and not answered. */
  private owner(chat: Chat | undefined, from: { id: number } | undefined): boolean {
    if (chat?.type === 'private' && chat.id === this.d.chatId && from?.id === chat.id) return true;
    const id = chat?.id ?? from?.id;
    if (id === undefined || this.ignored.has(id)) return false;
    if (this.ignored.size > 1000) this.ignored.clear(); // shortcut: a flood of strangers re-logs them, harmless
    this.ignored.add(id);
    this.d.log(`[telegram] ignored chat ${id}${this.d.chatId === null ? ' (TELEGRAM_CHAT_ID not set: put this id there if it is yours)' : ''}`);
    return false;
  }

  /** A voice note → its words (also sent back so the owner sees what was heard); null when there is nothing to run. */
  private async hear(v: NonNullable<Message['voice']>): Promise<string | null> {
    const lang = this.d.lang;
    if (!this.d.stt) return void (await this.send(L(lang, 'Em chưa được cài nghe giọng nói trên máy tính (STT_API_KEY), sếp gõ chữ giúp em nhé.', 'Voice is not set up on the PC (STT_API_KEY): please type.'))), null;
    if ((v.duration ?? 0) > MAX_VOICE_S || (v.file_size ?? 0) > MAX_AUDIO_BYTES) return void (await this.send(L(lang, `Tin thoại dài quá: tối đa ${MAX_VOICE_S} giây.`, `Voice note too long: at most ${MAX_VOICE_S} s.`))), null;
    let text: string;
    try {
      text = await this.d.stt(await this.d.api.download(v.file_id, MAX_AUDIO_BYTES), v.mime_type?.startsWith('audio/') ? v.mime_type : 'audio/ogg');
    } catch (e) {
      const code = e instanceof SttFailed ? e.code : null;
      this.d.log(`[telegram] voice note: ${this.d.api.hide((e as Error).message)}`);
      // the voice is heard on the PC only (docs/stt-local.md): PC off means not heard, never a cloud in its place
      const why =
        code === 'budget' || code === 'minutes'
          ? L(lang, 'Hết hạn mức nghe giọng nói hôm nay, sếp gõ chữ giúp em nhé.', 'Speech limit for today reached: please type.')
          : code === 'offline'
            ? L(lang, 'Máy tính đang tắt hoặc mất mạng nên em chưa nghe được tin thoại. Em không gửi giọng sếp lên cloud, sếp gõ chữ giúp em nhé.', 'The PC is off or unreachable, so the voice note was not heard (it never goes to a cloud): please type.')
            : L(lang, 'Em không nghe được tin thoại, sếp gõ chữ giúp em nhé.', 'Could not transcribe the voice note: please type.');
      return void (await this.send(why)), null;
    }
    if (!text) return void (await this.send(L(lang, 'Em không nghe rõ, nói lại nhé.', 'I did not catch that, please say it again.'))), null;
    await this.send(`🎤 ${text}`);
    return text;
  }

  /** The answer as plain text (no parse_mode: text from the web or mail formats nothing), sources listed, Confirm buttons on a card. */
  private async answer(r: Reply): Promise<void> {
    const links = (r.sources ?? []).map((s) => `[${s.n}] ${s.title} ${s.url}`);
    const confirm = r.path === 'confirm';
    const markup = confirm ? { reply_markup: { inline_keyboard: [[{ text: 'Confirm', callback_data: `y:${r.id}` }, { text: 'Cancel', callback_data: `n:${r.id}` }]] } } : {};
    const text = [r.answer || '…', ...links].join('\n');
    const sent = await this.send(text.length > 4000 ? `${text.slice(0, 3999)}…` : text, markup); // Telegram takes 4096 at most
    if (confirm) this.card = { id: r.id, message: sent.message_id };
  }

  private send(text: string, extra: Record<string, unknown> = {}): Promise<{ message_id: number }> {
    return this.d.api.call('sendMessage', { chat_id: this.d.chatId, text, link_preview_options: { is_disabled: true }, ...extra });
  }
}
