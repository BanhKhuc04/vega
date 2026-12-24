/**
 * Reading answers aloud: Piper on the Pi (`/voice/tts`, M5) when the page is served by it, else the browser's voices
 * (Vietnamese if the machine has one). Listening is push-to-talk to the brain, heard on the PC (ptt.ts): never the
 * browser's own recognition, which sends the voice to Google or Microsoft (docs/stt-local.md).
 */
const VI = /[àáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]/i;
const KEY = 'vega.speak';

/** `vi-VN` for text with Vietnamese letters, `en-US` otherwise. */
export const langOf = (text: string): string => (VI.test(text) ? 'vi-VN' : 'en-US');

/** The installed voice that best matches the language, or null (the browser then picks one for `lang`). */
export function pickVoice(voices: readonly SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | null {
  const base = lang.slice(0, 2).toLowerCase();
  return voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ?? voices.find((v) => v.lang.toLowerCase().startsWith(base)) ?? null;
}

export interface SpeechWindow {
  speechSynthesis?: SpeechSynthesis;
  SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
  localStorage?: Storage;
  /** For Piper on the Pi (`/voice/tts`, M5). */
  fetch?: typeof fetch;
  Audio?: new (src?: string) => HTMLAudioElement;
  URL?: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>;
}

/** After the Pi's voice fails, it is asked again this much later (finding 71): a brain restart must not send private answers
 * to the browser's voices, often cloud ones, for the rest of the visit. */
const PI_RETRY_MS = 60_000;

/** Longest text sent to `/voice/tts` (vega-voice refuses more). */
const TTS_MAX = 500;

export class Voice {
  readonly canSpeak: boolean;
  private on: boolean;
  /** Piper behind `/voice/tts`: unknown until first tried; off for PI_RETRY_MS after a failure, for good without fetch. */
  private tts: 'unknown' | 'on' | 'off';
  private offAt = 0;
  private audio: HTMLAudioElement | null = null;
  /** Bumped by every speak/stop, so a slow answer from Piper never talks over a newer one. */
  private seq = 0;

  constructor(private readonly win: SpeechWindow = window as unknown as SpeechWindow) {
    this.tts = win.fetch && win.Audio && win.URL ? 'unknown' : 'off';
    this.canSpeak = !!(win.speechSynthesis && win.SpeechSynthesisUtterance) || this.tts !== 'off';
    let stored: string | null = null;
    try {
      stored = win.localStorage?.getItem(KEY) ?? null;
    } catch {
      // storage blocked: default on
    }
    this.on = stored !== '0';
  }

  /** Whether answers are read aloud (the speaker button). */
  get enabled(): boolean {
    return this.canSpeak && this.on;
  }
  setEnabled(on: boolean): void {
    this.on = on;
    if (!on) this.stop();
    try {
      this.win.localStorage?.setItem(KEY, on ? '1' : '0');
    } catch {
      // not remembered, still applies now
    }
  }

  /** Stops whatever is being read. */
  stop(): void {
    this.seq++;
    this.audio?.pause();
    this.audio = null;
    this.win.speechSynthesis?.cancel();
  }

  /**
   * Reads `text` aloud, cutting off whatever was being read: with Piper on the Pi when it is there (the same Vietnamese
   * voice on every device), otherwise with the browser's voices. Resolves false when neither has a voice for the
   * language: an English voice reading Vietnamese is noise, so it stays silent instead.
   */
  async speak(text: string): Promise<boolean> {
    if (!this.enabled || !text.trim()) return true;
    this.stop();
    const seq = this.seq;
    const tryPi = this.tts !== 'off' || (this.offAt > 0 && Date.now() - this.offAt >= PI_RETRY_MS);
    if (tryPi && (await this.piper(text.slice(0, TTS_MAX), seq))) return true;
    if (seq !== this.seq) return true; // something newer took over while Piper was asked
    return this.browserSpeak(text);
  }

  /** Plays Piper's WAV. False when there is no vega-voice behind the page (dev server, static host, container down). */
  private async piper(text: string, seq: number): Promise<boolean> {
    const { Audio: A, URL: U } = this.win;
    let blob: Blob;
    try {
      const r = await this.win.fetch!(`/voice/tts?text=${encodeURIComponent(text)}&lang=${langOf(text).slice(0, 2)}`);
      // private text the Pi could not read (finding 71): silent for this answer, never the browser's (often cloud) voices
      if (r.status === 503 && ((await r.clone().json().catch(() => null)) as { error?: string } | null)?.error === 'private') return true;
      // a dev server answers unknown paths with index.html: only audio counts
      if (!r.ok || !/^audio\//.test(r.headers.get('content-type') ?? '')) throw new Error(`HTTP ${r.status}`);
      blob = await r.blob();
    } catch {
      this.tts = 'off';
      this.offAt = Date.now();
      return false;
    }
    this.tts = 'on';
    if (seq !== this.seq) return true;
    const url = U!.createObjectURL(blob);
    const a = new A!(url);
    a.onended = a.onerror = () => U!.revokeObjectURL(url);
    this.audio = a;
    // autoplay blocked (nobody touched the page yet): nothing else would be allowed to speak either
    await a.play().catch(() => {});
    return true;
  }

  private browserSpeak(text: string): boolean {
    const { speechSynthesis: synth, SpeechSynthesisUtterance: Utter } = this.win;
    if (!synth || !Utter) return true;
    const lang = langOf(text);
    const voices = synth.getVoices();
    if (!voices.length) return true; // still loading
    // the page cannot tell a private text, and many browser voices are cloud ones: only a voice installed on this machine
    const voice = pickVoice(voices.filter((v) => v.localService), lang);
    if (!voice) return false;
    const u = new Utter(text);
    u.lang = lang;
    u.voice = voice;
    synth.speak(u);
    return true;
  }

}
