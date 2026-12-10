/**
 * The owner's own scenes ("chế độ xem phim", "ra khỏi nhà"): a YAML list in SCENES_FILE, each a name, optional other
 * phrases, and device actions in the format of the rules (infra/pi/rules.yaml). They run through `run_scene` like a
 * set_device each: high-risk devices still wait for the owner's Confirm, and the door lock and the plant pump are never
 * switched (they are not switches, brief 0025 E12).
 */
import { parse } from 'yaml';
import { z } from 'zod';
import { action } from './rules';
import { fold } from './text';
import type { ToolCall } from './tools';

/** The built-in scenes keep their names. */
const RESERVED = new Set(['sleep', 'focus', 'ngu', 'di ngu', 'tap trung']);
const own = (n: string) => fold(n) !== '' && !RESERVED.has(fold(n));
const NOT_BUILT_IN = 'must not be empty or a built-in scene (sleep, focus)';
export const scene = z
  .object({
    name: z.string().min(1).max(40).refine(own, NOT_BUILT_IN),
    /** Other ways to say it, e.g. "movie night"; never a built-in scene's phrase (scenes are matched before the built-ins). */
    say: z.array(z.string().min(1).max(60).refine(own, NOT_BUILT_IN)).max(10).optional(),
    then: z.array(action.omit({ for_min: true })).min(1).max(16),
  })
  .strict();
export type Scene = z.infer<typeof scene>;

/** A YAML list of scenes. Bad scenes are reported and left out; the others still load. */
export function parseScenes(text: string): { scenes: Scene[]; errors: string[] } {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (e) {
    return { scenes: [], errors: [`not valid YAML: ${(e as Error).message}`] };
  }
  if (doc === null || doc === undefined) return { scenes: [], errors: [] };
  if (!Array.isArray(doc)) return { scenes: [], errors: ['the file must be a list of scenes'] };
  const scenes: Scene[] = [];
  const errors: string[] = [];
  const said = new Set<string>();
  doc.forEach((raw: unknown, i) => {
    const r = scene.safeParse(raw);
    const name = (raw as { name?: unknown } | null)?.name;
    const where = `scene ${i + 1}${typeof name === 'string' ? ` "${name}"` : ''}`;
    if (!r.success) return void errors.push(`${where}: ${r.error.issues.map((x) => `${x.path.join('.') || 'scene'} ${x.message}`).join('; ')}`);
    const phrases = [r.data.name, ...(r.data.say ?? [])].map(fold);
    if (phrases.some((p) => said.has(p))) return void errors.push(`${where}: a name or phrase is already used by another scene`);
    for (const p of phrases) said.add(p);
    scenes.push(r.data);
  });
  return { scenes, errors };
}

/** "bật chế độ xem phim", "movie night mode": the scene it names, or null. The whole command must be the scene. */
export function sceneCommand(text: string, scenes: readonly Scene[]): ToolCall | null {
  // each step takes one more word off; "movie mode" may be the scene's own name
  const said = [fold(text)];
  for (const r of [/^(?:vegas?|hey vegas?) (?:oi )?/, /^(?:bat|kich hoat|chay|vao|chuyen sang|turn on|start|run|activate|switch to|enable) /, /^(?:che do|canh|kich ban|the|scene) /, / (?:nhe|di|thoi|please)$/, / (?:mode|scene)$/]) said.push(said.at(-1)!.replace(r, ''));
  const s = scenes.find((x) => [x.name, ...(x.say ?? [])].some((p) => said.includes(fold(p))));
  return s ? { name: 'run_scene', args: { name: s.name } } : null;
}
