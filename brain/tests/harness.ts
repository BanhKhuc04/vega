import { parseScene } from '@vega/contract';
import type { PanelPart, PcPanelBody, SceneMessage } from '@vega/contract';
import { Agent } from '../src/agent';
import type { AgentDeps, ChatFn } from '../src/agent';
import type { Bus } from '../src/bus';
import { loadConfig } from '../src/config';
import type { Config } from '../src/config';
import { chat } from '../src/llm';
import type { ChatRequest } from '../src/llm';
import { Store } from '../src/store';
import type { Weather } from '../src/weather';
import { simRegistry } from '../bench/registry';
import { RESTATE_PROMPT } from '../src/talk';
import { HARM_PROMPT, JUDGE_PROMPT, MUSIC_PROMPT } from '../src/wall';

/** A bus that records what the brain sends, after checking every scene against the contract like a display would. */
export function recordingBus() {
  const scenes: SceneMessage[] = [];
  const results: { id: string; text: string; speak?: string; show?: { n: number; say: string }[]; sources?: { n: number; title: string; url: string; image?: string }[]; once?: boolean; ignored?: boolean }[] = [];
  /** The scenes the broker keeps. */
  const retained: SceneMessage[] = [];
  const sets: { device: string; on: boolean }[] = [];
  const sent: Record<string, unknown>[] = [];
  const usage: Parameters<Bus['usage']>[0][] = [];
  const ci: { repo: string; failed: number }[] = [];
  const said: string[] = [];
  const skies: Weather[] = [];
  const next: { title: string; detail?: string; at: number }[] = [];
  const camera: boolean[] = [];
  const presence: boolean[] = [];
  const ear: boolean[] = [];
  const power: string[] = [];
  const opened: Record<string, string>[] = [];
  const openIds: string[] = [];
  const queries: string[] = [];
  const closed: string[] = [];
  const volumes: Record<string, unknown>[] = [];
  const draws: { id: string; shapes: unknown[] }[] = [];
  const panels: { id: string; panel: PcPanelBody; parts?: PanelPart[] }[] = [];
  const summaries: Record<string, unknown>[] = [];
  const bus: Bus = {
    scene(s, once) {
      const r = parseScene({ v: 1, ...s });
      if (!r.ok) throw new Error(`invalid scene: ${r.error}`);
      scenes.push(r.scene);
      if (!once) retained.push(r.scene);
    },
    result: (id, text, extra) => results.push({ id, text, ...extra }),
    setDevice: (room, id, on) => sets.push({ device: `${room}/${id}`, on }),
    send: (room, id, cmd) => sent.push({ device: `${room}/${id}`, ...cmd }),
    usage: (u) => usage.push(u),
    ci: (repo, failed) => ci.push({ repo, failed }),
    pi: () => {},
    announce: (text) => said.push(text),
    mood: () => {},
    health: () => {},
    weather: (w) => skies.push(w),
    nextEvent: (title, detail, at) => next.push({ title, ...(detail && { detail }), at }),
    camera: (present) => camera.push(present),
    presence: (home) => presence.push(home),
    ear: (events) => ear.push(events),
    pcPower: (action) => power.push(action),
    pcOpen: (what, id) => (opened.push(what), id && openIds.push(id)),
    pcQuery: (what) => queries.push(what),
    pcClose: (app) => closed.push(app),
    pcVolume: (set) => volumes.push(set),
    pcSummary: (s) => summaries.push(s),
    pcDraw: (id, shapes) => draws.push({ id, shapes }),
    pcPanel: (id, panel, parts) => panels.push({ id, panel, ...(parts && { parts }) }),
  };
  const thinks = () => scenes.filter((s): s is Extract<SceneMessage, { scene: 'think' }> => s.scene === 'think');
  return { bus, scenes, retained, results, sets, sent, thinks, usage, ci, said, next, skies, camera, presence, ear, power, opened, openIds, queries, closed, volumes, summaries, draws, panels };
}

