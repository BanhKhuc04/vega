/**
 * Corrected commands (brief 0045 B1–B4): the owner said something, VEGAS got it wrong, the owner corrected it within two
 * minutes and the correction worked. The pair (what was said → the correction's calls) is kept as an example:
 * - the no-AI router runs the calls when the same sentence comes again (B2);
 * - the PC's AI sees the newest ones as few-shot examples (B3, never a cloud AI: they are the owner's words);
 * - the admin page exports them as JSONL for a LoRA fine-tune of the PC model later (B4).
 * A "no" that cancels a Confirm card is not a correction (PR 219).
 */
import type { MemoryRow, ExampleRow } from './store';
import { fold } from './text';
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

const clean = (s: string) => s.replace(/<\/?memory/gi, '‹memory');

/** The PC's AI's own memory block (A4, B3): items VEGAS learned itself and past corrections; null when there is none. */
export function homeBlock(auto: readonly MemoryRow[], shots: readonly ExampleRow[]): string | null {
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
