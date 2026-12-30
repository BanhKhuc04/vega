import { describe, expect, it } from 'vitest';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, corruptCopies, dayOf } from '../src/store';
import { Memory } from '../src/memory';
import { makeAgent } from './harness';

const owner = (text: string, id: string) => ({ id, text, origin: 'owner' as const });

describe('Store', () => {
  it('forgetting one item keeps the "nhớ là" line of another item that holds its words (finding 44c)', () => {
    const s = new Store(':memory:');
    const item = (text: string) => s.addMemory({ kind: 'event', level: 'normal', text, name: null, alias: null, pinned: false, created: 1, expires: null });
    const short = item('họp');
    item('họp nhóm thứ hai');
    const log = (id: string, text: string, answer: string, tools: string[]) => s.logCommand({ id, ts: 50, text, origin: 'owner', path: 'llm', answer, tools, llmCalls: 1 });
    log('UI-1', 'nhớ là họp', 'Đã nhớ', ['remember']);
    log('UI-2', 'nhớ là họp nhóm thứ hai', 'Đã nhớ', ['remember']);
    log('UI-3', 'mình nhớ gì', 'họp · họp nhóm thứ hai', ['memory_list']);
    s.deleteMemory(short.id);
    expect(s.lastCommands(10).map((c) => c.id)).toEqual(['UI-2']);
    // the reverse: forgetting the longer item takes its own line, though the shorter "họp" is in it (review of #174)
    const s2 = new Store(':memory:');
    const add = (text: string) => s2.addMemory({ kind: 'event', level: 'normal', text, name: null, alias: null, pinned: false, created: 1, expires: null });
    add('họp');
    const long = add('họp nhóm thứ hai');
    s2.logCommand({ id: 'UI-1', ts: 50, text: 'nhớ là họp', origin: 'owner', path: 'llm', answer: 'Đã nhớ', tools: ['remember'], llmCalls: 1 });
    s2.logCommand({ id: 'UI-2', ts: 50, text: 'nhớ là họp nhóm thứ hai', origin: 'owner', path: 'llm', answer: 'Đã nhớ', tools: ['remember'], llmCalls: 1 });
    s2.deleteMemory(long.id);
    expect(s2.lastCommands(10).map((c) => c.id)).toEqual(['UI-1']);
    s2.close();
    s.close();
  });

  it('moving a reminder that already fired does not re-arm it (finding 67)', () => {
    const s = new Store(':memory:');
    const r = s.addReminder(100, 'uống thuốc', 1);
    expect(s.moveReminder(r.id, 500)).toBe(true);
    expect(s.pendingReminders().map((x) => x.at)).toEqual([500]);
    s.cancelReminder(r.id); // stands in for the reminder firing: done = 1
    expect(s.moveReminder(r.id, 900)).toBe(false);
    expect(s.pendingReminders()).toEqual([]);
    s.close();
  });

  it('an event item that expires on its own (44b): its words leave the command log and the audit, as with "quên"', () => {
    const s = new Store(':memory:');
    const item = (text: string, expires: number | null, pinned = false) => s.addMemory({ kind: 'event', level: 'normal', text, name: null, alias: null, pinned, created: 1, expires });
    const old = item('họp với Lan thứ sáu', 100);
    const kept = item('đi khám răng thứ hai', 100, true); // pinned: never expires
    const log = (id: string, text: string, tools: string[]) => s.logCommand({ id, ts: 50, text, origin: 'owner', path: 'local', answer: '', tools, llmCalls: 0 });
    log('UI-1', 'nhớ là họp với Lan thứ sáu', ['remember']);
    log('UI-2', 'bật đèn', ['set_device']);
    s.audit(60, 'memory.edit', `#${old.id}`, 'họp với Lan thứ năm', 'họp với Lan thứ sáu');
    s.logMemorySent(70, 'UI-3', 'openai', [old.id]);
    expect(s.memories(99).map((m) => m.id)).toEqual([old.id, kept.id]);
    expect(s.memories(101).map((m) => m.id)).toEqual([kept.id]);
    expect(s.lastCommands(10).map((c) => c.id)).toEqual(['UI-2']);
    expect(s.auditLog().map((a) => [a.target, a.before, a.after])).toEqual([[`#${old.id}`, null, null]]);
    expect(s.memorySent().has(old.id)).toBe(false);
    s.close();
  });

  it('C4: "xoá nhật ký" leaves no app name in the database file or its WAL', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vega-brain-'));
    const path = join(dir, 'brain.db');
    const s = new Store(path);
    const t = Date.parse('2026-12-23T08:00:00+07:00');
    for (let i = 0; i < 50; i++) s.addPcMinute(`Zqxapp${i}`, t + i * 60_000);
    (s as unknown as { db: DatabaseSync }).db.exec('PRAGMA wal_checkpoint(PASSIVE)'); // some of it in brain.db, as after a day of use
    for (let i = 50; i < 60; i++) s.addPcMinute(`Zqxapp${i}`, t + i * 60_000);
    s.flush(); // the disk follows the memory
    const raw = () => [path, `${path}-wal`].filter(existsSync).map((f) => readFileSync(f).toString('latin1')).join('');
    expect(raw()).toContain('Zqxapp');
    expect(s.clearPcJournal()).toBe(60);
    s.flush();
    expect(raw()).not.toContain('Zqxapp');
    s.close();
    expect(raw()).not.toContain('Zqxapp');
    rmSync(dir, { recursive: true, force: true });
  });

  it('a broken data page past the header (finding 109): opens, is not moved aside, and quick_check names it at start', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vega-brain-'));
    const path = join(dir, 'brain.db');
    const s = new Store(path);
    expect(s.damaged).toBeNull();
    for (let i = 0; i < 400; i++) s.logCommand({ id: `UI-${i}`, ts: Date.now() - i * 60_000, text: `bật đèn ${i} `.repeat(8), origin: 'owner', path: 'local', answer: 'ok '.repeat(20), tools: ['set_device'], llmCalls: 0, ms: 5 });
    s.close(); // checkpointed into brain.db
    const fd = openSync(path, 'r+');
    writeSync(fd, Buffer.alloc(4096, 0xa5), 0, 4096, Math.floor(statSync(path).size / 4096 / 2) * 4096); // SD bit rot in one page
    closeSync(fd);
    const again = new Store(path);
    expect(again.corruptMovedTo).toBeNull(); // most of it still reads, and the backups are older: kept in place
    expect(again.damaged).toMatch(/malformed|corrupt|page|tree/i);
    again.close();
  });

  it('the file repeats the memory: same ids after a rolled back transaction and a restart, nothing left out', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vega-brain-'));
    const path = join(dir, 'brain.db');
    const s = new Store(path);
    s.saveConfigFile('scenes', 'a', 1);
    expect(() => s.addReadings([{ device: 'a/b', metric: 'temp', ts: 1, avg: 1, min: 1, max: 1 }, { device: 'a/b', metric: 'temp', ts: 2, avg: null as never, min: 1, max: 1 }])).toThrow();
    const gone = s.addReminder(10, 'x', 1);
    s.cancelReminder(gone.id);
    s.close();
    s.close(); // once more at exit: nothing to do
    const again = new Store(path);
    expect(again.configFile('scenes')).toMatchObject({ id: 1, text: 'a' });
    expect(again.readings('temp', 0, 10)).toEqual([]);
    expect(again.addReminder(20, 'y', 2).id).toBe(gone.id + 1); // AUTOINCREMENT remembers the deleted one
    again.close();
    const file = new DatabaseSync(path);
    expect(file.prepare('SELECT id, text FROM reminders').all()).toEqual([{ id: gone.id + 1, text: 'y' }]);
    expect(file.prepare('PRAGMA quick_check').get()).toEqual({ quick_check: 'ok' });
    file.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('a corrupt brain.db at start (finding 53): moved aside with its WAL, the brain starts on an empty one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vega-brain-'));
    const path = join(dir, 'brain.db');
    const junk = Buffer.alloc(8192, 0x41); // an SD card that lost a sector
    writeFileSync(path, junk);
    writeFileSync(`${path}-wal`, 'wal');
    const s = new Store(path, () => Date.parse('2026-12-12T02:15:30Z'));
    const to = join(dir, 'brain.db.corrupt-20261212T021530');
    expect(s.corruptMovedTo).toBe(to);
    expect(readFileSync(to)).toEqual(junk);
    expect(readFileSync(`${to}-wal`, 'utf8')).toBe('wal');
    s.logAlert(1, 'low', 'works', true);
    expect(s.alerts().map((a) => a.label)).toEqual(['works']);
    s.close();
    // a good database is left alone
    const again = new Store(path);
    expect(again.corruptMovedTo).toBeNull();
    expect(again.damaged).toBeNull();
    // main.ts opens a Store first, so the service's Store finds the db fine: the copy on disk is what health reads
    expect(corruptCopies(path)).toEqual([to]);
    expect(corruptCopies(':memory:')).toEqual([]);
    expect(again.alerts().map((a) => a.label)).toEqual(['works']);
    again.close();
    // any other error at open is not a corrupt file: nothing is moved, the brain still stops
    expect(() => new Store(dir)).toThrow();
    expect(existsSync(dir)).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it('Telegram alerts (brief 0035 T6): newest first, older than 30 days dropped', () => {
    const s = new Store(':memory:');
    const day = 86_400_000;
    s.logAlert(1_000 * day, 'urgent', 'Pi 3 under-voltage', true);
    s.logAlert(1_020 * day, 'normal', 'CI: build failed', false);
    expect(s.alerts().map((a) => a.label)).toEqual(['CI: build failed', 'Pi 3 under-voltage']);
    s.logAlert(1_031 * day, 'low', 'Morning briefing', true);
    expect(s.alerts()).toEqual([
      { ts: 1_031 * day, level: 'low', label: 'Morning briefing', ok: true },
      { ts: 1_020 * day, level: 'normal', label: 'CI: build failed', ok: false },
    ]);
    s.close();
  });

  it('the history query (by metric and time) and the command log (by time) use an index, not a scan of the table', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vega-brain-'));
    const path = join(dir, 'brain.db');
    new Store(path).close();
    const db = new DatabaseSync(path);
    const plan = (sql: string) => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join(' | ');
    expect(plan('SELECT device, metric, ts, avg, min, max FROM readings WHERE metric = 1 AND ts >= 1 AND ts < 2 ORDER BY ts')).toMatch(/USING INDEX readings_metric_ts/);
    expect(plan('SELECT * FROM commands ORDER BY ts DESC LIMIT 20')).toMatch(/USING INDEX commands_ts/);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps commands and LLM usage on disk, sums cost per local day', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vega-brain-'));
    const path = join(dir, 'brain.db');
    const t0 = new Date(2026, 10, 18, 23, 59).getTime();
    const s = new Store(path);
    s.logUsage({ ts: t0, commandId: 'a', task: 'router', provider: 'mock', model: 'm', tokensIn: 10, tokensOut: 2, usd: 0.01 });
    s.logUsage({ ts: t0 + 120_000, commandId: 'b', task: 'router', provider: 'mock', model: 'm', tokensIn: 10, tokensOut: 2, usd: 0.02 }); // next day
    s.logCommand({ id: 'a', ts: t0, text: 'x', origin: 'owner', path: 'llm', answer: 'y', tools: ['list_devices'], llmCalls: 1 });
    s.close();
    const again = new Store(path);
    expect(again.spentUsd(dayOf(t0))).toBeCloseTo(0.01, 10);
    expect(again.spentUsd(dayOf(t0 + 120_000))).toBeCloseTo(0.02, 10);
    expect(again.llmCallsFor('a')).toBe(1);
    expect(again.lastCommands()).toEqual([{ id: 'a', ts: t0, text: 'x', origin: 'owner', path: 'llm', answer: 'y', tools: ['list_devices'], llmCalls: 1, ms: null, speaker: null }]);
    again.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('processing time (brief 0035 T4): a database from before it gets the column, its rows read as null', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vega-brain-'));
    const path = join(dir, 'brain.db');
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE commands (id TEXT NOT NULL, ts INTEGER NOT NULL, day TEXT NOT NULL, text TEXT NOT NULL, origin TEXT NOT NULL, path TEXT NOT NULL, answer TEXT NOT NULL, tools TEXT NOT NULL, llm_calls INTEGER NOT NULL);
      INSERT INTO commands VALUES ('old', 1, '2026-12-01', 'bật đèn', 'owner', 'local', 'ok', '[]', 0);`);
    old.close();
    const s = new Store(path);
    s.logCommand({ id: 'new', ts: 2, text: 'tắt đèn', origin: 'owner', path: 'local', answer: 'ok', tools: [], llmCalls: 0, ms: 37 });
    expect(s.lastCommands().map((c) => [c.id, c.ms])).toEqual([
      ['new', 37],
      ['old', null],
    ]);
    s.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('an item edited on the admin page, then forgotten (finding 87)', () => {
  const owner = (text: string, id: string) => ({ id, text, origin: 'owner' as const });
  it('leaves neither wording in the command log', async () => {
    const store = new Store(':memory:');
    const memory = new Memory(store);
    const t = makeAgent({ deps: { memory, store } });
    await t.agent.handle(owner('nhớ là Lan thích hoa hồng', 'E-1'));
    await t.agent.handle(owner('bật đèn phòng khách', 'E-2'));
    const [row] = memory.all();
    store.editMemory(row!.id, { text: 'Lan thích hoa cúc', kind: row!.kind, level: row!.level, name: row!.name, alias: row!.alias, expires: row!.expires });
    expect(store.lastCommands(10).map((c) => c.id)).toEqual(['E-2']); // the old wording went with the edit
    expect(memory.forget({ id: row!.id }, 'vi').ok).toBe(true);
    expect(store.lastCommands(10).filter((c) => /Lan/.test(`${c.text} ${c.answer}`))).toEqual([]);
    expect(store.lastCommands(10).map((c) => c.id)).toEqual(['E-2']);
    store.close();
  });

  it('an edit that keeps the wording (only the level changed) keeps its "nhớ là" line', async () => {
    const store = new Store(':memory:');
    const memory = new Memory(store);
    const t = makeAgent({ deps: { memory, store } });
    await t.agent.handle(owner('nhớ là Lan thích hoa hồng', 'E-1'));
    const [row] = memory.all();
    store.editMemory(row!.id, { text: row!.text, kind: row!.kind, level: 'private', name: row!.name, alias: row!.alias, expires: row!.expires });
    expect(store.lastCommands(10).map((c) => c.id)).toEqual(['E-1']);
    store.close();
  });
});

describe('cost ledger and daily budget', () => {
  it('every LLM call is one ledger row with tokens and USD; local commands have none', async () => {
    const t = makeAgent();
    await t.agent.handle(owner('phòng mấy độ, bật đèn giúp', 'L-1'));
    await t.agent.handle(owner('với cái nóng thế này mình có nên mặc áo khoác không', 'Q-1'));
    expect(t.store.llmCallsFor('L-1')).toBe(0);
    // every logged command carries how long it took (brief 0035 T4)
    for (const c of t.store.lastCommands()) expect(c.ms).toBeGreaterThanOrEqual(0);
    expect(t.store.llmCallsFor('Q-1')).toBe(2);
    expect(t.store.spentUsd(dayOf(Date.now()))).toBeGreaterThan(0);
    // the screen gets today's totals after every LLM call
    expect(t.usage).toHaveLength(2);
    expect(t.usage.at(-1)).toMatchObject({ day: dayOf(Date.now()), calls: 2, budgetUsd: 0.5 });
    expect(t.usage.at(-1)!.spentUsd).toBeCloseTo(t.store.spentUsd(dayOf(Date.now())), 12);
    expect(t.usage.at(-1)!.tokensIn).toBeGreaterThan(0);
    expect(t.store.lastCommands().map((c) => [c.id, c.path, c.llmCalls])).toEqual([
      ['Q-1', 'llm', 2],
      ['L-1', 'local', 0],
    ]);
  });

  it('over the daily cap: local only, BUDGET chip once a day; local commands still work', async () => {
    let now = new Date(2026, 10, 18, 9, 0).getTime();
    const t = makeAgent({ config: { budgetUsdDay: 0.000001 }, deps: { now: () => now } });
    const first = await t.agent.handle(owner('kể chuyện cười', 'Q-1')); // spends past the cap
    expect(first.path).toBe('llm');
    const n = t.llm.calls;
    const q2 = await t.agent.handle(owner('trời hôm nay có đẹp không', 'Q-2'));
    const q3 = await t.agent.handle(owner('kể chuyện ma', 'Q-3'));
    expect(t.llm.calls).toBe(n); // no further LLM calls
    expect(q2).toMatchObject({ path: 'budget', answer: 'Hết ngân sách AI hôm nay: chỉ chạy lệnh cục bộ.' });
    expect(q3.path).toBe('budget');
    const budgetChips = t.thinks().filter((s) => s.data?.chips?.some((c) => c.label === 'BUDGET'));
    expect(budgetChips).toHaveLength(1);
    expect(await t.agent.handle(owner('bật đèn', 'L-1'))).toMatchObject({ path: 'local', answer: 'Đã bật đèn phòng khách' });
    now += 24 * 3600_000; // a new day: the AI is back
    expect((await t.agent.handle(owner('kể chuyện cười', 'Q-4'))).path).toBe('llm');
  });
});
