/** Brain settings, read once from the environment (`.env` in dev, `infra/pi/brain.env` + compose on the Pi). */
import { dirname, join } from 'node:path';
import { isHomeUrl } from './cloud-gate';
import type { TelegramConfig } from './telegram';

export interface Provider {
  name: string;
  /** OpenAI-compatible endpoint root, e.g. `https://api.openai.com/v1`; `mock://` for the built-in mock. */
  baseUrl: string;
  apiKey?: string;
  model: string;
  /** USD per million input / output tokens. */
  priceIn: number;
  priceOut: number;
  /** Which OpenAI API the endpoint speaks: Chat Completions (default) or Responses (some gateways block the former). */
  api?: 'chat' | 'responses';
  /** Cap on output tokens per call (reasoning included), so one call can never cost much. */
  maxOut?: number;
  /** `reasoning_effort` sent with each Chat Completions call (`none` turns thinking off on Ollama's qwen3.5); unset = not sent. */
  reasoning?: 'none' | 'low' | 'medium' | 'high';
  /** Ollama only: context window in tokens. Set = native `/api/chat` with `options.num_ctx` (its OpenAI API ignores it and stays at 4096). */
  numCtx?: number;
  /** Model for requests with a photo, when `model` is a text-only copy (more of it fits on the PC's GPU). Unset = `model`. */
  visionModel?: string;
}

export const TASKS = ['router', 'chat', 'research', 'vision'] as const;
export type Task = (typeof TASKS)[number];

