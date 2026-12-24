/**
 * Brain settings the admin page may change (brief 0034 C1–C4): a fixed list with fixed bounds, saved in SQLite over brain.env.
 * "Live" ones are written into the running config at once (everything reads `config` when it uses it); the rest wait for a restart.
 * Secrets are never here: the page only learns whether each one is set.
 */
import { TTS_VOICES, loadConfig } from './config';
import type { Config } from './config';
import type { Store } from './store';

export type SettingKind = { type: 'number'; min: number; max: number; step: number } | { type: 'bool' } | { type: 'enum'; options: readonly string[] } | { type: 'time' } | { type: 'voice' };

interface Def {
  key: string;
  kind: SettingKind;
  live: boolean;
  get(c: Config): unknown;
  set(c: Config, v: unknown): void;
  /** The built-in default, when `loadConfig({})` cannot tell it. */
  dflt?: unknown;
  /** Why it does nothing on this brain (a missing service), or null. */
  off?(c: Config): string | null;
}

const number = (key: string, min: number, max: number, step: number, get: (c: Config) => number, set: (c: Config, v: number) => void): Def => ({ key, kind: { type: 'number', min, max, step }, live: true, get, set: (c, v) => set(c, v as number) });
const voice = (key: string, lang: 'vi' | 'en'): Def => ({
  key,
  kind: { type: 'voice' },
  live: true,
  dflt: TTS_VOICES[lang],
  get: (c) => c.tts?.voices[lang] ?? TTS_VOICES[lang],
  set: (c, v) => void (c.tts && (c.tts.voices[lang] = v as string)),
  off: (c) => (c.tts ? null : 'AZURE_SPEECH_KEY'),
});

export const SETTINGS: Def[] = [
  number('BUDGET_USD_DAY', 0, 5, 0.05, (c) => c.budgetUsdDay, (c, v) => (c.budgetUsdDay = v)),
  number('TASK_MAX_USD', 0, 1, 0.005, (c) => c.taskMaxUsd, (c, v) => (c.taskMaxUsd = v)),
  number('RATE_LIMIT_PER_MIN', 1, 30, 1, (c) => c.ratePerMin, (c, v) => (c.ratePerMin = v)),
  number('CONFIRM_TTL_S', 5, 120, 1, (c) => c.confirmTtlS, (c, v) => (c.confirmTtlS = v)),
  number('DISK_ALERT_PCT', 50, 99, 1, (c) => c.diskAlertPct, (c, v) => (c.diskAlertPct = v)),
  { key: 'BRIEFING_AT', kind: { type: 'time' }, live: true, get: (c) => c.briefingAt, set: (c, v) => (c.briefingAt = v as string) },
  { key: 'MOOD', kind: { type: 'bool' }, live: true, get: (c) => c.mood, set: (c, v) => (c.mood = v as boolean) },
  { key: 'PC_FOCUS', kind: { type: 'bool' }, live: true, get: (c) => c.pcFocus, set: (c, v) => (c.pcFocus = v as boolean) },
  { key: 'PC_JOURNAL', kind: { type: 'bool' }, live: true, get: (c) => c.pcJournal, set: (c, v) => (c.pcJournal = v as boolean) },
  { key: 'MEMORY_SUGGEST', kind: { type: 'bool' }, live: true, get: (c) => c.memorySuggest, set: (c, v) => (c.memorySuggest = v as boolean) },
  { key: 'MEMORY_AUTO', kind: { type: 'bool' }, live: true, get: (c) => c.memoryAuto, set: (c, v) => (c.memoryAuto = v as boolean) },
  { key: 'HINTS', kind: { type: 'bool' }, live: true, get: (c) => c.hints, set: (c, v) => (c.hints = v as boolean) },
  { key: 'HINT_QUIET_FROM', kind: { type: 'time' }, live: true, get: (c) => c.hintQuietFrom, set: (c, v) => (c.hintQuietFrom = v as string) },
  { key: 'HINT_QUIET_TO', kind: { type: 'time' }, live: true, get: (c) => c.hintQuietTo, set: (c, v) => (c.hintQuietTo = v as string) },
  number('HINT_CO2_PPM', 600, 5000, 50, (c) => c.hintCo2Ppm, (c, v) => (c.hintCo2Ppm = v)),
  number('HINT_BREAK_MIN', 30, 480, 15, (c) => c.hintBreakMin, (c, v) => (c.hintBreakMin = v)),
  { key: 'DOOR_ALARM', kind: { type: 'enum', options: ['log', 'on'] }, live: true, get: (c) => c.doorAlarm, set: (c, v) => (c.doorAlarm = v as Config['doorAlarm']) },
  voice('TTS_VOICE_VI', 'vi'),
  voice('TTS_VOICE_EN', 'en'),
  // the mood, the briefing and the reminders take the language when they are built
  { key: 'VEGA_LANG', kind: { type: 'enum', options: ['vi', 'en'] }, live: false, get: (c) => c.lang, set: (c, v) => (c.lang = v as Config['lang']) },
];

