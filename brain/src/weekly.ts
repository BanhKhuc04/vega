/**
 * The weekly report (M22, brief 0026): Sunday 20:00, one message on the screen and the phone, from a template (no AI):
 * AI spending, the share of commands that needed no AI, how often each service went red, waterings, door openings and
 * rule suggestions left unanswered. Under 600 characters.
 */
import { L } from './assistant';
import type { Lang } from './assistant';
import type { SceneOut } from './bus';
import type { Store } from './store';
import { dayOf } from './store';

const WEEK = 7 * 86_400_000;
export const REPORT_DAY = 0; // Sunday
export const REPORT_HOUR = 20;

export interface WeekStats {
  usd: number;
  commands: number;
  noAi: number;
  /** Health problem key -> times it went red. */
  red: [string, number][];
  waterings: number;
  doorOpens: number;
  unanswered: number;
}

export function weekStats(store: Store, now: number): WeekStats {
  const since = now - WEEK;
  const c = store.commandCounts(since);
  const ev = store.eventCounts(since);
  const sum = (f: (e: { device: string; event: string }) => boolean) => ev.filter(f).reduce((s, e) => s + e.n, 0);
  return {
    usd: store.costsSince(dayOf(since + 86_400_000)).reduce((s, r) => s + r.usd, 0),
    commands: c.total,
    noAi: c.noAi,
    red: ev.filter((e) => e.device === 'system/health').map((e): [string, number] => [e.event, e.n]),
    waterings: sum((e) => e.event === 'watered'),
    doorOpens: sum((e) => e.event === 'unlock'),
    unanswered: store.unansweredSuggestions(since),
  };
}

export function weeklyLines(s: WeekStats, lang: Lang): string[] {
  const pct = s.commands ? Math.round((s.noAi / s.commands) * 100) : 100;
  const red = s.red
    .slice(0, 4)
    .map(([k, n]) => `${k} ×${n}`)
    .join(', ');
  return [
    L(lang, `AI tốn $${s.usd.toFixed(2)}; ${pct}% lệnh không cần AI (${s.noAi}/${s.commands}).`, `AI cost $${s.usd.toFixed(2)}; ${pct}% of commands needed no AI (${s.noAi}/${s.commands}).`),
    red ? L(lang, `Service đỏ: ${red}.`, `Went red: ${red}.`) : L(lang, 'Không service nào đỏ.', 'No service went red.'),
    L(lang, `Tưới ${s.waterings} lần, mở cửa ${s.doorOpens} lần.`, `Watered ${s.waterings} times, door opened ${s.doorOpens} times.`),
    ...(s.unanswered ? [L(lang, `${s.unanswered} gợi ý luật chưa trả lời.`, `${s.unanswered} rule suggestion(s) unanswered.`)] : []),
  ];
}

export interface WeeklyDeps {
  store: Store;
  notify(scene: SceneOut, label: string, speech: string): void;
  log(msg: string): void;
  lang: Lang;
  now?: () => number;
}

/** The day the last report went out, in the store's settings (like zigbee.keys): a brain restarted after 20:00 on Sunday does not send it again (finding 103). */
const SENT_KEY = 'weekly.sentDay';

export class Weekly {
  constructor(private readonly d: WeeklyDeps) {}

  /** On the brain's tick: once on Sunday from 20:00. */
  tick(): void {
    const now = (this.d.now ?? Date.now)();
    const t = new Date(now);
    if (t.getDay() !== REPORT_DAY || t.getHours() < REPORT_HOUR || this.d.store.settings()[SENT_KEY] === dayOf(now)) return;
    this.d.store.setSetting(SENT_KEY, dayOf(now), now);
    const lines = weeklyLines(weekStats(this.d.store, now), this.d.lang);
    const text = lines.join(' ').slice(0, 600);
    this.d.log(`[weekly] ${text}`);
    this.d.notify({ scene: 'success', ttl: 300, id: `weekly-${dayOf(now)}`, status: 'Weekly report', data: { title: 'This week', ref: dayOf(now), checks: lines.map((x) => x.slice(0, 80)) } }, 'VEGAS: this week', text);
  }
}