export interface Config {
  mqttUrl: string;
  mqttUser?: string;
  mqttPass?: string;
  /** Room a sensor question means when it names none. */
  defaultRoom: string;
  dbPath: string;
  budgetUsdDay: number;
  /** M25: AI spending of one command; a multi-step task stops there and says so. */
  taskMaxUsd: number;
  ratePerMin: number;
  /** The AI may offer to remember a preference the owner stated (M9, always confirmed). MEMORY_SUGGEST=0 turns it off. */
  memorySuggest: boolean;
  /** Brief 0045 A5: the nightly learning notes facts from conversation on the PC's AI (MEMORY_AUTO=0 turns it off). */
  memoryAuto: boolean;
  /** Brief 0045 C: in-the-moment hints (HINTS=0 turns them off), their quiet hours (`HH:MM`), CO₂ line (ppm) and PC break (minutes). */
  hints: boolean;
  hintQuietFrom: string;
  hintQuietTo: string;
  hintCo2Ppm: number;
  hintBreakMin: number;
  /** Brief 0043: a fixed drive of the PC used past this % is said once a day (DISK_ALERT_PCT, 90). */
  diskAlertPct: number;
  /** Brief 0043: Focus's eye on the PC always on, not only while a timed Focus runs (PC_FOCUS=1, the admin page); off by default. */
  pcFocus: boolean;
  /** Brief 0043: the day's PC journal (PC_JOURNAL=1, the admin page): an app's name and minutes in SQLite, 7 days; off by default. */
  pcJournal: boolean;
  /** Brief 0041: the git commit setup.sh started the brain from (VEGA_COMMIT), for the admin page; null when not known. */
  commit: string | null;
  /** M26: the simulated mood; MOOD=off turns it off. */
  mood: boolean;
  confirmTtlS: number;
  llmTimeoutMs: number;
  /** One call to the PC's model (M15, LLM_LOCAL_TIMEOUT_MS): a short Vietnamese answer takes ~10 s on the owner's PC, so 30 s; past it, the cloud (brief 0043 §5). */
  localAiTimeoutMs: number;
  providers: Record<string, Provider>;
  /** Provider per kind of work. `router` picks the tools; `chat` writes the answer after tools ran; `research` plans and writes research (M6); `vision` looks at photos (M7, only when LLM_VISION is set). null = no LLM. */
  tasks: Record<Task, string | null>;
  /** The model on the owner's PC (M15, LLM_LOCAL): writes the answers while the PC is on, and does all AI work the cloud cannot (none set, budget spent, offline). null = none. */
  localAi: string | null;
  /** GitHub Actions watching (M3). null = off (no token or no repos). */
  github: GithubConfig | null;
  /** Publish this machine's stats on vega/system/pi (the brain on the Pi). */
  piStats: boolean;
  /** Google Calendar + Gmail, read only (M4). null = off (no OAuth client). */
  google: GoogleConfig | null;
  /** Open-Meteo forecast for the briefing (M4). null = no coordinates. */
  weather: { lat: number; lon: number; apiUrl: string } | null;
  /** Web search (M6, Tavily). null = no key: research is off. */
  search: { apiKey: string; apiUrl: string; maxMonth: number } | null;
  /** YouTube Data API v3 (brief 0031): picks the video for "phát bài …". null = no key: songs are found with the web search. */
  youtube: { apiKey: string; apiUrl: string } | null;
  /** Limits of one research: USD for all its LLM calls, output tokens of the answer. */
  research: { maxUsd: number; maxOut: number };
  /** Local time of the daily briefing, `HH:MM`. */
  briefingAt: string;
  /** Language of what VEGA says on its own (the briefing, reminders): `vi` or `en`. */
  lang: 'vi' | 'en';
  /** Speech to text (M5): OpenAI-compatible `/audio/transcriptions`. null = no key: the dashboard falls back to the browser. */
  stt: SttConfig | null;
  /** Cloud voice for `/voice/tts` (brief 0030). null = Piper only. */
  tts: TtsConfig | null;
  /** Piper (vega-voice) for `/voice/tts` when the cloud voice is off or fails. null = none. */
  piperUrl: string | null;
  /** HTTP endpoint `/voice/stt` for the dashboard (nginx forwards to it). null = not served. */
  voiceHttp: { host: string; port: number } | null;
  /** Camera of the Vision screen (M7). `sim`: a sample photo instead of the device. `maxDay`: photos looked at per day. */
  /** `device`: only checked for presence (CAM OFF); photos come from vega-vision at `url` (M7.1). */
  camera: { device: string; url: string; sim: boolean; maxDay: number; seesDoor: boolean };
  /** Alerts on the Pi's health (M8): containers from vega/system/health, disk, temperature, backup age. Only on the Pi (HEALTH_WATCH=1). */
  health: { on: boolean; backupMaxH: number };
  /** Bearer token of the Console API `/api/*` (M8). null = the API answers 503. */
  consoleToken: string | null;
  /** The admin page's address (brief 0037), for "trang quản trị ở đâu"; null = not known, the answer gives the path. */
  adminUrl: string | null;
  /** Telegram (brief 0033): the owner's chat with VEGAS and its alerts. null = off (TELEGRAM_BOT_TOKEN unset). */
  telegram: TelegramConfig | null;
  /**
   * Home for the phone's location (M8): OwnTracks regions that mean home, and a circle from HOME_LAT/LON only. Never the
   * weather coordinates (finding 65): rounded for a forecast they can be ~750 m off, outside a 150 m circle.
   */
  home: { lat: number; lon: number; radiusM: number } | null;
  homeRegions: string[];
  /** Names of the door lock's fingerprint ids (brief 0025), from FINGER_NAMES="1:Vanh,2:Mẹ". Private: brain.env, never the repo. */
  fingers: Record<number, string>;
  /** Plant waterers outside (M20, PLANTS_OUTDOOR=balcony/plant,...): their automatic watering pauses when rain is coming. Default none: indoor. */
  plantsOutdoor: string[];
  /** M21 door alarm while nobody is home: `log` (default) only writes what it would have sent, `on` sends it (0026 risk 2: a week of log first). */
  doorAlarm: 'log' | 'on';
  /** Zigbee device book and rules, YAML (M2, brief 0021). null = no Zigbee bridge / no rules. */
  devicesFile: string | null;
  rulesFile: string | null;
  /** The owner's scenes ("chế độ xem phim"), YAML. null = only sleep and focus. */
  scenesFile: string | null;
  /** Brief 0043: the routines and the distractions (infra/pi/pc.yaml); null: the built-in defaults. */
  pcFile: string | null;
  /** Settings that were ignored, with the reason (logged at start). */
  warnings: string[];
}

export interface GithubConfig {
  /** Fine-grained, read-only token (Actions + Metadata). Never logged. */
  token: string;
  /** `owner/repo` */
  repos: string[];
  apiUrl: string;
  intervalMs: number;
}

export interface GoogleConfig {
  /** OAuth client of type "Desktop app" (the owner's own Google Cloud project). The secret is never logged. */
  clientId: string;
  clientSecret: string;
  /** Refresh token written by `npm run google-login` (mode 600). */
  tokenFile: string;
  /** Or the refresh token itself (GOOGLE_REFRESH_TOKEN, in brain.env on the Pi): used instead of the file. */
  refreshToken?: string;
  calendars: string[];
  apiUrl: string;
  tokenUrl: string;
  authUrl: string;
}

