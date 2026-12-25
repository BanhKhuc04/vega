import { describe, expect, it } from 'vitest';
import { parseScene } from '@vega/contract';
import { HealthWatch, ago } from '../src/health';
import type { HealthDeps } from '../src/health';

const MIN = 60_000;
const T0 = Date.parse('2026-11-21T10:00:00Z');

function watch(opts: { disk?: number | null; backupMaxH?: number; phoneError?: () => string | null; dbCorrupt?: () => string | null; dbDamaged?: () => string | null; dbUnsaved?: HealthDeps['dbUnsaved']; t0?: number; publish?: (p: { key: string; title: string }[]) => void } = {}) {
  let now = opts.t0 ?? T0;
  const alerts: { title: string; label: string }[] = [];
  const logs: string[] = [];
  const disk = { pct: opts.disk === undefined ? 50 : opts.disk };
  const w = new HealthWatch({
    backupMaxH: opts.backupMaxH ?? 36,
    notify: (s, label) => {
      const r = parseScene({ v: 1, ...s });
      if (!r.ok) throw new Error(r.error);
      alerts.push({ title: (s.data as { title: string }).title, label });
    },
    log: (m) => logs.push(m),
    diskFreePct: () => disk.pct,
    ...(opts.phoneError && { phoneError: opts.phoneError }),
    ...(opts.dbCorrupt && { dbCorrupt: opts.dbCorrupt }),
    ...(opts.dbDamaged && { dbDamaged: opts.dbDamaged }),
    ...(opts.dbUnsaved && { dbUnsaved: opts.dbUnsaved }),
    ...(opts.publish && { publish: opts.publish }),
    now: () => now,
  });
  const at = (iso: number) => new Date(iso).toISOString();
  const services = (restarts = 0, health = 'healthy', state = 'running') =>
    JSON.stringify({ v: 1, ts: at(now), services: [{ name: 'vega-brain', state, health, restarts }, { name: 'mosquitto', state: 'running', health: 'healthy', restarts: 0 }] });
  const backup = (ok = true, ts = now) => JSON.stringify({ v: 1, ts: at(ts), ok, offsite: true, bytes: 1234 });
  return { w, alerts, logs, disk, services, backup, tick: (ms: number) => void (now += ms), now: () => now };
}

