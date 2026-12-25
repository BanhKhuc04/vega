/**
 * The admin page's and the PC app's link to the brain (briefs 0034, 0048): JSON from /api/*, with the token from /config.js.
 * No Astryx here: the PC app does not load it.
 */
import { useEffect, useRef, useState } from 'react';

const token = (window as unknown as { __VEGA__?: { consoleToken?: string } }).__VEGA__?.consoleToken;

/** `status` 0 = no answer; `body` is the brain's JSON answer to a refusal (409 and 422 of the config routes carry data). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly body: unknown = null,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) } });
  } catch {
    throw new ApiError('Không nối được VEGAS. Kiểm tra Pi đang bật và máy này đang trong tailnet.');
  }
  if (r.status === 401) throw new ApiError('Mã truy cập (CONSOLE_TOKEN) sai. Chạy lại setup.sh trên Pi rồi tải lại trang.', 401);
  if (r.status === 503) throw new ApiError('Phần đọc dữ liệu đang tắt: đặt CONSOLE_TOKEN trong infra/pi/.env (setup.sh làm sẵn), rồi khởi động lại stack.', 503);
  if (r.status === 502 || r.status === 504) throw new ApiError('Bộ não trên Pi không trả lời.', r.status);
  if (!r.ok) {
    // the brain says why in `{ error }`; shown as text (React, toasts), never as HTML
    const body = (await r.json().catch(() => null)) as { error?: unknown } | null;
    const why = typeof body?.error === 'string' && body.error ? `: ${body.error.replace(/\.$/, '')}` : '';
    throw new ApiError(`Bộ não từ chối yêu cầu (HTTP ${r.status})${why}.`, r.status, body);
  }
  return (await r.json()) as T;
}

export const post = <T>(path: string, body: object) => api<T>(path, { method: 'POST', body: JSON.stringify(body) });
export const put = <T>(path: string, body: object) => api<T>(path, { method: 'PUT', body: JSON.stringify(body) });
export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : `Có lỗi: ${(e as Error).message}`);

/** Loads once, again on `reload()`, and every `everyMs` while the page is visible. The last good data stays on an error. */
export function useLoad<T>(load: () => Promise<T>, everyMs = 0): { data?: T; error?: string; reload: () => void } {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  const [n, setN] = useState(0);
  const loader = useRef(load);
  loader.current = load;
  useEffect(() => {
    let live = true;
    loader.current().then(
      (data) => live && setState({ data }),
      (e: unknown) => live && setState((s) => ({ ...s, error: errorText(e) })),
    );
    return () => void (live = false);
  }, [n]);
  useEffect(() => {
    if (!everyMs) return;
    const t = setInterval(() => document.visibilityState === 'visible' && setN((x) => x + 1), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

/** Vietnamese style: "$0" for nothing, "$0,0035" for a fraction of a cent, "$1,20" otherwise. */
export const usd = (n: number) => {
  const s = n.toFixed(n < 0.01 ? 4 : 2);
  return Number(s) === 0 ? '$0' : `$${s.replace('.', ',')}`;
};
export const time = (ms: number) => new Date(ms).toLocaleString('vi-VN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export function ago(ms: number, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - ms) / 60_000));
  return m < 1 ? 'vừa xong' : m < 60 ? `${m} phút trước` : m < 48 * 60 ? `${Math.round(m / 60)} giờ trước` : `${Math.round(m / 1440)} ngày trước`;
}

type Health = NonNullable<Overview['health']>;

/** A health problem in Vietnamese (the brain words them in English, health.ts); one it does not know stays as sent. */
export function problemText(p: Health['problems'][number], h: Health, now = Date.now()): string {
  const b = h.backup;
  const name = p.key?.replace(/^(svc|restart)-/, '') ?? '';
  const vi: Record<string, [string, string]> = {
    'health-stale': ['Kiểm tra sức khoẻ im lặng', 'Không có báo cáo từ infra/pi/health.sh: timer systemd của nó còn chạy không?'],
    disk: ['Ổ đĩa Pi sắp đầy', h.diskFreePct != null ? `Ổ đĩa của Pi còn ${Math.round(h.diskFreePct)}% trống.` : 'Ổ đĩa của Pi gần hết chỗ.'],
    hot: ['Pi quá nóng', 'Pi nóng kéo dài. Kiểm tra quạt và chỗ thoáng gió.'],
    watch: ['Pi 3 im lặng', `Không nhận tín hiệu từ Pi 3${h.watchAt != null ? ` từ ${ago(h.watchAt, now)}` : ''}: nếu Pi này sập sẽ không có gì báo về điện thoại.`],
    'watch-power': ['Pi 3 thiếu điện', 'Pi 3 bị thiếu điện. Dùng nguồn 5 V / 2,5 A: thiếu điện nó hay rớt Wi-Fi.'],
    'db-corrupt': ['brain.db từng bị hỏng', 'Bộ não đang chạy trên cơ sở dữ liệu trống, bản hỏng được giữ lại. Backup hằng đêm dừng tới khi khôi phục: setup.sh --restore.'],
    'db-damaged': ['brain.db bị hỏng', 'Bộ não vẫn chạy nhưng một số lần đọc, ghi bị lỗi và backup hằng đêm dừng: chạy setup.sh --restore.'],
    'db-unsaved': ['brain.db không lưu được', 'Những thay đổi mới nhất chỉ nằm trong bộ nhớ, khởi động lại Pi là mất. Kiểm tra thẻ SD và chỗ trống trước khi khởi động lại bất cứ thứ gì.'],
    phone: ['Cảnh báo Telegram đang lỗi', 'Telegram từ chối hoặc không trả lời.'],
    'backup-offsite': ['Backup ngoài Pi đang lỗi', `Bản backup chỉ nằm trên Pi${b?.error ? `: ${b.error}` : ''}.`],
    'no backup': ['Chưa có backup', 'Không thấy backup nào: timer vega-backup đã cài chưa (setup.sh)?'],
    'backup failed': ['Backup lỗi', `Lần backup cuối bị lỗi${b?.error ? `: ${b.error}` : ''}.`],
    'backup too old': ['Backup quá cũ', b ? `Lần backup cuối ${ago(Date.parse(b.ts), now)}.` : 'Lâu rồi chưa có backup.'],
  };
  const t = p.key?.startsWith('svc-')
    ? [`${name} ngừng chạy`, `Dịch vụ ${name} không chạy hoặc không khoẻ.`]
    : p.key?.startsWith('restart-')
      ? [`${name} khởi động lại liên tục`, `${name} khởi động lại nhiều lần trong 10 phút.`]
      : vi[p.key === 'backup' ? p.title : (p.key ?? '')];
  return t ? `${t[0]} · ${t[1]}` : `${p.title} · ${p.detail}`;
}

// --- API shapes (brain/src/api.ts) ---
export interface Overview {
  now: number;
  pi: { cpuPct: number | null; tempC: number | null; memPct: number | null; uptimeS: number | null } | null;
  usage: { usd: number; budgetUsd: number; calls: number };
  health: {
    services: { name: string; state: string; health: string; restarts: number }[] | null;
    reportedAt: number | null;
    backup: { ts: string; ok: boolean; offsite: boolean; bytes?: number; error?: string } | null;
    diskFreePct: number | null;
    watchAt?: number | null;
    /** The Pi 3's own health from its heartbeat (contract v20); null fields when its watchdog is older. */
    watch?: { tempC: number | null; memPct: number | null; throttled: number | null } | null;
    problems: { key?: string; title: string; detail: string }[];
  } | null;
  presence: { home: boolean | null; device: string; updated: number } | null;
  devices: { online: number; total: number };
  reminders: number;
}
export interface Series { device: string; metric: string; points: [number, number][] }
export interface DeviceRow { key: string; room: string; name: string; kind: string | null; online: boolean; updated: number; on?: boolean; risk?: string; phrase?: string; tempC?: number; humidity?: number; co2Ppm?: number; presence?: boolean; ac?: { power: boolean | null; mode: string | null; targetC: number | null; fanSpeed: string | null; learned: boolean } }
/** `every`: how it repeats, in words ("thứ hai hằng tuần"), null for once; `repeat`: set when only on some days. */
export interface Reminder { id: number; at: number; text: string; repeat: string | null; every: string | null }
export interface Lists { shop: { id: number; text: string }[]; todo: { id: number; text: string }[] }
/** Brief 0047: GET /api/study. */
export interface StudyData {
  deadlines: { id: number; title: string; day: string }[];
  /** `weeks`: the Mondays of the weeks it runs in; left out: every week. */
  classes: { id: number; weekday: number; start: number; end: number; periods: string | null; subject: string; room: string | null; weeks?: string[] }[];
  /** One class (`id`) on one day, as it is that day; `off`: cancelled. */
  changes: { day: string; id: number; off: boolean; start: number; end: number; periods: string | null; room: string | null }[];
  /** No classes from `from` to `to`, but one that is in `changes` with `off` false. */
  daysOff: { from: string; to: string; name: string | null }[];
  spends: { id: number; ts: number; amount: number; note: string; category: string }[];
  month: { total: number; byCategory: { category: string; total: number; n: number }[] };
}
/** POST /api/study/classes: what a pasted timetable says; `unread` is word for word, `stored` counts classes it already had. */
export interface Pasted {
  /** `said`: its weeks in words. */
  classes: (Omit<StudyData['classes'][number], 'id'> & { said?: string })[];
  stored: number;
  unread: string[];
  /** Stored classes that these would take the place of. */
  replaces: StudyData['classes'];
  /** The number of the week whose date the table does not give; nothing is stored without it. */
  ask?: number;
  notes?: string[];
  saved: boolean;
}
export type ConfigName = 'scenes' | 'rules' | 'pc' | 'devices';
export interface ConfigText { text: string; source: 'page' | 'repo'; ts: number | null; hash: string; file: string | null }
export interface ConfigVersion { id: number; ts: number; repo: boolean; hash: string; lines: number }
export interface Touch { device: string; on: boolean | 'toggle'; note?: 'missing' | 'skipped' | 'confirm' }
export interface ConfigCheck { errors: { line: number | null; text: string }[]; items: { name: string; when?: string; touches: Touch[] }[]; warnings: string[] }
interface HomeDevice { key: string; room: string; name: string; online: boolean; updated: number }
export interface DoorEvent { ts: number; event: string; by: string | null; finger: number | null; who: string | null }
export interface Home {
  plants: (HomeDevice & { soilPct: number | null; watering: boolean; tankEmpty: boolean })[];
  doors: (HomeDevice & { locked: boolean | null; lockout: boolean; events: DoorEvent[] })[];
  guests: boolean;
}
export interface MemoryItem { id: number; kind: string; level: 'normal' | 'private'; text: string; pinned: boolean; created: number; expires: number | null; auto?: boolean; sent: { n: number; last: number | null } }
export interface Example { id: number; ts: number; said: string; fix: string; calls: { name: string; args: Record<string, unknown> }[] }
export interface Habit { key: string; text: string; at: string; days: number }
export interface Learned { learning: boolean; objects: { label: string; parent: string | null; photos: number; used: number; reason?: string }[] }
export interface VisionSet { teach: Record<string, number>; test: Record<string, number>; unclear?: Record<string, number>; learned?: Learned | null }
export interface CommandRow { id: string; ts: number; text: string; origin: string; path: string; answer: string; tools: string[]; llmCalls: number; ms?: number | null }
export interface Costs { budgetUsd: number; rows: { day: string; task: string; usd: number; calls: number }[]; providers?: { provider: string; usd: number; calls: number }[] }
export interface DeviceDetail { key: string; room: string; id: string; roomName: string | null; name: string | null; kind: string | null; aliases: string[]; risk: string | null; online: boolean; updated: number; on?: boolean; tempC?: number; humidity?: number; co2Ppm?: number; presence?: boolean; power?: boolean; mode?: string; targetC?: number; fanSpeed?: string; acProtocol?: string; soilPct?: number; watering?: boolean; tankEmpty?: boolean; locked?: boolean; lockout?: boolean; events: { ts: number; event: string; by: string | null; finger: number | null }[] }
export interface CommandDetail extends CommandRow { usage: { ts: number; task: string; provider: string; model: string; tokensIn: number; tokensOut: number; usd: number }[] }
export interface Access { google: string[] | null; github: string[] | null; ai: Record<string, string | null>; speechToText: string | null; webSearch: boolean; cameraLastUsed: number | null; phone: { device: string; updated: number } | null }
export type SettingKind = { type: 'number'; min: number; max: number; step: number } | { type: 'bool' } | { type: 'enum'; options: string[] } | { type: 'time' } | { type: 'voice' };
export interface SettingRow { key: string; kind: SettingKind; live: boolean; value: unknown; running: unknown; source: 'default' | 'env' | 'page'; off: string | null }
export interface SettingsInfo { settings: SettingRow[]; secrets: { key: string; set: boolean }[]; warnings: string[] }
export interface ModuleRow { id: string; brief: string; state: 'on' | 'off' | 'missing' | 'error'; why: string | null; switchable: boolean; enabled: boolean; live: boolean; restart: boolean; secrets: { key: string; set: boolean }[]; config: { key: string; value: string | null; saved: string | null }[]; hardware: { total: number; online: number } | null }
export interface AuditRow { id: number; ts: number; action: string; target: string; before: string | null; after: string | null }
/** One part of VEGAS (brain/src/parts.ts). `up` null: not known, and `problem` says why; true may still carry a `problem`. */
export interface Part { id: string; where: 'pi' | 'pc' | 'both'; up: boolean | null; version: string | null; since: number | null; seen: number | null; problem: string | null; models?: { name: string; loaded: boolean }[] }
export interface SystemInfo {
  now: number;
  pi: Overview['pi'];
  health: Overview['health'];
  boards: { key: string; name: string; room: string; kind: string; online: boolean; updated: number; fw?: string | null; rssi?: number | null; uptimeS?: number | null }[];
  ops: { ready: boolean; services: string[] };
  /** Brief 0041: this Pi 4's commit (null: not started by setup.sh) and the contract it speaks. */
  version?: { commit: string | null; contract: number };
  /** Brief 0041: what pc-agent last said on pc_state; `at`: when it came online, or went off (null: not known). */
  pc?: { online: boolean; agent?: string; contract?: number; host?: string; at: number | null } | null;
  /** Contract v29; an older brain has none. */
  parts?: Part[];
}
