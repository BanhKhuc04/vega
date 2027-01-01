import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { CORE_STATE, SYSTEM_BACKUP, SYSTEM_COMMAND, SYSTEM_HEALTH, SYSTEM_OPS_RESULT, SYSTEM_OPS_STATE, SYSTEM_PC_CLOSE_RESULT, SYSTEM_PC_OPEN_RESULT, SYSTEM_PC_QUERY_RESULT, SYSTEM_PC_STATE, SYSTEM_PC_VOLUME_RESULT, SYSTEM_PI, SYSTEM_PRESENCE, SYSTEM_SOUND, SYSTEM_WATCH, parseDeviceTopic, parseMessage, systemCommand } from '@vega/contract';
import { Agent, withAliases } from './agent';
import { gate } from './cloud-gate';
import { Lessons } from './lessons';
import type { Command } from './agent';
import { Anomalies } from './anomaly';
import { Assistant, L } from './assistant';
import type { ChatFn } from './agent';
import { BRAIN_QOS1, BRAIN_SUBSCRIPTIONS, connect, mqttBus } from './bus';
import type { SceneOut } from './bus';
import type { Config } from './config';
import { eventNotice } from './esp';
import { Ear } from './ear';
import { CiWatcher, GithubClient, ciEvent, ciScene } from './github';
import { HealthWatch, diskFreeOf } from './health';
import { History } from './history';
import { Pictures } from './picture';
import { Visitors } from './visitors';
import { routeLocal } from './local';
import { Locator } from './locate';
import { Memory } from './memory';
import { Mood } from './mood';
import { PhonePush } from './phone';
import { GoogleApi, GoogleAuth } from './google';
import { piStatsReader } from './pistats';
import { Presence, presenceSources } from './presence';
import { Registry, label, roomIn } from './registry';
import { Rules, parseRules } from './rules';
import { parseScenes } from './scenes';
import { parsePc, routineCalls, routineCommand } from './routines';
import { ConfigFiles } from './config-files';
import { Settings } from './settings';
import { Ops } from './ops';
import { Parts } from './parts';
import { Modules } from './modules';
import { Store, corruptCopies } from './store';
import { surviving } from './survive';
import { Suggester } from './suggest';
import { Hints } from './hints';
import { TelegramApi, TelegramBot } from './telegram';
import type { Reply } from './telegram';
import { speechToText, voiceServer } from './voice';
import { FrameCache, SAMPLE_PHOTO, fileCamera, httpCamera } from './vision';
import { fetchWeather } from './weather';
import { Watering } from './watering';
import { Weekly } from './weekly';
import { ZIGBEE_SUBSCRIPTIONS, Zigbee, parseBook } from './zigbee';

/** A command older than this (or retained) is a replay, not the owner speaking now. */
const MAX_AGE_MS = 30_000;
/** One limit for a whole voice turn, from the moment it was said: under the 30 s pc-agent waits (`ask()` in pc-agent/main.py), with
 * room for the way back, so the owner always hears the answer or the reason. */
const VOICE_TURN_MS = 25_000;

