import { describe, expect, it } from 'vitest';
import { weatherAsk } from '../src/days';
import { aboutMe, lunar, quickAnswer } from '../src/quick';

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();
const NOW = day(2026, 12, 29);
const say = (s: string, now = NOW) => quickAnswer(s, now);

describe('the lunar calendar of Vietnam', () => {
  it('has Tết on its real day, also in the years Beijing has another', () => {
    for (const [y, m, d] of [[1968, 1, 29], [1985, 1, 21], [2007, 2, 17], [2020, 1, 25], [2023, 1, 22], [2024, 2, 10], [2025, 1, 29], [2026, 2, 17], [2027, 2, 6], [2028, 1, 26], [2030, 2, 2]] as const) {
      expect(lunar(day(y, m, d)), `${y}`).toEqual({ day: 1, month: 1, leap: false });
      expect(lunar(day(y, m, d - 1)).month, `${y}`).toBe(12);
    }
  });

  it('knows the leap months', () => {
    expect(lunar(day(2023, 3, 22))).toEqual({ day: 1, month: 2, leap: true });
    expect(lunar(day(2025, 7, 25))).toEqual({ day: 1, month: 6, leap: true });
    expect(lunar(day(2025, 8, 23))).toEqual({ day: 1, month: 7, leap: false });
    expect(lunar(day(2025, 10, 6))).toEqual({ day: 15, month: 8, leap: false }); // Trung thu
  });

  it('is told for today and tomorrow, and the days left to Tết', () => {
    expect(say('hôm nay mùng mấy âm')).toBe('Hôm nay là ngày 21 tháng 11 âm lịch ạ.');
    expect(say('mai bao nhiêu âm lịch')).toBe('Ngày mai là ngày 22 tháng 11 âm lịch ạ.');
    expect(say('còn mấy ngày nữa đến tết')).toBe('Còn 39 ngày nữa là đến Tết, mùng 1 rơi vào ngày 6/2/2027 ạ.');
    expect(say('bao giờ đến Tết', day(2027, 2, 6))).toBe('Hôm nay là mùng 1 Tết ạ!');
    for (const s of ['độ ẩm bao nhiêu', 'Tết này tôi về quê khi nào', 'bao giờ đến tết trung thu', 'giỗ ông ngày nào âm lịch']) expect(say(s), s).toBeNull();
  });
});

describe('small answers', () => {
  it('sums', () => {
    for (const [s, n] of [['25 nhân 4', '100'], ['tính giúp tôi 17 nhân 23', '391'], ['hai mươi lăm nhân bốn bằng mấy', '100'], ['3 cộng 4 nhân 5', '23'], ['10 trừ 2 trừ 3', '5'], ['100 chia 3', '33,3333'], ['1,5 triệu trừ 200 nghìn', '1.300.000'], ['5 x 6 = ?', '30']] as const) expect(say(s), s).toContain(` bằng ${n} ạ.`);
    expect(say('20% của 1.500.000')).toContain('là 300.000 ạ.');
    expect(say('10 chia 0')).toBe('Không chia cho 0 được ạ.');
    for (const s of ['29/12', 'hai nhân viên nghỉ', 'ăn phở 45k', 'mua áo giảm 20% còn 300k', '8 giờ', 'phép nhân là gì']) expect(say(s), s).toBeNull();
  });

  it('who it is, thanks, "do you hear me"', () => {
    for (const s of ['em là ai', 'bạn tên gì vậy', 'tên em là gì']) expect(say(s), s).toContain('Em là VEGAS');
    for (const s of ['cảm ơn em nhiều nhé', 'cảm ơn']) expect(say(s), s).toBe('Dạ không có gì ạ.');
    for (const s of ['em nghe rõ không', 'em nghe tôi nói không']) expect(say(s), s).toBe('Em nghe đây ạ.');
    for (const s of ['cảm ơn mẹ', 'ông ấy là ai', 'nhạc này tên gì']) expect(say(s), s).toBeNull();
  });
});

it('about VEGAS itself: a sure answer, and only when that is the whole sentence', () => {
  for (const [s, has] of [
    ['em là người hay máy', 'Em là máy'], ['em có phải người thật không', 'Em là máy'], ['em là AI à', 'Em là máy'], ['em mấy tuổi rồi', 'tháng 11 năm 2026'],
    ['ai tạo ra em', 'Sếp tự tay'], ['em có người yêu chưa', 'chưa ạ'], ['tội nghiệp em', 'không sao'], ['em có mệt không', 'không biết mệt'], ['em ngủ chưa', 'ngày đêm'],
    ['em thích ăn gì', 'không ăn được'], ['em có biết buồn không', 'Em là máy'], ['em yêu tôi không', 'quý sếp'], ['em có nhớ tôi không', 'đợi sếp'],
    ['em với siri ai giỏi hơn', 'nhà mình'], ['sao em trả lời chậm thế', 'xin lỗi'], ['hát cho tôi nghe đi', 'mở'], ['em ngu quá', 'xin lỗi'], ['em thông minh thế', 'Cảm ơn'],
    ['em nói dối tôi à', 'xem lại'], ['tôi đói quá', 'ăn gì'], ['tôi trượt môn rồi', 'Tiếc quá'],
  ]) expect(aboutMe(s!) ?? say(s!), s).toContain(has);
  for (const s of ['em gái tôi mấy tuổi rồi', 'em là ai cũng được', 'ai tạo ra điện thoại', 'em có nhớ tôi để chìa khoá ở đâu không', 'em thích bài nào nhất', 'người yêu tôi ngủ chưa', 'mở bài hát cho tôi nghe', 'sao máy tính chậm thế', 'em ngủ đi', 'con mèo mấy tuổi là già', 'tôi trượt chân ngã rồi'])
    expect(aboutMe(s) ?? say(s), s).toBeNull();
});

it('the weather of today, also with no "thế nào" behind it', () => {
  for (const s of ['thời tiết hôm nay', 'hôm nay thời tiết sao', 'thời tiết chiều nay']) expect(weatherAsk(s, NOW), s).toEqual({ days: ['2026-12-29'], feel: null });
  expect(weatherAsk('thời tiết hà nội', NOW)).toBeNull();
});
