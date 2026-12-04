import { z } from 'zod';
import { PAYLOAD_VERSION } from './version';

const v = z.literal(PAYLOAD_VERSION);
const ts = z.iso.datetime({ offset: true }).optional();
const num = z.number().finite();

const STATE_FIELDS = ['temp_c', 'humidity', 'co2_ppm', 'presence', 'on', 'soil_pct', 'watering', 'tank_empty', 'locked', 'lockout'] as const;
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
});
export type DeviceMeta = z.infer<typeof deviceMeta>;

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
/** Fingerprint template ids that fit every AS608/R307/R503 sensor. */
const fingerId = z.number().int().min(1).max(127);
/**
 * `vega/<room>/<device_id>/set` of the fingerprint door lock (v13), one action per message. Only the brain may send it
 * (ACL), `unlock` only after the owner confirmed; `enroll` / `delete` only run once the button inside is pressed.
 */
export const doorSet = z.union([z.object({ v, unlock: z.literal(true) }), z.object({ v, enroll: fingerId }), z.object({ v, delete: fingerId })]);

export const DEVICE_EVENTS = ['unlock', 'lockout', 'enrolled', 'enroll_failed', 'deleted', 'tank_empty'] as const;
/**
 * `vega/<room>/<device_id>/event` (v13, not retained): something that happened on a device. `by` and `finger` for
 * `unlock`; `finger` for `enrolled`, `enroll_failed`, `deleted`; `tries` for `lockout`. `ts` once the device knows the time.
 */
export const deviceEvent = z.object({
  v,
  ts,
  event: z.enum(DEVICE_EVENTS),
  by: z.enum(['finger', 'button', 'remote']).optional(),
  finger: fingerId.optional(),
  tries: z.number().int().min(1).max(100).optional(),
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
