import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/config';
import { Store, dayOf } from '../src/store';
import type { AddressInfo } from 'node:net';
import { VOICE_WAIT_MS, textToSpeech } from '../src/tts';
import { voiceServer } from '../src/voice';
import { Memory } from '../src/memory';

const KEY = 'azure_secret_key';
const env = { AZURE_SPEECH_KEY: KEY, AZURE_SPEECH_REGION: 'southeastasia', TTS_USD_PER_MCHARS: '16', VOICE_TTS_URL: 'http://piper:5002/', BRAIN_DB: ':memory:' };
const WAV = new Uint8Array([82, 73, 70, 70]);

/** Azure answers `azure`, Piper answers `piper`; records each request. */
function fake(azure: number | 'timeout' = 200) {
  const seen: { url: string; body?: string; key?: string | null }[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    seen.push({ url, body: init.body as string, key: new Headers(init.headers).get('ocp-apim-subscription-key') });
    if (url.includes('microsoft.com')) {
      if (azure === 'timeout') throw Object.assign(new Error('t'), { name: 'TimeoutError' });
      return new Response(azure === 200 ? WAV : `bad key ${KEY}`, { status: azure });
    }
    return new Response(new Uint8Array([1]), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
  }) as unknown as typeof fetch;
  return { f, seen };
}

function setup(e: Record<string, string> = env, azure: number | 'timeout' = 200) {
  const config = loadConfig(e);
  const store = new Store(':memory:');
  const logs: string[] = [];
  let spent = 0;
  const { f, seen } = fake(azure);
  const speak = textToSpeech({ config, store, log: (m) => logs.push(m), onSpent: () => void spent++, fetchImpl: f, now: () => Date.UTC(2026, 11, 7, 3) });
  return { speak, store, logs, seen, spent: () => spent, config };
}

describe('config', () => {
  it('HoaiMy by default; off without a region or a price, never logging the key', () => {
    expect(loadConfig(env).tts).toMatchObject({ region: 'southeastasia', voices: { vi: 'vi-VN-HoaiMyNeural' }, usdPerMChars: 16, maxCharsDay: 20000 });
    expect(loadConfig(env).piperUrl).toBe('http://piper:5002');
    expect(loadConfig({}).tts).toBeNull();
    const noPrice = loadConfig({ AZURE_SPEECH_KEY: KEY, AZURE_SPEECH_REGION: 'southeastasia' });
    expect(noPrice.tts).toBeNull();
    expect(noPrice.warnings.join()).toMatch(/TTS_USD_PER_MCHARS/);
    expect(noPrice.warnings.join()).not.toContain(KEY);
    expect(loadConfig({ ...env, AZURE_SPEECH_REGION: 'evil.com/x' }).tts).toBeNull();
  });
});

