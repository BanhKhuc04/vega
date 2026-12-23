import { describe, expect, it } from 'vitest';
import { pcSummary } from '@vega/contract';
import { Assistant } from '../src/assistant';
import type { AgentDeps } from '../src/agent';
import { makeAgent } from './harness';

const off = JSON.stringify({ v: 1, online: false });

describe('pc_summary (v25, brief 0043)', () => {
  it('says online and the host, only when it changed; offline drops the host; never a title or an app', () => {
    const { agent, summaries } = makeAgent();
    expect(summaries).toEqual([{ online: true, host: 'TEST-PC' }]);
    agent.pcWatch.tick();
    expect(summaries).toHaveLength(1); // nothing changed
    agent.pcStateMsg(off);
    expect(summaries.at(-1)).toEqual({ online: false });
    agent.pcWatch.republish();
    expect(summaries).toHaveLength(3);
    for (const s of summaries) expect(pcSummary.safeParse({ v: 1, ts: new Date().toISOString(), ...s }).success).toBe(true);
  });

  it('shows Focus when it starts', async () => {
    const t = makeAgent();
    const { agent, summaries } = t;
    (agent as unknown as { deps: AgentDeps }).deps.assistant = new Assistant({ bus: t.bus, registry: t.registry, store: t.store, config: t.config, later: () => {} });
    await agent.handle({ id: 'f1', text: 'bật chế độ tập trung', origin: 'owner' });
    expect(summaries.at(-1)).toEqual({ online: true, host: 'TEST-PC', focus: true });
  });
});

describe('the disks, watched (brief 0043 item 3)', () => {
  const disk = (drive: string, total: number, free: number, kind = 'fixed') => ({ drive, label: '', kind, total_gb: total, free_gb: free });
  function watched(disks: object[]) {
    let t = Date.parse('2026-12-23T09:00:00+07:00');
    const h = makeAgent({ deps: { now: () => t } });
    const notes: string[] = [];
    (h.agent as unknown as { deps: AgentDeps }).deps.assistant = { notify: (_s: unknown, _l: string, speech: string) => notes.push(speech), focusing: false } as unknown as Assistant;
    h.pcq.reply = (what) => (what === 'disks' ? { ok: true, disks } : null);
    return { ...h, notes, at: (ms: number) => (t += ms) };
  }

  it('a fixed drive past 90 % is said once a day, with how to see what fills it; the fullest drive goes in the summary', async () => {
    const h = watched([disk('C:', 500, 30), disk('D:', 1000, 400), disk('E:', 64, 1, 'removable')]);
    await h.agent.pcWatch.tick();
    expect(h.queries).toEqual(['disks']);
    expect(h.notes).toEqual(['Ổ C đã dùng 94% (còn 30 GB). Nói "thư mục nào nặng nhất" để xem; VEGAS không xoá gì.']);
    expect(h.summaries.at(-1)).toEqual({ online: true, host: 'TEST-PC', disk: { drive: 'C:', freeGb: 30, usedPct: 94 } });
    await h.agent.pcWatch.tick();
    expect(h.queries).toHaveLength(1); // every 30 minutes
    h.at(31 * 60_000);
    await h.agent.pcWatch.tick();
    expect(h.queries).toHaveLength(2);
    expect(h.notes).toHaveLength(1); // once a day per drive
    h.at(24 * 3600_000);
    await h.agent.pcWatch.tick();
    expect(h.notes).toHaveLength(2);
  });

  it('the threshold is a setting; the PC off asks nothing and drops the disk from the summary', async () => {
    const h = watched([disk('C:', 100, 15)]);
    h.config.diskAlertPct = 80;
    await h.agent.pcWatch.tick();
    expect(h.notes).toHaveLength(1);
    h.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    h.at(60 * 60_000);
    await h.agent.pcWatch.tick();
    expect(h.queries).toHaveLength(1);
    expect(h.summaries.at(-1)).toEqual({ online: false });
  });

  it('85 % says nothing at the default threshold', async () => {
    const h = watched([disk('C:', 100, 15)]);
    await h.agent.pcWatch.tick();
    expect(h.notes).toEqual([]);
  });
});