describe('HealthWatch', () => {
  it('a corrupt brain.db moved aside at start: one Alert that names the file and the restore', () => {
    const h = watch({ dbCorrupt: () => '/data/brain.db.corrupt-20261212T021530' });
    h.w.onHealth(h.services());
    h.w.onBackup(h.backup());
    h.w.check();
    h.w.check();
    expect(h.alerts.map((a) => a.title)).toEqual(['brain.db was corrupt']);
    expect(h.w.problems()[0]!.detail).toContain('brain.db.corrupt-20261212T021530');
    expect(h.w.problems()[0]!.detail).toContain('setup.sh --restore');
  });

  it('a brain.db that fails quick_check at start (finding 109): one Alert that says it is corrupt and to restore', () => {
    const h = watch({ dbDamaged: () => 'database disk image is malformed' });
    h.w.onHealth(h.services());
    h.w.onBackup(h.backup());
    h.w.check();
    h.w.check();
    expect(h.alerts.map((a) => a.title)).toEqual(['brain.db is corrupt']);
    expect(h.w.problems()[0]!.detail).toContain('database disk image is malformed');
    expect(h.w.problems()[0]!.detail).toContain('run setup.sh --restore');
  });

  it('brain.db takes no write for more than 5 minutes: one Alert with the reason; a shorter stall says nothing', () => {
    let unsaved: ReturnType<NonNullable<HealthDeps['dbUnsaved']>> = { ms: 5 * MIN, writes: 9, error: null };
    const h = watch({ dbUnsaved: () => unsaved });
    h.w.onHealth(h.services());
    h.w.onBackup(h.backup());
    h.w.check();
    expect(h.alerts).toEqual([]);
    unsaved = { ms: 7 * MIN, writes: 12, error: 'attempt to write a readonly database' };
    h.w.check();
    h.w.check();
    expect(h.alerts.map((a) => a.title)).toEqual(['brain.db is not being saved']);
    expect(h.w.problems()[0]!.detail).toMatch(/for 7 min \(attempt to write a readonly database\): 12 are only in memory and a restart loses them/);
    unsaved = null;
    h.w.check();
    expect(h.logs.at(-1)).toBe('[health] cleared: brain.db is not being saved');
  });

  it('a flapping healthcheck (finding 51): one urgent Alert, again only after 15 minutes clear; a new problem at once', () => {
    const h = watch();
    h.w.onBackup(h.backup());
    const voice = (health: string) => JSON.stringify({ v: 1, ts: new Date(h.now()).toISOString(), services: [{ name: 'vega-voice', state: 'running', health, restarts: 0 }] });
    for (let i = 0; i < 20; i++) {
      h.tick(MIN);
      h.w.onHealth(voice(i % 2 ? 'healthy' : 'unhealthy'));
      h.w.check();
    }
    expect(h.alerts.map((a) => a.title)).toEqual(['vega-voice down']);
    expect(h.logs.filter((l) => l.includes('no new alert'))).toHaveLength(9);
    h.disk.pct = 5; // a different problem while voice is still flapping: alerts at once
    h.w.check();
    expect(h.alerts.map((a) => a.title)).toEqual(['vega-voice down', 'disk almost full']);
    for (let i = 0; i < 15; i++) {
      h.tick(MIN);
      h.w.onHealth(voice('healthy'));
      h.w.check();
    }
    h.w.onHealth(voice('unhealthy'));
    h.w.check();
    expect(h.alerts.map((a) => a.title)).toEqual(['vega-voice down', 'disk almost full', 'vega-voice down']);
  });

  it('a different problem under the same key alerts at once: backup too old, cleared, then backup failed', () => {
    const h = watch();
    h.w.onBackup(h.backup());
    h.tick(37 * 60 * MIN);
    h.w.check();
    h.w.onBackup(h.backup());
    h.w.check();
    h.tick(5 * MIN);
    h.w.onBackup(h.backup(false));
    h.w.check();
    expect(h.alerts.map((a) => a.title).filter((t) => t.startsWith('backup'))).toEqual(['backup too old', 'backup failed']);
  });

  it('a problem that changes title without clearing alerts again (finding 51b): backup too old, then failed', () => {
    const h = watch();
    h.w.onBackup(h.backup());
    h.tick(37 * 60 * MIN);
    h.w.check();
    h.w.onBackup(h.backup(false, h.now() - 37 * 60 * MIN)); // still old, and now failed too
    h.w.check();
    h.w.check(); // the same problem: no repeat
    expect(h.alerts.map((a) => a.title).filter((t) => t.startsWith('backup'))).toEqual(['backup too old', 'backup failed']);
    expect(h.logs).toContain('[health] cleared: backup too old');
  });

  it('all fine: no alert, a short /status line', () => {
    const h = watch();
    h.w.onHealth(h.services());
    h.w.onBackup(h.backup());
    h.w.check();
    expect(h.alerts).toEqual([]);
    expect(h.w.summary()).toBe('services 2/2 ok · disk 50% free · backup 0 min ago');
  });

  it('an unhealthy container: one Alert, not repeated, logged when it clears', () => {
    const h = watch();
    h.w.onBackup(h.backup());
    h.w.onHealth(h.services(0, 'unhealthy'));
    h.w.check();
    h.w.check();
    expect(h.alerts.map((a) => a.title)).toEqual(['vega-brain down']);
    h.w.onHealth(h.services());
    h.w.check();
    expect(h.logs.at(-1)).toBe('[health] cleared: vega-brain down');
    expect(h.w.problems()).toEqual([]);
  });

  it('3 restarts within 10 minutes is a problem, spread over an hour is not', () => {
    const h = watch();
    h.w.onBackup(h.backup());
    h.w.onHealth(h.services(5));
    h.tick(4 * MIN);
    h.w.onHealth(h.services(8));
    expect(h.w.problems().map((p) => p.key)).toEqual(['restart-vega-brain']);
    const slow = watch();
    slow.w.onBackup(slow.backup());
    for (let i = 0; i <= 6; i++) {
      slow.w.onHealth(slow.services(i));
      slow.tick(11 * MIN);
    }
    slow.w.onHealth(slow.services(7));
    expect(slow.w.problems()).toEqual([]);
  });

  it('silence from health.sh for 5 minutes is reported', () => {
    const h = watch();
    h.w.onBackup(h.backup());
    h.w.onHealth(h.services());
    h.tick(6 * MIN);
    expect(h.w.problems().map((p) => p.key)).toEqual(['health-stale']);
  });

  it('disk under 10% free', () => {
    const h = watch({ disk: 8.5 });
    h.w.onHealth(h.services());
    h.w.onBackup(h.backup());
    expect(h.w.problems().map((p) => p.key)).toEqual(['disk']);
  });

  it('80 °C for 2 minutes, not a short peak', () => {
    const h = watch();
    h.w.onHealth(h.services());
    h.w.onBackup(h.backup());
    h.w.onTemp(81);
    h.tick(MIN);
    h.w.onTemp(82);
    expect(h.w.problems()).toEqual([]);
    h.tick(MIN);
    h.w.onHealth(h.services());
    expect(h.w.problems().map((p) => p.key)).toEqual(['hot']);
    h.w.onTemp(70);
    expect(h.w.problems()).toEqual([]);
  });

  it('backup: failed, too old, or never once the window has passed', () => {
    const h = watch();
    h.w.onHealth(h.services());
    h.w.onBackup(h.backup(false));
    expect(h.w.problems()[0]).toMatchObject({ key: 'backup', title: 'backup failed' });
    h.w.onBackup(h.backup(true, h.now() - 37 * 60 * MIN));
    expect(h.w.problems()[0]).toMatchObject({ key: 'backup', title: 'backup too old' });
    const none = watch({ backupMaxH: 1 });
    none.tick(61 * MIN);
    none.w.onHealth(none.services());
    expect(none.w.problems().map((p) => p.title)).toEqual(['no backup']);
  });

  it('an offsite copy that fails is an Alert; no remote configured is not', () => {
    const h = watch();
    h.w.onHealth(h.services());
    h.w.onBackup(JSON.stringify({ v: 1, ts: new Date(h.now()).toISOString(), ok: true, offsite: false, bytes: 1234 }));
    h.w.check();
    expect(h.alerts).toEqual([]); // no RCLONE_REMOTE: nothing to report
    h.w.onBackup(JSON.stringify({ v: 1, ts: new Date(h.now()).toISOString(), ok: true, offsite: false, bytes: 1234, error: 'offsite copy failed: rclone missing, its token expired or the remote is full' }));
    h.w.check();
    expect(h.alerts.map((a) => a.title)).toEqual(['offsite backup failing']);
    h.w.check();
    expect(h.alerts).toHaveLength(1); // once, not every check
  });

  it('ignores payloads outside the contract', () => {
    const h = watch();
    expect(h.w.onHealth('{"v":1,"services":"x"}')).toBe(false);
    expect(h.w.onBackup('not json')).toBe(false);
  });

  it('ago', () => {
    expect([ago(0), ago(59 * MIN), ago(3 * 60 * MIN), ago(72 * 60 * MIN)]).toEqual(['0 min', '59 min', '3 h', '3 d']);
  });
});