export interface SttConfig {
  provider: string;
  baseUrl: string;
  /** Never logged, never sent to the browser. */
  apiKey: string;
  model: string;
  /** USD per hour of audio (Groq lists prices per hour; OpenAI's $0.006/min is $0.36/h). */
  usdPerHour: number;
  /** Minutes of audio a day, never exceeded. */
  maxMinDay: number;
  /** Words VEGA often hears, sent as Whisper's `prompt` so they are spelled right. Empty = none. */
  prompt: string;
  /** ISO-639-1 language of what is said (`vi`): short commands are misheard when Whisper has to guess. Empty = guess. */
  language: string;
}

/** Reading answers aloud with a cloud neural voice (brief 0030); Piper is the fallback. */
export interface TtsConfig {
  /** Azure Speech key: never logged, never sent to the browser. */
  key: string;
  region: string;
  voices: { vi: string; en: string };
  /** USD per million characters (0 on the free F0 tier). */
  usdPerMChars: number;
  /** Characters a day, never exceeded; Piper reads the rest. */
  maxCharsDay: number;
}

/** Azure voices when TTS_VOICE_VI / TTS_VOICE_EN are not set. */
export const TTS_VOICES = { vi: 'vi-VN-HoaiMyNeural', en: 'en-US-AvaMultilingualNeural' };

/** Whisper picks words from its prompt: the room, device and command words of VEGA. */
export const STT_PROMPT = 'Vegas ơi, phòng ngủ mấy độ? Bật đèn phòng khách, tắt quạt. Độ ẩm, CO2. Nhắc tôi 3 giờ chiều. Lịch hôm nay, mail mới. Sao fail? Nghiên cứu, tập trung 25 phút.';

const REPO = /^[\w.-]+\/[\w.-]+$/;
const SAFE_URL = /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/;

function github(env: Env, warnings: string[]): GithubConfig | null {
  const token = env.GITHUB_TOKEN?.trim();
  const list = (env.GITHUB_REPOS ?? '').split(',').map((r) => r.trim()).filter(Boolean);
  if (!token && !list.length) return null;
  const repos = list.filter((r) => REPO.test(r));
  for (const r of list.filter((r) => !REPO.test(r))) warnings.push(`GITHUB_REPOS: "${r}" ignored, expected owner/repo`);
  const apiUrl = (env.GITHUB_API_URL?.trim() || 'https://api.github.com').replace(/\/+$/, '');
  if (!token) return warnings.push('GITHUB_REPOS set but GITHUB_TOKEN missing: CI watching is off'), null;
  if (!repos.length) return warnings.push('GITHUB_TOKEN set but GITHUB_REPOS has no owner/repo: CI watching is off'), null;
  if (!SAFE_URL.test(apiUrl)) return warnings.push('GITHUB_API_URL must be https (or http on localhost): CI watching is off'), null;
  return { token, repos, apiUrl, intervalMs: num(env.GITHUB_POLL_S, 60, 30) * 1000 };
}

function google(env: Env, dbPath: string, warnings: string[]): GoogleConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId && !clientSecret) return null;
  if (!clientId || !clientSecret) return warnings.push('set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET: Google is off'), null;
  const url = (k: string, def: string) => (env[k]?.trim() || def).replace(/\/+$/, '');
  const apiUrl = url('GOOGLE_API_URL', 'https://www.googleapis.com');
  const tokenUrl = url('GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token');
  const authUrl = url('GOOGLE_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth');
  if (![apiUrl, tokenUrl, authUrl].every((u) => SAFE_URL.test(u))) return warnings.push('Google URLs must be https (or http on localhost): Google is off'), null;
  const calendars = (env.GOOGLE_CALENDARS ?? '').split(',').map((c) => c.trim()).filter(Boolean);
  const dir = dbPath === ':memory:' ? '.' : dirname(dbPath);
  const refreshToken = env.GOOGLE_REFRESH_TOKEN?.trim();
  return { clientId, clientSecret, tokenFile: env.GOOGLE_TOKEN_FILE?.trim() || join(dir, 'google-token.json'), ...(refreshToken && { refreshToken }), calendars: calendars.length ? calendars : ['primary'], apiUrl, tokenUrl, authUrl };
}

