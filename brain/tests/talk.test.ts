/** Ordinary conversation with the PC's AI (talk.ts): what a follow-up means, what is only talk, and what stays at home. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { simRegistry } from '../bench/registry';
import type { ChatFn } from '../src/agent';
import { Assistant } from '../src/assistant';
import { loadConfig } from '../src/config';
import type { GoogleApi } from '../src/google';
import type { ChatRequest } from '../src/llm';
import { nothingDone } from '../src/honest';
import { Memory } from '../src/memory';
import { Store } from '../src/store';
import { lacksData, leans, needsTools, replaces, restated, soundsLike, withoutFalseMemories } from '../src/talk';
import { fakeOllama } from './fakeollama';
import { makeAgent, recordingBus } from './harness';

const owner = (text: string, id: string) => ({ id, text, origin: 'owner' as const });
const NOW = new Date('2026-12-24T19:00:00').getTime(); // a Thursday
const CLOUD = { LLM_ROUTER: 'cloud', LLM_CLOUD_BASE_URL: 'https://cloud.example.com/v1', LLM_CLOUD_MODEL: 'big', LLM_CLOUD_API_KEY: 'k', LLM_CLOUD_PRICE_IN: '0', LLM_CLOUD_PRICE_OUT: '0' };

let pc: Awaited<ReturnType<typeof fakeOllama>>;
beforeAll(async () => void (pc = await fakeOllama()));
afterAll(() => pc.close());

/** The PC's AI writes the `answers` in turn; `restate`: how it reads a follow-up. */
function home(restate: Record<string, string> = {}, answers: string[] = []) {
  const reqs: (ChatRequest & { who: string })[] = [];
  let call: { name: string; args: Record<string, unknown> } | null = null;
  const chat: ChatFn = (p, req) => {
    reqs.push({ ...req, who: p.name });
    if (call) {
      const { name, args } = call;
      call = null;
      return Promise.resolve({ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, usage: { in: 1, out: 1 } });
    }
    return Promise.resolve({ message: { role: 'assistant', content: answers.shift() ?? 'Dạ sếp.' }, usage: { in: 1, out: 1 } });
  };
  const env = { ...CLOUD, ...pc.env };
  const store = new Store(':memory:');
  const now = () => NOW;
  const assistant = new Assistant({ bus: recordingBus().bus, registry: simRegistry(), store, config: loadConfig(env), google: { auth: { dead: false } } as unknown as GoogleApi, now, later: () => {} });
  assistant.events = [{ id: 'e1', calendar: 'primary', title: 'Đá bóng', start: NOW + 3_600_000, end: NOW + 7_200_000, allDay: false, location: 'Sân Mỹ Đình' }];
  assistant.calendarAt = NOW;
  const logs: string[] = [];
  const t = makeAgent({ env, chat, restate: (s) => restate[s], deps: { now, store, assistant, memory: new Memory(store, now), log: (m) => logs.push(m) } });
  store.addClass({ weekday: 5, start: 420, end: 570, periods: '1-3', subject: 'Giải tích', room: 'D9-301' });
  store.addClass({ weekday: 1, start: 540, end: 660, periods: null, subject: 'Kỹ thuật điện tử', room: 'B1-204' });
  let n = 0;
  return { ...t, store, reqs, logs, answersCall: (c: { name: string; args: Record<string, unknown> }) => void (call = c), say: (text: string) => t.agent.handle(owner(text, `T-${++n}`)) };
}