describe('HealthWatch: the Pi 3 watchdog and phone alerts (M10)', () => {
  const beat = (ms: number) => JSON.stringify({ v: 1, ts: new Date(ms).toISOString() });
  const fine = (h: ReturnType<typeof watch>) => {
    h.w.onHealth(h.services());
    h.w.onBackup(h.backup());
  };

  it('no watchdog installed: nothing to report', () => {
    const h = watch();
    fine(h);
    h.tick(60 * MIN);
    fine(h);
    h.w.check();
    expect(h.alerts).toEqual([]);
    expect(h.w.summary()).not.toContain('watchdog');
  });

  it('heartbeat older than 5 minutes: one Alert, cleared when it beats again', () => {
    const h = watch();
    fine(h);
    expect(h.w.onWatch(beat(h.now()))).toBe(true);
    h.w.check();
    expect(h.w.summary()).toContain('watchdog ok');
    h.tick(6 * MIN);
    fine(h);
    h.w.check();
    h.tick(MIN);
    fine(h);
    h.w.check();
    expect(h.alerts.map((a) => a.title)).toEqual(['Pi 3 watchdog silent']);
    expect(h.w.summary()).toContain('watchdog silent');
    h.w.onWatch(beat(h.now()));
    h.w.check();
    expect(h.logs.some((l) => l.includes('cleared: Pi 3 watchdog silent'))).toBe(true);
    expect(h.w.snapshot().watchAt).toBe(h.now());
  });

  it('a stale retained heartbeat counts by its own time, not when it arrived', () => {
    const h = watch();
    fine(h);
    h.w.onWatch(beat(h.now() - 30 * MIN));
    h.w.check();
    expect(h.alerts.map((a) => a.title)).toEqual(['Pi 3 watchdog silent']);
  });

  it('rejects a heartbeat outside the contract', () => {
    expect(watch().w.onWatch('{"v":1}')).toBe(false);
  });

  it("the Pi 3's own health (v20): under-voltage since boot is one Alert; a v9 beat has none of it", () => {
    const h = watch();
    fine(h);
    expect(h.w.onWatch(beat(h.now()))).toBe(true);
    expect(h.w.snapshot().watch).toEqual({ tempC: null, memPct: null, throttled: null });
    h.w.onWatch(JSON.stringify({ v: 1, ts: new Date(h.now()).toISOString(), throttled: 0x50000, temp_c: 42.9, mem_pct: 31 }));
    h.w.check();
    h.w.check();
    expect(h.alerts.map((a) => a.title)).toEqual(['Pi 3 under-voltage']);
    expect(h.w.problems()[0]!.detail).toContain('since it booted');
    expect(h.w.snapshot().watch).toEqual({ tempC: 42.9, memPct: 31, throttled: 0x50000 });
    // throttling alone (bit 18) is not under-voltage
    h.w.onWatch(JSON.stringify({ v: 1, ts: new Date(h.now()).toISOString(), throttled: 0x40000 }));
    expect(h.w.problems()).toEqual([]);
    h.w.onWatch(JSON.stringify({ v: 1, ts: new Date(h.now()).toISOString(), throttled: 1 }));
    expect(h.w.problems()[0]!.detail).toContain('short of power now');
    expect(h.w.onWatch(JSON.stringify({ v: 1, ts: new Date(h.now()).toISOString(), mem_pct: 140 }))).toBe(false);
  });

  it('phone alerts failing: one Alert, listed in /status', () => {
    let err: string | null = 'HTTP 401';
    const h = watch({ phoneError: () => err });
    fine(h);
    h.w.check();
    h.w.check();
    expect(h.alerts.map((a) => a.title)).toEqual(['Telegram alerts failing']);
    expect(h.w.summary()).toContain('Telegram alerts failing');
    err = null;
    expect(h.w.problems()).toEqual([]);
  });
});

