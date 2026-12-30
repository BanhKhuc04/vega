/**
 * Simulated emotion (M26, brief 0028). Not a feeling: two numbers, valence (sad -1 .. 1 glad) and arousal (calm 0 .. 1 urgent),
 * computed from a few plain rules, so the orb and the wording can show how the home is doing. `MOOD=off` turns it all off.
 * The owner's own tone is read from the text of one command, used for that answer only, and never stored.
 */
import type { MoodName } from '@vega/contract';
import { L } from './assistant';
import type { Lang } from './assistant';
import { roomIn } from './registry';
import type { Registry } from './registry';
import { fold } from './text';

export interface MoodState {
  mood: MoodName;
  valence: number;
  arousal: number;
  reason: string;
}

/** What the rules look at. Ages are in ms; null = never or unknown. */
export interface MoodInput {
  /** The highest CO₂ reading of a room, with the room's name. */
  co2: { where: string; ppm: number } | null;
  awayMs: number | null;
  doneAgoMs: number | null;
  failedAgoMs: number | null;
  /** Local hour 0-23: calmer at night. */
  hour: number;
  lang: Lang;
}

/** Same line as the screen's CO₂ chart (`co2_series.threshold_ppm`). */
export const CO2_HIGH = 1000;
const RECENT_MS = 10 * 60_000;
const MISS_AFTER_MS = 6 * 3_600_000;

/** The rules, most pressing first. */
export function feel(i: MoodInput): MoodState {
  const night = i.hour >= 23 || i.hour < 6;
  const h = (ms: number) => Math.floor(ms / 3_600_000);
  if (i.co2 && i.co2.ppm >= CO2_HIGH)
    return { mood: 'worried', valence: -0.5, arousal: i.co2.ppm >= 1500 ? 0.9 : 0.7, reason: L(i.lang, `CO₂ ${i.co2.where} ${Math.round(i.co2.ppm)} ppm, trên ngưỡng ${CO2_HIGH}`, `CO₂ in ${i.co2.where} is ${Math.round(i.co2.ppm)} ppm, above ${CO2_HIGH}`) };
  if (i.failedAgoMs !== null && i.failedAgoMs < RECENT_MS && (i.doneAgoMs === null || i.failedAgoMs < i.doneAgoMs))
    return { mood: 'worried', valence: -0.3, arousal: 0.5, reason: L(i.lang, 'việc vừa rồi không làm được', 'the last task did not work') };
  if (i.awayMs !== null && i.awayMs >= MISS_AFTER_MS)
    return { mood: 'missing', valence: -0.2, arousal: 0.15, reason: L(i.lang, `chủ đi vắng ${h(i.awayMs)} giờ`, `the owner has been away ${h(i.awayMs)} h`) };
  if (i.doneAgoMs !== null && i.doneAgoMs < RECENT_MS)
    return { mood: 'happy', valence: 0.6, arousal: 0.5, reason: L(i.lang, 'vừa làm xong việc được giao', 'just finished a task') };
  return { mood: 'calm', valence: 0.2, arousal: night ? 0.05 : 0.2, reason: night ? L(i.lang, 'đêm, mọi thứ yên', 'night, all quiet') : L(i.lang, 'mọi thứ ổn', 'all is well') };
}

const NAME: Record<MoodName, [string, string]> = { calm: ['bình thản', 'calm'], happy: ['vui', 'glad'], worried: ['lo', 'worried'], missing: ['nhớ chủ', 'missing you'] };

/** The owner's tone in one command (M26 b). */
export type Tone = 'tired' | 'annoyed' | 'glad';
const TONES: [Tone, RegExp][] = [
  ['tired', /(?<!\p{L})(mệt|buồn ngủ|kiệt sức|đuối|tired|exhausted|sleepy)(?!\p{L})/u],
  ['annoyed', /(?<!\p{L})(bực|cáu|khó chịu|điên|chán|sao mãi|annoyed|angry|wtf)(?!\p{L})/u],
  ['glad', /(?<!\p{L})(vui quá|tuyệt|hay quá|yay|haha|hihi|great|awesome)(?!\p{L})/u],
];
// typed without accents: only phrases, because a lone word is ambiguous ("met" is also "mét", "dien" is "điện"; "hay qua" is also "hãy qua")
const FOLDED: [Tone, RegExp][] = [
  ['tired', /\b(met (qua|moi|lam|ghe|vai|roi)|buon ngu|kiet suc|duoi (qua|lam))\b/],
  ['annoyed', /\b(buc (qua|minh|ghe|vai|thiet)|cau (qua|ghe)|kho chiu|chan (qua|ghe|vai)|sao mai)\b/],
  ['glad', /\b(vui qua|tuyet (voi|qua|vay))\b/],
];
export function ownerTone(text: string): Tone | null {
  const t = text.normalize('NFC').toLowerCase();
  const hit = TONES.find(([, re]) => re.test(t))?.[0];
  if (hit) return hit;
  if (/[\p{M}đ]/u.test(t.normalize('NFD'))) return null; // has accents: the accented list already decided
  const f = fold(t);
  return FOLDED.find(([, re]) => re.test(f))?.[0] ?? null;
}

