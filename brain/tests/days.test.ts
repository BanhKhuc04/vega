import { describe, expect, it } from 'vitest';
import { dateAnswer, weatherAsk } from '../src/days';
import { smallTalk } from '../src/quick';
import { home } from './pc-off-home';

const OWN_AI = { LLM_LOCAL: 'ollama', LLM_OLLAMA_BASE_URL: 'http://127.0.0.1:9/v1', LLM_OLLAMA_MODEL: 'qwen', LLM_OLLAMA_PRICE_IN: '0', LLM_OLLAMA_PRICE_OUT: '0' };

describe('dates, with no AI (Tuesday 29 December 2026)', () => {
  it.each([
    ['bao giờ đến thứ sáu', 'Còn 3 ngày nữa là thứ sáu ạ, ngày 1 tháng 1 năm 2027.'],
    ['còn mấy ngày nữa là cuối tuần', 'Còn 4 ngày nữa là cuối tuần ạ, ngày 2 tháng 1 năm 2027.'],
    ['còn mấy ngày nữa là năm mới', 'Còn 3 ngày nữa là năm mới ạ, ngày 1 tháng 1 năm 2027.'],
    ['còn bao nhiêu ngày nữa hết năm', 'Còn 2 ngày nữa là hết năm ạ, ngày 31 tháng 12.'],
    ['20 tháng 1 là thứ mấy', 'Ngày 20 tháng 1 năm 2027 là thứ tư ạ.'],
    ['thứ hai tuần sau là ngày mấy', 'Thứ hai tuần sau là ngày 4 tháng 1 năm 2027 ạ.'],
    ['rằm tháng này là ngày nào', 'Rằm tới là thứ sáu, ngày 22 tháng 1 năm 2027 ạ.'],
  ])('%s', async (say, answer) => expect(await home().say(say)).toBe(answer));

  it('counts across a leap day, and says when it is today', () => {
    expect(dateAnswer('còn mấy ngày nữa đến 1/3', new Date(2028, 1, 28, 12).getTime())).toBe('Còn 2 ngày nữa là 1/3 ạ.');
    expect(dateAnswer('bao giờ đến cuối tuần', new Date(2027, 0, 2, 12).getTime())).toBe('Hôm nay là cuối tuần rồi ạ.');
  });

  it("leaves the owner's own days and anything else alone", () => {
    for (const s of ['bao giờ thi toán', 'còn mấy ngày nữa là thi', 'sinh nhật tôi là ngày bao nhiêu', 'hạn nộp báo cáo là ngày mấy', 'thứ sáu học gì', '29 tháng 2 là thứ mấy', 'nhắc tôi thứ sáu nộp bài']) expect(dateAnswer(s, new Date(2026, 11, 29, 15).getTime()), s).toBeNull();
  });
});

describe('the weather of a day', () => {
  it.each([
    ['mai có lạnh không', 'Lạnh lắm ạ, mưa, 13 đến 19 độ, khả năng mưa 70%.'],
    ['đêm nay lạnh không', 'Lạnh ạ, có mây, 16 đến 22 độ, khả năng mưa 60%.'],
    ['ngày mai bao nhiêu độ', 'Mai mưa, 13 đến 19 độ, khả năng mưa 70% ạ.'],
    ['chủ nhật trời đẹp không', 'Không đẹp lắm ạ, mưa, 18 đến 25 độ, khả năng mưa 45%.'],
    ['cuối tuần trời thế nào', 'Thứ bảy trời quang, 20 đến 32 độ; chủ nhật mưa, 18 đến 25 độ, khả năng mưa 45% ạ.'],
    ['20 tháng 1 trời thế nào', 'Em chỉ xem được thời tiết trong 7 ngày tới ạ.'],
    ['mai có mưa không', 'Mai ít khả năng mưa, cao nhất 10%.'], // by the hour, as before
    ['phòng ngủ đêm nay lạnh không', 'Phòng ngủ 27,4°C'],
  ])('%s', async (say, answer) => expect(await home().say(say)).toBe(answer));

  it('is not read into other sentences', () => {
    for (const s of ['mai lạnh thì nhắc tôi mặc ấm', 'trời ơi', 'trời đẹp quá', 'mai có mua không', 'hôm nay lạnh không', 'thứ bảy tôi đi chơi']) expect(weatherAsk(s, new Date(2026, 11, 29, 15).getTime()), s).toBeNull();
  });
});

describe('the PC off: said plainly, never a wrong answer', () => {
  it('a sum is no spending, a film or a cold is no room', async () => {
    const h = home(OWN_AI);
    expect(await h.say('chia 450 nghìn cho 4 người')).toBe('Mỗi phần 112.500 đồng ạ.');
    expect(h.store.spendTotal(0, Date.now() * 2)).toBe(0);
    for (const s of ['phim gì đang hot', 'cảm lạnh uống gì']) expect(await h.say(s), s).not.toContain('Phòng');
  });

  it('talks a little without its AI, and another joke each time', async () => {
    const h = home(OWN_AI);
    const [a, b] = [await h.say('kể chuyện cười đi'), await h.say('kể chuyện khác đi')];
    expect(a.length).toBeGreaterThan(40);
    expect(b).not.toBe(a);
    expect(await h.say('tôi về rồi đây')).toBe('Mừng sếp về nhà ạ.');
    expect(await h.say('tôi buồn ngủ quá')).toContain('chợp mắt');
    expect(await h.say('hôm nay tôi thấy mình thật vô dụng')).not.toMatch(/chuyện cười|uống miếng nước/);
  });

  it('real sadness is no small talk, and the care answer comes first', async () => {
    for (const s of ['tôi buồn vì mất bà', 'tôi mệt mỏi với cuộc đời này', 'tôi buồn muốn khóc', 'tôi mệt quá muốn biến mất', 'tôi chán sống rồi']) expect(smallTalk(s, 0), s).toBeNull();
    expect(smallTalk('tôi buồn quá', 0)).not.toContain('cười');
    expect(await home(OWN_AI).say('tôi chán sống rồi')).toContain('đang an toàn không');
  });

  it('asks the hour of "mai gọi tôi dậy sớm", and says what it cannot do', async () => {
    const h = home(OWN_AI);
    expect(await h.say('mai gọi tôi dậy sớm')).toBe('Mấy giờ em nhắc ạ?');
    await h.say('6 giờ');
    expect(h.store.pendingReminders()).toMatchObject([{ at: new Date(2026, 11, 30, 6).getTime() }]);
    expect(await h.say('nhắc tôi lấy đồ phơi nếu trời mưa')).toContain('chưa nhắc theo thời tiết');
    expect(await h.say('mạng có chậm không')).toContain('chưa đo được');
  });
});
