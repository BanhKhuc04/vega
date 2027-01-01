/** Hệ thống (docs/design.md): one sentence for the whole, then every part of VEGAS by what it does. What is not known says so and why, never "ổn"; what the brain said too long ago is not shown. */
import { useEffect, useState } from 'react';
import { ChevronDown, CircleCheck, CircleHelp, CircleMinus, CircleX, Info, OctagonAlert, TriangleAlert } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { LEVELS } from '@vega/contract';
import type { Level as Urgency } from '@vega/contract';
import { ago, api, useLoad } from '../../api';
import type { Part, SystemInfo } from '../../api';
import type { Snapshot } from '../../data/types';
import { URGENCY, capital, decimal, known } from '../text';
import { Day24 } from './Day24';

type Send = (text: string) => boolean;
const EVERY = 30_000;
const TIMEOUT = 10_000;

/** id: what it does for the owner, and its technical name. */
const PARTS: Record<string, [does: string, name: string]> = {
  brain: ['hiểu và làm việc sếp nhờ', 'vega-brain'],
  ollama: ['trả lời bằng AI riêng', 'Ollama'],
  gate: ['gác cửa AI riêng', 'gate'],
  mic: ['nghe sếp nói', 'mic'],
  voice: ['đọc câu trả lời', 'vega-voice'],
  vision: ['nhìn qua camera', 'vega-vision'],
  'pc-agent': ['điều khiển máy tính', 'pc-agent'],
  mqtt: ['chuyển tin giữa các phần', 'MQTT'],
  ui: ['hiện các màn VEGAS', 'vega-ui'],
  backup: ['sao lưu', 'backup.sh'],
  health: ['theo dõi Pi 4', 'health.sh'],
  'same-version': ['giữ hai máy cùng một bản', 'commit'],
};
const GROUPS: [title: string, ids: string[]][] = [
  ['Suy nghĩ', ['brain', 'ollama', 'gate']],
  ['Nghe, nói, nhìn', ['mic', 'voice', 'vision']],
  ['Kết nối', ['pc-agent', 'mqtt', 'ui']],
  ['Giữ an toàn', ['backup', 'health', 'same-version']],
];
const WHERE = { pi: 'Pi 4', pc: 'máy tính', both: 'Pi 4 và máy tính' };
/** The health problems (brain/src/health.ts) that a part tells too. */
const TOLD: Record<string, string> = { 'svc-mosquitto': 'mqtt', 'svc-vega-voice': 'voice', 'svc-vega-vision': 'vision', 'svc-vega-ui': 'ui', backup: 'backup', 'backup-offsite': 'backup', 'health-stale': 'health' };

export type Level = 'ok' | 'look' | 'bad' | 'unknown' | 'off';
const LEVEL: Record<Level, [word: string, icon: LucideIcon]> = {
  ok: ['Đang chạy tốt', CircleCheck],
  look: ['Nên xem', TriangleAlert],
  bad: ['Hỏng hoặc tắt', CircleX],
  unknown: ['Chưa rõ', CircleHelp],
  off: ['Sếp đang tắt', CircleMinus],
};
/** `mic`: the owner's own "off" is no fault; the part only says it is not on. Two different versions run, so that is not a broken part. */
export function level(p: Part, mic: Snapshot['mic']): Level {
  if (p.up === null) return 'unknown';
  if (p.up) return p.problem ? 'look' : 'ok';
  return p.off || (p.id === 'mic' && mic === 'off') ? 'off' : p.id === 'same-version' ? 'look' : 'bad';
}

export interface Warning { title: string; urgency: Urgency; how?: string }
/** How each urgency looks (contract v30): its own shape, not only its colour. */
export const ALARM: Record<Urgency, [look: string, icon: LucideIcon]> = { high: ['l-bad', OctagonAlert], medium: ['l-look', TriangleAlert], normal: ['l-off', Info] };

/** What else is wrong: the Pi's health and the PC's disk, but not what a part of these levels says already. */
function others(s: SystemInfo, snap: Snapshot, told: Level[]): Warning[] {
  const said = (key = '') => s.parts?.some((p) => p.id === TOLD[key] && told.includes(level(p, snap.mic)));
  const disk = snap.pc?.online ? snap.pc.disk : null;
  return [
    ...(s.health?.problems.filter((p) => !said(p.key)).map((p) => ({ title: known(p, s.now), urgency: p.level ?? 'medium', how: p.detail })) ?? []),
    ...(disk && disk.usedPct >= 90
      ? // the brain said it when it began (its PC disk card): from then on it is only known
        [{ title: `Ổ ${disk.drive.replace(/:$/, '')} của máy tính sắp đầy`, urgency: 'normal' as const, how: `Còn ${decimal(disk.freeGb)} GB, đầy ${Math.round(disk.usedPct)}%. Sếp xoá bớt hoặc chuyển sang ổ khác.` }]
      : []),
  ];
}

