/**
 * Reading answers aloud (brief 0030): a cloud neural voice (Azure `vi-VN-HoaiMyNeural`) when configured, under the daily
 * characters and the daily AI budget; Piper in vega-voice otherwise or when the cloud fails. The dashboard asks
 * `GET /voice/tts?text=…&lang=vi|en` and plays the WAV, whichever voice made it.
 */
import type { Config, TtsConfig } from './config';
import { sensitive } from './privacy';
import { dayOf } from './store';
import type { Store } from './store';

/** How long the brain waits for vega-voice: edge-tts's timeout (EDGE_TIMEOUT_S in voice/server.py), then Piper reading,
 * must fit, or the first answer after a start is a 503 though vega-voice read it (nginx gives /voice/tts 30 s). */
export const VOICE_WAIT_MS = 22_000;
/** Longest text read in one request (vega-voice and the dashboard use the same). */
export const TTS_MAX_CHARS = 500;
const CACHE_SIZE = 200;
/** After the cloud voice fails, Piper reads for this long before it is tried again: one wait while it is down, not one per answer. */
const CLOUD_RETRY_MS = 5 * 60_000;

export type TtsLang = 'vi' | 'en';

export interface TtsDeps {
  config: Config;
  store: Store;
  log: (msg: string) => void;
  onSpent(): void;
  now?: () => number;
  /** Monotonic ms for the cloud voice's pause: a wall-clock jump (NTP, a Pi booting without RTC) must not stretch or skip it. */
  mono?: () => number;
  fetchImpl?: typeof fetch;
  /** An answer the brain just gave that must stay home (brief 0040: the open apps, the window in front, the screen). */
  isPrivate?: (text: string) => boolean;
}

const XML: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const xml = (s: string) => s.replace(/[&<>"']/g, (c) => XML[c]!);

/** One Azure REST call: SSML in, 24 kHz mono WAV out. */
export async function azureSpeak(c: TtsConfig, text: string, lang: TtsLang, fetchImpl: typeof fetch = fetch, timeoutMs = 4000): Promise<Uint8Array> {
  const voice = c.voices[lang];
  const ssml = `<speak version="1.0" xml:lang="${lang === 'vi' ? 'vi-VN' : 'en-US'}"><voice name="${xml(voice)}">${xml(text)}</voice></speak>`;
  const res = await fetchImpl(`https://${c.region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: { 'Ocp-Apim-Subscription-Key': c.key, 'content-type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'riff-24khz-16bit-mono-pcm', 'user-agent': 'vega' },
    body: ssml,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`azure: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Speaks through the cloud voice, then Piper. Same text twice is served from memory, so it is paid once. */
export function textToSpeech(d: TtsDeps): (text: string, lang: TtsLang) => Promise<{ audio: Uint8Array; type: string; by: string } | 'private' | null> {
  const cache = new Map<string, Uint8Array>();
  const f = d.fetchImpl ?? fetch;
  const now = d.now ?? Date.now;
  const mono = d.mono ?? (() => performance.now());
  let cloudDown = -Infinity; // when the cloud voice last failed

  async function cloud(text: string, lang: TtsLang): Promise<Uint8Array | null> {
    const c = d.config.tts;
    if (!c) return null;
    const key = `${lang}|${text}`;
    const hit = cache.get(key);
    if (hit) return hit;
    if (mono() - cloudDown < CLOUD_RETRY_MS) return null;
    const day = dayOf(now());
    if (d.store.spentUsd(day) >= d.config.budgetUsdDay) return d.log('[voice] cloud voice off: daily AI budget reached'), null;
    if (d.store.ttsCharsOn(day) + text.length > c.maxCharsDay) return d.log(`[voice] cloud voice off: ${c.maxCharsDay} characters today reached`), null;
    try {
      const wav = await azureSpeak(c, text, lang, f);
      cloudDown = -Infinity;
      d.store.logTts(now(), 'azure', c.voices[lang], text.length, (text.length / 1e6) * c.usdPerMChars);
      d.onSpent();
      if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!);
      cache.set(key, wav);
      return wav;
    } catch (e) {
      cloudDown = mono();
      d.log(`[voice] cloud voice failed, Piper reads for ${CLOUD_RETRY_MS / 60_000} min: ${(e as Error).name === 'TimeoutError' ? 'timeout' : (e as Error).message.replaceAll(c.key, '***')}`);
      return null;
    }
  }

  /** vega-voice: edge-tts (MP3) or Piper (WAV), whichever answered there. */
  async function voice(text: string, lang: TtsLang, local: boolean): Promise<{ audio: Uint8Array; type: string } | null> {
    if (!d.config.piperUrl) return null;
    try {
      const res = await f(`${d.config.piperUrl}/voice/tts?text=${encodeURIComponent(text)}&lang=${lang}${local ? '&local=1' : ''}`, { signal: AbortSignal.timeout(VOICE_WAIT_MS) });
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || !/^audio\//.test(type)) throw new Error(`HTTP ${res.status}`);
      return { audio: new Uint8Array(await res.arrayBuffer()), type };
    } catch (e) {
      d.log(`[voice] vega-voice failed: ${(e as Error).message}`);
      return null;
    }
  }

  /** Private text never leaves the Pi (finding 71): a 🔒 item, a private memory quoted, a sensitive topic, or an answer about the PC (brief 0040). Piper reads it. */
  function local(text: string): boolean {
    if (text.includes('🔒') || sensitive(text) || d.isPrivate?.(text)) return true;
    const t = text.toLowerCase();
    // shortcut: a private item is caught when quoted (its first 30 characters); an AI paraphrase without a sensitive word is not
    return d.store.privateMemoryTexts().some((m) => t.includes(m.slice(0, 30).toLowerCase()));
  }

  return async (text, lang) => {
    const own = local(text);
    const wav = own ? null : await cloud(text, lang);
    if (wav) return { audio: wav, type: 'audio/wav', by: 'azure' };
    const v = await voice(text, lang, own);
    return v ? { ...v, by: 'vega-voice' } : own ? 'private' : null; // 'private': the page must not fall back to the browser's (often cloud) voices
  };
}
