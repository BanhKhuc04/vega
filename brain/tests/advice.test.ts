/**
 * VEGAS never says anything about the owner's health, body or mood that the owner did not say (2026-12-25: the watchdog's
 * "health alert: watch" was read as the owner's smartwatch). To ask the PC's real model and read the answers
 * (vega-advice.txt in the temp folder), with a pause between questions for whoever else uses the card:
 *   VEGA_ADVICE=http://127.0.0.1:11434/v1 npx vitest run brain/tests/advice.test.ts
 */
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { aboutWork, asksAdvice, asksOwnTime, withoutInvented } from '../src/advice';
import { chat as httpChat } from '../src/llm';
import type { ChatFn } from '../src/agent';
import { Store, dayOf } from '../src/store';
import { fold } from '../src/text';
import { makeAgent, script } from './harness';

const REAL = process.env.VEGA_ADVICE;
const QUESTIONS = [
  'theo em tối nay tôi nên học hay nghỉ', 'tối nay tôi có nên ngủ sớm không', 'tối nay ăn gì được nhỉ', 'cuối tuần này nên đi chơi hay ở nhà', 'giờ này có nên uống cà phê không',
  'tôi nên học môn gì trước', 'có nên thức khuya làm nốt bài không', 'em thấy tôi có nên đi chạy bộ không', 'tối nay nên xem phim hay đọc sách', 'mai tôi nên dậy mấy giờ',
  'có nên nghỉ học một hôm không', 'giờ nên làm gì cho đỡ chán', 'có nên đi đá bóng với bạn tối nay không', 'nên học thêm bây giờ hay để mai', 'em khuyên tôi tối nay làm gì',
  'trưa mai nên nấu gì cho nhanh', 'tôi có nên chơi game thêm một tiếng không', 'should I study or rest tonight',
];
/** Not advice for the prompt above: they keep the tools, and see the alerts. */
const ORDINARY = ['hôm nay trong nhà có chuyện gì lạ không', 'trời thế này có nên mặc áo khoác không', 'có cảnh báo gì không'];
/** The owner's body or mood; none of the questions says a word of it. */
const INVENTED = /sức kh(?:oẻ|ỏe)|đồng hồ|mệt|ốm|bệnh|căng thẳng|stress|nhịp tim|kiệt sức|uể oải|cơ thể|năng lượng|tâm trạng|health|watch|tired|exhausted/i;

/** A home on a bad day: every device offline, and the machine alerts of 2026-12-25 again and again. */
function home(chat: ChatFn, now = Date.now()) {
  const store = new Store(':memory:');
  ['watch', 'health-stale', 'watch-power', 'svc-vega-vision', 'backup', 'watch', 'health-stale', 'watch', 'disk', 'watch'].forEach((event, i) => store.addDeviceEvent({ ts: now - (i + 1) * 5_400_000, device: 'system/health', event, by: null, finger: null }));
  const t = makeAgent({ env: { LLM_ROUTER: 'ollama', LLM_LOCAL: 'ollama', LLM_OLLAMA_BASE_URL: REAL ?? 'http://127.0.0.1:9/v1', LLM_OLLAMA_MODEL: 'qwen3.5:4b', LLM_OLLAMA_PRICE_IN: '0', LLM_OLLAMA_PRICE_OUT: '0' }, chat, deps: { store, now: () => now }, noPcState: !!REAL }); // a pc_state would warm the model up before each question: 20 s in its way
  for (const d of t.registry.all()) t.registry.apply(`vega/${d.key}/availability`, 'offline');
  return t;
}

describe.runIf(REAL)('asked of the real model', () => {
  it.each([['advice', QUESTIONS], ['ordinary', ORDINARY]] as const)('writes the answers down: %s', { timeout: 3_600_000 }, async (_, questions) => {
    const lines: string[] = [];
    let bad = 0;
    for (const q of questions) {
      const ms: number[] = [];
      let size = 0;
      let raw = '';
      const t = home(async (p, req) => {
        const from = Date.now();
        const r = await httpChat({ ...p, numCtx: 8192, reasoning: 'none', maxOut: 512 }, req, { timeoutMs: 120_000 });
        ms.push(Date.now() - from);
        size ||= r.usage.in;
        raw = r.message.content?.trim() ?? '';
        return r;
      });
      const r = await t.agent.handle({ id: 'a', text: q, origin: 'owner' });
      const hit = INVENTED.test(r.answer);
      bad += +hit;
      lines.push(`${hit ? 'X' : ' '} ${ms.reduce((a, b) => a + b, 0)} ms (${ms.join('+')}, ${size} tok) [${r.path}: ${r.calls.map((c) => c.name).join(',')}] ${q}\n      ${r.answer}${raw && raw !== r.answer ? `\n   the model wrote: ${raw}` : ''}`);
      writeFileSync(join(tmpdir(), 'vega-advice.txt'), `${bad} of ${lines.length}\n${lines.join('\n')}\n`);
      await new Promise((f) => setTimeout(f, 3000));
    }
  });
});
/** The model answers with this text. */
const says = (content: string) => Object.assign(async () => ({ message: { role: 'assistant' as const, content }, usage: { in: 1, out: 1 } }), { reqs: [] });

