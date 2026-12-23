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

describe('Focus watches the window (brief 0043 item 2)', () => {
  function focused(win: () => Record<string, unknown> | null) {
    let t = Date.parse('2026-12-23T09:00:00+07:00');
    const logs: string[] = [];
    const h = makeAgent({ deps: { now: () => t, log: (m: string) => logs.push(m) } });
    h.pcq.reply = (what) => (what === 'disks' ? { ok: true, disks: [] } : what === 'window' ? win() : null);
    const minutes = async (n: number) => {
      for (let i = 0; i < n * 2; i++) {
        t += 30_000;
        await h.agent.pcWatch.tick();
      }
    };
    return { ...h, logs, minutes };
  }
  const yt = { ok: true, window: { app: 'chrome', title: 'Funny cats - YouTube' } };

  it('off by default: the window is never asked', async () => {
    const h = focused(() => yt);
    await h.minutes(30);
    expect(h.queries.filter((q) => q === 'window')).toEqual([]);
  });

  it('on: every 60 s; after 20 minutes on YouTube one word, read by Piper only, and closing waits for "có"', async () => {
    const h = focused(() => yt);
    h.config.pcFocus = true;
    await h.minutes(19);
    expect(h.said).toEqual([]);
    expect(h.queries.filter((q) => q === 'window').length).toBeGreaterThanOrEqual(19);
    await h.minutes(2);
    expect(h.said).toEqual(['Bạn đang ở Youtube hơn 20 phút rồi. Đóng chrome không? Nói "có" để đóng.']);
    expect(h.agent.isPrivateAnswer(h.said[0]!)).toBe(true);
    const card = h.scenes.at(-1)!;
    expect(card.scene).toBe('alert');
    expect(JSON.stringify(card)).not.toMatch(/youtube|chrome|cats/i); // the scene is retained: neither the site nor the app
    expect(h.closed).toEqual([]);
    await h.agent.handle({ id: 'c1', text: 'có', origin: 'owner' });
    expect(h.closed).toEqual(['chrome']);
    await h.minutes(10);
    expect(h.said).toHaveLength(1); // once a stretch
    expect(h.logs.join('\n')).not.toMatch(/cats|youtube/i); // the title is never logged
  });

  it('work in between starts the count again; the screen locked (denied) too', async () => {
    let w: Record<string, unknown> | null = yt;
    const h = focused(() => w);
    h.config.pcFocus = true;
    await h.minutes(15);
    w = { ok: true, window: { app: 'Code', title: 'agent.ts - vega' } };
    await h.minutes(1);
    w = yt;
    await h.minutes(15);
    w = { ok: false, error: 'denied' };
    await h.minutes(1);
    w = yt;
    await h.minutes(15);
    expect(h.said).toEqual([]);
  });

  it('a list of the PC file; a timed Focus by voice turns it on too', async () => {
    const h = focused(() => ({ ok: true, window: { app: 'firefox', title: 'reddit: the front page' } }));
    (h.agent as unknown as { deps: AgentDeps }).deps.pc = { ...(await import('../src/routines')).parsePc('distractions: [Reddit]\ndistraction_min: 5\n') };
    (h.agent as unknown as { deps: AgentDeps }).deps.assistant = { focusing: true, notify: () => {} } as unknown as Assistant;
    await h.minutes(6);
    expect(h.said[0]).toContain('Reddit hơn 5 phút');
  });
});
