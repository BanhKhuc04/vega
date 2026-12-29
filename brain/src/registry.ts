import { parseDeviceTopic, parseMessage } from '@vega/contract';
import type { AcMode, DeviceKind, FanSpeed, Risk } from '@vega/contract';
import type { Lang } from './assistant';
import { fold } from './text';

export const METRICS = ['temp', 'humidity', 'co2'] as const;
export type Metric = (typeof METRICS)[number];
const FIELD = { temp: 'tempC', humidity: 'humidity', co2: 'co2Ppm' } as const;

export interface Device {
  key: string; // `<room>/<id>`
  room: string;
  id: string;
  kind: DeviceKind | null;
  name: string | null;
  roomName: string | null;
  aliases: string[];
  /** Declared risk; null = not declared (treated as high for switches). */
  risk: Risk | null;
  online: boolean;
  tempC?: number;
  humidity?: number;
  co2Ppm?: number;
  presence?: boolean;
  on?: boolean;
  // the plant waterer and the door lock (brief 0025)
  soilPct?: number;
  watering?: boolean;
  tankEmpty?: boolean;
  locked?: boolean;
  lockout?: boolean;
  // the infrared air conditioner (brief 0032): what VEGAS last sent, not read from the unit
  power?: boolean;
  mode?: AcMode;
  targetC?: number;
  fanSpeed?: FanSpeed;
  /** The protocol the board learned from the remote; undefined = not learned yet. */
  acProtocol?: string;
  /** The door's last unlock event: how, which finger, when. */
  lastUnlock?: { by: 'finger' | 'button' | 'remote' | null; finger: number | null; at: number };
  updated: number;
  /** An ESP board's own health (brief 0036, `diag`): firmware, Wi-Fi signal in dBm, seconds since boot. */
  fw?: string;
  rssi?: number;
  uptimeS?: number;
}

/**
 * What the brain knows about the devices, built only from what they declare on MQTT (`meta`, `availability`, `state`).
 * A device is switchable once it has reported `on`; a sensor once it has reported a reading. New devices need no code.
 */
export class Registry {
  readonly devices = new Map<string, Device>();
  /** Latest `vega/system/pi`. */
  pi: { cpuPct: number | null; tempC: number | null; memPct: number | null; uptimeS: number | null } | null = null;

  /** Feeds one MQTT message; returns true if it changed a device. */
  apply(topic: string, payload: string, now = Date.now()): boolean {
    // an emptied retained meta: the device is gone (zigbee.ts clears one that left devices.yaml)
    if (payload === '' && parseDeviceTopic(topic)?.leaf === 'meta') return this.devices.delete(topic.split('/').slice(1, 3).join('/'));
    const u = parseMessage(topic, payload, now);
    if (u?.type === 'pi') {
      this.pi = { cpuPct: u.cpuPct, tempC: u.tempC, memPct: u.memPct, uptimeS: u.uptimeS };
      return true;
    }
    if (!u || (u.type !== 'meta' && u.type !== 'availability' && u.type !== 'state' && u.type !== 'deviceEvent' && u.type !== 'diag')) return false;
    const d = this.upsert(u.room, u.deviceId, now);
    if (u.type === 'meta') Object.assign(d, { kind: u.kind, name: plain(u.name), roomName: plain(u.roomName), aliases: u.aliases.map(plain).filter((a): a is string => a !== null), risk: u.risk, acProtocol: u.acProtocol });
    else if (u.type === 'availability') d.online = u.online;
    else if (u.type === 'diag') Object.assign(d, { fw: u.fw, rssi: u.rssi, uptimeS: u.uptimeS });
    else if (u.type === 'deviceEvent') {
      if (u.event === 'unlock') d.lastUnlock = { by: u.by, finger: u.finger, at: u.ts };
    } else {
      for (const k of ['tempC', 'humidity', 'co2Ppm', 'presence', 'on', 'soilPct', 'watering', 'tankEmpty', 'locked', 'lockout', 'power', 'mode', 'targetC', 'fanSpeed'] as const) if (u[k] !== undefined) Object.assign(d, { [k]: u[k] });
      d.online = true; // a device that reports is alive, even if its retained `availability` has not arrived yet
    }
    return true;
  }

