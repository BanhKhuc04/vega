import { copyFileSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { localDay } from '@vega/contract';
import { MemoryFirst } from './disk';
import type { Sql, Unsaved } from './disk';
import { nextRepeat } from './remind';

/** M27: object sightings are kept this long. */
export const SEEN_MS = 7 * 86_400_000;

/** Local calendar day, `YYYY-MM-DD` (the daily budget resets at local midnight; set TZ in the container). */
export const dayOf = localDay;

/**
 * Copies of a corrupt database the brain moved aside at start (finding 53), newest first. Read from the disk, not kept
 * in memory: main.ts opens a Store of its own before the service's, and a restart must not forget them. A restore
 * (setup.sh --restore) renames them, which ends the health problem and lets backups run again.
 */
export function corruptCopies(path: string): string[] {
  if (path === ':memory:') return [];
  const pre = `${basename(path)}.corrupt-`;
  try {
    return readdirSync(dirname(path))
      .filter((f) => f.startsWith(pre) && !/-(?:wal|shm)$/.test(f))
      .sort()
      .reverse()
      .map((f) => join(dirname(path), f));
  } catch {
    return [];
  }
}

const SQLITE_CORRUPT = 11;
const SQLITE_NOTADB = 26;

export interface CommandRow {
  id: string;
  ts: number;
  text: string;
  origin: string;
  path: string;
  answer: string;
  tools: string[];
  llmCalls: number;
  /** From the command arriving to its answer, ms (brief 0035 T4); null for rows logged before it was measured. */
  ms?: number | null;
  /** Who spoke (security review L4): `owner` or `unknown` from pc-agent's voice check, `unchecked` for a voice with no check set
   * up, null for a typed command (the screen, the admin page, Telegram) and rows from before it was kept. */
  speaker?: 'owner' | 'unknown' | 'unchecked' | null;
}
export interface Reminder {
  id: number;
  at: number;
  text: string;
  /** 1: every day; moved to its next time when it fires, like `repeat`. */
  daily?: number;
  /** Weekdays or days of the month (remind.ts `nextRepeat`); null: `daily` says it all. */
  repeat?: string | null;
}
/** A countdown ("hẹn giờ 10 phút"): a reminder that also runs as a ring on the PC (brief 0053), from `created` to `at`. */
export interface TimerRow {
  id: number;
  at: number;
  text: string;
  created: number;
}
/** The phone's latest position (M8, OwnTracks). Only the latest is kept: no history. */
export type ListName = 'shop' | 'todo';
export interface ListItem {
  id: number;
  text: string;
}
/** Brief 0047: one weekly class; start and end are minutes of the day, `periods` the "tiết" as said ("1-3"). */
export interface ClassRow {
  id: number;
  weekday: number;
  start: number;
  end: number;
  periods: string | null;
  subject: string;
  room: string | null;
  /** The Mondays (`YYYY-MM-DD`) of the weeks it runs in, soonest first; left out: every week. */
  weeks?: string[];
}
/** Two classes at the same weekday and start in a week of both: only one of them can be stored. */
export const clash = (a: Omit<ClassRow, 'id'>, b: Omit<ClassRow, 'id'>): boolean => a.weekday === b.weekday && a.start === b.start && (!a.weeks || !b.weeks || a.weeks.some((w) => b.weeks!.includes(w)));
/** One class on one day (`YYYY-MM-DD`): cancelled, or at another time or in another room; `id` is the class. */
export interface ClassChange extends Pick<ClassRow, 'id' | 'start' | 'end' | 'periods' | 'room'> {
  day: string;
  off: boolean;
}
/** Days without any class, both ends included; `name` as said ("Tết"). */
export interface DaysOff {
  id: number;
  from: string;
  to: string;
  name: string | null;
}
export interface Deadline {
  id: number;
  title: string;
  /** `YYYY-MM-DD`. */
  day: string;
  /** Its reminders' ids, cancelled with it. */
  reminders: number[];
  /** Brief 0049 K8: the reminders of its planned study sessions, cancelled with it too. */
  plan: number[];
}
export interface Location {
  device: string;
  lat: number;
  lon: number;
  accM: number | null;
  /** When the phone took it, ms. */
  ts: number;
  regions: string[];
}
export interface CostRow {
  day: string;
  task: string;
  usd: number;
  calls: number;
}
export interface UsageRow {
  ts: number;
  commandId: string;
  task: string;
  provider: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  usd: number;
}

export type MemoryKind = 'fact' | 'person' | 'routine' | 'event';
export type MemoryLevel = 'normal' | 'private';
export interface MemoryRow {
  id: number;
  kind: MemoryKind;
  level: MemoryLevel;
  text: string;
  /** A person or place name the item teaches, and its alias towards cloud AIs ("Người A"). */
  name: string | null;
  alias: string | null;
  pinned: boolean;
  created: number;
  /** Events are forgotten after 30 days unless pinned; null = kept. */
  expires: number | null;
  /** Brief 0045 A1: VEGAS learned it from conversation (only the PC's AI sees it) until the owner keeps it. */
  auto?: boolean;
}
/**
 * Brief 0045 B1: a command the owner corrected, and the calls of the correction: what should have happened. No calls: `fix` is
 * the sentence that was meant, read in its place.
 */
export interface ExampleRow {
  id: number;
  ts: number;
  said: string;
  /** `said` folded: the key the router matches. */
  key: string;
  fix: string;
  calls: { name: string; args: Record<string, unknown> }[];
}

export interface DeviceEventRow {
  ts: number;
  device: string;
  event: string;
  by: string | null;
  finger: number | null;
}
export interface ReadingRow {
  device: string;
  metric: string;
  ts: number;
  avg: number;
  min: number;
  max: number;
}

export interface AuditRow {
  id: number;
  ts: number;
  action: string;
  target: string;
  before: string | null;
  after: string | null;
}

export interface ConfigVersion {
  id: number;
  text: string | null;
  ts: number;
}

/** `PRAGMA quick_check`: null when "ok", else what it found (or the error it threw). Reads every page once. */
function quickCheck(db: DatabaseSync): string | null {
  try {
    const rows = db.prepare('PRAGMA quick_check').all() as { quick_check: string }[];
    return rows[0]?.quick_check === 'ok' ? null : rows.map((r) => r.quick_check).join('; ').slice(0, 200);
  } catch (e) {
    return (e as Error).message;
  }
}

/** Command log and LLM cost ledger in SQLite (`node:sqlite`, built into Node: no extra dependency). */
export class Store {
  private readonly db: Sql;
  /** Where a corrupt database found at start was moved (finding 53); null when it opened fine. */
  readonly corruptMovedTo: string | null = null;
  /**
   * What `PRAGMA quick_check` found at start when it is not "ok" (finding 109): a broken page past the header opens fine and
   * fails later, so it is not moved aside (most of it still reads, the backups are older); health says to restore. null = ok.
   */
  damaged: string | null = null;
  constructor(path: string, now: () => number = Date.now, log: (msg: string) => void = () => {}) {
    let file = new DatabaseSync(path);
    try {
      this.init(file);
    } catch (e) {
      // a power cut that broke brain.db must not crash-loop the brain (which sends every alert): keep the file for a
      // restore or a look, start empty, and let the health check say so
      const code = ((e as { errcode?: number }).errcode ?? 0) & 0xff;
      if (path === ':memory:' || (code !== SQLITE_CORRUPT && code !== SQLITE_NOTADB)) throw e;
      const to = `${path}.corrupt-${new Date(now()).toISOString().replace(/[-:]/g, '').slice(0, 15)}`;
      // closing deletes the WAL and its index: copied first, so the kept copy is whole
      for (const x of ['-wal', '-shm']) if (existsSync(path + x)) copyFileSync(path + x, to + x);
      file.close();
      renameSync(path, to);
      for (const x of ['-wal', '-shm']) rmSync(path + x, { force: true });
      this.corruptMovedTo = to;
      file = new DatabaseSync(path);
      this.init(file);
    }
    if (path !== ':memory:') this.damaged = quickCheck(file);
    // a damaged file cannot be copied whole: the brain works on it directly, as before, until the restore
    if (path === ':memory:' || this.damaged) this.db = file;
    else {
      file.close();
      this.db = new MemoryFirst(path, log, (code, message) => {
        if (code === SQLITE_CORRUPT || code === SQLITE_NOTADB) this.damaged = message; // health asks for a restore
      });
    }
  }

  /** Writes not on disk yet (the SD card is slow or full); 0 when all is saved. */
  get waiting(): number {
    return this.db instanceof MemoryFirst ? this.db.waiting : 0;
  }
  /** The writes not on disk yet and for how long, null when all is saved. */
  get unsaved(): Unsaved | null {
    return this.db instanceof MemoryFirst ? this.db.unsaved : null;
  }
  /** Blocks until every write so far is on disk. */
  flush(): void {
    if (this.db instanceof MemoryFirst) this.db.flush();
  }

  private init(db: DatabaseSync): void {
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS commands (
        id TEXT NOT NULL, ts INTEGER NOT NULL, day TEXT NOT NULL, text TEXT NOT NULL, origin TEXT NOT NULL,
        path TEXT NOT NULL, answer TEXT NOT NULL, tools TEXT NOT NULL, llm_calls INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS llm_usage (
        ts INTEGER NOT NULL, day TEXT NOT NULL, command_id TEXT NOT NULL, task TEXT NOT NULL, provider TEXT NOT NULL,
        model TEXT NOT NULL, tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL, usd REAL NOT NULL
      );
      CREATE INDEX IF NOT EXISTS llm_usage_day ON llm_usage (day);
      CREATE INDEX IF NOT EXISTS llm_usage_cmd ON llm_usage (command_id);
      CREATE TABLE IF NOT EXISTS searches (
        ts INTEGER NOT NULL, month TEXT NOT NULL, command_id TEXT NOT NULL, provider TEXT NOT NULL, query TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS searches_month ON searches (month);
      CREATE TABLE IF NOT EXISTS stt_usage (
        ts INTEGER NOT NULL, day TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, seconds REAL NOT NULL, usd REAL NOT NULL
      );
      CREATE INDEX IF NOT EXISTS stt_usage_day ON stt_usage (day);
      CREATE TABLE IF NOT EXISTS tts_usage (
        ts INTEGER NOT NULL, day TEXT NOT NULL, provider TEXT NOT NULL, voice TEXT NOT NULL, chars INTEGER NOT NULL, usd REAL NOT NULL
      );
      CREATE INDEX IF NOT EXISTS tts_usage_day ON tts_usage (day);
      CREATE TABLE IF NOT EXISTS reminders (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL,
        done INTEGER NOT NULL DEFAULT 0, daily INTEGER NOT NULL DEFAULT 0, repeat TEXT, timer INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS memory (
        id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, level TEXT NOT NULL, text TEXT NOT NULL, name TEXT,
        alias TEXT, pinned INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, expires INTEGER
      );
      CREATE TABLE IF NOT EXISTS memory_sent (ts INTEGER NOT NULL, command_id TEXT NOT NULL, provider TEXT NOT NULL, memory_id INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS memory_sent_id ON memory_sent (memory_id);
      CREATE TABLE IF NOT EXISTS home (id INTEGER PRIMARY KEY CHECK (id = 1), lat REAL NOT NULL, lon REAL NOT NULL);
      CREATE TABLE IF NOT EXISTS location (
        id INTEGER PRIMARY KEY CHECK (id = 1), device TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, acc REAL,
        ts INTEGER NOT NULL, regions TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS suggestions (key TEXT PRIMARY KEY, verdict TEXT NOT NULL, ts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS rules (id INTEGER PRIMARY KEY AUTOINCREMENT, yaml TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS readings (
        device TEXT NOT NULL, metric TEXT NOT NULL, ts INTEGER NOT NULL, avg REAL NOT NULL, min REAL NOT NULL, max REAL NOT NULL,
        PRIMARY KEY (device, metric, ts)
      ) WITHOUT ROWID;
      -- readings() asks by metric and time (the history of every device), which the primary key cannot serve
      CREATE INDEX IF NOT EXISTS readings_metric_ts ON readings (metric, ts);
      CREATE INDEX IF NOT EXISTS commands_ts ON commands (ts);
      CREATE TABLE IF NOT EXISTS device_events (ts INTEGER NOT NULL, device TEXT NOT NULL, event TEXT NOT NULL, by TEXT, finger INTEGER);
      CREATE TABLE IF NOT EXISTS hidden_habits (key TEXT PRIMARY KEY, ts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS last_seen (label TEXT PRIMARY KEY, ts INTEGER NOT NULL, source TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS device_events_ts ON device_events (device, ts);
      CREATE TABLE IF NOT EXISTS list_items (id INTEGER PRIMARY KEY AUTOINCREMENT, list TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS config_files (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, text TEXT, ts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, ts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS alerts (ts INTEGER NOT NULL, level TEXT NOT NULL, label TEXT NOT NULL, ok INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS admin_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, before TEXT, after TEXT);
      -- brief 0043: the day's PC journal, an app's friendly name and its minutes; never a window title. 7 days kept
      CREATE TABLE IF NOT EXISTS pc_journal (day TEXT NOT NULL, app TEXT NOT NULL, minutes INTEGER NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL, PRIMARY KEY (day, app));
      -- brief 0045 B1: corrected commands; calls is JSON
      CREATE TABLE IF NOT EXISTS examples (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, said TEXT NOT NULL, key TEXT NOT NULL, fix TEXT NOT NULL, calls TEXT NOT NULL);
      -- brief 0043 item 3: the day a full drive was last said, so a restart does not say it again that day
      CREATE TABLE IF NOT EXISTS pc_disk_told (drive TEXT PRIMARY KEY, day TEXT NOT NULL);
      -- brief 0047: a student's deadlines, weekly timetable and spending (đồng); never sent to any AI
      CREATE TABLE IF NOT EXISTS deadlines (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, day TEXT NOT NULL, reminders TEXT NOT NULL, created INTEGER NOT NULL, plan TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS classes (id INTEGER PRIMARY KEY AUTOINCREMENT, weekday INTEGER NOT NULL, start INTEGER NOT NULL, "end" INTEGER NOT NULL, periods TEXT, subject TEXT NOT NULL, room TEXT);
      -- one class on one day; null = as in the timetable
      CREATE TABLE IF NOT EXISTS class_changes (day TEXT NOT NULL, class INTEGER NOT NULL, off INTEGER NOT NULL, start INTEGER, "end" INTEGER, periods TEXT, room TEXT, PRIMARY KEY (day, class));
      CREATE TABLE IF NOT EXISTS days_off (id INTEGER PRIMARY KEY AUTOINCREMENT, first TEXT NOT NULL, last TEXT NOT NULL, name TEXT);
      CREATE TABLE IF NOT EXISTS study_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, start INTEGER NOT NULL, minutes INTEGER NOT NULL, subject TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS deadlines_done (ts INTEGER NOT NULL, title TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS spends (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, amount INTEGER NOT NULL, note TEXT NOT NULL, category TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS spends_ts ON spends (ts);
    `);
    // brief 0045 A1: items VEGAS learned by itself
    if (!(db.prepare('PRAGMA table_info(memory)').all() as { name: string }[]).some((c) => c.name === 'auto')) db.exec('ALTER TABLE memory ADD COLUMN auto INTEGER NOT NULL DEFAULT 0');
    // daily alarms: a database from before them gets the column here
    if (!(db.prepare('PRAGMA table_info(reminders)').all() as { name: string }[]).some((c) => c.name === 'daily')) db.exec('ALTER TABLE reminders ADD COLUMN daily INTEGER NOT NULL DEFAULT 0');
    if (!(db.prepare('PRAGMA table_info(reminders)').all() as { name: string }[]).some((c) => c.name === 'timer')) db.exec('ALTER TABLE reminders ADD COLUMN timer INTEGER NOT NULL DEFAULT 0');
    // weekly and monthly ones: a VEGAS from before this column rings them once, at the right time, and marks them done;
    // they go on when this one is back
    if (!(db.prepare('PRAGMA table_info(reminders)').all() as { name: string }[]).some((c) => c.name === 'repeat')) db.exec('ALTER TABLE reminders ADD COLUMN repeat TEXT');
    for (const r of db.prepare('SELECT id, at, repeat FROM reminders WHERE done = 1 AND repeat IS NOT NULL').all() as { id: number; at: number; repeat: string }[]) {
      const next = nextRepeat(r.repeat, r.at, Date.now());
      if (next !== null) db.prepare('UPDATE reminders SET at = ?, done = 0 WHERE id = ?').run(next, r.id);
    }
    // processing time (brief 0035 T4): older rows keep null
    if (!(db.prepare('PRAGMA table_info(deadlines)').all() as { name: string }[]).some((c) => c.name === 'plan')) db.exec("ALTER TABLE deadlines ADD COLUMN plan TEXT NOT NULL DEFAULT ''");
    if (!(db.prepare('PRAGMA table_info(classes)').all() as { name: string }[]).some((c) => c.name === 'weeks')) db.exec('ALTER TABLE classes ADD COLUMN weeks TEXT');
    if (!(db.prepare('PRAGMA table_info(commands)').all() as { name: string }[]).some((c) => c.name === 'ms')) db.exec('ALTER TABLE commands ADD COLUMN ms INTEGER');
    if (!(db.prepare('PRAGMA table_info(commands)').all() as { name: string }[]).some((c) => c.name === 'speaker')) db.exec('ALTER TABLE commands ADD COLUMN speaker TEXT');
    // the words of a search are not kept (only the count is needed): older databases kept them, private ones included
    db.exec("UPDATE searches SET query = '' WHERE query <> ''");
  }

  logCommand(r: CommandRow): void {
    this.db
      .prepare('INSERT INTO commands (id, ts, day, text, origin, path, answer, tools, llm_calls, ms, speaker) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(r.id, r.ts, dayOf(r.ts), r.text, r.origin, r.path, r.answer, JSON.stringify(r.tools), r.llmCalls, r.ms ?? null, r.speaker ?? null);
  }

  logUsage(r: UsageRow): void {
    this.db
      .prepare('INSERT INTO llm_usage (ts, day, command_id, task, provider, model, tokens_in, tokens_out, usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(r.ts, dayOf(r.ts), r.commandId, r.task, r.provider, r.model, r.tokensIn, r.tokensOut, r.usd);
  }

  /** One transcription (M5): counted against the daily minutes and, with the LLM calls, the daily budget. */
  logStt(ts: number, provider: string, model: string, seconds: number, usd: number): void {
    this.db.prepare('INSERT INTO stt_usage (ts, day, provider, model, seconds, usd) VALUES (?, ?, ?, ?, ?, ?)').run(ts, dayOf(ts), provider, model, seconds, usd);
  }

  /** Seconds of audio transcribed on a local day. */
  sttSecondsOn(day: string): number {
    return (this.db.prepare('SELECT COALESCE(SUM(seconds), 0) AS s FROM stt_usage WHERE day = ?').get(day) as { s: number }).s;
  }

  /** One sentence read aloud by a cloud voice (brief 0030): counted against the daily characters and the daily budget. */
  logTts(ts: number, provider: string, voice: string, chars: number, usd: number): void {
    this.db.prepare('INSERT INTO tts_usage (ts, day, provider, voice, chars, usd) VALUES (?, ?, ?, ?, ?, ?)').run(ts, dayOf(ts), provider, voice, chars, usd);
  }

  /** Characters read aloud by a cloud voice on a local day. */
  ttsCharsOn(day: string): number {
    return (this.db.prepare('SELECT COALESCE(SUM(chars), 0) AS n FROM tts_usage WHERE day = ?').get(day) as { n: number }).n;
  }

  /** USD of speech on a local day: listening (STT) and reading aloud (TTS). */
  private sttUsd(day: string): number {
    const q = 'SELECT (SELECT COALESCE(SUM(usd), 0) FROM stt_usage WHERE day = ?) + (SELECT COALESCE(SUM(usd), 0) FROM tts_usage WHERE day = ?) AS usd';
    return (this.db.prepare(q).get(day, day) as { usd: number }).usd;
  }

  /** USD spent on AI on a local day: LLM calls and speech (to and from text). */
  spentUsd(day: string): number {
    const row = this.db.prepare('SELECT COALESCE(SUM(usd), 0) AS usd FROM llm_usage WHERE day = ?').get(day) as { usd: number };
    return row.usd + this.sttUsd(day);
  }

  /** Totals of one local day: what the screen shows as "AI budget" (usd includes speech to text; calls and tokens are LLM only). */
  usageOn(day: string): { usd: number; calls: number; tokensIn: number; tokensOut: number } {
    const u = this.db
      .prepare('SELECT COALESCE(SUM(usd), 0) AS usd, COUNT(*) AS calls, COALESCE(SUM(tokens_in), 0) AS tokensIn, COALESCE(SUM(tokens_out), 0) AS tokensOut FROM llm_usage WHERE day = ?')
      .get(day) as { usd: number; calls: number; tokensIn: number; tokensOut: number };
    return { ...u, usd: u.usd + this.sttUsd(day) };
  }

  /** LLM calls of one kind of work on a local day (photos looked at: `vision`). */
  callsOn(day: string, task: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM llm_usage WHERE day = ? AND task = ?').get(day, task) as { n: number }).n;
  }

  /** LLM calls recorded for one command (the ledger is the proof that local commands cost nothing). */
  llmCallsFor(commandId: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM llm_usage WHERE command_id = ?').get(commandId) as { n: number }).n;
  }

  /** The AI calls one command made (admin page detail, brief 0034). */
  usageFor(commandId: string): { ts: number; task: string; provider: string; model: string; tokensIn: number; tokensOut: number; usd: number }[] {
    return this.db.prepare('SELECT ts, task, provider, model, tokens_in AS tokensIn, tokens_out AS tokensOut, usd FROM llm_usage WHERE command_id = ? ORDER BY ts').all(commandId) as never;
  }

  /** Spending per provider since `fromDay` (AI, speech to text, text to speech). */
  costsByProvider(fromDay: string): { provider: string; usd: number; calls: number }[] {
    return this.db
      .prepare(
        `SELECT provider, SUM(usd) AS usd, SUM(calls) AS calls FROM (
           SELECT provider, usd, 1 AS calls FROM llm_usage WHERE day >= ?
           UNION ALL SELECT provider, usd, 1 FROM stt_usage WHERE day >= ?
           UNION ALL SELECT provider, usd, 1 FROM tts_usage WHERE day >= ?)
         GROUP BY provider ORDER BY usd DESC`,
      )
      .all(fromDay, fromDay, fromDay) as never;
  }

  lastCommands(limit = 20): CommandRow[] {
    const rows = this.db.prepare('SELECT id, ts, text, origin, path, answer, tools, llm_calls, ms, speaker FROM commands ORDER BY ts DESC, rowid DESC LIMIT ?').all(limit) as (Omit<CommandRow, 'tools' | 'llmCalls'> & { tools: string; llm_calls: number })[];
    return rows.map(({ tools, llm_calls, ...r }) => ({ ...r, tools: JSON.parse(tools) as string[], llmCalls: llm_calls }));
  }

  /** Commands the local router answered since `ts` (M16 rule suggestions: free, so a rule repeating them costs nothing). */
  localCommandsSince(ts: number): { ts: number; text: string }[] {
    return this.db.prepare("SELECT ts, text FROM commands WHERE path = 'local' AND origin = 'owner' AND ts >= ? ORDER BY ts").all(ts) as { ts: number; text: string }[];
  }

  /** M16: what the owner said to a rule suggestion (`offered`, `later`, `never`, `created`), by its key. */
  setSuggestion(key: string, verdict: string, ts: number): void {
    this.db.prepare('INSERT INTO suggestions (key, verdict, ts) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET verdict = excluded.verdict, ts = excluded.ts').run(key, verdict, ts);
  }
  suggestion(key: string): string | null {
    return (this.db.prepare('SELECT verdict FROM suggestions WHERE key = ?').get(key) as { verdict: string } | undefined)?.verdict ?? null;
  }
  /** When the last rule suggestion was offered or answered; null if never. Hints and marks (`hint:…`, `learn:…`, brief 0045) are not rules. */
  lastSuggestion(): number | null {
    return (this.db.prepare("SELECT MAX(ts) AS ts FROM suggestions WHERE key NOT LIKE 'hint:%' AND key NOT LIKE 'learn:%'").get() as { ts: number | null }).ts;
  }
  /** When `key` was last set; null if never. */
  suggestionAt(key: string): number | null {
    return (this.db.prepare('SELECT ts FROM suggestions WHERE key = ?').get(key) as { ts: number } | undefined)?.ts ?? null;
  }
  /** Brief 0045 C3: forgets every "never for this kind" of the hints. */
  clearHints(): void {
    this.db.exec("DELETE FROM suggestions WHERE key LIKE 'hint:%'");
  }

  /** Rules VEGA created when the owner pressed Create (M16), as YAML. */
  addRule(yaml: string, ts: number): void {
    this.db.prepare('INSERT INTO rules (yaml, created) VALUES (?, ?)').run(yaml, ts);
  }
  rulesYaml(): string[] {
    return (this.db.prepare('SELECT yaml FROM rules ORDER BY id').all() as { yaml: string }[]).map((r) => r.yaml);
  }

  // --- scenes.yaml and rules.yaml as edited on the admin page (brief 0034 Y1): text NULL = back to the repo's file ---

  /** The latest version of `name`; null when the page never saved one. */
  configFile(name: string): ConfigVersion | null {
    return (this.db.prepare('SELECT id, text, ts FROM config_files WHERE name = ? ORDER BY id DESC LIMIT 1').get(name) as ConfigVersion | undefined) ?? null;
  }
  /** The versions kept, newest first. */
  configHistory(name: string): ConfigVersion[] {
    return this.db.prepare('SELECT id, text, ts FROM config_files WHERE name = ? ORDER BY id DESC').all(name) as unknown as ConfigVersion[];
  }
  /** A new version, and only the newest `keep` stay; one transaction. */
  /** Brief 0043: one more minute of `app` (a friendly name, never a title) today; days older than `keepDays` go. */
  addPcMinute(app: string, ts: number, keepDays = 7): void {
    const day = dayOf(ts);
    this.db.prepare('INSERT INTO pc_journal (day, app, minutes, first, last) VALUES (?, ?, 1, ?, ?) ON CONFLICT (day, app) DO UPDATE SET minutes = minutes + 1, last = excluded.last').run(day, app, ts, ts);
    this.db.prepare('DELETE FROM pc_journal WHERE day < ?').run(dayOf(ts - (keepDays - 1) * 86_400_000)); // today and the 6 before
  }

  /** The day's journal, the most used app first. */
  pcJournal(day: string): { app: string; minutes: number; first: number; last: number }[] {
    return this.db.prepare('SELECT app, minutes, first, last FROM pc_journal WHERE day = ? ORDER BY minutes DESC, app').all(day) as { app: string; minutes: number; first: number; last: number }[];
  }

  /** "xoá nhật ký", the admin page's button: every day of it. Returns how many rows went. */
  clearPcJournal(): number {
    // review C4: overwrite the freed bytes, and empty the WAL that still holds the old pages; older backups keep them until
    // they age out (docs/security.md)
    this.db.exec('PRAGMA secure_delete = ON');
    try {
      const n = Number(this.db.prepare('DELETE FROM pc_journal').run().changes);
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      return n;
    } finally {
      this.db.exec('PRAGMA secure_delete = OFF');
    }
  }

  /** The day drive `drive` was last said to be nearly full, or null. */
  diskToldOn(drive: string): string | null {
    return (this.db.prepare('SELECT day FROM pc_disk_told WHERE drive = ?').get(drive) as { day: string } | undefined)?.day ?? null;
  }
  setDiskTold(drive: string, day: string): void {
    this.db.prepare('INSERT INTO pc_disk_told (drive, day) VALUES (?, ?) ON CONFLICT (drive) DO UPDATE SET day = excluded.day').run(drive, day);
  }

  saveConfigFile(name: string, text: string | null, ts: number, keep = 20): void {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('INSERT INTO config_files (name, text, ts) VALUES (?, ?, ?)').run(name, text, ts);
      this.db.prepare('DELETE FROM config_files WHERE name = ? AND id NOT IN (SELECT id FROM config_files WHERE name = ? ORDER BY id DESC LIMIT ?)').run(name, name, keep);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** One web search, counted against the monthly allowance of the search provider; what was searched is never kept. */
  logSearch(ts: number, commandId: string, provider: string): void {
    this.db.prepare("INSERT INTO searches (ts, month, command_id, provider, query) VALUES (?, ?, ?, ?, '')").run(ts, dayOf(ts).slice(0, 7), commandId, provider);
  }

  /** Web searches in the local month of `ts`. */
  searchesInMonth(ts: number): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM searches WHERE month = ?').get(dayOf(ts).slice(0, 7)) as { n: number }).n;
  }

  addReminder(at: number, text: string, now: number, daily = false, repeat: string | null = null, timer = false): Reminder {
    const r = this.db.prepare('INSERT INTO reminders (at, text, created, daily, repeat, timer) VALUES (?, ?, ?, ?, ?, ?)').run(at, text, now, daily ? 1 : 0, repeat, timer ? 1 : 0);
    return { id: Number(r.lastInsertRowid), at, text, daily: daily ? 1 : 0, repeat };
  }

  /** Reminders not yet fired, soonest first. */
  pendingReminders(): Reminder[] {
    return this.db.prepare('SELECT id, at, text, daily, repeat FROM reminders WHERE done = 0 ORDER BY at, id').all() as unknown as Reminder[];
  }

  /** One reminder, also one that already came. */
  reminder(id: number): (Reminder & { done: 0 | 1 }) | undefined {
    return this.db.prepare('SELECT id, at, text, daily, repeat, done FROM reminders WHERE id = ?').get(id) as unknown as (Reminder & { done: 0 | 1 }) | undefined;
  }

  /** The countdowns still running, soonest first. */
  timers(): TimerRow[] {
    return this.db.prepare('SELECT id, at, text, created FROM reminders WHERE done = 0 AND timer = 1 ORDER BY at, id').all() as unknown as TimerRow[];
  }

  /** Marks the reminders due at `now` as fired and returns them; one that repeats moves to its next time instead. */
  takeDueReminders(now: number): Reminder[] {
    const due = this.db.prepare('SELECT id, at, text, daily, repeat FROM reminders WHERE done = 0 AND at <= ? ORDER BY at, id').all(now) as unknown as Reminder[];
    for (const r of due) {
      // VEGAS off for days: it fires once, then keeps its clock time
      const next = r.repeat ? nextRepeat(r.repeat, r.at, now) : r.daily ? nextRepeat('d', r.at, now) : null;
      if (next === null) this.db.prepare('UPDATE reminders SET done = 1 WHERE id = ?').run(r.id);
      else this.db.prepare('UPDATE reminders SET at = ? WHERE id = ?').run(next, r.id);
    }
    return due;
  }

  /** When a reminder is or was due, given or not; null for one that is gone. */
  reminderAt(id: number): number | null {
    return (this.db.prepare('SELECT at FROM reminders WHERE id = ?').get(id) as { at: number } | undefined)?.at ?? null;
  }

  /** Puts a reminder back in the queue at a new time (snooze); a countdown starts again from `now`. */
  rescheduleReminder(id: number, at: number, now: number): void {
    this.db.prepare('UPDATE reminders SET at = ?, created = ?, done = 0 WHERE id = ?').run(at, now, id);
  }

  /** Moves a reminder still waiting; false if it fired meanwhile (finding 67): re-arming it would fire it twice. */
  moveReminder(id: number, at: number): boolean {
    return this.db.prepare('UPDATE reminders SET at = ? WHERE id = ? AND done = 0').run(at, id).changes > 0;
  }

  /** Cancels a pending reminder; false if there is none with that id. */
  cancelReminder(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM reminders WHERE id = ? AND done = 0').run(id).changes) > 0;
  }

  /** Replaces the one stored position. */
  saveLocation(l: Location): void {
    this.db
      .prepare('INSERT OR REPLACE INTO location (id, device, lat, lon, acc, ts, regions) VALUES (1, ?, ?, ?, ?, ?, ?)')
      .run(l.device, l.lat, l.lon, l.accM, l.ts, JSON.stringify(l.regions));
  }

  lastLocation(): Location | null {
    const r = this.db.prepare('SELECT device, lat, lon, acc, ts, regions FROM location WHERE id = 1').get() as { device: string; lat: number; lon: number; acc: number | null; ts: number; regions: string } | undefined;
    return r ? { device: r.device, lat: r.lat, lon: r.lon, accM: r.acc, ts: r.ts, regions: JSON.parse(r.regions) as string[] } : null;
  }

  // --- shopping and to-do lists: an item is deleted once bought or done ---

  addListItem(list: ListName, text: string, now: number): void {
    this.db.prepare('INSERT INTO list_items (list, text, created) VALUES (?, ?, ?)').run(list, text, now);
  }

  /** The items of one list, oldest first. */
  listItems(list: ListName): ListItem[] {
    return this.db.prepare('SELECT id, text FROM list_items WHERE list = ? ORDER BY id').all(list) as unknown as ListItem[];
  }

  deleteListItem(id: number): void {
    this.db.prepare('DELETE FROM list_items WHERE id = ?').run(id);
  }

  clearList(list: ListName): number {
    return Number(this.db.prepare('DELETE FROM list_items WHERE list = ?').run(list).changes);
  }

  // --- brief 0047: deadlines, timetable, spending ---

  addDeadline(title: string, day: string, reminders: number[], now: number): Deadline {
    const r = this.db.prepare('INSERT INTO deadlines (title, day, reminders, created) VALUES (?, ?, ?, ?)').run(title, day, reminders.join(','), now);
    return { id: Number(r.lastInsertRowid), title, day, reminders, plan: [] };
  }

  /** Deadlines from `from` to `to` (days, both included), soonest first. */
  deadlines(from: string, to: string): Deadline[] {
    const rows = this.db.prepare('SELECT id, title, day, reminders, plan FROM deadlines WHERE day >= ? AND day <= ? ORDER BY day, id').all(from, to) as { id: number; title: string; day: string; reminders: string; plan: string }[];
    const ids = (list: string) => (list ? list.split(',').map(Number) : []);
    return rows.map((r) => ({ ...r, reminders: ids(r.reminders), plan: ids(r.plan) }));
  }

  setDeadlinePlan(id: number, reminders: number[]): void {
    this.db.prepare('UPDATE deadlines SET plan = ? WHERE id = ?').run(reminders.join(','), id);
  }

  deleteDeadline(id: number): void {
    this.db.prepare('DELETE FROM deadlines WHERE id = ?').run(id);
  }

  /** A deadline met, for the week's summary; one only deleted is not. */
  addDeadlineDone(title: string, now: number): void {
    this.db.prepare('INSERT INTO deadlines_done (ts, title) VALUES (?, ?)').run(now, title);
  }

  deadlinesDone(since: number): string[] {
    return (this.db.prepare('SELECT title FROM deadlines_done WHERE ts >= ? ORDER BY ts').all(since) as { title: string }[]).map((r) => r.title);
  }

  /** Brief 0047 D10: `minutes` really studied from `start`; `subject` '' when none was said. */
  addStudySession(start: number, minutes: number, subject: string): void {
    this.db.prepare('INSERT INTO study_sessions (start, minutes, subject) VALUES (?, ?, ?)').run(start, minutes, subject);
  }

  /** Sessions that began in [from, to), oldest first. */
  studySessions(from: number, to: number): { start: number; minutes: number; subject: string }[] {
    return this.db.prepare('SELECT start, minutes, subject FROM study_sessions WHERE start >= ? AND start < ? ORDER BY start').all(from, to) as { start: number; minutes: number; subject: string }[];
  }

  studySubjects(): string[] {
    return (this.db.prepare("SELECT DISTINCT subject FROM study_sessions WHERE subject <> ''").all() as { subject: string }[]).map((r) => r.subject);
  }

  /** A class at the same weekday and start, in a week of both, replaces the old one. */
  addClass(c: Omit<ClassRow, 'id'>): void {
    const gone = this.classes().filter((k) => clash(k, c));
    const old = gone.find((k) => k.subject === c.subject);
    for (const k of gone) this.db.prepare('DELETE FROM classes WHERE id = ?').run(k.id);
    const { lastInsertRowid } = this.db.prepare('INSERT INTO classes (weekday, start, "end", periods, subject, room, weeks) VALUES (?, ?, ?, ?, ?, ?, ?)').run(c.weekday, c.start, c.end, c.periods, c.subject, c.room, c.weeks?.join(',') ?? null);
    // the same class with another room for good: a day it is cancelled stays cancelled
    if (old) this.db.prepare('UPDATE class_changes SET class = ? WHERE class = ?').run(lastInsertRowid, old.id);
  }

  /** A pasted timetable: every class of it, or none. */
  addClasses(list: Omit<ClassRow, 'id'>[]): void {
    this.db.exec('BEGIN');
    try {
      for (const c of list) this.addClass(c);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  classes(): ClassRow[] {
    const rows = this.db.prepare('SELECT id, weekday, start, "end", periods, subject, room, weeks FROM classes ORDER BY weekday, start, weeks').all() as unknown as (Omit<ClassRow, 'weeks'> & { weeks: string | null })[];
    return rows.map(({ weeks, ...k }) => ({ ...k, ...(weeks && { weeks: weeks.split(',') }) }));
  }

  /** Changes for single days from `from` on, soonest first, with what is unchanged filled in from the timetable. */
  classChanges(from: string): ClassChange[] {
    const rows = this.db
      .prepare(
        `SELECT x.day, c.id, x.off, COALESCE(x.start, c.start) AS start, COALESCE(x."end", c."end") AS "end", CASE WHEN x.start IS NULL THEN c.periods ELSE x.periods END AS periods, COALESCE(x.room, c.room) AS room
         FROM class_changes x JOIN classes c ON c.id = x.class WHERE x.day >= ? ORDER BY x.day, c.start`,
      )
      .all(from) as unknown as (Omit<ClassChange, 'off'> & { off: number })[];
    return rows.map((r) => ({ ...r, off: r.off === 1 }));
  }

  /** Adds to what is already changed that day: a new room keeps a new time. null: as in the timetable again. */
  changeClass(day: string, id: number, c: { off: boolean; start?: number; end?: number; periods?: string | null; room?: string } | null): void {
    if (!c) return void this.db.prepare('DELETE FROM class_changes WHERE day = ? AND class = ?').run(day, id);
    this.db
      .prepare(
        `INSERT INTO class_changes (day, class, off, start, "end", periods, room) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (day, class) DO UPDATE SET off = excluded.off, periods = CASE WHEN excluded.start IS NULL THEN periods ELSE excluded.periods END,
           start = COALESCE(excluded.start, start), "end" = COALESCE(excluded."end", "end"), room = COALESCE(excluded.room, room)`,
      )
      .run(day, id, c.off ? 1 : 0, c.start ?? null, c.end ?? null, c.periods ?? null, c.room ?? null);
  }

  /** Daily: the changes and the days off gone by. */
  pruneClassChanges(before: string): void {
    this.db.prepare('DELETE FROM class_changes WHERE day < ?').run(before);
    this.db.prepare('DELETE FROM days_off WHERE last < ?').run(before);
  }

  /** Days off that end on `day` or later, soonest first. */
  daysOff(day: string): DaysOff[] {
    return this.db.prepare('SELECT id, first AS "from", last AS "to", name FROM days_off WHERE last >= ? ORDER BY first, id').all(day) as unknown as DaysOff[];
  }

  /** Replaces the spans `drop` with `add`; what was changed for single classes from `clear.from` to `clear.to` goes too. */
  setDaysOff(drop: number[], add: Omit<DaysOff, 'id'>[], clear?: { from: string; to: string }): void {
    this.db.exec('BEGIN');
    try {
      for (const id of drop) this.db.prepare('DELETE FROM days_off WHERE id = ?').run(id);
      for (const x of add) this.db.prepare('INSERT INTO days_off (first, last, name) VALUES (?, ?, ?)').run(x.from, x.to, x.name);
      if (clear) this.db.prepare('DELETE FROM class_changes WHERE day >= ? AND day <= ?').run(clear.from, clear.to);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  deleteClass(id: number): void {
    this.db.prepare('DELETE FROM classes WHERE id = ?').run(id);
  }

  addSpend(ts: number, amount: number, note: string, category: string): void {
    this.db.prepare('INSERT INTO spends (ts, amount, note, category) VALUES (?, ?, ?, ?)').run(ts, amount, note, category);
  }

  /** Spent from `from` (included) to `to` (excluded), ms. */
  spendTotal(from: number, to: number): number {
    return (this.db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM spends WHERE ts >= ? AND ts < ?').get(from, to) as { n: number }).n;
  }

  /** Per category, largest first. */
  spendByCategory(from: number, to: number): { category: string; total: number; n: number }[] {
    return this.db.prepare('SELECT category, SUM(amount) AS total, COUNT(*) AS n FROM spends WHERE ts >= ? AND ts < ? GROUP BY category ORDER BY total DESC').all(from, to) as { category: string; total: number; n: number }[];
  }

  /** The newest entries, for the admin page. */
  spends(limit: number): { id: number; ts: number; amount: number; note: string; category: string }[] {
    return this.db.prepare('SELECT id, ts, amount, note, category FROM spends ORDER BY ts DESC, id DESC LIMIT ?').all(limit) as { id: number; ts: number; amount: number; note: string; category: string }[];
  }

  /** Removes the entry logged last ("xoá khoản vừa rồi"). */
  deleteLastSpend(): { amount: number; note: string } | null {
    const r = this.db.prepare('SELECT id, amount, note FROM spends ORDER BY id DESC LIMIT 1').get() as { id: number; amount: number; note: string } | undefined;
    if (!r) return null;
    this.db.prepare('DELETE FROM spends WHERE id = ?').run(r.id);
    return { amount: r.amount, note: r.note };
  }

  // --- memory (M9, brief 0015): stays on the Pi; memory_sent keeps which items went to a cloud AI, never their text ---

  addMemory(m: Omit<MemoryRow, 'id'>): MemoryRow {
    const r = this.db
      .prepare('INSERT INTO memory (kind, level, text, name, alias, pinned, created, expires, auto) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(m.kind, m.level, m.text, m.name, m.alias, m.pinned ? 1 : 0, m.created, m.expires, m.auto ? 1 : 0);
    return { ...m, id: Number(r.lastInsertRowid) };
  }

  /** The text of every private item, read only (the voice checks it before a cloud voice reads an answer, finding 71). */
  privateMemoryTexts(): string[] {
    return (this.db.prepare("SELECT text FROM memory WHERE level = 'private'").all() as { text: string }[]).map((r) => r.text);
  }

  /** Every item, oldest first, after dropping what has expired. */
  memories(now: number): MemoryRow[] {
    // an event item that expires on its own goes the way a "quên" does: its words leave the command log and the audit too (44b)
    const gone = this.db.prepare('SELECT id FROM memory WHERE expires IS NOT NULL AND expires <= ? AND pinned = 0').all(now) as { id: number }[];
    for (const { id } of gone) this.deleteMemory(id);
    return (this.db.prepare('SELECT * FROM memory ORDER BY id').all() as (Omit<MemoryRow, 'pinned' | 'auto'> & { pinned: number; auto: number })[]).map((r) => ({ ...r, pinned: r.pinned === 1, auto: r.auto === 1 }));
  }

  updateMemory(id: number, set: { level?: MemoryLevel; pinned?: boolean; auto?: false }): boolean {
    const cur = this.db.prepare('SELECT level, pinned FROM memory WHERE id = ?').get(id) as { level: MemoryLevel; pinned: number } | undefined;
    if (cur && set.auto === false) this.db.prepare('UPDATE memory SET auto = 0 WHERE id = ?').run(id);
    if (!cur) return false;
    this.db.prepare('UPDATE memory SET level = ?, pinned = ? WHERE id = ?').run(set.level ?? cur.level, set.pinned === undefined ? cur.pinned : set.pinned ? 1 : 0, id);
    return true;
  }

  /** New wording of an item (brief 0035 T5), with the kind, level and names worked out from it. */
  editMemory(id: number, set: Pick<MemoryRow, 'text' | 'kind' | 'level' | 'name' | 'alias' | 'expires'>): boolean {
    // the old wording's "nhớ là …" would outlive a later "quên", which only finds the new one (finding 87)
    const old = this.db.prepare('SELECT text FROM memory WHERE id = ?').get(id) as { text: string } | undefined;
    if (old && old.text !== set.text) this.dropMemoryCommands(id, old.text);
    return this.db.prepare('UPDATE memory SET text = ?, kind = ?, level = ?, name = ?, alias = ?, expires = ? WHERE id = ?').run(set.text, set.kind, set.level, set.name, set.alias, set.expires, id).changes > 0;
  }

  deleteMemory(id: number): boolean {
    this.db.prepare('DELETE FROM memory_sent WHERE memory_id = ?').run(id);
    const row = this.db.prepare('SELECT text FROM memory WHERE id = ?').get(id) as { text: string } | undefined;
    if (row) this.dropMemoryCommands(id, row.text);
    // an edit on the admin page audited its old and new wording: the row stays (who changed what, when), the words go
    this.db.prepare(`UPDATE admin_audit SET before = NULL, after = NULL WHERE action = 'memory.edit' AND target = ?`).run(`#${id}`);
    return this.db.prepare('DELETE FROM memory WHERE id = ?').run(id).changes > 0;
  }

  private dropMemoryCommands(id: number, text: string): void {
    // the memory commands that carried its words (the "nhớ là …" that made it, older read-backs) go with it; never another
    // command that merely shares a few words ("26 độ"): device commands feed the rule suggestions
    // (44c) but not the "nhớ là …" of a more specific item that holds these words ("họp" leaving keeps "nhớ là họp nhóm
    // thứ hai"); a shorter one inside them protects nothing ("sinh nhật mẹ 5/3" leaving takes its line though "mẹ" stays);
    // a read-back that lists both still goes: there the words are only in the answer
    this.db
      .prepare(
        `DELETE FROM commands WHERE (tools LIKE '%"remember%' OR tools LIKE '%"recall%' OR tools LIKE '%"memory_list%') AND (instr(text, ?) > 0 OR instr(answer, ?) > 0)
           AND NOT EXISTS (SELECT 1 FROM memory m WHERE m.id <> ? AND instr(m.text, ?) > 0 AND instr(commands.text, m.text) > 0)`,
      )
      .run(text, text, id, text);
  }

  clearMemory(): number {
    this.db.exec('DELETE FROM memory_sent');
    // "quên hết" also drops the logged commands that taught or read back a memory, so the words do not outlive it
    this.db.exec(`DELETE FROM commands WHERE tools LIKE '%"remember%' OR tools LIKE '%"recall%' OR tools LIKE '%"memory_list%' OR tools LIKE '%"forget%'`);
    this.db.exec(`UPDATE admin_audit SET before = NULL, after = NULL WHERE action = 'memory.edit'`);
    // the owner's corrected sentences are their words too (brief 0045)
    this.db.exec('DELETE FROM examples');
    return Number(this.db.prepare('DELETE FROM memory').run().changes);
  }

  /** Brief 0045 B1: one corrected command; a newer one for the same sentence replaces the older. */
  addExample(e: Omit<ExampleRow, 'id'>): void {
    this.db.prepare('DELETE FROM examples WHERE key = ?').run(e.key);
    this.db.prepare('INSERT INTO examples (ts, said, key, fix, calls) VALUES (?, ?, ?, ?, ?)').run(e.ts, e.said, e.key, e.fix, JSON.stringify(e.calls));
  }
  /** Newest first; those with calls before the sentences, which the AI's few-shot examples (a limit) do not use. */
  examples(limit = 500): ExampleRow[] {
    return (this.db.prepare(`SELECT * FROM examples ORDER BY calls = '[]', ts DESC, id DESC LIMIT ?`).all(limit) as (Omit<ExampleRow, 'calls'> & { calls: string })[]).map((r) => ({ ...r, calls: JSON.parse(r.calls) as ExampleRow['calls'] }));
  }
  example(key: string): ExampleRow | null {
    return this.examples().find((e) => e.key === key) ?? null;
  }
  /** `said` means `fix`, which itself must not stand for anything else (so there is never a circle). */
  addMeant(e: Pick<ExampleRow, 'ts' | 'said' | 'key' | 'fix'>, fixKey: string): void {
    this.addExample({ ...e, calls: [] });
    this.db.prepare('DELETE FROM examples WHERE key = ?').run(fixKey);
  }
  deleteExample(id: number): boolean {
    return this.db.prepare('DELETE FROM examples WHERE id = ?').run(id).changes > 0;
  }

  logMemorySent(ts: number, commandId: string, provider: string, ids: number[]): void {
    const q = this.db.prepare('INSERT INTO memory_sent (ts, command_id, provider, memory_id) VALUES (?, ?, ?, ?)');
    for (const id of ids) q.run(ts, commandId, provider, id);
  }

  /** Per item: how many commands sent it to a cloud AI, and when last. */
  memorySent(): Map<number, { n: number; last: number }> {
    const rows = this.db.prepare('SELECT memory_id AS id, COUNT(DISTINCT command_id) AS n, MAX(ts) AS last FROM memory_sent GROUP BY memory_id').all() as { id: number; n: number; last: number }[];
    return new Map(rows.map((r) => [r.id, { n: r.n, last: r.last }]));
  }

  /** Home set with "đây là nhà" (M8); it wins over HOME_LAT / HOME_LON. */
  saveHome(lat: number, lon: number): void {
    this.db.prepare('INSERT OR REPLACE INTO home (id, lat, lon) VALUES (1, ?, ?)').run(lat, lon);
  }

  savedHome(): { lat: number; lon: number } | null {
    return (this.db.prepare('SELECT lat, lon FROM home WHERE id = 1').get() as { lat: number; lon: number } | undefined) ?? null;
  }

  /** AI spending per local day and kind of work since `fromDay` (speech to text as task `stt`, read aloud as `tts`), newest day first. */
  costsSince(fromDay: string): CostRow[] {
    return this.db
      .prepare(
        `SELECT day, task, SUM(usd) AS usd, COUNT(*) AS calls FROM llm_usage WHERE day >= ? GROUP BY day, task
         UNION ALL SELECT day, 'stt' AS task, SUM(usd) AS usd, COUNT(*) AS calls FROM stt_usage WHERE day >= ? GROUP BY day
         UNION ALL SELECT day, 'tts' AS task, SUM(usd) AS usd, COUNT(*) AS calls FROM tts_usage WHERE day >= ? GROUP BY day
         ORDER BY day DESC, task`,
      )
      .all(fromDay, fromDay, fromDay) as unknown as CostRow[];
  }

  /** When a command last used a tool whose chip starts with `prefix` (the camera: `look`); null if never. */
  lastToolUse(prefix: string): number | null {
    // prefix comes from code (a tool name), never from a user: no LIKE escaping needed
    const r = this.db.prepare('SELECT MAX(ts) AS ts FROM commands WHERE tools LIKE ?').get(`%"${prefix}%`) as { ts: number | null };
    return r.ts;
  }

  /** One 5-minute bucket of a sensor (M18, brief 0026): `ts` is the bucket's start. */
  addReading(r: ReadingRow): void {
    this.db.prepare('INSERT OR REPLACE INTO readings (device, metric, ts, avg, min, max) VALUES (?, ?, ?, ?, ?, ?)').run(r.device, r.metric, r.ts, r.avg, r.min, r.max);
  }
  /** Several buckets in one transaction: one disk write per tick, not one per sensor (0026 risk 1, the SD card). */
  addReadings(rows: readonly ReadingRow[]): void {
    if (!rows.length) return;
    this.db.exec('BEGIN');
    try {
      for (const r of rows) this.addReading(r);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** Buckets of one metric in [from, to), oldest first; every device, or only `devices`. */
  readings(metric: string, from: number, to: number, devices?: readonly string[]): ReadingRow[] {
    const rows = this.db
      .prepare('SELECT device, metric, ts, avg, min, max FROM readings WHERE metric = ? AND ts >= ? AND ts < ? ORDER BY ts')
      .all(metric, from, to) as unknown as ReadingRow[];
    return devices ? rows.filter((r) => devices.includes(r.device)) : rows;
  }
  /** Daily: readings, device events and commands before `before`; the cost ledgers before `ledgersBefore`. */
  pruneReadings(before: number, ledgersBefore: number): void {
    this.db.prepare('DELETE FROM readings WHERE ts < ?').run(before);
    this.db.prepare('DELETE FROM device_events WHERE ts < ?').run(before);
    // the command log too: its readers look back a week at most (rule suggestions, the weekly summary)
    this.db.prepare('DELETE FROM commands WHERE ts < ?').run(before);
    // finding 110: the ledgers' readers look back a year at most (the cost page 366 days, today's budget, this month's
    // searches; per command only while the command is kept)
    for (const t of ['llm_usage', 'stt_usage', 'tts_usage', 'searches']) this.db.prepare(`DELETE FROM ${t} WHERE ts < ?`).run(ledgersBefore);
    // not memory_sent: the Memory page shows how many times each item was ever sent, and its rows go with the item
    // (forget, forget all); one small row per item per AI command that carried it
  }

  /** A door or plant event (M19): the Console's door history, and M21, M22 read it. Kept 90 days, pruned with the readings. */
  addDeviceEvent(e: DeviceEventRow): void {
    this.db.prepare('INSERT INTO device_events (ts, device, event, by, finger) VALUES (?, ?, ?, ?, ?)').run(e.ts, e.device, e.event, e.by, e.finger);
  }
  /** How many of each event per device since `since` (M22's weekly report). */
  eventCounts(since: number): { device: string; event: string; n: number }[] {
    return this.db.prepare('SELECT device, event, COUNT(*) AS n FROM device_events WHERE ts >= ? GROUP BY device, event ORDER BY n DESC').all(since) as unknown as { device: string; event: string; n: number }[];
  }
  /** Rule suggestions offered since `since` that the owner never answered. */
  unansweredSuggestions(since: number): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM suggestions WHERE verdict = 'offered' AND ts >= ?").get(since) as { n: number }).n;
  }
  /** Newest first. */
  deviceEvents(device: string, limit: number, since = 0): DeviceEventRow[] {
    return this.db.prepare('SELECT ts, device, event, by, finger FROM device_events WHERE device = ? AND ts >= ? ORDER BY ts DESC LIMIT ?').all(device, since, limit) as unknown as DeviceEventRow[];
  }

  /** Every device's events since `since`, oldest first (M24). */
  eventsSince(since: number, limit = 5000): DeviceEventRow[] {
    return this.db.prepare('SELECT ts, device, event, by, finger FROM (SELECT * FROM device_events WHERE ts >= ? ORDER BY ts DESC LIMIT ?) ORDER BY ts').all(since, limit) as unknown as DeviceEventRow[];
  }
  /** M27: the last time the camera saw each kind of object; kept 7 days. */
  sawObjects(rows: readonly { label: string; ts: number }[], source: string): void {
    if (!rows.length) return;
    const up = this.db.prepare('INSERT INTO last_seen (label, ts, source) VALUES (?, ?, ?) ON CONFLICT(label) DO UPDATE SET ts = excluded.ts, source = excluded.source WHERE excluded.ts > last_seen.ts');
    // "Cup" from a photo and "cup" from the camera are one object: keep the spelling stored first
    const known = new Map((this.db.prepare('SELECT label FROM last_seen').all() as { label: string }[]).map((r) => [r.label.toLowerCase(), r.label]));
    for (const r of rows) {
      const label = known.get(r.label.toLowerCase()) ?? r.label;
      known.set(r.label.toLowerCase(), label);
      up.run(label, r.ts, source);
    }
    this.db.prepare('DELETE FROM last_seen WHERE ts < ?').run(Math.max(...rows.map((r) => r.ts)) - SEEN_MS);
  }
  /** Newest first. */
  lastSeen(since: number, limit = 30): { label: string; ts: number; source: string }[] {
    return this.db.prepare('SELECT label, ts, source FROM last_seen WHERE ts >= ? ORDER BY ts DESC LIMIT ?').all(since, limit) as { label: string; ts: number; source: string }[];
  }
  /** A habit the owner removed in the Console: never shown again (M24). */
  hideHabit(key: string, ts: number): void {
    this.db.prepare('INSERT OR REPLACE INTO hidden_habits (key, ts) VALUES (?, ?)').run(key, ts);
  }
  hiddenHabits(): Set<string> {
    return new Set((this.db.prepare('SELECT key FROM hidden_habits').all() as { key: string }[]).map((r) => r.key));
  }

  /** Settings saved on the admin page (brief 0034 C1): key → JSON value, over brain.env. */
  settings(): Record<string, unknown> {
    return Object.fromEntries((this.db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]).map((r) => [r.key, JSON.parse(r.value) as unknown]));
  }
  /** Saves one setting; `undefined` removes it (back to brain.env or the default). */
  setSetting(key: string, value: unknown, ts: number): void {
    if (value === undefined) this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    else this.db.prepare('INSERT OR REPLACE INTO settings (key, value, ts) VALUES (?, ?, ?)').run(key, JSON.stringify(value), ts);
  }

  /** One change made on the admin page (brief 0034 B5): never a secret; the newest 1000 stay. */
  audit(ts: number, action: string, target: string, before: string | null, after: string | null): void {
    this.db.prepare('INSERT INTO admin_audit (ts, action, target, before, after) VALUES (?, ?, ?, ?, ?)').run(ts, action, target, before, after);
    this.db.prepare('DELETE FROM admin_audit WHERE id <= (SELECT id FROM admin_audit ORDER BY id DESC LIMIT 1 OFFSET 1000)').run();
  }
  /** One Telegram alert (brief 0035 T6): level and title only, never the message; kept 30 days. */
  logAlert(ts: number, level: string, label: string, ok: boolean): void {
    this.db.prepare('INSERT INTO alerts (ts, level, label, ok) VALUES (?, ?, ?, ?)').run(ts, level, label, ok ? 1 : 0);
    this.db.prepare('DELETE FROM alerts WHERE ts < ?').run(ts - 30 * 86_400_000);
  }
  alerts(limit = 500): { ts: number; level: string; label: string; ok: boolean }[] {
    return (this.db.prepare('SELECT ts, level, label, ok FROM alerts ORDER BY ts DESC, rowid DESC LIMIT ?').all(limit) as { ts: number; level: string; label: string; ok: number }[]).map((r) => ({ ...r, ok: r.ok === 1 }));
  }

  auditLog(limit = 1000): AuditRow[] {
    return this.db.prepare('SELECT id, ts, action, target, before, after FROM admin_audit ORDER BY id DESC LIMIT ?').all(limit) as unknown as AuditRow[];
  }

  close(): void {
    this.db.close();
  }
}
