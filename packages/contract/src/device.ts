import { z } from 'zod';
import { PAYLOAD_VERSION } from './version';

const v = z.literal(PAYLOAD_VERSION);
const ts = z.iso.datetime({ offset: true }).optional();
const num = z.number().finite();

const STATE_FIELDS = ['temp_c', 'humidity', 'co2_ppm', 'presence', 'on', 'soil_pct', 'watering', 'tank_empty', 'locked', 'lockout', 'power', 'mode', 'target_c', 'fan_speed'] as const;
/** v18 (brief 0032): the infrared air conditioner. `target_c` is the setpoint, never the room temperature (`temp_c`). */
export const AC_MODES = ['cool', 'heat', 'dry', 'fan', 'auto'] as const;
export type AcMode = (typeof AC_MODES)[number];
export const FAN_SPEEDS = ['auto', 'low', 'medium', 'high'] as const;
export type FanSpeed = (typeof FAN_SPEEDS)[number];
export const AC_MIN_C = 16;
export const AC_MAX_C = 30;
const targetC = z.number().int().min(AC_MIN_C).max(AC_MAX_C);
/** An IRremoteESP8266 protocol name the board learned from the remote, e.g. `DAIKIN312`. */
const acProtocol = z.string().regex(/^[A-Z][A-Z0-9_]{0,19}$/);
/** `vega/<room>/<device_id>/state`. Any subset of fields; at least one must be present. */
export const deviceState = z
  .object({
    v,
    ts,
    temp_c: num.min(-50).max(150).optional(),
    humidity: num.min(0).max(100).optional(),
    co2_ppm: num.min(0).max(100_000).optional(),
    presence: z.boolean().optional(),
    on: z.boolean().optional(),
    // v13 (brief 0025): the plant waterer and the fingerprint door lock. Neither reports `on`: no scene or rule switches them.
    soil_pct: num.min(0).max(100).optional(),
    watering: z.boolean().optional(),
    tank_empty: z.boolean().optional(),
    locked: z.boolean().optional(),
    lockout: z.boolean().optional(),
    // v18 (brief 0032): the air conditioner, as VEGAS last commanded it (IR is one-way). No `on`: rules and "bật hết" leave it alone.
    power: z.boolean().optional(),
    mode: z.enum(AC_MODES).optional(),
    target_c: targetC.optional(),
    fan_speed: z.enum(FAN_SPEEDS).optional(),
  })
  .refine((s) => STATE_FIELDS.some((k) => s[k] !== undefined), {
    message: 'state needs at least one reading',
  });
export type DeviceState = z.infer<typeof deviceState>;

export const DEVICE_KINDS = ['esp8266', 'esp32', 'esp32-s3', 'orangepi', 'pi', 'other'] as const;
export const deviceKind = z.enum(DEVICE_KINDS);
export type DeviceKind = z.infer<typeof deviceKind>;

export const RISKS = ['low', 'high'] as const;
/** `low`: the brain acts at once (lights, fans). `high`: needs the owner's confirmation on screen (PC power, big loads). */
export const risk = z.enum(RISKS);
export type Risk = z.infer<typeof risk>;

/**
 * `vega/<room>/<device_id>/meta` (retained). The brain builds its device dictionary and tools from it:
 * `aliases` are the words the owner uses for the device (any language), `risk` ranks physical commands.
 * A switchable device without `risk` is treated as `high`.
 */
export const deviceMeta = z.object({
  v,
  kind: deviceKind,
  room_name: z.string().min(1).max(40).optional(),
  name: z.string().min(1).max(40).optional(),
  aliases: z.array(z.string().min(1).max(30)).max(8).optional(),
  risk: risk.optional(),
  /** v18: `state` is the last command sent (infrared), not read from the device. */
  oneway: z.boolean().optional(),
  /** v18: the air conditioner's protocol, learned from its remote; missing = not learned yet. */
  ac_protocol: acProtocol.optional(),
});
export type DeviceMeta = z.infer<typeof deviceMeta>;

/**
 * v21 (brief 0036): `vega/<room>/<device_id>/diag` (retained), an ESP board's own health on connect and every minute:
 * its firmware (the repo's short commit, "dev" outside git), Wi-Fi signal in dBm, seconds since it booted.
 */
export const deviceDiag = z.object({
  v,
  fw: z.string().min(1).max(40),
  rssi: z.number().int().min(-127).max(0),
  uptime_s: z.number().int().min(0),
});
export type DeviceDiag = z.infer<typeof deviceDiag>;

/** `vega/<room>/<device_id>/availability`: plain string so it can be an MQTT Last Will. */
export const availability = z
  .string()
  .transform((s) => s.trim().toLowerCase())
  .pipe(z.enum(['online', 'offline']));
export type Availability = z.infer<typeof availability>;

