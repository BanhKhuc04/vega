import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MqttClient } from 'mqtt';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SYSTEM_PC_POWER } from '@vega/contract';
import { Agent } from '../src/agent';
import type { ChatFn } from '../src/agent';
import { Assistant } from '../src/assistant';
import { mqttBus } from '../src/bus';
import { loadConfig } from '../src/config';
import { CiWatcher, GithubClient } from '../src/github';
import { GoogleApi, GoogleAuth } from '../src/google';
import type { ChatRequest } from '../src/llm';
import { Store } from '../src/store';
import { parseToolCall } from '../src/tools';
import { simRegistry } from '../bench/registry';
import { fakeGithub } from './fakegithub';
import { fakeGoogle } from './fakegoogle';
import { recordingBus } from './harness';

const at = (h: number, m = 0, d = 19) => new Date(2026, 10, d, h, m).getTime(); // Thursday 19 November 2026, local time
let seq = 0;
const owner = (text: string) => ({ id: `UI-${++seq}`, text, origin: 'owner' as const });

/** A model that calls the given tools, one list per turn, then answers "done"; it keeps every request it got. */
export function script(...turns: { name: string; args: Record<string, unknown> }[][]): ChatFn & { reqs: ChatRequest[] } {
  const reqs: ChatRequest[] = [];
  const fn: ChatFn = async (_p, req) => {
    reqs.push(req);
    const calls = turns[reqs.length - 1];
    if (!calls) return { message: { role: 'assistant', content: 'done' }, usage: { in: 1, out: 1 } };
    return { message: { role: 'assistant', content: null, tool_calls: calls.map((c, i) => ({ id: `t${reqs.length}-${i}`, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.args) } })) }, usage: { in: 1, out: 1 } };
  };
  return Object.assign(fn, { reqs });
}

