import type { CoreStateMsg, DeviceKind, SceneMessage, Sky, SourceRef } from '@vega/contract';

export type CoreState = CoreStateMsg['state'];
/** Extra parts of an answer: what to read aloud (null = the text itself) and the sources it cites. */
export interface ResultExtra {
  speak: string | null;
  sources: SourceRef[];
}
/** What the header chip shows. */
export type ConnState = 'live' | 'reconnecting' | 'offline' | 'sim';
export type KnownKind = DeviceKind | 'unknown';

export interface RoomEnv {
  room: string;
  roomName: string;
  tempC: number | null;
  humidity: number | null;
  co2Ppm: number | null;
  ts: number;
}

export interface Device {
  id: string; // "<room>/<device_id>"
  kind: KnownKind;
  online: boolean;
}

export interface Snapshot {
  sourceKind: 'mock' | 'mqtt';
  /** Everything shown is simulated (SIM mode). */
  isSample: boolean;
  conn: ConnState;
  /** Room whose readings drive the Idle screen. */
  primaryRoom: string;
  env: RoomEnv | null;
  roomNames: Record<string, string>;
  /** Last 24 CO₂ readings for the sparkline. */
  co2Spark: number[];
  co2Threshold: number;
  presence: boolean | null;
  devices: Device[];
  ci: { repo: string; failed: number; ts: number } | null;
  /** The brain's AI spending today (cost ledger). */
  ai: { day: string; spentUsd: number; budgetUsd: number; calls: number } | null;
  next: { title: string; detail: string | null; at: number } | null;
  /** Outside, now and today's range (v37). */
  weather: { sky: Sky; tempC: number; minC: number; maxC: number; rainPct: number; ts: number } | null;
  co2Series: { room: string; values: number[]; thresholdPpm: number; maxPpm: number } | null;
  pi: { cpuPct: number | null; tempC: number | null; memPct: number | null; uptimeS: number | null } | null;
  net: { latencyMs: number } | null;
  /** v25 `pc_summary`: the PC in a few words (the mini screen); null until the brain said it. */
  pc: { online: boolean; host: string | null; disk: { drive: string; freeGb: number; usedPct: number } | null; focus: boolean } | null;
  core: CoreState;
  /** The voice agent's microphone (M5.2); null = no agent has reported. */
  mic: 'on' | 'off' | 'missing' | null;
  /** The agent also listens for sound events (M13); null = it did not say. */
  events: boolean | null;
  /** The Vision camera on the Pi (M7): plugged in or not; null = no vision model, nothing reported. */
  camera: boolean | null;
  /** The owner home or away, from the phone (M8); null = no phone reports. */
  home: boolean | null;
  /** The last answer was written by the AI on the owner's PC (M15): the LOCAL AI chip. */
  localAi: boolean;
  /** VEGAS's simulated mood (M26); null = the brain sent none. */
  mood: { mood: 'calm' | 'happy' | 'worried' | 'missing'; reason: string } | null;
}

export interface VegaDataSource {
  readonly kind: 'mock' | 'mqtt';
  start(): void;
  stop(): void;
  getSnapshot(): Snapshot;
  subscribe(listener: (s: Snapshot) => void): () => void;
  /** Scenes pushed by the brain on `vega/ui/scene` (already validated). */
  onScene(listener: (s: SceneMessage) => void): () => void;
  /** Answers of the brain (`command_result`): command id, full text, and what to read aloud / the cited sources. */
  onResult(listener: (id: string, text: string, extra: ResultExtra) => void): () => void;
  /** What the brain says on its own (a reminder, the morning briefing). */
  onAnnounce(listener: (text: string) => void): () => void;
  /** A command the voice agent heard (`via: "voice"`): shown in the chat, read aloud by the agent, not here. */
  onVoiceCommand(listener: (id: string, text: string) => void): () => void;
  /** Publishes a typed command. Returns its id, or null if it could not be sent. */
  sendCommand(text: string): string | null;
}
