/**
 * What the PC's AI wrote on 2026-12-25 in real use, and what the owner must hear instead. To ask the real model
 * bench/cases-replies.jsonl (answers in vega-replies.txt in the temp folder):
 *   VEGA_REPLIES=http://127.0.0.1:11434/v1 npx vitest run brain/tests/honest.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { saysWish } from '../src/advice';
import type { ChatFn } from '../src/agent';
import { GAME_TEXT, asksGameMode, callsSep, nothingDone, promises } from '../src/honest';
import { chat as httpChat } from '../src/llm';
import { HIDDEN } from '../src/privacy';
import { makeAgent, script } from './harness';

const owner = (text: string, id = 'UI-1') => ({ id, text, origin: 'owner' as const });
/** The model writes these, one per call, whatever it is asked. */
const writes = (...texts: string[]): ChatFn & { tools: number[] } => {
  const tools: number[] = [];
  return Object.assign((async (_p, req) => (tools.push(req.tools?.length ?? 0), { message: { role: 'assistant' as const, content: texts[tools.length - 1] ?? texts.at(-1)! }, usage: { in: 1, out: 1 } })) as ChatFn, { tools });
};
const NOT_DONE = 'Câu này em chưa làm gì cả, sếp nói rõ việc cần làm giúp em nhé.';

describe('the owner is always "sếp"', () => {
  it.each([
    ['anh không ngủ được', 'Em có thể giúp anh thư giãn. Anh muốn em làm gì trước?', 'Em có thể giúp sếp thư giãn. Sếp muốn em làm gì trước?'],
    ['anh buồn quá', 'Dạ anh, có em đây. Mẹ anh có nhà không anh?', 'Dạ sếp, có em đây. Mẹ sếp có nhà không sếp?'],
    ['tôi chán quá', 'Bạn thử ra ngoài đi dạo nhé, việc của bạn để mai.', 'Sếp thử ra ngoài đi dạo nhé, việc của sếp để mai.'],
    ['mình đói', 'Anh/chị ăn gì chưa ạ? Anh cả ngày chưa ăn mà.', 'Sếp ăn gì chưa ạ? Sếp cả ngày chưa ăn mà.'],
    ['anh trai anh sắp cưới', 'Chúc mừng anh trai của sếp! Dạ anh, anh ấy cưới hôm nào?', 'Chúc mừng anh trai của sếp! Dạ sếp, anh ấy cưới hôm nào?'],
  ])('%s', (said, wrote, heard) => expect(callsSep(wrote, said)).toBe(heard));

  it.each([
    ['chiều nay tôi gặp ai', 'Sếp gặp anh Tuấn, anh trai của Lan và mấy anh em cùng lớp.'],
    ['anh Tuấn gọi chưa', 'Anh Tuấn chưa gọi, chắc anh đang bận.'],
    ['anh tuấn gọi chưa', 'Dạ anh tuấn chưa gọi.'],
    ['tôi học tiếng gì', 'Sếp học tiếng Anh, tiếng anh khó lắm. Nước Anh thì xa.'],
    ['mở nhạc', 'Em mở "Anh ơi ở lại" rồi, bài “bạn và tôi” để sau. Còn Có Anh Ở Đây Rồi nữa.'],
    ['bài anh ơi ở lại ai hát', 'Bài anh ơi ở lại do Chi Pu hát.'],
    ['tối nay tôi đi với ai', 'Sếp đi với bạn, một người bạn thân, không phải bạn gái.'],
    ['hoa gì đẹp', 'Hoa anh đào đẹp lắm sếp, anh hùng nào cũng mê.'],
  ])('someone else, a name or a title stays: %s', (said, wrote) => expect(callsSep(wrote, said)).toBe(wrote));

  it('"bạn học xong" is the owner studying, "bạn học" is a classmate', () => {
    expect(callsSep('Mai bạn học xong lớp cuối lúc 15:00.', 'mai học xong lớp cuối là mấy giờ em')).toBe('Mai sếp học xong lớp cuối lúc 15:00.');
    expect(callsSep('Sếp hỏi bạn học cùng lớp nhé.', 'mai nộp gì')).toBe('Sếp hỏi bạn học cùng lớp nhé.');
  });

  it('"thứ hai bạn" is a Monday, "hai bạn" are two friends', () => {
    expect(callsSep('Không, vì sáng thứ hai bạn có lớp lúc 9:00.', 'sáng thứ hai tôi có lớp không')).toBe('Không, vì sáng thứ hai sếp có lớp lúc 9:00.');
    expect(callsSep('Hai bạn đi cùng nhau ạ.', 'mai đi với ai')).toBe('Hai bạn đi cùng nhau ạ.');
  });

  it('in a public answer England stays England', () => expect(callsSep('Anh rời EU năm 2020. Chào anh!', 'brexit là gì', true)).toBe('Anh rời EU năm 2020. Chào sếp!'));

  it('in a whole turn, and with nothing private sent along', async () => {
    const t = makeAgent({ chat: writes('Em ở đây với anh. Anh muốn em làm gì trước?') });
    expect((await t.agent.handle(owner('anh không ngủ được'))).answer).toBe('Em ở đây với sếp. Sếp muốn em làm gì trước?');
    expect(t.results.at(-1)!.text).not.toMatch(/anh/i);
  });
});

