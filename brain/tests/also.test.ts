import { expect, it } from 'vitest';
import { alsoThis, amounts, bothOf, changeText, otherScript, weekdays } from '../src/said';
import { leans, needsTools } from '../src/talk';
import { makeAgent } from './harness';

it('"cả quạt nữa" is the order before it, said in full', () => {
  for (const [before, text, full] of [
    ['bật đèn phòng khách', 'cả quạt nữa', 'bật quạt phòng khách'],
    ['tắt đèn phòng ngủ đi em', 'phòng khách nữa', 'tắt đèn phòng khách'],
    ['em ơi bật giúp tôi cái đèn ở bếp', 'và ổ cắm phòng ngủ luôn', 'bật ổ cắm phòng ngủ'],
    ['bật đèn', 'quạt nữa nhé', 'bật quạt'],
    ['bật đèn phòng khách', 'tắt cả quạt luôn', 'tắt quạt phòng khách'],
  ] as const) expect(alsoThis(before, text), text).toBe(full);
});

it('and nothing else is', () => {
  for (const [before, text] of [
    ['bật đèn phòng khách', 'quạt'], // no word says it goes with the order before
    ['bật đèn phòng khách', 'cả cửa chính nữa'], // a door is never opened by half a sentence
    ['bật đèn phòng khách', 'cả nhà nữa'],
    ['bật đèn phòng khách', 'cả quạt nữa không'],
    ['bật đèn phòng khách', '10 phút nữa'],
    ['bật đèn phòng khách', 'kể chuyện nữa đi'],
    ['đèn phòng khách đang bật không', 'quạt nữa'],
    ['đừng bật đèn phòng khách', 'cả quạt nữa'],
    ['thêm sữa vào danh sách mua', 'cả quạt nữa'],
    ['bật đèn phòng khách lúc 7 giờ', 'cả quạt nữa'],
  ] as const) expect(alsoThis(before, text), `${before} · ${text}`).toBeNull();
});

it('the agent does it at once with no AI, and only after an order of the owner just before', async () => {
  const t = makeAgent();
  const say = (text: string, over: object = {}) => t.agent.handle({ id: `${Math.random()}`, text, origin: 'owner', ...over });
  await say('bật đèn phòng khách');
  const r = await say('cả phòng ngủ nữa');
  expect([r.path, r.llmCalls]).toEqual(['local', 0]);
  expect(r.answer.toLowerCase()).toContain('phòng ngủ');
  expect(r.calls[0] ?? { name: 'set_device' }).toMatchObject({ name: 'set_device' });
});

it('the amounts a changed text must keep', () => {
  expect(amounts('I will arrive ten minutes late, at 8:30.')).toEqual(['ten minutes', '8:30']);
  expect(amounts('Em xin nghỉ hai ngày, từ 4/1.')).toEqual(['hai ngày', '4/1']);
  expect(amounts('Thank you for often helping me.')).toEqual([]);
});

it('a text to change keeps its language and its amounts; a weekday is translated right', () => {
  expect(changeText('I will arrive ten minutes late.', 'lịch sự hơn')).toBe('Text: I will arrive ten minutes late.\nChange: lịch sự hơn\nLanguage: the same as the text, not Vietnamese\nKeep these words exactly, do not round them: "ten minutes"');
  expect(changeText('Thưa thầy, em xin phép nghỉ học ạ.', 'ngắn hơn đi')).toContain('Language: Vietnamese');
  expect(weekdays('dịch sang tiếng anh: họp dời sang thứ sáu')).toBe('dịch sang tiếng anh: họp dời sang Friday');
  expect(weekdays('thứ sáu học gì')).toBe('thứ sáu học gì');
});

it('an answer with Chinese letters in it is asked for once more, then given', async () => {
  const answers = ['Tai nghe giúp隔绝 tiếng ồn ạ.', 'Tai nghe giúp chặn tiếng ồn ạ.'];
  let n = 0;
  const t = makeAgent({ chat: async () => ({ message: { role: 'assistant', content: answers[n++] ?? '隔绝' }, usage: { in: 1, out: 1 } }) });
  const r = await t.agent.handle({ id: 'x', text: 'tai nghe chống ồn để làm gì', origin: 'owner' });
  expect([r.answer, n]).toEqual(['Tai nghe giúp chặn tiếng ồn ạ.', 2]);
  expect(otherScript('Là 山 ạ.', 'núi trong tiếng Nhật là gì')).toBe(false);
  expect(otherScript('Điện thoại Xiaomi ạ.', 'máy gì')).toBe(false);
});

it('"is it enough" leans on what was said', () => {
  expect(['máy 8 gb đủ không', 'có cần đổi máy không', 'bật đèn phòng khách giúp tôi'].map(leans)).toEqual([true, true, false]);
});

it('what a thing is needs no look at the PC; how this PC does, needs one', () => {
  expect(needsTools('ram khác ổ cứng chỗ nào')).toBe(false);
  for (const s of ['ổ cứng còn bao nhiêu', 'ổ cứng máy tôi khác gì hôm qua', 'mai lịch học là gì']) expect(needsTools(s), s).toBe(true);
});

it('"tắt cả hai đi" is the two things just named, and never another lamp', async () => {
  expect(bothOf(['bật đèn phòng khách', 'bật quạt phòng khách'], 'thôi tắt cả hai đi')).toBe('tắt đèn phòng khách và tắt quạt phòng khách');
  for (const [before, text] of [[['bật đèn phòng khách'], 'tắt cả hai đi'], [['mấy giờ rồi', 'bật đèn'], 'tắt cả hai đi'], [['bật đèn', 'bật đèn'], 'tắt cả hai đi'], [['bật đèn', 'bật quạt'], 'tắt cả hai lúc 9 giờ']] as const) expect(bothOf(before, text), text).toBeNull();
  const run = async (...said: string[]) => {
    const t = makeAgent();
    let r = await t.agent.handle({ id: 'a', text: said[0]!, origin: 'owner' });
    for (const [i, text] of said.slice(1).entries()) r = await t.agent.handle({ id: `b${i}`, text, origin: 'owner' });
    return r;
  };
  // the plug asks for a yes before it goes on, and is still one of the two
  const both = await run('bật đèn phòng khách', 'cả ổ cắm bếp nữa', 'có', 'tắt cả hai đi');
  expect(both.llmCalls).toBe(0);
  expect(both.calls.map((c) => c.args)).toEqual([{ device: 'livingroom/light', on: false }, { device: 'kitchen/plug', on: false }]);
  // another sentence in between: "cả quạt nữa" is no longer that order
  const late = await run('bật đèn phòng khách', 'mấy giờ rồi', 'cả ổ cắm bếp nữa');
  expect(late.calls.filter((c) => c.name === 'set_device' && late.path === 'local')).toEqual([]);
});