describe('a short follow-up', () => {
  it('is said in full by the PC\'s AI, then read without it', async () => {
    const t = home({ 'thế còn thứ hai?': 'thứ hai học gì | DO' });
    await t.say('mai học gì');
    const out = await t.say('thế còn thứ hai?');
    expect(out).toMatchObject({ path: 'local', calls: [{ name: 'study', args: { do: 'class_list', when: '2026-12-28' } }] });
    expect(out.answer).toContain('Kỹ thuật điện tử');
    expect(t.reqs).toEqual([]);
  });

  it('that corrects a reminder replaces it', async () => {
    const t = home({ 'à nhầm, 15 phút cơ': 'hẹn giờ 15 phút | DO' });
    await t.say('hẹn giờ 10 phút');
    expect((await t.say('à nhầm, 15 phút cơ')).answer).toContain('Em bỏ lời nhắc cũ rồi');
    expect(t.store.pendingReminders().map((r) => r.at)).toEqual([NOW + 15 * 60_000]);
  });

  it('never switches or saves anything by what the AI wrote: that goes the ordinary way, with the tools', async () => {
    for (const full of ['bật đèn phòng khách', 'mở khoá cửa', 'ăn trưa 35k', 'hạn đồ án 15/1']) {
      const t = home({ 'thế còn cái kia': `${full} | DO` });
      await t.say('mai học gì');
      const out = await t.say('thế còn cái kia');
      expect(out.calls, full).toEqual([]);
      expect(t.reqs.at(-1)!.tools?.length, full).toBeGreaterThan(10);
      expect(t.reqs.at(-1)!.messages.at(-1)!.content, full).toBe(`(${full})`);
    }
  });

  it('written in full by the AI never switches, plays, buys, deletes, saves or closes by itself, even when the AI then calls the tool: a yes first', async () => {
    const orders: { name: string; args: Record<string, unknown> }[] = [
      { name: 'set_device', args: { device: 'livingroom/light', on: true } },
      { name: 'run_scene', args: { name: 'sleep' } },
      { name: 'cancel_reminder', args: { id: 1 } },
      { name: 'remember', args: { text: 'sếp thích trà' } },
      { name: 'play_music', args: { query: 'Lạc trôi' } },
      { name: 'open', args: { url: 'https://shopee.vn' } },
      { name: 'list_add', args: { list: 'shop', items: ['sữa'] } },
      { name: 'pc_close', args: { app: 'chrome' } },
    ];
    for (const call of orders) {
      const t = home({ 'thế còn cái kia': 'làm cái kia đi | DO' });
      await t.say('nhắc tôi 9 giờ tối gọi cho mẹ');
      t.answersCall(call);
      const out = await t.say('thế còn cái kia');
      expect(t.store.pendingReminders(), call.name).toHaveLength(1);
      expect([t.sets, t.opened, t.closed], call.name).toEqual([[], [], []]);
      expect(t.store.listItems('shop'), call.name).toEqual([]);
      expect(out.path, call.name).toBe('confirm');
    }
  });

  it('with the order in the owner\'s own words is done at once, and the yes does what was held', async () => {
    const light = { name: 'set_device', args: { device: 'livingroom/light', on: true } };
    const own = home({ 'bật lại đi nào': 'bật đèn phòng khách | DO' });
    await own.say('tắt đèn phòng khách');
    own.answersCall(light);
    await own.say('bật lại đi nào');
    expect(own.sets.at(-1)).toMatchObject({ on: true });
    const held = home({ 'thế còn cái kia': 'bật đèn phòng khách | DO' });
    await held.say('mai học gì');
    held.answersCall(light);
    await held.say('thế còn cái kia');
    expect(held.sets).toEqual([]);
    await held.say('có');
    expect(held.sets).toHaveLength(1);
  });

  // review of 352 by the security lead: the AI may repeat a private turn in its answer to a harmless sentence
  describe('an answer given with a private turn in front of the AI', () => {
    const said = 'Dạ, chuyện viêm gan lúc nãy thì sếp hỏi bác sĩ nhé.';
    const everywhere = (t: ReturnType<typeof home>) => JSON.stringify([t.store.lastCommands(20), t.logs, t.retained, t.results.filter((r) => !r.once)]);

    it.each(['cái đó có lây không?', 'vừa nãy tôi nói gì ấy nhỉ', 'buồn ngủ ghê'])('"%s": said, and kept nowhere', async (text) => {
      const t = home({}, ['Dạ, em nghe rồi ạ.', said, said]);
      await t.say('tôi bị viêm gan B');
      await t.say(text);
      expect(JSON.stringify(t.results.at(-1))).toContain('viêm gan');
      expect(everywhere(t)).not.toMatch(/viêm gan/);
      const { turns } = (t.agent as unknown as { convo: { turns: { home: boolean }[] } }).convo;
      expect(turns.map((x) => x.home)).toEqual([true, true]);
    });

    it('from Telegram: the AI sees nothing up to the last private turn, and a follow-up is not read with it', async () => {
      const t = home({ 'thế còn cái đó thì sao': 'viêm gan B có lây không | TALK' });
      await t.say('mấy giờ rồi');
      await t.say('tôi bị viêm gan B');
      const before = t.reqs.length;
      for (const [i, text] of ['cái đó có lây không?', 'vừa nãy tôi nói gì ấy nhỉ', 'thế còn cái đó thì sao'].entries()) await t.agent.handle({ ...owner(text, `TG-${i}`), remote: true });
      expect(t.reqs.length).toBeGreaterThan(before);
      expect(JSON.stringify(t.reqs.slice(before))).not.toMatch(/viêm gan|mấy giờ rồi/);
    });

    it('a reminder it wrote from one is set, its words kept only there', async () => {
      const t = home({ 'thế 9 giờ thì sao': 'nhắc tôi uống thuốc viêm gan lúc 21 giờ | DO' });
      await t.say('tôi bị viêm gan B');
      await t.say('mai học gì');
      await t.say('thế 9 giờ thì sao');
      expect(t.store.pendingReminders()).toHaveLength(1);
      expect(everywhere(t)).not.toMatch(/viêm gan/);
    });

    it('a private sentence itself: its answer is not left with the broker either', async () => {
      const t = home({}, [said]);
      await t.say('tôi bị viêm gan B');
      expect(t.results.at(-1)).toMatchObject({ text: said, once: true });
      expect(everywhere(t)).not.toMatch(/viêm gan/);
    });
  });

  // no word list knows these: that the PC's AI got them unasked is what makes them private
  describe('what is only told to the PC\'s AI', () => {
    const said = 'Dạ, chuyện kỷ luật lúc nãy thì sếp cứ bình tĩnh nhé.';
    const everywhere = (t: ReturnType<typeof home>) => JSON.stringify([t.store.lastCommands(20), t.logs, t.retained, t.results.filter((r) => !r.once)]);

    it.each(['trường vừa kỷ luật tôi', 'my school told me about kỷ luật today'])('"%s": answered, and kept nowhere', async (text) => {
      const t = home({}, [said, said]);
      expect((await t.say(text)).answer).toContain('kỷ luật');
      await t.say('buồn ngủ ghê');
      expect(everywhere(t)).not.toMatch(/kỷ luật/);
      expect(t.store.lastCommands(1)[0]).toMatchObject({ text: '(riêng tư)', answer: '(riêng tư)' });
    });

    it('is not kept either when the PC\'s AI is off, and the owner still sees why there is no answer', async () => {
      const t = home();
      t.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
      expect((await t.say('trường vừa kỷ luật tôi')).path).toBe('no_llm');
      expect(everywhere(t)).not.toMatch(/kỷ luật/);
      expect(t.store.lastCommands(1)[0]!.answer).toContain('Máy tính đang tắt');
    });

    it('from Telegram: said at home it is not seen there; said there, the talk goes on there and is not kept', async () => {
      const t = home();
      let n = 0;
      const far = (text: string) => t.agent.handle({ ...owner(text, `TG-${++n}`), remote: true });
      await t.say('trường vừa kỷ luật tôi');
      await far('vừa nãy tôi nói gì ấy nhỉ');
      expect(JSON.stringify(t.reqs.at(-1))).not.toMatch(/kỷ luật/);
      await far('tôi đang phân vân giữa phở và bún');
      await far('vậy nên chọn cái nào');
      expect(JSON.stringify(t.reqs.at(-1))).toMatch(/phở và bún/);
      await far('còn gì nữa không');
      expect(JSON.stringify(t.reqs.at(-1))).toMatch(/phở và bún/);
      expect(everywhere(t)).not.toMatch(/kỷ luật|phở và bún/);
      // a word the list knows still ends it there, as before
      await far('tôi bị viêm gan B');
      await far('còn gì nữa không');
      expect(JSON.stringify(t.reqs.at(-1))).not.toMatch(/viêm gan|phở và bún/);
    });

    it('an order and a public question are kept in words as before', async () => {
      const t = home();
      await t.say('thủ đô của Pháp là gì');
      await t.say('bật đèn phòng khách');
      const fresh = home();
      fresh.answersCall({ name: 'get_sensor', args: { metric: 'temp', room: 'balcony' } });
      await fresh.say('có nên phơi đồ ngoài đèn ban công lúc này không');
      expect([...t.store.lastCommands(5), ...fresh.store.lastCommands(5)].map((r) => r.text)).not.toContain('(riêng tư)');
    });
  });

  it('asked again as it was when the AI is slow or writes something else', async () => {
    const t = home({ 'thế còn thứ hai?': 'Sếp học Kỹ thuật điện tử.' });
    await t.say('mai học gì');
    expect(await t.say('thế còn thứ hai?')).toMatchObject({ path: 'llm' });
    expect(t.reqs[0]!.messages.at(-1)!.content).toBe('thế còn thứ hai?');
  });

  it('to a public question: the cloud gets the owner\'s own words, not the full sentence and nothing said before', async () => {
    const t = home({ 'thế còn thủ đô của Pháp là gì': 'thủ đô nơi Hùng ở là gì | DO' });
    await t.say('mai học gì');
    await t.say('thế còn thủ đô của Pháp là gì');
    const asked = t.reqs.filter((r) => r.who === 'cloud');
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(asked)).not.toMatch(/Hùng|Giải tích|mai học gì/);
  });

  it('a public question right after private turns goes to the cloud alone: no turn of the conversation with it, private or not', async () => {
    const t = home({}, ['Sếp nghỉ sớm nhé.', 'Em hiểu mà.', 'Paris ạ.']);
    const convo = t.agent as unknown as { convo: { turns: { user: string; home: boolean }[] } };
    await t.say('em gái tôi bị ốm');
    await t.say('mai học gì');
    await t.say('ăn trưa 35k');
    await t.say('tôi mới cãi nhau với Hùng');
    expect(convo.convo.turns.length).toBeGreaterThanOrEqual(4);
    expect(convo.convo.turns.some((x) => x.home)).toBe(true);
    await t.say('thủ đô của Pháp là gì');
    const asked = t.reqs.filter((r) => r.who === 'cloud');
    expect(asked).toHaveLength(1);
    expect(asked[0]!.messages.filter((m) => m.role !== 'system').map((m) => m.content)).toEqual(['thủ đô của Pháp là gì']);
    for (const x of convo.convo.turns.slice(0, -1)) expect(JSON.stringify(asked)).not.toContain(x.user);
    expect(JSON.stringify(asked)).not.toMatch(/ốm|Hùng|Giải tích|35/);
  });
});