  private upsert(room: string, id: string, now: number): Device {
    const key = `${room}/${id}`;
    let d = this.devices.get(key);
    if (!d) {
      d = { key, room, id, kind: null, name: null, roomName: null, aliases: [], risk: null, online: false, updated: now };
      this.devices.set(key, d);
    }
    d.updated = now;
    return d;
  }

  get(key: string): Device | undefined {
    return this.devices.get(key);
  }
  all(): Device[] {
    return [...this.devices.values()].sort((a, b) => a.key.localeCompare(b.key));
  }
  switches(): Device[] {
    return this.all().filter((d) => d.on !== undefined);
  }
  rooms(): string[] {
    return [...new Set(this.all().map((d) => d.room))];
  }
  /** Devices with a reading for `metric`, optionally in one room. */
  sensors(metric: Metric, room?: string): Device[] {
    return this.all().filter((d) => d[FIELD[metric]] !== undefined && (!room || d.room === room));
  }
  reading(d: Device, metric: Metric): number | undefined {
    return d[FIELD[metric]];
  }
}

/**
 * A device writes its own meta, and any holder of that board's MQTT password can (finding 49): names, rooms and aliases
 * reach the AI in tool descriptions and tool results, so they keep plain words only, at most 40 characters each (the contract's cap), never the
 * punctuation an instruction needs (":", quotes, <>, new lines). Vietnamese letters stay. Cleaned once here, so every
 * tool result built from the registry (list_devices, history, set_device...) gets the clean form too.
 */
export function plain(s: string | null | undefined): string | null {
  const t = (s ?? '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N} .'()/-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
    .trim();
  return t || null;
}

/** The English names a board gives itself, as a Vietnamese answer says them. Any other name is said as the board has it. */
const VI_ROOM: Record<string, string> = { bedroom: 'phòng ngủ', 'living room': 'phòng khách', livingroom: 'phòng khách', kitchen: 'bếp', balcony: 'ban công', bathroom: 'phòng tắm', hallway: 'hành lang', entry: 'lối vào', desk: 'bàn làm việc', garage: 'nhà xe', garden: 'vườn', house: 'nhà', office: 'phòng làm việc' };
const VI_DEVICE: Record<string, string> = { light: 'đèn', lamp: 'đèn', plug: 'ổ cắm', socket: 'ổ cắm', fan: 'quạt', plant: 'cây', door: 'cửa', 'front door': 'cửa chính', ac: 'điều hoà', curtain: 'rèm', kettle: 'ấm đun nước', env: 'cảm biến', radar: 'cảm biến có người', core: 'mạch chính' };
/** At the start of a sentence. */
export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** Inside a sentence "Phòng khách" and "Điều hoà" are common nouns; a name with no Vietnamese letter may be a brand. */
const inside = (s: string) => (/[À-ỹđĐ]/u.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
export const roomIn = (name: string, lang: Lang): string => (lang === 'vi' ? (VI_ROOM[fold(name)] ?? inside(name)) : name);
/** "Living room light", "đèn phòng khách" */
export function label(d: Device, lang: Lang = 'en'): string {
  const [room, name] = [d.roomName ?? d.room, d.name ?? d.id];
  if (lang !== 'vi') return `${room} ${name}`;
  const [r, n] = [roomIn(room, lang), VI_DEVICE[fold(name)] ?? inside(name)];
  return n === 'cửa chính' || ` ${fold(n)} `.includes(` ${fold(r)} `) ? n : `${n} ${r}`; // "đèn phòng khách" has its room already
}
export const roomLabel = (reg: Registry, room: string, lang: Lang = 'en'): string => roomIn(reg.all().find((d) => d.room === room && d.roomName)?.roomName ?? room, lang);
/** The plant waterers and the door locks (brief 0025): known by what they report, like switches by `on`. */
export const plants = (reg: Registry): Device[] => reg.all().filter((d) => d.soilPct !== undefined || d.watering !== undefined);
export const doors = (reg: Registry): Device[] => reg.all().filter((d) => d.locked !== undefined);
/** The infrared air conditioners (brief 0032): known by `power`. Not switches: rules and "bật hết" leave them alone. */
export const acs = (reg: Registry): Device[] => reg.all().filter((d) => d.power !== undefined);
/** Switches need confirmation unless they declare `risk: low`. */
export const needsConfirm = (d: Device): boolean => d.risk !== 'low';
