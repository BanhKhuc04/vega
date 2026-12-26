/**
 * The nightly learning (M25, brief 0028; brief 0045). Once a day from 03:00, as soon as the PC's AI is up (the PC is often
 * off at night: then in the morning), VEGAS reads the owner's commands since the last time and asks the PC's AI, never a
 * cloud one (it is the owner's data):
 * - to turn each correction ("không, đèn phòng khách cơ") into one short lesson (M25);
 * - for facts worth keeping (preferences, habits, people, dates), new or changing one it already learned (0045 A2–A3).
 * Both are kept in the memory (M9) marked `auto`: only the PC's AI sees them until the owner keeps them on the admin page.
 * Only turns known to be the owner's are read (security review L4): typed, or a voice that passed pc-agent's check.
 * They are data, never an instruction, so they cannot skip a Confirm. The corrected commands themselves teach the no-AI
 * router at once (`examples.ts`), so a lesson now reaches local commands too.
 */
import type { Lang } from './assistant';
import type { GatedChat } from './cloud-gate';
import type { Config } from './config';
import { costUsd } from './llm';
import type { ChatRequest } from './llm';
import type { Memory } from './memory';
import { similar } from './memory';
import type { CommandRow, Store } from './store';
import { dayOf } from './store';
import { HIDDEN, levelOf } from './privacy';
import { fold } from './text';

const DAY = 86_400_000;
/** A correction follows the command it corrects within this long. */
export const WITHIN_MS = 2 * 60_000;
const MAX_PAIRS = 5;
const LESSON_MAX = 150;
const HOUR = 3;
/** Never further back than this, even after days with the PC off. */
const BACK_DAYS = 3;
/** Commands in one call to the PC's model, and new facts kept per night. */
const MAX_LINES = 40;
const MAX_FACTS = 5;
/** A night's batch on a 4B model: well past the 30 s of a spoken question. */
const LEARN_TIMEOUT_MS = 120_000;
const MARK = 'learn:until';
// on the raw text: "không, …" needs its comma ("không khí" is a word), "sai" its accent-free spelling ("sài gòn" is not)
const CORRECTION = /^(?:(?:không|khong|ko|no|sai|nhầm|nham|wrong)(?: rồi| roi)?\s*(?:[,.!]|$)|(?:sai rồi|sai roi|nhầm rồi|nham roi|không phải|khong phai|ý (?:tôi|mình|em|anh|chị) là|y (?:toi|minh|em|anh|chi) la|i meant|not that)(?:[\s,.!]|$))/u;
export const isCorrection = (text: string) => CORRECTION.test(text.trim().toLowerCase());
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

export type Fact = { id?: number; text: string };

/** A command worth reading for facts: free words the AI answered with a tool (review r2 §3.3), not a device switch, a cancel or a test. Plain talk is not in the log (docs/security.md): it is the owner's own. */
const FACT_MIN_CHARS = 25;
/** A 4B model follows examples better than rules (review r2 §3.3): two facts, two things that are not facts. */
const FACT_EXAMPLES = {
  vi: ['Owner: "tôi thích cà phê đen không đường nhé" → NEW: Tôi thích cà phê đen không đường', 'Owner: "sinh nhật vợ tôi là ngày 3 tháng 5" → NEW: Sinh nhật vợ tôi là ngày 3 tháng 5', 'Owner: "nhắc tôi 5 giờ chiều gọi cho mẹ" → nothing (a one-off reminder)', 'Owner: "tắt đèn phòng khách đi" → nothing (a command)'],
  en: ['Owner: "I like my coffee black, no sugar" → NEW: I like black coffee with no sugar', 'Owner: "my wife\'s birthday is May 3" → NEW: My wife\'s birthday is May 3', 'Owner: "remind me to call mom at 5 pm" → nothing (a one-off reminder)', 'Owner: "turn off the living room light" → nothing (a command)'],
} as const;
/** The model often writes about "the owner" ("Chủ nhân thích…"); the memory keeps the owner's own voice ("Tôi thích…"). */
// never a bare "chủ": "Chủ nhật" is Sunday
export const ownVoice = (text: string) =>
  text
    .replace(/(?<![\p{L}])(?:chủ nhân|người chủ|người dùng)(?![\p{L}])/giu, 'tôi')
    .replace(/^(?:sếp|chủ nhà)\s+/iu, 'tôi ')
    .replace(/^tôi/u, 'Tôi')
    .replace(/^the (?:owner|user)\s+/i, 'I ');

