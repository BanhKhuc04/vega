import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { CONTRACT_VERSION, PAYLOAD_VERSION, SYSTEM_EVENTS, SYSTEM_EVENTS_RETAINED, SYSTEM_NET, SYSTEM_PC_CLOSE, SYSTEM_PC_CLOSE_RESULT, SYSTEM_PC_OPEN, SYSTEM_PC_OPEN_RESULT, SYSTEM_PC_QUERY, SYSTEM_PC_QUERY_RESULT, SYSTEM_PC_STATE, SYSTEM_PC_VOLUME, SYSTEM_PC_VOLUME_RESULT, SYSTEM_PI, UI_SCENE, acSet, pcClose, pcOpen, pcQuery, pcVolume, deviceTopic, doorSet, eventTopic, parseMessage, plantSet, relaySet } from '@vega/contract';
import type { DeviceKind } from '@vega/contract';
import { CO2_BY_HOUR, envAt, hourOf, presenceAt } from './model';

export interface DeviceDef {
  room: string;
  id: string;
  kind: DeviceKind;
  role: 'env' | 'radar' | 'relay' | 'core' | 'plant' | 'door' | 'ac';
  roomName?: string;
  /** Words the owner uses for it (the brain's device dictionary). */
  aliases?: string[];
  risk?: 'low' | 'high';
}

/** 5 × esp8266 + 1 × esp32-s3, as in the template's "MQTT 6/6" mesh. */
export const DEVICES: readonly DeviceDef[] = [
  { room: 'bedroom', id: 'env', kind: 'esp8266', role: 'env', roomName: 'Bedroom', aliases: ['phòng ngủ', 'bedroom'] },
  { room: 'bedroom', id: 'radar', kind: 'esp8266', role: 'radar', roomName: 'Bedroom' },
  { room: 'livingroom', id: 'light', kind: 'esp8266', role: 'relay', roomName: 'Living room', aliases: ['đèn', 'đèn phòng khách', 'light', 'lamp'], risk: 'low' },
  // a high-power socket (kettle, heater): the brain asks for confirmation before switching it
  { room: 'kitchen', id: 'plug', kind: 'esp8266', role: 'relay', roomName: 'Kitchen', aliases: ['ổ cắm', 'ổ cắm bếp', 'plug', 'socket'], risk: 'high' },
  { room: 'balcony', id: 'env', kind: 'esp8266', role: 'env', roomName: 'Balcony', aliases: ['ban công', 'balcony', 'ngoài trời', 'outside'] },
  { room: 'desk', id: 'core', kind: 'esp32-s3', role: 'core', roomName: 'Desk' },
];
/**
 * The plant waterer and the door lock (brief 0025) and the infrared air conditioner (brief 0032), as their firmware announces
 * them. Only with `esp: true` (`npm run sim`).
 */
export const ESP_DEVICES: readonly DeviceDef[] = [
  { room: 'balcony', id: 'plant', kind: 'esp32', role: 'plant', roomName: 'Balcony', aliases: ['cây', 'chậu cây', 'plant'] },
  { room: 'entry', id: 'door', kind: 'esp32', role: 'door', roomName: 'Entry', aliases: ['cửa chính', 'front door'], risk: 'high' },
  { room: 'bedroom', id: 'ac', kind: 'esp32', role: 'ac', roomName: 'Bedroom', aliases: ['điều hoà', 'máy lạnh', 'máy điều hoà', 'air con'], risk: 'low' },
];
export const deviceKey = (d: Pick<DeviceDef, 'room' | 'id'>) => `${d.room}/${d.id}`;

/** Fake Zigbee devices behind a fake Zigbee2MQTT (M2): the same friendly names as infra/pi/devices.yaml. */
export const ZIGBEE_FAKES = { button: 'Hallway button', light: 'Hallway light', motion: 'Hallway motion', door: 'Front door', climate: 'Kitchen climate' } as const;