it('after outside content only the owner\'s question stays, and what follows it is looked up again', async () => {
  const t = home({ 'ở đâu thế': 'trận đó ở đâu | TALK' });
  const chat = t.agent as unknown as { convo: { turns: { user: string; answer: string; home: boolean }[] } };
  t.answersCall({ name: 'calendar_list', args: { day: 'today' } });
  await t.say('tối nay có lịch gì không');
  expect(chat.convo.turns).toMatchObject([{ user: 'tối nay có lịch gì không', home: true }]);
  expect(JSON.stringify(chat.convo.turns)).not.toContain('Sân');
  await t.say('ở đâu thế');
  expect(t.reqs.at(-1)!.messages.at(-1)!.content).toBe('(tối nay có lịch gì không: ở đâu thế)');
  expect(t.reqs.at(-1)!.tools?.length).toBeGreaterThan(10);
});

describe('ordinary talk', () => {
  it('has no tools in front of the PC\'s AI, and never goes to the cloud', async () => {
    const t = home();
    await t.say('hôm nay anh mệt quá');
    expect(t.reqs).toHaveLength(1);
    expect(t.reqs[0]!.who).toBe('ollama');
    expect(t.reqs[0]!.tools ?? []).toEqual([]);
    expect(t.reqs[0]).not.toHaveProperty('temperature');
    await t.say('kể chuyện vui đi');
    expect(t.reqs[1]).toMatchObject({ temperature: 0.6 });
  });

  it('what the owner said before is there, private or not, more than 6 turns back; a password is not', async () => {
    const t = home();
    await t.say('em gái tôi thích vẽ');
    await t.say('mật khẩu wifi là hoaanhdao2026');
    for (let i = 0; i < 8; i++) await t.say('buồn ngủ ghê');
    const seen = JSON.stringify(t.reqs.at(-1)!.messages);
    expect(seen).toContain('em gái tôi thích vẽ');
    expect(seen).not.toContain('hoaanhdao');
  });

  it('an answer with a reading nobody gave is thrown away: the same sentence again, with the tools', async () => {
    const t = home({ 'chỗ đó sao rồi': 'chỗ đó sao rồi | TALK' }, ['Ban công khoảng 25°C đấy sếp.', 'Dạ em chưa rõ ạ.']);
    expect((await t.say('chỗ đó sao rồi')).answer).not.toContain('25');
    expect(t.reqs[1]!.tools?.length).toBeGreaterThan(10);
  });

  it('"quên hết đi" also ends the conversation it remembers', async () => {
    const t = home();
    await t.say('em gái tôi thích vẽ');
    await t.say('quên hết những gì em nhớ về tôi đi');
    await t.say('có');
    await t.say('buồn ngủ ghê');
    expect(JSON.stringify(t.reqs.at(-1)!.messages)).not.toContain('em gái');
  });
});

