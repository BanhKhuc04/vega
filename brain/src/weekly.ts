/**
 * The weekly report (M22, brief 0026; brief 0047 D10): Sunday 20:00, one message on the screen, from a template (no AI): the
 * hours studied per subject, the deadlines met, those of next week; then the house, only what there is to say: services that
 * went red, waterings, door openings, rule suggestions left unanswered. What the AI cost is on the admin page.
 */
import { L, fit } from './assistant';
import type { Lang } from './assistant';
import type { SceneOut } from './bus';
import type { Store } from './store';
import { studiedText } from './sessions';
import { dayOf } from './store';
import { atDay, mondayOf } from './study';
import { clip } from './text';

const WEEK = 7 * 86_400_000;
export const REPORT_DAY = 0; // Sunday
export const REPORT_HOUR = 20;

export interface WeekStats {
  /** "6 giờ 15 phút: Giải tích 3 giờ…" since Monday, null when nothing was studied. */
  studied: string | null;
  done: string[];
  /** Next week's deadlines, Monday to Sunday. */
  next: { title: string; day: string }[];
  /** Health problem key -> times it went red. */
  red: [string, number][];
  waterings: number;
  doorOpens: number;
  unanswered: number;
}

export function weekStats(store: Store, now: number, lang: Lang): WeekStats {
  const since = now - WEEK;
  const monday = mondayOf(now);
  const ev = store.eventCounts(since);
  const sum = (event: string) => ev.filter((e) => e.event === event).reduce((s, e) => s + e.n, 0);
  return {
    studied: studiedText(store, monday, now, lang),
    done: store.deadlinesDone(monday),
    next: store.deadlines(dayOf(atDay(monday, 7)), dayOf(atDay(monday, 13))),
    red: ev.filter((e) => e.device === 'system/health').map((e): [string, number] => [e.event, e.n]),
    waterings: sum('watered'),
    doorOpens: sum('unlock'),
    unanswered: store.unansweredSuggestions(since),
  };
}

const names = (list: string[]) => `${list.slice(0, 3).map((x) => clip(x, 30)).join(', ')}${list.length > 3 ? '…' : ''}`;

export function weeklyLines(s: WeekStats, lang: Lang): string[] {
  const red = s.red
    .slice(0, 4)
    .map(([k, n]) => `${k} ×${n}`)
    .join(', ');
  const next = names(s.next.map((d) => `${clip(d.title, 24)} ${Number(d.day.slice(8))}/${Number(d.day.slice(5, 7))}`));
  const house = [s.waterings && L(lang, `tưới ${s.waterings} lần`, `watered ${s.waterings} times`), s.doorOpens && L(lang, `mở cửa ${s.doorOpens} lần`, `door opened ${s.doorOpens} times`)].filter(Boolean).join(', ');
  return [
    s.studied ? L(lang, `Tuần này sếp học ${s.studied}.`, `Studied this week: ${s.studied}.`) : L(lang, 'Tuần này em chưa ghi buổi học nào.', 'No study session this week.'),
    ...(s.done.length ? [L(lang, `Xong ${s.done.length} hạn: ${names(s.done)}.`, `${s.done.length} deadline(s) met: ${names(s.done)}.`)] : []),
    s.next.length ? L(lang, `Tuần sau có ${s.next.length} hạn: ${next}.`, `Due next week (${s.next.length}): ${next}.`) : L(lang, 'Tuần sau không có hạn nào.', 'Nothing due next week.'),
    ...(red ? [L(lang, `Service đỏ: ${red}.`, `Went red: ${red}.`)] : []),
    ...(house ? [`${house.charAt(0).toUpperCase()}${house.slice(1)}.`] : []),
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
    const lines = weeklyLines(weekStats(this.d.store, now, this.d.lang), this.d.lang);
    const text = fit(lines, 300); // what VEGAS may announce at once
    this.d.log(`[weekly] sent, ${text.length} chars`); // never the words: deadlines and subjects stay out of the log (0047)
    this.d.notify({ scene: 'success', ttl: 300, id: `weekly-${dayOf(now)}`, status: L(this.d.lang, 'Báo cáo tuần', 'Weekly report'), data: { title: L(this.d.lang, 'Tuần này', 'This week'), ref: dayOf(now), checks: lines.map((x) => clip(x, 80)) } }, L(this.d.lang, 'VEGAS: tuần này', 'VEGAS: this week'), text);
  }
}