describe('textToSpeech', () => {
  it('Azure with escaped SSML, costed once, then from memory', async () => {
    const t = setup();
    const r = await t.speak('Đèn <bếp> & quạt', 'vi');
    expect(r).toEqual({ audio: WAV, type: 'audio/wav', by: 'azure' });
    expect(t.seen[0]!.url).toBe('https://southeastasia.tts.speech.microsoft.com/cognitiveservices/v1');
    expect(t.seen[0]!.key).toBe(KEY);
    expect(t.seen[0]!.body).toContain('<voice name="vi-VN-HoaiMyNeural">Đèn &lt;bếp&gt; &amp; quạt</voice>');
    await t.speak('Đèn <bếp> & quạt', 'vi');
    expect(t.seen).toHaveLength(1);
    const day = dayOf(Date.UTC(2026, 11, 7, 3));
    expect(t.store.ttsCharsOn(day)).toBe(16);
    expect(t.store.spentUsd(day)).toBeCloseTo(16 * 16e-6);
    expect(t.store.costsSince(day).map((c) => c.task)).toContain('tts');
    expect(t.spent()).toBe(1);
  });

  it('Azure error or timeout: Piper reads it, the key stays out of the log', async () => {
    for (const azure of [401, 'timeout'] as const) {
      const t = setup(env, azure);
      expect(await t.speak('xin chào', 'vi')).toMatchObject({ type: 'audio/mpeg', by: 'vega-voice' });
      expect(t.seen[1]!.url).toBe('http://piper:5002/voice/tts?text=xin%20ch%C3%A0o&lang=vi');
      expect(t.logs.join()).not.toContain(KEY);
      expect(t.spent()).toBe(0);
    }
  });

  it('Azure down: one wait, then Piper straight away for 5 minutes, then Azure again', async () => {
    let t = Date.UTC(2026, 11, 7, 3);
    let azure: number | 'timeout' = 'timeout';
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(url);
      if (url.includes('microsoft.com')) {
        if (azure === 'timeout') throw Object.assign(new Error('t'), { name: 'TimeoutError' });
        return new Response(WAV, { status: 200 });
      }
      return new Response(new Uint8Array([1]), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    }) as unknown as typeof fetch;
    const speak = textToSpeech({ config: loadConfig(env), store: new Store(':memory:'), log: () => {}, onSpent: () => {}, fetchImpl: f, now: () => Date.UTC(2026, 11, 7, 3), mono: () => t });
    const azureCalls = () => calls.filter((u) => u.includes('microsoft.com')).length;
    for (const text of ['một', 'hai', 'ba']) expect(await speak(text, 'vi')).toMatchObject({ by: 'vega-voice' });
    expect(azureCalls()).toBe(1);
    t += 4 * 60_000;
    await speak('bốn', 'vi');
    expect(azureCalls()).toBe(1);
    t += 2 * 60_000;
    azure = 200;
    expect(await speak('năm', 'vi')).toMatchObject({ by: 'azure' });
    expect(azureCalls()).toBe(2);
  });

  it('daily characters or budget used up: Piper; nothing configured: null', async () => {
    const t = setup({ ...env, TTS_MAX_CHARS_DAY: '10' });
    expect(await t.speak('một câu dài hơn mười ký tự', 'vi')).toMatchObject({ by: 'vega-voice' });
    const b = setup({ ...env, BUDGET_USD_DAY: '0.01' });
    b.store.logStt(Date.UTC(2026, 11, 7, 3), 'groq', 'w', 1, 0.02);
    expect(await b.speak('hi', 'en')).toMatchObject({ by: 'vega-voice' });
    expect(await setup({ BRAIN_DB: ':memory:' }).speak('hi', 'en')).toBeNull();
  });
});