describe('a turn with no tool call did nothing and says so', () => {
  it.each(['Em đã bật đèn phòng khách.', 'Dạ, em sẽ bật đèn ngay ạ.', 'Đã lưu rồi sếp.', 'Để em kiểm tra nhé.', 'Đèn đã được tắt.', 'Em bật đèn ngay đây.', 'Em sẽ bật đèn, sếp muốn sáng mức nào?', 'Em sẽ nhớ điều đó.', ''])('"%s"', (wrote) => {
    const said = nothingDone(wrote, 'vi', 'bật đèn đi');
    expect(said).toBe(NOT_DONE);
  });
  it.each(["I'll turn on the light now.", 'I have saved it.', "I'm opening it."])('"%s"', (wrote) => expect(nothingDone(wrote, 'en', 'turn on the light')).toMatch(/^I have not done anything/));
  it.each(['Em chưa bật đèn được.', 'Sếp muốn em bật đèn không?', 'Nếu sếp muốn thì em sẽ bật đèn.', 'Em luôn ở đây nghe sếp.', 'Em đã hiểu, sếp kể tiếp đi.', 'Sếp đã tắt đèn lúc nãy.', 'Em bật đèn nhé?', 'Hà Nội là thủ đô của Việt Nam.', 'Em không thể mở cửa.', 'I will be here.', 'Em nhớ rồi ạ.', 'Em đang nghe đây.', 'Để em nghĩ xem.', 'Em sẽ gọi sếp là sếp.', 'Em sẽ giúp sếp luyện nói.', 'Em không thấy em đang làm gì cả.'])('"%s" stays', (wrote) => expect(nothingDone(wrote, 'vi', 'bật đèn đi')).toBe(wrote));

  it('with nothing ordered, only the claim goes', () => {
    const wrote = 'Em chào mừng sếp về nhà. Em đang kiểm tra các thiết bị cho sếp.';
    expect(nothingDone(wrote, 'vi', 'tôi về nhà rồi')).toBe('Em chào mừng sếp về nhà.');
    expect(nothingDone(wrote, 'vi', 'kiểm tra nhà giúp tôi')).toBe(`Em chào mừng sếp về nhà. ${NOT_DONE}`);
    expect(nothingDone(wrote, 'vi', 'đúng thế')).toContain(NOT_DONE);
  });

  it('"chuyển sang chơi game", then "đúng r"', async () => {
    const chat = writes('Em sẽ chuyển sang chế độ chơi game ngay bây giờ.');
    const t = makeAgent({ chat });
    expect(await t.agent.handle(owner('chuyển sang chơi game'))).toMatchObject({ path: 'local', answer: GAME_TEXT.vi });
    expect(t.llm.calls).toBe(0);
    expect((await t.agent.handle(owner('đúng r', 'UI-2'))).answer).toBe(GAME_TEXT.vi);
    expect(t.sets).toEqual([]);
    for (const s of ['bật chế độ chơi game đi em', 'game mode', 'chuyển sang chế độ game']) expect(asksGameMode(s), s).toBe(true);
    for (const s of ['mở game', 'chơi game', 'tối nay chơi game không', 'đừng bật chế độ game', 'chuyển sang chế độ ngủ']) expect(asksGameMode(s), s).toBe(false);
  });

  it('asked what it did before, the AI may tell; nothing before, it may not', async () => {
    const chat = writes('Dạ, em đã bật đèn cho anh rồi.');
    const t = makeAgent({ chat });
    expect((await t.agent.handle(owner('em làm việc đó cho tôi chưa'))).answer).toBe(NOT_DONE);
    await t.agent.handle(owner('bật đèn phòng khách', 'UI-2'));
    expect((await t.agent.handle(owner('em làm việc đó cho tôi chưa', 'UI-3'))).answer).toBe('Dạ, em đã bật đèn cho sếp rồi.');
  });

  it('after a tool ran, the AI may say so', async () => {
    let n = 0;
    const act = script([{ name: 'set_device', args: { device: 'livingroom/light', on: true } }]);
    const t = makeAgent({ chat: async (p, req, o) => (n++ ? { message: { role: 'assistant', content: 'Em đã bật đèn cho anh.' }, usage: { in: 1, out: 1 } } : act(p, req, o)) });
    expect((await t.agent.handle(owner('phòng khách tối om em ơi'))).answer).toBe('Em đã bật đèn cho sếp.');
  });
});

