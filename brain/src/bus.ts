import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { CAMERA_STATE, OWNTRACKS, PAYLOAD_VERSION, acSet, doorSet, plantSet, SYSTEM_BACKUP, SYSTEM_EAR, SYSTEM_HEALTH, SYSTEM_PC_OPEN, SYSTEM_OPS_RESULT, SYSTEM_OPS_STATE, SYSTEM_PC_OPEN_RESULT, SYSTEM_PC_POWER, SYSTEM_PC_QUERY, SYSTEM_PC_QUERY_RESULT, pcQuery, SYSTEM_PC_STATE, SYSTEM_PC_CLOSE, SYSTEM_PC_CLOSE_RESULT, SYSTEM_PC_VOLUME, SYSTEM_PC_VOLUME_RESULT, SYSTEM_PC_SUMMARY, SYSTEM_PC_DRAW, pcDraw, SYSTEM_PC_PANEL, pcPanel, pcClose, pcSummary, pcVolume, SYSTEM_PRESENCE, SYSTEM_SOUND, SYSTEM_WATCH, cameraState, SYSTEM_COMMAND, SYSTEM_PI, UI_SCENE, earMode, pcOpen, pcPower, piStats, deviceTopic, eventTopic, presenceState, relaySet, sceneMessage, systemEvent } from '@vega/contract';
import { skyOf } from './weather';
import type { Weather } from './weather';
import type { AcMode, FanSpeed, MediaKey, MoodName, PanelPart, PcAction, PcApp, PcDraw, PcPanelBody, PcQueryWhat, PcSummary, SceneMessage, ShowPart, SourceRef } from '@vega/contract';

/** A command to the air conditioner (brief 0032): part of its state, or learn the remote's protocol. */
export type AcCmd = { power?: boolean; mode?: AcMode; target_c?: number; fan_speed?: FanSpeed } | { learn: 'protocol' };

/** A scene as the brain writes it: the envelope fields `v` and `ts` are added on publish. */
export type SceneOut = SceneMessage extends infer S ? (S extends SceneMessage ? Omit<S, 'v' | 'ts'> : never) : never;

/** Everything the brain sends. Every payload is built and validated with @vega/contract before it leaves. */
export interface Bus {
  /** `once`: not retained, for a scene whose words the broker must not keep. */
  scene(s: SceneOut, once?: boolean): void;
  /** The answer to a command; `speak` is read aloud instead of the text, `sources` are the links it cites, `localAi`: written by the PC model (M15), `once`: not retained (brief 0040: never kept on the broker). */
  result(id: string, text: string, extra?: { speak?: string; /** `speak` in parts, each with its source's card (v33). */ show?: ShowPart[]; sources?: SourceRef[]; localAi?: boolean; once?: boolean; /** v36: said to someone else. */ ignored?: boolean }): void;
  setDevice(room: string, id: string, on: boolean): void;
  /** A command to the plant waterer or the door lock (brief 0025), or the air conditioner (brief 0032), on its `set` topic. */
  send(room: string, id: string, cmd: { water_s: number } | { hold_h: number } | { unlock: true } | { enroll: number } | { delete: number } | AcCmd): void;
  /** Stats of the machine the brain runs on (the Pi). */
  pi(s: { cpuPct: number; memPct: number; tempC: number | null; uptimeS: number }): void;
  /** CI state for the screen's CI/CD row (retained). */
  ci(repo: string, failed: number): void;
  /** The next calendar event, for the Idle screen (retained). */
  nextEvent(title: string, detail: string | undefined, at: number): void;
  /** The weather outside, for the mini screen (retained, v37). */
  weather(w: Weather): void;
  /** Something VEGA says on its own: shown in the chat and read aloud (not retained). */
  /** `level` 'high': urgent (contract v30), the PC's orb turns red with it. */
  announce(text: string, level?: 'high'): void;
  /** The simulated mood (retained, M26). */
  mood(s: { mood: MoodName; valence: number; arousal: number; reason: string }): void;
  /** The Pi's open health problems (retained, v27): the mini screen's red chip. */
  health(problems: { key: string; title: string }[]): void;
  /** Today's AI spending (retained, for the screen). */
  usage(u: { day: string; spentUsd: number; budgetUsd: number; calls: number; tokensIn: number; tokensOut: number }): void;
  /** Is the Vision camera plugged in (retained, M7). */
  camera(present: boolean): void;
  /** The owner home or away, from the phone (retained, M8). */
  presence(home: boolean): void;
  /** Should pc-agent listen for sound events (retained, M13). */
  ear(events: boolean): void;
  /** Lock, sleep or shut down the PC through pc-agent (M14), only after the owner confirmed. Not retained. */
  pcPower(action: PcAction): void;
  /** Open an app or https page on the PC, or press a media key, through pc-agent (brief 0031). Not retained. `id`: its answer on `pc_open/result` (v17). */
  pcOpen(what: { app: PcApp } | { url: string; /** Wait until the answer to this command is read (v33). */ after?: string } | { key: MediaKey } | { start: string } | { file: string }, id?: string): void;
  /** Ask pc-agent about the PC (v23): its answer on `pc_query/result`, matched by `id`. Not retained, QoS 1. */
  pcQuery(what: PcQueryWhat, id: string): void;
  /** Close a program on the PC by name (v24), only after the owner confirmed: its answer on `pc_close/result`. Not retained. */
  pcClose(app: string, id: string): void;
  /** The PC's volume 0–100, or mute on/off (v24): its answer on `pc_volume/result`. Not retained. */
  pcVolume(set: { level: number } | { mute: boolean }, id: string): void;
  /** Shapes pc-agent draws over the window it read for the `look` of `id` (v26, brief 0046). Not retained, QoS 1, no answer. */
  pcDraw(id: string, shapes: PcDraw['shapes']): void;
  /** A panel over the programs on the PC (v34, brief 0053); `parts`: what is read aloud about it. */
  pcPanel(id: string, panel: PcPanelBody, parts?: PanelPart[]): void;
  /** The PC in a few words for the screens (v25, retained): never a window title or an app name. */
  pcSummary(s: Omit<PcSummary, 'v' | 'ts'>): void;
}