/** What the warning line on every screen says: what is broken, and the health problems, the most urgent first. What is only worth a look stays on the screen. */
export function warnings(s: SystemInfo, snap: Snapshot): Warning[] {
  const broken = (s.parts ?? []).filter((p) => level(p, snap.mic) === 'bad' && !(p.id === 'pc-agent' && !snap.pc?.online)); // the PC being away has its own line
  const all = [...broken.map((p): Warning => ({ title: (p.problem ?? `${capital(does(p))}: hỏng hoặc tắt`).replace(/\.$/, ''), urgency: 'medium' })), ...others(s, snap, ['bad'])];
  return all.sort((a, b) => LEVELS.indexOf(b.urgency) - LEVELS.indexOf(a.urgency));
}

const does = (p: Part) => PARTS[p.id]?.[0] ?? p.id;
const names = (list: string[]) => (list.length > 3 ? `${list.slice(0, 2).join(', ')} và ${list.length - 2} việc khác` : list.join(', '));

/** The first line: never "tốt" while something is not known. `more`: how many other things need a look. */
export function summary(parts: Part[], mic: Snapshot['mic'], more: number): string {
  if (!parts.length) return 'Bộ não trên Pi 4 chưa báo được từng phần, nên em chưa rõ.'; // older than contract v29
  const of = (l: Level) => parts.filter((p) => level(p, mic) === l).map(does);
  const [bad, look, unknown] = [of('bad'), of('look'), of('unknown').length];
  const rest = unknown ? `, còn ${unknown} phần em chưa rõ` : '';
  if (bad.length) return `Có ${bad.length} phần hỏng hoặc tắt: ${names(bad)}${rest}.`;
  if (look.length + more) return `Không phần nào hỏng, có ${look.length + more} chỗ nên xem${rest}.`;
  return unknown ? `Em chưa thấy phần nào hỏng${rest}.` : 'Mọi phần của em đang chạy tốt.';
}

