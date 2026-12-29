/**
 * Rule suggestions (M16, brief 0022). Once a week VEGA looks at the commands of the last 7 days for one the owner repeats
 * (same sentence, within the same hour of the day, on at least 4 days) and offers to do it by itself, at most one at a
 * time: Confirm = Create, Cancel = Not now, "never" = never offer that sentence again. Nothing is created unless the
 * owner presses Create; the rule is M2's YAML, kept in the database next to the owner's own rules file.
 */
import { stringify } from 'yaml';
import type { Lang } from './assistant';
import { L } from './assistant';
import type { SceneOut } from './bus';
import { reply } from './guard';
import type { Registry } from './registry';
import { label, needsConfirm } from './registry';
import type { Rule } from './rules';
import type { Store } from './store';
import { fold } from './text';
import type { ToolCall } from './tools';

const DAY = 24 * 3600_000;
const WEEK = 7 * DAY;
const MIN_DAYS = 4;
const WINDOW_MIN = 60;
/** The card waits this long; ignoring it is "not now". */
const CARD_TTL_S = 600;
/** Offered only in the day, when someone is likely to look at the screen. */
const FROM_H = 9;
const TO_H = 21;
const NEVER = new Set(['never', 'khong bao gio', 'dung goi y nua', 'dung goi y', 'khong goi y nua']);

export interface Repeat {
  /** The sentence as the owner said it most recently, and its folded form (the suggestion's key). */
  text: string;
  key: string;
  /** Local time the rule would run, `HH:MM` (the middle of the cluster, to 5 minutes). */
  at: string;
  days: number;
}

/** Sentences said on ≥ 4 different days within one 60-minute stretch of the day; the most regular first. */
export function findRepeats(rows: { ts: number; text: string }[]): Repeat[] {
  const groups = new Map<string, { text: string; hits: { min: number; day: string }[] }>();
  for (const r of rows) {
    const key = fold(r.text);
    if (!key) continue;
    const d = new Date(r.ts);
    const g = groups.get(key) ?? { text: r.text, hits: [] };
    g.text = r.text;
    g.hits.push({ min: d.getHours() * 60 + d.getMinutes(), day: d.toDateString() });
    groups.set(key, g);
  }
  const out: Repeat[] = [];
  for (const [key, g] of groups) {
    // the day wraps: 23:50 and 00:10 are 20 minutes apart
    const hits = [...g.hits, ...g.hits.map((h) => ({ ...h, min: h.min + 1440 }))].sort((a, b) => a.min - b.min);
    let best: { min: number; day: string }[] = [];
    let bestDays = 0;
    for (let i = 0; i < g.hits.length * 2; i++) {
      const win = hits.filter((h) => h.min >= hits[i]!.min && h.min < hits[i]!.min + WINDOW_MIN);
      const days = new Set(win.map((h) => h.day)).size;
      if (days > bestDays) [best, bestDays] = [win, days];
    }
    if (bestDays < MIN_DAYS) continue;
    const mins = best.map((h) => h.min).sort((a, b) => a - b);
    const mid = (Math.round(mins[Math.floor(mins.length / 2)]! / 5) * 5) % 1440;
    out.push({ text: g.text, key, at: `${String(Math.floor(mid / 60)).padStart(2, '0')}:${String(mid % 60).padStart(2, '0')}`, days: bestDays });
  }
  return out.sort((a, b) => b.days - a.days);
}

export interface SuggestDeps {
  store: Store;
  registry: Registry;
  /** The local router: a suggestion is only for sentences that are nothing but low-risk device switches. */
  route(text: string): ToolCall[] | null;
  notify(scene: SceneOut, label: string): void;
  /** Starts running a rule the owner just created. */
  addRule(rule: Rule): void;
  atHome(): boolean | null;
  lang: Lang;
  log(msg: string): void;
  now?: () => number;
}

export class Suggester {
  private pending: { key: string; rule: Rule; expires: number } | null = null;