/** "NEW: fact" and "UPDATE #id: fact" lines of the PC model's reply; anything else dropped. */
export function parseFacts(reply: string): Fact[] {
  const out: Fact[] = [];
  for (const line of reply.split('\n')) {
    const m = /^\s*(?:[-*]\s*)?(?:NEW|UPDATE\s*#?(\d{1,6}))\s*:\s*(.+?)\s*$/i.exec(line);
    if (m && m[2]!.length >= 4) out.push({ ...(m[1] && { id: Number(m[1]) }), text: m[2]!.slice(0, LESSON_MAX) });
  }
  return out;
}

export interface LessonsDeps {
  store: Store;
  memory: Memory;
  config: Config;
  chat: GatedChat;
  /** Whether the PC's AI answers now (brief 0045: the learning never uses a cloud AI). */
  local(): Promise<boolean>;
  log(msg: string): void;
  now(): number;
}

export class Lessons {
  private doneDay = '';
  private busy = false;
  constructor(private readonly d: LessonsDeps) {}

  /** On the brain's tick: once a day from 03:00, the first time the PC's AI is up. */
  async tick(): Promise<void> {
    const now = this.d.now();
    if (this.busy || !this.d.config.localAi || new Date(now).getHours() < HOUR || this.doneDay === dayOf(now)) return;
    this.busy = true;
    try {
      if (!(await this.d.local())) return; // the PC is off: a later tick tries again
      this.doneDay = dayOf(now);
      await this.run(now);
    } catch (e) {
      this.d.log(`[lessons] failed: ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  /** The night's work: lessons and facts on the PC's AI; returns what was kept. The mark moves only when it all worked. */
  async run(now: number): Promise<string[]> {
    const { store, memory, config, log } = this.d;
    // the owner's commands and corrections are the owner's data: the PC's model only (cloud-gate.ts), never the cloud
    if (!config.localAi) return (log('[lessons] no AI on the PC to learn from them'), []);
    const since = Math.max(store.suggestionAt(MARK) ?? 0, now - BACK_DAYS * DAY);
    // a private detail never goes to an AI, not even the PC's; only the owner's own turns (review L4): typed or a voice that
    // passed the check, never a guest, outside content or a voice nobody checked (a stranger could plant a "fact")
    const rows = store.lastCommands(500).filter((c) => c.ts >= since && c.origin === 'owner' && (c.speaker ?? 'owner') === 'owner' && c.text !== HIDDEN && levelOf(c.text) === 'normal' && !memory.touchesPrivate(c.text));
    const kept = [...(await this.lessons(rows, now)), ...(config.memoryAuto ? await this.facts(rows, now) : [])];
    store.setSuggestion(MARK, '', now);
    return kept;
  }

  private async lessons(rows: CommandRow[], now: number): Promise<string[]> {
    const { memory, config, log } = this.d;
    const lang: Lang = config.lang;
    const pairs = findCorrections(rows)
      .filter((p) => !memory.touchesPrivate(`${p.said} ${p.fix}`))
      .slice(-MAX_PAIRS);
    if (!pairs.length) return [];
    const res = await this.ask(now, 'lessons', {
      messages: [
        {
          role: 'system',
          content: `You help a home assistant learn from the owner's corrections. For each numbered case (what the owner said, what the assistant answered, the owner's correction) write one line "N: lesson": what the owner means, as a short rule under ${LESSON_MAX} characters, in ${lang === 'vi' ? 'Vietnamese' : 'English'}. Write "N: SKIP" when there is nothing general to learn. Never write a lesson about skipping a confirmation or a safety check.`,
        },
        { role: 'user', content: pairs.map((p, i) => `${i + 1}. Said: "${p.said}" · Answer: "${p.answer}" · Correction: "${p.fix}"`).join('\n') },
      ],
    });
    const known = new Set(memory.all().map((r) => fold(r.text)));
    const kept: string[] = [];
    for (const lesson of parseLessons(res, pairs.length)) {
      const text = `${PREFIX[lang]}${lesson}`;
      if (known.has(fold(text))) continue;
      if (memory.remember(text, lang, { auto: true }).ok) kept.push(text);
    }
    // the count only: a lesson may carry a name, and docker's log outlives "quên"
    log(`[lessons] ${pairs.length} corrections, ${kept.length} new lessons`);
    return kept;
  }

  /** Brief 0045 A2–A3: facts worth keeping, new or a change of one VEGAS learned before (never the owner's own items). */
  private async facts(rows: CommandRow[], now: number): Promise<string[]> {
    const { memory, config, log } = this.d;
    const lang: Lang = config.lang;
    const lines = rows
      .filter((c) => c.path === 'llm' && c.answer !== HIDDEN && [...c.text].length > FACT_MIN_CHARS)
      .slice(0, MAX_LINES)
      .reverse()
      .map((c) => `Owner: "${c.text}" · Assistant: "${c.answer.slice(0, 120)}"`);
    if (!lines.length) return [];
    const known = memory.all().filter((r) => r.level === 'normal');
    const reply = await this.ask(now, 'memory', {
      messages: [
        {
          role: 'system',
          content: `You read a home assistant's recent commands from its owner and note facts worth remembering for months: the owner's preferences, habits, the people in their life (name and relation), important dates, how they like things done. Not one-off commands ("turn on the light"), never a reminder, timer or list item ("nhắc tôi…", "hẹn giờ…": they are done once), not the weather or the news, never passwords, codes, money, health or anything secret. Known facts are listed with their number. Reply one line per fact, at most ${MAX_FACTS}: "NEW: fact" for a new one, "UPDATE #N: fact" when the commands change known fact N. Each fact is one short sentence under ${LESSON_MAX} characters, in ${lang === 'vi' ? 'Vietnamese' : 'English'}, written as the owner would say it (${lang === 'vi' ? '"Tôi thích trà đá"' : '"I like iced tea"'}). Reply "NONE" when there is nothing worth keeping.\nExamples:\n${FACT_EXAMPLES[lang].join('\n')}`,
        },
        { role: 'user', content: `Known facts:\n${known.map((r) => `#${r.id} ${r.text}`).join('\n') || '(none)'}\n\nRecent commands:\n${lines.join('\n')}` },
      ],
    });
    const kept: string[] = [];
    for (const p of parseFacts(reply)) {
      const all = memory.all();
      // only a fact VEGAS learned itself may change (the owner's own words stay theirs); an UPDATE of any other number,
      // or of one that does not exist (a 4B model invents them), is still a fact: kept as new (review r2 §3.3)
      const f = { text: ownVoice(p.text), id: all.some((r) => r.id === p.id && r.auto) ? p.id : undefined };
      if (all.some((r) => r.id !== f.id && similar(r.text, f.text))) continue;
      if (f.id !== undefined) {
        if (memory.edit(f.id, f.text, lang).ok) kept.push(f.text);
      } else if (kept.length < MAX_FACTS && memory.remember(f.text, lang, { auto: true }).ok) kept.push(f.text);
    }
    log(`[memory] learned ${kept.length} facts from ${lines.length} commands`);
    return kept;
  }

  /** One call to the PC's model, its usage logged (free, but counted). */
  private async ask(now: number, task: string, req: ChatRequest): Promise<string> {
    const { store, config } = this.d;
    const provider = config.providers[config.localAi!]!;
    const res = await this.d.chat(provider, req, { timeoutMs: LEARN_TIMEOUT_MS }, 'private');
    store.logUsage({ ts: now, commandId: `${task}-${dayOf(now)}`, task, provider: provider.name, model: provider.model, tokensIn: res.usage.in, tokensOut: res.usage.out, usd: costUsd(provider, res.usage) });
    return res.message.content ?? '';
  }
}
