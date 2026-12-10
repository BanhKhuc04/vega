/** A fake Telegram Bot API (brief 0033) as a `fetch`: records every call, serves queued updates and voice files. */
import { TelegramApi } from '../src/telegram';

export const TOKEN = '123456789:AAHfakeTokenForTests_abcdefghijklmnop';
export const OWNER = 4242;

export interface Call {
  method: string;
  body: Record<string, unknown>;
  url: string;
}

export function fakeTelegram() {
  const calls: Call[] = [];
  const updates: unknown[] = [];
  const files = new Map<string, Uint8Array>();
  let nextUpdate = 1;
  let nextMessage = 100;
  /** Set to an HTTP status (e.g. 401) to make every method fail; 'down' throws like a network error. */
  let fail: number | 'down' | null = null;
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (fail === 'down') throw new Error(`connect ECONNREFUSED ${url}`);
    if (fail) return new Response(JSON.stringify({ ok: false, description: `Unauthorized ${url}` }), { status: fail });
    const file = /\/file\/bot[^/]+\/(.+)$/.exec(url);
    if (file) return new Response(new Uint8Array(files.get(file[1]!) ?? []));
    const method = url.split('/').pop()!;
    const body = init?.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : '<file>'])) : (JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
    calls.push({ method, body, url });
    const result =
      method === 'getUpdates' ? updates.splice(0) : method === 'getFile' ? { file_id: body.file_id, file_path: `voice/${String(body.file_id)}.oga`, file_size: files.get(`voice/${String(body.file_id)}.oga`)?.byteLength ?? 0 } : method === 'sendMessage' || method === 'sendPhoto' ? { message_id: nextMessage++ } : true;
    return new Response(JSON.stringify({ ok: true, result }));
  }) as typeof fetch;
  const now = () => Math.round(Date.now() / 1000);
  const msg = (extra: Record<string, unknown>, chat = OWNER, date = now()) => updates.push({ update_id: nextUpdate++, message: { message_id: nextMessage++, date, chat: { id: chat, type: chat > 0 ? 'private' : 'group' }, from: { id: chat > 0 ? chat : OWNER }, ...extra } });
  return {
    api: new TelegramApi(TOKEN, fetchImpl),
    calls,
    files,
    setFail: (f: number | 'down' | null) => void (fail = f),
    /** The owner (or `chat`) writes `text`. */
    text: (text: string, chat = OWNER, date?: number) => msg({ text }, chat, date),
    voice: (fileId: string, bytes: Uint8Array, duration = 3) => (files.set(`voice/${fileId}.oga`, bytes), msg({ voice: { file_id: fileId, duration, mime_type: 'audio/ogg', file_size: bytes.byteLength } })),
    sticker: () => msg({ sticker: { file_id: 'x' } }),
    /** The owner forwards a message someone else wrote (`extra`: the forward fields). */
    forward: (text: string, extra: Record<string, unknown>) => msg({ text, ...extra }),
    /** A button press on the message `messageId`. */
    press: (data: string, messageId: number, from = OWNER) => updates.push({ update_id: nextUpdate++, callback_query: { id: `cb${nextUpdate}`, from: { id: from }, data, message: { message_id: messageId, date: now(), chat: { id: from, type: 'private' } } } }),
    sent: () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.body),
  };
}
