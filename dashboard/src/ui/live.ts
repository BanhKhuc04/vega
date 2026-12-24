import { localDay } from '@vega/contract';
import type { HudApi } from '../hud';
import type { Snapshot } from '../data/types';

/** Binds live values to the Idle screen, the header and the HUD callouts via `data-live` attributes. */

export const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');
const n2 = (n: number) => String(n).padStart(2, '0');

export function fmtAgo(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

export function fmtIn(ms: number): string {
  if (ms <= 0) return 'now';
  const min = Math.floor(ms / 60_000);
  const h = Math.floor(min / 60);
  return h ? `in ${h} h ${n2(min % 60)} min` : `in ${min} min`;
}

const clock = (ts: number) => {
  const d = new Date(ts);
  return `${n2(d.getHours())}:${n2(d.getMinutes())}`;
};

export interface LiveText {
  roomName?: string;
  temp?: string;
  hum?: string;
  co2?: string;
  co2note?: string;
  co2Warn?: boolean;
  presence?: string;
  presenceSub?: string;
  meshOn?: string;
  meshTotal?: string;
  meshKinds?: string;
  ci?: string;
  ciSub?: string;
  ciBad?: boolean;
  ai?: string;
  aiSub?: string;
  aiBad?: boolean;
  next?: string;
  nextSub?: string;
  piText?: string;
  coText?: string;
  meshText?: string;
  meshSub?: string;
  latText?: string;
  spark?: number[];
  /** True while the shown values are sample data (SIM mode). */
  sample: boolean;
}

/** Room sensors report every minute or so: 15 minutes without one means the sensor is gone. */
export const ENV_STALE_MS = 15 * 60_000;

/** $0.0012 for small amounts, $0.05 for round ones. */
const usd = (n: number): string => `$${n >= 0.1 ? n.toFixed(2) : n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '.00')}`;

/** What a tile says under its "—" when nothing has reported it (review 2026-12-24, item 1). */
export const NO_SENSOR = 'Chưa có cảm biến';
export const NO_DATA = 'Chưa có dữ liệu';

/** Pure: snapshot -> the strings to show. Nothing reported means "—", never the template's sample figures. */
export function liveText(s: Snapshot, now: number): LiveText {
  const out: LiveText = { sample: s.isSample };

  if (s.env) {
    out.roomName = s.env.roomName;
    // a dead sensor's last (retained) reading is not today's room: shown as no reading, with the time it stopped
    const old = now - s.env.ts > ENV_STALE_MS;
    out.temp = s.env.tempC === null || old ? '—' : s.env.tempC.toFixed(1);
    out.hum = s.env.humidity === null || old ? '—' : String(Math.round(s.env.humidity));
    out.co2 = s.env.co2Ppm === null || old ? '—' : fmtInt(s.env.co2Ppm);
    const warn = !old && s.env.co2Ppm !== null && s.env.co2Ppm > s.co2Threshold;
    out.co2Warn = warn;
    out.co2note = old ? `no reading since ${clock(s.env.ts)}` : warn ? 'above threshold · open a window' : 'within range';
    if (s.co2Spark.length) out.spark = s.co2Spark;
  } else {
    Object.assign(out, { roomName: s.roomNames[s.primaryRoom] ?? 'Room', temp: '—', hum: '—', co2: '—', co2note: NO_SENSOR, co2Warn: false, spark: [] });
  }

  out.presence = s.presence === null ? '—' : s.presence ? 'Occupied' : 'Away';
  out.presenceSub = s.presence === null ? NO_SENSOR : 'presence sensor';

  if (s.devices.length) {
    const online = s.devices.filter((d) => d.online).length;
    out.meshOn = String(online);
    out.meshTotal = String(s.devices.length);
    const counts = new Map<string, number>();
    for (const d of s.devices) counts.set(d.kind, (counts.get(d.kind) ?? 0) + 1);
    out.meshKinds = [...counts].map(([k, n]) => `${k} ×${n}`).join(' · ');
    out.meshText = `MESH · ${online}/${s.devices.length} ONLINE`;
    out.meshSub = out.meshKinds;
  } else Object.assign(out, { meshOn: '—', meshTotal: '—', meshKinds: NO_SENSOR, meshText: 'MESH · —', meshSub: NO_SENSOR });

  if (s.ci) {
    out.ciBad = s.ci.failed > 0;
    out.ci = s.ci.failed > 0 ? `${s.ci.failed} failed build${s.ci.failed > 1 ? 's' : ''}` : 'all builds passing';
    // the brain re-checks every minute; 5 minutes without news means GitHub (or the network) is not answering
    out.ciSub = `${s.ci.repo} · ${fmtAgo(now - s.ci.ts)}${now - s.ci.ts > 5 * 60_000 ? ' · stale' : ''}`;
  } else Object.assign(out, { ci: '—', ciSub: NO_DATA, ciBad: false });

  if (s.next) {
    out.next = `${clock(s.next.at)} ${s.next.title}`;
    out.nextSub = s.next.detail ?? fmtIn(s.next.at - now);
  } else Object.assign(out, { next: '—', nextSub: NO_DATA });

  if (s.ai) {
    // a figure from an earlier day means nothing was spent today yet (the budget resets at local midnight)
    const today = s.ai.day === localDay(now);
    const spent = today ? s.ai.spentUsd : 0;
    const calls = today ? s.ai.calls : 0;
    const left = Math.max(0, s.ai.budgetUsd - spent);
    out.aiBad = spent >= s.ai.budgetUsd;
    out.ai = `${usd(spent)} used`;
    out.aiSub = out.aiBad ? `daily limit ${usd(s.ai.budgetUsd)} reached · local only` : `${usd(left)} left of ${usd(s.ai.budgetUsd)} · ${calls} call${calls === 1 ? '' : 's'}`;
  } else Object.assign(out, { ai: '—', aiSub: NO_DATA, aiBad: false });

  const pi = s.pi?.tempC == null ? '—' : `${Math.round(s.pi.tempC)}°C`;
  out.piText = `PI · ${pi}`;
  out.coText = `CORE TEMP · ${pi}`;
  out.latText = `LATENCY · ${s.net ? `${Math.round(s.net.latencyMs)} MS` : '—'}`;
  return out;
}

/** The header's status line in Idle: real problems (the brain's health checks, offline devices), never a fixed "all fine". */
export function statusLine(s: Snapshot, problems: string[] | null): string {
  if (s.isSample) return 'All systems nominal'; // SIM: the template's own line, under the sample tag
  const off = s.devices.filter((d) => !d.online).length;
  const parts: string[] = [];
  if (problems?.length) parts.push(problems.length === 1 ? problems[0]! : `${problems.length} problems`);
  if (off) parts.push(`${off} device${off > 1 ? 's' : ''} offline`);
  if (parts.length) return parts.join(' · ');
  return problems === null ? 'Status unknown' : 'All systems nominal';
}

const COUNTED = new Set(['temp', 'hum', 'co2', 'meshOn']);

export class LiveBinder {
  private last = new Map<string, string>();
  private first = true;

  constructor(
    private readonly hud: Pick<HudApi, 'zap' | 'getMode' | 'barHtml'>,
    private readonly root: ParentNode = document,
  ) {}

  render(s: Snapshot, now: number = Date.now()): void {
    const t = liveText(s, now);
    const visible = ['idle', 'listen', 'think'].includes(this.hud.getMode());
    const set = (key: string, value: string | undefined) => {
      if (value === undefined) return;
      const el = this.root.querySelector<HTMLElement>(`[data-live="${key}"]`);
      if (!el) return;
      if (this.last.get(key) === value) return;
      this.last.set(key, value);
      if (COUNTED.has(key)) {
        // the intro counts up to data-count: a number to count to, or none at all for "—" (no fake figure)
        const num = Number(value.replace(/,/g, ''));
        if (value !== '—' && Number.isFinite(num)) el.dataset.count = String(num);
        else delete el.dataset.count;
      }
      if (visible && !this.first) this.hud.zap(el, value);
      else el.textContent = value;
    };
    for (const k of ['roomName', 'temp', 'hum', 'co2', 'co2note', 'presence', 'presenceSub', 'meshOn', 'meshTotal', 'meshKinds', 'ci', 'ciSub', 'ai', 'aiSub', 'next', 'nextSub', 'piText', 'coText', 'meshText', 'meshSub', 'latText'] as const) {
      set(k, t[k]);
    }
    const toggle = (key: string, cls: string, on: boolean | undefined) => {
      if (on === undefined) return;
      this.root.querySelector(`[data-live="${key}"]`)?.classList.toggle(cls, on);
    };
    toggle('co2row', 'warn', t.co2Warn);
    toggle('cirow', 'bad', t.ciBad);
    toggle('airow', 'bad', t.aiBad);
    if (t.spark) {
      const key = t.spark.join(',');
      if (this.last.get('spark') !== key) {
        this.last.set('spark', key);
        const sp = this.root.querySelector('#spark');
        // eslint-disable-next-line no-restricted-syntax -- numbers only: no network text in this HTML
        if (sp) sp.innerHTML = this.hud.barHtml(t.spark);
      }
    }
    const tag = this.root.querySelector<HTMLElement>('#sampleTag');
    if (tag) tag.hidden = !t.sample;
    this.first = false;
  }
}
