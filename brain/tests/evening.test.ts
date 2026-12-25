import { describe, expect, it } from 'vitest';
import { parseEveningAnswer } from '../src/study';

const NOW = new Date(2026, 11, 27, 20, 1).getTime(); // a Sunday evening; asked about Monday 28/12
const say = (t: string, subjects: string[] = []) => parseEveningAnswer(t, '2026-12-28', NOW, subjects);
/** "7:00-9:30 Giải tích @D9 (1-3)"; "?" when the end was not said. */
const hm = (m: number | null) => (m === null ? '?' : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`);
const read = (t: string, subjects: string[] = []) => {
  const a = say(t, subjects);
  if (!a) return null;
  if (!('classes' in a)) return Object.keys(a)[0];
  expect(a.classes.every((c) => c.weekday === 1)).toBe(true);
  return a.classes.map((c) => `${hm(c.start)}-${hm(c.end)} ${c.subject}${c.room ? ` @${c.room}` : ''}${c.periods ? ` (${c.periods})` : ''}`).join(' | ');
};

describe('the answer to the question of the evening (brief 0047 D13)', () => {
  it.each([
    ['mai 7 giờ đến 9 giờ Giải tích phòng D9', '7:00-9:00 Giải tích @D9'],
    ['Có, 7 giờ Giải tích phòng D9.', '7:00-? Giải tích @D9'],
    ['Hey VEGAS, mai tôi học vật lý lúc một giờ chiều', '13:00-? Vật lý'],
    ['mai có hai lớp, bảy giờ giải tích và một giờ chiều vật lý', '7:00-? Giải tích | 13:00-? Vật lý'],
    ['giải tích lúc 7 giờ phòng D9, rồi vật lý lúc 13 giờ phòng B2', '7:00-? Giải tích @D9 | 13:00-? Vật lý @B2'],
    ['mai tiết một đến ba lập trình web phòng 301', '7:00-9:30 lập trình web @301 (1-3)'],
    ['tiết 1, 2, 3 toán', '7:00-9:30 Toán (1-3)'],
    ['chiều mai 2 giờ đến 4 giờ rưỡi tiếng anh', '14:00-16:30 Tiếng Anh'],
    ['mai từ 6 đến 8 giờ tối tiếng Nhật', '18:00-20:00 Tiếng Nhật'],
    ['mai học môn Cấu kiện từ 7 rưỡi', '7:30-? Cấu kiện'],
    ['mai học máy lúc 9 giờ, học 2 tiếng', '9:00-11:00 Học máy'],
    ['sang mai 7h giai tich phong d9', '7:00-? Giải tích @D9'],
    ['mai 7 giờ kinh tế và quản lý', '7:00-? kinh tế và quản lý'],
    ['mai có tiết 1 đến 3 Giải tích phòng D9 và tiết 4 đến 6 Vật lý phòng D3', '7:00-9:30 Giải tích @D9 (1-3) | 9:30-12:00 Vật lý @D3 (4-6)'],
    ['mai chỉ có một lớp thôi, tiếng Anh, 6 giờ tối, phòng 12', '18:00-? Tiếng Anh @12'],
    ['mai đồ hoạ máy tính tiết 7 đến 9 phòng A hai', '12:30-15:00 Đồ hoạ máy tính @A2 (7-9)'],
    // marks heard wrong
    ['mai 7 giờ giãi tích phong D9', '7:00-? Giải tích @D9'],
    ['mai tiếc 1 đến 3 vật lí phòng D 9', '7:00-9:30 Vật lí @D9 (1-3)'],
  ])('%s', (t, want) => expect(read(t)).toBe(want));

  it('takes a subject of the timetable without any other word for a class', () => {
    expect(read('mai 9 giờ Cấu kiện')).toBeNull();
    expect(read('mai 9 giờ Cấu kiện', ['Cấu kiện điện tử'])).toBe('9:00-? Cấu kiện');
  });

  it.each(['mai không có lớp', 'Không có lớp nào.', 'mai tôi không học', 'mai không phải đi học', 'mai được nghỉ', 'mai nghỉ', 'không có', 'mai trống', 'thứ hai không có lớp nào', 'mai không có lốp nào đâu em', 'mai không có tiết, được nghỉ', 'không có lớp nào đâu em ạ'])('none: %s', (t) => expect(say(t)).toEqual({ none: true }));
  it.each(['đừng hỏi nữa', 'thôi đừng hỏi tôi nữa', 'từ mai không cần hỏi nữa nhé', 'tắt câu hỏi buổi tối đi', 'mai không có lớp, em đừng hỏi nữa nhé'])('stop: %s', (t) => expect(say(t)).toEqual({ stop: true }));

  it.each([
    'có', 'không', 'ừ', 'mai có lớp', 'mai có lớp không', 'mai có lớp nào không?', 'mai không học à', 'mai mấy giờ vào học',
    'nhắc tôi 7 giờ mai học toán', 'mai 7 giờ gọi tôi dậy', 'mai 8 giờ họp nhóm phòng B2', 'mai 9 giờ đi khám', 'tối mai 7 giờ đá bóng', '7 giờ tối mai xem phim',
    'mai nộp báo cáo toán', 'mai thi giải tích lúc 7 giờ', 'mai 7 giờ học nhóm', 'mai 8 giờ học bài', 'mai nghỉ giải tích', 'chiều mai không có lớp', 'mai giải tích đổi sang 9 giờ',
    'thứ ba tiết 1-3 Giải tích phòng D9', 'thứ ba 7 giờ giải tích', 'hôm nay 7 giờ giải tích', 'tuần sau 7 giờ giải tích', 'học Giải tích 45 phút', 'mai ăn sáng 35k', 'mai 7 giờ định học toán', 'bật đèn lúc 7 giờ', 'mấy giờ rồi', 'mai có mưa không', 'không có gì',
    // an answer, but not enough to keep or not for every week
    'mai có lớp lúc 7 giờ', 'mai học toán', 'mai học 2 môn toán và lý từ 7 giờ đến 11 giờ', 'mai học bù toán lúc 7 giờ',
    'mai 25 giờ giải tích', 'mai 9 giờ đến 7 giờ giải tích phòng D9 rồi về',
  ])('not an answer: %s', (t) => expect(say(t)).toBeNull());

  it('is quick on a long sentence that fits nothing', () => {
    const t = performance.now();
    for (const w of ['mai ', 'không có ', '7 giờ toán, ', 'đừng hỏi ', 'tiết 1 ']) say(w.repeat(120) + 'x');
    expect(performance.now() - t).toBeLessThan(500);
  });
});
