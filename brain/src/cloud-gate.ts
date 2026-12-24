/**
 * The owner's rule (CLAUDE.md, docs/security.md §10f): the owner's data (chat, memory, the home, the PC, the calendar, the
 * camera, the screen) never goes to a cloud AI, not even when the PC is off. Only public work (web search, news, general
 * knowledge) may. This is the one place that decides it: every AI call in the brain goes through `gate()`, and must say
 * what kind of data it carries. ESLint (`no-restricted-imports`) keeps the raw HTTP client in llm.ts out of every other
 * module, and brain/tests/cloud-gate.test.ts walks every call site, so a new path that skips the gate fails CI.
 */
import type { Provider } from './config';
import { LlmUnavailable, chat as httpChat } from './llm';
import type { ChatOptions, ChatRequest, ChatResponse } from './llm';

/** `public`: nothing of the owner's (a web question, the news). `private`: anything else; the safe default. */
export type DataKind = 'public' | 'private';

/** One chat turn as the transport does it (llm.ts, or a test's stand-in). */
export type ChatFn = (p: Provider, req: ChatRequest, opts?: ChatOptions) => Promise<ChatResponse>;
/** A chat turn that must say what it carries; refused when private data would reach a cloud provider. */
export type GatedChat = (p: Provider, req: ChatRequest, opts: ChatOptions | undefined, kind: DataKind) => Promise<ChatResponse>;

/** A model on the owner's own machines: this one (loopback) or a Tailscale address (100.64.0.0/10), i.e. the PC. */
const HOME_URL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})(:\d+)?(\/|$)/;

/**
 * Local = the in-process mock, or the provider named by LLM_LOCAL **and** reached at a home address. Both, so neither a
 * cloud provider named in LLM_LOCAL nor a localhost proxy to a cloud API (named anything else) counts as local.
 */
export function isLocal(p: Provider, localAi: string | null | undefined): boolean {
  return p.baseUrl === 'mock://' || (p.name === localAi && isHomeUrl(p.baseUrl));
}

/** On the owner's own machines. Speech to text must be (config.ts): the owner's voice is the owner's data. */
export function isHomeUrl(url: string): boolean {
  return HOME_URL.test(url);
}

export function cloudAllowed(kind: DataKind): boolean {
  return kind === 'public';
}

/** The AI was reached but gave no answer in time: "too slow", never "the PC is off" (llm.ts ends such a message in ": timeout"). */
export const timedOut = (e: unknown): boolean => e instanceof LlmUnavailable && e.message.endsWith(': timeout');

/** Private data was about to leave for a cloud AI: nothing was sent. */
export class CloudRefused extends Error {
  constructor(readonly provider: string) {
    super(`refused: private data to the cloud provider ${provider}`);
  }
}

/**
 * The only way to an AI: `transport` (llm.ts unless a test gives its own), optionally wrapped (aliases, M9), behind the
 * owner's rule. The check runs before anything is sent.
 */
export function gate(localAi: string | null | undefined, transport?: ChatFn, wrap: (c: ChatFn) => ChatFn = (c) => c): GatedChat {
  const send = wrap(transport ?? httpChat);
  return (p, req, opts, kind) => {
    if (!isLocal(p, localAi) && !cloudAllowed(kind)) return Promise.reject(new CloudRefused(p.name));
    return send(p, req, opts);
  };
}
