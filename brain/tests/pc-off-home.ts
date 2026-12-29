import { Assistant } from '../src/assistant';
import type { GoogleApi } from '../src/google';
import { LlmUnavailable } from '../src/llm';
import { Memory } from '../src/memory';
import { makeAgent } from './harness';

// Tuesday 29 Dec 2026, 15:00, the PC off: what the owner says from the phone is answered on the Pi, with no AI at all
const NOW = new Date(2026, 11, 29, 15).getTime();

export function home() {
  const now = () => NOW;
  const t = makeAgent({ noPcState: true, config: { lang: 'vi', ratePerMin: 1000 }, chat: (p) => Promise.reject(new LlmUnavailable('offline', p.name)), deps: { now, atHome: () => false } });
  const { deps } = t.agent as unknown as { deps: Record<string, unknown> };
  const hours = Array.from({ length: 48 }, (_, i) => ({ at: NOW + i * 3_600_000, pct: i === 4 ? 60 : 10 }));
  const a: Assistant = new Assistant({ bus: t.bus, registry: t.registry, store: t.store, config: t.config, google: { auth: { dead: false } } as unknown as GoogleApi, weather: async () => a.weather!, now, later: () => {} });
  a.weather = { tempC: 19, minC: 16, maxC: 22, rainPct: 60, rain12hPct: 60, hours, code: 3 };
  a.calendarAt = a.weatherAt = a.mailAt = NOW + 864e5;
  t.store.setSetting('rain.forecast', { at: NOW, hours }, NOW);
  Object.assign(deps, { assistant: a, memory: new Memory(t.store, now) });
  return { ...t, say: async (text: string) => (await t.agent.handle({ id: 'UI-1', text, origin: 'owner' })).answer };
}
