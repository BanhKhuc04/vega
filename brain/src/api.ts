/**
 * JSON API of the admin page (brief 0034; the Console of M8, brief 0013 B7–B9), on the brain's HTTP server next to
 * /voice/stt; nginx forwards /api/*.
 * Every route needs `Authorization: Bearer <CONSOLE_TOKEN>`. It reads SQLite and the registry. It writes commands, which go
 * through the same queue, router and checks as one typed on the screen, and the scenes and rules the owner edits (brief
 * 0034 Y1–Y3, checked by the start-up parsers first). It never runs a shell.
 */
import { HISTORY_METRICS, PI_METRICS } from './history';
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Config } from './config';
import type { HealthWatch } from './health';
import type { Memory } from './memory';
import type { Locator } from './locate';
import { fold } from './text';
import { cap, doors, plants, roomLabel } from './registry';
import type { Device, Registry } from './registry';
import { dayOf } from './store';
import { nextRepeat, repeatText } from './remind';
import { LATE_DAYS, atDay, mondayOf, newClasses, readTimetable, toMs } from './study';
import type { Visitors } from './visitors';
import { habits } from './home';
import { JSONL_SYSTEM, toJsonl } from './examples';
import { SETS, deletePhotos, markUnclear, safeLabel, savePhoto, setCounts } from './vision-set';
import type { TeachCheck, TeachStatus } from './vision';
import type { VisionSetName } from './vision-set';
import type { Store } from './store';
import { MAX_CONFIG, checkConfig } from './config-files';
import type { ConfigFiles, ConfigName } from './config-files';
import { secrets } from './settings';
import type { Settings } from './settings';
import { CONTRACT_VERSION, OPS_SERVICES } from '@vega/contract';
import { isOpsService } from './ops';
import type { Ops } from './ops';
import type { Modules } from './modules';
import type { Part } from './parts';

const MAX_BODY = 4096;
/** A pasted timetable (docker/nginx.conf has the same limit for its route). */
const MAX_TIMETABLE = 16_384;