/** The Zigbee keys saved by the last run (finding 52); anything that is not a valid room/id is dropped. */
const zigbeeKeys = (v: unknown): string[] => (Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string' && parseDeviceTopic(`vega/${k}/meta`) !== null) : []);

export interface Brain {
  registry: Registry;
  store: Store;
  /** GitHub Actions watcher, when configured. */
  ci: CiWatcher | null;
  /** Calendar, mail, weather, briefing, reminders, Focus. */
  assistant: Assistant;
  /** Port of the `/voice/stt` endpoint once listening, null when VOICE_PORT is not set. */
  voicePort: Promise<number | null>;
  /** The phone's location (M8). */
  locator: Locator;
  /** The Pi's health (M8), null off the Pi. */
  health: HealthWatch | null;
  /** Rules from RULES_FILE (M2) and those the owner created from a suggestion (M16). */
  rules: Rules;
  /** Home or away from the phones and room sensors (M16). */
  presence: Presence;
  suggester: Suggester;
  /** Resolves once every command received so far has been answered. */
  idle(): Promise<void>;
  stop(): Promise<void>;
}

/** Connects to the broker and serves `vega/system/command`. Used by `main.ts` and, in-process, by the e2e tests. */
export function startBrain(cfg: Config, opts: { log?: (msg: string) => void; chat?: ChatFn; now?: () => number } = {}): Brain {
  const log = opts.log ?? (() => {});
  const registry = new Registry();
  const store = new Store(cfg.dbPath, opts.now, log);
  const survive = surviving(log); // finding 108: a full disk must not crash-loop the brain
  const corrupt = corruptCopies(cfg.dbPath)[0];
  if (corrupt) log(`[store] ${cfg.dbPath} was corrupt and is kept as ${corrupt}: running on an empty database until setup.sh --restore`);
  if (store.damaged) log(`[store] ${cfg.dbPath} is corrupt (quick_check: ${store.damaged}): run setup.sh --restore`);
  const history = new History(store);
  const client = connect(cfg.mqttUrl, { ...(cfg.mqttUser && { username: cfg.mqttUser }), ...(cfg.mqttPass && { password: cfg.mqttPass }) });
  let queue: Promise<unknown> = Promise.resolve(); // one command at a time, in arrival order
  // what VEGAS says on its own is always about the owner or the home (reminders, classes, the briefing): never a cloud voice
  const bus = mqttBus(client, Date.now, (text) => agent.keepHome(text));
  const gh = cfg.github;
  // assigned below: CI scenes go through it, so they wait during Focus
  let assistant: Assistant | null = null;
  const ci = gh
    ? new CiWatcher(new GithubClient(gh), {
        repos: gh.repos,
        log,
        onState(state, change) {
          const e = ciEvent(state, gh.repos);
          bus.ci(e.repo, e.failed);
          if (change) {
            log(`[ci] builds ${change}: ${state.failing.map((r) => `${r.repo}/${r.workflow}`).join(', ') || 'all green'}`);
            const label = change === 'failed' ? `CI failed: ${state.failing.map((r) => `${r.repo}/${r.workflow}`).join(', ')}` : 'CI green again';
            assistant!.notify(ciScene(state, change, cfg.lang), label.slice(0, 80));
          }
        },
      })
    : null;
  const g = cfg.google;
  const w = cfg.weather;
  const now = opts.now ?? Date.now;
  // restarts a container through infra/pi/ops.sh on the host (brief 0034 O1)
  const ops = new Ops({ publish: (t, m) => client.publish(t, m), now, log });
  // the admin page's settings over brain.env (brief 0034 C1): before anything reads the config
  const settings = new Settings({ config: cfg, store, now, log });
  // optional features turned off on the admin page (brief 0034 M2): their part of the config is null before anything is built
  const modules = new Modules({ config: cfg, store, now });
  const watering = new Watering({ registry, outdoor: cfg.plantsOutdoor, weather: w ? () => fetchWeather(w) : null, hold: (room, id, h) => bus.send(room, id, { hold_h: h }), log, now });
  const weekly = new Weekly({ store, notify: (s, label, speech) => assistant!.notify(s, label, speech), log, lang: cfg.lang, now });
  const ear = new Ear({ publish: (on) => bus.ear(on), notify: (s, label, speech) => assistant!.notify(s, label, speech), log, lang: cfg.lang });
  const mood = new Mood({
    // read each time: the admin page turns the mood on and off while running
    get on() {
      return cfg.mood;
    },
    lang: cfg.lang,
    registry,
    publish: (s) => bus.mood(s),
    now,
  }); // M26
  const presence = new Presence({ sources: () => presenceSources(registry, locator.atHome, now(), locator.latest?.ts ?? null), publish: (home) => (bus.presence(home), ear.onPresence(home), mood.presence(home)), log, now });
  const visitors = new Visitors();
  const tg = cfg.telegram ? new TelegramApi(cfg.telegram.token) : null;
  const chatId = cfg.telegram?.chatId ?? null;
  const phone = tg && chatId !== null ? new PhonePush({ api: tg, chatId, atHome: () => presence.home, log, sent: (level, label, ok) => survive('alert log', () => store.logAlert(now(), level, label, ok)), ...(cfg.camera.seesDoor && { photo: () => vision.camera.capture() }) }) : null;
  assistant = new Assistant({
    bus,
    registry,
    store,
    config: cfg,
    ci,
    google: g ? new GoogleApi(new GoogleAuth(g), g) : null,
    weather: w ? (at) => fetchWeather({ ...w, ...(at && { lat: at.lat, lon: at.lon }) }) : null,
    log,
    ...(phone && { push: (s, label) => void phone.push(s, label) }),
    ...(opts.now && { now: opts.now }),
    gaming: () => agent.gaming(),
    panel: (p) => agent.panel(p),
    pcAiOff: () => parts.list().some((p) => p.id === 'ollama' && p.up === false),
  });
  const locator = new Locator({ store, home: cfg.home, homeRegions: cfg.homeRegions, presence: () => presence.check(), log, ...(opts.now && { now: opts.now }) });
  const dbDir = cfg.dbPath === ':memory:' ? '.' : dirname(resolve(cfg.dbPath));
  /** A YAML file of the owner's (M2), or the version saved on the admin page (brief 0034 Y1): parse errors are logged, the good entries still load. */
  const readYaml = <T>(path: string | null, what: string, parseText: (text: string) => T & { errors: string[] }, page: string | null = null): T => {
    let text = page ?? '';
    if (page === null && path)
      try {
        text = readFileSync(path, 'utf8');
      } catch (e) {
        log(`[${what}] cannot read ${path}: ${(e as Error).message}`);
      }
    const r = parseText(text);
    for (const e of r.errors) log(`[${what}] ${page !== null ? 'admin page' : path}: ${e}`);
    return r;
  };
  const createdRules = () => store.rulesYaml().flatMap((y) => parseRules(y).rules);
  const created = createdRules();
  const rules = new Rules([...readYaml(cfg.rulesFile, 'rules', parseRules, store.configFile('rules')?.text ?? null).rules, ...created], { registry, setDevice: (room, id, on) => bus.setDevice(room, id, on), log, now });
  const book = cfg.devicesFile ? readYaml(cfg.devicesFile, 'zigbee', parseBook) : null;
  const zigbee = book
    ? new Zigbee({ devices: book.devices, errors: book.errors, lastKeys: zigbeeKeys(store.settings()['zigbee.keys']), saveKeys: (keys) => store.setSetting('zigbee.keys', keys, now()), publish: (topic, payload, retain) => client.publish(topic, payload, { retain }), onEvent: (key, field, value) => rules.feed(key, field, value), log, ...(opts.now && { now: opts.now }) })
    : null;
  if (rules.rules.length) log(`[rules] ${rules.rules.length} rules (${created.length} created from suggestions)`);
  const scenes = readYaml(cfg.scenesFile, 'scenes', parseScenes, store.configFile('scenes')?.text ?? null).scenes;
  // brief 0043: the routines and the distractions; refilled in place when the admin page saves
  const pcFile = readYaml(cfg.pcFile, 'pc', parsePc, store.configFile('pc')?.text ?? null);
  const configFiles = new ConfigFiles({
    store,
    registry,
    files: { scenes: cfg.scenesFile, rules: cfg.rulesFile, pc: cfg.pcFile, devices: cfg.devicesFile },
    // hot reload: the agent and the rules keep these arrays, so they are refilled in place
    apply: (name, text) => (name === 'scenes' ? void scenes.splice(0, scenes.length, ...parseScenes(text).scenes) : name === 'pc' ? void Object.assign(pcFile, parsePc(text)) : rules.replace([...parseRules(text).rules, ...createdRules()])),
    log,
    now,
  });
  if (scenes.length) log(`[scenes] ${scenes.map((s) => s.name).join(', ')}`);
  const anomalies = new Anomalies({ lang: cfg.lang, notify: (s, label) => assistant!.notify(s, label), log, now });
  /** A device topic: Zigbee commands go out, states feed the registry, the rules, presence and the anomaly watch. */
  const onDevice = (topic: string, payload: string) => {
    const t = parseDeviceTopic(topic);
    if (t?.leaf === 'set') return zigbee?.onSet(t.room, t.deviceId, payload);
    const before = t?.leaf === 'state' ? registry.get(`${t.room}/${t.deviceId}`) : undefined;
    const wasWatering = before?.watering === true;
    const wasOn = before?.on;
    if (!registry.apply(topic, payload, now())) return;
    if (topic === SYSTEM_PI && registry.pi?.tempC != null) anomalies.reading('pi', 'pi', 'Pi', registry.pi.tempC);
    if (t?.leaf !== 'state') return;
    const d = registry.get(`${t.room}/${t.deviceId}`)!;
    if (d.watering && !wasWatering) survive('device events', () => store.addDeviceEvent({ ts: now(), device: d.key, event: 'watered', by: null, finger: null })); // M22 counts them
    // M24: switches on and off, by VEGAS or by hand, for the home's history and habits (not the first state after a restart)
    if (d.on !== undefined && wasOn !== undefined && d.on !== wasOn) survive('device events', () => store.addDeviceEvent({ ts: now(), device: d.key, event: d.on ? 'on' : 'off', by: null, finger: null }));
    for (const f of ['presence', 'on'] as const) if (d[f] !== undefined) rules.feed(d.key, f, d[f]);
    if (d.presence !== undefined) presence.check();
    const m = JSON.parse(payload) as { co2_ppm?: number; temp_c?: number }; // valid: the registry just accepted it
    if (m.co2_ppm !== undefined) anomalies.reading(d.key, 'co2', label(d, cfg.lang), m.co2_ppm);
    if (m.temp_c !== undefined) anomalies.reading(d.key, 'temp', label(d, cfg.lang), m.temp_c);
  };
  const healthAlert = (s: SceneOut, label: string) => {
    survive('device events', () => store.addDeviceEvent({ ts: now(), device: 'system/health', event: s.id?.replace(/^health-/, '') ?? 'health', by: null, finger: null }));
    // one known for days is a line on the screens (their status line, the app) and a silent message on the phone, no card
    if (s.level === 'normal') void phone?.push(s, label);
    else assistant!.notify(s, label, s.level === 'high' ? `${label}. ${L(cfg.lang, 'Việc này khẩn, sếp xem ngay giúp em.', 'This is urgent, please look now.')}` : undefined);
  };
  const health = cfg.health.on
    ? new HealthWatch({ lang: cfg.lang, backupMaxH: cfg.health.backupMaxH, notify: healthAlert, log, diskFreePct: () => diskFreeOf(dbDir), publish: (p) => bus.health(p), phoneError: () => phone?.error ?? null, dbCorrupt: () => corruptCopies(cfg.dbPath)[0] ?? null, dbDamaged: () => store.damaged, dbUnsaved: () => store.unsaved, ...(opts.now && { now: opts.now }) })
    : null;
  let healthTimer: ReturnType<typeof setInterval> | null = null;
  let autoTimer: ReturnType<typeof setInterval> | null = null;
  /** Last tick of the 30 s loop (wall clock): /health fails when it stops (stability review P1 #12). */
  let beatAt = Date.now();
  let started = false;
  let piTimer: ReturnType<typeof setInterval> | null = null;
  // nothing else says that the brain itself stood still (2026-12-24: 68 s in one disk write)
  let lagAt = performance.now();
  const lagTimer = setInterval(() => {
    const blocked = performance.now() - lagAt - 1000;
    lagAt = performance.now();
    if (blocked > 2000) log(`[brain] the event loop was blocked for ${(blocked / 1000).toFixed(1)} s`);
  }, 1000);
  const cam = cfg.camera;
  const vision = { camera: cam.sim ? fileCamera(fileURLToPath(SAMPLE_PHOTO)) : httpCamera(cam.device, cam.url), frames: new FrameCache(120_000, opts.now) };
  const memory = new Memory(store, opts.now ?? Date.now);
  const lessons = new Lessons({ store, memory, config: cfg, chat: gate(cfg.localAi, opts.chat, (c) => withAliases(c, () => memory.aliases())), local: () => agent.pcModelReady(), log, now }); // M25, brief 0045: the PC's AI only
  const pictures = new Pictures({ log, ...(opts.now && { now: opts.now }) }); // brief 0050: for the cards of an answer
  const agent: Agent = new Agent({ bus, registry, config: cfg, store, log, ci, assistant, vision, locator, health, memory, ear, visitors, pictures, atHome: () => presence.home, mood, scenes, pc: pcFile, ...(opts.chat && { chat: opts.chat }), ...(opts.now && { now: opts.now }) });
  const suggester = new Suggester({ store, registry, route: (text) => routeLocal(text, registry, { defaultRoom: cfg.defaultRoom }), notify: (s, label) => assistant!.notify(s, label), addRule: (r) => rules.rules.push(r), atHome: () => presence.home, lang: cfg.lang, log, now });
  // brief 0045 C: hints from the live sensors and the PC; an action waits on the agent's Confirm card
  const hints = new Hints({
    config: cfg,
    lang: cfg.lang,
    store,
    co2: () => registry.all().reduce<{ where: string; ppm: number } | null>((m, x) => (x.online && x.co2Ppm !== undefined && x.co2Ppm > (m?.ppm ?? -1) ? { where: roomIn(x.roomName ?? x.room, cfg.lang), ppm: x.co2Ppm } : m), null),
    pc: () => agent.pcStatus(),
    atHome: () => presence.home,
    waiting: () => agent.waiting(),
    sleep: () => {
      const r = routineCommand('tôi đi ngủ', pcFile.routines);
      return r ? { name: r.name, call: { name: 'routine', args: { name: r.name, steps: routineCalls(r) } } } : null;
    },
    offer: (calls) => agent.offer(calls),
    notify: (s, label, speech) => assistant?.notify(s, label, speech),
    log,
    now,
  });
  /** One owner command: the answer to a rule suggestion card (M16, on the screen only), else the agent. Resolves with the answer. */
  const handle = async (cmd: Command): Promise<Omit<Reply, 'id'>> => {
    // only the owner at home answers the card: a voice that is not the owner's confirms nothing (brief 0020 W6), like in the agent
    const owner = cmd.origin === 'owner' && !cmd.external?.length && cmd.speaker !== 'unknown';
    const a = cmd.remote || !owner ? null : (suggester.answer(cmd.text) ?? hints.answer(cmd.text));
    if (a === null) return agent.handle(cmd);
    bus.result(cmd.id, a);
    bus.scene({ scene: 'idle', data: { caption: a.slice(0, 80) } });
    return { answer: a };
  };
  const voiceFailed = (id: string, e: unknown, tell: boolean): void => {
    log(`[brain] command ${id} failed: ${(e as Error).stack ?? e}`);
    if (tell) bus.result(id, L(cfg.lang, 'Em bị lỗi khi làm lệnh này, sếp thử lại sau nhé.', 'Something broke while I was doing that. Please try again later.'), { once: true });
  };
  /** Queues a voice command with its one time limit, which also counts the wait behind another command; the queue goes on without a turn that passed it. */
  const turns = new Map<string, () => void>();
  const voiceTurn = (cmd: Command, ms: number): Promise<unknown> => {
    const ctl = new AbortController();
    const c: Command = { ...cmd, deadline: Date.now() + ms, signal: ctl.signal };
    let timer: ReturnType<typeof setTimeout>;
    let told = true;
    const limit = new Promise<void>((res) => {
      timer = setTimeout(() => {
        log(`[brain] ${cmd.id} passed the ${VOICE_TURN_MS / 1000} s limit of a voice turn`);
        survive('voice limit', () => (told = agent.tooLate(c)));
        if (!told) log(`[brain] ${cmd.id} only reads: it goes on and answers when done`);
        ctl.abort();
        res();
      }, ms);
      // the owner went on before the answer (v36): the queue is free for what they said next
      turns.set(cmd.id, () => {
        if (!agent.replaced(c)) return;
        told = true;
        log(`[brain] ${cmd.id} dropped: the owner went on`);
        ctl.abort();
        res();
      });
    });
    const run = () =>
      handle(c).catch((e: unknown) => {
        if (!ctl.signal.aborted) throw e;
        voiceFailed(cmd.id, e, !told); // the queue has moved on: nobody else hears of it
      });
    return queue.then(() => (ctl.signal.aborted ? undefined : Promise.race([run(), limit]))).finally(() => (clearTimeout(timer), turns.delete(cmd.id)));
  };
  const vh = cfg.voiceHttp;
  /** A command as the owner (Console; Telegram = remote), through the same queue as MQTT commands; resolves with the answer. */
  const runCommand = (text: string, remote = false): Promise<Reply> => {
    const id = `${remote ? 'tg' : 'console'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const cmd: Command = { id, text, origin: 'owner', receivedAt: now(), ...(remote && { remote }) };
    const done = queue.then(() => handle(cmd));
    queue = done.catch((e: unknown) => log(`[brain] command ${id} failed: ${(e as Error).stack ?? e}`));
    return done.then((o) => ({ id, answer: o.answer, ...(o.path && { path: o.path }), ...(o.sources && { sources: o.sources }) }));
  };
  const bot = tg
    ? new TelegramBot({ api: tg, chatId, command: (text) => runCommand(text, true), stt: cfg.stt ? (audio, mime) => speechToText({ config: cfg, store, log, onSpent: () => agent.publishUsage() }, audio, mime) : null, lang: cfg.lang, log })
    : null;
  if (tg) log(chatId === null ? '[telegram] listening only: TELEGRAM_CHAT_ID not set (the log names who writes to the bot)' : `[telegram] bot on for chat ${chatId}, alerts there`);
  const visionSet = cfg.dbPath === ':memory:' ? null : {
          dir: join(dbDir, 'vision-set'),
          capture: () => vision.camera.capture(),
          reload: async () => vision.camera.teachReload?.(),
          teach: async () => (await vision.camera.teach?.()) ?? null,
          check: (jpeg: Buffer, label: string) => agent.checkTeachPhoto(jpeg, label),
        };
  const parts: Parts = new Parts({ config: cfg, health, pc: () => agent.pcStatus(), mqtt: () => client.connected, aiBack: () => agent.aiBack(), now });
  const api = { config: cfg, store, registry, health, locator, memory, visitors, visionSet, configFiles, settings, ops, modules, pc: () => agent.pcStatus(), parts: () => parts.list(), onSetting: () => (agent.publishUsage(), mood.republish()), command: (text: string) => runCommand(text), ...(opts.now && { now: opts.now }) };
  const voice = vh ? voiceServer({ config: cfg, store, log, onSpent: () => agent.publishUsage(), isPrivate: (t) => agent.isPrivateAnswer(t), frames: vision.frames, pictures, api, alive: () => (!client.connected ? 'mqtt_disconnected' : Date.now() - beatAt > 60_000 ? 'loop_stalled' : null), ...(opts.now && { now: opts.now }) }) : null;
  // plugged / unplugged, for the CAM OFF chip (D9)
  let camPresent: boolean | null = null;
  const checkCamera = () => {
    const p = vision.camera.present();
    if (p === camPresent) return;
    camPresent = p;
    bus.camera(p);
    log(`[vision] camera ${p ? `${cam.sim ? 'sim' : cam.device} ready` : `${cam.device} unplugged`}`);
  };
  let camTimer: ReturnType<typeof setInterval> | null = null;
  const voicePort = new Promise<number | null>((resolve) => {
    if (!voice || !vh) return resolve(null);
    voice.on('error', (e) => {
      log(`[voice] cannot listen on ${vh.host}:${vh.port} (${e.message}): voice input falls back to the browser`);
      resolve(null);
    });
    voice.listen(vh.port, vh.host, () => {
      const port = (voice.address() as { port: number }).port;
      log(`[voice] /voice/stt on ${vh.host}:${port} · speech to text ${cfg.stt ? `${cfg.stt.provider} ${cfg.stt.model}, ${cfg.stt.maxMinDay} min/day` : 'off (no STT_API_KEY)'}`);
      resolve(port);
    });
  });

  client.on('connect', () => {
    log(`[brain] connected to ${cfg.mqttUrl}`);
    beatAt = Date.now();
    client.subscribe(zigbee ? [...BRAIN_SUBSCRIPTIONS, ...ZIGBEE_SUBSCRIPTIONS, 'vega/+/+/set'] : BRAIN_SUBSCRIPTIONS);
    client.subscribe(BRAIN_QOS1, { qos: 1 }); // the same topics again: the broker keeps the higher QoS for them
    zigbee?.announce();
    agent.publishUsage();
    camPresent = null; // a reconnected broker may have lost the retained state
    checkCamera();
    camTimer ??= setInterval(checkCamera, 5000);
    if (cfg.piStats && !piTimer) {
      const readPi = piStatsReader();
      const sample = () => {
        const s = readPi();
        bus.pi(s);
        health?.onTemp(s.tempC);
      };
      piTimer = setInterval(sample, 30_000);
      setTimeout(sample, 2000); // a first CPU sample needs a short interval
    }
    ear.republish(); // before the presence: a stale retained switch from an earlier run must not stay
    presence.republish(); // a reconnected broker may have lost the retained state
    mood.republish();
    health?.republish(); // v27: the mini screen's red chip
    agent.pcWatch.republish(); // v25 pc_summary
    presence.check();
    // each on its own: one that cannot write (a full disk) must not stop the others, watering above all
    autoTimer ??= setInterval(() => {
      beatAt = Date.now();
      if (store.waiting) log(`[store] the disk is behind: ${store.waiting} writes waiting`);
      survive('rules', () => rules.tick());
      survive('presence', () => presence.check());
      survive('anomalies', () => anomalies.tick(registry.all()));
      // held, their card would be seen by nobody and still take the owner's next "có"; after, only what is still true is offered
      if (!assistant!.holding) {
        survive('suggestions', () => suggester.tick());
        survive('hints', () => hints.tick());
      }
      survive('history', () => history.tick(registry.all(), now(), registry.pi));
      survive('watering', () => watering.tick());
      survive('weekly', () => weekly.tick());
      survive('lessons', () => lessons.tick());
      survive('mood', () => mood.tick());
      survive('parts', () => parts.tick());
      survive('pc', () => agent.pcWatch.tick()); // brief 0043: pc_summary, the disks, Focus, the day's journal
      // M27: what the Pi's detector saw (only while the camera runs, unless SIGHT_EVERY_S is set on vega-vision)
      survive('sightings', () => vision.camera.seen?.().then((rows) => store.sawObjects(rows, 'camera'), () => {}));
    }, 30_000);
    if (health && !healthTimer)
      healthTimer = setInterval(() => {
        survive('phone', () => phone?.recheck());
        survive('health', () => health.check());
      }, 60_000);
    if (!started) {
      started = true;
      assistant!.start();
      bot?.start();
      if (ci) {
        log(`[ci] watching ${gh!.repos.join(', ')} every ${gh!.intervalMs / 1000} s`);
        ci.start(gh!.intervalMs);
      }
    }
  });
  client.on('error', (e) => log(`[brain] mqtt error: ${e.message}`));
  const onMessage = (topic: string, payload: Buffer, packet: { retain: boolean }) => {
    if (topic === SYSTEM_HEALTH) return void health?.onHealth(payload.toString());
    if (topic === SYSTEM_BACKUP) return void health?.onBackup(payload.toString());
    if (topic === SYSTEM_WATCH) return void health?.onWatch(payload.toString());
    if (topic === SYSTEM_PRESENCE) {
      // only the retained one from before a restart: a live one is this brain's own publish coming back
      const u = packet.retain ? parseMessage(topic, payload.toString()) : null;
      return void (u?.type === 'presence' && presence.restore(u.home));
    }
    if (topic.startsWith('owntracks/')) return locator.onMessage(topic, payload.toString());
    if (topic.endsWith('/event')) {
      // a door unlocked, a tank ran dry (brief 0025): kept in the registry, said aloud, and on the phone while away
      const u = parseMessage(topic, payload.toString());
      if (u?.type !== 'deviceEvent' || packet.retain) return;
      registry.apply(topic, payload.toString());
      survive('device events', () => store.addDeviceEvent({ ts: u.ts, device: `${u.room}/${u.deviceId}`, event: u.event, by: u.by, finger: u.finger })); // the alarm below goes even unlogged
      const guard = presence.home === false && !visitors.active(now());
      if (guard && cfg.doorAlarm === 'log') {
        // 0026 risk 2: a week of this log first, to see whether presence (M16) would have raised false alarms
        const would = eventNotice(u, registry, cfg.fingers, cfg.lang, true);
        if (would?.scene.id?.startsWith('door-alarm-')) log(`[guard] would send an urgent alarm (DOOR_ALARM=on to send): ${would.label}`);
      }
      const n = eventNotice(u, registry, cfg.fingers, cfg.lang, guard && cfg.doorAlarm === 'on');
      if (n) assistant!.notify(n.scene, n.label, n.speech);
      return log(`[esp] ${u.room}/${u.deviceId} ${u.event}${u.by ? ` by ${u.by}` : ''}`);
    }
    if (topic === SYSTEM_SOUND) return ear.onSound(payload.toString());
    if (topic === SYSTEM_PC_OPEN_RESULT) return agent.pcOpenResult(payload.toString(), packet.retain);
    if (topic === SYSTEM_PC_QUERY_RESULT) return agent.pcQueryResult(payload.toString(), packet.retain);
    if (topic === SYSTEM_PC_CLOSE_RESULT) return agent.pcCloseResult(payload.toString(), packet.retain);
    if (topic === SYSTEM_PC_VOLUME_RESULT) return agent.pcVolumeResult(payload.toString(), packet.retain);
    if (topic === SYSTEM_PC_STATE) return agent.pcStateMsg(payload.toString(), packet.retain);
    if (topic === CORE_STATE) {
      // the wake word was heard (or a follow-up sentence): the question is a few seconds away. A retained one is from before a restart
      const u = parseMessage(topic, payload.toString());
      if (u?.type !== 'core') return;
      parts.onMic(u.mic, packet.retain);
      return void (!packet.retain && u.state === 'listening' && agent.coreListening());
    }
    if (topic === SYSTEM_OPS_STATE) return ops.onState(payload.toString());
    if (topic === SYSTEM_OPS_RESULT) return ops.onResult(payload.toString());
    if (topic.startsWith('zigbee2mqtt/')) return zigbee?.onMessage(topic, payload.toString(), packet.retain);
    if (topic !== SYSTEM_COMMAND) return onDevice(topic, payload.toString());
    let raw: unknown;
    try {
      raw = JSON.parse(payload.toString());
    } catch {
      return log('[brain] ignored command: invalid JSON');
    }
    const r = systemCommand.safeParse(raw);
    if (!r.success) return log('[brain] ignored command: does not match the contract');
    if (packet.retain) return log(`[security] ignored retained command ${r.data.id}`);
    const age = Date.now() - Date.parse(r.data.ts);
    if (!(Math.abs(age) <= MAX_AGE_MS)) {
      log(`[security] ignored stale command ${r.data.id} (${Math.round(age / 1000)} s old)`);
      if (r.data.via !== 'voice') return;
      const why = L(cfg.lang, 'Câu sếp vừa nói tới em trễ hơn 30 giây (hoặc đồng hồ máy tính bị lệch) nên em bỏ qua, chưa làm gì. Sếp nói lại giúp em nhé.', 'What you just said reached me over 30 seconds late (or the PC clock is off), so I ignored it and did nothing. Please say it again.');
      bus.result(r.data.id, why, { once: true }); // pc-agent says it if it still waits (a wrong clock)
      return bus.announce(why); // else it gave up already: every open screen shows and reads it
    }
    const cmd: Command = { id: r.data.id, text: r.data.text, origin: 'owner', receivedAt: now(), ...(r.data.speaker && { speaker: r.data.speaker }), ...(r.data.via && { via: r.data.via }), ...(r.data.follow && { follow: true }) };
    const spoken = r.data.via === 'voice';
    if (spoken && r.data.replaces) turns.get(r.data.replaces)?.();
    queue = (spoken ? voiceTurn(cmd, Math.max(1000, VOICE_TURN_MS - Math.max(0, age))) : queue.then(() => handle(cmd))).catch((e: unknown) => voiceFailed(cmd.id, e, spoken));
  };
  client.on('message', (topic, payload, packet) => survive('mqtt', () => onMessage(topic, payload, packet)));

  return {
    registry,
    store,
    ci,
    assistant,
    locator,
    health,
    rules,
    presence,
    suggester,
    voicePort,
    idle: () => queue.then(() => {}),
    stop: () =>
      new Promise<void>((res) => {
        voice?.close();
        ci?.stop();
        bot?.stop();
        assistant!.stop();
        if (piTimer) clearInterval(piTimer);
        if (camTimer) clearInterval(camTimer);
        rules.stop();
        clearInterval(lagTimer);
        if (autoTimer) clearInterval(autoTimer);
        if (healthTimer) clearInterval(healthTimer);
        client.end(false, {}, () => {
          survive('history', () => history.flush()); // stop() still resolves on a full disk
          store.close();
          res();
        });
      }),
  };
}
