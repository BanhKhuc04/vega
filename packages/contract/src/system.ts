import { z } from 'zod';
import { LEVELS } from './scene';
import { PAYLOAD_VERSION } from './version';

const v = z.literal(PAYLOAD_VERSION);
const ts = z.iso.datetime({ offset: true });
const num = z.number().finite();

const ci = z.object({
  v,
  type: z.literal('ci'),
  repo: z.string().min(1).max(80),
  failed: z.number().int().min(0).max(999),
  ts: ts.optional(),
});
const nextEvent = z.object({
  v,
  type: z.literal('next_event'),
  title: z.string().min(1).max(80),
  detail: z.string().max(80).optional(),
  at: ts,
});
const co2Series = z.object({
  v,
  type: z.literal('co2_series'),
  room: z.string().min(1).max(40),
  values: z.array(num.min(0).max(100_000)).min(1).max(96),
  threshold_ppm: num.positive().optional(),
  max_ppm: num.positive().optional(),
});
/** A source the answer cites as [n] (M6): https only, so a display can link it safely. */
export const sourceRef = z.object({
  n: z.number().int().min(1).max(99),
  title: z.string().min(1).max(120),
  url: z.string().max(500).regex(/^https:\/\/\S+$/),
  /** v33: the page's picture, fetched and checked by the brain and served by the Pi. Never an address outside. */
  image: z.string().regex(/^\/show\/[\w-]{8,64}$/).optional(),
});
export type SourceRef = z.infer<typeof sourceRef>;

/** One part of an answer that is shown while it is read (v33, brief 0050): `say` is read while the card of source `n` stands large. */
export const showPart = z.object({ n: z.number().int().min(1).max(99), say: z.string().regex(/^\S(?:.*\S)?$/).max(300) });
export type ShowPart = z.infer<typeof showPart>;

const commandResult = z.object({
  v,
  type: z.literal('command_result'),
  id: z.string().min(1).max(64),
  result: z.string().max(2000),
  /** What to read aloud when it differs from `result` (a research summary without the citations). */
  speak: z.string().min(1).max(300).optional(),
  sources: z.array(sourceRef).min(1).max(8).optional(),
  /** The answer was written by the AI on the owner's PC (v10, M15): the header shows LOCAL AI. */
  local_ai: z.literal(true).optional(),
  /** v33: the answer in parts, each with the source it speaks of (its card), for the PC to show while it reads. Only for a
   * public question. `speak` is the parts joined with a space, so a PC that does not know `show` reads the same words. */
  show: z.array(showPart).min(1).max(4).optional(),
  /** v36: a `follow` sentence that was said to someone else. `result` is empty: nothing is read or shown, and the voice agent stops listening. */
  ignored: z.literal(true).optional(),
}).refine((r) => !r.show || r.speak === r.show.map((p) => p.say).join(' '), { path: ['show'], message: 'speak is not the parts joined with a space' })
  .refine((r) => !r.show || new Set(r.show.map((p) => p.n)).size === r.show.length && r.show.every((p) => r.sources?.some((s) => s.n === p.n)), { path: ['show'], message: 'each part needs a source of its own' });

/** AI spending of the brain on one local day, from its cost ledger (published after every LLM call). */
const llmUsage = z.object({
  v,
  type: z.literal('llm_usage'),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  spent_usd: num.min(0),
  budget_usd: num.min(0),
  calls: z.number().int().min(0),
  tokens_in: z.number().int().min(0),
  tokens_out: z.number().int().min(0),
});

/** Something the brain says on its own (a reminder, the morning briefing): shown in the chat and read aloud. Not retained. */
const announce = z.object({
  v,
  type: z.literal('announce'),
  text: z.string().min(1).max(300),
  /** v30: `high` = urgent, as the `alert` scene that comes with it. */
  level: z.enum(LEVELS).optional(),
  ts,
});

export const MOODS = ['calm', 'happy', 'worried', 'missing'] as const;
export type MoodName = (typeof MOODS)[number];

/** VEGAS's simulated mood (v15, M26, retained): rules, not a feeling. valence sad -1 .. 1 glad, arousal calm 0 .. 1 urgent. */
const mood = z.object({
  v,
  type: z.literal('mood'),
  mood: z.enum(MOODS),
  valence: num.min(-1).max(1),
  arousal: num.min(0).max(1),
  reason: z.string().max(120),
  ts,
});