export interface ApiDeps {
  config: Config;
  store: Store;
  registry: Registry;
  health: HealthWatch | null;
  locator: Locator | null;
  /** What VEGA remembers (M9): the Console lists it; changes go through `command` like any other. */
  memory?: Memory | null;
  /** Guest mode (M21): the Console shows it; the button sends "có khách" / "hết khách" through `command`. */
  visitors?: Visitors | null;
  /** M27: photos the owner takes to teach and test object recognition; null = off (no camera, or an in-memory database). */
  visionSet?: {
    dir: string;
    capture(): Promise<Buffer>;
    reload?(): Promise<void>;
    /** Brief 0029: what vega-vision learned (null: no embedding model). */
    teach?(): Promise<TeachStatus | null>;
    /** Brief 0029: the vision model's verdict on a teach photo (null: not asked). */
    check?(jpeg: Buffer, label: string): Promise<TeachCheck | null>;
  } | null;
  /** Brief 0034 Y1–Y4: scenes.yaml and rules.yaml as edited on the page, devices.yaml to read; null = off. */
  configFiles?: ConfigFiles | null;
  /** Brief 0034 C1–C4: the brain settings the page may change; null = off. */
  settings?: Settings | null;
  /** Brief 0034 O1–O4: restarts a container through infra/pi/ops.sh; null = off. */
  ops?: Ops | null;
  /** Brief 0041: what pc-agent last said about itself on `pc_state`, or null. */
  pc?: () => { online: boolean; agent?: string; contract?: number; host?: string; at: number | null } | null;
  /** Every part of VEGAS on the Pi and the PC, up or not (parts.ts). */
  parts?: () => Part[];
  /** Brief 0034 §6: optional features, on and off; null = off. */
  modules?: Modules | null;
  /** Called after a setting changed: the usage chip shows a new budget, the mood turns off, at once. */
  onSetting?: () => void;
  /** Runs a command as the owner (the Console's two actions: cancel a reminder, switch a device) and returns the answer. */
  command(text: string): Promise<{ id: string; answer: string }>;
  now?: () => number;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** Constant-time comparison of the bearer token. */
export function authorized(header: string | undefined, token: string): boolean {
  const m = /^Bearer (\S+)$/.exec(header ?? '');
  if (!m) return false;
  const a = Buffer.from(m[1]!);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Integer query parameter within [min, max]; the default when absent; null when present but wrong. */
function intParam(q: URLSearchParams, name: string, def: number, min: number, max: number): number | null {
  const v = q.get(name);
  if (v === null) return def;
  if (!/^\d{1,4}$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= max ? n : null;
}

/** The JSON body, or undefined when it is not JSON. Over `max` bytes it answers 413 itself and never resolves. */
function readJson(req: IncomingMessage, res: ServerResponse, max = MAX_BODY): Promise<unknown> {
  return new Promise((resolve) => {
    let size = 0;
    let over = false;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      // read on and drop, so the client gets the answer instead of a reset connection; a client that keeps sending is cut off
      if (over) return void (size > max + 1_000_000 && req.destroy());
      if (size > max) {
        over = true;
        chunks.length = 0;
        json(res, 413, { error: `body too large (max ${max} bytes)` });
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (over) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve(undefined);
      }
    });
    req.on('error', () => !over && resolve(undefined)); // after a 413 the answer is already out
  });
}

/** Handles `/api/*`. */
export function handleApi(req: IncomingMessage, res: ServerResponse, d: ApiDeps): void {
  const token = d.config.consoleToken;
  if (!token) return json(res, 503, { error: 'off' });
  if (!authorized(req.headers.authorization, token)) return json(res, 401, { error: 'unauthorized' });
  const url = new URL(req.url ?? '/', 'http://x');
  const now = (d.now ?? Date.now)();
  const route = `${req.method} ${url.pathname}`;
  const cm = /^\/api\/config\/(scenes|rules|pc|devices)(?:\/(check|history|restore))?$/.exec(url.pathname);
  if (cm) return configRoute(req, res, d, cm[1] as ConfigName, cm[2] ?? '');
  switch (route) {
    case 'GET /api/overview': {
      const day = dayOf(now);
      const u = d.store.usageOn(day);
      const all = d.registry.all();
      const l = d.locator?.latest;
      return json(res, 200, {
        now,
        pi: d.registry.pi,
        usage: { day, usd: u.usd, budgetUsd: d.config.budgetUsdDay, calls: u.calls },
        health: d.health?.snapshot() ?? null,
        presence: l ? { home: d.locator!.atHome, device: l.device, updated: l.ts } : null,
        devices: { online: all.filter((x) => x.online).length, total: all.length },
        reminders: d.store.pendingReminders().length,
      });
    }
    case 'GET /api/devices':
      return json(
        res,
        200,
        d.registry.all().map((x) => ({
          key: x.key,
          room: cap(roomLabel(d.registry, x.room, 'vi')),
          name: x.name ?? x.aliases[0] ?? x.id,
          kind: x.kind,
          online: x.online,
          updated: x.updated,
          ...(x.on !== undefined && { on: x.on, risk: x.risk ?? 'high', phrase: `${fold(x.roomName ?? x.room)} ${fold(x.id)}` }),
          ...(x.tempC !== undefined && { tempC: x.tempC }),
          ...(x.humidity !== undefined && { humidity: x.humidity }),
          ...(x.co2Ppm !== undefined && { co2Ppm: x.co2Ppm }),
          ...(x.presence !== undefined && { presence: x.presence }),
          // the infrared air conditioner (brief 0032): what VEGAS last sent, not read from the unit
          ...((x.power !== undefined || x.acProtocol !== undefined) && { ac: { power: x.power ?? null, mode: x.mode ?? null, targetC: x.targetC ?? null, fanSpeed: x.fanSpeed ?? null, learned: !!x.acProtocol } }),
        })),
      );
    case 'GET /api/history': {
      const hours = intParam(url.searchParams, 'hours', 24, 1, 2160);
      if (hours === null) return json(res, 400, { error: 'hours must be 1-2160' });
      const series = new Map<string, { device: string; metric: string; points: [number, number][] }>();
      for (const metric of [...HISTORY_METRICS, ...PI_METRICS])
        for (const r of d.store.readings(metric, now - hours * 3_600_000, now)) {
          const k = `${r.device}|${metric}`;
          if (!series.has(k)) series.set(k, { device: r.device, metric, points: [] });
          series.get(k)!.points.push([r.ts, r.avg]);
        }
      return json(res, 200, { series: [...series.values()] });
    }
    case 'GET /api/home': {
      // the plant waterers and the door lock (M19); their buttons send ordinary commands, so unlocking still waits for "yes"
      const base = (x: Device) => ({ key: x.key, room: cap(roomLabel(d.registry, x.room, 'vi')), name: x.name ?? x.aliases[0] ?? x.id, online: x.online, updated: x.updated });
      const who = (f: number | null) => (f === null ? null : (d.config.fingers[f] ?? null));
      return json(res, 200, {
        plants: plants(d.registry).map((x) => ({ ...base(x), soilPct: x.soilPct ?? null, watering: x.watering ?? false, tankEmpty: x.tankEmpty ?? false })),
        doors: doors(d.registry).map((x) => ({
          ...base(x),
          locked: x.locked ?? null,
          lockout: x.lockout ?? false,
          events: d.store.deviceEvents(x.key, 20).map((e) => ({ ts: e.ts, event: e.event, by: e.by, finger: e.finger, who: who(e.finger) })),
        })),
        fingers: d.config.fingers,
        guests: d.visitors?.active(now) ?? false,
      });
    }
    case 'GET /api/reminders':
      // timers and alarms are reminders too; `every`: "mỗi ngày", "thứ hai hằng tuần", null for once
      return json(res, 200, d.store.pendingReminders().map((r) => ({ ...r, every: repeatText(r) })));
    case 'GET /api/lists':
      // brief 0034 S3: adding and crossing off go through `command`, like saying it
      return json(res, 200, { shop: d.store.listItems('shop'), todo: d.store.listItems('todo') });
    case 'GET /api/study': {
      // brief 0047 D9: read-only lists; changes go through `command`, like saying it
      const n = new Date(now);
      const month = new Date(n.getFullYear(), n.getMonth(), 1).getTime();
      return json(res, 200, {
        deadlines: d.store.deadlines(dayOf(atDay(now, -LATE_DAYS)), '9999-12-31').map(({ id, title, day }) => ({ id, title, day })),
        classes: d.store.classes().filter((k) => !k.weeks || k.weeks.at(-1)! >= dayOf(mondayOf(now))), // without what is over
        changes: d.store.classChanges(dayOf(now)),
        daysOff: d.store.daysOff(dayOf(now)),
        spends: d.store.spends(50),
        month: { total: d.store.spendTotal(month, now + 1), byCategory: d.store.spendByCategory(month, now + 1) },
      });
    }
    case 'POST /api/study/classes':
      // brief 0047 D5: a whole timetable, longer than a command may be. Without `save` it only says what it would store
      return void readJson(req, res, MAX_TIMETABLE).then((body) => {
        const { text, save, week, replace } = (body ?? {}) as { text?: unknown; save?: unknown; week?: unknown; replace?: unknown };
        if (typeof text !== 'string' || !text.trim()) return json(res, 400, { error: 'text: the timetable' });
        if (week !== undefined && (typeof week !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(week) || dayOf(toMs(week)) !== week)) return json(res, 400, { error: 'week: a day, YYYY-MM-DD' });
        const { classes, ...rest } = readTimetable(text, true, week);
        const { fresh, replaces } = newClasses(d.store, classes);
        const over = fresh.length > 0 && fresh.every((k) => k.weeks && k.weeks.at(-1)! < dayOf(mondayOf(now)));
        const notes = [...(rest.notes ?? []), ...(over ? ['Mọi lớp ở đây đều đã học hết. Sếp xem lại ngày của tuần đầu giúp em.'] : [])];
        // never without the dates of its weeks, and a stored class only goes when the owner was shown that it would
        const saved = save === true && rest.ask === undefined && (!replaces.length || replace === true);
        if (saved) d.store.addClasses(fresh);
        json(res, 200, { ...rest, ...(notes.length > 0 && { notes }), classes: fresh, stored: classes.length - fresh.length, replaces, saved });
      });
    case 'GET /api/habits':
      // M24: the habits the AI is told about; the owner removes a wrong one
      return json(res, 200, habits(d.store, d.registry, d.config.fingers, now));
    case 'POST /api/habits/hide':
      return void readJson(req, res).then((body) => {
        const key = (body as { key?: unknown } | undefined)?.key;
        if (typeof key !== 'string' || !key || key.length > 300) return json(res, 400, { error: 'key must be 1-300 characters' });
        d.store.hideHabit(key, now);
        json(res, 200, { ok: true });
      });
    case 'GET /api/vision/set': {
      const vs = d.visionSet;
      if (!vs) return json(res, 200, null); // not a failure: the Console then says it needs the camera and a database
      // brief 0029: what vega-vision learned; it may be down or without the model, the counts still show
      return void (vs.teach?.() ?? Promise.resolve(null)).catch(() => null).then((learned) => json(res, 200, { ...setCounts(vs.dir), learned }));
    }
    case 'POST /api/vision/delete':
      return void readJson(req, res).then((body) => {
        const vs = d.visionSet;
        if (!vs) return json(res, 503, { error: 'off' });
        const b = (body ?? {}) as { label?: unknown; unclear?: unknown };
        const label = safeLabel(b.label);
        if (!label) return json(res, 400, { error: 'label: 1-40 letters, digits, spaces, - or _' });
        const n = deletePhotos(vs.dir, label, b.unclear === true);
        void vs.reload?.().catch(() => {});
        json(res, 200, { label, deleted: n });
      });
    case 'POST /api/vision/reload': {
      const vs = d.visionSet;
      if (!vs?.reload) return json(res, 503, { error: 'off' });
      return void vs.reload().then(() => json(res, 202, { ok: true }), () => json(res, 503, { error: 'vega-vision has no embedding model or does not answer' }));
    }
    case 'POST /api/vision/photo':
      return void readJson(req, res).then(async (body) => {
        const vs = d.visionSet;
        if (!vs) return json(res, 503, { error: 'off' });
        const b = (body ?? {}) as { label?: unknown; set?: unknown };
        const label = safeLabel(b.label);
        if (!label) return json(res, 400, { error: 'label: 1-40 letters, digits, spaces, - or _' });
        if (!(SETS as readonly unknown[]).includes(b.set)) return json(res, 400, { error: `set must be ${SETS.join(' or ')}` });
        let jpeg: Buffer;
        try {
          jpeg = await vs.capture();
        } catch {
          return json(res, 503, { error: 'the camera did not answer' });
        }
        json(res, 200, { label, n: savePhoto(vs.dir, b.set as VisionSetName, label, jpeg, now) });
        if (b.set !== 'teach') return;
        // brief 0029: the vision model may mark it unclear first, then vega-vision learns it (503 without the model: nothing to do)
        void (vs.check?.(jpeg, label) ?? Promise.resolve(null))
          .then((v) => v && !v.ok && markUnclear(vs.dir, label, now, v.why || 'unclear'))
          .catch(() => {})
          .then(() => vs.reload?.())
          .catch(() => {});
      });
    case 'GET /api/memory': {
      const sent = d.store.memorySent();
      return json(res, 200, (d.memory?.all() ?? []).map((m) => ({ id: m.id, kind: m.kind, level: m.level, text: m.text, pinned: m.pinned, created: m.created, expires: m.expires, auto: !!m.auto, sent: sent.get(m.id) ?? { n: 0, last: null } })));
    }
    case 'POST /api/memory/keep':
      // brief 0045 A1: the owner keeps an item VEGAS learned by itself
      return void readJson(req, res).then((body) => {
        const id = (body as { id?: unknown } | undefined)?.id;
        if (!Number.isInteger(id)) return json(res, 400, { error: 'id: an item number' });
        if (!d.memory?.keep(id as number)) return json(res, 404, { error: `no learned item #${String(id)}` });
        d.store.audit(now, 'memory.keep', `#${String(id)}`, null, null);
        json(res, 200, { ok: true });
      });
    case 'GET /api/examples': {
      // brief 0045 B4–B5: the corrected commands, and the same as JSONL for a LoRA fine-tune of the PC model
      const rows = d.store.examples();
      return json(res, 200, { rows, jsonl: toJsonl(rows, JSONL_SYSTEM) });
    }
    case 'POST /api/examples/forget':
      return void readJson(req, res).then((body) => {
        const id = (body as { id?: unknown } | undefined)?.id;
        if (!Number.isInteger(id)) return json(res, 400, { error: 'id: an example number' });
        if (!d.store.deleteExample(id as number)) return json(res, 404, { error: `no example #${String(id)}` });
        d.store.audit(now, 'example.forget', `#${String(id)}`, null, null);
        json(res, 200, { ok: true });
      });
    case 'PUT /api/memory':
      // brief 0035 T5: new wording for one item; the audit keeps a private item's text out
      return void readJson(req, res).then((body) => {
        const b = (body ?? {}) as { id?: unknown; text?: unknown };
        const text = typeof b.text === 'string' ? b.text.trim() : '';
        if (!Number.isInteger(b.id) || !text || text.length > 300) return json(res, 400, { error: 'id: an item number; text: 1-300 characters' });
        if (!d.memory) return json(res, 503, { error: 'memory off' });
        const before = d.memory.all().find((m) => m.id === b.id);
        if (!before) return json(res, 404, { error: `no item #${String(b.id)}` });
        const r = d.memory.edit(before.id, text, 'vi');
        if (!r.ok || !r.row) return json(res, 400, { error: r.text });
        const shown = (m: { level: string; text: string }) => (m.level === 'private' ? '(riêng tư)' : m.text.slice(0, 80));
        d.store.audit(now, 'memory.edit', `#${before.id}`, shown(before), shown(r.row));
        json(res, 200, { id: r.row.id, kind: r.row.kind, level: r.row.level, text: r.row.text });
      });
    case 'GET /api/commands': {
      const limit = intParam(url.searchParams, 'limit', 100, 1, 500);
      if (limit === null) return json(res, 400, { error: 'limit must be 1-500' });
      return json(res, 200, d.store.lastCommands(limit));
    }
    case 'GET /api/costs': {
      const days = intParam(url.searchParams, 'days', 30, 1, 366);
      if (days === null) return json(res, 400, { error: 'days must be 1-366' });
      const from = dayOf(now - (days - 1) * 86_400_000);
      return json(res, 200, { budgetUsd: d.config.budgetUsdDay, rows: d.store.costsSince(from), providers: d.store.costsByProvider(from) });
    }
    case 'GET /api/command': {
      // one command's detail (brief 0034): the row and the AI calls it made, with their cost
      const id = url.searchParams.get('id') ?? '';
      const c = d.store.lastCommands(500).find((x) => x.id === id);
      return c ? json(res, 200, { ...c, usage: d.store.usageFor(id) }) : json(res, 404, { error: 'no such command among the last 500' });
    }
    case 'GET /api/device': {
      // one device's detail (brief 0034): everything the registry holds, and its door or plant events
      const x = d.registry.get(url.searchParams.get('key') ?? '');
      return x ? json(res, 200, { ...x, events: d.store.deviceEvents(x.key, 50) }) : json(res, 404, { error: 'no such device' });
    }
    case 'POST /api/reminders/move':
      // a reminder, timer or alarm at another time; one on some days only keeps those, at the clock time of `at`. Not physical, so no command
      return void readJson(req, res).then((body) => {
        const b = (body ?? {}) as { id?: unknown; at?: unknown };
        let at = b.at as number;
        if (!Number.isInteger(b.id) || !Number.isInteger(at) || at <= now || at > now + 366 * 86_400_000) return json(res, 400, { error: 'id and a future at (ms, within a year) are needed' });
        const r = d.store.pendingReminders().find((x) => x.id === b.id);
        if (!r) return json(res, 404, { error: 'no such reminder waiting' });
        if (r.repeat) at = nextRepeat(r.repeat, at, now) ?? at;
        if (!d.store.moveReminder(r.id, at)) return json(res, 409, { error: 'the reminder already fired' });
        d.store.audit(now, 'reminder.move', `#${r.id} ${r.text}`, String(r.at), String(at));
        json(res, 200, { ok: true, at });
      });
    case 'GET /api/settings':
      if (!d.settings) return json(res, 503, { error: 'off' });
      return json(res, 200, { settings: d.settings.list(), secrets: secrets(d.modules?.baseConfig() ?? d.config), warnings: d.config.warnings });
    case 'PUT /api/settings':
      if (!d.settings) return json(res, 503, { error: 'off' });
      if (!writable(req)) return json(res, 403, { error: 'forbidden' });
      return void readJson(req, res).then((body) => {
        const b = (body ?? {}) as { key?: unknown; value?: unknown };
        if (typeof b.key !== 'string' || !('value' in b)) return json(res, 400, { error: 'key and value are needed (value null: back to brain.env)' });
        const r = d.settings!.set(b.key, b.value === null ? undefined : b.value);
        if (!r.ok) return json(res, 400, { error: r.error });
        d.onSetting?.();
        json(res, 200, r.row);
      });
    case 'GET /api/system': {
      // the Pi, its containers, the Pi 3 watchdog, backup, the ESP boards, and whether ops.sh can restart a container (S5)
      const boards = d.registry.all().filter((x) => x.kind && x.kind.startsWith('esp'));
      return json(res, 200, {
        now,
        pi: d.registry.pi,
        health: d.health?.snapshot() ?? null,
        boards: boards.map((x) => ({ key: x.key, name: x.name ?? x.aliases[0] ?? x.id, room: cap(roomLabel(d.registry, x.room, 'vi')), kind: x.kind, online: x.online, updated: x.updated, fw: x.fw ?? null, rssi: x.rssi ?? null, uptimeS: x.uptimeS ?? null })),
        ops: { ready: !!d.ops?.ready, services: d.ops?.state?.services ?? [...OPS_SERVICES] },
        // brief 0041: this Pi 4's version, and the PC's (pc-agent says its own on pc_state)
        version: { commit: d.config.commit, contract: CONTRACT_VERSION },
        pc: d.pc?.() ?? null,
        parts: d.parts?.() ?? [],
      });
    }
    case 'POST /api/pc/journal/clear': {
      // brief 0043: the PC journal's "xoá hết" button; the admin page confirms first
      if (!writable(req)) return json(res, 403, { error: 'forbidden' });
      const rows = d.store.clearPcJournal();
      d.store.audit(now, 'pc_journal', 'clear', null, String(rows));
      return json(res, 200, { rows });
    }
    case 'POST /api/system/restart':
      if (!d.ops) return json(res, 503, { error: 'off' });
      if (!writable(req)) return json(res, 403, { error: 'forbidden' });
      return void readJson(req, res).then(async (body) => {
        const service = ((body ?? {}) as { service?: unknown }).service;
        if (!isOpsService(service)) return json(res, 400, { error: `service must be one of ${OPS_SERVICES.join(', ')}` });
        if (!d.ops!.ready) return json(res, 409, { error: 'ops.sh is not running on the Pi (setup.sh installs it)' });
        // the brain itself, or the broker the answer would come through: nobody is left to hear it
        const blind = service === 'vega-brain' || service === 'mosquitto';
        d.store.audit(now, 'restart', service, null, blind ? 'sent' : 'asked');
        const r = await d.ops!.restart(service, blind ? false : 45_000);
        if (blind) return json(res, 202, { sent: true });
        if (!r) return json(res, 504, { error: 'ops.sh did not answer in 45 s' });
        d.store.audit((d.now ?? Date.now)(), 'restart.result', service, null, r.ok ? 'ok' : (r.error ?? 'failed'));
        json(res, r.ok ? 200 : 409, r);
      });
    case 'GET /api/modules':
      if (!d.modules) return json(res, 503, { error: 'off' });
      return json(res, 200, moduleRows(d));
    case 'PUT /api/modules':
      if (!d.modules) return json(res, 503, { error: 'off' });
      if (!writable(req)) return json(res, 403, { error: 'forbidden' });
      return void readJson(req, res).then((body) => {
        const b = (body ?? {}) as { id?: unknown; enabled?: unknown; key?: unknown; value?: unknown };
        if (typeof b.id !== 'string') return json(res, 400, { error: 'id is needed' });
        const r =
          typeof b.enabled === 'boolean'
            ? d.modules!.setEnabled(b.id, b.enabled)
            : typeof b.key === 'string' && (typeof b.value === 'string' || b.value === null)
              ? d.modules!.setConfig(b.id, b.key, b.value)
              : ({ ok: false, error: 'enabled (true or false), or key and value (a string, or null to remove it)' } as const);
        if (!r.ok) return json(res, 400, { error: r.error });
        json(res, 200, moduleRows(d).find((m) => m.id === b.id));
      });
    case 'GET /api/alerts':
      // Telegram alerts of the last 30 days (brief 0035 T6)
      return json(res, 200, d.store.alerts());
    case 'GET /api/audit': {
      const limit = intParam(url.searchParams, 'limit', 200, 1, 1000);
      if (limit === null) return json(res, 400, { error: 'limit must be 1-1000' });
      return json(res, 200, d.store.auditLog(limit));
    }
    case 'GET /api/access': {
      const c = d.config;
      const provider = (name: string | null) => (name ? (c.providers[name]?.model ?? name) : null);
      return json(res, 200, {
        google: c.google ? ['Calendar (read only)', 'Gmail headers (read only)'] : null,
        github: c.github ? c.github.repos : null,
        ai: { router: provider(c.tasks.router), chat: provider(c.tasks.chat), research: provider(c.tasks.research), vision: provider(c.tasks.vision) },
        speechToText: c.stt ? `${c.stt.provider} ${c.stt.model}` : null,
        webSearch: !!c.search,
        cameraLastUsed: d.store.lastToolUse('look'),
        phone: d.locator?.latest ? { device: d.locator.latest.device, updated: d.locator.latest.ts } : null,
      });
    }
    case 'POST /api/command':
      return void readJson(req, res).then(async (body) => {
        const text = (body as { text?: unknown } | undefined)?.text;
        if (typeof text !== 'string' || !text.trim() || text.length > 500) return json(res, 400, { error: 'text must be 1-500 characters' });
        try {
          json(res, 200, await d.command(text.trim()));
        } catch {
          json(res, 500, { error: 'command failed' });
        }
      });
    // the VEGA page open on the phone shares the browser's position (no OwnTracks needed); also usable from an iOS Shortcut
    case 'POST /api/location':
      return void readJson(req, res).then((body) => {
        const b = (body ?? {}) as { lat?: unknown; lon?: unknown; acc?: unknown };
        const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
        if (!num(b.lat, -90, 90) || !num(b.lon, -180, 180) || (b.acc !== undefined && !num(b.acc, 0, 100_000))) return json(res, 400, { error: 'lat, lon (and acc in metres) must be numbers' });
        if (!d.locator) return json(res, 503, { error: 'off' });
        d.locator.accept({ device: 'phone', lat: b.lat as number, lon: b.lon as number, accM: b.acc === undefined ? null : Math.round(b.acc as number), ts: now, regions: [] });
        json(res, 200, { home: d.locator.atHome });
      });
    default:
      return json(res, 404, { error: 'not found' });
  }
}

/** A version in the audit log: the start of its hash. */
const short = (hash: string) => `bản ${hash.slice(0, 8)}`;

/** Every module with whether its secrets are set in brain.env (a module turned off still has them). */
const moduleRows = (d: ApiDeps) => d.modules!.list(d.registry, d.health, Object.fromEntries(secrets(d.modules!.baseConfig()).map((x) => [x.key, x.set])));

/** Writes of settings and config: JSON only (a browser must preflight it, and no CORS header is ever sent) and never from another site (B3). */
const writable = (req: IncomingMessage) => /^application\/json\b/.test(req.headers['content-type'] ?? '') && req.headers['sec-fetch-site'] !== 'cross-site';

/** `/api/config/:name[/check|/history|/restore]` (brief 0034 Y1–Y4). */
function configRoute(req: IncomingMessage, res: ServerResponse, d: ApiDeps, name: ConfigName, sub: string): void {
  const cf = d.configFiles;
  if (!cf) return json(res, 503, { error: 'off' });
  if (req.method === 'GET' && !sub) return json(res, 200, cf.current(name));
  if (name === 'devices') return json(res, 405, { error: 'devices.yaml is read-only here: it names the Zigbee topics' });
  if (req.method === 'GET' && sub === 'history') return json(res, 200, cf.history(name));
  if (!((req.method === 'POST' && (sub === 'check' || sub === 'restore')) || (req.method === 'PUT' && !sub))) return json(res, 404, { error: 'not found' });
  if (!writable(req)) return json(res, 403, { error: 'forbidden' });
  // JSON escapes make the body longer than the text; the text itself is capped at MAX_CONFIG
  return void readJson(req, res, 2.5 * MAX_CONFIG).then((body) => {
    const b = (body ?? {}) as { text?: unknown; base?: unknown; to?: unknown };
    if (sub === 'restore') {
      const to = b.to === 'repo' ? 'repo' : Number.isInteger(b.to) ? (b.to as number) : null;
      if (to === null) return json(res, 400, { error: 'to must be a version id or "repo"' });
      const before = cf.current(name).hash;
      if (!cf.restore(name, to)) return json(res, 404, { error: 'no such version' });
      d.store.audit(Date.now(), 'config.restore', name, short(before), to === 'repo' ? 'repo' : short(cf.current(name).hash));
      return json(res, 200, cf.current(name));
    }
    if (typeof b.text !== 'string') return json(res, 400, { error: 'text must be a string' });
    if (sub === 'check') return json(res, 200, checkConfig(name, b.text, d.registry));
    if (typeof b.base !== 'string') return json(res, 400, { error: 'base must be the hash of the text you edited' });
    const before = cf.current(name).hash;
    const r = cf.save(name, b.text, b.base);
    if (r.status === 200) d.store.audit(Date.now(), 'config.save', name, short(before), short(cf.current(name).hash));
    if (r.status === 409) return json(res, 409, { error: 'changed since you opened it', current: cf.current(name) });
    if (r.status === 422) return json(res, 422, { error: 'invalid', check: r.check });
    json(res, 200, { ...cf.current(name), check: r.check });
  });
}
