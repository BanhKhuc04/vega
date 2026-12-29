/**
 * The home at a glance (M24, brief 0028): who is home, every device by room, what happened in the last hours, and the
 * habits found in the last 14 days. One read-only tool, so the AI reasons on facts instead of guessing.
 */
import type { Device, Registry } from './registry';
import { SEEN_MS } from './store';
import type { DeviceEventRow, Store } from './store';
import { findRepeats } from './suggest';
import { unknownFinger } from './esp';

const HOUR = 3_600_000;
export const HABIT_DAYS = 14;
/** A habit is something done within the same hour of the day on at least half of the last 14 days. */
const HABIT_MIN_DAYS = 7;
const HABIT_EVENTS = new Set(['on', 'off', 'unlock', 'watered']);
const MAX_EVENTS = 40;

export interface Habit {
  key: string;
  text: string;
  at: string;
  days: number;
}

const name = (d: Device | undefined, key: string): string => (d ? `${d.roomName ?? d.room} ${d.name ?? d.id}` : key);

/** What an alert of health.ts is about, by its key: a machine, named (an AI read "health alert: watch" as the owner's smartwatch). */
const MACHINE: Record<string, string> = {
  'health-stale': "the Pi's own report is silent",
  watch: 'the Pi 3 does not answer',
  'watch-power': 'the Pi 3 is short of power',
  disk: "the Pi's disk is almost full",
  hot: 'the Pi is too hot',
  backup: 'the backup is late or failed',
  'backup-offsite': 'the backup is on the Pi only',
  phone: 'Telegram alerts do not go out',
  'db-corrupt': "the brain's database was corrupt",
  'db-damaged': "the brain's database is corrupt",
  'db-unsaved': "the brain's database is not being saved",
};
const machine = (key: string) => MACHINE[key] ?? key.replace(/^svc-(.+)/, '$1 is down').replace(/^restart-(.+)/, '$1 keeps restarting');

/** One line of the home's history, e.g. "Entry Front door opened by Mẹ". */
export function eventText(e: DeviceEventRow, reg: Registry, fingers: Record<number, string>): string {
  if (e.device === 'system/health') return `machine alert: ${machine(e.event)}`;
  const n = name(reg.get(e.device), e.device);
  switch (e.event) {
    case 'unlock':
      return e.by === 'finger' ? `${n} opened by ${(e.finger !== null && fingers[e.finger]) || `${e.finger !== null && unknownFinger(e.finger) ? 'unknown ' : ''}finger #${e.finger}`}` : e.by === 'button' ? `${n} opened from inside` : `${n} opened by VEGAS`;
    case 'on':
    case 'off':
      return `${n} turned ${e.event}`;
    case 'watered':
      return `${n} watered`;
    default:
      return `${n}: ${e.event.replace(/_/g, ' ')}`;
  }
}

/** Things done at about the same time on most days, from the device history (switches, the door, watering). */
export function habits(store: Store, reg: Registry, fingers: Record<number, string>, now: number): Habit[] {
  const rows = store
    .eventsSince(now - HABIT_DAYS * 24 * HOUR)
    .filter((e) => HABIT_EVENTS.has(e.event))
    .map((e) => ({ ts: e.ts, text: eventText(e, reg, fingers) }));
  const hidden = store.hiddenHabits();
  return findRepeats(rows)
    .filter((r) => r.days >= HABIT_MIN_DAYS && !hidden.has(r.key))
    .map((r) => ({ key: r.key, text: r.text, at: r.at, days: r.days }));
}

function state(d: Device): string {
  const parts = [
    d.on !== undefined && (d.on ? 'on' : 'off'),
    d.locked !== undefined && (d.locked ? 'locked' : 'unlocked'),
    d.lockout && 'fingerprint lockout',
    d.tempC !== undefined && `${d.tempC}°C`,
    d.humidity !== undefined && `humidity ${Math.round(d.humidity)}%`,
    d.co2Ppm !== undefined && `CO₂ ${Math.round(d.co2Ppm)} ppm`,
    d.presence !== undefined && (d.presence ? 'someone there' : 'nobody there'),
    d.soilPct !== undefined && `soil ${Math.round(d.soilPct)}%`,
    d.watering && 'watering',
    d.tankEmpty && 'tank empty',
    // the air conditioner (brief 0032): infrared is one-way, this is VEGAS's last command
    d.power !== undefined && `${d.power ? `on ${d.mode ?? ''} ${d.targetC ?? '?'}°C`.replace('  ', ' ') : 'off'} (last command)`,
    !d.online && 'offline',
  ].filter(Boolean);
  return `${d.name ?? d.id}${parts.length ? ` (${parts.join(', ')})` : ''}`;
}

export interface HomeStateDeps {
  registry: Registry;
  store: Store;
  fingers: Record<number, string>;
  atHome: boolean | null;
  guests: boolean;
}

/** The text the `home_state` tool returns; local times. */
export function homeState(d: HomeStateDeps, now: number, hours = 24): string {
  const t = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
  const day = (ms: number) => new Date(ms).toDateString().slice(0, 10);
  const lines = [`Now: ${day(now)} ${t(now)}. Someone home: ${d.atHome === null ? 'unknown' : d.atHome ? 'yes' : 'no'}${d.guests ? ', guest mode on' : ''}.`];
  const rooms = new Map<string, Device[]>();
  for (const x of d.registry.all()) rooms.set(x.roomName ?? x.room, [...(rooms.get(x.roomName ?? x.room) ?? []), x]);
  lines.push(rooms.size ? 'Rooms:' : 'No devices yet.', ...[...rooms].map(([r, ds]) => `- ${r}: ${ds.map(state).join('; ')}`));
  const unseen = [...rooms].filter(([, ds]) => !ds.some((x) => x.presence !== undefined)).map(([r]) => r);
  if (unseen.length) lines.push(`No sensor can tell whether anyone is in: ${unseen.join(', ')}. Say you do not know, never that nobody is there.`);
  const all = d.store.eventsSince(now - hours * HOUR);
  const last = new Map(all.map((e) => [`${e.device} ${e.event}`, e]));
  const events = all.filter((e) => e.device !== 'system/health' || last.get(`${e.device} ${e.event}`) === e).slice(-MAX_EVENTS); // an alert that keeps coming: its last time only
  lines.push(events.length ? `Last ${hours} h:` : `Nothing happened in the last ${hours} h.`);
  for (const e of events) lines.push(`- ${day(e.ts) === day(now) ? '' : `${day(e.ts)} `}${t(e.ts)} ${eventText(e, d.registry, d.fingers)}`);
  // the AI made up when the owner came home from a day with nothing in it
  if (!events.some((e) => e.event === 'unlock')) lines.push('When people came home, left or slept is not recorded: say you do not know.');
  const seen = d.store.lastSeen(now - SEEN_MS);
  if (seen.length) lines.push(`Seen by the camera (last 7 days, latest first): ${seen.map((s) => `${s.label} ${day(s.ts) === day(now) ? '' : `${day(s.ts)} `}${t(s.ts)}${s.source === 'photo' ? ' (photo)' : ''}`).join('; ')}.`);
  const hs = habits(d.store, d.registry, d.fingers, now);
  if (hs.length) lines.push(`Habits (last ${HABIT_DAYS} days):`, ...hs.map((h) => `- ${h.text} around ${h.at} (${h.days} days)`));
  return lines.join('\n');
}
