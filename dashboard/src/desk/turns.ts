/**
 * One timeline for what was typed and what was said (plan §3.5): the brain's own log (GET /api/commands) under the live
 * messages, joined by command id. Pure functions; the screens draw them as text.
 */
import type { SourceRef } from '@vega/contract';
import type { CommandDetail, CommandRow } from '../api';

/** What the brain logs in place of a private question or answer (brain/src/privacy.ts HIDDEN). */
export const HIDDEN = '(riêng tư)';

export interface Turn {
  id: string;
  ts: number;
  /** What the owner said; '' for something VEGAS said on its own (a reminder). */
  text: string;
  voice: boolean;
  answer?: string;
  sources?: SourceRef[];
  /** AI calls it took; undefined until the brain's log has it. */
  llm?: number;
  /** The brain keeps none of it: its words may still be on this screen, live. */
  priv?: boolean;
  /** Not answered yet: waiting, waiting for long, or never sent. */
  state?: 'wait' | 'late' | 'fail';
}

export type Act =
  | { type: 'sent' | 'heard' | 'failed'; id: string; text: string; ts: number }
  | { type: 'late'; id: string }
  | { type: 'answer'; id: string; text: string; sources: SourceRef[] }
  | { type: 'said'; id: string; text: string; ts: number }
  | { type: 'log'; rows: CommandRow[] };

const KEEP = 200;
const shown = (live: string | undefined, logged: string) => (live !== undefined && logged === HIDDEN ? live : logged);

export function turns(list: Turn[], a: Act): Turn[] {
  const patch = (id: string, p: Partial<Turn>) => list.map((t) => (t.id === id ? { ...t, ...p } : t));
  switch (a.type) {
    case 'sent':
    case 'heard':
    case 'failed':
      if (list.some((t) => t.id === a.id)) return list;
      return [...list, { id: a.id, ts: a.ts, text: a.text, voice: a.type === 'heard', state: a.type === 'failed' ? 'fail' : 'wait' }];
    case 'late':
      return list.map((t) => (t.id === a.id && t.state === 'wait' ? { ...t, state: 'late' } : t));
    case 'answer':
      return patch(a.id, { answer: a.text, sources: a.sources, state: undefined });
    case 'said':
      return [...list, { id: a.id, ts: a.ts, text: '', voice: false, answer: a.text }];
    case 'log': {
      const byId = new Map(list.map((t) => [t.id, t]));
      for (const r of a.rows) {
        if (r.origin !== 'owner') continue;
        const live = byId.get(r.id);
        byId.set(r.id, { ...live, id: r.id, ts: live?.ts ?? r.ts, text: shown(live?.text, r.text), voice: r.id.startsWith('VOICE-'), answer: shown(live?.answer, r.answer), llm: r.llmCalls, priv: r.text === HIDDEN || r.answer === HIDDEN, state: undefined });
      }
      return [...byId.values()].sort((x, y) => x.ts - y.ts).slice(-KEEP);
    }
  }
}

/** The sentence "Sửa" stands on: the last one spoken, once the brain's log says it is not a private one. */
export function fixable(list: Turn[]): string | undefined {
  const t = list.findLast((x) => x.voice);
  return t && t.priv === false && t.text ? t.id : undefined;
}

/** Where an answer was written; said only when an AI wrote it (docs/design.md). shortcut: the PC's model is known by its provider name `ollama` (the default of LLM_LOCAL); add the name to the API if that setting ever changes. */
export type Where = 'none' | 'local' | 'cloud';
export const where = (usage: CommandDetail['usage']): Where => (!usage.length ? 'none' : usage.every((u) => u.provider === 'ollama') ? 'local' : 'cloud');
export const WHERE: Record<Where, string> = { none: '', local: 'Trả lời ngay trên máy của sếp', cloud: 'Trả lời bằng AI trên cloud' };

/** "Xác nhận: khoá máy tính? Trả lời "có" trong 30 giây." → what is asked, from the brain's own Vietnamese answer. */
export const asked = (answer: string): string | null => /Xác nhận: (.+)\? Trả lời "có"/.exec(answer)?.[1] ?? null;
