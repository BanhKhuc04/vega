/**
 * Brief 0043: what the brain keeps an eye on about the PC on its own, and `vega/system/pc_summary` (v25), the PC in a few
 * words for the screens. Nothing here is ever a window title or an app name: the summary is retained on the broker.
 */
import type { PcSummary } from '@vega/contract';

export type Summary = Omit<PcSummary, 'v' | 'ts'>;

export interface PcWatchDeps {
  /** Publishes the summary (retained). */
  publish(s: Summary): void;
  /** pc-agent's own word on `pc_state`, or null. */
  state(): { online: boolean; host?: string } | null;
  /** Whether Focus is on (the assistant's, or always on from the admin page). */
  focusing(): boolean;
  log(msg: string): void;
  now(): number;
}

export class PcWatch {
  private sent: string | null = null;

  constructor(private readonly d: PcWatchDeps) {}

  /** The summary as it is now; published only when it changed (and once at start). */
  refresh(): void {
    const s = this.d.state();
    const online = s?.online === true;
    const summary: Summary = { online, ...(online && s?.host && { host: s.host }), ...(this.d.focusing() && { focus: true }) };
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
  tick(): void {
    this.refresh();
  }
}
