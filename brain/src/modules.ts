/**
 * Optional features (brief 0034 §6, M1–M4): a fixed list in code, nothing loaded from outside. Each is on, off, missing what it needs,
 * or in error. Turning one off nulls its part of the config: the live ones (looked up when used) at once, the others at the next
 * start of the brain (they are built once in service.ts). Hardware is never switched here, only shown.
 * Non-secret settings a module needs (M3) are saved as `env.<KEY>` and read by main.ts before loadConfig, so they pass the same
 * checks as brain.env; secrets are never taken here.
 */
import type { Config } from './config';
import type { HealthWatch } from './health';
import { acs, doors, plants } from './registry';
import type { Registry } from './registry';
import type { Store } from './store';

type Field = 'search' | 'youtube' | 'tts' | 'telegram' | 'github' | 'google' | 'weather' | 'localAi' | 'devicesFile';
export type ModuleState = 'on' | 'off' | 'missing' | 'error';

interface Def {
  id: string;
  /** The part of the config it lives in; none for hardware and services shown only. */
  field?: Field;
  /** Looked up when used: off and on apply at once. */
  live?: boolean;
  brief: string;
  /** What it needs from brain.env: secrets only as set or not. */
  secrets?: string[];
  /** Non-secret settings the page may write (M3). */
  config?: string[];
  /** An error while it is on and configured (a device or service missing), or null. */
  check?(c: Ctx): string | null;
  /** Hardware: whether any is there, and how many are online. */
  hardware?(c: Ctx): { total: number; online: number };
}
interface Ctx {
  config: Config;
  registry: Registry;
  health: HealthWatch | null;
}

const running = (c: Ctx, name: string) => {
  const s = c.health?.snapshot().services?.find((x) => x.name === name);
  return !s ? null : s.state === 'running' ? null : `container ${name}: ${s.state}`;
};
const count = (list: { online: boolean }[]) => ({ total: list.length, online: list.filter((d) => d.online).length });

export const MODULES: Def[] = [
  { id: 'search', field: 'search', live: true, brief: 'M6', secrets: ['TAVILY_API_KEY'] },
  { id: 'youtube', field: 'youtube', live: true, brief: '0031', secrets: ['YOUTUBE_API_KEY'] },
  { id: 'tts', field: 'tts', live: true, brief: '0030', secrets: ['AZURE_SPEECH_KEY'] },
  { id: 'telegram', field: 'telegram', brief: '0033', secrets: ['TELEGRAM_BOT_TOKEN'], config: ['TELEGRAM_CHAT_ID'] },
  { id: 'github', field: 'github', brief: 'M3', secrets: ['GITHUB_TOKEN'], config: ['GITHUB_REPOS'] },
  { id: 'google', field: 'google', brief: 'M4', secrets: ['GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN'] },
  { id: 'weather', field: 'weather', brief: 'M4', config: ['WEATHER_LAT', 'WEATHER_LON'] },
  { id: 'ollama', field: 'localAi', brief: 'M15', config: ['LLM_LOCAL'] },
  { id: 'zigbee', field: 'devicesFile', brief: '0021' },
  { id: 'vision', brief: 'M7, 0029', check: (c) => running(c, 'vega-vision') },
  { id: 'plant', brief: '0025', hardware: (c) => count(plants(c.registry)) },
  { id: 'door', brief: '0025', hardware: (c) => count(doors(c.registry)) },
  { id: 'ac', brief: '0032', hardware: (c) => count(acs(c.registry)) },
];

/** The non-secret keys the page may set, with the same rules as config.ts (a bad value would only be ignored there). */
export const CONFIG_KEYS: Record<string, (v: string) => boolean> = {
  TELEGRAM_CHAT_ID: (v) => /^\d{1,15}$/.test(v),
  GITHUB_REPOS: (v) => v.length <= 500 && v.split(',').every((r) => /^[\w.-]+\/[\w.-]+$/.test(r.trim())),
  WEATHER_LAT: (v) => v !== '' && Math.abs(Number(v)) <= 90,
  WEATHER_LON: (v) => v !== '' && Math.abs(Number(v)) <= 180,
  LLM_LOCAL: (v) => /^[a-z0-9]{1,20}$/.test(v),
};

/** brain.env plus what the page saved (`env.<KEY>`): main.ts calls this before loadConfig. */
export function withPageConfig(env: Record<string, string | undefined>, saved: Record<string, unknown>): Record<string, string | undefined> {
  const out = { ...env };
  for (const [k, check] of Object.entries(CONFIG_KEYS)) {
    const v = saved[`env.${k}`];
    if (typeof v === 'string' && check(v)) out[k] = v;
  }
  return out;
}

const shown = (c: Config, key: string): string | null => {
  switch (key) {
    case 'TELEGRAM_CHAT_ID':
      return c.telegram?.chatId != null ? String(c.telegram.chatId) : null;
    case 'GITHUB_REPOS':
      return c.github?.repos.join(',') ?? null;
    case 'WEATHER_LAT':
      return c.weather ? String(c.weather.lat) : null;
    case 'WEATHER_LON':
      return c.weather ? String(c.weather.lon) : null;
    case 'LLM_LOCAL':
      return c.localAi;
    default:
      return null;
  }
};

