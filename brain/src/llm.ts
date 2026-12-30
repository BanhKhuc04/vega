import type { Provider } from './config';
import { mockChat } from './mock';

/** OpenAI-compatible chat completion types (the subset VEGA uses). */
export interface ToolCallMsg {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}
/** A user message with a photo (M7): text and image parts, OpenAI style; the image is a `data:image/jpeg;base64,` URL. */
export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCallMsg[] }
  | { role: 'tool'; content: string; tool_call_id: string };
export interface ToolSpec {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}
export interface ChatRequest {
  messages: ChatMessage[];
  tools?: ToolSpec[];
  /** 0 unless said: a joke or a story varies, so the same one is not told every day. */
  temperature?: number;
}
export interface Usage {
  in: number;
  out: number;
}
export interface ChatResponse {
  message: Extract<ChatMessage, { role: 'assistant' }>;
  usage: Usage;
  /** How fast Ollama read the prompt, tokens a second: only for a text of some length (a short one is mostly the way there). */
  readPerS?: number;
}

/** `offline`: the provider could not be reached (no internet, DNS, timeout). `error`: it answered with an error. */
export class LlmUnavailable extends Error {
  constructor(
    readonly kind: 'offline' | 'error',
    message: string,
  ) {
    super(message);
  }
}

export const costUsd = (p: Provider, u: Usage): number => (u.in * p.priceIn + u.out * p.priceOut) / 1e6;

export interface ChatOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** The answer is not wanted any more: the request ends, and with it the model's writing. */
  signal?: AbortSignal;
  /** Gets the reply so far while it is being written (Ollama's `/api/chat` only; others give it whole at the end). */
  onText?: (soFar: string) => void;
}

/**
 * Is the PC model up (M15)? `GET /models` with a short timeout, at most one probe per `ttlMs`: the PC is off most of the
 * time, so an off PC costs one short wait a minute. Only ever asks, never wakes the PC.
 */
export class Reachability {
  private at = -Infinity;
  private last = Promise.resolve(false);
  /** The PC itself answered the last probe, whether or not its AI did. A PC that is off or asleep never does. */
  there = false;
  constructor(
    private readonly p: Provider,
    private readonly now: () => number,
    private readonly opts: { ttlMs?: number; timeoutMs?: number; fetchImpl?: typeof fetch } = {},
  ) {}

  up(): Promise<boolean> {
    if (this.now() - this.at < (this.opts.ttlMs ?? 60_000)) return this.last;
    this.at = this.now();
    const f = this.opts.fetchImpl ?? fetch;
    const headers = this.p.apiKey ? { authorization: `Bearer ${this.p.apiKey}` } : undefined;
    this.last = f(`${this.p.baseUrl}/models`, { headers, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 1500) }).then(
      (r) => (void r.body?.cancel().catch(() => {}), (this.there = true), r.ok),
      // refused, or closed by the gate with no Ollama behind it: somebody is there
      (e: { cause?: { code?: string } }) => ((this.there = /^(?:ECONNREFUSED|ECONNRESET|UND_ERR_SOCKET)$/.test(e?.cause?.code ?? '')), false),
    );
    return this.last;
  }

  /** Somebody saw it change: the next question probes again. */
  again(): void {
    this.at = -Infinity;
    this.there = false;
  }

  /** A call to it failed: off until the next probe. */
  down(): void {
    this.at = this.now();
    this.last = Promise.resolve(false);
    this.there = false;
  }
}

/** Request body for the OpenAI Responses API (`/responses`), built from the same chat messages and tools. */
function responsesBody(p: Provider, req: ChatRequest): Record<string, unknown> {
  const input = req.messages.flatMap((m): unknown[] => {
    if (m.role === 'system') return [];
    if (m.role === 'tool') return [{ type: 'function_call_output', call_id: m.tool_call_id, output: m.content }];
    if (m.role === 'assistant')
      return [...(m.content ? [{ role: 'assistant', content: m.content }] : []), ...(m.tool_calls ?? []).map((t) => ({ type: 'function_call', call_id: t.id, name: t.function.name, arguments: t.function.arguments }))];
    if (typeof m.content === 'string') return [{ role: 'user', content: m.content }];
    return [{ role: 'user', content: m.content.map((c) => (c.type === 'text' ? { type: 'input_text', text: c.text } : { type: 'input_image', image_url: c.image_url.url })) }];
  });
  const instructions = req.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  return {
    model: p.model,
    input,
    store: false,
    max_output_tokens: p.maxOut ?? 512,
    ...(instructions && { instructions }),
    ...(req.tools?.length && { tools: req.tools.map((t) => ({ type: 'function', ...t.function })), tool_choice: 'auto' }),
  };
}

