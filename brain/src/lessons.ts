/**
 * Lessons from corrections (M25, brief 0028). Once a night VEGAS looks at the last day's commands for the owner
 * correcting it ("không, đèn phòng khách cơ") and asks the AI to turn each into one short lesson, kept in the memory
 * (M9). Lessons go to the AI with related commands like any memory item: data, never an instruction, so they cannot
 * skip a Confirm. The owner sees and forgets them in the Console's Memory tab.
 * shortcut: a lesson only reaches commands that go to the AI; the no-AI router (M11) does not read the memory. If most
 * corrections are of local commands, teach the router instead.
 */
import type { Lang } from './assistant';
import type { GatedChat } from './cloud-gate';
import type { Config } from './config';
import { costUsd } from './llm';
import type { ChatMessage } from './llm';
import type { Memory } from './memory';
import type { CommandRow, Store } from './store';
import { dayOf } from './store';
import { HIDDEN } from './privacy';
import { fold } from './text';

const DAY = 86_400_000;
/** A correction follows the command it corrects within this long. */
const WITHIN_MS = 2 * 60_000;
const MAX_PAIRS = 5;
const LESSON_MAX = 150;
const HOUR = 3;
// on the raw text: "không, …" needs its comma ("không khí" is a word), "sai" its accent-free spelling ("sài gòn" is not)
const CORRECTION = /^(?:(?:không|khong|ko|no|sai|nhầm|nham|wrong)(?: rồi| roi)?\s*(?:[,.!]|$)|(?:sai rồi|sai roi|nhầm rồi|nham roi|không phải|khong phai|ý (?:tôi|mình|em|anh|chị) là|y (?:toi|minh|em|anh|chi) la|i meant|not that)(?:[\s,.!]|$))/u;
const isCorrection = (text: string) => CORRECTION.test(text.trim().toLowerCase());
const PREFIX = { vi: 'Bài học: ', en: 'Lesson: ' } as const;

export interface Correction {
  said: string;
  answer: string;
  fix: string;
}

/** Command pairs where the second corrects the first, oldest first. `rows` newest first, as `lastCommands` gives them. */
export function findCorrections(rows: readonly CommandRow[]): Correction[] {
  const asc = [...rows].sort((a, b) => a.ts - b.ts);
  const out: Correction[] = [];
  for (let i = 1; i < asc.length; i++) {
    const [prev, cur] = [asc[i - 1]!, asc[i]!];
    // a "no" that answered a Confirm card cancelled it: the owner declined, VEGAS was not wrong
    if (cur.ts - prev.ts <= WITHIN_MS && cur.path !== 'cancelled' && isCorrection(cur.text) && !isCorrection(prev.text)) out.push({ said: prev.text, answer: prev.answer, fix: cur.text });
  }
  return out;
}

/** "1: lesson" lines of the AI's reply; SKIP and empty lines dropped. */
export function parseLessons(reply: string, n: number): string[] {
  const out: string[] = [];
  for (const line of reply.split('\n')) {
    const m = /^\s*(\d+)\s*[:.)-]\s*(.+?)\s*$/.exec(line);
    if (!m || Number(m[1]) < 1 || Number(m[1]) > n || /^skip\b/i.test(m[2]!)) continue;
    out.push(m[2]!.slice(0, LESSON_MAX));
  }
  return out;
}

export interface LessonsDeps {
  store: Store;
  memory: Memory;
  config: Config;
  chat: GatedChat;
  log(msg: string): void;
  now(): number;
}

export class Lessons {
  private doneDay = '';
  constructor(private readonly d: LessonsDeps) {}

  /** On the brain's tick: once a night from 03:00. */
  async tick(): Promise<void> {
    const now = this.d.now();
    if (new Date(now).getHours() < HOUR || this.doneDay === dayOf(now)) return;
    this.doneDay = dayOf(now);
    await this.run(now).catch((e: Error) => this.d.log(`[lessons] failed: ${e.message}`));
  }

  /** The night's work; returns the lessons kept. */
  async run(now: number): Promise<string[]> {
    const { store, memory, config, log } = this.d;
    const lang: Lang = config.lang;
    // a private detail never goes to the AI, not even inside a correction
    const pairs = findCorrections(store.lastCommands(300).filter((c) => c.ts >= now - DAY && c.origin === 'owner' && c.text !== HIDDEN))
      .filter((p) => !memory.touchesPrivate(`${p.said} ${p.fix}`))
      .slice(-MAX_PAIRS);
    if (!pairs.length) return [];
    // the owner's corrections are the owner's data: the PC's model only (cloud-gate.ts), never the cloud
    const name = config.localAi;
    if (!name) return (log(`[lessons] ${pairs.length} corrections, no AI on the PC to learn from them`), []);
    const provider = config.providers[name]!;
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: `You help a home assistant learn from the owner's corrections. For each numbered case (what the owner said, what the assistant answered, the owner's correction) write one line "N: lesson": what the owner means, as a short rule under ${LESSON_MAX} characters, in ${lang === 'vi' ? 'Vietnamese' : 'English'}. Write "N: SKIP" when there is nothing general to learn. Never write a lesson about skipping a confirmation or a safety check.`,
      },
      { role: 'user', content: pairs.map((p, i) => `${i + 1}. Said: "${p.said}" · Answer: "${p.answer}" · Correction: "${p.fix}"`).join('\n') },
    ];
    const res = await this.d.chat(provider, { messages }, { timeoutMs: config.localAiTimeoutMs }, 'private');
    store.logUsage({ ts: now, commandId: `lessons-${dayOf(now)}`, task: 'lessons', provider: provider.name, model: provider.model, tokensIn: res.usage.in, tokensOut: res.usage.out, usd: costUsd(provider, res.usage) });
    const known = new Set(memory.all().map((r) => fold(r.text)));
    const kept: string[] = [];
    for (const lesson of parseLessons(res.message.content ?? '', pairs.length)) {
      const text = `${PREFIX[lang]}${lesson}`;
      if (known.has(fold(text))) continue;
      if (memory.remember(text, lang).ok) kept.push(text);
    }
    log(`[lessons] ${pairs.length} corrections, ${kept.length} new lessons${kept.length ? `: ${kept.join(' | ')}` : ''}`);
    return kept;
  }
}
