/**
 * Brief 0043: the PC file (PC_FILE, infra/pi/pc.yaml, edited on the admin page like the scenes): the owner's routines,
 * several steps behind one sentence and one Confirm card ("tôi đi ngủ", "làm việc thôi"), and what counts as a
 * distraction while Focus is on. With no file and nothing saved on the page, the built-in defaults below.
 */
import { parse } from 'yaml';
import { z } from 'zod';
import { PC_ACTIONS, PC_APPS, START_NAME } from '@vega/contract';
import type { PcApp } from '@vega/contract';
import { forms } from './scenes';
import { fold } from './text';
import type { ToolCall } from './tools';

const step = z.union([
  z.object({ pc: z.enum(PC_ACTIONS) }).strict(),
  z.object({ volume: z.number().int().min(0).max(100) }).strict(),
  z.object({ mute: z.boolean() }).strict(),
  z.object({ close: z.string().regex(START_NAME).min(3) }).strict(),
  z.object({ open: z.string().regex(START_NAME).min(3) }).strict(),
  z.object({ ac: z.enum(['on', 'off']) }).strict(),
  z.object({ scene: z.string().min(1).max(40) }).strict(),
]);
export type Step = z.infer<typeof step>;
const routine = z
  .object({
    name: z.string().min(1).max(40),
    say: z.array(z.string().min(1).max(60)).min(1).max(10),
    steps: z.array(step).min(1).max(12),
  })
  .strict();
export type Routine = z.infer<typeof routine>;
const file = z
  .object({
    routines: z.array(routine).max(10).optional(),
    /** words of an app or a page that count as a distraction while Focus is on (matched in RAM, never kept) */
    distractions: z.array(z.string().min(2).max(40)).max(30).optional(),
    /** minutes in a row on a distraction before VEGAS says something */
    distraction_min: z.number().int().min(5).max(120).optional(),
  })
  .strict();

export interface PcFile {
  routines: Routine[];
  distractions: string[];
  distractionMin: number;
}

export const DEFAULT_PC: PcFile = {
  routines: [
    { name: 'đi ngủ', say: ['tôi đi ngủ', 'mình đi ngủ', 'good night', 'goodnight'], steps: [{ pc: 'lock' }, { mute: true }, { ac: 'off' }, { scene: 'sleep' }] },
    { name: 'làm việc', say: ['làm việc thôi', 'vào việc thôi', 'work mode', "let's work"], steps: [{ open: 'vscode' }, { volume: 30 }, { scene: 'focus' }] },
  ],
  distractions: ['youtube', 'facebook', 'tiktok'],
  distractionMin: 20,
};

/** The PC file; '' (no file, nothing saved) is the defaults. Errors are reported and the defaults stay for what is wrong. */
export function parsePc(text: string): PcFile & { errors: string[] } {
  if (!text.trim()) return { ...DEFAULT_PC, errors: [] };
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (e) {
    return { ...DEFAULT_PC, errors: [`not valid YAML: ${(e as Error).message}`] };
  }
  const r = file.safeParse(doc ?? {});
  if (!r.success) return { ...DEFAULT_PC, errors: r.error.issues.map((x) => `${x.path.join('.') || 'file'}: ${x.message}`) };
  const errors: string[] = [];
  const said = new Set<string>();
  const routines = (r.data.routines ?? DEFAULT_PC.routines).filter((x, i) => {
    const phrases = x.say.map(fold);
    if (phrases.some((p) => !p || said.has(p))) return void errors.push(`routines.${i} "${x.name}": a phrase is empty or used by another routine`);
    for (const p of phrases) said.add(p);
    return true;
  });
  return { routines, distractions: (r.data.distractions ?? DEFAULT_PC.distractions).map((d) => fold(d)).filter(Boolean), distractionMin: r.data.distraction_min ?? DEFAULT_PC.distractionMin, errors };
}

/** "tôi đi ngủ", "good night nhé": the routine the whole command names, or null. */
export function routineCommand(text: string, routines: readonly Routine[]): Routine | null {
  const said = forms(text);
  return routines.find((r) => r.say.some((p) => said.includes(fold(p)))) ?? null;
}

/** The tool calls of a routine's steps, in order. With an `ac` step, the sleep scene leaves the air conditioner to it. */
export function routineCalls(r: Routine): ToolCall[] {
  const ac = r.steps.some((s) => 'ac' in s);
  return r.steps.map((s): ToolCall => {
    if ('pc' in s) return { name: 'pc_power', args: { action: s.pc } };
    if ('volume' in s) return { name: 'pc_volume', args: { level: s.volume } };
    if ('mute' in s) return { name: 'pc_volume', args: { mute: s.mute } };
    if ('close' in s) return { name: 'pc_close', args: { app: s.close } };
    if ('open' in s) return { name: 'open', args: (PC_APPS as readonly string[]).includes(fold(s.open)) ? { app: fold(s.open) as PcApp } : { start: s.open } };
    if ('ac' in s) return { name: 'set_ac', args: { power: s.ac === 'on' } };
    return { name: 'run_scene', args: { name: s.scene, ...(ac && s.scene === 'sleep' && { ac: false }) } };
  });
}