export interface SimOptions {
  /** `mqtt://host:1883` or `ws://host:9001`. */
  url: string;
  username?: string;
  password?: string;
  intervalMs?: number;
  piIntervalMs?: number;
  now?: () => Date;
  rng?: () => number;
  /** `none`: publish nothing; `pass`/`fail`: the CI state to start from (default `pass`). */
  initialCi?: 'none' | 'pass' | 'fail';
  /** The temporary CI -> alert/success scene rule (default on). Off when the brain watches real CI (M3). */
  sceneRule?: boolean;
  /** Publish a made-up next calendar event (default on). Off when the brain reads the real calendar (M4). */
  nextEvent?: boolean;
  /** A phone sending OwnTracks locations around this home (M8): a few fixes at home, a walk of about 1 km, back home. */
  phone?: { lat: number; lon: number };
  phoneIntervalMs?: number;
  /** Fake Zigbee2MQTT with ZIGBEE_FAKES (M2), on zigbee2mqtt/<friendly name>. */
  zigbee?: boolean;
  log?: (msg: string) => void;
  /** Add the plant waterer and the door lock (ESP_DEVICES). Off by default, so the template's mesh stays 6/6. */
  esp?: boolean;
  /** A PC running pc-agent (briefs 0040, 0041): says it is online on `pc_state`, answers `pc_open`, `pc_query` (SIM_PC), `pc_close`
   * and `pc_volume`. Never next to a real pc-agent. */
  pc?: boolean;
}

/** What the fake PC answers to each `pc_query` (contract v23, v24 `space`): drive D is nearly full, so the warning shows. */
export const SIM_PC = {
  disks: [
    { drive: 'C:', label: 'Windows', kind: 'fixed', total_gb: 476, free_gb: 120, health: 'ok' },
    { drive: 'D:', label: 'Data', kind: 'fixed', total_gb: 931, free_gb: 60, health: 'ok' },
  ],
  apps: [
    { name: 'Chrome', mem_mb: 1843 },
    { name: 'Visual Studio Code', mem_mb: 820 },
    { name: 'Spotify', mem_mb: 310 },
    { name: 'Zalo', mem_mb: 250 },
  ],
  window: { app: 'Visual Studio Code', title: 'agent.ts - vega' },
  screen: { app: 'Visual Studio Code', title: 'agent.ts - vega', text: 'export class Agent {\n  // brief 0040: pc_query\n  pcQueryResult(payload: string) {' },
  // v26: a sign-up page, no picture (the brain then asks its model with the text and boxes only); v32: the mouse on a paragraph
  look: { app: 'Chrome', title: 'Tạo tài khoản - VEGAS Shop', lines: [{ t: 'VEGAS Shop', b: [40, 30, 200, 40] }, { t: 'Đăng nhập', b: [760, 35, 90, 30] }, { t: 'Đăng ký', b: [870, 35, 90, 30] }], cursor: [500, 400], under: { kind: 'text', name: 'Miễn phí giao hàng cho đơn đầu tiên.', b: [300, 390, 400, 30] } },
  system: { cpu_pct: 23, mem_pct: 64, uptime_h: 7.5, battery_pct: 88, plugged: true },
  space: { drive: 'D:', items: [{ path: 'D:\\Games', gb: 412.3 }, { path: 'D:\\Videos', gb: 220.8 }, { path: 'D:\\Backup', gb: 98.1 }], partial: false },
} as const;
/** Programs the fake PC finds by name (`pc_open.start`); anything else is not installed. */
const SIM_PROGRAMS = ['photoshop', 'blender', 'obs studio', 'paint.net'];
/** Documents the fake PC finds (`pc_open.file`, v28); any other name is not found. */
const SIM_FILES = ['báo cáo lab'];
/** Programs the fake PC has running (`pc_close`); anything else is not running. */
const SIM_RUNNING = ['chrome', 'spotify', 'zalo', 'visual studio code'];

/** The simulated phone's walk: metres north of home per step (12 steps, then it repeats). */
export const PHONE_WALK_M = [5, -8, 3, 0, 300, 650, 1000, 1000, 650, 300, 10, -4];

/** One OwnTracks location `step` fixes into the walk. */
export function phoneFix(home: { lat: number; lon: number }, step: number, tstS: number): { _type: 'location'; lat: number; lon: number; acc: number; tst: number; inregions?: string[] } {
  const north = PHONE_WALK_M[step % PHONE_WALK_M.length]!;
  const lat = Math.round((home.lat + north / 111_320) * 1e6) / 1e6;
  return { _type: 'location', lat, lon: home.lon, acc: Math.abs(north) < 50 ? 12 : 35, tst: tstS, ...(Math.abs(north) < 50 && { inregions: ['Nhà'] }) };
}

