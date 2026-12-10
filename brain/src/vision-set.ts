/**
 * Photos the owner takes on purpose to teach VEGAS the home's own objects, and to test it (M27, brief 0028). Every other
 * photo stays in memory only (M7); these are kept on the Pi in `<set>/<label>/<time>.jpg` until the owner deletes them,
 * read-only by vega-vision, which learns the teach photos (brief 0029), and copied by the owner to the PC for `vision/eval.py`.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SETS = ['teach', 'test'] as const;
export type VisionSetName = (typeof SETS)[number];

/** A label is a folder name: letters, digits, spaces, - and _, 1-40 characters, so it cannot leave the set's folder. */
export function safeLabel(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  // normalise first: decomposed marks (NFD, as some phones send) are not \p{L} and would be refused
  const t = s.normalize('NFC').trim().replace(/\s+/g, ' ');
  return /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}$/u.test(t) ? t : null;
}

export function savePhoto(dir: string, set: VisionSetName, label: string, jpeg: Buffer, now: number): number {
  const folder = join(dir, set, label);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${now}.jpg`), jpeg);
  return readdirSync(folder).filter((f) => f.endsWith('.jpg')).length;
}

/**
 * Brief 0029: the vision model found the object missing or unclear on a teach photo. `<time>.unclear` next to the photo holds
 * the reason; vega-vision skips such photos and the Console offers to delete them.
 */
export function markUnclear(dir: string, label: string, ts: number, why: string): void {
  const folder = join(dir, 'teach', label);
  if (existsSync(join(folder, `${ts}.jpg`))) writeFileSync(join(folder, `${ts}.unclear`), why.slice(0, 200));
}

/** Delete an object's photos: all of them in both sets, or only its unclear teach photos. Returns how many photos went. */
export function deletePhotos(dir: string, label: string, onlyUnclear = false): number {
  let n = 0;
  for (const set of SETS) {
    const folder = join(dir, set, label);
    if (!existsSync(folder)) continue;
    const files = readdirSync(folder);
    if (!onlyUnclear) {
      n += files.filter((f) => f.endsWith('.jpg')).length;
      rmSync(folder, { recursive: true, force: true });
      continue;
    }
    for (const f of files.filter((f) => f.endsWith('.unclear'))) {
      const jpg = join(folder, f.replace(/\.unclear$/, '.jpg'));
      if (existsSync(jpg)) {
        rmSync(jpg);
        n++;
      }
      rmSync(join(folder, f));
    }
  }
  return n;
}

/** How many photos of each label in each set, and how many teach photos are unclear. */
export function setCounts(dir: string): Record<VisionSetName | 'unclear', Record<string, number>> {
  const out = { teach: {}, test: {}, unclear: {} } as Record<VisionSetName | 'unclear', Record<string, number>>;
  for (const set of SETS) {
    let labels: string[];
    try {
      labels = readdirSync(join(dir, set));
    } catch {
      continue; // nothing taken yet
    }
    for (const l of labels) {
      const files = readdirSync(join(dir, set, l));
      out[set][l] = files.filter((f) => f.endsWith('.jpg')).length;
      if (set === 'teach') out.unclear[l] = files.filter((f) => f.endsWith('.unclear')).length;
    }
  }
  return out;
}