function consoleToken(env: Env, warnings: string[]): string | null {
  const t = env.CONSOLE_TOKEN?.trim();
  if (!t) return null;
  if (t.length < 16 || t === 'change-me') return warnings.push('CONSOLE_TOKEN must be at least 16 characters (setup.sh makes one): the Console API is off'), null;
  return t;
}

function telegram(env: Env, warnings: string[]): Config['telegram'] {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) return null;
  if (!/^\d{5,12}:[A-Za-z0-9_-]{30,50}$/.test(token)) return warnings.push('TELEGRAM_BOT_TOKEN must be the token @BotFather gave (digits:letters): Telegram is off'), null;
  const id = env.TELEGRAM_CHAT_ID?.trim();
  if (!id) return { token, chatId: null };
  // a private chat's id is the user's id: a positive number (groups are negative, and never accepted)
  if (!/^\d{1,15}$/.test(id)) return warnings.push('TELEGRAM_CHAT_ID must be your own user id (digits): Telegram only listens'), { token, chatId: null };
  return { token, chatId: Number(id) };
}

function home(env: Env, warnings: string[]): Config['home'] {
  const [la, lo] = [env.HOME_LAT, env.HOME_LON];
  if (!la && !lo) return null; // no circle: presence from OwnTracks regions and BLE, or "đây là nhà" sets one
  const lat = Number(la);
  const lon = Number(lo);
  if (!la || !lo || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return warnings.push('HOME_LAT / HOME_LON must be numbers: no home circle for the phone'), null;
  return { lat, lon, radiusM: num(env.HOME_RADIUS_M, 150, 20) };
}

function weather(env: Env, warnings: string[]): Config['weather'] {
  if (!env.WEATHER_LAT && !env.WEATHER_LON) return null;
  const lat = Number(env.WEATHER_LAT);
  const lon = Number(env.WEATHER_LON);
  const apiUrl = (env.WEATHER_API_URL?.trim() || 'https://api.open-meteo.com').replace(/\/+$/, '');
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180) || !env.WEATHER_LAT || !env.WEATHER_LON) return warnings.push('WEATHER_LAT / WEATHER_LON must be numbers: weather is off'), null;
  if (!SAFE_URL.test(apiUrl)) return warnings.push('WEATHER_API_URL must be https (or http on localhost): weather is off'), null;
  return { lat, lon, apiUrl };
}

function tts(env: Env, warnings: string[]): TtsConfig | null {
  const key = env.AZURE_SPEECH_KEY?.trim();
  if (!key) return null;
  const region = env.AZURE_SPEECH_REGION?.trim().toLowerCase() ?? '';
  const usdPerMChars = Number(env.TTS_USD_PER_MCHARS);
  const off = (why: string) => (warnings.push(`AZURE_SPEECH_KEY set but ${why}: answers are read by Piper or the browser`), null);
  // the region becomes part of a host name
  if (!/^[a-z0-9]+$/.test(region)) return off('AZURE_SPEECH_REGION (e.g. southeastasia) is missing');
  if (!env.TTS_USD_PER_MCHARS || !(usdPerMChars >= 0)) return off('TTS_USD_PER_MCHARS (USD per million characters, 0 on F0) is missing');
  return {
    key,
    region,
    voices: { vi: env.TTS_VOICE_VI?.trim() || TTS_VOICES.vi, en: env.TTS_VOICE_EN?.trim() || TTS_VOICES.en },
    usdPerMChars,
    maxCharsDay: num(env.TTS_MAX_CHARS_DAY, 20_000, 1),
  };
}