describe('HealthWatch: an open problem rings again every day at 09:00 (stability review P0 #3)', () => {
  const beat = (ms: number) => JSON.stringify({ v: 1, ts: new Date(ms).toISOString() });
  // local time: the reminder goes by the Pi's clock (TZ in docker-compose.yml)
  const local = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime();
  const until = (h: ReturnType<typeof watch>, end: number, beating = false) => {
    while (h.now() < end) {
      h.tick(10 * MIN);
      if (beating) h.w.onWatch(beat(h.now()));
      h.w.onHealth(h.services());
      h.w.onBackup(h.backup());
      h.w.check();
    }
  };

  it('a silent watchdog: one Alert, then one a day at 09:00 until it beats again; the open list is published', () => {
    const lists: { key: string; title: string }[][] = [];
    const h = watch({ t0: local(23, 20), publish: (p) => lists.push(p) });
    h.w.onHealth(h.services());
    h.w.onBackup(h.backup());
    h.w.onWatch(beat(h.now()));
    h.w.check();
    expect(lists).toEqual([[]]); // the first check clears a stale retained list
    until(h, local(24, 8, 50));
    expect(h.alerts.map((a) => a.title)).toEqual(['Pi 3 watchdog silent']);
    expect(lists).toEqual([[], [{ key: 'watch', title: 'Pi 3 watchdog silent' }]]); // sent when it changes, not every minute
    until(h, local(24, 9, 0));
    expect(h.alerts).toHaveLength(2);
    expect(h.logs.at(-1)).toContain('still open after 13 h: Pi 3 watchdog silent');
    until(h, local(25, 8, 50));
    expect(h.alerts).toHaveLength(2);
    until(h, local(25, 9, 0));
    expect(h.alerts).toHaveLength(3);
    h.w.onWatch(beat(h.now()));
    h.w.check();
    expect(lists.at(-1)).toEqual([]);
    until(h, local(26, 10, 0), true);
    expect(h.alerts).toHaveLength(3);
  });

  it('a problem open less than 3 hours at 09:00 waits for the next day: its first Alert just rang', () => {
    const h = watch({ t0: local(24, 8, 20) });
    h.w.onHealth(h.services());
    h.w.onBackup(h.backup());
    h.w.onWatch(beat(h.now()));
    h.w.check();
    until(h, local(24, 23, 0));
    expect(h.alerts).toHaveLength(1);
    until(h, local(25, 9, 0));
    expect(h.alerts).toHaveLength(2);
  });

  it('republish sends the same list again at the next check (a broker that lost it)', () => {
    const lists: unknown[] = [];
    const h = watch({ publish: (p) => lists.push(p) });
    h.w.check();
    h.w.check();
    h.w.republish();
    h.w.check();
    expect(lists).toEqual([[], []]);
  });
});