describe('GET /voice/tts', () => {
  it('400 on bad input, 503 with no voice at all', async () => {
    const config = loadConfig({ BRAIN_DB: ':memory:' });
    const server = voiceServer({ config, store: new Store(':memory:'), log: () => {}, onSpent: () => {} });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/voice/tts`;
    try {
      expect((await fetch(`${base}?text=hi&lang=fr`)).status).toBe(400);
      expect((await fetch(`${base}?text=${'a'.repeat(501)}&lang=en`)).status).toBe(400);
      expect((await fetch(`${base}?text=hi&lang=en`)).status).toBe(503);
    } finally {
      server.close();
    }
  });

  it('another website cannot spend the cloud voice: Sec-Fetch-Site cross-site is 403, the dashboard (same-origin) is served', async () => {
    const config = loadConfig({ AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'southeastasia', TTS_USD_PER_MCHARS: '16', BRAIN_DB: ':memory:' });
    const azure: string[] = [];
    const fetchImpl = (async (url: string) => (azure.push(url), new Response(new Uint8Array([82, 73, 70, 70]), { status: 200 }))) as unknown as typeof fetch;
    const server = voiceServer({ config, store: new Store(':memory:'), log: () => {}, onSpent: () => {}, fetchImpl });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/voice`;
    try {
      // what <audio src="http://vega-pi:8080/voice/tts?…"> on any website sends from a browser on the tailnet
      const r = await fetch(`${base}/tts?text=${'a'.repeat(500)}&lang=en`, { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'audio' } });
      expect({ status: r.status, azure: azure.length }).toEqual({ status: 403, azure: 0 });
      expect((await fetch(`${base}/stt`, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'audio/webm' }, body: new Uint8Array(10) })).status).toBe(403);
      // finding 111: another host of the same tailnet (*.ts.net is a public suffix, so it is "same-site") is refused too
      expect((await fetch(`${base}/tts?text=hi&lang=en`, { headers: { 'sec-fetch-site': 'same-site' } })).status).toBe(403);
      expect((await fetch(`${base}/tts?text=hi&lang=en`, { headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(200);
      expect(azure).toHaveLength(1);
    } finally {
      server.close();
    }
  });
});

describe('the first answer after a start is read, not a 503 (brief 0041)', () => {
  it('the brain waits for edge-tts to time out and Piper to read; the cloud voice and that wait fit in nginx\'s 30 s', () => {
    const edge = Number(/^EDGE_TIMEOUT_S = (\d+)$/m.exec(readFileSync(new URL('../../voice/server.py', import.meta.url), 'utf8'))![1]);
    const nginx = Number(/location = \/voice\/tts \{[^}]*proxy_read_timeout (\d+)s/.exec(readFileSync(new URL('../../dashboard/docker/nginx.conf', import.meta.url), 'utf8'))![1]);
    const PIPER_MS = 8000; // a short answer read by a warm Piper voice on a Pi 4, with room to spare
    expect(edge * 1000 + PIPER_MS).toBeLessThanOrEqual(VOICE_WAIT_MS);
    expect(4000 + VOICE_WAIT_MS).toBeLessThan(nginx * 1000); // Azure's 4 s first, when it has a key
  });
});

describe('private text never leaves the Pi (finding 71)', () => {
  it('a private item listed, a sensitive topic or a 🔒: no Azure, and vega-voice is told local=1 (Piper, not edge-tts)', async () => {
    const t = setup();
    const m = new Memory(t.store, () => Date.UTC(2026, 11, 7, 3));
    m.remember('em gái tên Lan học lớp 5', 'vi', { secret: true });
    for (const text of [m.list('vi'), 'Mai 8 giờ: uống thuốc huyết áp', 'Anh nói: em gái tên Lan học lớp 5.']) {
      t.seen.length = 0;
      expect(await t.speak(text, 'vi'), text).toMatchObject({ by: 'vega-voice' });
      expect(t.seen.map((s) => s.url).join(' '), text).not.toContain('microsoft.com');
      expect(t.seen[0]!.url, text).toContain('&local=1');
      expect(t.seen.map((s) => s.body ?? '').join(''), text).not.toContain('Lan');
    }
    t.seen.length = 0;
    expect(await t.speak('Đèn phòng khách đã bật.', 'vi')).toMatchObject({ by: 'azure' }); // everyday answers keep the cloud voice
    // no Piper to read it: 'private', so the page stays silent instead of using the browser's (often cloud) voices
    const noPiper = setup({ ...env, VOICE_TTS_URL: '' });
    expect(await noPiper.speak('uống thuốc huyết áp', 'vi')).toBe('private');
    expect(noPiper.seen).toEqual([]);
  });

  it('an answer about the PC the brain calls private (brief 0040): Piper with local=1, never Azure or edge-tts; silent without Piper', async () => {
    const secret = 'Đang mở 1 app: SecretChat (300 MB).';
    for (const e of [env, { ...env, VOICE_TTS_URL: '' }]) {
      const { f, seen } = fake();
      const speak = textToSpeech({ config: loadConfig(e), store: new Store(':memory:'), log: () => {}, onSpent: () => {}, fetchImpl: f, isPrivate: (t) => t === secret });
      const r = await speak(secret, 'vi');
      expect(seen.map((s) => s.url).join(' ')).not.toContain('microsoft.com');
      if (e.VOICE_TTS_URL) expect([r, seen[0]!.url]).toMatchObject([{ by: 'vega-voice' }, expect.stringContaining('&local=1')]);
      else expect(r).toBe('private');
    }
  });
});