/**
 * What is wrong with the Pi right now (v27, retained, from the brain's health watch): the mini screen keeps a red chip on
 * while the list is not empty, so a problem left for days stays in sight (stability review P0 #3). Empty = all clear.
 */
const health = z.object({
  v,
  type: z.literal('health'),
  problems: z.array(z.object({ key: z.string().regex(/^[a-z0-9-]{1,60}$/), title: z.string().min(1).max(60) })).max(20),
  ts,
});

export const SKIES = ['clear', 'cloudy', 'fog', 'rain', 'snow', 'storm'] as const;
export type Sky = (typeof SKIES)[number];

/** The weather outside now and today's range (v37, retained, from the brain's forecast): a face of the mini screen's idle clock. */
const weather = z.object({
  v,
  type: z.literal('weather'),
  sky: z.enum(SKIES),
  temp_c: num.min(-60).max(60),
  min_c: num.min(-60).max(60),
  max_c: num.min(-60).max(60),
  rain_pct: num.min(0).max(100),
  ts,
});

/** `vega/system/events`: one topic, discriminated by `type`. */
export const systemEvent = z.discriminatedUnion('type', [ci, nextEvent, co2Series, commandResult, llmUsage, announce, mood, health, weather]);

/** Local calendar day `YYYY-MM-DD` (the brain's budget day; the display compares against it). */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export type SystemEvent = z.infer<typeof systemEvent>;

/** `vega/system/command`: published by the UI. */
/** `via: "voice"` (v5): spoken to the voice agent (pc-agent), which reads the answer aloud itself; screens show it, quietly. */
/** `speaker` (v12): the agent's check of the voice (M12). `unknown` may only ask read-only things; the brain enforces it. */
/** `follow` (v36): said without the wake word, right after an answer or over it, so it may be meant for someone else. */
/** `replaces` (v36): the id of the command before, whose answer the owner did not wait for: dropped, unless it has begun to do something. */
export const systemCommand = z.object({ v, id: z.string().min(1).max(64), text: z.string().min(1).max(500), ts, via: z.enum(['voice']).optional(), speaker: z.enum(['owner', 'unknown']).optional(), follow: z.literal(true).optional(), replaces: z.string().min(1).max(64).optional() });
export type SystemCommand = z.infer<typeof systemCommand>;

/** What the voice agent listens for besides the wake word (M13, brief 0023). */
export const SOUND_EVENTS = ['smoke_alarm', 'doorbell', 'knock', 'glass_break', 'water_running', 'car_horn'] as const;
export type SoundName = (typeof SOUND_EVENTS)[number];
/** `vega/system/sound` (v12, not retained): pc-agent heard one of SOUND_EVENTS. Only the name leaves the mic, never audio. */
export const soundEvent = z.object({ v, ts, event: z.enum(SOUND_EVENTS), score: num.min(0).max(1) });
export type SoundEvent = z.infer<typeof soundEvent>;
/** `vega/system/ear` (v12, retained, from the brain): whether pc-agent listens for sound events. */
export const earMode = z.object({ v, ts, events: z.boolean() });
export type EarMode = z.infer<typeof earMode>;

/** `vega/system/pi`: stats of the Raspberry Pi, published by the brain or a tiny agent. */
export const piStats = z.object({
  v,
  ts: ts.optional(),
  cpu_pct: num.min(0).max(100).optional(),
  temp_c: num.min(-50).max(150).optional(),
  mem_pct: num.min(0).max(100).optional(),
  uptime_s: num.min(0).optional(),
});
export type PiStats = z.infer<typeof piStats>;

/**
 * `vega/system/health` (v8, retained): every container of the Pi stack, once a minute from infra/pi/health.sh. v29, both
 * optional: `version` (the commit its image was built from, or the image's tag) and `started` (when it last started).
 */
export const HEALTH_STATES = ['healthy', 'unhealthy', 'starting', 'none'] as const;
export const systemHealth = z.object({
  v,
  ts,
  services: z
    .array(
      z.object({
        name: z.string().min(1).max(40),
        state: z.string().min(1).max(20),
        health: z.enum(HEALTH_STATES),
        restarts: z.number().int().min(0).max(1_000_000),
        version: z.string().min(1).max(40).optional(),
        started: ts.optional(),
      }),
    )
    .max(20),
});
export type SystemHealth = z.infer<typeof systemHealth>;

