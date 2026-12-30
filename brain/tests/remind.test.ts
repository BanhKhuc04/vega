import { describe, expect, it } from 'vitest';
import { parseTimer, nextRepeat, parseAlarm, parseEvent, parseReminder, reminderEdit, parseRepeating, repeatText, saysAgain } from '../src/remind';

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

  it('"10 phút nữa" without "sau", before or after what to do', () => {
    expect(p('nhắc tôi 1 phút nữa uống nước')).toEqual({ at: NOW + 60_000, text: 'uống nước' });
    expect(p('nhắc tôi uống nước 10 phút nữa nhé')).toEqual({ at: NOW + 10 * 60_000, text: 'uống nước' });
    expect(p('nhac toi 1 tieng ruoi nua goi me')).toEqual({ at: NOW + 90 * 60_000, text: 'goi me' });
    expect(p('nhắc tôi 5 giờ nữa gọi mẹ')).toEqual({ at: NOW + 5 * 3_600_000, text: 'gọi mẹ' }); // not at 5 o'clock
    expect(p('nhắc tôi học thêm 30 phút nữa')).toBeNull(); // how long, not when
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

  it('a weekday or a date is that day; one this parser cannot place goes to the LLM instead of the wrong day', () => {
    // NOW is Thursday 19 Nov 2026, 14:05
    expect(p('nhắc tôi thứ hai 9 giờ sáng nộp báo cáo')).toEqual({ at: at(23, 9), text: 'nộp báo cáo' });
    expect(p('nhắc tôi chủ nhật đi chợ lúc 8 giờ')).toEqual({ at: at(22, 8), text: 'đi chợ' });
    expect(p('nhắc tôi ngày 25 lúc 9 giờ trả tiền nhà')).toEqual({ at: at(25, 9), text: 'trả tiền nhà' });
    expect(p('nhắc tôi 9 giờ sáng ngày kia đi khám')).toEqual({ at: at(21, 9), text: 'đi khám' });
    expect(p('nhắc tôi thứ năm 9 giờ sáng họp')).toEqual({ at: at(26, 9), text: 'họp' }); // past today: the next one
    expect(p('nhắc tôi 7 giờ kém 15 tối nay họp')).toEqual({ at: at(19, 18, 45), text: 'họp' });
    expect(p('nhắc tôi 7 giờ thiếu 15 tối họp')).toEqual({ at: at(19, 18, 45), text: 'họp' }); // "thiếu" like "kém" (review of #191)
    expect(parseEvent('thêm lịch họp thứ hai 9 giờ sáng', NOW)).toEqual({ at: at(23, 9), text: 'họp' });
    for (const s of ['remind me on monday at 9am to pay rent', 'nhắc tôi mùng 5 lúc 8 giờ về quê', 'nhắc tôi gọi Mai thứ sáu 8 giờ sáng', 'nhắc tôi ngày 30 tháng 2 lúc 8 giờ đi chơi', 'nhắc tôi tháng sau 8 giờ đóng tiền']) expect(p(s)).toBeNull();
    expect(p('nhắc tôi 3 giờ chiều mua kem')).toEqual({ at: at(19, 15), text: 'mua kem' }); // "kem" (ice cream) is not "kém"
    expect(p('nhắc tôi 3 giờ chiều mua kem dâu')).toEqual({ at: at(19, 15), text: 'mua kem dâu' }); // nor before a word (92)
    expect(p('nhac toi 8 gio toi bat may giat')).toEqual({ at: at(19, 20), text: 'bat may giat' }); // not the month "May"
    expect(p('nhắc tôi lúc 8 giờ ăn 1/2 quả bưởi')).toBeNull(); // shortcut: any d/m is a date (91); a fraction costs one LLM call
  });

  it('the time said first, a day with no hour, waking up', () => {
    expect(p('chiều mai 5 rưỡi nhắc anh đi đá bóng')).toEqual({ at: at(20, 17, 30), text: 'đi đá bóng' });
    expect(p('trưa mai nhắc tôi gọi thợ')).toEqual({ at: at(20, 12), text: 'gọi thợ' });
    expect(p('nhắc tôi chiều thứ 7 đi khám răng')).toEqual({ at: at(21, 15), text: 'đi khám răng' });
    expect(p('tí nữa nhắc tôi khoá cửa')).toEqual({ at: NOW + 30 * 60_000, text: 'khoá cửa' });
    expect(p('một tiếng nữa báo tôi nhé')).toEqual({ at: NOW + 3_600_000, text: 'Nhắc việc' });
    expect(p('6 giờ kém 10 sáng mai gọi tôi dậy')).toEqual({ at: at(20, 5, 50), text: 'Báo thức' });
    expect(parseAlarm('đánh thức anh 7 giờ sáng thứ hai', NOW)).toEqual({ at: at(23, 7), text: 'Báo thức' });
    // told, or asked, not wanted; and words that may be about when
    for (const s of ['9 giờ tối mẹ nhắc tôi uống thuốc', 'mai ai nhắc tôi', '5 người nhắc tôi rồi', '3 giờ bật đèn rồi nhắc tôi tắt']) expect(p(s)).toBeUndefined();
    for (const s of ['nhắc tôi ngày mai nếu trời mưa thì mang ô', 'nhắc tôi mai hỏi thầy về bài 3', 'nhắc tôi hôm nào rảnh thì dọn tủ']) expect(p(s)).toBeNull();
  });

  it('cancelled or moved by its words or its hour', () => {
    const rows = [{ id: 1, at: at(19, 21, 30), text: 'uống thuốc', daily: 0 as const, repeat: null }, { id: 2, at: at(20, 8), text: 'gọi mẹ', daily: 0 as const, repeat: null }, { id: 3, at: at(20, 6), text: 'Báo thức', daily: 1 as const, repeat: null }];
    const e = (s: string) => {
      const r = reminderEdit(s, NOW, rows);
      return r && [r.found.map((x) => x.id), ...(r.at ? [r.at] : [])];
    };
    expect(e('bỏ nhắc uống thuốc đi')).toEqual([[1]]);
    expect(e('không cần nhắc tôi gọi mẹ nữa đâu')).toEqual([[2]]);
    expect(e('xoá cái báo thức 6 giờ sáng đi')).toEqual([[3]]);
    expect(e('huỷ lời nhắc mua sữa')).toEqual([[]]);
    expect(e('huỷ lời nhắc')).toEqual([[1, 2, 3]]); // which one is asked
    expect(e('dời lời nhắc uống thuốc sang 10 giờ')).toEqual([[1], at(19, 22)]);
    expect(e('lùi lời nhắc gọi mẹ xuống 9 giờ rưỡi')).toEqual([[2], at(20, 9, 30)]);
    expect(e('chuyển lời nhắc uống thuốc sang sáng mai 7 giờ')).toEqual([[1], at(20, 7)]);
    expect(e('đổi báo thức sang 7 giờ')).toEqual([[3], at(20, 7)]);
    expect(e('dời lời nhắc uống thuốc thêm 30 phút')).toEqual([[1], at(19, 22)]);
    expect(e('dời lời nhắc uống thuốc sớm hơn 15 phút')).toEqual([[1], at(19, 21, 15)]);
    expect(e('lùi lời nhắc gọi mẹ một tiếng rưỡi')).toEqual([[2], at(20, 9, 30)]);
    expect(e('huỷ tất cả các lời nhắc')).toEqual([[1, 2, 3]]);
    for (const s of ['đừng nhắc nữa', 'đừng nhắc tới chuyện đó nữa', 'dời lịch họp sang 10 giờ', 'tắt nhạc đi', 'huỷ lời nhắc uống thuốc chưa?']) expect(e(s)).toBeNull();
  });

  it('a part of the day by its name, minutes in words, a countdown in other words; a story is none of them', () => {
    expect(parseReminder('nửa đêm nhắc tôi khoá cửa', at(19, 15))).toEqual({ at: at(20, 0), text: 'khoá cửa' });
    expect(parseReminder('năm rưỡi chiều nhắc tôi đón con', at(19, 15))).toEqual({ at: at(19, 17, 30), text: 'đón con' });
    expect(parseAlarm('đặt báo thức sáu giờ mười lăm', at(19, 23))).toMatchObject({ at: at(20, 6, 15) });
    for (const s of ['đếm ngược 10 phút', 'canh giờ 10 phút cho tôi', 'hẹn 10 phút']) expect(parseTimer(s, at(19, 15)), s).toMatchObject({ at: at(19, 15, 10) });
    for (const s of ['hẹn 10 giờ gặp nhau', 'hẹn 2 tiếng nữa gặp', 'canh 10 phút là chín', 'hẹn gặp lại em']) expect(parseTimer(s, at(19, 15)), s).toBeFalsy();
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

  it('no text left → its kind', () => {
    expect(p('nhắc tôi sau 5 phút')).toEqual({ at: NOW + 5 * 60_000, text: 'Nhắc việc' });
    expect(p('remind me in 5 minutes')).toMatchObject({ text: 'Reminder' });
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
    expect(parseRepeating('báo thức 6 giờ mỗi ngày', SAT)).toEqual({ at: on(13, 6), text: 'Báo thức', daily: true });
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

describe('reminders that come again', () => {
  // Friday 25 Dec 2026, 14:05
  const FRI = new Date(2026, 11, 25, 14, 5).getTime();
  const read = (s: string, now = FRI) => {
    const r = parseRepeating(s, now);
    const d = r && new Date(r.at);
    return r && d ? `${d.getDate()}/${d.getMonth() + 1} ${d.toTimeString().slice(0, 5)} | ${repeatText({ daily: r.daily ? 1 : 0, repeat: r.repeat ?? null })} | ${r.text}` : r;
  };

  it.each([
    ['nhắc tôi uống thuốc lúc 8 giờ tối mỗi ngày', '25/12 20:00 | mỗi ngày | uống thuốc'],
    ['nhắc tôi đổ rác 21h mỗi thứ hai và thứ năm', '28/12 21:00 | thứ hai và thứ năm hằng tuần | đổ rác'],
    ['nhắc tôi đóng tiền trọ ngày 5 hằng tháng', '5/1 08:00 | ngày 5 hằng tháng | đóng tiền trọ'],
    ['báo thức 6 giờ sáng thứ hai đến thứ sáu', '28/12 06:00 | thứ hai đến thứ sáu hằng tuần | Báo thức'],
    // the same, said or typed otherwise
    ['nhac toi do rac 21h moi thu hai va thu nam', '28/12 21:00 | thứ hai và thứ năm hằng tuần | do rac'],
    ['báo thức 6 giờ sáng mọi ngày trừ chủ nhật', '26/12 06:00 | thứ hai đến thứ bảy hằng tuần | Báo thức'],
    ['báo thức 6 giờ thứ hai đến thứ sáu trừ thứ tư', '28/12 06:00 | thứ hai, thứ ba, thứ năm và thứ sáu hằng tuần | Báo thức'],
    ['báo thức 6 giờ sáng ngày thường', '28/12 06:00 | thứ hai đến thứ sáu hằng tuần | Báo thức'],
    ['báo thức 6h T2-T6', '28/12 06:00 | thứ hai đến thứ sáu hằng tuần | Báo thức'],
    ['mỗi tối 9 giờ nhắc tôi uống thuốc', '25/12 21:00 | mỗi ngày | uống thuốc'],
    ['tôi muốn em nhắc tôi uống thuốc lúc tám giờ tối hằng ngày', '25/12 20:00 | mỗi ngày | uống thuốc'],
    ['từ nay ngày nào 9 giờ tối cũng nhắc tôi uống thuốc', '25/12 21:00 | mỗi ngày | uống thuốc'],
    ['hôm nào cũng nhắc tôi 9h tối uống thuốc', '25/12 21:00 | mỗi ngày | uống thuốc'],
    ['mỗi thứ hai tư sáu lúc bảy giờ tối nhắc tôi tập gym', '25/12 19:00 | thứ hai, thứ tư và thứ sáu hằng tuần | tập gym'],
    ['nhắc tôi tập gym 7 giờ tối mỗi thứ 2, 4, 6', '25/12 19:00 | thứ hai, thứ tư và thứ sáu hằng tuần | tập gym'],
    ['nhắc tôi đổ rác mỗi thứ 2, 7 giờ tối', '28/12 19:00 | thứ hai hằng tuần | đổ rác'],
    ['nhắc tôi học lúc 8 giờ tối mỗi thứ ba và mỗi thứ năm', '29/12 20:00 | thứ ba và thứ năm hằng tuần | học'],
    ['chủ nhật nào cũng nhắc tôi gọi mẹ lúc 8 giờ tối', '27/12 20:00 | chủ nhật hằng tuần | gọi mẹ'],
    ['nhắc tôi gọi thầy Bảy 8 giờ tối mỗi thứ hai', '28/12 20:00 | thứ hai hằng tuần | gọi thầy Bảy'],
    ['nhắc tôi mỗi cuối tuần 8 giờ sáng dọn nhà', '26/12 08:00 | thứ bảy và chủ nhật hằng tuần | dọn nhà'],
    ['nhắc tôi đóng tiền ngày 5 và ngày 20 hằng tháng lúc 9 giờ sáng', '5/1 09:00 | ngày 5 và 20 hằng tháng | đóng tiền'],
    ['nhắc tôi đóng tiền ngày 5, 8 giờ sáng mỗi tháng', '5/1 08:00 | ngày 5 hằng tháng | đóng tiền'],
    ['nhắc tôi chốt chi tiêu cuối mỗi tháng', '31/12 08:00 | ngày 31 hằng tháng | chốt chi tiêu'],
    ['tạo lời nhắc đổ rác 21h mỗi thứ hai', '28/12 21:00 | thứ hai hằng tuần | đổ rác'],
    ['hẹn giờ 6 giờ sáng mỗi ngày', '26/12 06:00 | mỗi ngày | Báo thức'], // not a timer of six hours
    ['nhắc tôi mỗi ngày làm việc nhà lúc 7 giờ tối', '25/12 19:00 | mỗi ngày | làm việc nhà'],
    ['nhắc tôi uống 2 viên thuốc mỗi ngày lúc 8 giờ tối', '25/12 20:00 | mỗi ngày | uống 2 viên thuốc'],
    ['remind me to take out the trash at 9pm every monday and thursday', '28/12 21:00 | thứ hai và thứ năm hằng tuần | take out the trash'],
    ['every weekday at 7am remind me to stretch', '28/12 07:00 | thứ hai đến thứ sáu hằng tuần | stretch'],
  ])('"%s"', (said, want) => expect(read(said)).toBe(want));

  it('an hour without a part of the day does not depend on when it was said', () => {
    for (const h of [0, 7, 9, 14, 23]) {
      const now = new Date(2026, 11, 25, h, 5).getTime();
      expect(new Date(parseRepeating('nhắc tôi uống thuốc lúc 8 giờ mỗi ngày', now)!.at).getHours()).toBe(8);
      expect(new Date(parseRepeating('nhắc tôi uống nước 3 giờ mỗi ngày', now)!.at).getHours()).toBe(15);
      expect(new Date(parseRepeating('báo thức 5 giờ mỗi ngày', now)!.at).getHours()).toBe(5);
    }
  });

  it.each([
    'nhắc tôi uống thuốc mỗi ngày', // when?
    'nhắc tôi đổ rác mỗi thứ hai',
    'nhắc tôi nộp báo cáo hàng tuần lúc 8 giờ tối', // which day?
    'nhắc tôi đóng tiền hằng tháng',
    'nhắc tôi ngày 32 hằng tháng',
    'nhắc tôi uống thuốc 8 giờ sáng và 8 giờ tối mỗi ngày',
    'nhắc tôi uống thuốc 2 lần mỗi ngày',
    'nhắc tôi uống nước mỗi 2 tiếng',
    'nhắc tôi tưới cây hai ngày một lần lúc 7 giờ sáng',
    'nhắc tôi tưới cây cách ngày lúc 7 giờ sáng',
    'nhắc tôi thắp hương mùng một hằng tháng', // the lunar month?
    'nhắc tôi họp thứ hai đầu tiên của mỗi tháng lúc 9 giờ',
    'báo thức 6 giờ sáng mỗi ngày trừ ngày lễ',
    'báo thức 6 giờ trừ mai',
    'nhắc tôi sinh nhật mẹ ngày 5/1 hằng năm',
    'nhắc tôi uống thuốc 8 giờ tối từ thứ hai đến thứ năm', // this week only?
    'báo thức 6 giờ sáng ngày thường tuần sau',
    'báo thức 6 giờ sáng thứ hai và thứ năm',
    'nhắc tôi uống thuốc 8 giờ tối mỗi ngày trong tuần này',
    'từ mai mỗi ngày 8 giờ tối nhắc tôi uống thuốc',
    'nhắc tôi đổ rác 21h mỗi thứ hai, năm người họp',
    'hẹn giờ 10 phút mỗi ngày',
    'nhắc tôi mỗi khi trời mưa thì đóng cửa',
  ])('"%s": repeats, but when is not clear', (said) => expect(read(said)).toBeNull());

  it.each(['nhắc tôi nhận hàng ngày mai lúc 8 giờ', 'nhắc tôi đi lấy hàng sáng mai 9 giờ', 'nhắc tôi giao hàng thứ hai lúc 9 giờ', 'nhắc tôi 3 giờ chiều gọi mẹ', 'nhắc tôi 5 giờ chiều mua mỗi loại một cái', 'nhắc tôi thứ hai 9 giờ sáng nộp báo cáo', 'hẹn giờ 10 phút', 'huỷ nhắc 3', 'bật đèn'])('"%s" does not repeat', (said) => {
    expect(read(said)).toBeUndefined();
    expect(saysAgain(said)).toBe(false);
  });

  it('a question about repeating reminders, or "not any more", sets none', () => {
    for (const said of ['mỗi thứ hai em nhắc tôi gì', 'báo thức mỗi ngày của tôi là mấy giờ?', 'đừng nhắc tôi uống thuốc mỗi ngày nữa']) expect(read(said), said).toBeUndefined();
  });

  it('the 31st is the last day of a shorter month, and a time missed for months is not made up', () => {
    const next = (kind: string, from: Date, now = from) => new Date(nextRepeat(kind, from.getTime(), now.getTime())!).toString().slice(4, 21);
    let d = new Date(2027, 0, 31, 9, 0);
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) seen.push((d = new Date(nextRepeat('m31', d.getTime(), d.getTime())!)).toDateString().slice(4, 10));
    expect(seen).toEqual(['Feb 28', 'Mar 31', 'Apr 30', 'May 31']);
    expect(next('m30', new Date(2028, 0, 30, 9, 0))).toBe('Feb 29 2028 09:00');
    expect(next('m5', new Date(2027, 0, 5, 9, 0), new Date(2027, 3, 20, 7, 0))).toBe('May 05 2027 09:00');
    expect(next('w1,4', new Date(2026, 11, 28, 21, 0))).toBe('Dec 31 2026 21:00');
    expect(nextRepeat('x9', FRI, FRI)).toBeNull(); // a kind from a later version: rings once
  });

  it('a long sentence is read at once', () => {
    for (const s of ['mỗi thứ hai '.repeat(40), 'hàng '.repeat(100), 'nhắc tôi '.repeat(60), 'thứ hai, '.repeat(55), `nhắc tôi${' '.repeat(480)}mỗi`, 'mỗi ngày nào '.repeat(38), '8 giờ tối mỗi '.repeat(35)]) {
      const t0 = performance.now();
      for (const p of ['', 'nhắc tôi ', 'mỗi ']) parseRepeating(p + s, FRI);
      expect(performance.now() - t0, s.slice(0, 20)).toBeLessThan(300);
    }
  });
});
