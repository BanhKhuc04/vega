/**
 * Zigbee devices (M2, brief 0021). Zigbee2MQTT on the Pi 3 publishes `zigbee2mqtt/<friendly name>` in its own format; the
 * brain translates it to and from the contract (`vega/<room>/<id>/{meta,state,availability,set}`) with the device book
 * (infra/pi/devices.yaml), so screens, the local router and the LLM tools see Zigbee devices like ESP ones.
 * Buttons and door contacts have no contract field: they only feed the rules.
 */
import { parse } from 'yaml';
import { z } from 'zod';
import { ID_PATTERN, PAYLOAD_VERSION, RESERVED_ROOMS, deviceMeta, deviceState, deviceTopic, relaySet } from '@vega/contract';
import type { DeviceMeta } from '@vega/contract';

const PREFIX = 'zigbee2mqtt/';
/** What the brain subscribes to. Friendly names with `/` are refused by the book, so `+` catches every device. */
export const ZIGBEE_SUBSCRIPTIONS = [`${PREFIX}+`, `${PREFIX}+/availability`, `${PREFIX}bridge/state`];

export const ZIGBEE_KINDS = ['light', 'plug', 'switch', 'button', 'motion', 'contact', 'climate'] as const;
export type ZigbeeKind = (typeof ZIGBEE_KINDS)[number];
const ACTUATORS: ReadonlySet<ZigbeeKind> = new Set(['light', 'plug', 'switch']);

const slug = z.string().regex(ID_PATTERN, 'lowercase letters, digits, _ or -');
/**
 * The ESP boards' own ids (their MQTT users write vega/+/<id>/…, infra/pi/mosquitto/acl): a saved key with one is never
 * cleared, whatever the book says, since the board's own retained meta may sit there.
 */
export const ESP_IDS: readonly string[] = ['plant', 'door', 'ac'];
const entry = deviceMeta
  .pick({ room_name: true, name: true, aliases: true, risk: true })
  .extend({ room: slug.refine((r) => !(RESERVED_ROOMS as readonly string[]).includes(r), 'reserved room'), id: slug, kind: z.enum(ZIGBEE_KINDS) })
  .strict();

export interface ZigbeeDevice {
  /** The friendly name in Zigbee2MQTT. */
  name: string;
  room: string;
  id: string;
  kind: ZigbeeKind;
  meta: Pick<DeviceMeta, 'room_name' | 'name' | 'aliases' | 'risk'>;
}

