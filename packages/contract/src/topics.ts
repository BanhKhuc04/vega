export const ROOT = 'vega';
/** Event stream (not retained). Latest-value events are also sent retained on `vega/system/events/<type>`. */
export const SYSTEM_EVENTS = 'vega/system/events';
export const SYSTEM_EVENTS_RETAINED = 'vega/system/events/+';
export const EVENT_TYPES = ['ci', 'next_event', 'co2_series', 'command_result', 'llm_usage', 'announce', 'mood', 'health', 'weather'] as const;
/** Retained slot for one kind of event, so the broker keeps the latest `ci` AND the latest `next_event`. */
export const eventTopic = (type: (typeof EVENT_TYPES)[number]): string => `${SYSTEM_EVENTS}/${type}`;
/** True for `vega/system/events` and `vega/system/events/<type>`. */
export const isEventsTopic = (topic: string): boolean => {
  if (topic === SYSTEM_EVENTS) return true;
  const rest = topic.startsWith(`${SYSTEM_EVENTS}/`) ? topic.slice(SYSTEM_EVENTS.length + 1) : '';
  return rest !== '' && !rest.includes('/');
};
export const SYSTEM_COMMAND = 'vega/system/command';
export const SYSTEM_PI = 'vega/system/pi';
export const SYSTEM_NET = 'vega/system/net';
export const UI_SCENE = 'vega/ui/scene';
export const CORE_STATE = 'vega/desk/core/state';
export const CAMERA_STATE = 'vega/desk/camera/state';
/** M8 (v8), all retained: containers seen by infra/pi/health.sh, the last run of backup.sh, the owner home or away. */
export const SYSTEM_HEALTH = 'vega/system/health';
export const SYSTEM_BACKUP = 'vega/system/backup';
export const SYSTEM_PRESENCE = 'vega/system/presence';
/** M10 (v9), retained: heartbeat of the Pi 3 watchdog (infra/pi3/vega-watch.sh). */
export const SYSTEM_WATCH = 'vega/system/watch';
/** M14 (v11), not retained: lock / sleep / shut down the PC, from the brain to pc-agent (a stale replay must never run). */
export const SYSTEM_PC_POWER = 'vega/system/pc_power';
/** Brief 0031 (v16), not retained: open an app or an https page on the PC, press a media key, from the brain to pc-agent. */
export const SYSTEM_PC_OPEN = 'vega/system/pc_open';
/** v17, not retained: pc-agent's answer to a `pc_open` order (opened, or why not), matched by the order's `id`. */
export const SYSTEM_PC_OPEN_RESULT = 'vega/system/pc_open/result';
/** v23, not retained: ask pc-agent about the PC (disks, apps, the window in front, its text, load), from the brain. */
export const SYSTEM_PC_QUERY = 'vega/system/pc_query';
/** v23, not retained: pc-agent's answer to a `pc_query`, matched by the order's `id`. */
export const SYSTEM_PC_QUERY_RESULT = 'vega/system/pc_query/result';
/** v24, retained (Last Will online:false): whether pc-agent runs, its version, contract and host. */
export const SYSTEM_PC_STATE = 'vega/system/pc_state';
/** v24, not retained: close a program on the PC (after Confirm), and pc-agent's answer. */
export const SYSTEM_PC_CLOSE = 'vega/system/pc_close';
export const SYSTEM_PC_CLOSE_RESULT = 'vega/system/pc_close/result';
/** v24, not retained: the PC's volume or mute, and pc-agent's answer. */
export const SYSTEM_PC_VOLUME = 'vega/system/pc_volume';
export const SYSTEM_PC_VOLUME_RESULT = 'vega/system/pc_volume/result';
/** v25, retained, written by the brain only: the PC in a few words for the screens (no window title, no app name). */
/** v26, not retained: shapes pc-agent draws over the window a `look` read (brief 0046). */
export const SYSTEM_PC_DRAW = 'vega/system/pc_draw';
/** v34, not retained: a panel pc-agent shows over the programs (brief 0053). The owner's own data: only pc-agent reads it. */
export const SYSTEM_PC_PANEL = 'vega/system/pc_panel';
export const SYSTEM_PC_SUMMARY = 'vega/system/pc_summary';
/**
 * Brief 0034 (v19): restart one container of a fixed list, from the brain to infra/pi/ops.sh (not retained: a replay must never
 * run); its answer (not retained); and whether ops.sh is running (retained, the broker clears it with ops.sh's Last Will).
 */
export const SYSTEM_OPS = 'vega/system/ops';
export const SYSTEM_OPS_RESULT = 'vega/system/ops/result';
export const SYSTEM_OPS_STATE = 'vega/system/ops/state';
/** M13 (v12): sound events pc-agent heard (stream), and the brain's switch for listening to them (retained). */
export const SYSTEM_SOUND = 'vega/system/sound';
export const SYSTEM_EAR = 'vega/system/ear';
/** Locations from the OwnTracks app on the owner's phone: `owntracks/<user>/<device>` (its own format, not `v`). */
export const OWNTRACKS = 'owntracks/+/+';

/** Topics the dashboard subscribes to. `vega/desk/core/state` is matched by the first pattern. */
export const DASHBOARD_SUBSCRIPTIONS = [
  'vega/+/+/state',
  'vega/+/+/meta',
  'vega/+/+/availability',
  SYSTEM_EVENTS,
  SYSTEM_EVENTS_RETAINED,
  SYSTEM_PI,
  SYSTEM_NET,
  SYSTEM_PRESENCE,
  // v25: online, the fullest drive, Focus: for the mini screen
  SYSTEM_PC_SUMMARY,
  UI_SCENE,
  // commands the voice agent heard (`via: "voice"`, v5): shown in the chat of every screen
  SYSTEM_COMMAND,
] as const;

/** Rooms that are not device rooms. */
export const RESERVED_ROOMS = ['system', 'ui'] as const;

export const ID_PATTERN = /^[a-z0-9_-]+$/;
/** `event` (v13): what happened on a device (a door unlocked, a tank ran dry), not retained. */
export type DeviceLeaf = 'state' | 'set' | 'meta' | 'availability' | 'event' | 'diag';
const LEAVES: readonly DeviceLeaf[] = ['state', 'set', 'meta', 'availability', 'event', 'diag'];

export function deviceTopic(room: string, deviceId: string, leaf: DeviceLeaf): string {
  return `${ROOT}/${room}/${deviceId}/${leaf}`;
}

export interface ParsedDeviceTopic {
  room: string;
  deviceId: string;
  leaf: DeviceLeaf;
}

/** Splits `vega/<room>/<device_id>/<leaf>`; null for anything else (including reserved rooms). */
export function parseDeviceTopic(topic: string): ParsedDeviceTopic | null {
  const p = topic.split('/');
  if (p.length !== 4 || p[0] !== ROOT) return null;
  const [, room, deviceId, leaf] = p as [string, string, string, string];
  if (!ID_PATTERN.test(room) || !ID_PATTERN.test(deviceId)) return null;
  if ((RESERVED_ROOMS as readonly string[]).includes(room)) return null;
  const l = LEAVES.find((x) => x === leaf);
  return l ? { room, deviceId, leaf: l } : null;
}
