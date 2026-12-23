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