/** `vega/system/backup` (v8, retained): the last run of infra/pi/backup.sh. `offsite`: a copy also left the Pi. */
export const backupState = z.object({
  v,
  ts,
  ok: z.boolean(),
  bytes: z.number().int().min(0).optional(),
  offsite: z.boolean(),
  error: z.string().max(200).optional(),
});
export type BackupState = z.infer<typeof backupState>;

/** `vega/system/presence` (v8, retained): the owner is home or away, from the phone's location (brief 0013 B12). */
export const presenceState = z.object({ v, ts, state: z.enum(['home', 'away']) });
export type PresenceState = z.infer<typeof presenceState>;

/**
 * `vega/system/watch` (v9, retained): heartbeat of the Pi 3 watchdog, every minute (brief 0014 P4). v20 (brief 0035 T1):
 * the Pi 3's own health, each optional: `throttled` is `vcgencmd get_throttled` as a number (bit 0 under-voltage now,
 * bit 16 under-voltage since boot), `temp_c` the SoC temperature, `mem_pct` the memory in use.
 */
export const watchBeat = z.object({
  v,
  ts,
  throttled: z.number().int().min(0).max(0xfffff).optional(),
  temp_c: z.number().min(-40).max(150).optional(),
  mem_pct: z.number().min(0).max(100).optional(),
});
export type WatchBeat = z.infer<typeof watchBeat>;

/** `vega/system/pc_power` (v11, not retained): the brain asks pc-agent to lock, sleep or shut down the PC, after the owner confirmed (M14). */
export const PC_ACTIONS = ['lock', 'sleep', 'shutdown'] as const;
export type PcAction = (typeof PC_ACTIONS)[number];
export const pcPower = z.object({ v, ts, action: z.enum(PC_ACTIONS) });
export type PcPower = z.infer<typeof pcPower>;

/**
 * `vega/system/pc_open` (v16, not retained, brief 0031): the brain asks pc-agent to open an app of a fixed list (a name,
 * never a path), an https page in the default browser, or press a media key. Exactly one of the three. v17: an optional
 * `id` the answer on `vega/system/pc_open/result` carries back. v33: a page may wait for VEGAS to finish reading the answer
 * to the command `after` (at most 15 s); a PC that is not answering that command opens it at once.
 */
export const PC_APPS = ['chrome', 'edge', 'firefox', 'spotify', 'vscode', 'notepad', 'calculator', 'explorer', 'settings', 'terminal', 'word', 'excel', 'zalo', 'discord', 'steam'] as const;
export type PcApp = (typeof PC_APPS)[number];
export const MEDIA_KEYS = ['play_pause', 'next', 'prev', 'vol_up', 'vol_down', 'mute', 'stop'] as const;
export type MediaKey = (typeof MEDIA_KEYS)[number];
/** https only, no user or password in it (they could make "https://youtube.com@evil.com" read like YouTube), no whitespace or
 * control characters (pc-agent refuses them; the brain sends `new URL(x).href`, which encodes them). */
export const httpsUrl = z.string().max(500).refine((s) => {
  if (/[\s\p{Cc}]/u.test(s)) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.');
  } catch {
    return false;
  }
}, 'https URL without credentials');
const orderId = z.string().regex(/^[\w.-]{1,64}$/).optional();
/** v23: the name of an installed program, as its Start Menu shortcut reads. pc-agent only looks it up among those shortcuts,
 * never as a path or a command: no slash, colon, quote or other punctuation a path or shell would need. At least 2 characters
 * (the brain sends at least 3): pc-agent matches the whole name, or a prefix of 3 or more that matches one shortcut only. */