/** Topics the brain listens to. */
export const BRAIN_SUBSCRIPTIONS = ['vega/+/+/meta', 'vega/+/+/state', 'vega/+/+/availability', 'vega/+/+/event', 'vega/+/+/diag', SYSTEM_PI, SYSTEM_COMMAND, SYSTEM_HEALTH, SYSTEM_BACKUP, SYSTEM_WATCH, SYSTEM_SOUND, SYSTEM_PC_OPEN_RESULT, SYSTEM_PC_QUERY_RESULT, SYSTEM_PC_CLOSE_RESULT, SYSTEM_PC_VOLUME_RESULT, SYSTEM_PC_STATE, SYSTEM_OPS_RESULT, SYSTEM_OPS_STATE, SYSTEM_PRESENCE, OWNTRACKS];

/** pc-agent's answers to a close or a volume order come at least once, as the orders go (review of 0041, B3). */
export const BRAIN_QOS1 = [SYSTEM_PC_CLOSE_RESULT, SYSTEM_PC_VOLUME_RESULT];

/** `announcing`: gets each announcement as the screens will, before they do. */
export function mqttBus(client: MqttClient, now: () => number = Date.now, announcing: (text: string) => void = () => {}): Bus {
  const v = PAYLOAD_VERSION;
  return {
    scene(s, once) {
      const msg = sceneMessage.parse({ v, ts: new Date(now()).toISOString(), ...s });
      client.publish(UI_SCENE, JSON.stringify(msg), { retain: !once });
    },
    result(id, text, extra = {}) {
      const msg = systemEvent.parse({
        v,
        type: 'command_result',
        id,
        result: text.slice(0, 2000),
        ...(extra.speak && { speak: extra.speak.slice(0, 300) }),
        ...(extra.sources?.length && { sources: extra.sources.slice(0, 8) }),
        ...(extra.show?.length && { show: extra.show }),
        ...(extra.localAi && { local_ai: true }),
        ...(extra.ignored && { ignored: true }),
      });
      client.publish(eventTopic('command_result'), JSON.stringify(msg), { retain: !extra.once });
    },
    setDevice(room, id, on) {
      client.publish(deviceTopic(room, id, 'set'), JSON.stringify(relaySet.parse({ v, on })));
    },
    send(room, id, cmd) {
      const msg = 'water_s' in cmd || 'hold_h' in cmd ? plantSet.parse({ v, ...cmd }) : 'unlock' in cmd || 'enroll' in cmd || 'delete' in cmd ? doorSet.parse({ v, ...cmd }) : acSet.parse({ v, ...cmd });
      client.publish(deviceTopic(room, id, 'set'), JSON.stringify(msg));
    },
    pi(s) {
      const msg = piStats.parse({ v, ts: new Date(now()).toISOString(), cpu_pct: s.cpuPct, mem_pct: s.memPct, uptime_s: s.uptimeS, ...(s.tempC !== null && { temp_c: s.tempC }) });
      client.publish(SYSTEM_PI, JSON.stringify(msg), { retain: true });
    },
    ci(repo, failed) {
      const msg = systemEvent.parse({ v, type: 'ci', repo, failed, ts: new Date(now()).toISOString() });
      client.publish(eventTopic('ci'), JSON.stringify(msg), { retain: true });
    },
    nextEvent(title, detail, at) {
      const msg = systemEvent.parse({ v, type: 'next_event', title, ...(detail && { detail }), at: new Date(at).toISOString() });
      client.publish(eventTopic('next_event'), JSON.stringify(msg), { retain: true });
    },
    weather(w) {
      const msg = systemEvent.parse({ v, type: 'weather', sky: skyOf(w.code), temp_c: w.tempC, min_c: w.minC, max_c: w.maxC, rain_pct: w.rain12hPct, ts: new Date(now()).toISOString() });
      client.publish(eventTopic('weather'), JSON.stringify(msg), { retain: true });
    },
    announce(text, level) {
      const msg = systemEvent.parse({ v, type: 'announce', text: text.slice(0, 300), ...(level && { level }), ts: new Date(now()).toISOString() });
      announcing(text.slice(0, 300));
      client.publish(eventTopic('announce'), JSON.stringify(msg));
    },
    mood(s) {
      const msg = systemEvent.parse({ v, type: 'mood', ...s, reason: s.reason.slice(0, 120), ts: new Date(now()).toISOString() });
      client.publish(eventTopic('mood'), JSON.stringify(msg), { retain: true });
    },
    health(problems) {
      const msg = systemEvent.parse({ v, type: 'health', problems, ts: new Date(now()).toISOString() });
      client.publish(eventTopic('health'), JSON.stringify(msg), { retain: true });
    },
    usage(u) {
      const msg = systemEvent.parse({ v, type: 'llm_usage', day: u.day, spent_usd: u.spentUsd, budget_usd: u.budgetUsd, calls: u.calls, tokens_in: u.tokensIn, tokens_out: u.tokensOut });
      client.publish(eventTopic('llm_usage'), JSON.stringify(msg), { retain: true });
    },
    camera(present) {
      client.publish(CAMERA_STATE, JSON.stringify(cameraState.parse({ v, camera: present ? 'on' : 'missing' })), { retain: true });
    },
    presence(home) {
      client.publish(SYSTEM_PRESENCE, JSON.stringify(presenceState.parse({ v, ts: new Date(now()).toISOString(), state: home ? 'home' : 'away' })), { retain: true });
    },
    ear(events) {
      client.publish(SYSTEM_EAR, JSON.stringify(earMode.parse({ v, ts: new Date(now()).toISOString(), events })), { retain: true });
    },
    pcPower(action) {
      client.publish(SYSTEM_PC_POWER, JSON.stringify(pcPower.parse({ v, ts: new Date(now()).toISOString(), action })));
    },
    pcOpen(what, id) {
      client.publish(SYSTEM_PC_OPEN, JSON.stringify(pcOpen.parse({ v, ts: new Date(now()).toISOString(), ...(id && { id }), ...what })));
    },
    pcQuery(what, id) {
      client.publish(SYSTEM_PC_QUERY, JSON.stringify(pcQuery.parse({ v, ts: new Date(now()).toISOString(), id, what })), { qos: 1 });
    },
    pcClose(app, id) {
      client.publish(SYSTEM_PC_CLOSE, JSON.stringify(pcClose.parse({ v, ts: new Date(now()).toISOString(), id, app })), { qos: 1 });
    },
    pcVolume(set, id) {
      client.publish(SYSTEM_PC_VOLUME, JSON.stringify(pcVolume.parse({ v, ts: new Date(now()).toISOString(), id, ...set })), { qos: 1 });
    },
    pcDraw(id, shapes) {
      client.publish(SYSTEM_PC_DRAW, JSON.stringify(pcDraw.parse({ v, ts: new Date(now()).toISOString(), id, shapes })), { qos: 1 });
    },
    pcPanel(id, panel, parts) {
      client.publish(SYSTEM_PC_PANEL, JSON.stringify(pcPanel.parse({ v, ts: new Date(now()).toISOString(), id, panel, ...(parts && { parts }) })), { qos: 1 });
    },
    pcSummary(s) {
      client.publish(SYSTEM_PC_SUMMARY, JSON.stringify(pcSummary.parse({ v, ts: new Date(now()).toISOString(), ...s })), { retain: true });
    },
  };
}

export function connect(url: string, opts: { username?: string; password?: string; clientId?: string } = {}): MqttClient {
  return mqtt.connect(url, {
    clientId: opts.clientId ?? `vega-brain-${process.pid}-${Math.random().toString(16).slice(2, 6)}`,
    username: opts.username,
    password: opts.password,
    reconnectPeriod: 2000,
    connectTimeout: 5000,
  });
}
