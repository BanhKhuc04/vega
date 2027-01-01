/** Ordinary conversation with the PC's AI (talk.ts): what a follow-up means, what is only talk, and what stays at home. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { simRegistry } from '../bench/registry';
import type { ChatFn } from '../src/agent';
import { Assistant } from '../src/assistant';
import { loadConfig } from '../src/config';
import type { GoogleApi } from '../src/google';
import type { ChatRequest } from '../src/llm';
import { nothingDone } from '../src/honest';
import { routeIntent } from '../src/intent';
import { Memory } from '../src/memory';
import { Store } from '../src/store';
import { parseStudy } from '../src/study';
import { cannotDo, cutOff, lacksData, leans, lyrical, needsTools, ownFact, replaces, restated, soundsLike, withoutFalseMemories } from '../src/talk';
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
  const t = home({ 'có đông không thế': 'trận đó có đông không | TALK' });
  const chat = t.agent as unknown as { convo: { turns: { user: string; answer: string; home: boolean }[] } };
  await t.say('tối nay có lịch gì không');
  expect(chat.convo.turns).toMatchObject([{ user: 'tối nay có lịch gì không', home: true }]);
  expect(JSON.stringify(chat.convo.turns)).not.toContain('Sân');
  await t.say('có đông không thế');
  expect(t.reqs.at(-1)!.messages.at(-1)!.content).toBe('(tối nay có lịch gì không: có đông không thế)');
  expect(t.reqs.at(-1)!.tools?.length).toBeGreaterThan(10);
});

describe('an order that stopped before its point, and what VEGAS has no way to do', () => {
  it('asks for the rest', () => {
    for (const t of ['mở cho tôi bài', 'phát bài', 'Mở bài hát.']) expect(cutOff(t), t).toBe('Bài gì ạ, sếp?');
    for (const t of ['nhắc tôi lúc', 'hẹn giờ vào lúc']) expect(cutOff(t), t).toBe('Lúc nào ạ, sếp?');
    for (const t of ['tìm cho tôi cái', 'ghi vào danh sách là', 'đặt tên là']) expect(cutOff(t), t).toMatch(/chưa nghe hết/);
    for (const t of ['mở bài Chạy ngay đi', 'tắt đèn', 'bật lên', 'tắt nó đi', 'mở lịch', 'nhắc tôi 3 giờ gọi mẹ', 'bật đèn phòng khách', 'thế thì sao', 'đi về', 'mở nhạc', 'dừng bài này lại', 'mở cửa', 'mở phòng ngủ giúp cái']) expect(cutOff(t), t).toBeNull();
  });

  it('takes the next words as the rest, not a new order, a no, or words of a minute later', async () => {
    const ask = async (second: string, later = 0) => {
      let now = NOW;
      const { chat, reqs } = { reqs: [] as string[], chat: ((_p, req) => (reqs.push(String(req.messages.at(-1)!.content)), Promise.resolve({ message: { role: 'assistant', content: 'Dạ sếp.' }, usage: { in: 1, out: 1 } }))) as ChatFn };
      const { agent } = makeAgent({ chat, env: { ...CLOUD, ...pc.env }, deps: { now: () => now } });
      expect((await agent.handle(owner('mở cho tôi bài', 'h1'))).answer).toBe('Bài gì ạ, sếp?');
      expect(reqs).toEqual([]);
      now += later;
      await agent.handle(owner(second, 'h2'));
      return reqs.join('\n');
    };
    expect(await ask('Chạy ngay đi')).toContain('mở cho tôi bài Chạy ngay đi');
    for (const [second, later] of [['tắt đèn đi', 0], ['thôi khỏi', 0], ['Chạy ngay đi', 61_000]] as const) expect(await ask(second, later), second).not.toContain('mở cho tôi bài ' + second);
  });

  it('says plainly what it cannot do', () => {
    for (const t of ['đặt cho tôi một cốc trà sữa', 'gọi điện cho mẹ đi', 'gọi cho Minh', 'gửi tin nhắn zalo cho Minh bảo tối nay đi ăn', 'nhắn tin cho Lan là tôi về muộn', 'em ơi gọi taxi cho tôi', 'nấu cơm hộ tôi', 'quét nhà đi em']) expect(cannotDo(t), t).toMatch(/chưa .*được/);
    for (const t of ['nhắc tôi gọi điện cho mẹ', 'gọi tôi dậy lúc 6 giờ', 'đặt báo thức 6 giờ', 'đặt lịch họp với Minh', 'thêm cà phê vào danh sách mua', 'nhắn tôi lúc 3 giờ', 'cách pha cà phê', 'bật nhạc quán cà phê', 'nấu phở thế nào cho ngon nhé', 'rửa bát xong rồi nhé', 'đun nước đi']) expect(cannotDo(t), t).toBeNull();
  });

  it('a fridge is not the weather, and "vê gát" is its name', async () => {
    expect(routeIntent('tủ lạnh còn gì ăn không', simRegistry(), { defaultRoom: 'bedroom' })).toBeNull();
    const { agent } = home();
    expect((await agent.handle(owner('vê gát ơi mấy dờ rồi', 'v1'))).path).toBe('local');
    expect((await agent.handle(owner('ngày kia trời thế nào', 'v2'))).answer).toMatch(/chỉ có dự báo/);
  });

  it('numbers said as words are numbers', async () => {
    const { agent, reqs } = home();
    for (const [text, at] of [
      ['nhắc tôi mười phút nữa kiểm tra nồi cơm', '19:10'],
      ['nhắc tôi ba phút nữa', 'việc gì'],
      ['nhắc tôi chín giờ rưỡi tối gọi mẹ', '21:30'],
      ['báo thức sáu giờ sáng mai', '6:00'],
    ] as const) expect((await agent.handle(owner(text, text))).answer, text).toContain(at);
    expect(reqs).toEqual([]);
  });

  it('"ở đâu" right after the calendar reads the calendar again; later it is a question of its own', async () => {
    const { agent, reqs } = home();
    await agent.handle(owner('hôm nay có lịch gì', 'k1'));
    for (const t of ['mấy giờ bắt đầu', 'thế ở đâu vậy?']) expect(await agent.handle(owner(t, t))).toMatchObject({ path: 'local', answer: 'Hôm nay: 20:00 Đá bóng ở Sân Mỹ Đình.' });
    await agent.handle(owner('cảm ơn em', 'k2'));
    const n = reqs.length;
    await agent.handle(owner('ở đâu', 'k3'));
    expect(reqs.length).toBeGreaterThan(n);
  });

  it('an hour in a story is part of the story', async () => {
    const { agent, reqs } = home({}, ['Có con mèo cứ 5 giờ sáng là gọi cả nhà dậy.', 'không dùng']);
    expect((await agent.handle(owner('kể chuyện con mèo nhà hàng xóm đi', 's1'))).answer).toContain('5 giờ sáng');
    expect(reqs).toHaveLength(1);
  });

  it('what the owner never told it is not made up; what they told is asked of the AI', async () => {
    for (const t of ['tôi để chìa khoá ở đâu', 'mình cất hộ chiếu chỗ nào nhỉ', 'sinh nhật mẹ tôi là ngày nào', 'số điện thoại của mẹ tôi là bao nhiêu']) {
      const { agent, reqs } = home();
      expect((await agent.handle(owner(t, t))).answer, t).toMatch(/chưa nói với em/);
      expect(reqs, t).toEqual([]);
    }
    const { agent, reqs } = home();
    await agent.handle(owner('tôi vừa để chìa khoá trong ngăn kéo', 'w1'));
    const n = reqs.length;
    await agent.handle(owner('tôi để chìa khoá ở đâu', 'w2'));
    expect(reqs.length).toBeGreaterThan(n);
    for (const t of ['quán ăn ngon ở đâu', 'tên bài hát này là gì', 'tôi nên đặt bàn làm việc ở đâu', 'tôi tên gì', 'thủ đô của Úc ở đâu']) expect(ownFact(t), t).toBeNull();
  });

  it('the sun is not the bedroom, a grade is no deadline, and the timetable answers what is asked of it', async () => {
    for (const t of ['mặt trời cách trái đất bao xa', 'mặt trăng có lạnh như trái đất không']) expect(JSON.stringify(routeIntent(t, simRegistry(), { defaultRoom: 'bedroom' }) ?? ''), t).not.toContain(t.includes('lạnh') ? 'humidity' : 'get_sensor');
    expect(routeIntent('phòng ngủ có mát không', simRegistry(), { defaultRoom: 'bedroom' })).toMatchObject([{ name: 'get_sensor' }]);
    const { agent, reqs } = home();
    for (const t of ['ngày mai tôi học mấy môn', 'môn đầu tiên mấy giờ', 'học ở phòng nào']) expect((await agent.handle(owner(t, t))).answer, t).toMatch(/7:00.*D9-301/);
    expect(reqs).toEqual([]);
    expect((await agent.handle(owner('điểm thi toán của tôi được mấy', 'g1'))).calls).toEqual([]);
    expect(nothingDone('Em kiểm tra lịch ngày hôm qua cho sếp.', 'vi', 'hôm trước tôi hẹn ai đi cà phê ấy nhỉ')).not.toContain('kiểm tra');
  });

  it('money that is nobody\'s spending', () => {
    for (const t of ['nước Nhật dùng tiền gì', 'iPhone mới bao nhiêu tiền', 'vé xem phim giá bao nhiêu tiền?']) expect(parseStudy(t, NOW), t).toBeNull();
    for (const t of ['hôm nay hết bao nhiêu tiền', 'tháng này tôi tiêu bao nhiêu', 'tiền xăng tuần này bao nhiêu']) expect(parseStudy(t, NOW), t).toMatchObject({ do: 'spend_sum' });
  });

  it('a reminder is read back with its real day, whatever the AI says of it', async () => {
    const { agent, answersCall } = home({}, ['Em đã nhắc sếp lúc 8 giờ 30 sáng mai.']);
    answersCall({ name: 'add_reminder', args: { at: '2026-12-28T08:30', text: 'Đi học' } });
    const { answer } = await agent.handle(owner('nhắc tôi trước buổi học thứ hai nửa tiếng', 'r1'));
    expect(answer).toMatch(/28\/12.*Đi học/);
    expect(answer).not.toContain('sáng mai');
  });

  it('a tool call written out as text is not read aloud', async () => {
    const { agent } = home({}, ['<tool_code> / </tool_code>', '<tool_code>x</tool_code> Dạ em nghe.']);
    expect((await agent.handle(owner('kể chuyện gì vui đi', 't1'))).answer).not.toContain('tool_code');
    expect((await agent.handle(owner('kể chuyện khác đi', 't2'))).answer).not.toContain('tool_code');
  });
});

describe('ordinary talk', () => {
  it('has no tools in front of the PC\'s AI, and never goes to the cloud', async () => {
    const t = home();
    await t.say('hôm nay anh mệt quá');
    expect(t.reqs).toHaveLength(1);
    expect(t.reqs[0]!.who).toBe('ollama');
    expect(t.reqs[0]!.tools ?? []).toEqual([]);
    expect(t.reqs[0]).not.toHaveProperty('temperature');
    await t.say('kể chuyện con mèo đi lạc đi');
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

describe('money, papers and songs', () => {
  it('no order to pay is written down as spent; what was paid is', () => {
    for (const text of ['chuyển khoản cho chị Hoa một triệu', 'em ơi trả tiền mạng giúp tôi', 'rút tiền cho tôi', 'nạp thẻ 100 nghìn giúp tôi', 'nạp tiền điện thoại']) expect(cannotDo(text), text).toMatch(/không chuyển tiền/);
    for (const text of ['trả tiền điện 500 nghìn', 'nạp thẻ 100 nghìn', 'vừa chuyển khoản tiền nhà 2 triệu', 'tôi chuyển tiền cho mẹ 1 triệu', 'chuyển tiền kiểu gì', 'đóng tiền học rồi']) expect(cannotDo(text), text).toBeNull();
    expect(cannotDo('tài khoản của tôi còn bao nhiêu')).toMatch(/không xem được tài khoản/);
    expect(cannotDo('thẻ nhớ còn bao nhiêu')).toBeNull();
  });
  it('where a thing of the owner is, and whether a chore is done: nobody told it', () => {
    expect(ownFact('kính mát của tôi đâu rồi')).toEqual(['kính', 'mát']);
    for (const text of ['điện thoại của tôi đâu', 'file báo cáo của tôi đâu', 'nhà tôi ở đâu']) expect(ownFact(text), text).toBeNull();
    for (const text of ['phơi quần áo xong chưa', 'cơm chín chưa em']) expect(cannotDo(text), text).toMatch(/không biết/);
    for (const text of ['tắt đèn chưa', 'tôi giặt đồ chưa nhỉ', 'nộp bài chưa']) expect(cannotDo(text), text).toBeNull();
  });
  it('printing and posting', () => {
    expect(cannotDo('in cho tôi cái file này')).toMatch(/chưa in được/);
    expect(cannotDo('đăng ảnh lên facebook')).toMatch(/chưa đăng/);
    for (const text of ['in file kiểu gì', 'đăng ký môn học']) expect(cannotDo(text), text).toBeNull();
  });
  it('a line of a song is no order', () => {
    for (const text of ['ngọn đèn nào còn sáng trong tim em đêm nay', 'người tình ơi sao nỡ quên câu thề']) expect(lyrical(text), text).toBe(true);
    for (const text of ['tắt đèn phòng khách đi em', 'nhắc tôi gọi cho mẹ lúc tám giờ', 'em nhớ giúp anh mai có hẹn']) expect(lyrical(text), text).toBe(false);
  });
});

describe('what the PC\'s AI sees, and what it may not do', () => {
  it('the timetable is in front of the PC\'s AI only: the cloud never gets it, nor the turn it was in', async () => {
    const t = home({}, ['Trưa mai sếp rảnh ạ.', 'Paris ạ.']);
    await t.say('mai tôi có rảnh để đi chơi xa không');
    await t.say('thủ đô của Pháp là gì');
    const texts = (who: string) => t.reqs.filter((r) => r.who === who).map((r) => JSON.stringify(r.messages));
    expect(texts('ollama').some((x) => x.includes('Giải tích'))).toBe(true);
    expect(texts('cloud')).toHaveLength(1);
    expect(texts('cloud')[0]).not.toMatch(/Giải tích|rảnh/);
    expect(t.logs.join(' ')).not.toContain('Trưa mai sếp rảnh');
  });
  it('does not look at the PC for a sentence that is not about it, nor switch a thing nobody named', async () => {
    const t = home({}, ['Em không biết ạ.', 'Nhà mình chưa có cái đó ạ.']);
    t.answersCall({ name: 'pc_query', args: { what: 'windows' } });
    expect((await t.say('hàng xóm có nuôi mèo không')).calls).toEqual([]);
    t.answersCall({ name: 'set_device', args: { device: 'kitchen/plug', on: true } });
    const out = await t.say('bật cái máy xông tinh dầu lên giúp tôi');
    expect(out.path).not.toBe('confirm');
    expect(JSON.stringify(t.reqs.at(-1)!.messages)).toContain('named another thing');
  });
});