/** Request body for Ollama's own `/api/chat` (`numCtx` set): images as bare base64, tool arguments as objects. */
function ollamaBody(p: Provider, req: ChatRequest): Record<string, unknown> {
  const names = new Map<string, string>();
  const args = (s: string): unknown => {
    try {
      return JSON.parse(s);
    } catch {
      return {};
    }
  };
  const messages = req.messages.map((m) => {
    if (m.role === 'assistant') {
      for (const t of m.tool_calls ?? []) names.set(t.id, t.function.name);
      return { role: 'assistant', content: m.content ?? '', ...(m.tool_calls?.length && { tool_calls: m.tool_calls.map((t) => ({ function: { name: t.function.name, arguments: args(t.function.arguments) } })) }) };
    }
    if (m.role === 'tool') return { role: 'tool', content: m.content, tool_name: names.get(m.tool_call_id) };
    if (m.role === 'user' && typeof m.content !== 'string')
      return { role: 'user', content: m.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n'), images: m.content.flatMap((c) => (c.type === 'image_url' ? [c.image_url.url.replace(/^data:[^,]*,/, '')] : [])) };
    return m;
  });
  return { model: p.model, messages, stream: false, ...(req.tools?.length && { tools: req.tools }), ...(p.reasoning && { think: p.reasoning !== 'none' }), options: { num_ctx: p.numCtx, temperature: req.temperature ?? 0, num_predict: p.maxOut ?? 512 } };
}
let ollamaSeq = 0;

type OllamaOut = { message?: { content?: string; tool_calls?: { function: { name: string; arguments: unknown } }[] }; prompt_eval_count?: number; prompt_eval_duration?: number; eval_count?: number; done?: boolean };

/** Ollama's stream, one JSON object a line, put together again as the one answer it makes; null when it broke off. */
async function streamed(body: ReadableStream<Uint8Array>, onText: (soFar: string) => void, name: string): Promise<OllamaOut | null> {
  const text = new TextDecoder();
  let rest = '';
  let content = '';
  let last: OllamaOut | null = null;
  const line = (s: string) => {
    if (!s.trim()) return;
    last = JSON.parse(s) as OllamaOut;
    if (last.message?.content) onText((content += last.message.content));
  };
  try {
    for await (const chunk of body) {
      const lines = (rest + text.decode(chunk, { stream: true })).split('\n');
      rest = lines.pop()!;
      lines.forEach(line);
    }
    line(rest);
  } catch (e) {
    throw new LlmUnavailable('offline', `${name}: ${(e as Error).name === 'TimeoutError' ? 'timeout' : 'the answer broke off'}`);
  }
  const o = last as OllamaOut | null;
  return o?.done && o.message ? { ...o, message: { ...o.message, content } } : null;
}

type ResponsesOut = {
  output?: ({ type: 'function_call'; call_id: string; name: string; arguments: string } | { type: 'message'; content?: { type: string; text?: string }[] } | { type: string })[];
  usage?: { input_tokens?: number; output_tokens?: number };
};

/** Takes the model off the PC's card, by the one route the Ollama gate lets through; the next question loads it anew. */
export async function unload(p: Provider): Promise<void> {
  await fetch(`${p.baseUrl.replace(/\/v1$/, '')}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(p.apiKey && { authorization: `Bearer ${p.apiKey}` }) },
    body: JSON.stringify({ model: p.model, messages: [], keep_alive: 0 }),
    signal: AbortSignal.timeout(20_000),
  });
}

/** One chat turn. Plain `fetch`, no SDK, Chat Completions, Responses API or Ollama's `/api/chat`. Never logs or returns the API key. */
export async function chat(p: Provider, req: ChatRequest, opts: ChatOptions = {}): Promise<ChatResponse> {
  if (p.baseUrl === 'mock://') return mockChat(req);
  const f = opts.fetchImpl ?? fetch;
  const responses = p.api === 'responses';
  const native = !!p.numCtx;
  let res: Response;
  try {
    res = await f(native ? `${p.baseUrl.replace(/\/v1$/, '')}/api/chat` : `${p.baseUrl}/${responses ? 'responses' : 'chat/completions'}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(p.apiKey && { authorization: `Bearer ${p.apiKey}` }) },
      body: JSON.stringify(
        native
          ? { ...ollamaBody(p, req), ...(opts.onText && { stream: true }) }
          : responses
          ? responsesBody(p, req)
          : { model: p.model, messages: req.messages, temperature: req.temperature ?? 0, max_tokens: p.maxOut ?? 512, ...(p.reasoning && { reasoning_effort: p.reasoning }), ...(req.tools?.length && { tools: req.tools, tool_choice: 'auto' }) },
      ),
      signal: AbortSignal.any([AbortSignal.timeout(opts.timeoutMs ?? 20_000), ...(opts.signal ? [opts.signal] : [])]),
    });
  } catch (e) {
    throw new LlmUnavailable('offline', `${p.name}: ${(e as Error).name === 'TimeoutError' ? 'timeout' : (e as Error).message}`);
  }
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).slice(0, 200);
    throw new LlmUnavailable('error', `${p.name}: HTTP ${res.status} ${body}`);
  }
  if (responses) {
    const r = (await res.json().catch(() => null)) as ResponsesOut | null;
    if (!r?.output) throw new LlmUnavailable('error', `${p.name}: response without output`);
    const calls: ToolCallMsg[] = [];
    let text = '';
    for (const o of r.output) {
      if (o.type === 'function_call' && 'call_id' in o) calls.push({ id: o.call_id, type: 'function', function: { name: o.name, arguments: o.arguments } });
      else if (o.type === 'message' && 'content' in o) text += (o.content ?? []).map((c) => c.text ?? '').join('');
    }
    return {
      message: { role: 'assistant', content: text || null, ...(calls.length && { tool_calls: calls }) },
      usage: { in: r.usage?.input_tokens ?? 0, out: r.usage?.output_tokens ?? 0 },
    };
  }
  if (native) {
    const o = opts.onText && res.body ? await streamed(res.body, opts.onText, p.name) : ((await res.json().catch(() => null)) as OllamaOut | null);
    if (!o?.message) throw new LlmUnavailable('error', `${p.name}: response without message`);
    // past the window Ollama drops the oldest text without an error: say so before it happens (review r2 R3)
    const tokensIn = o.prompt_eval_count ?? 0;
    if (tokensIn > 0.9 * p.numCtx!) console.warn(`${new Date().toISOString()} [brain] ${p.name}: the prompt is ${tokensIn} tokens, ${Math.round((100 * tokensIn) / p.numCtx!)}% of num_ctx ${p.numCtx} (raise LLM_${p.name.toUpperCase()}_NUM_CTX)`);
    const calls: ToolCallMsg[] = (o.message.tool_calls ?? []).map((t) => ({ id: `ollama_${++ollamaSeq}`, type: 'function', function: { name: t.function.name, arguments: JSON.stringify(t.function.arguments ?? {}) } }));
    return {
      message: { role: 'assistant', content: o.message.content || null, ...(calls.length && { tool_calls: calls }) },
      usage: { in: tokensIn, out: o.eval_count ?? 0 },
      // a picture is read by another part of the model, at another speed
      ...(tokensIn >= 200 && o.prompt_eval_duration && !req.messages.some((m) => Array.isArray(m.content)) && { readPerS: Math.round((tokensIn / o.prompt_eval_duration) * 1e9) }),
    };
  }
  const data = (await res.json().catch(() => null)) as {
    choices?: { message?: { content?: string | null; tool_calls?: ToolCallMsg[] } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  } | null;
  const m = data?.choices?.[0]?.message;
  if (!m) throw new LlmUnavailable('error', `${p.name}: response without choices[0].message`);
  return {
    message: { role: 'assistant', content: m.content ?? null, ...(m.tool_calls?.length && { tool_calls: m.tool_calls }) },
    usage: { in: data?.usage?.prompt_tokens ?? 0, out: data?.usage?.completion_tokens ?? 0 },
  };
}
