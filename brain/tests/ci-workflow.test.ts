import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const dir = new URL('../../.github/workflows/', import.meta.url);

describe('GitHub workflows', () => {
  it('every workflow gives GITHUB_TOKEN read-only contents by default', () => {
    const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(parse(readFileSync(new URL(f, dir), 'utf8')).permissions, f).toEqual({ contents: 'read' });
  });
});