export interface ModuleRow {
  id: string;
  brief: string;
  state: ModuleState;
  /** Why: what is missing, or the error. */
  why: string | null;
  /** Can be switched on and off here (not hardware, not shown-only). */
  switchable: boolean;
  enabled: boolean;
  live: boolean;
  /** Saved differently from what runs: a restart of vega-brain applies it. */
  restart: boolean;
  secrets: { key: string; set: boolean }[];
  config: { key: string; value: string | null; saved: string | null }[];
  hardware: { total: number; online: number } | null;
}

export class Modules {
  /** Each module's part of the config as brain.env gave it, before turning off: what turning on returns. */
  private readonly base = new Map<string, unknown>();
  /** What the brain was built with (restart modules keep this until the next start). */
  private readonly started = new Map<string, boolean>();

  constructor(private readonly d: { config: Config; store: Store; now: () => number }) {
    const saved = d.store.settings();
    for (const m of MODULES) {
      if (!m.field) continue;
      this.base.set(m.id, d.config[m.field]);
      const on = saved[`module.${m.id}`] !== false;
      if (!on) (d.config as unknown as Record<string, unknown>)[m.field] = null;
      this.started.set(m.id, on);
    }
  }

  list(registry: Registry, health: HealthWatch | null, secretsSet: Record<string, boolean>): ModuleRow[] {
    const saved = this.d.store.settings();
    const ctx: Ctx = { config: this.d.config, registry, health };
    return MODULES.map((m) => {
      const enabled = saved[`module.${m.id}`] !== false;
      const configured = m.field ? this.base.get(m.id) != null : true;
      const secrets = (m.secrets ?? []).map((key) => ({ key, set: !!secretsSet[key] }));
      const config = (m.config ?? []).map((key) => ({ key, value: shown(this.d.config, key) ?? shown(this.baseConfig(), key), saved: typeof saved[`env.${key}`] === 'string' ? (saved[`env.${key}`] as string) : null }));
      const hw = m.hardware?.(ctx) ?? null;
      const missing = [...secrets.filter((s) => !s.set).map((s) => s.key), ...config.filter((c) => c.value === null).map((c) => c.key)];
      let state: ModuleState;
      let why: string | null = null;
      if (hw) [state, why] = hw.total === 0 ? ['missing', 'chưa có board nào gửi meta'] : hw.online === 0 ? ['error', 'mọi board đang offline'] : ['on', null];
      else if (!configured) [state, why] = ['missing', missing.length ? missing.join(', ') : 'chưa cấu hình'];
      else if (!enabled) state = 'off';
      else {
        why = m.check?.(ctx) ?? null;
        state = why ? 'error' : 'on';
      }
      return {
        id: m.id,
        brief: m.brief,
        state,
        why,
        switchable: !!m.field,
        enabled,
        live: !!m.live,
        restart: !!m.field && configured && !m.live && this.started.get(m.id) !== enabled,
        secrets,
        config,
        hardware: hw,
      };
    });
  }

  /** Turns a module on or off; live ones at once. */
  setEnabled(id: string, on: boolean): { ok: true } | { ok: false; error: string } {
    const m = MODULES.find((x) => x.id === id);
    if (!m?.field) return { ok: false, error: m ? `${id} is shown only, not switched here` : `unknown module ${id}` };
    const before = this.d.store.settings()[`module.${id}`] !== false;
    this.d.store.setSetting(`module.${id}`, on ? undefined : false, this.d.now());
    if (m.live) (this.d.config as unknown as Record<string, unknown>)[m.field] = on ? this.base.get(id) : null;
    this.d.store.audit(this.d.now(), 'module', id, String(before), String(on));
    return { ok: true };
  }

  /** Saves a non-secret setting for the next start (M3); null removes it. */
  setConfig(id: string, key: string, value: string | null): { ok: true } | { ok: false; error: string } {
    const m = MODULES.find((x) => x.id === id);
    if (!m?.config?.includes(key)) return { ok: false, error: `${key} is not a setting of ${id}` };
    const v = value?.trim() ?? null;
    if (v !== null && !CONFIG_KEYS[key]!(v)) return { ok: false, error: `${key}: not a valid value` };
    const before = this.d.store.settings()[`env.${key}`];
    this.d.store.setSetting(`env.${key}`, v ?? undefined, this.d.now());
    this.d.store.audit(this.d.now(), 'module.config', key, typeof before === 'string' ? before : null, v);
    return { ok: true };
  }

  /** The config as brain.env gave it, modules turned off included: what is set, for showing a value of a module that is off. */
  baseConfig(): Config {
    const c = { ...this.d.config } as unknown as Record<string, unknown>;
    for (const m of MODULES) if (m.field) c[m.field] = this.base.get(m.id);
    return c as unknown as Config;
  }
}