export const START_NAME = /^[\p{L}\p{N} ._+&'-]{2,60}$/u;
export const pcOpen = z.union([
  z.object({ v, ts, id: orderId, app: z.enum(PC_APPS) }).strict(),
  z.object({ v, ts, id: orderId, url: httpsUrl, after: orderId }).strict(),
  z.object({ v, ts, id: orderId, key: z.enum(MEDIA_KEYS) }).strict(),
  z.object({ v, ts, id: orderId, start: z.string().regex(START_NAME) }).strict(),
  // v28: words of a document's name, as the owner said them; pc-agent only compares them with the names in a few folders
  z.object({ v, ts, id: orderId, file: z.string().regex(START_NAME) }).strict(),
]);
export type PcOpen = z.infer<typeof pcOpen>;
/**
 * `vega/system/pc_open/result` (v17, not retained): pc-agent on Windows answers an order that carried an `id`. `error` is a
 * fixed word, never text from the PC, so nothing the PC says reaches the owner or a model as is. `not_found` (v28): no
 * document of that name, or none pc-agent may open. `stopped` (v33): the owner stopped VEGAS before an order with `after` was
 * opened; nothing more is said about it.
 */
export const PC_OPEN_ERRORS = ['not_installed', 'not_found', 'updating', 'stopped', 'failed', 'stale', 'invalid'] as const;
export type PcOpenError = (typeof PC_OPEN_ERRORS)[number];
export const pcOpenResult = z.object({ v, ts, id: z.string().regex(/^[\w.-]{1,64}$/), ok: z.boolean(), error: z.enum(PC_OPEN_ERRORS).optional() }).strict();
export type PcOpenResult = z.infer<typeof pcOpenResult>;

/**
 * `vega/system/pc_query` (v23, not retained, QoS 1): the brain asks pc-agent about the PC. pc-agent on Windows alone answers,
 * and drops an order older than 30 s.
 */
export const PC_QUERIES = ['disks', 'apps', 'window', 'screen', 'system', 'space', 'look'] as const;
export type PcQueryWhat = (typeof PC_QUERIES)[number];
export const pcQuery = z.object({ v, ts, id: z.string().regex(/^[\w.-]{1,64}$/), what: z.enum(PC_QUERIES) }).strict();
export type PcQuery = z.infer<typeof pcQuery>;
const pct = num.min(0).max(100);
const appName = z.string().max(60);
/** v26: a point or a length on the picture of a window, 0–1000 of its width or height (0,0 its top left) */
const unit = z.number().int().min(0).max(1000);
/** v26: a rectangle `[x, y, w, h]` on the window's picture, in `unit` */
export const screenBox = z.tuple([unit, unit, unit, unit]);
const pcData = {
  disks: z
    .array(
      z
        .object({
          drive: z.string().regex(/^[A-Z]:$/),
          label: z.string().max(40),
          kind: z.enum(['fixed', 'removable', 'network']),
          total_gb: num.min(0),
          free_gb: num.min(0),
          health: z.enum(['ok', 'warning', 'bad', 'unknown']).optional(),
        })
        .strict(),
    )
    .max(26),
  /** apps with a window on screen, most memory first */
  apps: z.array(z.object({ name: appName, mem_mb: num.min(0) }).strict()).max(30),
  /** the window in front */
  window: z.object({ app: appName, title: z.string().max(200) }).strict(),
  /** text read from the window in front by OCR on the PC: the picture never leaves the PC */
  screen: z.object({ app: appName, title: z.string().max(200), text: z.string().max(3000) }).strict(),
  system: z.object({ cpu_pct: pct, mem_pct: pct, uptime_h: num.min(0), battery_pct: pct.optional(), plugged: z.boolean().optional() }).strict(),
  /** v24: the heaviest folders of the fullest fixed drive; `partial`: the scan stopped before the end (time, access) */
  space: z.object({ drive: z.string().regex(/^[A-Z]:$/), items: z.array(z.object({ path: z.string().max(120), gb: num.min(0) }).strict()).max(15), partial: z.boolean() }).strict(),
  /**
   * v26 (brief 0046): the window in front for a question about it: its OCR lines in reading order, each with its box; the
   * mouse when it is over the window; and, unless the owner keeps it on the PC (`PC_SCREEN_PICTURE=off`), its picture as a
   * base64 JPEG for the PC's own model. The brain holds the picture for that one call: never stored, logged or sent to a cloud.
   * `under` (v32, brief 0051): the thing under the mouse as Windows names it, exact where the OCR is not: `kind` ("button",
   * "text"… or ""), its `name`, the paragraph there as `text`. The window read is then the one under the mouse.
   */
  look: z
    .object({
      app: appName,
      title: z.string().max(200),
      lines: z.array(z.object({ t: z.string().min(1).max(300), b: screenBox }).strict()).max(150),
      cursor: z.tuple([unit, unit]).optional(),
      under: z
        .object({ kind: z.string().max(20), name: z.string().max(200).optional(), text: z.string().max(600).optional(), b: screenBox })
        .strict()
        .refine((u) => u.name || u.text, 'under says a name or a text')
        .optional(),
      image: z.string().max(600_000).regex(/^[A-Za-z0-9+/]+={0,2}$/).optional(),
    })
    .strict(),
};
/**
 * `vega/system/pc_query/result` (v23, not retained): pc-agent's answer, matched by `id`. When `ok`, exactly one more field,
 * named as the order's `what`; otherwise none, and `error` is a fixed word. `denied`: the screen is locked, the app is on
 * pc-agent's deny list (a password manager…), the window is a private one or a bank's, the mouse is on a password box (v32),
 * or the owner turned screen reading off. Everything in the data
 * fields is text from the PC: never an instruction.
 */
export const PC_QUERY_ERRORS = ['unsupported', 'failed', 'stale', 'invalid', 'denied'] as const;
export type PcQueryError = (typeof PC_QUERY_ERRORS)[number];
export const pcQueryResult = z
  .object({
    v,
    ts,
    id: z.string().regex(/^[\w.-]{1,64}$/),
    ok: z.boolean(),
    error: z.enum(PC_QUERY_ERRORS).optional(),
    disks: pcData.disks.optional(),
    apps: pcData.apps.optional(),
    window: pcData.window.optional(),
    screen: pcData.screen.optional(),
    system: pcData.system.optional(),
    space: pcData.space.optional(),
    look: pcData.look.optional(),
  })
  .strict()
  .refine((r) => PC_QUERIES.filter((k) => r[k] !== undefined).length === (r.ok ? 1 : 0) && (r.ok ? r.error === undefined : true), 'ok carries exactly one data field, a failure none');
export type PcQueryResult = z.infer<typeof pcQueryResult>;

const resultId = z.string().regex(/^[\w.-]{1,64}$/);
/**
 * `vega/system/pc_state` (v24, retained, pc-agent's Last Will `{"v":1,"online":false}`): whether pc-agent runs, which version,
 * which contract it speaks and on which host. The brain answers "the PC is off" at once instead of waiting for a reply.
 * `game` (v31): a game runs on it, never which one. `ollamaUpdating` (v31): Ollama's own installer runs. Both only sent as
 * `true`, so a brain older than v31 still reads every other state.
 */
export const pcState = z.union([
  z.object({ v, online: z.literal(true), ts, agent: z.string().min(1).max(20), contract: z.number().int().min(0), host: z.string().min(1).max(40), game: z.literal(true).optional(), ollamaUpdating: z.literal(true).optional() }).strict(),
  z.object({ v, online: z.literal(false) }).strict(),
]);
export type PcState = z.infer<typeof pcState>;
/**
 * `vega/system/pc_close` (v24, not retained): close a running program by its name (as START_NAME), only after the owner
 * pressed Confirm, never from Telegram. Its answer on `vega/system/pc_close/result`, a fixed error word. A program of
 * PC_APPS goes as its key (`edge`, `vscode`): pc-agent turns it into the exe from its app table; any other name as said.
 */
export const pcClose = z.object({ v, ts, id: resultId, app: z.string().regex(START_NAME) }).strict();
export type PcClose = z.infer<typeof pcClose>;
export const PC_CLOSE_ERRORS = ['not_running', 'denied', 'failed', 'stale', 'invalid'] as const;
export type PcCloseError = (typeof PC_CLOSE_ERRORS)[number];
export const pcCloseResult = z.object({ v, ts, id: resultId, ok: z.boolean(), error: z.enum(PC_CLOSE_ERRORS).optional() }).strict();
export type PcCloseResult = z.infer<typeof pcCloseResult>;
/** `vega/system/pc_volume` (v24, not retained): the PC's master volume 0–100, or mute on/off. Answer on `pc_volume/result`. */
export const pcVolume = z.union([
  z.object({ v, ts, id: resultId, level: z.number().int().min(0).max(100) }).strict(),
  z.object({ v, ts, id: resultId, mute: z.boolean() }).strict(),
]);
export type PcVolume = z.infer<typeof pcVolume>;
export const PC_VOLUME_ERRORS = ['failed', 'stale', 'invalid'] as const;
export type PcVolumeError = (typeof PC_VOLUME_ERRORS)[number];
export const pcVolumeResult = z.object({ v, ts, id: resultId, ok: z.boolean(), error: z.enum(PC_VOLUME_ERRORS).optional() }).strict();
export type PcVolumeResult = z.infer<typeof pcVolumeResult>;
/**
 * `vega/system/pc_draw` (v26, not retained, QoS 1, brief 0046): shapes pc-agent draws for a few seconds over the window it
 * read for the `look` of this `id` (wherever that window is now), on a click-through layer. `label` is drawn as text only.
 * An unknown or old `id` (over 2 min) is dropped. No answer.
 */
export const DRAW_SHAPES = ['box', 'circle', 'arrow', 'highlight'] as const;
export type DrawShape = (typeof DRAW_SHAPES)[number];
export const DRAW_TEXT_MAX = 900; // a paragraph of about 600 characters, translated
/**
 * v34 (brief 0053): `spot` darkens the window but for these places; `text` covers a place with other words, a translation. `text`
 * shapes sent for the same `id` add to those already there (a page is translated a paragraph at a time), and one with the same `b`
 * takes the place of the one before; any other drawing replaces. `more: true`: this place is still being translated, `label` is the
 * beginning so far, or nothing yet; without `more` it is finished, and without a `label` too the words there stay as they are.
 */
export const pcDraw = z
  .object({
    v,
    ts,
    id: resultId,
    shapes: z.union([
      z.array(z.object({ kind: z.enum([...DRAW_SHAPES, 'spot']), b: screenBox, label: z.string().min(1).max(40).optional() }).strict()).min(1).max(5),
      z.array(z.object({ kind: z.literal('text'), b: screenBox, label: z.string().min(1).max(DRAW_TEXT_MAX).optional(), more: z.literal(true).optional() }).strict()).min(1).max(40),
    ]),
  })
  .strict();
export type PcDraw = z.infer<typeof pcDraw>;
/**
 * `vega/system/pc_panel` (v34, not retained, QoS 1, brief 0053): one panel pc-agent shows over the programs, by the orb. It may
 * hold the owner's own data, so it has a topic of its own that only pc-agent reads. Every string is shown as text only.
 * `timers` is the whole set each time (empty: none left) and stays until then; the others go by themselves. No answer: a
 * button of a panel sends the sentence the owner would say.
 */
const panelText = z.string().min(1).max(200);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const panelDay = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
const minute = z.number().int().min(0).max(1440); // of the day
const panelWeather = z.object({
  now: num, min: num, max: num, code: z.number().int().min(0).max(99), // code: WMO's
  rain: z.array(z.object({ at: clock, pct }).strict()).max(12).optional(),
}).strict();
export const PANEL_ITEMS = ['class', 'event', 'deadline', 'reminder', 'task'] as const;
export const PANEL_LEVELS = ['ok', 'warn', 'bad'] as const;
export const pcPanelBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('day'), title: panelText, items: z.array(z.object({ what: z.enum(PANEL_ITEMS), text: panelText, at: clock.optional() }).strict()).max(8), weather: panelWeather.optional() }).strict(),
  z.object({ kind: z.literal('weather'), title: panelText, weather: panelWeather }).strict(),
  z.object({ kind: z.literal('timers'), items: z.array(z.object({ id: z.number().int().min(1), text: panelText, start: ts, end: ts }).strict()).max(3) }).strict(),
  z.object({ kind: z.literal('remind'), id: z.number().int().min(1), text: panelText, at: clock }).strict(),
  z.object({ kind: z.literal('gauges'), title: panelText, items: z.array(z.object({ label: z.string().min(1).max(24), value: num, unit: z.string().max(8), pct: pct.optional(), level: z.enum(PANEL_LEVELS) }).strict()).min(1).max(8) }).strict(),
  z.object({ kind: z.literal('list'), title: panelText, items: z.array(z.object({ text: panelText, done: z.boolean() }).strict()).max(12) }).strict(),
  // from here on v38
  z.object({ kind: z.literal('week'), title: panelText, days: z.array(z.object({ day: panelDay, items: z.array(z.object({ start: minute, end: minute, text: panelText, room: panelText.optional(), off: z.literal(true).optional() }).strict().refine((c) => c.start < c.end)).max(8) }).strict()).length(7) }).strict(),
  z.object({ kind: z.literal('due'), title: panelText, items: z.array(z.object({ text: panelText, day: panelDay }).strict()).min(1).max(8) }).strict(),
  z.object({ kind: z.literal('spend'), title: panelText, items: z.array(z.object({ text: panelText, vnd: z.number().int().min(1) }).strict()).min(1).max(8) }).strict(),
  z.object({ kind: z.literal('rows'), title: panelText, items: z.array(z.object({ text: panelText, note: panelText.optional(), at: z.string().min(1).max(20).optional() }).strict()).min(1).max(12) }).strict(),
  z.object({ kind: z.literal('fact'), title: panelText, value: z.string().min(1).max(40), note: panelText.optional() }).strict(),
]);
export type PcPanelBody = z.infer<typeof pcPanelBody>;
/** One sentence VEGAS says about the panel, and what lights up on it meanwhile: `items` by their index, the weather, its rain hours. */
export const panelPart = z.object({ say: z.string().regex(/^\S(?:.*\S)?$/).max(300), lit: z.array(z.union([z.number().int().min(0).max(11), z.enum(['weather', 'rain'])])).min(1).max(8).optional() }).strict();
export type PanelPart = z.infer<typeof panelPart>;
/** `parts`: only when the answer to command `id` is read on the PC. Joined with a space they are the `speak` of its `command_result`, which has the whole answer in `result`. */
export const pcPanel = z
  .object({ v, ts, id: resultId, panel: pcPanelBody, parts: z.array(panelPart).min(1).max(2).optional() })
  .strict()
  .refine(({ panel: p, parts }) => {
    const weather = 'weather' in p ? p.weather : undefined;
    return !parts || parts.every((x) => (x.lit ?? []).every((l) => (l === 'weather' ? !!weather : l === 'rain' ? !!weather?.rain?.length : 'items' in p && l < p.items.length)));
  }, { path: ['parts'], message: 'lights something the panel does not have' });