describe('HealthWatch: three levels (contract v30)', () => {
  const HOUR = 60 * MIN;
  const rig = (over: Partial<HealthDeps> = {}) => {
    let now = new Date(2026, 11, 14, 12).getTime();
    const sent: { level?: string; text: string }[] = [];
    const w = new HealthWatch({
      backupMaxH: 36, lang: 'vi', log: () => {}, diskFreePct: () => 50, now: () => now, ...over,
      notify: (s) => sent.push({ level: s.level, text: `${(s.data as { title: string }).title}: ${(s.data as { error: string }).error}` }),
    });
    const fine = () => {
      w.onHealth(JSON.stringify({ v: 1, ts: new Date(now).toISOString(), services: [{ name: 'vega-brain', state: 'running', health: 'healthy', restarts: 0 }] }));
      w.onBackup(JSON.stringify({ v: 1, ts: new Date(now).toISOString(), ok: true, offsite: true, bytes: 1 }));
    };
    fine();
    return { w, sent, fine, tick: (ms: number) => void (now += ms), at: () => now };
  };

  it('"Pi 3 im lặng": needs a look when it is new, known after a day, never urgent; it goes by the last heartbeat, not by the restart of the brain', () => {
    const r = rig();
    r.w.onWatch(JSON.stringify({ v: 1, ts: new Date(r.at() - 10 * MIN).toISOString() }));
    r.w.check();
    expect(r.w.problems()).toMatchObject([{ key: 'watch', title: 'Pi 3 im lặng', level: 'medium' }]);
    r.tick(21 * HOUR); // 09:00 the next day
    r.fine();
    r.w.check();
    r.tick(24 * HOUR);
    r.fine();
    r.w.check();
    expect(r.sent.map((s) => s.level)).toEqual(['medium', 'medium', 'normal']);
    expect(r.sent[2]!.text).toMatch(/^Pi 3 im lặng: Lần cuối em thấy Pi 3 là \d\d:\d\d \d+\/\d+: .*Kiểm tra nguồn và Wi-Fi của Pi 3\.$/);
    const again = rig();
    again.w.onWatch(JSON.stringify({ v: 1, ts: new Date(again.at() - 11 * 24 * HOUR).toISOString() }));
    again.w.check();
    expect(again.sent).toMatchObject([{ level: 'normal', text: expect.stringMatching(/Lần cuối em thấy Pi 3 là \d\d:\d\d \d+\/\d+:/) }]);
  });

  it('data being lost is urgent and comes first; a day later it needs a look, like something new', () => {
    const r = rig({ diskFreePct: () => 5, dbDamaged: () => 'malformed' });
    r.w.check();
    expect(r.w.problems().map((p) => [p.key, p.level])).toEqual([['db-damaged', 'high'], ['disk', 'medium']]);
    r.tick(25 * HOUR);
    r.fine();
    expect(r.w.problems().map((p) => [p.key, p.level])).toEqual([['db-damaged', 'medium'], ['disk', 'normal']]);
  });

  it('every problem is said in Vietnamese', () => {
    let clock = 0;
    const all: string[] = [];
    const collect = (over: Partial<HealthDeps>, act: (r: ReturnType<typeof rig>) => void = () => {}) => {
      const r = rig(over);
      act(r);
      for (const p of r.w.problems()) all.push(p.key, `${p.title} ${p.detail}`);
      clock++;
    };
    const msg = (o: object) => JSON.stringify({ v: 1, ts: '2026-12-14T05:00:00Z', ...o });
    collect({ diskFreePct: () => 5, phoneError: () => 'HTTP 401', dbCorrupt: () => '/data/x', dbDamaged: () => 'malformed', dbUnsaved: () => ({ ms: 7 * MIN, writes: 2, error: null }) });
    collect({}, (r) => r.tick(10 * MIN));
    collect({}, (r) => (r.w.onHealth(msg({ services: [{ name: 'vega-ui', state: 'exited', health: 'none', restarts: 0 }] })), r.w.onHealth(msg({ services: [{ name: 'vega-ui', state: 'exited', health: 'none', restarts: 4 }] })), r.w.onTemp(85), r.tick(3 * MIN)));
    collect({}, (r) => r.w.onWatch(JSON.stringify({ v: 1, ts: new Date(r.at()).toISOString(), throttled: 1 })));
    collect({}, (r) => r.w.onWatch(msg({ ts: '2026-12-01T05:00:00Z' })));
    for (const b of [{ ok: false, offsite: false }, { ok: true, offsite: false, error: 'đầy' }]) collect({}, (r) => r.w.onBackup(JSON.stringify({ v: 1, ts: new Date(r.at()).toISOString(), ...b })));
    collect({}, (r) => (r.tick(40 * HOUR), r.w.onHealth(msg({ services: [] }))));
    expect(clock).toBe(8);
    expect(new Set(all.filter((_, i) => i % 2 === 0))).toEqual(new Set(['db-corrupt', 'db-damaged', 'db-unsaved', 'disk', 'phone', 'health-stale', 'svc-vega-ui', 'restart-vega-ui', 'hot', 'watch-power', 'watch', 'backup', 'backup-offsite']));
    for (const text of all.filter((_, i) => i % 2)) expect(text).not.toMatch(/\b(the|is|was|for|last|no|silent|failed|days?|min)\b/i);
  });
});