export interface Sim {
  deviceKeys: string[];
  /** Drops a device's connection abruptly, so the broker publishes its Last Will (`offline`). */
  killDevice(key: string): Promise<void>;
  reviveDevice(key: string): Promise<void>;
  /** Publishes a CI event; the scene rule reacts to it like it would to a real one. */
  setCi(failed: number, repo?: string): void;
  /** The door lock reports a finger that opened it (needs `esp`). */
  finger(id: number): void;
  /** The fake Zigbee devices, null without `zigbee`. Motion clears by itself after 10 s, like a real sensor's timeout. */
  zigbee: { press(action?: string): void; motion(): void; door(open: boolean): void } | null;
  stop(): Promise<void>;
}

const v = PAYLOAD_VERSION;

function connect(opts: SimOptions, clientId: string, will?: { topic: string; payload: string }): Promise<MqttClient> {
  return new Promise((resolve, reject) => {
    const c = mqtt.connect(opts.url, {
      clientId,
      username: opts.username,
      password: opts.password,
      reconnectPeriod: 1000,
      connectTimeout: 4000,
      ...(will && { will: { topic: will.topic, payload: Buffer.from(will.payload), retain: true, qos: 0 } }),
    });
    const onErr = (e: Error) => reject(e);
    c.once('error', onErr);
    c.once('connect', () => {
      c.off('error', onErr);
      c.on('error', () => {});
      resolve(c);
    });
  });
}

/** One line typed into `npm run sim` or `npm run vega`. */
export const SIM_HELP = 'fail | pass | kill <room/id> | revive <room/id> | press [single|double|hold] | motion | door open|close | finger <n>';
export function simCommand(sim: Sim, line: string): void {
  const [cmd, arg] = line.trim().split(/\s+/);
  if (cmd === 'fail') sim.setCi(1);
  else if (cmd === 'pass') sim.setCi(0);
  else if (cmd === 'kill' && arg) void sim.killDevice(arg);
  else if (cmd === 'revive' && arg) void sim.reviveDevice(arg);
  else if (cmd === 'press') sim.zigbee?.press(arg);
  else if (cmd === 'motion') sim.zigbee?.motion();
  else if (cmd === 'door' && (arg === 'open' || arg === 'close')) sim.zigbee?.door(arg === 'open');
  else if (cmd === 'finger' && Number(arg) >= 1 && Number(arg) <= 127) sim.finger(Number(arg)); // the door opened by finger n (brief 0025)
}

export function nextLocalAt(hh: number, mm: number, now: Date): Date {
  const d = new Date(now);
  d.setHours(hh, mm, 0, 0);
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return d;
}