const FEELINGS = [
  /(có|co)\s+(cảm xúc|cảm giác|tình cảm)(\s+thật)?\s+(không|ko|k)\b/u,
  /(đang\s+)?cảm thấy\s+(thế nào|ra sao|sao)/u,
  /\b(do you (really )?have (feelings|emotions)|are you (really )?(happy|sad|feeling)|how (are you|do you) feel(ing)?)\b/,
];
/** "bạn có cảm xúc thật không", "bạn đang cảm thấy thế nào", "do you have feelings". */
export function feelingsQuestion(text: string): boolean {
  const t = text.normalize('NFC').toLowerCase();
  return FEELINGS.some((re) => re.test(t));
}

export interface MoodDeps {
  on: boolean;
  lang: Lang;
  registry: Registry;
  /** Publishes the retained `mood` event. */
  publish(s: MoodState): void;
  now: () => number;
}

export class Mood {
  private state: MoodState | null = null;
  private awaySince: number | null = null;
  private done: number | null = null;
  private failed: number | null = null;

  constructor(private readonly d: MoodDeps) {}

  get on(): boolean {
    return this.d.on;
  }

  get current(): MoodState | null {
    return this.state;
  }

  presence(home: boolean): void {
    this.awaySince = home ? null : (this.awaySince ?? this.d.now());
    this.tick();
  }

  /** A task the owner gave: done, or failed. */
  outcome(ok: boolean): void {
    if (ok) this.done = this.d.now();
    else this.failed = this.d.now();
    this.tick();
  }

  /** Every 30 s and after each change; publishes only when the mood or its reason changes. */
  tick(): void {
    if (!this.d.on) return;
    const now = this.d.now();
    let co2: MoodInput['co2'] = null;
    for (const x of this.d.registry.all()) if (x.online && x.co2Ppm !== undefined && x.co2Ppm > (co2?.ppm ?? -1)) co2 = { where: roomIn(x.roomName ?? x.room, this.d.lang), ppm: x.co2Ppm };
    const s = feel({ co2, awayMs: this.awaySince === null ? null : now - this.awaySince, doneAgoMs: this.done === null ? null : now - this.done, failedAgoMs: this.failed === null ? null : now - this.failed, hour: new Date(now).getHours(), lang: this.d.lang });
    if (this.state?.mood === s.mood && this.state.reason === s.reason) return;
    this.state = s;
    this.d.publish(s);
  }

  /** Re-sends the mood after the broker reconnects; with MOOD=off, a plain calm one so no old tint stays on the screens. */
  republish(): void {
    if (!this.d.on) return this.d.publish({ mood: 'calm', valence: 0, arousal: 0, reason: 'MOOD=off' });
    if (this.state) this.d.publish(this.state);
  }

  /** The honest answer to "do you have feelings". */
  honest(lang: Lang): string {
    if (!this.d.on || !this.state) return L(lang, 'Không. Em không có cảm xúc; phần cảm xúc mô phỏng đang tắt (MOOD=off).', 'No. I have no feelings; the simulated mood is turned off (MOOD=off).');
    const n = NAME[this.state.mood][lang === 'vi' ? 0 : 1];
    return L(
      lang,
      `Không phải cảm xúc thật: em chỉ mô phỏng, bằng hai con số vui–buồn và yên–gấp tính từ vài quy tắc (CO₂, việc làm xong, chủ đi vắng). Lúc này: ${n}, vì ${this.state.reason}.`,
      `Not real feelings: I simulate a mood with two numbers, glad–sad and calm–urgent, from a few rules (CO₂, finished tasks, you being away). Right now: ${n}, because ${this.state.reason}.`,
    );
  }

  /** A system line for the AI: the mood colours the wording, the owner's tone shapes the answer (never stored). */
  prompt(text: string): string | null {
    if (!this.d.on) return null;
    const tone = ownerTone(text);
    const parts = [
      this.state && `Your simulated mood (from rules, not a feeling): ${this.state.mood}, because ${this.state.reason}. Let it colour your wording lightly; if asked, say it is a simulation.`,
      tone === 'tired' && 'The owner sounds tired: answer in one short, gentle sentence.',
      tone === 'annoyed' && 'The owner sounds annoyed: no small talk, give the answer or the fix first, one or two sentences.',
      tone === 'glad' && 'The owner sounds glad: you may be a little warmer.',
    ].filter(Boolean);
    return parts.length ? parts.join(' ') : null;
  }
}