/** The device book: a YAML map friendly name → device. Bad entries are reported and left out; the rest still work. */
export function parseBook(text: string): { devices: ZigbeeDevice[]; errors: string[] } {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (e) {
    return { devices: [], errors: [`not valid YAML: ${(e as Error).message}`] };
  }
  if (doc === null || doc === undefined) return { devices: [], errors: [] };
  if (typeof doc !== 'object' || Array.isArray(doc)) return { devices: [], errors: ['the book must be a map: friendly name → device'] };
  const devices: ZigbeeDevice[] = [];
  const errors: string[] = [];
  const keys = new Set<string>();
  for (const [name, raw] of Object.entries(doc)) {
    if (!name.trim() || /[/+#]/.test(name)) {
      errors.push(`"${name}": a friendly name cannot be empty or contain / + #`);
      continue;
    }
    const r = entry.safeParse(raw);
    if (!r.success) {
      errors.push(`"${name}": ${r.error.issues.map((i) => `${i.path.join('.') || 'entry'} ${i.message}`).join('; ')}`);
      continue;
    }
    const { room, id, kind, ...meta } = r.data;
    if (keys.has(`${room}/${id}`)) {
      errors.push(`"${name}": ${room}/${id} is already used by another device`);
      continue;
    }
    keys.add(`${room}/${id}`);
    devices.push({ name, room, id, kind, meta });
  }
  return { devices, errors };
}

export interface ZigbeeDeps {
  devices: ZigbeeDevice[];
  publish(topic: string, payload: string, retain: boolean): void;
  /** A field only the rules see: `contact` (`open`/`closed`) and a button's `action`. */
  onEvent(key: string, field: 'contact' | 'action', value: string): void;
  log(msg: string): void;
  now?: () => number;
  /** The keys announced by the last run, and where to keep this run's (finding 52): a key that left devices.yaml is cleared. */
  lastKeys?: string[];
  saveKeys?(keys: string[]): void;
  /** The book's errors: with any, or with no device left while the last run had some, nothing is cleared or saved. */
  errors?: readonly string[];
}

/** `{"state":"online"}` (Zigbee2MQTT 2.x) or the plain string (older). */
function stateOf(payload: string): 'online' | 'offline' | null {
  let s: unknown = payload.trim();
  try {
    s = (JSON.parse(payload) as { state?: unknown }).state;
  } catch {
    // plain string
  }
  return s === 'online' || s === 'offline' ? s : null;
}

export class Zigbee {
  private readonly byName: Map<string, ZigbeeDevice>;
  private readonly byKey: Map<string, ZigbeeDevice>;
  private readonly online = new Map<string, boolean>();
  /** The bridge's last word (bridge/state): false after its Last Will, null before it said anything. */
  private bridge: boolean | null = null;
  /** Devices whose "online" came while the bridge was offline: on the brain's own reconnect a retained device topic can
   * arrive before the retained bridge/state=online, and a sleepy sensor would stay offline for hours (review of #183). */
  private readonly held = new Set<ZigbeeDevice>();
  private readonly unknown = new Set<string>();
  /** Keys of the last run no longer in devices.yaml (renamed, moved or removed). */
  private readonly gone: Set<string>;
  private readonly trusted: boolean;
  private cleared = false;

  constructor(private readonly d: ZigbeeDeps) {
    this.byName = new Map(d.devices.map((x) => [x.name, x]));
    this.byKey = new Map(d.devices.map((x) => [`${x.room}/${x.id}`, x]));
    const last = d.lastKeys ?? [];
    // a typo in devices.yaml or a missing file must not wipe every device's retained topics
    this.trusted = !d.errors?.length && (this.byKey.size > 0 || last.length === 0);
    this.gone = new Set(this.trusted ? last.filter((k) => !this.byKey.has(k) && !ESP_IDS.includes(k.split('/')[1]!)) : []);
  }

  /**
   * Publishes every device's `meta` (retained), on each connection to the broker. The first time, the retained topics of a
   * device that left devices.yaml are emptied: otherwise it stays listed, online with its last state, as a ghost.
   */
  announce(): void {
    if (!this.cleared) {
      for (const k of this.gone) {
        const [room, id] = k.split('/') as [string, string];
        for (const leaf of ['meta', 'state', 'availability'] as const) this.d.publish(deviceTopic(room, id, leaf), '', true);
        this.d.log(`[zigbee] ${k} is no longer in devices.yaml: its retained meta, state and availability cleared`);
      }
      if (this.trusted) this.d.saveKeys?.([...this.byKey.keys()]);
      else if (this.d.lastKeys?.length) this.d.log('[zigbee] devices.yaml has errors or no devices: old retained topics kept, the saved key list unchanged');
      this.cleared = true;
    }
    for (const x of this.byName.values()) {
      const meta = deviceMeta.parse({ v: PAYLOAD_VERSION, kind: 'other', ...x.meta });
      this.d.publish(deviceTopic(x.room, x.id, 'meta'), JSON.stringify(meta), true);
    }
  }

  /** A message on `zigbee2mqtt/...`. Retained button presses are old news and never reach the rules. */
  onMessage(topic: string, payload: string, retained = false): void {
    const rest = topic.slice(PREFIX.length);
    if (rest === 'bridge/state') {
      // the bridge's Last Will: the Pi 3 or Zigbee2MQTT is gone, so is every Zigbee device
      const st = stateOf(payload);
      if (st) this.bridge = st === 'online';
      if (st === 'offline') for (const x of this.byName.values()) this.setOnline(x, false);
      if (st === 'online') {
        for (const x of this.held) this.setOnline(x, true);
        this.held.clear();
      }
      return;
    }
    const avail = rest.endsWith('/availability');
    const name = avail ? rest.slice(0, -'/availability'.length) : rest;
    const x = this.byName.get(name);
    if (!x) {
      if (!this.unknown.has(name) && name !== 'bridge') this.d.log(`[zigbee] unknown device "${name}": add it to devices.yaml`);
      this.unknown.add(name);
      return;
    }
    if (avail) {
      const s = stateOf(payload);
      if (s) this.setOnline(x, s === 'online');
      return;
    }
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(payload) as Record<string, unknown>;
    } catch {
      return;
    }
    if (typeof m !== 'object' || m === null) return;
    this.setOnline(x, true);
    const key = `${x.room}/${x.id}`;
    const st: Record<string, number | boolean> = {};
    if (ACTUATORS.has(x.kind) && (m.state === 'ON' || m.state === 'OFF')) st.on = m.state === 'ON';
    if (x.kind === 'motion' && typeof m.occupancy === 'boolean') st.presence = m.occupancy;
    if (x.kind === 'climate') {
      if (typeof m.temperature === 'number') st.temp_c = m.temperature;
      if (typeof m.humidity === 'number') st.humidity = m.humidity;
      if (typeof m.co2 === 'number') st.co2_ppm = m.co2;
    }
    if (Object.keys(st).length) {
      const r = deviceState.safeParse({ v: PAYLOAD_VERSION, ts: new Date((this.d.now ?? Date.now)()).toISOString(), ...st });
      if (r.success) this.d.publish(deviceTopic(x.room, x.id, 'state'), JSON.stringify(r.data), true);
      else this.d.log(`[zigbee] "${name}": reading outside the contract's range, dropped`);
    }
    if (x.kind === 'contact' && typeof m.contact === 'boolean') this.d.onEvent(key, 'contact', m.contact ? 'closed' : 'open');
    if (x.kind === 'button' && typeof m.action === 'string' && m.action && !retained) this.d.onEvent(key, 'action', m.action);
  }

  /** `vega/<room>/<id>/set` → `zigbee2mqtt/<name>/set`, for lights, plugs and switches only. */
  onSet(room: string, id: string, payload: string): void {
    const x = this.byKey.get(`${room}/${id}`);
    if (!x && this.gone.has(`${room}/${id}`)) this.d.log(`[zigbee] set for ${room}/${id}: not in devices.yaml any more, not sent`);
    if (!x || !ACTUATORS.has(x.kind)) return;
    let raw: unknown;
    try {
      raw = JSON.parse(payload);
    } catch {
      return;
    }
    const r = relaySet.safeParse(raw);
    if (r.success) this.d.publish(`${PREFIX}${x.name}/set`, JSON.stringify({ state: r.data.on ? 'ON' : 'OFF' }), false);
  }

  private setOnline(x: ZigbeeDevice, online: boolean): void {
    // finding 80: a device's "online" stays retained after the bridge died; delivered after the Will (a subscribe, a
    // reconnect) it must not bring the device back while the bridge is gone
    if (online && this.bridge === false) {
      this.held.add(x);
      return;
    }
    if (!online) this.held.delete(x);
    if (this.online.get(x.name) === online) return;
    this.online.set(x.name, online);
    this.d.publish(deviceTopic(x.room, x.id, 'availability'), online ? 'online' : 'offline', true);
  }
}