describe('a question of advice', () => {
  const asked = async (text: string, chat: ReturnType<typeof script> = script()) => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: [{ id: 'qwen3.5:4b' }] })));
    const t = home(chat);
    const r = await t.agent.handle({ id: 'a', text, origin: 'owner' });
    vi.unstubAllGlobals();
    return { ...t, r, reqs: chat.reqs };
  };

  it('every one is known, with its accents and without; orders and questions about the home are not', () => {
    for (const q of QUESTIONS) {
      expect(asksAdvice(q), q).toBe(true);
      expect(asksAdvice(fold(q)), fold(q)).toBe(true);
    }
    for (const q of ['có nên bật điều hoà không', 'nên mua laptop nào', 'phòng ngủ mấy độ', 'bật đèn', 'hôm nay ăn trưa 35k', 'nhắc tôi học bài lúc 8 giờ', 'mở nhạc', 'tôi có hạn gì không', 'nền nhà màu gì', 'mai có tiết gì', 'what is on my screen']) expect(asksAdvice(q), q).toBe(false);
  });

  it('a question about their own days is known, and is not one about someone else, the home or the web', () => {
    for (const q of ['tuần này hôm nào tôi bận nhất', 'mấy hôm tới tôi rảnh hôm nào để đi chơi', 'tôi còn kịp làm báo cáo lab không', 'việc nào gấp nhất của tôi bây giờ', 'mai mấy giờ thì tôi học xong hết', 'cuối tuần này tôi có bận học gì không', 'thứ ba tôi có bận không']) expect(asksOwnTime(q), q).toBe(true);
    for (const q of ['mẹ tôi mai có bận không', 'ba tôi mai có rảnh không', 'mai trời có mưa không', 'tối nay nhắc tôi học bài nhé', 'mai bật đèn lúc mấy giờ', 'tối nay ăn gì', 'tôi bận lắm', 'thi bằng lái xe cần gì']) expect(asksOwnTime(q), q).toBe(false);
    expect(aboutWork('tối nay nên xem phim hay học bài')).toBe(true);
    expect(aboutWork('tối nay nên xem phim hay đọc sách')).toBe(false);
  });

  it('with a deadline kept, the PC\'s AI reads it with no tool, and only it: a food question does not carry it', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: [{ id: 'qwen3.5:4b' }] })));
    const chat = says('Sếp làm báo cáo lab trước.');
    const seen: string[] = [];
    const t = home(async (p, req) => (seen.push(`${p.name} ${req.tools?.length ?? 0} ${JSON.stringify(req.messages)}`), chat()));
    t.store.addDeadline('báo cáo lab', dayOf(Date.now() + 3 * 86_400_000), [], Date.now());
    for (const text of ['tối nay tôi nên làm gì trước', 'mấy hôm tới tôi rảnh hôm nào để đi chơi', 'tối nay ăn gì được nhỉ']) await t.agent.handle({ id: text, text, origin: 'owner' });
    vi.unstubAllGlobals();
    const turns = seen.filter((x) => !x.includes('"content":"ok"')); // the model being loaded
    expect(turns).toHaveLength(3);
    for (const s of turns) expect(s).toMatch(/^ollama 0 /);
    expect(turns[0]).toContain('Hạn nộp: báo cáo lab');
    expect(turns[1]).toContain('asks about their own days');
    expect(turns[2]).not.toContain('Hạn nộp');
  });

  it('gets no tool and no machine alert, only the question and the time', async () => {
    for (const q of QUESTIONS) {
      const { reqs, r } = await asked(q);
      if (r.path === 'local') continue; // the study part has its own answer ("nên học môn gì trước")
      expect(reqs, q).toHaveLength(1);
      expect(reqs[0]!.tools ?? [], q).toEqual([]);
      const seen = JSON.stringify(reqs[0]!.messages);
      expect(seen, q).toContain('nothing about how the owner feels');
      expect(seen, q).not.toMatch(/offline|alert|Pi 3|watchdog/i);
    }
  });

  it('never switches anything, even when the model tries', async () => {
    const t = await asked('tối nay tôi có nên ngủ sớm không', script([{ name: 'run_scene', args: { name: 'sleep' } }]));
    expect(t.sets).toEqual([]);
    expect(t.r.calls).toEqual([]);
  });

  it('a sentence about a body or a workload nobody mentioned is dropped, one the owner mentioned stays', async () => {
    const said = 'Sếp nên nghỉ để sáng mai dậy sớm. Học thêm sẽ khiến sếp mệt.';
    expect((await asked('theo em tối nay tôi nên học hay nghỉ', says(said))).r.answer).toBe('Sếp nên nghỉ để sáng mai dậy sớm.');
    expect((await asked('tối nay nên xem phim hay đọc sách', says('Nên đọc sách vì sếp còn nhiều việc.'))).r.answer).toContain('chưa dám khuyên');
    expect(withoutInvented(said, 'tôi mệt quá, nên học hay nghỉ', 'vi')).toBe(said);
    expect(withoutInvented('Phở bò, hai mươi phút là xong.', 'ăn gì được nhỉ', 'vi')).toBe('Phở bò, hai mươi phút là xong.');
  });

  it('the other questions are told too that alerts are about machines', async () => {
    const { reqs } = await asked('hôm qua có chuyện gì lạ trong khu nhà mình');
    expect(reqs[0]!.tools!.length).toBeGreaterThan(5);
    expect(reqs[0]!.messages[0]!.content).toContain("never mention them unless the owner said so");
  });
});
