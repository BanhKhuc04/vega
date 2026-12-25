/** What comes from outside is pinned, may be used, and runs nothing unseen at install (docs/new-tech.md). */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n');
/** Every line of the files `which` matches, as "file: line"; a line ending in "\" is joined with the next. */
const lines = (which: RegExp) => files.filter((f) => which.test(f)).flatMap((f) => readFileSync(ROOT + f, 'utf8').replace(/\\\r?\n\s*/g, ' ').split(/\r?\n/).map((l) => `${f}: ${l.trim()}`));
const DOCKERFILE = /(?:^|\/)Dockerfile$/;

describe('what comes from outside', () => {
  it('GitHub actions are pinned to a full commit', () => {
    const uses = lines(/^\.github\/workflows\//).filter((l) => /: (?:- )?uses:/.test(l));
    expect(uses.length).toBeGreaterThan(10);
    expect(uses.filter((l) => !/@[0-9a-f]{40}(?: |$)/.test(l))).toEqual([]);
  });

  it('images are pinned to a digest', () => {
    const used = [...lines(DOCKERFILE).filter((l) => /: FROM /.test(l)), ...lines(/^infra\/(?!docker-compose\.dev).*\.ya?ml$/).filter((l) => /: image:/.test(l) && !/: image: vega-[\w-]+:local/.test(l))];
    expect(used.length).toBeGreaterThan(5);
    expect(used.filter((l) => !/@sha256:[0-9a-f]{64}/.test(l))).toEqual([]);
  });

  it('what a Dockerfile fetches has a version (pip) or a checksum (a file)', () => {
    const pip = lines(DOCKERFILE).filter((l) => l.includes('pip install'));
    expect(pip.length).toBeGreaterThan(2);
    expect(pip.filter((l) => l.split('pip install')[1]!.split('&&')[0]!.trim().split(/\s+/).some((w) => !w.startsWith('-') && !w.includes('==')))).toEqual([]);
    expect(lines(DOCKERFILE).filter((l) => /: ADD .*https?:/.test(l) && !/--checksum=sha256:/.test(l))).toEqual([]);
  });

  const packages = Object.entries((JSON.parse(readFileSync(`${ROOT}package-lock.json`, 'utf8')) as { packages: Record<string, { license?: string; link?: boolean; hasInstallScript?: boolean }> }).packages)
    .filter(([path, p]) => path.includes('node_modules/') && !p.link)
    .map(([path, p]) => ({ name: path.split('node_modules/').at(-1)!, ...p }));

  it('npm packages have a licence VEGAS can use', () => {
    const FINE = new Set(['MIT', 'Apache-2.0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'BlueOak-1.0.0', 'MPL-2.0', 'OFL-1.1']);
    const READ = new Set(['gsap']); // its own "no charge" licence, read: free for a site like this one
    expect(packages.length).toBeGreaterThan(200);
    expect(packages.filter((p) => !FINE.has(p.license ?? '') && !READ.has(p.name)).map((p) => `${p.name}: ${p.license ?? 'none given'}`)).toEqual([]);
  });

  it('only known npm packages run a script when they are installed', () => {
    expect([...new Set(packages.filter((p) => p.hasInstallScript).map((p) => p.name))].sort()).toEqual(['@astryxdesign/core', 'esbuild', 'fsevents']);
  });
});