export function valid(k: SettingKind, v: unknown): boolean {
  switch (k.type) {
    case 'number':
      return typeof v === 'number' && Number.isFinite(v) && v >= k.min && v <= k.max && (k.step !== 1 || Number.isInteger(v));
    case 'bool':
      return typeof v === 'boolean';
    case 'enum':
      return k.options.includes(v as string);
    case 'time':
      return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
    case 'voice':
      // an Azure neural voice name, e.g. vi-VN-HoaiMyNeural; it goes into SSML
      return typeof v === 'string' && /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z]{1,40}Neural$/.test(v);
  }
}

export type Source = 'default' | 'env' | 'page';
export interface SettingRow {
  key: string;
  kind: SettingKind;
  live: boolean;
  /** What is saved (live ones: also what runs). */
  value: unknown;
  /** What the brain runs with now; differs from `value` until a restart for a non-live one. */
  running: unknown;
  source: Source;
  off: string | null;
}

const DEFAULTS = loadConfig({});
const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

export class Settings {
  /** Each value from brain.env (or the default), before the page's: what "back to brain.env" returns to. */
  private readonly base = new Map<string, unknown>();

  constructor(private readonly d: { config: Config; store: Store; now: () => number; log: (m: string) => void }) {
    const saved = d.store.settings();
    for (const s of SETTINGS) {
      this.base.set(s.key, s.get(d.config));
      if (!(s.key in saved)) continue;
      // a value saved under older bounds is ignored, not forced
      if (valid(s.kind, saved[s.key])) s.set(d.config, saved[s.key]);
      else d.log(`[settings] ${s.key}: saved value ${show(saved[s.key])} is out of range, using brain.env`);
    }
  }

  list(): SettingRow[] {
    const saved = this.d.store.settings();
    return SETTINGS.map((s) => {
      const running = s.get(this.d.config);
      const page = s.key in saved && valid(s.kind, saved[s.key]);
      const base = this.base.get(s.key);
      return {
        key: s.key,
        kind: s.kind,
        live: s.live,
        value: page ? saved[s.key] : s.live ? running : base,
        running,
        source: page ? 'page' : base === (s.dflt ?? s.get(DEFAULTS)) ? 'default' : 'env',
        off: s.off?.(this.d.config) ?? null,
      };
    });
  }

  /** Saves a value, or with `undefined` drops the page's value (back to brain.env); writes the audit log. */
  set(key: string, value: unknown): { ok: true; row: SettingRow } | { ok: false; error: string } {
    const s = SETTINGS.find((x) => x.key === key);
    if (!s) return { ok: false, error: `unknown setting ${key}` };
    if (value !== undefined && !valid(s.kind, value)) return { ok: false, error: `${key}: out of range` };
    const before = this.list().find((r) => r.key === key)!.value;
    const after = value === undefined ? this.base.get(key) : value;
    this.d.store.setSetting(key, value, this.d.now());
    if (s.live) s.set(this.d.config, after);
    // brief 0045 C3: hints back on means every "never for this kind" is forgotten
    if (key === 'HINTS' && after === true) this.d.store.clearHints();
    this.d.store.audit(this.d.now(), value === undefined ? 'setting.reset' : 'setting', key, show(before), show(after));
    return { ok: true, row: this.list().find((r) => r.key === key)! };
  }
}

/** Whether each secret is set (C4): names only, never a value. */
export function secrets(c: Config): { key: string; set: boolean }[] {
  return [
    ...Object.values(c.providers)
      .filter((p) => p.name !== 'mock')
      .map((p) => ({ key: `LLM_${p.name.toUpperCase()}_API_KEY`, set: !!p.apiKey })),
    { key: 'STT_API_KEY', set: !!c.stt },
    { key: 'AZURE_SPEECH_KEY', set: !!c.tts },
    { key: 'TAVILY_API_KEY', set: !!c.search },
    { key: 'YOUTUBE_API_KEY', set: !!c.youtube },
    { key: 'GITHUB_TOKEN', set: !!c.github },
    { key: 'GOOGLE_CLIENT_SECRET', set: !!c.google },
    { key: 'GOOGLE_REFRESH_TOKEN', set: !!c.google?.refreshToken },
    { key: 'TELEGRAM_BOT_TOKEN', set: !!c.telegram },
    { key: 'TELEGRAM_CHAT_ID', set: c.telegram?.chatId != null },
    { key: 'MQTT_PASS', set: !!c.mqttPass },
    { key: 'CONSOLE_TOKEN', set: !!c.consoleToken },
  ];
}
