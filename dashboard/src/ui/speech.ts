/**
 * Reading answers aloud: Piper on the Pi (`/voice/tts`, M5) when the page is served by it, else the browser's voices
 * (Vietnamese if the machine has one). Listening is push-to-talk to the brain, heard on the PC (ptt.ts): never the
 * browser's own recognition, which sends the voice to Google or Microsoft (docs/stt-local.md).
 */
const VI = /[àáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]/i;
const KEY = 'vega.speak';

/** The whole sentence says stop, as pc-agent's STOP reads it: "Thôi.", "Thôi được rồi", "Dừng lại nhé". Never "tắt đèn thôi". */
export const saysStop = (text: string): boolean =>
  /^(?:thôi )?(?:thôi|thoi|dừng|ngừng|im|đủ rồi|được rồi|không cần nữa|stop)(?: (?:lại|đi|em|nhé|nha|ạ|nào|vegas))*$/.test(text.normalize('NFC').toLowerCase().replace(/[\s,.!]+/g, ' ').trim());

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

/** Announcements waiting for their turn: at most this many (the oldest gives way), and none this old when its turn comes. All are shown. */
const WAITING_MAX = 4;
const WAIT_MS = 60_000;
/** A reading that never says it ended (a hung request, a paused player) must not silence the reminders after it. 500 characters take ~40 s. */
const READ_MAX_MS = 90_000;

interface Announcement {
  text: string;
  at: number;
  /** Resolves `announce()`. */
  done(ok: boolean): void;
}

export class Voice {
  readonly canSpeak: boolean;
  private on: boolean;
  /** Piper behind `/voice/tts`: unknown until first tried; off for PI_RETRY_MS after a failure, for good without fetch. */
  private tts: 'unknown' | 'on' | 'off';
  private offAt = 0;
  private audio: HTMLAudioElement | null = null;
  /** Bumped by every speak/stop, so a slow answer from Piper never talks over a newer one. */
  private seq = 0;
  private waiting: Announcement[] = [];
  /** The announcement being read, null for an answer. */
  private current: Announcement | null = null;
  /** Runs while something is being read. */
  private reading: ReturnType<typeof setTimeout> | null = null;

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

  /** The owner wants silence: stops what is being read and forgets the announcements waiting. */
  stop(): void {
    this.cut();
    for (const a of this.waiting.splice(0)) a.done(true);
  }

  private cut(): void {
    this.seq++;
    if (this.reading) clearTimeout(this.reading);
    this.reading = this.current = null;
    this.audio?.pause();
    this.audio = null;
    this.win.speechSynthesis?.cancel();
  }

  /**
   * Reads an answer to the owner now, before the announcements waiting. The one it cuts off is read again after it. Resolves
   * false when there is no voice for the language (`read`).
   */
  async speak(text: string): Promise<boolean> {
    if (!this.enabled || !text.trim()) return true;
    if (this.current) this.waiting.unshift(this.current);
    this.cut();
    return this.read(text);
  }

  /** Reads what VEGAS says on its own, after what is being read and the announcements before it. Resolves like `speak`, at its turn. */
  announce(text: string): Promise<boolean> {
    if (!this.enabled || !text.trim()) return Promise.resolve(true);
    return new Promise((done) => {
      this.waiting.push({ text, at: Date.now(), done });
      if (this.waiting.length > WAITING_MAX) this.waiting.shift()!.done(true);
      if (!this.reading) this.next();
    });
  }

  private next(): void {
    let a = this.waiting.shift();
    for (; a && Date.now() - a.at > WAIT_MS; a = this.waiting.shift()) a.done(true);
    if (!a) return;
    this.current = a;
    void this.read(a.text).then(a.done);
  }

  /**
   * Reads `text`, then the next announcement: with Piper on the Pi when it is there (the same Vietnamese
   * voice on every device), otherwise with the browser's voices. Resolves false when neither has a voice for the
   * language: an English voice reading Vietnamese is noise, so it stays silent instead.
   */
  private async read(text: string): Promise<boolean> {
    const seq = ++this.seq;
    const ended = () => {
      if (seq !== this.seq) return; // cut off meanwhile
      this.cut();
      this.next();
    };
    this.reading = setTimeout(ended, READ_MAX_MS);
    const tryPi = this.tts !== 'off' || (this.offAt > 0 && Date.now() - this.offAt >= PI_RETRY_MS);
    if (tryPi && (await this.piper(text.slice(0, TTS_MAX), seq, ended))) return true;
    if (seq !== this.seq) return true; // something newer took over while Piper was asked
    return this.browserSpeak(text, ended);
  }

  /** Plays Piper's WAV. False when there is no vega-voice behind the page (dev server, static host, container down). */
  private async piper(text: string, seq: number, ended: () => void): Promise<boolean> {
    const { Audio: A, URL: U } = this.win;
    let blob: Blob;
    try {
      const r = await this.win.fetch!(`/voice/tts?text=${encodeURIComponent(text)}&lang=${langOf(text).slice(0, 2)}`);
      // private text the Pi could not read (finding 71): silent for this answer, never the browser's (often cloud) voices
      if (r.status === 503 && ((await r.clone().json().catch(() => null)) as { error?: string } | null)?.error === 'private') return ended(), true;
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
    a.onended = a.onerror = () => {
      U!.revokeObjectURL(url);
      ended();
    };
    this.audio = a;
    // autoplay blocked (nobody touched the page yet): nothing else would be allowed to speak either
    await a.play().catch(ended);
    return true;
  }

  private browserSpeak(text: string, ended: () => void): boolean {
    const { speechSynthesis: synth, SpeechSynthesisUtterance: Utter } = this.win;
    if (!synth || !Utter) return ended(), true;
    const lang = langOf(text);
    const voices = synth.getVoices();
    if (!voices.length) return ended(), true; // still loading
    // the page cannot tell a private text, and many browser voices are cloud ones: only a voice installed on this machine
    const voice = pickVoice(voices.filter((v) => v.localService), lang);
    if (!voice) return ended(), false;
    const u = new Utter(text);
    u.lang = lang;
    u.voice = voice;
    u.onend = u.onerror = ended;
    synth.speak(u);
    return true;
  }

}