function stt(env: Env, warnings: string[]): SttConfig | null {
  const apiKey = env.STT_API_KEY?.trim();
  if (!apiKey) return null;
  const provider = env.STT_PROVIDER?.trim().toLowerCase() || 'groq';
  const baseUrl = (env.STT_BASE_URL?.trim() || PRESETS[provider] || '').replace(/\/+$/, '');
  const model = env.STT_MODEL?.trim() || (provider === 'groq' ? 'whisper-large-v3-turbo' : '');
  const usdPerHour = Number(env.STT_USD_PER_HOUR);
  const off = (why: string) => (warnings.push(`STT_API_KEY set but ${why}: voice input uses the browser`), null);
  if (!baseUrl) return off(`STT_PROVIDER=${provider} is unknown and STT_BASE_URL is empty`);
  // every sentence spoken to VEGAS is the owner's data: never to a cloud AI, even Groq (docs/security.md §10f). http is
  // fine there: Tailscale encrypts the way to the PC, as for the Ollama gate
  if (!isHomeUrl(baseUrl)) return off(`STT_BASE_URL ${baseUrl} is not on the owner's machines (localhost, Tailscale 100.x): the voice stays off the cloud`);
  if (!model) return off('STT_MODEL is empty');
  // without a price the daily budget could not count speech
  if (!env.STT_USD_PER_HOUR || !(usdPerHour >= 0)) return off('STT_USD_PER_HOUR (USD per hour of audio) is missing');
  return { provider, baseUrl, apiKey, model, usdPerHour, maxMinDay: num(env.STT_MAX_MIN_DAY, 30, 1), prompt: (env.STT_PROMPT ?? STT_PROMPT).trim(), language: (env.STT_LANGUAGE ?? 'vi').trim().toLowerCase() };
}

/** Base URLs of common OpenAI-compatible providers, so `.env` only needs the key, the model and the prices. */
export const PRESETS: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  mistral: 'https://api.mistral.ai/v1',
  // the brain running on the PC itself (npm run vega); from the Pi, LLM_OLLAMA_BASE_URL is the PC's Tailscale address
  ollama: 'http://localhost:11434/v1',
};

/** Fixed, offline provider for tests, CI and the bench. Its prices are made up so cost accounting is exercised. */
export const MOCK: Provider = { name: 'mock', baseUrl: 'mock://', model: 'mock-1', priceIn: 0.5, priceOut: 1.5 };

type Env = Record<string, string | undefined>;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const num = (v: string | undefined, def: number, min = 0): number => {
  const n = v === undefined || v === '' ? def : Number(v);
  return Number.isFinite(n) && n >= min ? n : def;
};