export function makeAgent(opts: { env?: Record<string, string>; chat?: ChatFn; config?: Partial<Config>; temp?: number; deps?: Partial<AgentDeps>; noPcState?: boolean; restate?: (text: string) => string | undefined; judge?: (text: string, provider: string) => string | Promise<string>; danger?: (text: string) => string | Promise<string>; music?: (text: string) => string | Promise<string> } = {}) {
  const rec = recordingBus();
  const registry = simRegistry({ ...(opts.temp !== undefined && { temp: opts.temp }) });
  const config = { ...loadConfig({ LLM_ROUTER: 'mock', ...opts.env }), ...opts.config };
  const llm = { calls: 0 };
  /** The sentences the PC's AI was asked about (wall.ts); `judge` answers, "PUBLIC" unless a test says otherwise. */
  const judged: string[] = [];
  const spy: ChatFn = async (p, req, o) => {
    if (req.messages[0]?.content === HARM_PROMPT) return { message: { role: 'assistant', content: await (opts.danger?.(String(req.messages[1]!.content)) ?? 'NO') }, usage: { in: 1, out: 1 } };
    // talk.ts: every sentence is an order unless a test says how it reads
    if (req.messages[0]?.content === RESTATE_PROMPT) {
      const text = String(req.messages.at(-1)!.content).split('Last: ').at(-1)!;
      return { message: { role: 'assistant', content: opts.restate?.(text) ?? `${text} | DO` }, usage: { in: 1, out: 1 } };
    }
    if (req.messages[0]?.content === MUSIC_PROMPT) return { message: { role: 'assistant', content: await (opts.music?.(String(req.messages[1]!.content)) ?? 'SONG') }, usage: { in: 1, out: 1 } };
    if (req.messages[0]?.content === JUDGE_PROMPT) {
      const text = String(req.messages[1]!.content);
      judged.push(text);
      return { message: { role: 'assistant', content: await (opts.judge?.(text, p.name) ?? 'PUBLIC') }, usage: { in: 1, out: 1 } };
    }
    llm.calls++;
    return (opts.chat ?? chat)(p, req, o);
  };
  const store = opts.deps?.store ?? new Store(':memory:');
  const agent = new Agent({ bus: rec.bus, registry, config, store, chat: spy, ...opts.deps });
  /** What pc-agent answers to an open order (brief 0031): opened by default; null = the PC does not answer. */
  const pc: { reply: (what: Record<string, string>) => { ok: boolean; error?: string } | null } = { reply: () => ({ ok: true }) };
  const pcOpen = rec.bus.pcOpen;
  rec.bus.pcOpen = (what, id) => {
    pcOpen(what, id);
    const r = pc.reply(what);
    if (r && id) queueMicrotask(() => agent.pcOpenResult(JSON.stringify({ v: 1, ts: new Date().toISOString(), id, ...r })));
  };
  /** What pc-agent answers to a question (brief 0040): the payload's fields after {v, ts, id}; null = no answer. */
  const pcq: { reply: (what: string) => Record<string, unknown> | null } = { reply: () => null };
  const pcQuery = rec.bus.pcQuery;
  rec.bus.pcQuery = (what, id) => {
    pcQuery(what, id);
    const r = pcq.reply(what);
    if (r) queueMicrotask(() => agent.pcQueryResult(JSON.stringify({ v: 1, ts: new Date().toISOString(), id, ...r })));
  };
  /** What pc-agent answers to pc_close and pc_volume (v24): ok by default; null = no answer. */
  const pcw: { close: (app: string) => Record<string, unknown> | null; volume: (set: Record<string, unknown>) => Record<string, unknown> | null } = { close: () => ({ ok: true }), volume: () => ({ ok: true }) };
  const { pcClose, pcVolume } = rec.bus;
  rec.bus.pcClose = (app, id) => {
    pcClose(app, id);
    const r = pcw.close(app);
    if (r) queueMicrotask(() => agent.pcCloseResult(JSON.stringify({ v: 1, ts: new Date().toISOString(), id, ...r })));
  };
  rec.bus.pcVolume = (set, id) => {
    pcVolume(set, id);
    const r = pcw.volume(set);
    if (r) queueMicrotask(() => agent.pcVolumeResult(JSON.stringify({ v: 1, ts: new Date().toISOString(), id, ...r })));
  };
  // pc-agent runs (v24 pc_state), unless a test says it went off, or is older than v24 (`noPcState`)
  if (!opts.noPcState) agent.pcStateMsg(JSON.stringify({ v: 1, online: true, ts: new Date().toISOString(), agent: 'test', contract: 24, host: 'TEST-PC' }), true);
  return { judged, agent, registry, config, llm, store, pc, pcq, pcw, ...rec };
}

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
