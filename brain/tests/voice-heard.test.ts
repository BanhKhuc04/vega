import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STUDY_NOW, loadCases, matches } from '../bench/bench';
import { makeAgent } from './harness';

// The ten things the owner says most, each two ways, written as speech to text writes them: "Đu nước", "ổ đĩa xế", "Hoi Vegas!"
// are what Whisper wrote (docs/stt-local.md, brain/tests/local.test.ts); the rest are other ways to say the same.
const cases = loadCases(fileURLToPath(new URL('../bench/cases-voice-heard.jsonl', import.meta.url)));
const pcq = { reply: () => ({ disks: [{ name: 'C:', free_gb: 12, total_gb: 200 }] }) };
async function say(text: string) {
  const t = makeAgent({ deps: { now: () => STUDY_NOW } });
  t.pcq.reply = pcq.reply;
  const r = await t.agent.handle({ id: 'v', text, origin: 'owner', via: 'voice' });
  return { ...r, llm: t.llm.calls };
}

describe('the ten things said most, as speech to text writes them: done with no AI', () => {
  it.each(cases.map((c) => [c.text, c.expect] as const))('%s', async (text, want) => {
    const r = await say(text);
    expect(r.llm).toBe(0);
    expect(matches([...want], r.calls.map((c) => ({ tool: c.name, args: c.args as Record<string, unknown> })))).toBe(true);
  });
  it('the kettle and "thôi" call nothing, so their answer is what counts', async () => {
    expect((await say('Đu nước cho tôi.')).answer).toContain('đun nước');
    expect((await say('Thôi được rồi.')).path).toBe('cancelled'); // it read the bedroom temperature
  });
  it('near misses keep their own meaning', async () => {
    expect((await say('Kiểm tra ổ đĩa ạ')).calls).toEqual([{ name: 'pc_query', args: { what: 'disks' } }]); // "ạ" is no drive A
    expect((await say('Thôi tắt đèn đi.')).calls).toEqual([{ name: 'set_device', args: { device: 'livingroom/light', on: false } }]);
    expect((await say('Lập kế hoạch học cho em trai.')).llm).toBeGreaterThan(0);
    expect((await say('Bật đèn nhỉ?')).llm).toBeGreaterThan(0); // asked back, never an order the router runs
  });
});