describe('M14 · write actions, each held for the owner to confirm (fake Google, fake GitHub)', () => {
  let g: Awaited<ReturnType<typeof fakeGoogle>>;
  let gh: Awaited<ReturnType<typeof fakeGithub>>;
  let ci: CiWatcher;
  let tokenFile: string;
  beforeEach(async () => {
    g = await fakeGoogle();
    gh = await fakeGithub();
    tokenFile = join(mkdtempSync(join(tmpdir(), 'vega-w-')), 'google-token.json');
    writeFileSync(tokenFile, JSON.stringify({ refresh_token: g.refreshToken }));
    g.setEvents([
      { summary: 'Họp nhóm', start: new Date(at(9)).toISOString() },
      { summary: 'Nộp báo cáo', start: new Date(at(16, 30)).toISOString() },
    ]);
    ci = new CiWatcher(new GithubClient({ token: gh.token, apiUrl: gh.apiUrl }), { repos: ['me/vega'], onState() {} });
    gh.setRuns('me/vega', [{ id: 4, workflow_id: 1, name: 'CI', conclusion: 'failure' }]);
    await ci.pollOnce();
  });
  afterEach(async () => {
    await g.close();
    await gh.close();
  });

  function setup(chat?: ChatFn) {
    const rec = recordingBus();
    const config = { ...loadConfig({ LLM_ROUTER: 'mock', ...g.env(tokenFile) }), github: { token: gh.token, repos: ['me/vega'], apiUrl: gh.apiUrl, intervalMs: 60_000 } };
    const store = new Store(':memory:');
    const now = () => at(8);
    const assistant = new Assistant({ bus: rec.bus, registry: simRegistry(), store, config, google: new GoogleApi(new GoogleAuth(config.google!), config.google!), now });
    const agent = new Agent({ bus: rec.bus, registry: simRegistry(), config, store, assistant, ci, now, ...(chat && { chat }) });
    return { ...rec, agent };
  }
  const calendarWrites = () => g.seen.filter((s) => s.path.startsWith('/calendar') && s.method !== 'GET').map((s) => [s.method, s.path, JSON.parse(s.body ?? '{}')]);

  it('"Thêm lịch họp 3h chiều mai" → confirmation card → "có" → the event is on the calendar, no AI call', async () => {
    const a = setup();
    const out = await a.agent.handle(owner('Thêm lịch họp 3h chiều mai'));
    expect(out).toMatchObject({ path: 'confirm', llmCalls: 0, answer: 'Confirm: add "họp" to the calendar, Fri 20/11 15:00-16:00? Reply "yes" within 30 s.' });
    expect(a.scenes.at(-1)).toMatchObject({ scene: 'alert', data: { title: 'confirm action', confirm: true, error: 'Add "họp" to the calendar, Fri 20/11 15:00-16:00?' } });
    expect(calendarWrites()).toEqual([]);
    expect(await a.agent.handle(owner('có'))).toMatchObject({ path: 'confirmed', answer: 'Đã thêm lịch "họp" lúc 15:00 ngày mai.' });
    expect(calendarWrites()).toEqual([['POST', '/calendar/v3/calendars/primary/events', { summary: 'họp', start: { dateTime: new Date(at(15, 0, 20)).toISOString() }, end: { dateTime: new Date(at(16, 0, 20)).toISOString() } }]]);
    expect(g.events().at(-1)).toMatchObject({ summary: 'họp' });
  });

  it('through the AI: calendar_add waits for the card, and "không" writes nothing', async () => {
    const a = setup(script([{ name: 'calendar_add', args: { title: 'Họp với thầy', start: '2026-11-20T15:00', minutes: 30 } }]));
    const out = await a.agent.handle(owner('đặt giúp mình buổi gặp thầy chiều mai lúc 3 giờ, nửa tiếng'));
    expect(out).toMatchObject({ path: 'confirm', answer: 'Confirm: add "Họp với thầy" to the calendar, Fri 20/11 15:00-15:30? Reply "yes" within 30 s.' });
    expect(await a.agent.handle(owner('không'))).toMatchObject({ path: 'cancelled', answer: 'Cancelled.' });
    expect(calendarWrites()).toEqual([]);
  });

  it('calendar_move: the card names the event the brain found, its title never goes back to the model, "có" moves it', async () => {
    const chat = script([{ name: 'calendar_move', args: { query: 'họp nhóm', to: '2026-11-19T10:00' } }]);
    const a = setup(chat);
    const out = await a.agent.handle(owner('dời họp nhóm sang 10 giờ sáng nay'));
    expect(out).toMatchObject({ path: 'confirm', answer: 'Confirm: move "Họp nhóm" from Thu 19/11 09:00 to Thu 19/11 10:00? Reply "yes" within 30 s.' });
    expect(JSON.stringify(chat.reqs)).not.toContain('Họp nhóm');
    expect(await a.agent.handle(owner('có'))).toMatchObject({ path: 'confirmed', answer: 'Đã dời "Họp nhóm" sang 10:00.' });
    expect(calendarWrites()).toEqual([['PATCH', '/calendar/v3/calendars/primary/events/ev0', { start: { dateTime: new Date(at(10)).toISOString() }, end: { dateTime: new Date(at(11)).toISOString() } }]]);
  });

  it('nothing to move, or a time in the past: no card', async () => {
    const a = setup(script([{ name: 'calendar_move', args: { query: 'đá bóng', to: '2026-11-19T10:00' } }, { name: 'calendar_add', args: { title: 'x', start: '2026-11-19T07:00' } }]));
    const out = await a.agent.handle(owner('dời đá bóng sang 10 giờ'));
    expect(out.path).toBe('llm');
    expect(a.scenes.some((s) => s.scene === 'alert')).toBe(false);
  });

  it('a Google token from before M14 (read only): the answer says to sign in again', async () => {
    g.setReadonly(true);
    const a = setup();
    await a.agent.handle(owner('thêm lịch họp 3h chiều mai'));
    expect((await a.agent.handle(owner('có'))).answer).toBe('Google chưa cho sửa lịch: chạy lại npm run google-login và đồng ý quyền sửa lịch.');
  });

  it('ci_rerun: the brain picks the failed run, the card names it, "có" re-runs its failed jobs', async () => {
    const a = setup(script([{ name: 'ci_rerun', args: { repo: 'me/vega' } }]));
    const out = await a.agent.handle(owner('chạy lại build hỏng đi'));
    expect(out).toMatchObject({ path: 'confirm', answer: 'Confirm: re-run the failed jobs of me/vega · CI (abcdef4)? Reply "yes" within 30 s.' });
    expect(gh.seen.filter((s) => s.method === 'POST')).toEqual([]);
    expect(await a.agent.handle(owner('có'))).toMatchObject({ path: 'confirmed', answer: 'Re-running the failed jobs of me/vega · CI.' });
    expect(gh.seen.filter((s) => s.method === 'POST')).toMatchObject([{ path: '/repos/me/vega/actions/runs/4/rerun-failed-jobs', auth: `Bearer ${gh.token}` }]);
  });

  it('ci_rerun: the model names a declared repo at most, never a run; a read-only token gets a clear answer', async () => {
    const reg = simRegistry();
    expect(parseToolCall('ci_rerun', JSON.stringify({ repo: 'me/vega', run: { repo: 'evil/x', runId: 1 } }), reg, ['me/vega'])).toEqual({ ok: true, call: { name: 'ci_rerun', args: { repo: 'me/vega' } } });
    expect(parseToolCall('ci_rerun', '{"repo":"evil/x"}', reg, ['me/vega'])).toEqual({ ok: false, error: 'unknown repository' });
    await expect(ci.rerun({ ...ci.failingRun()!, repo: 'evil/x' })).rejects.toThrow(/not a watched repository/);
    const a = setup(script([{ name: 'ci_rerun', args: {} }]));
    await a.agent.handle(owner('chạy lại build hỏng đi'));
    gh.setStatus(403);
    expect((await a.agent.handle(owner('có'))).answer).toBe('GitHub refused the re-run: the token needs Actions: Read and write (docs/security.md).');
  });

  it('pc_power: nothing reaches the PC before "có", then one order', async () => {
    const a = setup(script([{ name: 'pc_power', args: { action: 'shutdown' } }]));
    expect(await a.agent.handle(owner('tắt máy tính'))).toMatchObject({ path: 'confirm', answer: 'Confirm: shut down the PC? Reply "yes" within 30 s.' });
    expect(a.power).toEqual([]);
    expect(await a.agent.handle(owner('có'))).toMatchObject({ path: 'confirmed', answer: 'Đã gửi lệnh tắt máy tính: máy tắt sau 60 giây (gõ shutdown /a trên PC để huỷ).' });
    expect(a.power).toEqual(['shutdown']);
  });

  it('the order goes out on vega/system/pc_power, not retained, in the contract shape', () => {
    const pubs: unknown[][] = [];
    const bus = mqttBus({ publish: (...args: unknown[]) => pubs.push(args) } as unknown as MqttClient, () => at(8));
    bus.pcPower('lock');
    expect(pubs).toEqual([[SYSTEM_PC_POWER, JSON.stringify({ v: 1, ts: new Date(at(8)).toISOString(), action: 'lock' })]]);
  });
});
