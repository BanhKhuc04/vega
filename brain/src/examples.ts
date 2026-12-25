/**
 * Corrected commands (brief 0045 B1–B4): the owner said something, VEGAS got it wrong, the owner corrected it within two
 * minutes and the correction worked. The pair (what was said → the correction's calls) is kept as an example:
 * - the no-AI router runs the calls when the same sentence comes again (B2);
 * - the PC's AI sees the newest ones as few-shot examples (B3, never a cloud AI: they are the owner's words);
 * - the admin page exports them as JSONL for a LoRA fine-tune of the PC model later (B4).
 * A "no" that cancels a Confirm card is not a correction (PR 219).
 *
 * Any other sentence ("mai ngọc gì", then "không, ý tôi là mai học gì") keeps what was meant as a sentence, with no calls: a
 * call holds a date. Looked up only when nothing local knows the sentence, so one that works never gets another meaning.
 */
import type { MemoryRow, ExampleRow } from './store';
import { fold } from './text';
import { MEMORY_TOOLS } from './tools';
import type { ToolCall } from './tools';

/** Only device calls are learned: anything else (a reminder's time, a search) does not repeat as is. */
export const EXAMPLE_TOOLS: ReadonlySet<string> = new Set(['set_device', 'set_ac', 'run_scene']);
/** A longer sentence is a request, not a phrasing to learn. */
export const SAID_MAX = 80;
/** Few-shot examples per request to the PC's AI. */
export const SHOTS = 6;

/** The sentence as the router matches it: folded, without "vegas ơi". */
export const exampleKey = (text: string) =>
  fold(text)
    .replace(/^(?:hey |oi )?vegas? (?:oi )?/, '')
    .trim();

/** The calls worth learning from a correction's outcome, or null. */
export function learnable(said: string, calls: readonly ToolCall[]): ToolCall[] | null {
  if (!calls.length || [...said].length > SAID_MAX || !exampleKey(said)) return null;
  return calls.every((c) => EXAMPLE_TOOLS.has(c.name)) ? [...calls] : null;
}

const NO = String.raw`(?:không phải|khong phai|không|khong|ko|no|sai|nhầm|nham|wrong)(?:\s+(?:rồi|roi))?`;
const MEANT = String.raw`(?:(?:ý|y)\s+(?:tôi|toi|mình|minh|em|anh|chị|chi|sếp|sep)\s+(?:là|la)|i meant)`;
const SAID = String.raw`(?:tôi|toi|mình|minh|anh|chị|chi|sếp|sep)\s+(?:nói|noi|hỏi|hoi|bảo|bao)(?:\s+(?:là|la))?`;
const FIX = new RegExp(String.raw`^(?:(?:${NO}\s*[,.!:]?\s+)?${MEANT}|${NO}\s*[,.!:]?\s+${SAID})\s*[,:]?\s+(\S.*)$`, 'isu');
const NO_FIX = new RegExp(String.raw`^${NO}\s*[,.!:]\s*(\S.*)$`, 'isu');

/** What a correction says instead: "không, ý tôi là mai học gì" → "mai học gì"; null when `text` is not one. `sure`: it says "ý tôi là". */
export function fixOf(text: string): { text: string; sure: boolean } | null {
  const t = text.normalize('NFC').trim();
  const m = FIX.exec(t);
  const said = (m ?? NO_FIX.exec(t))?.[1]!.replace(/\s+(?:cơ|mà)(?=[\s.!]*$)/iu, '');
  return said ? { text: said, sure: !!m } : null;
}

/** Half the words or more in common: misheard, not a change of mind ("kể chuyện cười", "không, mai học gì"). */
function close(a: string, b: string): boolean {
  const [x, y] = [fold(a).split(' '), fold(b).split(' ')];
  return x.filter((w) => y.includes(w)).length * 2 >= Math.max(x.length, y.length);
}

const FILE = / (?:file|tep|tai lieu|document) /;

/** The sentence `said` stands for from now on, or null. `path`: how `said` was answered; `out`: how the correction was. */
export function learnableFix(said: string, path: string, correction: string, out: { path: string; llmCalls: number; calls: readonly ToolCall[] }): string | null {
  const fix = fixOf(correction);
  if (!fix || out.llmCalls || (out.path !== 'local' && out.path !== 'confirm') || ['local', 'confirm', 'confirmed', 'cancelled', 'rejected'].includes(path)) return null;
  if ([...said].length > SAID_MAX || [...fix.text].length > SAID_MAX || !exampleKey(said) || exampleKey(said) === exampleKey(fix.text)) return null;
  // "quên hết" has just wiped these rows
  if (out.calls.some((c) => MEMORY_TOOLS.has(c.name))) return null;
  // the name of a file of the owner's is kept nowhere, opened or not
  if (out.calls.some((c) => c.name === 'open' && 'file' in c.args) || FILE.test(` ${fold(said)} ${fold(fix.text)} `)) return null;
  return fix.sure || close(said, fix.text) ? fix.text : null;
}

const clean = (s: string) => s.replace(/<\/?memory/gi, '‹memory');

/** The PC's AI's own memory block (A4, B3): items VEGAS learned itself and past corrections; null when there is none. */
export function homeBlock(auto: readonly MemoryRow[], examples: readonly ExampleRow[]): string | null {
  const shots = examples.filter((e) => e.calls.length);
  if (!auto.length && !shots.length) return null;
  const lines = [
    ...auto.map((r) => `- ${clean(r.text)}`),
    ...(shots.length ? ['Past corrections (what the owner said → the tool calls they wanted):', ...shots.map((e) => `- "${clean(e.said)}" → ${e.calls.map((c) => `${c.name} ${JSON.stringify(c.args)}`).join('; ')}`)] : []),
  ];
  return `<memory>\n${lines.join('\n')}\n</memory>`;
}

/** B4: the system line of each exported example; a trainer may put the brain's full SYSTEM_PROMPT in its place. */
export const JSONL_SYSTEM = 'You are VEGAS, the assistant of one home. Call the tools that do what the owner asks.';

/** B4: one JSON line per example, in the OpenAI / Ollama chat format a LoRA trainer reads. */
export function toJsonl(rows: readonly ExampleRow[], system: string): string {
  return rows
    .filter((e) => e.calls.length)
    .map((e) =>
      JSON.stringify({
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: e.said },
          { role: 'assistant', content: '', tool_calls: e.calls.map((c, i) => ({ id: `call_${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) },
        ],
      }),
    )
    .join('\n');
}
