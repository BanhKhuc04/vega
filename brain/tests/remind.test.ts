import { describe, expect, it } from 'vitest';
import { parseAlarm, parseEvent, parseReminder } from '../src/remind';

// Thursday 19 Nov 2026, 14:05 local time
const NOW = new Date(2026, 10, 19, 14, 5).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();
const p = (s: string) => parseReminder(s, NOW);

describe('parseReminder', () => {
  it('relative times', () => {
    expect(p('nhắc tôi sau 20 phút uống nước')).toEqual({ at: NOW + 20 * 60_000, text: 'uống nước' });
    expect(p('nhac toi sau 2 tieng goi lai')).toEqual({ at: NOW + 2 * 3_600_000, text: 'goi lai' });
    expect(p('remind me in 10 minutes to stretch')).toEqual({ at: NOW + 10 * 60_000, text: 'stretch' });
    expect(p('nhắc tôi sau 1 tiếng rưỡi nữa uống thuốc')).toEqual({ at: NOW + 90 * 60_000, text: 'uống thuốc' });
    expect(p('remind me in an hour and a half to stretch')).toEqual({ at: NOW + 90 * 60_000, text: 'stretch' });
    expect(p('remind me in 2 hours and 15 minutes to call mom')).toEqual({ at: NOW + 135 * 60_000, text: 'call mom' });
    expect(p('remind me to stretch in an hour')).toEqual({ at: NOW + 3_600_000, text: 'stretch' });
    expect(p('Vegas ơi, nhắc mình trong nửa tiếng nữa tắt bếp nhé')).toEqual({ at: NOW + 30 * 60_000, text: 'tắt bếp' });
  });

  it('clock times, Vietnamese and English', () => {
    expect(p('nhắc tôi 3 giờ chiều gọi mẹ')).toEqual({ at: at(19, 15), text: 'gọi mẹ' });
    expect(p('nhắc tôi lúc 15:30 họp nhóm')).toEqual({ at: at(19, 15, 30), text: 'họp nhóm' });
    expect(p('nhắc tôi 8 giờ rưỡi tối nộp bài')).toEqual({ at: at(19, 20, 30), text: 'nộp bài' });
    expect(p('nhắc tôi 7h sáng mai dậy chạy bộ')).toEqual({ at: at(20, 7), text: 'dậy chạy bộ' });
    expect(p('remind me at 5pm to call mom')).toEqual({ at: at(19, 17), text: 'call mom' });
    expect(p('remind me to call mom at 5 pm')).toEqual({ at: at(19, 17), text: 'call mom' });
    expect(p('remind me tomorrow at 9am to pay rent')).toEqual({ at: at(20, 9), text: 'pay rent' });
    expect(p('nhắc tôi ngày mai lúc 9 giờ đóng tiền nhà')).toEqual({ at: at(20, 9), text: 'đóng tiền nhà' });
  });

  it('an hour without a period means the next one; a time already past today means tomorrow', () => {
    expect(p('nhắc tôi lúc 3 giờ uống thuốc')).toEqual({ at: at(19, 15), text: 'uống thuốc' }); // 14:05 → 15:00, not 03:00
    expect(p('nhắc tôi lúc 9 giờ sáng uống thuốc')).toEqual({ at: at(20, 9), text: 'uống thuốc' });
    expect(p('nhắc tôi 2 giờ chiều họp')).toEqual({ at: at(20, 14), text: 'họp' });
  });

  it('a bare number is part of the text, not the time', () => {
    expect(p('nhắc tôi gọi 2 người lúc 5 giờ chiều')).toEqual({ at: at(19, 17), text: 'gọi 2 người' });
  });

  it('not understood → null (the LLM handles it); not a reminder → undefined', () => {
    expect(p('nhắc tôi gọi mẹ')).toBeNull();
    expect(p('nhắc tôi khi nào trời mưa thì đóng cửa')).toBeNull();
    expect(p('nhắc tôi 25 giờ')).toBeNull();
    expect(p('nhắc tôi hôm nay lúc 9 giờ sáng')).toBeNull(); // already past, and "today" was said
    expect(p('phòng mấy độ')).toBeUndefined();
    expect(p('bật đèn')).toBeUndefined();
  });

  it('a day this parser cannot place goes to the LLM instead of the wrong day', () => {
    for (const s of [
      'nhắc tôi thứ hai 9 giờ sáng nộp báo cáo',
      'nhắc tôi chủ nhật đi chợ lúc 8 giờ',
      'nhắc tôi ngày 25 lúc 9 giờ trả tiền nhà',
      'nhắc tôi 9 giờ sáng ngày kia đi khám',
      'nhắc tôi 7 giờ kém 15 tối nay họp',
      'remind me on monday at 9am to pay rent',
    ]) expect(p(s)).toBeNull();
    expect(parseEvent('thêm lịch họp thứ hai 9 giờ sáng', NOW)).toBeNull();
    expect(p('nhắc tôi 3 giờ chiều mua kem')).toEqual({ at: at(19, 15), text: 'mua kem' }); // "kem" (ice cream) is not "kém"
    expect(p('nhắc tôi 3 giờ chiều mua kem dâu')).toEqual({ at: at(19, 15), text: 'mua kem dâu' }); // nor before a word (92)
    expect(p('nhắc tôi 7 giờ thiếu 15 tối họp')).toBeNull(); // "thiếu" like "kém" (review of #191)
    expect(p('nhac toi 8 gio toi bat may giat')).toEqual({ at: at(19, 20), text: 'bat may giat' }); // not the month "May"
    expect(p('nhắc tôi lúc 8 giờ ăn 1/2 quả bưởi')).toBeNull(); // shortcut: any d/m is a date (91); a fraction costs one LLM call
  });

  it('an hour without a period, past both readings today: the afternoon one tomorrow, not 3 a.m.', () => {
    expect(parseReminder('nhắc tôi 3 giờ gọi mẹ', at(19, 16, 30))).toEqual({ at: at(20, 15), text: 'gọi mẹ' });
    // 6–11 o'clock said late at night stays the morning: an alarm at 23:30 for "6 giờ" rings at 06:00
    expect(parseReminder('nhắc tôi 6 giờ dậy', at(19, 23, 30))).toEqual({ at: at(20, 6), text: 'dậy' });
    expect(parseAlarm('đặt báo thức 6 giờ', at(19, 23, 30))).toEqual({ at: at(20, 6), text: 'Báo thức' });
    expect(parseAlarm('wake me up at 6', at(19, 23, 30))).toMatchObject({ at: at(20, 6) });
    // an alarm keeps the morning for 1–5 o'clock too: "wake me up at 5" at 23:00 rings at 05:00
    expect(parseAlarm('wake me up at 5', at(19, 23))).toMatchObject({ at: at(20, 5) });
    expect(parseAlarm('đặt báo thức 4 giờ 30', at(19, 22))).toMatchObject({ at: at(20, 4, 30) });
  });

  it('no text left → "Reminder"', () => {
    expect(p('nhắc tôi sau 5 phút')).toEqual({ at: NOW + 5 * 60_000, text: 'Reminder' });
  });
});