/** Starts the virtual devices and the system publisher against a broker. */
export async function runSim(opts: SimOptions): Promise<Sim> {
  const now = opts.now ?? (() => new Date());
  const rng = opts.rng ?? Math.random;
  const log = opts.log ?? (() => {});
  const interval = opts.intervalMs ?? 2000;
  const tag = `${process.pid}-${Math.random().toString(16).slice(2, 6)}`;
  const timers: ReturnType<typeof setInterval>[] = [];
  const clients = new Map<string, MqttClient>();
  const relays = new Map<string, boolean>();
  const devices = opts.esp ? [...DEVICES, ...ESP_DEVICES] : DEVICES;
  // the plant dries 1 % per tick and waters itself below 35 %; the door relocks 5 s after an unlock
  const plant = { soil: 40, until: 0, holdUntil: 0 };
  let doorOpenUntil = 0;
  // the air conditioner: what it was last told (the remote is already learned in the sim)
  let air: { power: boolean; mode: string; target_c: number; fan_speed: string } = { power: false, mode: 'cool', target_c: 26, fan_speed: 'auto' };
  let stopped = false;

  const pub = (c: MqttClient, topic: string, payload: string | object, retain = true) =>
    c.publish(topic, typeof payload === 'string' ? payload : JSON.stringify(payload), { retain });

  async function bringUp(d: DeviceDef): Promise<void> {
    const key = deviceKey(d);
    const avail = deviceTopic(d.room, d.id, 'availability');
    const c = await connect(opts, `vega-sim-${tag}-${d.room}-${d.id}`, { topic: avail, payload: 'offline' });
    clients.set(key, c);
    pub(c, deviceTopic(d.room, d.id, 'meta'), { v, kind: d.kind, ...(d.roomName && { room_name: d.roomName }), ...(d.aliases && { aliases: d.aliases }), ...(d.risk && { risk: d.risk }), ...(d.role === 'ac' && { oneway: true, ac_protocol: 'DAIKIN312' }) });
    pub(c, avail, 'online');
    // the ESP32 boards running firmware/ report their own health (brief 0036); the balcony is far from the router
    if (d.kind === 'esp32') pub(c, deviceTopic(d.room, d.id, 'diag'), { v, fw: 'sim', rssi: d.room === 'balcony' ? -78 : d.room === 'entry' ? -70 : -58, uptime_s: Math.round(process.uptime()) });
    if (d.role === 'relay') {
      const set = deviceTopic(d.room, d.id, 'set');
      c.subscribe(set);
      relays.set(key, relays.get(key) ?? false);
      c.on('message', (topic, payload) => {
        if (topic !== set) return;
        try {
          const r = relaySet.safeParse(JSON.parse(payload.toString()));
          if (!r.success) return log(`[sim] ${key}: ignored bad set payload`);
          relays.set(key, r.data.on);
          pub(c, deviceTopic(d.room, d.id, 'state'), { v, ts: now().toISOString(), on: r.data.on });
          log(`[sim] ${key} -> ${r.data.on ? 'on' : 'off'}`);
        } catch {
          log(`[sim] ${key}: ignored malformed set payload`);
        }
      });
    }
    if (d.role === 'ac') {
      const set = deviceTopic(d.room, d.id, 'set');
      c.subscribe(set);
      c.on('message', (topic, payload) => {
        if (topic !== set) return;
        let body: unknown;
        try {
          body = JSON.parse(payload.toString());
        } catch {
          return log(`[sim] ${key}: ignored malformed set payload`);
        }
        const r = acSet.safeParse(body);
        if (!r.success) return log(`[sim] ${key}: ignored bad set payload`);
        if ('learn' in r.data) {
          // the real board waits for a press of the remote; the sim pretends a Daikin remote was pressed
          setTimeout(() => pub(c, deviceTopic(d.room, d.id, 'event'), { v, ts: now().toISOString(), event: 'learned', protocol: 'DAIKIN312' }, false), 1000);
          return log(`[sim] ${key} -> learning the remote`);
        }
        air = { ...air, ...r.data };
        delete (air as { v?: number }).v;
        log(`[sim] ${key} -> ${JSON.stringify(air)}`);
        publishState(d);
      });
    }
    if (d.role === 'plant' || d.role === 'door') {
      const set = deviceTopic(d.room, d.id, 'set');
      c.subscribe(set);
      c.on('message', (topic, payload) => {
        if (topic !== set) return;
        let body: unknown;
        try {
          body = JSON.parse(payload.toString());
        } catch {
          return log(`[sim] ${key}: ignored malformed set payload`);
        }
        if (d.role === 'plant') {
          const r = plantSet.safeParse(body);
          if (!r.success) return log(`[sim] ${key}: ignored bad set payload`);
          if ('hold_h' in r.data) {
            plant.holdUntil = now().getTime() + r.data.hold_h * 3_600_000;
            log(`[sim] ${key} -> no automatic watering for ${r.data.hold_h} h`);
          } else {
            plant.until = now().getTime() + r.data.water_s * 1000;
            log(`[sim] ${key} -> water ${r.data.water_s} s`);
          }
        } else {
          const r = doorSet.safeParse(body);
          if (!r.success) return log(`[sim] ${key}: ignored bad set payload`);
          const ev = (o: object) => pub(c, deviceTopic(d.room, d.id, 'event'), { v, ts: now().toISOString(), ...o }, false);
          if ('unlock' in r.data) {
            doorOpenUntil = now().getTime() + 5000;
            ev({ event: 'unlock', by: 'remote' });
            log(`[sim] ${key} -> unlocked for 5 s`);
          } else {
            // the real lock waits for the enrol button inside; the sim pretends it was pressed
            const [event, finger] = 'enroll' in r.data ? ['enrolled', r.data.enroll] : ['deleted', r.data.delete];
            setTimeout(() => ev({ event, finger }), 1000);
            log(`[sim] ${key} -> ${event} finger ${finger}`);
          }
        }
        publishState(d);
      });
    }
    if (d.role === 'core') pub(c, deviceTopic(d.room, d.id, 'state'), { v, state: 'idle' });
    publishState(d);
  }

  function publishState(d: DeviceDef): void {
    const c = clients.get(deviceKey(d));
    if (!c || !c.connected) return;
    const t = now();
    const topic = deviceTopic(d.room, d.id, 'state');
    if (d.role === 'env') {
      const e = envAt(t, rng);
      // the balcony is a different place: cooler, fresher air
      const env = d.room === 'balcony' ? { temp_c: e.temp_c - 3, humidity: e.humidity - 8, co2_ppm: 430 + Math.round(rng() * 30) } : e;
      pub(c, topic, { v, ts: t.toISOString(), ...env });
    } else if (d.role === 'radar') {
      pub(c, topic, { v, ts: t.toISOString(), presence: presenceAt(hourOf(t)) });
    } else if (d.role === 'relay') {
      pub(c, topic, { v, ts: t.toISOString(), on: relays.get(deviceKey(d)) ?? false });
    } else if (d.role === 'plant') {
      const watering = t.getTime() < plant.until;
      plant.soil = Math.max(0, Math.min(100, plant.soil + (watering ? 6 : -1)));
      if (!watering && plant.soil < 35 && t.getTime() >= plant.holdUntil) plant.until = t.getTime() + 8000;
      pub(c, topic, { v, ts: t.toISOString(), soil_pct: plant.soil, watering, tank_empty: false });
    } else if (d.role === 'door') {
      pub(c, topic, { v, ts: t.toISOString(), locked: t.getTime() >= doorOpenUntil, lockout: false });
    } else if (d.role === 'ac') {
      pub(c, topic, { v, ts: t.toISOString(), ...air });
    }
  }

  for (const d of devices) await bringUp(d);

  // --- system publisher + scene rule ---
  // the fake PC says it is off when the simulator dies or stops, as pc-agent's Last Will does (v24)
  const PC_OFF = JSON.stringify({ v, online: false });
  const sys = await connect(opts, `vega-sim-${tag}-system`, opts.pc ? { topic: SYSTEM_PC_STATE, payload: PC_OFF } : undefined);
  const t0 = now();
  let lastFailed = opts.initialCi === 'fail' ? 1 : 0;
  const ciPayload = (failed: number, repo: string) => JSON.stringify({ v, type: 'ci', repo, failed, ts: now().toISOString() });
  const pubCi = (failed: number, repo: string) => pub(sys, eventTopic('ci'), ciPayload(failed, repo));
  let startupCi = opts.initialCi === 'none' ? null : ciPayload(lastFailed, 'firmware-esp');
  if (startupCi) pub(sys, eventTopic('ci'), startupCi);
  if (opts.nextEvent !== false) pub(sys, eventTopic('next_event'), { v, type: 'next_event', title: 'lab report', detail: 'computer networks', at: nextLocalAt(16, 30, t0).toISOString() });
  pub(sys, eventTopic('co2_series'), { v, type: 'co2_series', room: 'bedroom', values: CO2_BY_HOUR, threshold_ppm: 1000, max_ppm: 1500 });

  const scene = (msg: object) => pub(sys, UI_SCENE, { v, ts: now().toISOString(), ...msg });
  const PC_TOPICS = [SYSTEM_PC_OPEN, SYSTEM_PC_QUERY, SYSTEM_PC_CLOSE, SYSTEM_PC_VOLUME];
  sys.subscribe([SYSTEM_EVENTS, SYSTEM_EVENTS_RETAINED, 'vega/system/command', ...(opts.pc ? PC_TOPICS : [])]);
  if (opts.pc) {
    pub(sys, SYSTEM_PC_STATE, { v, online: true, ts: now().toISOString(), agent: 'sim', contract: CONTRACT_VERSION, host: 'SIM-PC' });
    sys.on('message', (topic, payload, packet) => {
      if (!PC_TOPICS.includes(topic) || packet.retain) return;
      let msg: unknown;
      try {
        msg = JSON.parse(payload.toString());
      } catch {
        return;
      }
      const answer = (t: string, body: object) => pub(sys, t, { v, ts: now().toISOString(), ...body }, false);
      if (topic === SYSTEM_PC_QUERY) {
        const q = pcQuery.safeParse(msg);
        if (!q.success) return;
        log(`[sim] pc_query ${q.data.what}`);
        return void answer(SYSTEM_PC_QUERY_RESULT, { id: q.data.id, ok: true, [q.data.what]: SIM_PC[q.data.what] });
      }
      if (topic === SYSTEM_PC_CLOSE) {
        const c = pcClose.safeParse(msg);
        if (!c.success) return;
        const running = SIM_RUNNING.includes(c.data.app.toLowerCase());
        log(`[sim] pc_close ${c.data.app}${running ? '' : ': not running'}`);
        return void answer(SYSTEM_PC_CLOSE_RESULT, { id: c.data.id, ok: running, ...(!running && { error: 'not_running' }) });
      }
      if (topic === SYSTEM_PC_VOLUME) {
        const p = pcVolume.safeParse(msg);
        if (!p.success) return;
        log(`[sim] pc_volume ${'level' in p.data ? p.data.level : p.data.mute ? 'mute' : 'unmute'}`);
        return void answer(SYSTEM_PC_VOLUME_RESULT, { id: p.data.id, ok: true });
      }
      const o = pcOpen.safeParse(msg);
      if (!o.success || !o.data.id) return;
      const error = 'start' in o.data && !SIM_PROGRAMS.includes(o.data.start.toLowerCase()) ? 'not_installed' : 'file' in o.data && !SIM_FILES.includes(o.data.file.toLowerCase()) ? 'not_found' : undefined;
      log(`[sim] pc_open ${JSON.stringify(o.data)}${error ? `: ${error}` : ''}`);
      answer(SYSTEM_PC_OPEN_RESULT, { id: o.data.id, ok: !error, ...(error && { error }) });
    });
  }
  sys.on('message', (topic, payload, packet) => {
    const u = parseMessage(topic, payload.toString());
    if (topic === 'vega/system/command') return log(`[sim] command: ${payload.toString()}`);
    if (!u || u.type !== 'ci' || opts.sceneRule === false) return;
    // old state replayed on subscribe, or the echo of our own startup state (lastFailed holds it already):
    // either may arrive after newer events, so neither may trigger a scene
    if (packet.retain) return;
    if (payload.toString() === startupCi) return void (startupCi = null);
    const prev = lastFailed;
    lastFailed = u.failed;
    if (u.failed > 0 && (prev === 0 || u.failed > prev)) {
      log(`[sim] CI failed in ${u.repo} -> scene alert`);
      scene({
        scene: 'alert',
        ttl: 60,
        id: `ci-${u.repo}-${u.ts}`,
        data: { title: 'build failed', ref: `${u.repo} · main`, error: `${u.repo}: ${u.failed} failing build${u.failed > 1 ? 's' : ''}`, note: 'Desk LED switched to red.' },
      });
    } else if (u.failed === 0 && prev > 0) {
      log(`[sim] CI recovered in ${u.repo} -> scene success`);
      scene({ scene: 'success', ttl: 15, id: `ci-ok-${u.repo}-${u.ts}`, data: { title: u.repo, ref: 'all builds green', checks: ['Tests passed', 'Build green'] } });
    }
  });

  const telemetry = () => {
    for (const d of devices) publishState(d);
  };
  const piTick = () => {
    pub(sys, SYSTEM_PI, { v, ts: now().toISOString(), cpu_pct: Math.round(15 + rng() * 20), temp_c: Math.round(50 + rng() * 5), mem_pct: Math.round(38 + rng() * 6), uptime_s: Math.round((now().getTime() - t0.getTime()) / 1000) + 6 * 86400 });
    pub(sys, SYSTEM_NET, { v, ts: now().toISOString(), latency_ms: Math.round(30 + rng() * 18) });
  };
  piTick();
  timers.push(setInterval(telemetry, interval), setInterval(piTick, opts.piIntervalMs ?? 5000));
  if (opts.phone) {
    const home = opts.phone;
    let step = 0;
    const phoneTick = () => pub(sys, 'owntracks/vega/phone', phoneFix(home, step++, Math.floor(now().getTime() / 1000))); // retained, like the OwnTracks app
    phoneTick();
    timers.push(setInterval(phoneTick, opts.phoneIntervalMs ?? 20_000));
  }

  // --- fake Zigbee2MQTT: one client for all its devices, its Last Will on bridge/state like the real one ---
  let zigbee: Sim['zigbee'] = null;
  if (opts.zigbee) {
    const bridge = 'zigbee2mqtt/bridge/state';
    const z = await connect(opts, `vega-sim-${tag}-zigbee2mqtt`, { topic: bridge, payload: JSON.stringify({ state: 'offline' }) });
    clients.set('zigbee2mqtt', z);
    // retained, as brief 0021 asks of the real one (device_options.retain), so a brain started later still learns each state
    const zpub = (name: string, msg: object) => pub(z, `zigbee2mqtt/${name}`, msg);
    pub(z, bridge, { state: 'online' });
    for (const name of Object.values(ZIGBEE_FAKES)) pub(z, `zigbee2mqtt/${name}/availability`, { state: 'online' });
    const lightSet = `zigbee2mqtt/${ZIGBEE_FAKES.light}/set`;
    await z.subscribeAsync(lightSet);
    z.on('message', (topic, payload) => {
      if (topic !== lightSet) return;
      let state: unknown;
      try {
        state = (JSON.parse(payload.toString()) as { state?: unknown }).state;
      } catch {
        return;
      }
      if (state !== 'ON' && state !== 'OFF') return log(`[sim] ${ZIGBEE_FAKES.light}: ignored bad set payload`);
      zpub(ZIGBEE_FAKES.light, { state, brightness: 254, linkquality: 120 });
      log(`[sim] zigbee ${ZIGBEE_FAKES.light} -> ${state}`);
    });
    zpub(ZIGBEE_FAKES.light, { state: 'OFF', brightness: 254, linkquality: 120 });
    const climate = () => {
      const e = envAt(now(), rng);
      zpub(ZIGBEE_FAKES.climate, { temperature: e.temp_c + 1, humidity: e.humidity - 4, battery: 97, linkquality: 90 });
    };
    climate();
    timers.push(setInterval(climate, interval));
    let clear: ReturnType<typeof setTimeout> | undefined;
    zigbee = {
      press: (action = 'single') => zpub(ZIGBEE_FAKES.button, { action, battery: 100, linkquality: 110 }),
      motion() {
        zpub(ZIGBEE_FAKES.motion, { occupancy: true, battery: 100 });
        clearTimeout(clear);
        clear = setTimeout(() => zpub(ZIGBEE_FAKES.motion, { occupancy: false, battery: 100 }), 10_000);
        timers.push(clear); // stop() clears it too
      },
      door: (open) => zpub(ZIGBEE_FAKES.door, { contact: !open, battery: 100 }),
    };
  }

  return {
    deviceKeys: devices.map(deviceKey),
    async killDevice(key) {
      const c = clients.get(key);
      if (!c) return;
      clients.delete(key);
      await new Promise<void>((res) => c.end(true, {}, () => res()));
    },
    async reviveDevice(key) {
      const d = devices.find((x) => deviceKey(x) === key);
      if (d && !clients.has(key)) await bringUp(d);
    },
    setCi(failed, repo = 'firmware-esp') {
      pubCi(failed, repo);
    },
    finger(id) {
      const c = clients.get('entry/door');
      if (!c) return log('[sim] no door: start with --esp');
      doorOpenUntil = now().getTime() + 5000;
      pub(c, deviceTopic('entry', 'door', 'event'), { v, ts: now().toISOString(), event: 'unlock', by: 'finger', finger: id }, false);
      publishState(ESP_DEVICES[1]!);
    },
    zigbee,
    async stop() {
      if (stopped) return;
      stopped = true;
      timers.forEach(clearInterval);
      if (opts.pc) pub(sys, SYSTEM_PC_STATE, PC_OFF);
      for (const c of [...clients.values(), sys]) await new Promise<void>((res) => c.end(false, {}, () => res()));
      clients.clear();
    },
  };
}