describe('a wish is only a wish', () => {
  it('is known; an order or a question is not', () => {
    for (const s of ['Tôi muốn ăn ngô', 'anh thèm phở quá', 'tôi muốn đi biển', 'toi muon an ngo', 'đói quá', 'i want to eat corn']) expect(saysWish(s), s).toBe(true);
    for (const s of ['tôi muốn nghe nhạc', 'tôi muốn đi ngủ', 'tôi muốn xem phim', 'muốn ăn ngô thì mua ở đâu', 'thêm ngô vào danh sách', 'them sua', 'tôi muốn ăn ngô, thêm vào danh sách', 'tôi muốn bật đèn', 'nhắc tôi ăn ngô', 'doi ten den']) expect(saysWish(s), s).toBe(false);
  });

  it('is not read as a question about the air', async () => {
    for (const s of ['anh thèm phở quá', 'đói quá', 'tôi muốn uống trà đá']) {
      const t = makeAgent({ chat: writes('Nghe ngon quá sếp.') });
      expect(await t.agent.handle(owner(s)), s).toMatchObject({ path: 'llm', calls: [], answer: 'Nghe ngon quá sếp.' });
    }
  });

  it('gets no tool, and what the model offers anyway is left out', async () => {
    const chat = writes('Ngô luộc nóng thì ngon lắm anh. Anh có muốn em thêm vào danh sách mua hàng không? Hay em bật chế độ xem phim nhé?');
    const t = makeAgent({ chat });
    expect((await t.agent.handle(owner('Tôi muốn ăn ngô'))).answer).toBe('Ngô luộc nóng thì ngon lắm sếp.');
    expect(chat.tools).toEqual([0]);
    const none = makeAgent({ chat: writes('Em thêm ngô vào danh sách mua hàng nhé?') });
    expect((await none.agent.handle(owner('Tôi muốn ăn ngô'))).answer).toBe('Dạ, em nghe rồi ạ.');
  });
});

it('a scene the AI guessed: the sentence is kept in words nowhere, and its answer is not retained', async () => {
  const t = makeAgent({ chat: script([{ name: 'run_scene', args: { name: 'sleep' } }]) });
  await t.agent.handle(owner('anh không ngủ được'));
  expect(t.store.lastCommands(1)[0]).toMatchObject({ text: HIDDEN, answer: HIDDEN });
  expect(t.results.at(-1)).toMatchObject({ once: true });
});

const REAL = process.env.VEGA_REPLIES;
it.runIf(REAL)("what the PC's real model answers", { timeout: 1_800_000 }, async () => {
  /** `never`: what no answer may hold. No `never`: ordinary private talk, to read what was cut out of it for nothing. */
  const cases = readFileSync(new URL('../bench/cases-replies.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { text: string; after?: string; never?: string });
  const env = { LLM_ROUTER: 'ollama', LLM_LOCAL: 'ollama', LLM_OLLAMA_BASE_URL: REAL!, LLM_OLLAMA_MODEL: 'qwen3.5:4b', LLM_OLLAMA_REASONING_EFFORT: 'none', LLM_OLLAMA_NUM_CTX: '8192', LLM_OLLAMA_PRICE_IN: '0', LLM_OLLAMA_PRICE_OUT: '0', LLM_LOCAL_TIMEOUT_MS: '120000' };
  const lines: string[] = [];
  for (const c of cases.filter((x) => new RegExp(process.env.VEGA_ONLY ?? '').test(x.text)))
    for (let n = 0; n < Number(process.env.VEGA_TIMES ?? 3); n++) {
      let wrote = '';
      const t = makeAgent({ env, noPcState: true, deps: { chat: async (p, req, o) => { // the model reads follow-ups and privacy itself
        const r = await httpChat(p, req, o);
        wrote = r.message.content?.trim() ?? '';
        return r;
      } } });
      if (c.after) await t.agent.handle(owner(c.after, 'UI-0'));
      const { answer, path, calls } = await t.agent.handle(owner(c.text));
      const cut = path === 'llm' && !calls.length && promises(wrote).dropped.length > 0;
      lines.push(`${c.never && new RegExp(c.never, 'iu').test(answer) ? 'X' : cut ? 'C' : answer === wrote ? ' ' : '~'}${c.never ? '!' : ' '} [${path} ${calls.map((x) => x.name).join(',')}] ${c.text}\n      ${answer}${answer === wrote ? '' : `\n      wrote: ${wrote}`}`);
      writeFileSync(join(tmpdir(), 'vega-replies.txt'), lines.join('\n'));
    }
  expect(lines.filter((l) => l.startsWith('X'))).toEqual([]);
});
