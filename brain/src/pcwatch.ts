/**
 * Brief 0043: what the brain keeps an eye on about the PC on its own, and `vega/system/pc_summary` (v25), the PC in a few
 * words for the screens. Nothing here is ever a window title or an app name: the summary is retained on the broker.
 *
 * The disks (item 3): while the PC is online, `disks` every 30 minutes; a fixed drive used past the threshold
 * (DISK_ALERT_PCT, 90 %) is said once a day per drive, with how to see what fills it. Only a hint: nothing is ever deleted.
 *
 * The journal (item 4, PC_JOURNAL, off by default) takes the same sample: one minute of the app's friendly name, no title.
 *
 * Focus (item 2): while it is on (by voice, or always from the admin page) and the PC online, `window` every 60 s. The
 * window's app and title are only matched against the distraction words, in RAM, then dropped: never logged, never kept,
 * never sent to an AI. A distraction in front for `distraction_min` minutes in a row gets one gentle word.
 */
import type { PcQueryResult, PcQueryWhat, PcSummary } from '@vega/contract';
import type { Lang } from './assistant';
import { L } from './assistant';
import { dayOf } from './store';
import { fold } from './text';

export type Summary = Omit<PcSummary, 'v' | 'ts'>;
/** How often the disks are asked while the PC is online. */
export const DISK_EVERY_MS = 30 * 60_000;
/** How often the window in front is looked at while Focus (or the journal) is on. */
export const WINDOW_EVERY_MS = 60_000;

export interface PcWatchDeps {
  /** Publishes the summary (retained). */
  publish(s: Summary): void;
  /** pc-agent's own word on `pc_state`, or null. */
  state(): { online: boolean; host?: string; game?: boolean } | null;
  /** Whether Focus is on (the assistant's, or always on from the admin page). */
  focusing(): boolean;
  /** Asks pc-agent (null: no answer, or the PC is off). */
  ask(what: PcQueryWhat): Promise<PcQueryResult | null>;
  /** Says something to the owner through the usual notifications (held during Focus, sent to the phone). */
  notify(title: string, text: string, speech: string): void;
  config: { diskAlertPct: number; lang: Lang };
  /** The distraction words (folded) and how many minutes in a row (PC_FILE). */
  distractions(): { words: string[]; minutes: number };
  /** One gentle word about a distraction (`word`, a word of the list, never the title) in front of `app` for `minutes`. */
  nudge(word: string, app: string, minutes: number): void;
  /** Item 4: whether the day's journal is on (PC_JOURNAL), and one more minute of `app` in it. */
  journalOn(): boolean;
  journal(app: string): void;
  /** Item 3: the day a drive was last said nearly full (kept in the store, so a restart does not say it again). */
  toldOn(drive: string): string | null;
  told(drive: string, day: string): void;
  log(msg: string): void;
  now(): number;
}

type Disk = { drive: string; freeGb: number; usedPct: number };

export class PcWatch {
  private sent: string | null = null;
  /** The fullest fixed drive, as last asked. */
  disk: Disk | null = null;
  private diskAt = 0;
  private asking = false;
  private windowAt = 0;
  /** The distraction in front now (RAM only): its word, the app, since when, whether it was said. */
  private streak: { word: string; app: string; since: number; said: boolean } | null = null;

  constructor(private readonly d: PcWatchDeps) {}

  private get online(): boolean {
    return this.d.state()?.online === true;
  }

  /** The summary as it is now; published only when it changed (and once at start). */
  refresh(): void {
    const s = this.d.state();
    const online = s?.online === true;
    const summary: Summary = { online, ...(online && s?.host && { host: s.host }), ...(online && this.disk && { disk: this.disk }), ...(this.d.focusing() && { focus: true }) };
    const key = JSON.stringify(summary);
    if (key === this.sent) return;
    this.sent = key;
    this.d.publish(summary);
  }

  /** When the brain (re)connects: the broker may have lost the retained summary. */
  republish(): void {
    this.sent = null;
    this.refresh();
  }

  /** Every 30 s (service.ts). */
  async tick(): Promise<void> {
    this.refresh();
    if (!this.online) {
      this.diskAt = 0; // asked again as soon as it is back
      this.streak = null;
      return;
    }
    if (this.asking || this.d.state()?.game) return; // the PC is the game's
    if (this.d.now() - this.diskAt >= DISK_EVERY_MS) await this.checkDisks();
    if (!this.d.focusing()) this.streak = null;
    if ((this.d.focusing() || this.d.journalOn()) && this.d.now() - this.windowAt >= WINDOW_EVERY_MS) await this.checkWindow();
  }

  private async checkWindow(): Promise<void> {
    this.asking = true;
    try {
      this.windowAt = this.d.now();
      const r = await this.d.ask('window');
      // locked, denied, no answer: nothing is known to be in front
      const w = r?.ok ? r.window : undefined;
      if (w?.app && this.d.journalOn()) this.d.journal(w.app); // the app only: the title stays here
      if (!this.d.focusing()) return;
      const { words, minutes } = this.d.distractions();
      const seen = w ? fold(`${w.app} ${w.title}`) : '';
      const word = w ? words.find((x) => seen.includes(x)) : undefined;
      if (!w || !word) return void (this.streak = null);
      const now = this.d.now();
      if (this.streak?.word !== word || this.streak.app !== w.app) this.streak = { word, app: w.app, since: now, said: false };
      if (this.streak.said || now - this.streak.since < minutes * 60_000) return;
      this.streak.said = true; // once a stretch: back on it after a break starts a new one
      this.d.log(`[focus] a distraction for ${minutes} min: said so`);
      this.d.nudge(word, w.app, minutes);
    } finally {
      this.asking = false;
    }
  }

  private async checkDisks(): Promise<void> {
    this.asking = true;
    this.diskAt = this.d.now(); // a try that gets no answer also waits 30 minutes
    try {
      const r = await this.d.ask('disks');
      if (!r?.ok || !r.disks) return;
      const fixed = r.disks.filter((x) => x.kind === 'fixed' && x.total_gb > 0).map((x) => ({ drive: x.drive, freeGb: Math.round(x.free_gb * 10) / 10, usedPct: Math.min(100, Math.max(0, Math.round(((x.total_gb - x.free_gb) / x.total_gb) * 100))) }));
      this.disk = fixed.sort((a, b) => b.usedPct - a.usedPct)[0] ?? null;
      this.refresh();
      const day = dayOf(this.d.now());
      const lang = this.d.config.lang;
      for (const x of fixed) {
        if (x.usedPct < this.d.config.diskAlertPct || this.d.toldOn(x.drive) === day) continue;
        this.d.told(x.drive, day);
        const gb = Math.round(x.freeGb);
        const text = L(lang, `Ổ ${x.drive[0]} đã dùng ${x.usedPct}% (còn ${gb} GB). Nói "thư mục nào nặng nhất" để xem; VEGAS không xoá gì.`, `Drive ${x.drive} is ${x.usedPct}% full (${gb} GB free). Say "what's using my disk" to see; VEGAS deletes nothing.`);
        this.d.log(`[pc] drive ${x.drive} ${x.usedPct}% used: told the owner`);
        this.d.notify(L(lang, `Ổ ${x.drive[0]} sắp đầy`, `Drive ${x.drive} nearly full`), text, text);
      }
    } finally {
      this.asking = false;
    }
  }
}