it('words misheard for one that sounds the same, only where the other makes no sense', () => {
  for (const [a, b] of [['mai học dì', 'mai học gì'], ['mấy dờ rồi', 'mấy giờ rồi'], ['thời tiếc hôm nay', 'thời tiết hôm nay'], ['kẻ chuyện vui đi', 'kể chuyện vui đi'], ['chuyện khắc đi', 'chuyện khác đi']] as const) expect(soundsLike(a)).toBe(b);
  for (const same of ['dì tôi học lớp mấy', 'tiếc quá', 'thứ hay ho', 'kẻ trộm vào nhà', 'mai có mua không']) expect(soundsLike(same)).toBe(same);
  expect(soundsLike('mai có mua không', 'thời tiết hôm nay')).toBe('mai có mưa không');
});

it('reads a sentence without the AI', () => {
  for (const s of ['bật đèn', 'phòng ngủ mấy độ', 'mai có mưa không', 'giá vàng hôm nay', 'ổ nào sắp đầy', 'nhắc tôi uống nước']) expect(needsTools(s), s).toBe(true);
  for (const s of ['hôm nay anh mệt quá', 'kể chuyện vui đi', 'nhắc lại câu vừa rồi đi', 'thêm tí hài hước']) expect(needsTools(s), s).toBe(false);
  expect([leans('thế còn mai?'), leans('em thấy học lập trình có tương lai không')]).toEqual([true, false]);
  expect([replaces('à nhầm, 15 phút cơ'), replaces('thế còn mai')]).toEqual([true, false]);
  expect(restated('thứ hai học gì | DO\nabc')).toEqual({ full: 'thứ hai học gì', talk: false });
  expect(restated('Thứ hai học Toán.')).toBeNull();
  expect([lacksData('Ngoài đó 25°C.', 'phòng ngủ 27'), lacksData('Phòng ngủ 27 độ.', 'phòng ngủ 27'), lacksData('Ăn phở đi sếp.', '')]).toEqual([true, false, false]);
  expect(withoutFalseMemories('Chúc sếp vui. Em nhớ là sếp thích phim hành động.', 'tối nay đi xem phim')).toBe('Chúc sếp vui.');
  expect(withoutFalseMemories('Em nhớ sếp thích cà phê sữa ít đường.', 'tôi thích uống cà phê sữa ít đường')).toContain('cà phê');
});

it('"làm sao để…" is a question: its tips are not taken for a promise', () => {
  const tips = 'Để dậy sớm hơn, sếp nên ngủ trước 23 giờ nhé. Tắt đèn ngủ đi. Em sẽ bật báo thức.';
  expect(nothingDone(tips, 'vi', 'làm sao để tôi dậy sớm hơn')).not.toContain('chưa làm gì cả');
  expect(nothingDone('Em đã bật đèn rồi ạ.', 'vi', 'bật đèn giúp tôi với')).toContain('chưa làm gì cả');
});