function providers(env: Env, warnings: string[]): Record<string, Provider> {
  const out: Record<string, Provider> = { mock: { ...MOCK, priceIn: num(env.LLM_MOCK_PRICE_IN, MOCK.priceIn), priceOut: num(env.LLM_MOCK_PRICE_OUT, MOCK.priceOut) } };
  const names = new Set<string>();
  for (const k of Object.keys(env)) {
    const m = /^LLM_([A-Z0-9]+)_(API_KEY|BASE_URL|MODEL)$/.exec(k);
    if (m && m[1] !== 'MOCK') names.add(m[1]!);
  }
  for (const N of names) {
    const name = N.toLowerCase();
    const get = (f: string) => env[`LLM_${N}_${f}`]?.trim() || undefined;
    const baseUrl = get('BASE_URL') ?? PRESETS[name];
    const model = get('MODEL');
    const visionModel = get('VISION_MODEL');
    const priceIn = Number(get('PRICE_IN'));
    const priceOut = Number(get('PRICE_OUT'));
    const apiKey = get('API_KEY');
    const api = get('API') ?? 'chat';
    const maxOut = num(get('MAX_OUTPUT_TOKENS'), 512, 16);
    const reasoning = get('REASONING_EFFORT');
    const numCtx = get('NUM_CTX') === undefined ? undefined : Number(get('NUM_CTX'));
    const skip = (why: string) => warnings.push(`provider ${name} ignored: ${why}`);
    if (!baseUrl) skip(`set LLM_${N}_BASE_URL`);
    // plain http only where nothing crosses the wire unencrypted: this machine, or a Tailscale address (100.64.0.0/10, WireGuard)
    else if (!/^https:\/\//.test(baseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\]|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})(:\d+)?(\/|$)/.test(baseUrl)) skip('base URL must be https (or http on localhost or a Tailscale 100.x address)');
    else if (!model) skip(`set LLM_${N}_MODEL`);
    else if (api !== 'chat' && api !== 'responses') skip(`LLM_${N}_API must be chat or responses`);
    else if (reasoning !== undefined && !['none', 'low', 'medium', 'high'].includes(reasoning)) skip(`LLM_${N}_REASONING_EFFORT must be none, low, medium or high`);
    else if (numCtx !== undefined && (!Number.isInteger(numCtx) || numCtx < 2048 || numCtx > 131072 || api !== 'chat')) skip(`LLM_${N}_NUM_CTX must be a whole number from 2048 to 131072, with the chat API`);
    // without prices the daily budget could not be enforced
    else if (!(priceIn >= 0) || !(priceOut >= 0) || get('PRICE_IN') === undefined || get('PRICE_OUT') === undefined) skip(`set LLM_${N}_PRICE_IN and LLM_${N}_PRICE_OUT (USD per 1M tokens)`);
    else out[name] = { name, baseUrl: baseUrl.replace(/\/+$/, ''), model, priceIn, priceOut, api, maxOut, ...(apiKey && { apiKey }), ...(reasoning && { reasoning: reasoning as Provider['reasoning'] }), ...(numCtx && { numCtx }), ...(visionModel && { visionModel }) };
  }
  return out;
}

function fingers(env: Env, warnings: string[]): Record<number, string> {
  const out: Record<number, string> = {};
  for (const item of (env.FINGER_NAMES ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\d{1,3})\s*:\s*(.{1,30})$/.exec(item);
    if (m && +m[1]! >= 1 && +m[1]! <= 127) out[+m[1]!] = m[2]!.trim();
    else warnings.push(`FINGER_NAMES: "${item}" ignored, expected <1-127>:<name up to 30 characters>`);
  }
  return out;
}

export function loadConfig(env: Env = process.env): Config {
  const warnings: string[] = [];
  const provs = providers(env, warnings);
  const pick = (v: string | undefined, task: string): string | null => {
    const name = v?.trim().toLowerCase();
    if (!name || name === 'none') return null;
    if (provs[name]) return name;
    warnings.push(`LLM_${task.toUpperCase()}=${name}: no such provider, ${task} uses no LLM`);
    return null;
  };
  const router = pick(env.LLM_ROUTER, 'router');
  const chatTask = env.LLM_CHAT ? pick(env.LLM_CHAT, 'chat') : router;
  const searchKey = env.TAVILY_API_KEY?.trim();
  const searchUrl = (env.TAVILY_API_URL?.trim() || 'https://api.tavily.com').replace(/\/+$/, '');
  if (searchKey && !SAFE_URL.test(searchUrl)) warnings.push('TAVILY_API_URL must be https (or http on localhost): research is off');
  const ytKey = env.YOUTUBE_API_KEY?.trim();
  const ytUrl = (env.YOUTUBE_API_URL?.trim() || 'https://www.googleapis.com/youtube/v3').replace(/\/+$/, '');
  if (ytKey && !SAFE_URL.test(ytUrl)) warnings.push('YOUTUBE_API_URL must be https (or http on localhost): songs are found with the web search');
  const dbPath = env.BRAIN_DB || 'brain.db';
  const briefingAt = /^([01]\d|2[0-3]):[0-5]\d$/.test(env.BRIEFING_AT ?? '') ? env.BRIEFING_AT! : '07:00';
  if (env.BRIEFING_AT && briefingAt !== env.BRIEFING_AT) warnings.push(`BRIEFING_AT=${env.BRIEFING_AT}: expected HH:MM, using 07:00`);
  return {
    mqttUrl: env.MQTT_URL || 'mqtt://localhost:1883',
    ...(env.MQTT_USER && { mqttUser: env.MQTT_USER }),
    ...(env.MQTT_PASS && { mqttPass: env.MQTT_PASS }),
    defaultRoom: env.VEGA_ROOM || 'bedroom',
    dbPath,
    budgetUsdDay: num(env.BUDGET_USD_DAY, 0.5),
    taskMaxUsd: num(env.TASK_MAX_USD, 0.02),
    ratePerMin: num(env.RATE_LIMIT_PER_MIN, 10, 1),
    memorySuggest: env.MEMORY_SUGGEST !== '0',
    memoryAuto: env.MEMORY_AUTO !== '0',
    hints: env.HINTS !== '0',
    hintQuietFrom: HHMM.test(env.HINT_QUIET_FROM ?? '') ? env.HINT_QUIET_FROM! : '00:30',
    hintQuietTo: HHMM.test(env.HINT_QUIET_TO ?? '') ? env.HINT_QUIET_TO! : '07:00',
    hintCo2Ppm: Math.min(5000, num(env.HINT_CO2_PPM, 1000, 600)),
    hintBreakMin: Math.min(480, num(env.HINT_BREAK_MIN, 90, 30)),
    diskAlertPct: Math.min(99, num(env.DISK_ALERT_PCT, 90, 50)),
    pcFocus: env.PC_FOCUS === '1',
    pcJournal: env.PC_JOURNAL === '1',
    commit: /^[0-9a-f]{7,40}$/.test(env.VEGA_COMMIT?.trim() ?? '') ? env.VEGA_COMMIT!.trim() : null,
    mood: env.MOOD !== 'off' && env.MOOD !== '0',
    confirmTtlS: num(env.CONFIRM_TTL_S, 30, 5),
    llmTimeoutMs: num(env.LLM_TIMEOUT_MS, 20_000, 1000),
    localAiTimeoutMs: num(env.LLM_LOCAL_TIMEOUT_MS, 30_000, 1000),
    providers: provs,
    tasks: { router, chat: chatTask, research: env.LLM_RESEARCH ? pick(env.LLM_RESEARCH, 'research') : chatTask, vision: pick(env.LLM_VISION, 'vision') },
    localAi: pick(env.LLM_LOCAL, 'local'),
    search: searchKey && SAFE_URL.test(searchUrl) ? { apiKey: searchKey, apiUrl: searchUrl, maxMonth: num(env.SEARCH_MAX_MONTH, 900, 1) } : null,
    youtube: ytKey && SAFE_URL.test(ytUrl) ? { apiKey: ytKey, apiUrl: ytUrl } : null,
    research: { maxUsd: num(env.RESEARCH_MAX_USD, 0.01), maxOut: num(env.RESEARCH_MAX_OUTPUT_TOKENS, 800, 100) },
    github: github(env, warnings),
    piStats: env.PI_STATS === '1',
    google: google(env, dbPath, warnings),
    weather: weather(env, warnings),
    briefingAt,
    lang: env.VEGA_LANG?.trim().toLowerCase() === 'en' ? 'en' : 'vi',
    stt: stt(env, warnings),
    tts: tts(env, warnings),
    // operator-set, inside the Docker network on the Pi (http://vega-voice:5002): no https check
    piperUrl: env.VOICE_TTS_URL?.trim().replace(/\/+$/, '') || null,
    camera: {
      device: env.CAMERA_DEVICE?.trim() || '/dev/video0',
      url: (env.VISION_URL?.trim() || 'http://127.0.0.1:8092').replace(/\/+$/, ''),
      sim: env.CAMERA?.trim().toLowerCase() === 'sim',
      maxDay: num(env.VISION_MAX_DAY, 50, 1),
      // M21: the camera sees the front door, so an alarm push carries its photo
      seesDoor: env.CAMERA_SEES_DOOR === '1',
    },
    voiceHttp: env.VOICE_PORT ? { host: env.VOICE_HOST?.trim() || '127.0.0.1', port: num(env.VOICE_PORT, 8091) } : null,
    health: { on: env.HEALTH_WATCH === '1', backupMaxH: num(env.BACKUP_ALERT_H, 36, 1) },
    consoleToken: consoleToken(env, warnings),
    adminUrl: /^https?:\/\/\S+$/.test(env.ADMIN_URL?.trim() ?? '') ? env.ADMIN_URL!.trim() : null,
    telegram: telegram(env, warnings),
    home: home(env, warnings),
    fingers: fingers(env, warnings),
    doorAlarm: env.DOOR_ALARM?.trim().toLowerCase() === 'on' ? 'on' : 'log',
    plantsOutdoor: (env.PLANTS_OUTDOOR ?? '').split(',').map((x) => x.trim()).filter((x) => /^[a-z0-9_-]+\/[a-z0-9_-]+$/.test(x)),
    homeRegions: (env.HOME_REGIONS ?? 'Nhà,Home').split(',').map((r) => r.trim()).filter(Boolean),
    devicesFile: env.DEVICES_FILE?.trim() || null,
    rulesFile: env.RULES_FILE?.trim() || null,
    scenesFile: env.SCENES_FILE?.trim() || null,
    pcFile: env.PC_FILE?.trim() || null,
    warnings,
  };
}

/** Settings left at a default that silently turns something off: logged at start and listed by `/status`. */
export const offNotes = (c: Config): string[] =>
  [!c.telegram?.chatId && 'no Telegram (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not set)', !c.search && 'no web search (TAVILY_API_KEY not set)', c.doorAlarm === 'log' && 'door alarm only logged (DOOR_ALARM=log)'].filter((s): s is string => !!s);
