import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { ChatRequest } from '../src/llm';
import { mockChat } from '../src/mock';

/**
 * A stand-in for Ollama's OpenAI-compatible API on the owner's PC (M15): `GET /v1/models` and `POST /v1/chat/completions`,
 * answered by the mock model, and Ollama's own `POST /api/chat` (`LLM_<N>_NUM_CTX`). `failChat` makes chat answer HTTP 500 (the model broke), `hang` holds every chat until `release()`; `close()` is the PC switched off.
 */
export async function fakeOllama() {
  const hits = { models: 0, chat: 0, native: 0, /** The caller hung up before the answer. */ gone: 0 };
  const held: (() => void)[] = [];
  const state = { failChat: false, hang: false, release: () => held.splice(0).forEach((f) => f()) };
  const last: { chat: unknown; native: unknown } = { chat: null, native: null };
  const server: Server = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET' && req.url === '/v1/models') {
        hits.models++;
        return void res.end(JSON.stringify({ object: 'list', data: [{ id: 'qwen3:4b-instruct-2507-q4_K_M', object: 'model' }] }));
      }
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        hits.chat++;
        res.on('close', () => !res.writableFinished && hits.gone++);
        last.chat = JSON.parse(b);
        if (state.failChat) return void ((res.statusCode = 500), res.end('{"error":{"message":"model runner has unexpectedly stopped"}}'));
        const r = mockChat(JSON.parse(b) as ChatRequest);
        const send = () => void res.end(JSON.stringify({ choices: [{ message: r.message }], usage: { prompt_tokens: r.usage.in, completion_tokens: r.usage.out } }));
        return void (state.hang ? held.push(send) : send()); // hang = loading or busy
      }
      if (req.method === 'POST' && req.url === '/api/chat') {
        hits.native++;
        last.native = JSON.parse(b);
        // the mock reads only text: a native request (object arguments, images) is close enough
        const r = mockChat(JSON.parse(b) as ChatRequest);
        const tool_calls = r.message.tool_calls?.map((t) => ({ function: { name: t.function.name, arguments: JSON.parse(t.function.arguments) as unknown } }));
        return void res.end(JSON.stringify({ message: { role: 'assistant', content: r.message.content ?? '', ...(tool_calls && { tool_calls }) }, done: true, prompt_eval_count: r.usage.in, eval_count: r.usage.out }));
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
  return {
    hits,
    last,
    state,
    env: { LLM_LOCAL: 'ollama', LLM_OLLAMA_BASE_URL: url, LLM_OLLAMA_MODEL: 'qwen3:4b-instruct-2507-q4_K_M', LLM_OLLAMA_PRICE_IN: '0', LLM_OLLAMA_PRICE_OUT: '0' },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
