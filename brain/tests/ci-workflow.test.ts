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

  it('every e2e spec file runs in exactly one part, and each part keeps its own report', () => {
    const { e2e } = parse(readFileSync(new URL('ci.yml', dir), 'utf8')).jobs as { e2e: { strategy: { matrix: { include: { part: string; files: string }[] } }; steps: { with?: { name?: string } }[] } };
    const parts = e2e.strategy.matrix.include;
    const specs = readdirSync(new URL('../../dashboard/e2e/', import.meta.url)).filter((f) => f.endsWith('.spec.ts'));
    expect(specs.length).toBeGreaterThan(0);
    for (const f of [...specs, 'smoke2.spec.ts']) expect(parts.filter((p) => new RegExp(p.files).test(`/home/runner/dashboard/e2e/${f}`)), f).toHaveLength(1);
    expect(new Set(parts.map((p) => p.part)).size).toBe(parts.length);
    expect(e2e.steps.map((s) => s.with?.name).filter(Boolean)).toEqual(['e2e-report-${{ matrix.part }}']);
  });

  it('pushes to main run side by side only because every pushed image is tagged by its commit', () => {
    const doc = parse(readFileSync(new URL('ci.yml', dir), 'utf8')) as { concurrency: { group: string }; jobs: Record<string, { steps: { with?: { push?: unknown; tags?: string } }[] }> };
    expect(doc.concurrency.group).toContain('github.sha');
    const pushed = Object.values(doc.jobs).flatMap((j) => j.steps).filter((s) => s.with?.push);
    expect(pushed.map((s) => s.with!.tags)).toEqual(['${{ steps.name.outputs.ref }}:${{ github.sha }}']);
  });
});
