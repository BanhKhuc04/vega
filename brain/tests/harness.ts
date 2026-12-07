import { parseScene } from '@vega/contract';
import type { SceneMessage } from '@vega/contract';
import { Agent } from '../src/agent';
import type { AgentDeps, ChatFn } from '../src/agent';
import type { Bus } from '../src/bus';
import { loadConfig } from '../src/config';
import type { Config } from '../src/config';
import { chat } from '../src/llm';
import type { ChatRequest } from '../src/llm';
import { Store } from '../src/store';
import { simRegistry } from '../bench/registry';

/** A bus that records what the brain sends, after checking every scene against the contract like a display would. */
export function recordingBus() {
  const scenes: SceneMessage[] = [];
  const results: { id: string; text: string; speak?: string; sources?: { n: number; title: string; url: string }[] }[] = [];
  const sets: { device: string; on: boolean }[] = [];
  const sent: Record<string, unknown>[] = [];
  const usage: Parameters<Bus['usage']>[0][] = [];
  const ci: { repo: string; failed: number }[] = [];
  const said: string[] = [];
  const next: { title: string; detail?: string; at: number }[] = [];
  const camera: boolean[] = [];
  const presence: boolean[] = [];
  const ear: boolean[] = [];
  const power: string[] = [];
  const opened: Record<string, string>[] = [];
  const bus: Bus = {
    scene(s) {
      const r = parseScene({ v: 1, ...s });
      if (!r.ok) throw new Error(`invalid scene: ${r.error}`);
      scenes.push(r.scene);
    },
    result: (id, text, extra) => results.push({ id, text, ...extra }),
    setDevice: (room, id, on) => sets.push({ device: `${room}/${id}`, on }),
    send: (room, id, cmd) => sent.push({ device: `${room}/${id}`, ...cmd }),
    usage: (u) => usage.push(u),
    ci: (repo, failed) => ci.push({ repo, failed }),
    pi: () => {},
    announce: (text) => said.push(text),
    mood: () => {},
    nextEvent: (title, detail, at) => next.push({ title, ...(detail && { detail }), at }),
    camera: (present) => camera.push(present),
    presence: (home) => presence.push(home),
    ear: (events) => ear.push(events),
    pcPower: (action) => power.push(action),
    pcOpen: (what) => opened.push(what),
  };
  const thinks = () => scenes.filter((s): s is Extract<SceneMessage, { scene: 'think' }> => s.scene === 'think');
  return { bus, scenes, results, sets, sent, thinks, usage, ci, said, next, camera, presence, ear, power, opened };
}

export function makeAgent(opts: { env?: Record<string, string>; chat?: ChatFn; config?: Partial<Config>; temp?: number; deps?: Partial<AgentDeps> } = {}) {
  const rec = recordingBus();
  const registry = simRegistry({ ...(opts.temp !== undefined && { temp: opts.temp }) });
  const config = { ...loadConfig({ LLM_ROUTER: 'mock', ...opts.env }), ...opts.config };
  const llm = { calls: 0 };
  const spy: ChatFn = (p, req, o) => {
    llm.calls++;
    return (opts.chat ?? chat)(p, req, o);
  };
  const store = new Store(':memory:');
  const agent = new Agent({ bus: rec.bus, registry, config, store, chat: spy, ...opts.deps });
  return { agent, registry, config, llm, store, ...rec };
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
