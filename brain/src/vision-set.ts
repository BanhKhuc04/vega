/**
 * Photos the owner takes on purpose to teach VEGAS the home's own objects, and to test it (M27, brief 0028). Every other
 * photo stays in memory only (M7); these are kept on the Pi in `<set>/<label>/<time>.jpg` until the owner deletes them,
 * read-only by vega-vision, which learns the teach photos (brief 0029), and copied by the owner to the PC for `vision/eval.py`.
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SETS = ['teach', 'test'] as const;
export type VisionSetName = (typeof SETS)[number];

/** A label is a folder name: letters, digits, spaces, - and _, 1-40 characters, so it cannot leave the set's folder. */
export function safeLabel(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const t = s.trim().replace(/\s+/g, ' ');
  return /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}$/u.test(t) ? t.normalize('NFC') : null;
}

export function savePhoto(dir: string, set: VisionSetName, label: string, jpeg: Buffer, now: number): number {
  const folder = join(dir, set, label);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${now}.jpg`), jpeg);
  return readdirSync(folder).filter((f) => f.endsWith('.jpg')).length;
}

/** How many photos of each label in each set. */
export function setCounts(dir: string): Record<VisionSetName, Record<string, number>> {
  const out = { teach: {}, test: {} } as Record<VisionSetName, Record<string, number>>;
  for (const set of SETS) {
    let labels: string[];
    try {
      labels = readdirSync(join(dir, set));
    } catch {
      continue; // nothing taken yet
    }
    for (const l of labels) out[set][l] = readdirSync(join(dir, set, l)).filter((f) => f.endsWith('.jpg')).length;
  }
  return out;
}
