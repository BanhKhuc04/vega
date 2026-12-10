import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const dir = new URL('../../.github/workflows/', import.meta.url);
const workflows = () => readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));

describe('GitHub workflows', () => {
  it('every workflow gives GITHUB_TOKEN read-only contents by default', () => {
    const files = workflows();
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(parse(readFileSync(new URL(f, dir), 'utf8')).permissions, f).toEqual({ contents: 'read' });
  });

  it('every step that installs with apt-get refreshes the package lists first (runner images can be stale)', () => {
    for (const f of workflows()) {
      const doc = parse(readFileSync(new URL(f, dir), 'utf8')) as { jobs: Record<string, { steps?: { run?: string }[] }> };
      for (const [job, j] of Object.entries(doc.jobs))
        for (const s of j.steps ?? []) {
          const lines = (s.run ?? '').split('\n').map((l) => l.trim());
          const i = lines.findIndex((l) => /\bapt-get install\b/.test(l));
          if (i >= 0) expect(lines.slice(0, i).some((l) => /\bapt-get update\b/.test(l)), `${f} ${job}: ${lines[i]}`).toBe(true);
        }
    }
  });
});
