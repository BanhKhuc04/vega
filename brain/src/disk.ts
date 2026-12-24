/**
 * brain.db without waiting for the SD card. On 2026-12-24 a deploy kept the Pi's card busy and one INSERT (WAL,
 * synchronous=FULL: an fsync per commit) held the event loop for 68 s: the clock question behind it was dropped as stale.
 * So the brain reads and writes a copy in memory, and a worker thread repeats every write on the file, in the same order,
 * still with an fsync per commit: the file is always a true, older state of the memory, never a torn one. What a power cut
 * loses is what the card had not taken yet: milliseconds on a good day, the length of the stall on a bad one.
 */
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue, StatementSync } from 'node:sqlite';

/** The part of DatabaseSync the Store uses. */
export interface Sql {
  exec(sql: string): void;
  prepare(sql: string): Pick<StatementSync, 'run' | 'get' | 'all'>;
  close(): void;
}
export interface Unsaved {
  ms: number;
  writes: number;
  error: string | null;
}
/** One statement (no args: `exec`); a unit of several is one transaction. */
type Write = [sql: string, args?: SQLInputValue[]];

/** Longer than the stall measured (68 s). Docker's own stop limit may cut it shorter (`stop_grace_period`). */
const CLOSE_MS = 110_000;

// plain JavaScript in a string: the brain ships as one bundled file, so there is no second file to load.
// state[0]: units done; state[1]: 1 = the brain is stopping
const WRITER = `
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const state = new Int32Array(workerData.state);
let db = null, told = null;
const write = (unit) => {
  if (!db) (db = new DatabaseSync(workerData.path)).exec('PRAGMA busy_timeout = 2000');
  const tx = unit.length > 1;
  if (tx) db.exec('BEGIN');
  try {
    for (const [sql, args] of unit) args ? db.prepare(sql).run(...args) : db.exec(sql);
    if (tx) db.exec('COMMIT');
  } catch (e) {
    if (tx) try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }
};
parentPort.on('message', (unit) => {
  for (let last = false; unit; ) {
    try {
      write(unit);
      if (told) parentPort.postMessage({ ok: true });
      told = null;
      break;
    } catch (e) {
      if (e.message !== told) parentPort.postMessage({ error: (told = e.message), code: (e.errcode ?? 0) & 0xff });
      if (last) break;
      Atomics.wait(state, 1, 0, 1000);
      last = Atomics.load(state, 1) === 1; // stopping: one more try, then it is lost
    }
  }
  if (!unit) { try { db?.close(); } catch {} parentPort.close(); }
  Atomics.add(state, 0, 1);
  Atomics.notify(state, 0);
});`;

export class MemoryFirst implements Sql {
  private readonly mem = new DatabaseSync(':memory:');
  private readonly state = new Int32Array(new SharedArrayBuffer(8));
  private worker: Worker | null = null;
  private posted = 0;
  /** When each write still waiting was made (performance.now(): the Pi's clock jumps when it first gets the time). */
  private since: number[] = [];
  private error: string | null = null;
  private tx: Write[] | null = null;
  private closed = false;

  /** `path`: a database whose schema is up to date, not open anywhere else in this process. */
  constructor(
    private readonly path: string,
    private readonly log: (msg: string) => void,
    private readonly failed: (code: number, message: string) => void,
  ) {
    this.mem.prepare('ATTACH ? AS disk').run(path);
    const rows = <T>(sql: string) => this.mem.prepare(sql).all() as T[];
    // tables before their indexes ("table" > "index")
    for (const { sql } of rows<{ sql: string }>("SELECT sql FROM disk.sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type DESC")) this.mem.exec(sql);
    // sqlite_sequence last: the next id must be the same in both copies
    const tables = rows<{ name: string }>("SELECT name FROM disk.sqlite_master WHERE type = 'table' ORDER BY name = 'sqlite_sequence'");
    for (const { name } of tables) this.mem.exec(`DELETE FROM main."${name}"; INSERT INTO main."${name}" SELECT * FROM disk."${name}"`);
    this.mem.exec('DETACH disk');
  }

  /** Writes the file has not taken yet. */
  get waiting(): number {
    return this.posted - Atomics.load(this.state, 0);
  }

  /** How long the oldest waiting write has waited (ms) and the file's last error, for the health check; null when all is saved. */
  get unsaved(): Unsaved | null {
    this.since.splice(0, this.since.length - this.waiting);
    return this.since.length ? { ms: performance.now() - this.since[0]!, writes: this.since.length, error: this.error } : null;
  }

  exec(sql: string): void {
    this.mem.exec(sql);
    if (sql === 'BEGIN') this.tx = [];
    else if (sql === 'COMMIT' || sql === 'ROLLBACK') {
      if (sql === 'COMMIT' && this.tx?.length) this.post(this.tx);
      this.tx = null;
    } else this.write([sql]);
  }

  prepare(sql: string): Pick<StatementSync, 'run' | 'get' | 'all'> {
    const st = this.mem.prepare(sql);
    return {
      get: st.get.bind(st),
      all: st.all.bind(st),
      run: (...args: SQLInputValue[]) => {
        const r = st.run(...args); // a refused statement (a constraint) throws here and never reaches the file
        this.write([sql, args]);
        return r;
      },
    } as Pick<StatementSync, 'run' | 'get' | 'all'>;
  }

  private write(w: Write): void {
    if (this.tx) this.tx.push(w);
    else this.post([w]);
  }

  private post(unit: Write[] | null): void {
    if (!this.worker) {
      this.worker = new Worker(WRITER, { eval: true, workerData: { path: this.path, state: this.state.buffer } });
      this.worker.on('message', (m: { ok: true } | { error: string; code: number }) => {
        this.error = 'ok' in m ? null : m.error;
        if ('ok' in m) return this.log('[store] saving to disk works again');
        this.log(`[store] not saved to disk: ${m.error} (${this.waiting} waiting, still trying)`);
        this.failed(m.code, m.error);
      });
      this.worker.unref(); // after on(): listening holds the process open again
    }
    this.since.splice(0, this.since.length - this.waiting);
    this.since.push(performance.now());
    this.posted++;
    this.worker.postMessage(unit);
  }

  /** Blocks until the file has every write so far, at most `ms`; how many it still lacks. */
  flush(ms = CLOSE_MS): number {
    const end = Date.now() + ms;
    for (let left = ms; this.waiting > 0 && left > 0; left = end - Date.now()) Atomics.wait(this.state, 0, this.posted - this.waiting, left);
    return this.waiting;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.worker) {
      Atomics.store(this.state, 1, 1);
      Atomics.notify(this.state, 1);
      this.post(null);
      const lost = this.flush();
      if (lost) this.log(`[store] stopped with ${lost} writes not on disk`);
    }
    this.mem.close();
  }
}