/** `vega/<room>/<device_id>/set` for relays. */
export const relaySet = z.object({ v, on: z.boolean() });
export type RelaySet = z.infer<typeof relaySet>;

/** Longest watering one `set` may ask for (v13). The device caps every run at this too, and pumps at most 120 s a day. */
export const WATER_MAX_S = 30;
/** Longest pause of automatic watering one `set` may ask for (v14). */
export const HOLD_MAX_H = 24;
/**
 * `vega/<room>/<device_id>/set` of the plant waterer: water for `water_s` seconds, 0 stops (v13); or no automatic watering
 * for `hold_h` hours, 0 ends the pause (v14, M20: rain is coming). Asking for water still works during a pause.
 */
export const plantSet = z.union([z.object({ v, water_s: z.number().int().min(0).max(WATER_MAX_S) }), z.object({ v, hold_h: z.number().int().min(0).max(HOLD_MAX_H) })]);
/** Highest fingerprint template id VEGAS enrols: ids 1..127 fit every AS608/R307/R503 sensor. */
export const FINGER_MAX = 127;
const fingerId = z.number().int().min(1).max(FINGER_MAX);
/**
 * v22: any slot a sensor can hold (0..65535), in a device `event`. A finger stored outside 1..FINGER_MAX by another tool
 * still matches on a board flashed before v22 and opens the door; the brain keeps that unlock as an unknown finger.
 */
const sensorSlot = z.number().int().min(0).max(65535);
/**
 * `vega/<room>/<device_id>/set` of the fingerprint door lock (v13), one action per message. Only the brain may send it
 * (ACL), `unlock` only after the owner confirmed; `enroll` / `delete` only run once the button inside is pressed.
 */
export const doorSet = z.union([z.object({ v, unlock: z.literal(true) }), z.object({ v, enroll: fingerId }), z.object({ v, delete: fingerId })]);

/**
 * `vega/<room>/<device_id>/set` of the air conditioner (v18, brief 0032): any non-empty part of the state (the board
 * merges it with the last one and sends the full frame), or `learn` alone: listen 15 s for the remote and learn its protocol.
 */
export const acSet = z.union([
  z.object({ v, learn: z.literal('protocol') }).strict(),
  z
    .object({ v, power: z.boolean().optional(), mode: z.enum(AC_MODES).optional(), target_c: targetC.optional(), fan_speed: z.enum(FAN_SPEEDS).optional() })
    .strict()
    .refine((s) => s.power !== undefined || s.mode !== undefined || s.target_c !== undefined || s.fan_speed !== undefined, { message: 'set needs at least one field' }),
]);
export type AcSet = z.infer<typeof acSet>;

export const DEVICE_EVENTS = ['unlock', 'lockout', 'enrolled', 'enroll_failed', 'deleted', 'tank_empty', 'learned', 'learn_failed'] as const;
export const LEARN_FAILURES = ['timeout', 'noise', 'unknown'] as const;
/**
 * `vega/<room>/<device_id>/event` (v13, not retained): something that happened on a device. `by` and `finger` for
 * `unlock`; `finger` for `enrolled`, `enroll_failed`, `deleted`; `tries` for `lockout`; `protocol` for `learned` and `reason`
 * for `learn_failed` (v18, the air conditioner). `ts` once the device knows the time.
 */
export const deviceEvent = z.object({
  v,
  ts,
  event: z.enum(DEVICE_EVENTS),
  by: z.enum(['finger', 'button', 'remote']).optional(),
  finger: sensorSlot.optional(),
  tries: z.number().int().min(1).max(100).optional(),
  /** v18: `learned`: the remote's protocol; `learn_failed`: why. */
  protocol: acProtocol.optional(),
  reason: z.enum(LEARN_FAILURES).optional(),
});
export type DeviceEvent = z.infer<typeof deviceEvent>;

export const CORE_STATES = ['idle', 'listening', 'thinking', 'speaking', 'alert', 'sleep'] as const;
export const MIC_STATES = ['on', 'off', 'missing'] as const;
/**
 * `vega/desk/core/state`. `mic` (v5): the voice agent's microphone; `off` = closed by the owner's hotkey, `missing` = unplugged.
 * `events` (v12): the agent also listens for sound events (M13), so the screen shows MIC: EVENTS instead of MIC: WAKE.
 */
export const coreState = z.object({ v, state: z.enum(CORE_STATES), mic: z.enum(MIC_STATES).optional(), events: z.boolean().optional() });
export type CoreStateMsg = z.infer<typeof coreState>;
export const CAMERA_STATES = ['on', 'missing'] as const;
/** `vega/desk/camera/state` (v6, retained, from the brain): `missing` = the camera is unplugged. */
export const cameraState = z.object({ v, camera: z.enum(CAMERA_STATES) });