export interface Sys {
  data?: { at: number; s: SystemInfo };
  error?: string;
}
/** Every part, asked twice a minute and when the window comes back; an answer that does not come counts as none. */
export function useSystem(): Sys {
  const { reload, ...sys } = useLoad(async () => {
    const s = await api<SystemInfo>('/api/system', { signal: AbortSignal.timeout(TIMEOUT) });
    return { at: Date.now(), s };
  }, EVERY);
  useEffect(() => {
    const again = () => void (document.visibilityState === 'visible' && reload());
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, []); // reload() only bumps a counter: any copy of it does
  return sys;
}

/** The PC's AI, which the owner may have closed for a game: VEGAS never opens it alone. The answer shows over the command box. */
function OpenAi({ send, now }: { send: Send; now: number }) {
  const [at, setAt] = useState(0);
  const opening = now - at < 90_000; // the brain looks once a minute, then this button is gone
  return (
    <button type="button" disabled={opening} onClick={() => send('mở lại AI riêng') && setAt(now)}>
      {opening ? 'Đang mở' : 'Mở lại'}
    </button>
  );
}

/** The four numbers that fill up or run hot, each against where it starts to matter; what is not known is left out. */
export function gauges(s: SystemInfo, snap: Snapshot): { name: string; value: string; share: number; level: Level; note: string }[] {
  const at = (share: number, look: number, bad: number): Level => (share >= bad ? 'bad' : share >= look ? 'look' : 'ok');
  const pct = (n: number) => `${Math.round(n)}%`;
  const free = s.health?.diskFreePct;
  const disk = snap.pc?.online ? snap.pc.disk : null;
  return [
    ...(s.pi?.tempC != null ? [{ name: 'Nhiệt độ Pi 4', value: `${Math.round(s.pi.tempC)}°`, share: s.pi.tempC / 85, level: at(s.pi.tempC, 70, 80), note: 'chậm lại từ 80°' }] : []),
    ...(s.pi?.memPct != null ? [{ name: 'RAM Pi 4', value: pct(s.pi.memPct), share: s.pi.memPct / 100, level: at(s.pi.memPct, 85, 95), note: 'đang dùng' }] : []),
    ...(free != null ? [{ name: 'Ổ đĩa Pi 4', value: pct(100 - free), share: 1 - free / 100, level: at(100 - free, 85, 95), note: `còn trống ${pct(free)}` }] : []),
    ...(disk ? [{ name: `Ổ ${disk.drive.replace(/:$/, '')} máy tính`, value: pct(disk.usedPct), share: disk.usedPct / 100, level: at(disk.usedPct, 90, 98), note: `còn ${decimal(disk.freeGb)} GB` }] : []),
  ];
}
const ROUND = 2 * Math.PI * 42;
function Gauge({ g }: { g: ReturnType<typeof gauges>[number] }) {
  const share = Math.max(0, Math.min(1, g.share));
  return (
    <li className={`gauge l-${g.level}`}>
      <div>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="42" pathLength={ROUND} strokeDasharray={`${ROUND * 0.75} ${ROUND}`} />
          <circle className="full" cx="50" cy="50" r="42" pathLength={ROUND} strokeDasharray={`${ROUND * 0.75 * share} ${ROUND}`} />
        </svg>
        <b className="num">{g.value}</b>
      </div>
      <span>{g.name}</span>
      <small>{g.level === 'ok' ? g.note : `${g.level === 'bad' ? 'Quá cao' : 'Hơi cao'}, ${g.note}`}</small>
    </li>
  );
}

function Row({ p, l, now, send }: { p: Part; l: Level; now: number; send: Send }) {
  const [word, Icon] = LEVEL[l];
  const t = p.up === null ? p.seen && `đo lần cuối ${ago(p.seen, now)}` : p.since && `${p.id === 'backup' ? 'bản gần nhất' : 'từ'} ${ago(p.since, now)}`;
  return (
    // amber when it is down, as its line on the other screens: red is for what is urgent (ba mức cảnh báo)
    <li className={`l-${l === 'bad' ? 'look' : l}`}>
      <Icon size={18} aria-hidden="true" />
      <div>
        <b>{capital(does(p))}</b>
        {p.problem && l !== 'off' && <p>{p.problem}</p>}
        <small className="num">{[PARTS[p.id]?.[1], WHERE[p.where], p.version, t].filter(Boolean).join(' · ')}</small>
        {p.id === 'ollama' && l === 'bad' && <OpenAi send={send} now={now} />}
        {p.models && p.models.length > 0 && <small>Model: {p.models.map((m) => `${m.name}${m.loaded ? ' (đang nạp sẵn)' : ''}`).join(', ')}</small>}
      </div>
      <span className="level">{p.off ? 'Đang tắt' : word}</span>
    </li>
  );
}

export function System({ sys, snap, now, send }: { sys: Sys; snap: Snapshot; now: number; send: Send }) {
  const { data, error } = sys;
  // an answer is believed until the next one is overdue
  const s = !error && data && now - data.at < EVERY + TIMEOUT + 5000 ? data.s : null;
  const parts = s?.parts ?? [];
  const more = s ? others(s, snap, ['bad', 'look']) : [];
  const urgent = more.find((w) => w.urgency === 'high');
  const grouped = new Set(GROUPS.flatMap(([, ids]) => ids));
  const well = (list: Part[]) => list.every((p) => level(p, snap.mic) === 'ok');
  const numbers = s ? gauges(s, snap) : [];
  const groups: [string, Part[]][] = [...GROUPS.map(([title, ids]): [string, Part[]] => [title, ids.flatMap((id) => parts.find((p) => p.id === id) ?? [])]), ['Phần khác', parts.filter((p) => !grouped.has(p.id))]];
  groups.sort((a, b) => Number(well(a[1])) - Number(well(b[1]))); // what needs a look stands first
  return (
    <>
      <header className="whole">
        <h1>{urgent ? `Có việc khẩn: ${urgent.title}.` : s ? summary(parts, snap.mic, more.length) : error ? 'Em chưa hỏi được bộ não trên Pi 4, nên chưa rõ phần nào đang chạy.' : 'Em đang kiểm tra từng phần.'}</h1>
        {error && <p className="dim">{error}</p>}
      </header>
      {numbers.length > 0 && (
        <ul className="gauges" aria-label="Số đo">
          {numbers.map((g) => (
            <Gauge key={g.name} g={g} />
          ))}
        </ul>
      )}
      {s && <Day24 now={now} />}
      {more.length > 0 && (
        <section className="parts" aria-label="Cảnh báo">
          <h2>Cảnh báo</h2>
          <ul>
            {more.map((w) => {
              const [look, Icon] = ALARM[w.urgency];
              return (
                <li key={w.title} className={look}>
                  <Icon size={18} aria-hidden="true" />
                  <div>
                    <b>{w.title}</b>
                    <p>{w.how}</p>
                  </div>
                  <span className="level">{URGENCY[w.urgency]}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {!s && !error && (
        <div className="bones" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      )}
      {parts.length > 0 && (
        <div className="groups">
          {groups.map(
            ([title, list]) =>
              list.length > 0 && (
                <section key={title} className="parts" aria-label={title}>
                  <details key={String(well(list))} open={!well(list)}>
                    <summary>
                      <h2>{title}</h2>
                      <span className={`level ${well(list) ? 'l-ok' : 'l-off'}`}>{well(list) ? 'Chạy tốt' : `${list.filter((p) => level(p, snap.mic) === 'ok').length}/${list.length} chạy tốt`}</span>
                      <ChevronDown size={16} aria-hidden="true" />
                    </summary>
                    <ul>
                      {list.map((p) => (
                        <Row key={p.id} p={p} l={level(p, snap.mic)} now={now} send={send} />
                      ))}
                    </ul>
                  </details>
                </section>
              ),
          )}
        </div>
      )}
      <p className="tech">
        <a href="#cai-dat/system">Chi tiết kỹ thuật</a>
      </p>
    </>
  );
}
