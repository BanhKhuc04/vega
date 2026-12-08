import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SYSTEM_OPS } from '@vega/contract';
import { Ops } from '../src/ops';

const sent: [string, string][] = [];
const ops = () => new Ops({ publish: (t, m) => void sent.push([t, m]), now: () => Date.parse('2026-12-08T10:00:00Z'), log: () => {} });

describe('Ops (brief 0034 O1–O3)', () => {
  it('writes exactly the line infra/pi/ops.sh accepts', async () => {
    const o = ops();
    void o.restart('vega-vision', 50);
    const [topic, line] = sent.at(-1)!;
    expect(topic).toBe(SYSTEM_OPS);
    // the same pattern ops.sh matches (bash ERE, read from the script so the two cannot drift apart)
    const sh = readFileSync(fileURLToPath(new URL('../../infra/pi/ops.sh', import.meta.url)), 'utf8');
    const re = new RegExp(/re='([^']+)'/.exec(sh)![1]!);
    expect(line).toMatch(re);
    expect(re.exec(line)![4]).toBe('vega-vision');
  });

  it('waits for the answer with its id; nothing in time is null; the state says whether ops.sh runs', async () => {
    const o = ops();
    expect(o.ready).toBe(false);
    o.onState('{"v":1,"online":true,"services":["vega-ui"]}');
    expect(o.ready).toBe(true);
    const p = o.restart('vega-ui', 1000);
    const id = (JSON.parse(sent.at(-1)![1]) as { id: string }).id;
    o.onResult(JSON.stringify({ v: 1, ts: '2026-12-08T10:00:05Z', id: 'other', ok: false, error: 'failed' }));
    o.onResult(JSON.stringify({ v: 1, ts: '2026-12-08T10:00:05Z', id, ok: true }));
    expect(await p).toMatchObject({ id, ok: true });
    expect(await o.restart('vega-ui', 20)).toBeNull();
    o.onState('{"v":1,"online":false}');
    expect(o.ready).toBe(false);
    o.onState('not json');
    expect(o.ready).toBe(false);
  });
});