export type PcPanel = z.infer<typeof pcPanel>;
/**
 * `vega/system/pc_summary` (v25, retained, the brain alone writes it): the PC in a few words for the screens (the mini
 * screen): online, its host, the fullest fixed drive, whether Focus is on. Never a window title or an app name: a retained
 * message stays on the broker's disk and reaches every screen that connects later.
 */
export const pcSummary = z
  .object({
    v,
    ts,
    online: z.boolean(),
    host: z.string().min(1).max(40).optional(),
    disk: z.object({ drive: z.string().regex(/^[A-Z]:$/), freeGb: num.min(0), usedPct: pct }).strict().optional(),
    focus: z.boolean().optional(),
  })
  .strict();
export type PcSummary = z.infer<typeof pcSummary>;

/**
 * Brief 0034 O1–O3 (v19). `vega/system/ops`: the brain asks infra/pi/ops.sh to restart one container, only after the owner
 * confirmed on the admin page. ops.sh matches the exact JSON the brain writes (keys in this order), so keep the order.
 */
export const OPS_SERVICES = ['vega-brain', 'vega-voice', 'vega-vision', 'vega-ui', 'mosquitto'] as const;
export type OpsService = (typeof OPS_SERVICES)[number];
const opsId = z.string().regex(/^[\w.-]{1,64}$/);
export const opsOrder = z.object({ v, ts, id: opsId, action: z.literal('restart'), service: z.enum(OPS_SERVICES) }).strict();
export type OpsOrder = z.infer<typeof opsOrder>;
/** `vega/system/ops/result`: done, or a fixed word why not. */
export const OPS_ERRORS = ['unknown_service', 'stale', 'too_soon', 'failed'] as const;
export const opsResult = z.object({ v, ts, id: opsId, ok: z.boolean(), error: z.enum(OPS_ERRORS).optional() }).strict();
export type OpsResult = z.infer<typeof opsResult>;
/** `vega/system/ops/state` (retained): ops.sh is running and restarts these, or it stopped (its Last Will). */
export const opsState = z.object({ v, online: z.boolean(), services: z.array(z.enum(OPS_SERVICES)).optional() }).strict();
export type OpsState = z.infer<typeof opsState>;

/** A location from OwnTracks (`owntracks/<user>/<device>`, `_type: location`): only the fields VEGA reads. */
export const owntracksLocation = z.object({
  _type: z.literal('location'),
  lat: num.min(-90).max(90),
  lon: num.min(-180).max(180),
  acc: num.min(0).max(100_000).optional(),
  tst: z.number().int().positive(),
  inregions: z.array(z.string().max(60)).max(20).optional(),
});
export type OwntracksLocation = z.infer<typeof owntracksLocation>;

/** `vega/system/net`: round-trip latency from the Pi to the broker. */
export const netStats = z.object({ v, ts: ts.optional(), latency_ms: num.min(0).max(60_000) });
export type NetStats = z.infer<typeof netStats>;
