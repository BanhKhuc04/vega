import { describe, expect, it } from 'vitest';
import { pcSummary } from '@vega/contract';
import { Assistant } from '../src/assistant';
import type { AgentDeps } from '../src/agent';
import { Store } from '../src/store';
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
  function watched(disks: object[], store?: Store, start = Date.parse('2026-12-23T09:00:00+07:00')) {
    let t = start;
    const h = makeAgent({ deps: { now: () => t, ...(store && { store }) } });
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

  it('9c C5: a restart (a new brain on the same database) does not say it again that day; the next day it does', async () => {
    const store = new Store(':memory:');
    const t0 = Date.parse('2026-12-24T01:34:00+07:00');
    const first = watched([disk('C:', 500, 30)], store, t0);
    await first.agent.pcWatch.tick();
    expect(first.notes).toHaveLength(1);
    const again = watched([disk('C:', 500, 30)], store, t0 + 32 * 60_000); // 02:06, after a restart
    await again.agent.pcWatch.tick();
    expect(again.queries).toEqual(['disks']);
    expect(again.notes).toEqual([]);
    const tomorrow = watched([disk('C:', 500, 30)], store, Date.parse('2026-12-25T01:34:00+07:00'));
    await tomorrow.agent.pcWatch.tick();
    expect(tomorrow.notes).toHaveLength(1);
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

  it('no answer to disks waits 30 minutes too, not every tick', async () => {
    const h = watched([]);
    h.pcq.reply = () => null;
    await h.agent.pcWatch.tick();
    h.at(6000);
    await h.agent.pcWatch.tick();
    expect(h.queries).toEqual(['disks']);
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
    return { ...h, logs, minutes, at: (ms: number) => (t += ms) };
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
    for (let i = 0; i < 4 && !h.said.length; i++) await h.minutes(0.5); // the card lasts 30 s: "có" right after the nudge
    expect(h.said).toEqual(['Sếp đang ở Youtube hơn 20 phút rồi. Đóng cả chrome, mọi tab, không? Nói "có" để đóng.']);
    expect(h.agent.isPrivateAnswer(h.said[0]!)).toBe(true);
    const card = h.scenes.at(-1)!;
    expect(card.scene).toBe('alert');
    expect(JSON.stringify(card)).not.toMatch(/youtube|chrome|cats/i); // the scene is retained: neither the site nor the app
    // C3: a card as long as any (30 s), saying the whole browser closes
    expect(card).toMatchObject({ ttl: 30, data: { error: expect.stringContaining('Đóng cả trình duyệt (hay chương trình) đó trên máy tính, mọi tab?') } });
    expect(h.closed).toEqual([]);
    await h.agent.handle({ id: 'c1', text: 'có', origin: 'owner' });
    expect(h.closed).toEqual(['chrome']);
    await h.minutes(10);
    expect(h.said).toHaveLength(1); // once a stretch
    expect(h.logs.join('\n')).not.toMatch(/cats|youtube/i); // the title is never logged
  });

  it('C3: the close card lasts 30 s like any card: "có" a minute later closes nothing', async () => {
    const h = focused(() => yt);
    h.config.pcFocus = true;
    await h.minutes(19);
    for (let i = 0; i < 4 && !h.said.length; i++) await h.minutes(0.5);
    expect(h.said).toHaveLength(1);
    h.at(60_000);
    await h.agent.handle({ id: 'c3', text: 'có', origin: 'owner' });
    expect(h.closed).toEqual([]);
  });

  it('a card the owner is deciding on is not replaced: the nudge only speaks', async () => {
    const h = focused(() => yt);
    h.config.pcFocus = true;
    h.config.confirmTtlS = 120;
    await h.minutes(19);
    await h.agent.handle({ id: 'g1', text: 'tôi đi ngủ', origin: 'owner' });
    await h.minutes(1.5);
    expect(h.said.at(-1)).toBe('Sếp đang ở Youtube hơn 20 phút rồi. Quay lại việc nhé.');
    await h.agent.handle({ id: 'g2', text: 'có', origin: 'owner' });
    expect(h.closed).toEqual([]);
    expect(h.power).toEqual(['lock']);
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

describe('the day\'s journal (brief 0043 item 4)', () => {
  function journaled(win: () => Record<string, unknown> | null) {
    let t = new Date(2026, 11, 23, 8, 0).getTime(); // local 08:00: the journal speaks in the Pi's own time zone
    const h = makeAgent({ deps: { now: () => t } });
    h.pcq.reply = (what) => (what === 'disks' ? { ok: true, disks: [] } : what === 'window' ? win() : null);
    const minutes = async (n: number) => {
      for (let i = 0; i < n * 2; i++) {
        t += 30_000;
        await h.agent.pcWatch.tick();
      }
    };
    return { ...h, minutes, at: (ms: number) => (t += ms), now: () => t };
  }
  const ask = (h: ReturnType<typeof makeAgent>, text: string, extra = {}) => h.agent.handle({ id: `j${Math.random()}`, text, origin: 'owner', ...extra });

  it('off by default: nothing kept, and asking says how to turn it on', async () => {
    const h = journaled(() => ({ ok: true, window: { app: 'chrome', title: 'Bank statement' } }));
    await h.minutes(10);
    expect(h.store.pcJournal('2026-12-23')).toEqual([]);
    expect((await ask(h, 'hôm nay tôi làm gì')).answer).toContain('Nhật ký máy tính đang tắt');
  });

  it('on: one minute of the friendly app name, never the title; answered on the Pi, hidden, not over Telegram', async () => {
    let w = { app: 'Code.exe', title: 'secret-plan.md - Visual Studio Code' };
    const h = journaled(() => ({ ok: true, window: w }));
    h.config.pcJournal = true;
    await h.minutes(90);
    w = { app: 'chrome', title: 'Bank statement' };
    await h.minutes(30);
    const rows = h.store.pcJournal('2026-12-23');
    expect(rows.map((r) => [r.app, r.minutes])).toEqual([['VS Code', 90], ['Chrome', 30]]);
    expect(JSON.stringify(rows)).not.toMatch(/secret|Bank/);
    const r = await ask(h, 'hôm nay tôi làm gì');
    expect(r.answer).toBe('Hôm nay sếp dùng máy tính khoảng 2 giờ, từ 08:00 tới 09:59. Nhiều nhất: VS Code 1 giờ 30 phút, Chrome 30 phút.');
    expect(h.results.at(-1)).toMatchObject({ once: true });
    expect(h.agent.isPrivateAnswer(r.answer)).toBe(true);
    expect((await ask(h, 'what did I do today', { remote: true })).answer).toBe('This can only be done at home or on the admin page.');
  });

  it('C1: the journal\'s answer never stays in the conversation, so a later turn on the cloud never carries it', async () => {
    const sent: string[] = [];
    let t = new Date(2026, 11, 23, 8, 0).getTime();
    const h = makeAgent({ deps: { now: () => t }, chat: async (_p, req) => (sent.push(JSON.stringify(req.messages)), { message: { role: 'assistant', content: 'ừ' }, usage: { in: 1, out: 1 } }) });
    h.config.pcJournal = true;
    h.store.addPcMinute('Zalo', t);
    t += 60_000;
    expect((await ask(h, 'hôm nay tôi làm gì')).answer).toContain('Zalo');
    await ask(h, 'với cái nóng thế này mình có nên mặc áo khoác không');
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toContain('Zalo');
  });

  it('"xoá nhật ký" waits for Confirm; 7 days are kept', async () => {
    const h = journaled(() => null);
    const day = 86_400_000;
    for (let i = 9; i >= 0; i--) h.store.addPcMinute('Chrome', h.now() - i * day);
    expect(h.store.pcJournal('2026-12-16')).toEqual([]);
    expect(h.store.pcJournal('2026-12-17')).toHaveLength(1);
    expect((await ask(h, 'xoá nhật ký')).path).toBe('confirm');
    expect(h.store.pcJournal('2026-12-23')).toHaveLength(1);
    expect((await ask(h, 'có')).answer).toContain('Đã xoá hết nhật ký máy tính');
    expect(h.store.pcJournal('2026-12-23')).toEqual([]);
  });
});