describe('parts of the day and a leading "mai" (findings 54-56)', () => {
  const SAT = new Date(2026, 11, 12, 16, 30).getTime(); // Saturday 12 Dec 2026, 16:30
  const on = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();

  it.each([
    ['báo thức 6h30', on(13, 6, 30)],
    ['đặt báo thức lúc 7 giờ', on(13, 7)],
    ['wake me up at 6:30', on(13, 6, 30)],
    ['báo thức 7 giờ tối', on(12, 19)], // a period still counts
  ])('54: alarm "%s" at 16:30 is the next morning, not this evening', (text, want) => {
    expect(parseAlarm(text, SAT)?.at).toBe(want);
  });

  it('54: a daily alarm set in the afternoon keeps the morning hour', () => {
    expect(parseAlarm('báo thức 6 giờ mỗi ngày', SAT)).toEqual({ at: on(13, 6), text: 'Báo thức', daily: true });
  });

  it.each([
    ['remind me tomorrow evening at 8 to call mom', on(13, 20)],
    ['remind me at 7:30 tomorrow evening to call mom', on(13, 19, 30)],
    ['remind me at 8 tomorrow night to call mom', on(13, 20)],
    ['remind me at 8 tonight to call mom', on(12, 20)],
    ['remind me tomorrow morning at 7 to call mom', on(13, 7)],
    ['remind me this evening at 9 to call mom', on(12, 21)],
  ])('55: "%s"', (text, want) => {
    expect(parseReminder(text, SAT)).toEqual({ at: want, text: 'call mom' });
  });

  it.each([
    ['nhắc tôi mai 6 giờ gọi mẹ', on(13, 6), 'gọi mẹ'],
    ['nhac toi mai 8h di kham benh', on(13, 8), 'di kham benh'],
    ['nhắc tôi mai lúc 7 giờ đi chợ', on(13, 7), 'đi chợ'],
    ['nhắc tôi 6 giờ tối mua hoa mai', on(12, 18), 'mua hoa mai'], // "mai" after the time is a word of the text
    ['nhắc tôi Mai 6 giờ đến', on(12, 18), 'Mai đến'], // capitalised: a person called Mai
  ])('56: "%s"', (text, want, what) => {
    expect(parseReminder(text, SAT)).toEqual({ at: want, text: what });
  });
});