  constructor(private readonly d: SuggestDeps) {}

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  /** Every 30 s. Offers a rule if a week passed since the last suggestion, it is daytime and the owner is not away. */
  tick(): void {
    const now = this.now();
    if (this.pending && this.pending.expires > now) return;
    this.pending = null;
    const h = new Date(now).getHours();
    if (h < FROM_H || h >= TO_H || this.d.atHome() === false) return;
    const last = this.d.store.lastSuggestion();
    if (last !== null && now - last < WEEK) return;
    for (const r of findRepeats(this.d.store.localCommandsSince(now - WEEK))) {
      if (['never', 'created'].includes(this.d.store.suggestion(r.key) ?? '')) continue;
      const rule = this.ruleFor(r);
      if (rule) return this.offer(r, rule);
    }
  }

  /** "bật đèn" → turn on livingroom/light at 07:00; null unless every call is a switch of a low-risk device. */
  private ruleFor(r: Repeat): Rule | null {
    const calls = this.d.route(r.text);
    if (!calls?.length) return null;
    const then: { device: string; on: boolean }[] = [];
    for (const c of calls) {
      const dev = c.name === 'set_device' ? this.d.registry.get(c.args.device) : undefined;
      if (!dev || c.name !== 'set_device' || needsConfirm(dev)) return null;
      then.push({ device: dev.key, on: c.args.on });
    }
    return { name: `VEGA: ${r.text}`.slice(0, 74) + ` ${r.at}`, when: { at: r.at }, then: then.length === 1 ? then[0]! : then };
  }

  private offer(r: Repeat, rule: Rule): void {
    const now = this.now();
    const lang = this.d.lang;
    this.pending = { key: r.key, rule, expires: now + CARD_TTL_S * 1000 };
    this.d.store.setSuggestion(r.key, 'offered', now);
    const what = [rule.then].flat().map((a) => `${L(lang, a.on ? 'bật' : 'tắt', a.on ? 'on' : 'off')} ${label(this.d.registry.get(a.device)!, lang)}`).join(', ');
    this.d.log(`[suggest] offered: "${r.text}" at ${r.at} (${r.days} days this week)`);
    this.d.notify(
      {
        scene: 'alert',
        ttl: CARD_TTL_S,
        level: 'normal',
        status: L(lang, 'Gợi ý luật', 'Rule suggestion'),
        id: `suggest-${now}`,
        data: {
          title: L(lang, 'gợi ý luật', 'rule suggestion'),
          ref: `${what} · ${r.at}`.slice(0, 60),
          error: L(lang, `Tuần này sếp nói "${r.text}" khoảng ${r.at} trong ${r.days} ngày. Để VEGAS tự làm mỗi ngày lúc ${r.at}?`, `You said "${r.text}" around ${r.at} on ${r.days} days this week. Let VEGAS do it every day at ${r.at}?`).slice(0, 300),
          note: L(lang, 'Xác nhận = tạo luật · Huỷ = để sau · nói "không bao giờ" để không gợi ý câu này nữa.', 'Confirm = create the rule · Cancel = not now · say "never" to stop suggesting this.').slice(0, 160),
          confirm: true,
        },
      },
      L(lang, 'Gợi ý luật', 'Rule suggestion'),
    );
  }

  /** The owner's answer while a card is up: the reply text, or null when the command is not about the suggestion. */
  answer(text: string): string | null {
    const p = this.pending;
    if (!p || p.expires <= this.now()) return (this.pending = null);
    const lang = this.d.lang;
    const now = this.now();
    const t = fold(text).replace(/\b(vegas?|oi|nhe|nha)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const r = NEVER.has(t) ? 'never' : reply(text);
    this.pending = null; // like a confirmation, any other command ends it
    if (r === 'never') {
      this.d.store.setSuggestion(p.key, 'never', now);
      return L(lang, 'Được, VEGAS sẽ không gợi ý câu này nữa.', 'OK, VEGAS will not suggest this again.');
    }
    if (r === 'no') {
      this.d.store.setSuggestion(p.key, 'later', now);
      return L(lang, 'Để sau nhé.', 'Not now, then.');
    }
    if (r !== 'yes') return null;
    this.d.store.addRule(stringify([p.rule]), now);
    this.d.store.setSuggestion(p.key, 'created', now);
    this.d.addRule(p.rule);
    this.d.log(`[suggest] created: ${p.rule.name}`);
    return L(lang, `Đã tạo luật: mỗi ngày lúc ${p.rule.when.at}.`, `Rule created: every day at ${p.rule.when.at}.`);
  }
}
