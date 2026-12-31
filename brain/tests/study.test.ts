import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { Assistant } from '../src/assistant';
import { loadConfig } from '../src/config';
import { Store } from '../src/store';
import { Study, briefingParts, dayNote, parseAmount, parseStudy, partAsked, periodStart, planSessions, takeClassReminder, takeEveningMessage, vnd, readTimetable, saveRain, startsPlan } from '../src/study';
import { spokenNumbers } from '../src/text';
import { simRegistry } from '../bench/registry';
import { makeAgent, recordingBus } from './harness';

// Thursday 24 Dec 2026, 10:00 local time
const NOW = new Date(2026, 11, 24, 10, 0).getTime();
let seq = 0;
const owner = (text: string, remote = false) => ({ id: `S-${++seq}`, text, origin: 'owner' as const, ...(remote && { remote: true }) });

describe('brief 0047: parsing', () => {
  it.each([
    ['thứ sáu nộp báo cáo lab', { do: 'deadline_add', title: 'báo cáo lab', day: '2026-12-25' }],
    ['hạn đồ án 15/1', { do: 'deadline_add', title: 'đồ án', day: '2027-01-15' }],
    ['hạn nộp đồ án là 15/1', { do: 'deadline_add', title: 'đồ án', day: '2027-01-15' }],
    ['nộp bài tập mạng thứ 6 tuần sau', { do: 'deadline_add', title: 'bài tập mạng', day: '2027-01-01' }],
    ['mai nộp tiểu luận', { do: 'deadline_add', title: 'tiểu luận', day: '2026-12-25' }],
    ['ngày 28 nộp tiểu luận', { do: 'deadline_add', title: 'tiểu luận', day: '2026-12-28' }],
    ['thi giải tích chủ nhật', { do: 'deadline_add', title: 'thi giải tích', day: '2026-12-27' }],
    ['tuần này có hạn gì?', { do: 'deadline_list', from: '2026-12-24', to: '2026-12-27', label: 'Tuần này' }],
    ['deadline tuần sau', { do: 'deadline_list', from: '2026-12-28', to: '2027-01-03', label: 'Tuần sau' }],
    ['mai có thi không', { do: 'deadline_list', from: '2026-12-25', to: '2026-12-25', label: 'Mai' }],
    ['hạn sắp tới', { do: 'deadline_list', from: '2026-12-24', to: '2027-01-23', label: 'Sắp tới' }],
    ['đã nộp báo cáo lab rồi', { do: 'deadline_done', title: 'báo cáo lab' }],
    ['xoá hạn 3', { do: 'deadline_done', id: 3, dropped: true }],
    ['thứ 3 tiết 1-3 Giải tích phòng D9', { do: 'class_add', class: { weekday: 2, start: 420, end: 570, periods: '1-3', subject: 'Giải tích', room: 'D9' } }],
    ['T5 13h-15h Vật lý D3-201', { do: 'class_add', class: { weekday: 4, start: 780, end: 900, periods: null, subject: 'Vật lý', room: 'D3-201' } }],
    ['mai học gì', { do: 'class_list', when: '2026-12-25' }],
    ['giờ này học gì', { do: 'class_list', when: 'now' }],
    ['thứ 2 học gì', { do: 'class_list', when: '2026-12-28' }],
    ['thời khoá biểu', { do: 'class_list', when: 'week' }],
    ['xoá thời khoá biểu', { do: 'class_clear' }],
    ['ăn trưa 35k', { do: 'spend_add', amount: 35_000, note: 'ăn trưa', category: 'ăn uống' }],
    ['đổ xăng 50 nghìn', { do: 'spend_add', amount: 50_000, note: 'đổ xăng', category: 'đi lại' }],
    ['tiền trọ 2tr5', { do: 'spend_add', amount: 2_500_000, note: 'tiền trọ', category: 'nhà ở' }],
    ['mua sách hết 120k', { do: 'spend_add', amount: 120_000, note: 'mua sách', category: 'học tập' }],
    ['tuần này tiêu bao nhiêu?', { do: 'spend_sum', from: '2026-12-21', to: '2026-12-27', label: 'Tuần này' }],
    ['tháng này ăn uống hết bao nhiêu', { do: 'spend_sum', from: '2026-12-01', to: '2026-12-31', label: 'Tháng này', category: 'ăn uống' }],
    ['xoá khoản vừa rồi', { do: 'spend_undo' }],
  ])('%s', (text, call) => expect(parseStudy(text, NOW)).toEqual(call));

  it('leaves other commands alone', () => {
    for (const t of ['bật đèn', 'nhắc tôi thứ sáu nộp báo cáo', 'đổi 50k sang đô', '35k là bao nhiêu đô', 'chị bao nhiêu tuổi', 'mình cần tập trung 25 phút', 'hẹn giờ 10 phút', 'thêm lịch họp thứ sáu', 'xong việc 2', 'huỷ nhắc 3', 'kiểm tra giúp mình mấy cái repo rồi tắt đèn', 'kiểm tra cửa ngày mai', 'kể chuyện cười đi', 'phát nhạc 1000 năm'])
      expect(parseStudy(t, NOW), t).toBeNull();
  });

  describe('one subject of the timetable: is it that day, and when is it next', () => {
    const SUBJECTS = ['Cơ học', 'Giải tích', 'Vật lý', 'Toán tổ hợp', 'Hoá học'];
    const read = (t: string) => parseStudy(t, NOW, SUBJECTS); // Thursday 24 December, 10:00
    it.each([
      ['mai có Cơ học không', 'Cơ học', '2026-12-25'],
      ['mai có học Cơ học không?', 'Cơ học', '2026-12-25'],
      ['mai co co hoc khong', 'co hoc', '2026-12-25'],
      ['sáng mai tôi có Giải tích không em', 'Giải tích', '2026-12-25'],
      ['thứ hai có môn lý không', 'lý', '2026-12-28'],
      ['Giải tích mai có học không', 'Giải tích', '2026-12-25'],
      ['chiều nay có Vật lý không', 'Vật lý', '2026-12-24'],
      ['mai có hóa không', 'hóa', '2026-12-25'],
      ['có Giải tích hôm nay không', 'Giải tích', '2026-12-24'],
    ])('%s', (t, subject, day) => expect(read(t)).toMatchObject({ do: 'class_find', subject, from: day, to: day }));

    it.each([
      ['hôm nào có Giải tích', 'Giải tích'],
      ['bao giờ học Cơ học', 'Cơ học'],
      ['bao giờ lại có Vật lý nhỉ', 'Vật lý'],
      ['Giải tích học hôm nào', 'Giải tích'],
      ['thứ mấy có Giải tích?', 'Giải tích'],
      ['khi nao hoc giai tich', 'giai tich'],
    ])('%s', (t, subject) => expect(read(t)).toEqual({ do: 'class_find', subject, from: '2026-12-24' }));

    it('leaves every other question as it was', () => {
      expect(read('mai có mưa không')).toEqual({ do: 'rain_tomorrow' });
      for (const t of ['mai có học không', 'mai có môn gì', 'mai học gì', 'mai co hoc khong', 'mai có lớp không', 'mai có nghỉ Giải tích không']) expect(read(t), t).toMatchObject({ do: 'class_list' });
      for (const t of ['mai có mua không', 'mai có họp không', 'mai có Triết không', 'hôm nào có điểm Giải tích', 'bao giờ học Giải tích xong', 'hôm nào có mưa', 'mai có ai học Giải tích không', 'Giải tích là gì', 'bao giờ mới giỏi Giải tích', 'có Giải tích không']) expect(read(t), t).toBeNull();
      expect(read('bao giờ thi Giải tích')).toMatchObject({ do: 'deadline_list' });
      expect(parseStudy('mai có Cơ học không', NOW, [])).toBeNull();
    });

    it('answers from the timetable, with cancelled and moved classes and days off', async () => {
      const t = makeAgent({ deps: { now: () => NOW }, config: { ratePerMin: 100 } });
      const say = async (text: string) => (await t.agent.handle(owner(text))).answer;
      t.store.addClass({ weekday: 5, start: 420, end: 570, periods: null, subject: 'Giải tích', room: 'D9' });
      t.store.addClass({ weekday: 4, start: 540, end: 590, periods: null, subject: 'Cơ học', room: null });
      t.store.addClass({ weekday: 1, start: 780, end: 900, periods: null, subject: 'Vật lý', room: 'D3' });
      expect(await say('mai có Giải tích không')).toBe('Có, 7:00 Giải tích, phòng D9.');
      expect(await say('mai có Cơ học không')).toBe('Không, mai sếp không có Cơ học; buổi tới là thứ năm 31/12 9:00.');
      expect(await say('hôm nay có cơ học không')).toBe('Có, 9:00 Cơ học (đã xong).');
      expect(await say('bao giờ học Vật lý')).toBe('Buổi Vật lý tới là thứ hai 13:00, phòng D3.');
      expect(await say('tuần sau có Giải tích không')).toBe('Có, thứ sáu 1/1 7:00 Giải tích, phòng D9.');
      await say('mai nghỉ Giải tích');
      expect(await say('mai có Giải tích không')).toBe('Không, mai Giải tích được nghỉ; buổi tới là thứ sáu 1/1 7:00.');
      await say('thứ hai Vật lý dời sang 15 giờ phòng D5');
      expect(await say('hôm nào có Vật lý')).toBe('Buổi Vật lý tới là thứ hai 15:00, phòng D5.');
      t.store.setDaysOff([], [{ from: '2026-12-31', to: '2027-01-08', name: null }]);
      expect(await say('hôm nào có Giải tích')).toBe('Buổi Giải tích tới là thứ sáu 15/1 7:00, phòng D9.');
      expect(await say('hôm nào có Cơ học')).toBe('Buổi Cơ học tới là thứ năm 14/1 9:00.');
      expect(t.llm.calls).toBe(0);
    });
  });

  it('rain past tomorrow: said to be unknown, never the room or today', async () => {
    for (const t of ['ngày kia có mưa không', 'thứ hai có mưa không?', 'trời ngày mốt có mưa không', 'chiều thứ bảy có mưa không nhỉ']) expect(parseStudy(t, NOW), t).toEqual({ do: 'rain_later' });
    expect(parseStudy('thứ sáu có mưa không', NOW)).toEqual({ do: 'rain_tomorrow' });
    for (const t of ['ngày kia có mua không', 'hôm nay có mưa không', 'ngày kia mưa thì ở nhà']) expect(parseStudy(t, NOW), t).toBeNull();
    const t = makeAgent({ deps: { now: () => NOW } });
    expect((await t.agent.handle(owner('ngày kia có mưa không'))).answer).toBe('Em chỉ có dự báo của hôm nay và ngày mai, sếp ạ.');
    expect(t.llm.calls).toBe(0);
  });

  it('words that only fold to "môn", "thi", "hạn", "tiết", "lớp", "có học": not the timetable or a deadline', () => {
    for (const t of ['mai ăn món gì ngon', 'mai an mon gi', 'tối nay nấu món gì nhỉ', 'có món gì ngon hôm nay', 'co mon gi ngon hom nay', 'chơi môn gì', 'nếu mai mưa thì ở nhà', 'mai thì sao', 'mai thi sao', 'neu mai mua thi o nha', 'mai ranh thi di xem phim', 'neu thu 6 troi dep thi di bien', 'giới hạn của hàm số là gì', 'làm sao hạn chế mụn', 'hạn hán ở miền Tây thế nào', 'hôm nay thời tiết gì lạ thế', 'tháng này có tiết kiệm được gì không', 'chiều nay có tiết mục gì', 'mai có lợp mái không', 'có lốp xe nào tốt không', 'cơ học là gì', 'ổn 30 phút nữa nhé'])
      expect(parseStudy(t, NOW, ['Giải tích']), t).toBeNull();
    for (const t of ['mai có môn gì', 'mai co mon gi', 'hom nay hoc mon gi', 'mai có tiết không', 'mai co lop khong', 'mai có học không']) expect(parseStudy(t, NOW), t).toMatchObject({ do: 'class_list' });
    for (const t of ['mai thi giai tich', 'giai tich thi thu 6', 'thu 6 toi thi giai tich', 'ngay 8/1 thi triet', 'tuan sau thi cuoi ky giai tich']) expect(parseStudy(t, NOW), t).toMatchObject({ do: 'deadline_add' });
    expect(parseStudy('học thì hiện tại đơn 45 phút', NOW)).toEqual({ do: 'session_start', subject: 'thì hiện tại đơn', minutes: 45 });
  });

  it('reads amounts in đồng', () => {
    const a = (s: string) => parseAmount(s)?.amount;
    expect([a('35k'), a('50 nghin'), a('2tr5'), a('1 trieu 2'), a('1tr200'), a('1,5tr'), a('35.000d'), a('35000'), a('5 cu'), a('1 trieu 200 nghin'), a('1 trieu 50 nghin')]).toEqual([35_000, 50_000, 2_500_000, 1_200_000, 1_200_000, 1_500_000, 35_000, 35_000, 5_000_000, 1_200_000, 1_050_000]);
    expect(a('25')).toBeUndefined();
    expect([vnd(35_000), vnd(1_250_000), vnd(35_500)]).toEqual(['35 nghìn', '1,25 triệu', '35,5 nghìn']);
    expect([periodStart(1), periodStart(4), periodStart(7), periodStart(13)]).toEqual([420, 570, 750, 1080]);
  });

  it('reads a pasted timetable line by line', () => {
    const c = parseStudy('Thời khoá biểu HK2:\nThứ 2 tiết 1-3 Giải tích phòng D9\nT4 13h-15h30 Vật lý D3-201\nthứ 6 tiết 7-9 Lập trình C (B1-203)', NOW);
    expect(c).toMatchObject({ do: 'class_paste', unread: ['Thời khoá biểu HK2:'] });
    expect(c?.do === 'class_paste' && c.classes.map((k) => [k.weekday, k.subject, k.room])).toEqual([[1, 'Giải tích', 'D9'], [3, 'Vật lý', 'D3-201'], [5, 'Lập trình C', 'B1-203']]);
  });
});

describe('roadmap 2.1: said aloud', () => {
  it('reads number words only where they are a number', () => {
    for (const [said, digits] of [
      ['tiết một đến ba', 'tiết 1 đến 3'],
      ['tiết mười đến tiết mười hai', 'tiết 10 đến tiết 12'],
      ['ngày mười lăm tháng một', 'ngày 15 tháng 1'],
      ['ngày hai mươi tư tháng tư', 'ngày 24 tháng 4'],
      ['bảy giờ rưỡi đến chín giờ', '7 giờ 30 đến 9 giờ'],
      ['hai trăm nghìn', '200 nghìn'],
      ['một trăm hai mươi nghìn', '120 nghìn'],
      ['ba trăm linh hai', '302'],
      ['ba lăm nghìn', '35 nghìn'],
      ['năm chục nghìn', '50 nghìn'],
      ['hai triệu rưỡi', '2 triệu 5'],
      ['một triệu hai trăm nghìn', '1 triệu 200 nghìn'],
      ['thứ hai mười giờ', 'thứ hai 10 giờ'],
    ])
      expect(spokenNumbers(said!), said).toBe(digits);
    // a weekday, a father, a year, "about two or three", an unclear amount, a book: left as said
    for (const t of ['thứ ba', 'ba tôi gọi chưa', 'năm nay', 'mười năm nữa', 'hai ba cái', 'đầu tư', 'giải tích hai', 'một trăm hai nghìn', 'kể chuyện một nghìn lẻ một đêm', 'ngày mốt'])
      expect(spokenNumbers(t), t).toBe(t);
  });

  const calculus = { do: 'class_add', class: { weekday: 2, start: 420, end: 570, periods: '1-3', subject: 'giải tích', room: 'D9' } };
  it.each([
    ['thứ ba tiết một đến ba giải tích phòng D9', calculus],
    ['thứ ba từ tiết một đến tiết ba môn giải tích ở phòng D9', calculus],
    ['thứ năm bảy giờ rưỡi đến chín giờ vật lý', { do: 'class_add', class: { weekday: 4, start: 450, end: 540, periods: null, subject: 'vật lý', room: null } }],
    ['thứ hai 13 giờ đến 15 giờ tin học', { do: 'class_add', class: { weekday: 1, start: 780, end: 900, periods: null, subject: 'tin học', room: null } }],
    ['mai mấy giờ vào học', { do: 'class_list', when: '2026-12-25' }],
    ['thứ hai mấy giờ tôi vào học?', { do: 'class_list', when: '2026-12-28' }],
    ['sáng mai học lúc mấy giờ', { do: 'class_list', when: '2026-12-25' }],
    ['thứ sáu tới tôi phải nộp bài tập lớn', { do: 'deadline_add', title: 'bài tập lớn', day: '2026-12-25' }],
    ['tôi phải nộp bài tập lớn thứ sáu tới', { do: 'deadline_add', title: 'bài tập lớn', day: '2026-12-25' }],
    ['thứ sáu này mình cần nộp báo cáo lab', { do: 'deadline_add', title: 'báo cáo lab', day: '2026-12-25' }],
    ['thứ sáu tôi phải nộp cơ sở dữ liệu', { do: 'deadline_add', title: 'cơ sở dữ liệu', day: '2026-12-25' }],
    // said on a Thursday: "thứ năm tới" is next week's, "thứ năm tôi…" is not
    ['thứ năm tới nộp tiểu luận', { do: 'deadline_add', title: 'tiểu luận', day: '2026-12-31' }],
    ['thứ năm tôi phải nộp tiểu luận', { do: 'deadline_add', title: 'tiểu luận', day: '2026-12-24' }],
    ['thứ năm tới có hạn gì', { do: 'deadline_list', from: '2026-12-31', to: '2026-12-31', label: 'Thứ năm 31/12' }],
    ['ngày mười lăm tháng một nộp đồ án', { do: 'deadline_add', title: 'đồ án', day: '2027-01-15' }],
    ['hạn nộp đồ án là ngày mười lăm tháng một năm 2027', { do: 'deadline_add', title: 'đồ án', day: '2027-01-15' }],
    ['ngày ba tháng năm nộp tiểu luận', { do: 'deadline_add', title: 'tiểu luận', day: '2027-05-03' }],
    ['nộp bài tập chương ba thứ hai', { do: 'deadline_add', title: 'bài tập chương ba', day: '2026-12-28' }],
    ['mua sách hết hai trăm nghìn', { do: 'spend_add', amount: 200_000, note: 'mua sách', category: 'học tập' }],
    ['đổ xăng năm chục', { do: 'spend_add', amount: 50_000, note: 'đổ xăng', category: 'đi lại' }],
    ['ăn trưa ba lăm nghìn', { do: 'spend_add', amount: 35_000, note: 'ăn trưa', category: 'ăn uống' }],
    ['tiền trọ hai triệu rưỡi', { do: 'spend_add', amount: 2_500_000, note: 'tiền trọ', category: 'nhà ở' }],
    ['đóng học phí một triệu năm mươi nghìn', { do: 'spend_add', amount: 1_050_000, note: 'đóng học phí', category: 'học tập' }],
  ])('%s', (text, call) => expect(parseStudy(text, NOW)).toEqual(call));

  it('still leaves other sentences alone', () => {
    for (const t of ['ba tôi gọi chưa', 'năm nay tôi hai mươi tuổi', 'kể chuyện một nghìn lẻ một đêm', 'bật đèn ba phút', 'tăng âm lượng youtube lên năm chục', 'đọc trang một trăm', 'ông An năm chục tuổi', 'mua năm chục quả trứng', 'năm sau tôi thi tốt nghiệp', 'tháng năm này nóng không', 'mấy giờ rồi', 'nhắc tôi ba giờ chiều nộp báo cáo', 'mấy giờ học bài thì tốt'])
      expect(parseStudy(t, NOW), t).toBeNull();
  });
});

describe('brief 0047: through the agent, no AI', () => {
  it('a deadline: stored with two reminders, listed, done cancels them', async () => {
    const t = makeAgent({ deps: { now: () => NOW } });
    const say = async (text: string) => (await t.agent.handle(owner(text))).answer;
    expect(await say('hạn đồ án 15/1')).toBe('Đã ghi hạn #1: đồ án, thứ sáu 15/1 (còn 22 ngày). Em sẽ nhắc 20 giờ hôm trước và 7 giờ sáng hôm đó.');
    expect(t.store.pendingReminders().map((r) => [new Date(r.at).toLocaleString('en-GB'), r.text])).toEqual([
      ['14/01/2027, 20:00:00', 'Mai là hạn: đồ án'],
      ['15/01/2027, 07:00:00', 'Hôm nay là hạn: đồ án'],
    ]);
    expect(await say('thứ sáu nộp báo cáo lab')).toContain('#2: báo cáo lab, thứ sáu 25/12 (mai).');
    expect(await say('tuần này có hạn gì')).toBe('Tuần này có 1 hạn: #2 báo cáo lab, thứ sáu 25/12 (mai).');
    expect(await say('đã nộp đồ án')).toBe('Xong hạn đồ án. Em đã bỏ lời nhắc của nó.');
    expect(t.store.pendingReminders().map((r) => r.text)).toEqual(['Mai là hạn: báo cáo lab', 'Hôm nay là hạn: báo cáo lab']);
    expect(await say('tuần sau có hạn gì')).toBe('Tuần sau không có hạn nào, sếp ạ.');
    expect(t.llm.calls).toBe(0);
  });

  it('"xong việc …" crosses off the to-do, whatever deadline or amount its name holds; nothing is added', async () => {
    const t = makeAgent({ deps: { now: () => NOW }, config: { ratePerMin: 100 } });
    const say = async (text: string) => (await t.agent.handle(owner(text))).answer;
    const kept = () => [t.store.deadlines('2000-01-01', '9999-12-31').map((d) => d.title), t.store.spends(50).map((s) => s.note), t.store.pendingReminders().length];
    const todo = () => t.store.listItems('todo').map((i) => i.text);
    for (const name of ['nộp báo cáo thứ sáu', 'đóng tiền điện 500k', 'hỏi hạn nộp là bao giờ?', 'đổi lịch Giải tích'])
      for (const verb of ['xong việc', 'đã xong việc', 'làm xong việc', 'hoàn thành việc', 'xoá việc', 'bỏ việc']) {
        t.store.addListItem('todo', name, NOW);
        expect(await say(`${verb} ${name}`), `${verb} ${name}`).toContain('Xong việc: ');
        expect(todo()).toEqual([]);
        expect(await say(`${verb} ${name}`)).toContain('Không thấy'); // not on the list: said, nothing added
      }
    expect(kept()).toEqual([[], [], 0]);
    // one name holds the other: each sentence takes its own
    for (const [first, second] of [['mua sữa', 'mua sữa chua'], ['mua sữa chua', 'mua sữa'], ['nhà', 'việc nhà'], ['việc nhà', 'nhà']] as const) {
      t.store.addListItem('todo', first, NOW);
      t.store.addListItem('todo', second, NOW);
      await say(`xong việc ${second}`);
      expect(todo()).toEqual([first]);
      await say(`xong việc ${first}`);
      expect(todo()).toEqual([]);
    }
    // the word alone changes nothing: the verb must stand first and "việc" right after it
    await say('nộp báo cáo công việc thứ sáu');
    await say('ăn trưa bàn việc 35k');
    await say('hạn xong việc nhóm 15/1');
    expect(kept().slice(0, 2)).toEqual([['báo cáo công việc', 'xong việc nhóm'], ['ăn trưa bàn việc']]);
    expect(await say('xoá khoản chi vừa rồi')).toContain('ăn trưa bàn việc');
    const [a, b] = t.store.deadlines('2000-01-01', '9999-12-31');
    await say(`xong hạn ${a!.id}`);
    await say(`bỏ hạn ${b!.title}`);
    expect(kept()).toEqual([[], [], 0]);
    expect(t.llm.calls).toBe(0);
  });

  it('"thêm việc …" goes on the to-do list, whatever deadline or amount it holds; "thêm hạn …" and "thêm lịch …" do not', async () => {
    const t = makeAgent({ deps: { now: () => NOW }, config: { ratePerMin: 100 } });
    const say = async (text: string) => (await t.agent.handle(owner(text))).answer;
    await say('thêm việc đóng tiền điện 500k');
    await say('thêm việc nộp báo cáo thứ sáu');
    await say('thêm việc: hỏi hạn nộp là bao giờ?'); // as the admin page says it
    await say('ghi việc mua bánh 35k');
    expect(t.store.listItems('todo').map((i) => i.text)).toEqual(['đóng tiền điện 500k', 'nộp báo cáo thứ sáu', 'hỏi hạn nộp là bao giờ?', 'mua bánh 35k']);
    expect([t.store.deadlines('2000-01-01', '9999-12-31'), t.store.spends(50), t.store.pendingReminders()]).toEqual([[], [], []]);
    expect(t.llm.calls).toBe(0);
    expect(parseStudy('thêm hạn đồ án 15/1', NOW)).toMatchObject({ do: 'deadline_add', day: '2027-01-15' });
    expect(parseStudy('thêm lịch nộp báo cáo thứ sáu', NOW)).toBeNull(); // the calendar's
  });

  it('"thêm … vào việc cần làm" and the shopping list keep an item with a day or an amount', async () => {
    const t = makeAgent({ deps: { now: () => NOW }, config: { ratePerMin: 100 } });
    const say = async (text: string) => (await t.agent.handle(owner(text))).answer;
    await say('thêm nộp báo cáo thứ sáu vào việc cần làm');
    await say('ghi đóng tiền điện 500k vào danh sách việc cần làm.');
    await say('thêm việc đóng học phí 1,5 triệu');
    await say('thêm sữa 35k vào danh sách mua sắm');
    expect(t.store.listItems('todo').map((i) => i.text)).toEqual(['nộp báo cáo thứ sáu', 'đóng tiền điện 500k', 'đóng học phí 1,5 triệu']);
    expect(await say('xoá sữa 35k khỏi danh sách mua sắm')).toContain('Đã gạch sữa 35k');
    expect([t.store.deadlines('2000-01-01', '9999-12-31'), t.store.spends(50), t.store.pendingReminders()]).toEqual([[], [], []]);
    expect(t.llm.calls).toBe(0);
  });

  it('a spending limit is not kept: said so, and nothing is recorded', async () => {
    const t = makeAgent({ deps: { now: () => NOW }, config: { ratePerMin: 100 } });
    for (const text of ['đặt hạn mức tháng này 3 triệu', 'hạn mức chi tiêu tháng này là 3 triệu', 'dat han muc 3 trieu', 'đặt ngân sách ăn uống 1,5 triệu', 'đặt giới hạn chi tiêu 500k', 'tháng này chỉ được tiêu 3 triệu', 'tháng này tiêu tối đa ba triệu', 'hạn mức tháng này còn bao nhiêu'])
      expect((await t.agent.handle(owner(text))).answer, text).toContain('Em chưa đặt được hạn mức');
    expect([t.store.deadlines('2000-01-01', '9999-12-31'), t.store.spends(50)]).toEqual([[], []]);
    expect(t.llm.calls).toBe(0);
    for (const text of ['ngân sách nhà nước là gì', 'hạn mức AI hôm nay còn bao nhiêu']) expect(parseStudy(text, NOW)?.do, text).not.toBe('spend_limit');
    expect(parseStudy('ăn trưa chỉ hết 35k', NOW)).toMatchObject({ do: 'spend_add', amount: 35_000 });
  });

  it('a question about a day two days off or a date is about that day, not today', () => {
    const when = (text: string) => { const c = parseStudy(text, NOW); return c?.do === 'class_list' ? c.when : c?.do === 'deadline_list' ? `${c.from} ${c.label}` : c; };
    expect(['ngày kia học gì', 'ngày mốt học gì', 'hôm kia học gì', 'ngày 28 học gì', '28/12 có lớp không', 'ngày 4 tháng 1 học gì'].map(when)).toEqual(['2026-12-26', '2026-12-26', '2026-12-22', '2026-12-28', '2026-12-28', '2027-01-04']);
    expect(['hôm nay học gì', 'mai học gì', 'tiết 1-3 học gì', 'thời khoá biểu'].map(when)).toEqual(['2026-12-24', '2026-12-25', '2026-12-24', 'week']);
    expect(when('ngày kia có hạn gì')).toBe('2026-12-26 Ngày kia');
  });

  it('the timetable: add, ask by day and by the clock, clear', async () => {
    const t = makeAgent({ deps: { now: () => NOW } }); // Thursday 10:00
    const say = async (text: string) => (await t.agent.handle(owner(text))).answer;
    expect(await say('thứ 5 tiết 1-3 Giải tích phòng D9')).toBe('Đã thêm vào thời khoá biểu: thứ năm 7:00–9:30 Giải tích phòng D9 (tiết 1-3).');
    expect(await say('T5 9h30-11h Vật lý D3-201')).toBe('Đã thêm vào thời khoá biểu: thứ năm 9:30–11:00 Vật lý phòng D3-201.');
    expect(await say('thứ 6 tiết 7-9 Lập trình C')).toContain('thứ sáu 12:30–15:00 Lập trình C');
    expect(await say('giờ này học gì')).toBe('Giờ này sếp học Vật lý ở phòng D3-201, tới 11:00.');
    expect(await say('mai học gì')).toBe('Mai sếp có 1 lớp: 12:30–15:00 Lập trình C (tiết 7-9).');
    expect(await say('thứ 2 học gì')).toBe('Thứ hai sếp không có lớp nào.');
    expect(await say('thời khoá biểu')).toMatch(/^Thứ năm: 7:00–9:30 Giải tích .*\. Thứ sáu: 12:30–15:00 Lập trình C/);
    expect(await say('T5 9h30-11h Hoá học D5')).toBe('Đã thêm vào thời khoá biểu: thứ năm 9:30–11:00 Hoá học phòng D5. Lớp này thay lớp cũ cùng giờ: 9:30–11:00 Vật lý phòng D3-201.');
    await say('T5 9h30-11h Vật lý D3-201');
    expect(await say('xoá môn Vật lý')).toBe('Đã xoá 1 lớp Vật lý.');
    expect(await say('xoá thời khoá biểu')).toBe('Đã xoá cả thời khoá biểu (2 lớp).');
    expect(await say('mai học gì')).toMatch(/^Em chưa có thời khoá biểu/);
    expect(t.llm.calls).toBe(0);
  });

  it('spending: logged with a category, summed by period and category, undone; from Telegram too', async () => {
    let now = new Date(2026, 11, 23, 12, 0).getTime(); // Wednesday
    const t = makeAgent({ deps: { now: () => now } });
    const say = async (text: string, remote = false) => (await t.agent.handle(owner(text, remote))).answer;
    expect(await say('ăn trưa 35k')).toBe('Đã ghi 35 nghìn ăn trưa (ăn uống). Tháng này sếp đã tiêu 35 nghìn.');
    now = NOW;
    expect(await say('đổ xăng 50 nghìn', true)).toBe('Đã ghi 50 nghìn đổ xăng (đi lại). Tháng này sếp đã tiêu 85 nghìn.');
    expect(await say('cafe 25k')).toContain('(ăn uống)');
    expect(await say('hôm nay tiêu bao nhiêu')).toBe('Hôm nay sếp tiêu 75 nghìn: đi lại 50 nghìn, ăn uống 25 nghìn.');
    expect(await say('tháng này ăn uống hết bao nhiêu')).toBe('Tháng này sếp tiêu cho ăn uống 60 nghìn, 2 lần.');
    expect(await say('xoá khoản vừa rồi')).toBe('Đã xoá khoản 25 nghìn cafe.');
    expect(await say('tuần này tiêu bao nhiêu', true)).toBe('Tuần này sếp tiêu 85 nghìn: đi lại 50 nghìn, ăn uống 35 nghìn.');
    expect(await say('tháng trước tiêu bao nhiêu')).toBe('Tháng trước sếp chưa ghi khoản chi nào.');
    expect(t.llm.calls).toBe(0);
  });

  it("keeps the owner's spending, classes and deadlines out of docker's log", async () => {
    const lines: string[] = [];
    const t = makeAgent({ deps: { now: () => NOW, log: (m) => lines.push(m) } });
    for (const said of ['ăn trưa 35k', 'hạn đồ án 15/1', 'tháng này tiêu bao nhiêu']) await t.agent.handle(owner(said));
    const log = lines.filter((l) => l.includes(' LLM, '));
    expect(log).toHaveLength(3);
    for (const l of log) expect(l).toMatch(/"<\d+ chars>" -> <\d+ chars>$/);
  });

  it('keeps the answers out of the conversation the AI sees, and a guest cannot use it', async () => {
    const t = makeAgent({ deps: { now: () => NOW } });
    await t.agent.handle(owner('ăn trưa 35k'));
    const guest = await t.agent.handle({ id: 'G-1', text: 'ăn trưa 35k', origin: 'owner', speaker: 'unknown' });
    expect(guest.calls.some((c) => c.name === 'study')).toBe(false);
    expect(t.store.spendTotal(0, NOW + 1)).toBe(35_000);
  });
});

describe('brief 0047: the morning briefing', () => {
  it("names today's classes and the deadlines of the next 3 days", () => {
    const store = new Store(':memory:');
    store.addClass({ weekday: 4, start: 420, end: 570, periods: '1-3', subject: 'Giải tích', room: 'D9' });
    store.addDeadline('báo cáo lab', '2026-12-25', [], NOW);
    store.addDeadline('đồ án', '2027-01-15', [], NOW);
    const config = { ...loadConfig({ LLM_ROUTER: 'mock' }), lang: 'vi' as const };
    const a = new Assistant({ bus: recordingBus().bus, registry: simRegistry(), store, config, google: null, now: () => NOW });
    const { speech } = a.briefing('vi');
    expect(speech).toContain('Hôm nay có 1 lớp: 7:00 Giải tích phòng D9.');
    expect(speech).toContain('Hạn: báo cáo lab 25/12.');
    expect(speech).not.toContain('đồ án');
  });
});

describe('the first greeting of a morning', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 24, h, m).getTime(); // a Thursday
  const setup = (h: number, m = 0) => {
    let now = at(h, m);
    const t = makeAgent({ deps: { now: () => now }, config: { ratePerMin: 100 } });
    return { ...t, clock: (h: number, m = 0) => (now = at(h, m)), say: async (text: string) => (await t.agent.handle(owner(text))).answer };
  };
  const short = 'Chào buổi sáng sếp, em nghe đây.';

  it('reads the first class with its room, rain and the nearest deadline; a later one only greets', async () => {
    const t = setup(6, 30);
    t.store.addClass({ weekday: 4, start: 420, end: 570, periods: null, subject: 'Giải tích', room: 'D9' });
    t.store.addClass({ weekday: 4, start: 780, end: 900, periods: null, subject: 'Vật lý', room: null });
    t.store.addDeadline('đồ án', '2027-01-02', [], NOW);
    t.store.addDeadline('báo cáo lab', '2026-12-25', [], NOW);
    saveRain(t.store, [{ at: at(6), pct: 99 }, { at: at(14), pct: 70 }, { at: at(25), pct: 99 }], at(6));
    expect(await t.say('Hey Vegas, chào buổi sáng')).toBe('Chào buổi sáng sếp, hôm nay sếp có 2 lớp, đầu tiên là 7:00 Giải tích, phòng D9. Hôm nay có thể mưa, khả năng cao nhất 70% vào khoảng 14 giờ, sếp mang áo mưa nhé. Hạn gần nhất là báo cáo lab, thứ sáu 25/12 (mai).');
    expect(await t.say('tôi dậy rồi')).toBe(short);
    expect(t.llm.calls).toBe(0);
  });

  it('"tôi dậy rồi" too; before 11:00 only; with nothing to tell it greets', async () => {
    const late = setup(11);
    late.store.addDeadline('đồ án', '2026-12-25', [], NOW);
    expect(await late.say('tôi dậy rồi')).toBe('Chào buổi trưa sếp, em nghe đây.');
    expect(await setup(8).say('xin chào')).toBe(short);
    const t = setup(8);
    t.store.addClass({ weekday: 4, start: 420, end: 570, periods: null, subject: 'Giải tích', room: 'D9' });
    t.store.addClass({ weekday: 4, start: 780, end: 900, periods: null, subject: 'Vật lý', room: null });
    expect(await t.say('tôi dậy rồi')).toBe('Chào buổi sáng sếp, hôm nay sếp còn 1 lớp: 13:00 Vật lý.');
    expect(t.llm.calls + late.llm.calls).toBe(0);
  });

  it('the briefing keeps every deadline and whole sentences, however much there is', () => {
    const store = new Store(':memory:');
    for (const h of [7, 9, 13, 15]) store.addClass({ weekday: 4, start: h * 60, end: h * 60 + 60, periods: null, subject: `Môn học có tên rất dài số ${h}`, room: 'Hội trường lớn A2' });
    for (const d of ['2026-12-25', '2026-12-26', '2026-12-27']) store.addDeadline('báo cáo thí nghiệm vật lý đại cương', d, [], NOW);
    for (const n of [1, 2, 3, 4]) store.addListItem('todo', `một việc cần làm có tên khá dài, số ${n}`, NOW);
    const a = new Assistant({ bus: recordingBus().bus, registry: simRegistry(), store, config: { ...loadConfig({ LLM_ROUTER: 'mock' }), lang: 'vi' as const }, google: null, now: () => at(6) });
    a.weather = { tempC: 24, minC: 22, maxC: 29, rainPct: 100, rain12hPct: 100, days: [], hours: [], code: 45 };
    const { speech, scene } = a.briefing('vi');
    expect(speech.length).toBeLessThanOrEqual(300);
    expect(speech).toMatch(/^Chào buổi sáng\. Hôm nay có 4 lớp: .+ Trời .+ khả năng mưa 100%\. Hạn: .+ 25\/12, .+ 26\/12, .+ 27\/12\.$/);
    expect((scene.data as { summary: string }).summary).toMatch(/%\.$/);
  });
});

describe('brief 0049: the study plan', () => {
  const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime();
  const due = (id: number, day: string) => ({ id, day });
  const show = (ss: { id: number; at: number }[]) => ss.map((x) => `${x.id}: ${new Date(x.at).getDate()} ${new Date(x.at).getHours()}:${String(new Date(x.at).getMinutes()).padStart(2, '0')}`);

  it('reads the three sentences, before the timetable', () => {
    for (const t of ['lập kế hoạch học', 'Lập kế hoạch học đi', 'xếp lại kế hoạch học cho tôi', 'lên kế hoạch học tập']) expect(parseStudy(t, NOW), t).toEqual({ do: 'plan' });
    for (const t of ['kế hoạch học của tôi', 'kế hoạch học có gì?', 'xem kế hoạch học']) expect(parseStudy(t, NOW), t).toEqual({ do: 'plan_list' });
    for (const t of ['xoá kế hoạch học', 'huỷ kế hoạch học']) expect(parseStudy(t, NOW), t).toEqual({ do: 'plan_clear' });
    for (const t of ['lịch học', 'thời khoá biểu']) expect(parseStudy(t, NOW), t).toEqual({ do: 'class_list', when: 'week' });
    for (const t of ['lập kế hoạch học tiếng Anh trong 3 tháng', 'kế hoạch học bổng là gì']) expect(parseStudy(t, NOW), t).toBeNull();
  });

  it('two hours for each deadline, on different days, away from the classes', () => {
    expect(show(planSessions([due(1, '2026-12-26'), due(2, '2026-12-28')], () => [], [], NOW))).toEqual(['1: 24 19:30', '1: 25 19:30', '2: 26 19:30', '2: 27 19:30']);
    // an evening class on Friday: 19:30 and 20:45 are too close to it
    expect(show(planSessions([due(1, '2026-12-26')], (d) => (new Date(d).getDay() === 5 ? [{ start: 1080, end: 1230 }] : []), [], NOW))).toEqual(['1: 24 19:30', '1: 25 14:00']);
    // due tomorrow: both today; two deadlines never share an hour, and a day has two sessions at most
    expect(show(planSessions([due(1, '2026-12-25'), due(2, '2026-12-25')], () => [], [], NOW))).toEqual(['1: 24 19:30', '1: 24 20:45']);
    expect(show(planSessions([due(1, '2026-12-26')], () => [], [at(24, 19, 30)], NOW))).toEqual(['1: 24 20:45', '1: 25 19:30']);
    expect(show(planSessions([due(1, '2026-12-26')], () => [], [at(24, 19, 30), at(24, 20, 45)], NOW))).toEqual(['1: 25 19:30', '1: 25 20:45']);
    expect(planSessions([due(1, '2026-12-25')], () => [], [], at(24, 21))).toEqual([]);
    expect(show(planSessions([due(1, '2026-12-25')], () => [], [], at(24, 19)))).toEqual(['1: 24 20:45']);
  });

  const setup = async (...said: string[]) => {
    const clock = { now: NOW };
    const lines: string[] = [];
    const t = makeAgent({ deps: { now: () => clock.now, log: (m) => lines.push(m) } });
    const say = async (text: string, remote = false) => (await t.agent.handle(owner(text, remote))).answer;
    for (const x of said) await say(x);
    const plan = () => t.store.pendingReminders().filter((r) => r.text.startsWith('Đến giờ')).map((r) => `${new Date(r.at).getDate()} ${new Date(r.at).toTimeString().slice(0, 5)} ${r.text}`);
    return { ...t, clock, lines, say, plan };
  };
  it('a pasted timetable: tabs, commas and semicolons; what is not read stays word for word', () => {
    const rows = (t: string) => { const c = parseStudy(t, NOW); return c?.do === 'class_paste' ? [c.classes.map((k) => `${k.weekday} ${k.start}-${k.end} ${k.subject} ${k.room}`), c.unread] : c; };
    const two = ['1 420-570 Giải tích D9', '3 780-930 Vật lý D3-201'];
    expect(rows('Thứ 2\ttiết 1-3\tGiải tích\tD9\r\nThứ 4\t13h-15h30\tVật lý\tD3-201')).toEqual([two, []]);
    expect(rows('Thứ 2, tiết 1-3, Giải tích, phòng D9; Thứ 4, 13:00-15:30, Vật lý, D3-201')).toEqual([two, []]);
    // the same line twice is one class; another class at the same start is not dropped in silence
    expect(rows('T2 tiết 1-3 Giải tích D9;  T2 tiết 1-3 giải tích D9; T2 tiết 1-2 Hoá D5; Tuần 1-8!')).toEqual([two.slice(0, 1), ['T2 tiết 1-2 Hoá D5', 'Tuần 1-8!']]);
    // a shape that is not read is answered here, never by an AI; other text is not a timetable
    expect(rows('Thứ 2 | Giải tích\nThứ 3 | Vật lý')).toEqual([[], ['Thứ 2 | Giải tích', 'Thứ 3 | Vật lý']]);
    expect(parseStudy('thứ 2 nộp bài lab\nthứ 3 thi toán', NOW)).toBeNull();
    expect(parseStudy('mua sữa; mua trứng', NOW)).toBeNull();
    expect(parseStudy('ăn trưa 35k; no quá', NOW)).toMatchObject({ do: 'spend_add', amount: 35_000 });
  });

  it('a pasted timetable with the weekday as a heading', async () => {
    const row = (r: { classes: { weekday: number; start: number; subject: string; room: string | null }[]; unread: string[] }) => [r.classes.map((k) => `${k.weekday} ${k.start} ${k.subject} ${k.room}`), r.unread];
    const box = (t: string) => row(readTimetable(t));
    const chat = (t: string) => { const c = parseStudy(t, NOW); return c?.do === 'class_paste' ? row(c) : c; };
    const both = (t: string, want: unknown) => { expect(box(t)).toEqual(want); expect(chat(t)).toEqual(want); };

    both('TKB\nThứ 2\ntiết 1-3 Giải tích phòng D9\n7h30-9h Vật lý D5\n\nThứ ba:\nSáng:\n- tiết 1-3 Hoá D1\nT4\n• tiết 4 Triết\n**CN**\n13h-15h Bơi B2', [['1 420 Giải tích D9', '1 450 Vật lý D5', '2 420 Hoá D1', '3 570 Triết null', '0 780 Bơi B2'], ['TKB', 'Sáng:']]);
    both('Thứ 2; tiết 1-3 Toán; tiết 4-6 Lý', [['1 420 Toán null', '1 570 Lý null'], []]);
    // a line keeps its own day, and after another day's line the next one is nobody's
    both('tiết 1 Sử D1\nThứ 2\nT2 tiết 1 Toán\ntiết 2 Lý\nT5 tiết 1 Hoá\ntiết 3 Văn', [['1 420 Toán null', '1 470 Lý null', '4 420 Hoá null'], ['tiết 1 Sử D1', 'tiết 3 Văn']]);
    // a heading that is not only a weekday ends the one before it
    for (const h of ['Thứ 3 (29/12)', 'Thứ 3, thứ 5', 'Mai', '29/12', 'Chiều thứ 3', 'Việc nhà:']) both(`Thứ 2\ntiết 1 Toán\n${h}\ntiết 2 Lý D5`, [['1 420 Toán null'], [h, 'tiết 2 Lý D5']]);
    both('Thứ 2\ntiết 1 Toán\ntiết 2 Lý thứ 5\ntiết 3 kiểm tra giữa kỳ\ntiết 4-6 nghỉ\nT4-6 Hoá\ntiết 5 Văn', [['1 420 Toán null'], ['tiết 2 Lý thứ 5', 'tiết 3 kiểm tra giữa kỳ', 'tiết 4-6 nghỉ', 'T4-6 Hoá', 'tiết 5 Văn']]);
    // exams, deadlines and a day's plan are not weekly classes
    expect(box('Lịch thi:\nThứ 2\ntiết 1-3 Giải tích D9')[0]).toEqual([]);
    expect(box('Thứ 2\ntiết 1 Toán\nHạn nộp\nThứ 3\n9h-10h Lý D5')).toEqual([['1 420 Toán null'], ['Hạn nộp', 'Thứ 3', '9h-10h Lý D5']]);
    for (const x of ['Lịch thi:\nThứ 2\ntiết 1-3 Giải tích D9', 'Thứ 2\nnộp bài lab\nthi toán', 'Thứ 2\n9h-10h họp nhóm phòng 302', 'Thứ 2\n9h-10h dọn nhà\n14h-15h sửa xe', 'nhắc tôi:\nThứ 2\n9h-10h trả sách phòng D5', 'Thứ 2\nmua sữa']) expect(chat(x), x).toBeNull();
    expect(chat('Thứ 2\nnộp bài lab\nThứ 3\n9h-10h dọn nhà')).toEqual([[], ['Thứ 2', 'nộp bài lab', 'Thứ 3', '9h-10h dọn nhà']]);

    const t = await setup();
    expect(await t.say('Thứ 2\ntiết 1-3 Giải tích phòng D9\nThứ 4\n13h-15h Vật lý D5')).toContain('Em đọc được 2 lớp mới:\n- Thứ hai 7:00–9:30 Giải tích phòng D9 (tiết 1-3)\n- Thứ tư 13:00–15:00 Vật lý phòng D5');
    expect(t.store.classes()).toHaveLength(0);
    await t.say('có');
    expect(t.store.classes().map((k) => k.weekday)).toEqual([1, 3]);
    expect(t.llm.calls).toBe(0);
  });

  it('a pasted timetable is shown, saved only on "có", all of it, and never twice', async () => {
    const t = await setup('thứ 2 tiết 1-3 Giải tích phòng D9', 'thứ 6 tiết 1-3 Triết');
    const names = () => t.store.classes().map((k) => k.subject);
    const PASTE = 'TKB kỳ 2\nThứ 2 tiết 1-3 Giải tích phòng D9\nThứ 4 13h-15h Vật lý D3\nThứ 6 tiết 1-3 Mạng';
    const card = await t.say(PASTE);
    expect(card).toBe('Em đọc được 2 lớp mới:\n- Thứ tư 13:00–15:00 Vật lý phòng D3\n- Thứ sáu 7:00–9:30 Mạng (tiết 1-3)\n1 lớp đã có sẵn, em không thêm lần nữa.\nSẽ thay lớp cũ cùng giờ:\n- Thứ sáu 7:00–9:30 Triết (tiết 1-3)\nEm không đọc được 1 dòng, sẽ không lưu:\n- TKB kỳ 2\n Sếp đồng ý không?');
    await t.say('không');
    expect(names()).toEqual(['Giải tích', 'Triết']);
    await t.say(PASTE);
    expect(await t.say('có')).toBe('Đã lưu 2 lớp vào thời khoá biểu.');
    expect(names()).toEqual(['Giải tích', 'Vật lý', 'Mạng']);
    expect(await t.say(PASTE)).toContain('đã có đủ 3 lớp này rồi');
    expect(await t.say('thứ 4 13h-15h vật lý D3')).toContain('đã có lớp này rồi');
    expect(names()).toHaveLength(3);
    expect(t.llm.calls).toBe(0);
    // all or nothing: the second one cannot be stored, so neither is
    const bad = { weekday: 0, start: 1, end: 2, periods: null, subject: 'x', room: null };
    expect(() => t.store.addClasses([bad, { ...bad, start: 5, subject: null as never }])).toThrow();
    expect(names()).toHaveLength(3);
  });

  const PLAN = 'Báo cáo lab: tối nay 19:30, mai 19:30. Đồ án: thứ bảy 19:30, chủ nhật 19:30. Em chưa có thời khoá biểu nên có thể trùng giờ học. Sếp đồng ý không?';

  it('is saved only on "có", with the hours that were read, up to 90 seconds later', async () => {
    const t = await setup('nộp báo cáo lab 26/12', 'nộp đồ án 28/12');
    expect(await t.say('lập kế hoạch học')).toBe(PLAN);
    expect(t.plan()).toEqual([]);
    const card = t.scenes.at(-1)!;
    expect(card.ttl).toBe(90);
    expect(JSON.stringify(card)).not.toContain('high risk');
    t.clock.now += 85_000;
    expect(await t.say('có')).toBe('Đã lưu 4 buổi học, em sẽ nhắc sếp đúng giờ.');
    expect(t.plan()).toEqual([
      '24 19:30 Đến giờ làm báo cáo lab, 60 phút. Hạn thứ bảy 26/12. Sếp nói "bắt đầu" là em tính giờ.',
      '25 19:30 Đến giờ làm báo cáo lab, 60 phút. Hạn thứ bảy 26/12. Sếp nói "bắt đầu" là em tính giờ.',
      '26 19:30 Đến giờ làm đồ án, 60 phút. Hạn thứ hai 28/12. Sếp nói "bắt đầu" là em tính giờ.',
      '27 19:30 Đến giờ làm đồ án, 60 phút. Hạn thứ hai 28/12. Sếp nói "bắt đầu" là em tính giờ.',
    ]);
    expect(await t.say('kế hoạch học của tôi')).toBe('Sắp tới sếp có 4 buổi học: tối nay 19:30 báo cáo lab; mai 19:30 báo cáo lab; thứ bảy 19:30 đồ án; chủ nhật 19:30 đồ án.');
    // again: replaced, not added
    await t.say('lập kế hoạch học');
    await t.say('đồng ý');
    expect(t.plan()).toHaveLength(4);
    expect(await t.say('đã nộp báo cáo lab')).toBe('Xong hạn báo cáo lab. Em đã bỏ lời nhắc của nó.');
    expect(t.store.pendingReminders().filter((r) => r.text.includes('báo cáo lab'))).toEqual([]);
    expect(t.plan()).toHaveLength(2);
    expect(await t.say('xoá kế hoạch học')).toBe('Đã bỏ 2 buổi học. Các hạn vẫn còn nguyên.');
    expect(t.plan()).toEqual([]);
    expect(t.store.pendingReminders()).toHaveLength(2); // the deadline's own
    expect(await t.say('kế hoạch học có gì')).toContain('chưa có buổi học nào');
    expect(t.llm.calls).toBe(0);
  });

  it('"không", no answer in time, or a "có" from the other channel saves nothing', async () => {
    const t = await setup('nộp báo cáo lab 26/12', 'lập kế hoạch học');
    expect(await t.say('không')).toBe('Đã huỷ.');
    await t.say('lập kế hoạch học');
    expect(await t.say('có', true)).toBe('Em không có gì đang chờ sếp xác nhận ạ.');
    t.clock.now += 91_000;
    expect(await t.say('có')).toBe('Em không có gì đang chờ sếp xác nhận ạ.');
    expect(t.plan()).toEqual([]);
    await t.say('lập kế hoạch học', true);
    expect(await t.say('có', true)).toContain('Đã lưu 2 buổi');
  });

  it('other cards still wait CONFIRM_TTL_S', async () => {
    const t = await setup('tắt máy tính');
    expect(t.scenes.at(-1)?.ttl).toBe(30);
  });

  it('says what it could not place, and the deadlines of today', async () => {
    const t = await setup();
    expect(await t.say('lập kế hoạch học')).toBe('Em chưa có hạn nào trong 14 ngày tới, sếp ạ.');
    await t.say('hôm nay nộp tiểu luận');
    expect(await t.say('lập kế hoạch học')).toBe('Tiểu luận là hạn hôm nay nên em không xếp giờ nữa, sếp ạ.');
    await t.say('thứ 2 tiết 1-3 Giải tích phòng D9');
    t.clock.now = at(24, 19);
    await t.say('mai nộp báo cáo lab');
    expect(await t.say('lập kế hoạch học')).toBe('Báo cáo lab: tối nay 20:45 (em mới tìm được 1 buổi). Tiểu luận là hạn hôm nay. Sếp đồng ý không?');
    t.clock.now = at(24, 21);
    expect(await t.say('lập kế hoạch học')).toBe('Em không còn giờ trống nào trước hạn báo cáo lab. Tiểu luận là hạn hôm nay.');
    expect(await t.say('có')).toBe('Em không có gì đang chờ sếp xác nhận ạ.');
  });

  it('keeps long titles inside a spoken answer, and titles out of the log while the card waits', async () => {
    const t = await setup();
    for (const d of [28, 29, 30]) await t.say(`nộp bài tập lớn môn cơ sở dữ liệu phân tán nâng cao ${d}/12`);
    expect((await t.say('lập kế hoạch học')).length).toBeLessThanOrEqual(300);
    expect(t.lines.join('\n')).not.toMatch(/bài tập lớn|Bài tập lớn/);
  });

  it('opens a database from before the plan and keeps its deadlines', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vega-plan-'));
    const path = join(dir, 'brain.db');
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE deadlines (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, day TEXT NOT NULL, reminders TEXT NOT NULL, created INTEGER NOT NULL); INSERT INTO deadlines (title, day, reminders, created) VALUES ('đồ án', '2027-01-15', '4,5', 0)");
    db.close();
    const store = new Store(path);
    expect(store.deadlines('2027-01-01', '2027-12-31')).toEqual([{ id: 1, title: 'đồ án', day: '2027-01-15', reminders: [4, 5], plan: [] }]);
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('a new deadline within two weeks offers the plan', async () => {
    const t = await setup();
    expect(await t.say('nộp báo cáo lab 28/12')).toMatch(/Nói "lập kế hoạch học" để em xếp giờ làm\.$/);
    expect(await t.say('hạn đồ án 15/1')).not.toContain('kế hoạch học');
  });
});

describe('one class on one day', () => {
  const SUBJECTS = ['Giải tích', 'Vật lý'];
  const read = (t: string) => parseStudy(t, NOW, SUBJECTS);
  const fri = { do: 'class_change', subject: 'Giải tích', day: '2026-12-25' };

  it.each([
    ['mai nghỉ Giải tích', 'off'],
    ['mai Giải tích được nghỉ rồi', 'off'],
    ['chiều mai nghỉ học môn Giải tích vì thầy ốm', 'off'],
    ['mai không học Giải tích', 'off'],
    ['mai Giải tích không học', 'off'],
    ['thứ sáu này Giải tích dời sang 14 giờ', { start: 840 }],
    ['dời Giải tích sang hai giờ rưỡi chiều mai', { start: 870 }],
    ['mai Giải tích chuyển sang tiết 4-6 phòng D3', { start: 570, end: 720, periods: '4-6', room: 'D3' }],
    ['mai đổi phòng Giải tích sang T5', { room: 'T5' }],
    ['Giải tích đổi sang phòng T5 thứ sáu này', { room: 'T5' }],
    ['dời Giải tích thứ sáu sang thứ bảy', null], // another day: said, not guessed
    ['mai Giải tích dời sang t7', null],
    ['mai vẫn học Giải tích', 'usual'],
    ['mai Giải tích học như cũ', 'usual'],
    ['mai không nghỉ Giải tích nữa', 'usual'],
  ])('%s', (text, change) => expect(read(text)).toEqual({ ...fri, change }));

  it('sentences that sound alike change nothing', () => {
    for (const t of ['mai nghỉ', 'mai nghỉ nhé', 'nghỉ 10 phút', 'mai nghỉ 10 phút', 'thứ sáu nghỉ Tết', 'mai nghỉ làm', 'nghỉ thôi', 'dời họp nhóm sang 3 giờ chiều mai', 'chuyển sang bài khác', 'đổi 50k sang đô', 'mai không có mưa', 'mai mình nghĩ nên học Giải tích', 'mai hội nghị Giải tích'])
      expect(read(t), t).toBeNull();
    for (const t of ['hạn Giải tích dời sang thứ sáu', 'mai nộp Giải tích', 'tắt nhắc giờ học', 'xoá môn Giải tích', 'thứ 6 tiết 1-3 Giải tích phòng D9']) expect(read(t)?.do, t).not.toBe('class_change');
    for (const t of ['mai có nghỉ Giải tích không', 'mai vẫn học Giải tích chứ', 'mai Giải tích có học không']) expect(read(t)?.do ?? null, t).not.toBe('class_change');
    expect(read('mai có nghỉ Giải tích không')).toEqual({ do: 'class_list', when: '2026-12-25' });
  });

  const setup = () => {
    const t = makeAgent({ deps: { now: () => NOW } });
    t.store.addClass({ weekday: 5, start: 420, end: 570, periods: '1-3', subject: 'Giải tích', room: 'D9' });
    t.store.addClass({ weekday: 5, start: 780, end: 900, periods: null, subject: 'Vật lý', room: 'D3' });
    const say = async (text: string) => (await t.agent.handle(owner(text))).answer;
    return { ...t, say };
  };
  const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime();

  it('cancelled: gone from every place a class is read, back the week after by itself, and on "vẫn học"', async () => {
    const t = setup();
    const evening = () => {
      t.store.setSetting('evening.told', undefined, 0);
      return takeEveningMessage(t.store, at(24, 19, 59), at(24, 20))?.text;
    };
    expect(await t.say('mai nghỉ Giải tích')).toBe('Đã ghi thứ sáu 25/12 (mai) nghỉ Giải tích. Các tuần khác vẫn như cũ.');
    expect(takeClassReminder(t.store, at(25, 6, 44), at(25, 6, 45))).toBeNull();
    expect(takeClassReminder(t.store, at(32, 6, 44), at(32, 6, 45))).toBe('15 phút nữa sếp học Giải tích, phòng D9.');
    expect(briefingParts(t.store, at(25, 7), 'vi')).toEqual(['Hôm nay có 1 lớp: 13:00 Vật lý phòng D3.']);
    expect(evening()).toBe('Mai sếp có 1 lớp: 13:00 Vật lý.');
    expect(await t.say('mai học gì')).toBe('Mai sếp có 1 lớp: 13:00–15:00 Vật lý phòng D3. Giải tích nghỉ.');
    expect(await t.say('thứ sáu tuần sau học gì')).toContain('Thứ sáu 1/1 sếp có 2 lớp: 7:00–9:30 Giải tích');
    expect(await t.say('thời khoá biểu')).toBe('Thay đổi: thứ sáu 25/12 (mai) nghỉ Giải tích. Thứ sáu: 7:00–9:30 Giải tích phòng D9 (tiết 1-3), 13:00–15:00 Vật lý phòng D3');
    // the class gets another room for good meanwhile: still cancelled tomorrow
    t.store.addClass({ weekday: 5, start: 420, end: 570, periods: '1-3', subject: 'Giải tích', room: 'D7' });
    expect(evening()).toBe('Mai sếp có 1 lớp: 13:00 Vật lý.');
    expect(await t.say('mai vẫn học Giải tích')).toBe('Vẫn học như thời khoá biểu: thứ sáu 25/12 (mai), 7:00–9:30 Giải tích phòng D7 (tiết 1-3).');
    expect(evening()).toBe('Mai sếp có 2 lớp: 7:00 Giải tích, 13:00 Vật lý.');
    expect(t.llm.calls).toBe(0);
  });

  /** Tomorrow's hours from the 24th at 20:00: `pct` by the hour that ends then. */
  const rain = (store: Parameters<typeof saveRain>[0], pct: Record<number, number>, read = at(24, 20)) =>
    saveRain(store, Array.from({ length: 48 }, (_, i) => ({ at: at(24, 20 + i), pct: (i > 4 && i <= 28 && pct[i - 4]) || 5 })), read);

  it('the evening message says rain of 50 % or more at the time of a class, and only then', () => {
    const t = setup();
    const evening = () => {
      t.store.setSetting('evening.told', undefined, 0);
      return takeEveningMessage(t.store, at(24, 19, 59), at(24, 20))?.text;
    };
    const plain = 'Mai sếp có 2 lớp: 7:00 Giải tích, 13:00 Vật lý.';
    expect(evening()).toBe(plain); // no forecast
    rain(t.store, { 7: 49, 9: 90 });
    expect(evening()).toBe(plain);
    rain(t.store, { 7: 50 });
    expect(evening()).toBe(`${plain} Mai 7:00 khả năng mưa 50%, sếp mang áo mưa nhé.`);
    rain(t.store, { 13: 70 });
    expect(evening()).toBe(`${plain} Mai 13:00 khả năng mưa 70%, sếp mang áo mưa nhé.`);
    rain(t.store, { 7: 90 }, at(24, 17)); // 3 hours old: still told
    expect(evening()).toContain('90%');
    rain(t.store, { 7: 90 }, at(24, 17) - 1);
    expect(evening()).toBe(plain);
    // a full message is cut, the rain is not
    rain(t.store, { 7: 100, 13: 100 });
    for (const d of ['2026-12-25', '2026-12-26', '2026-12-27']) t.store.addDeadline('báo cáo thí nghiệm rất dài của môn học này', d, [], 0);
    for (const h of [9, 10, 11, 12]) t.store.addClass({ weekday: 5, start: h * 60, end: h * 60 + 30, periods: null, subject: `Môn học tên rất dài ${h}`, room: null });
    const full = evening()!;
    expect(full.length).toBeLessThanOrEqual(288);
    expect(full).toMatch(/… Mai 7:00 khả năng mưa 100%, sếp mang áo mưa nhé\.$/);
    // no class tomorrow: no rain either
    for (const k of t.store.classes()) t.store.deleteClass(k.id);
    expect(evening()).not.toContain('mưa');
  });

  it('"mai có mưa không" is answered without an AI; "mai có mua không" is about buying', async () => {
    const t = setup();
    const none = 'Em chưa có dự báo mưa mới cho ngày mai, sếp ạ.';
    expect(await t.say('mai có mưa không')).toBe(none);
    const day = NOW; // the 24th, 10:00
    rain(t.store, { 14: 70 }, day);
    for (const text of ['mai có mưa không', 'Ngày mai trời có mưa không?', 'mai mưa không nhỉ', 'mai co mua khong', 'mai có cần mang áo mưa không'])
      expect(await t.say(text), text).toBe('Mai có thể mưa, khả năng cao nhất 70% vào khoảng 14 giờ, sếp mang áo mưa nhé.');
    rain(t.store, { 14: 30 }, day);
    expect(await t.say('mai có mưa không')).toBe('Mai có thể mưa, khả năng cao nhất 30% vào khoảng 14 giờ.');
    rain(t.store, {}, day);
    expect(await t.say('mai có mưa không')).toBe('Mai ít khả năng mưa, cao nhất 5%.');
    saveRain(t.store, Array.from({ length: 48 }, (_, i) => ({ at: day + i * 3_600_000, pct: 0 })), day);
    expect(await t.say('mai có mưa không')).toBe('Mai không mưa.');
    rain(t.store, { 14: 70 }, day - 3 * 3_600_000 - 1);
    expect(await t.say('mai có mưa không')).toBe(none);
    expect(t.llm.calls).toBe(0);
    for (const text of ['mai có mua không', 'mai mua sữa', 'có mưa không', 'hôm nay có mưa không']) expect(parseStudy(text, NOW)?.do, text).not.toBe('rain_tomorrow');
  });

  it('moved, then another room: both hold, and the reminder and the study plan follow', async () => {
    const t = setup();
    expect(await t.say('mai Giải tích dời sang 19 giờ')).toBe('Đã đổi riêng thứ sáu 25/12 (mai), 19:00–21:30 Giải tích phòng D9. Các tuần khác vẫn như cũ.');
    expect(await t.say('mai Giải tích đổi sang phòng D5')).toContain('19:00–21:30 Giải tích phòng D5.');
    expect(takeClassReminder(t.store, at(25, 6, 44), at(25, 6, 45))).toBeNull();
    expect(takeClassReminder(t.store, at(25, 18, 44), at(25, 18, 45))).toBe('15 phút nữa sếp học Giải tích, phòng D5.');
    expect(await t.say('mai học gì')).toBe('Mai sếp có 2 lớp: 13:00–15:00 Vật lý phòng D3; 19:00–21:30 Giải tích phòng D5.');
    await t.say('hạn báo cáo 26/12');
    expect(await t.say('lập kế hoạch học')).toContain('tối nay 19:30, mai 9:00'); // 19:30 and 20:45 are taken tomorrow
  });

  it('no class that day, two of them, no day, no subject or another day: said, and nothing changes', async () => {
    const t = setup();
    expect(await t.say('thứ bảy nghỉ Giải tích')).toBe('Thứ bảy 26/12 (còn 2 ngày) sếp không có lớp Giải tích, môn này học thứ sáu. Em chưa đổi gì.');
    expect(await t.say('mai nghỉ Hoá')).toBe('Thời khoá biểu không có môn "Hoá". Em chưa đổi gì.');
    expect(await t.say('nghỉ Giải tích')).toContain('ngày nào');
    expect(await t.say('tuần sau nghỉ Giải tích')).toContain('ngày nào');
    expect(await t.say('mai nghỉ học')).toContain('môn nào');
    expect(await t.say('dời Giải tích thứ sáu sang thứ bảy')).toContain('trong cùng ngày');
    t.store.addClass({ weekday: 5, start: 1080, end: 1130, periods: null, subject: 'Giải tích', room: null });
    expect(await t.say('mai nghỉ Giải tích')).toContain('sếp có 2 lớp Giải tích');
    expect(t.store.classChanges('2026-12-01')).toEqual([]);
    expect(await makeAgent({ deps: { now: () => NOW } }).agent.handle(owner('mai nghỉ Giải tích'))).toMatchObject({ answer: 'Em chưa có thời khoá biểu nên chưa đổi gì, sếp ạ.' });
  });

  it.each([
    ['mai nghỉ học cả ngày', '2026-12-25', '2026-12-25'],
    ['cả ngày mai nghỉ học', '2026-12-25', '2026-12-25'],
    ['thứ sáu này trường cho nghỉ', '2026-12-25', '2026-12-25'],
    ['mai không phải đi học', '2026-12-25', '2026-12-25'],
    ['mai nghỉ lễ', '2026-12-25', '2026-12-25'],
    ['nghỉ Tết từ 1/2 đến 14/2', '2027-02-01', '2027-02-14', 'Tết'],
    ['nghỉ tết 1-14/2', '2027-02-01', '2027-02-14', 'Tết'],
    ['nghỉ Tết từ một tháng hai đến mười bốn tháng hai', '2027-02-01', '2027-02-14', 'Tết'],
    ['Tết này trường cho nghỉ từ ngày 1/2 đến hết ngày 14/2', '2027-02-01', '2027-02-14', 'Tết'],
    ['nghỉ học từ 20/12 đến 3/1', '2026-12-20', '2027-01-03'], // it has begun, and goes over the new year
    ['nghỉ học từ thứ hai đến thứ tư tuần sau', '2026-12-28', '2026-12-30'],
    ['nghỉ học từ mai đến ngày kia', '2026-12-25', '2026-12-26'],
    ['tuần sau trường cho nghỉ', '2026-12-28', '2027-01-03'],
    ['từ mai nghỉ học', '2026-12-25', undefined],
  ])('days off: %s', (text, from, to, name?: string) => expect(read(text)).toEqual({ do: 'days_off', from, ...(to && { to }), ...(name && { name }) }));

  it('days off: undone, and sentences that sound alike', () => {
    for (const t of ['mai vẫn đi học', 'mai vẫn đi học bình thường', 'mai không nghỉ học nữa', 'bỏ lịch nghỉ ngày mai']) expect(read(t), t).toEqual({ do: 'days_on', from: '2026-12-25', to: '2026-12-25' });
    expect(read('từ 10/2 đi học lại')).toEqual({ do: 'days_on', from: '2027-02-10' });
    expect(read('bỏ lịch nghỉ Tết')).toEqual({ do: 'off_clear', name: 'Tết' });
    for (const t of ['mai nghỉ', 'mai được nghỉ', 'tuần sau nghỉ', 'mai nghỉ làm', 'nghỉ làm từ 1/2 đến 14/2', 'nghỉ phép từ mai đến thứ sáu', 'nghỉ 10 phút', 'nghỉ trưa', 'mai nghỉ trưa từ 12 giờ đến 2 giờ', 'thứ sáu nghỉ Tết', 'nộp báo cáo sau Tết', 'bao giờ nghỉ Tết', 'nghỉ Tết từ ngày nào đến ngày nào', 'mai văn học', 'mai đi học lúc 7 giờ', 'huỷ lịch nghỉ mát'])
      expect(read(t), t).toBeNull();
    expect(read('hạn đồ án sau Tết 20/2')).toEqual({ do: 'deadline_add', title: 'đồ án sau Tết', day: '2027-02-20' });
    expect(read('mai có phải đi học không')).toEqual({ do: 'class_list', when: '2026-12-25' });
    expect(read('mai trường cho nghỉ môn Giải tích')).toEqual({ ...fri, change: 'off' });
  });

  it('a whole day off: at once, everywhere, a class added later too; one class may still be held', async () => {
    const t = setup();
    expect(await t.say('mai Giải tích đổi sang phòng D5')).toContain('phòng D5');
    expect(await t.say('thứ sáu này trường cho nghỉ')).toBe('Đã ghi nghỉ thứ sáu 25/12 (mai) cả ngày. Sếp được nghỉ 2 lớp: Giải tích, Vật lý.');
    expect(await t.say('mai nghỉ học cả ngày')).toBe('Em đã ghi nghỉ thứ sáu 25/12 (mai) rồi.');
    t.store.addClass({ weekday: 5, start: 1080, end: 1130, periods: null, subject: 'Tin', room: null });
    expect(takeClassReminder(t.store, at(25, 6, 44), at(25, 6, 45))).toBeNull();
    expect(briefingParts(t.store, at(25, 7), 'vi')).toEqual([]);
    expect(takeEveningMessage(t.store, at(24, 19, 59), at(24, 20))).toBeNull();
    expect(await t.say('mai học gì')).toBe('Mai sếp không có lớp nào. Giải tích, Vật lý, Tin nghỉ.');
    expect(await t.say('thời khoá biểu')).toContain('Thay đổi: nghỉ thứ sáu 25/12 (mai). Thứ sáu:');
    await t.say('hạn báo cáo 26/12');
    expect(await t.say('lập kế hoạch học')).toContain('tối nay 19:30, mai 19:30'); // the class at 18:00 no longer takes the evening
    await t.say('không');
    expect(await t.say('mai vẫn học Vật lý')).toContain('13:00–15:00 Vật lý');
    expect(await t.say('mai học gì')).toBe('Mai sếp có 1 lớp: 13:00–15:00 Vật lý phòng D3. Giải tích, Tin nghỉ.');
    expect(await t.say('mai vẫn đi học')).toBe('Thứ sáu 25/12 (mai) sếp vẫn đi học, 3 lớp: 7:00–9:30 Giải tích phòng D9 (tiết 1-3); 13:00–15:00 Vật lý phòng D3; 18:00–18:50 Tin.');
    expect(t.store.daysOff('2026-12-01')).toEqual([]);
    expect(t.llm.calls).toBe(0);
  });

  it('more than one day waits for "có"; a day in the middle can be held, the same holiday said again replaces it, and it is dropped by name', async () => {
    const t = setup();
    const spans = () => t.store.daysOff('2026-12-01').map((x) => `${x.from} ${x.to} ${x.name}`);
    expect(await t.say('nghỉ Tết từ 1/2 đến 14/2')).toBe('Nghỉ Tết từ thứ hai 1/2 đến chủ nhật 14/2, 14 ngày, sếp được nghỉ 4 buổi học. Sếp đồng ý không?');
    await t.say('không');
    expect(spans()).toEqual([]);
    await t.say('nghỉ Tết từ 1/2 đến 14/2');
    expect(await t.say('có')).toContain('Đã ghi nghỉ Tết từ thứ hai 1/2 đến chủ nhật 14/2.');
    expect(await t.say('ngày 5/2 vẫn đi học')).toContain('sếp vẫn đi học, 2 lớp');
    expect(spans()).toEqual(['2027-02-01 2027-02-04 Tết', '2027-02-06 2027-02-14 Tết']);
    expect(await t.say('nghỉ Tết từ 1/2 đến 10/2')).toContain('Thay cho lịch nghỉ Tết từ thứ hai 1/2 đến thứ năm 4/2, Tết từ thứ bảy 6/2');
    await t.say('có');
    expect(spans()).toEqual(['2027-02-01 2027-02-10 Tết']);
    expect(await t.say('từ 9/2 đi học lại')).toContain('Đã bỏ nghỉ');
    expect(spans()).toEqual(['2027-02-01 2027-02-08 Tết']);
    expect(await t.say('bỏ lịch nghỉ hè')).toBe('Em không có lịch nghỉ hè nào.');
    expect(await t.say('bỏ lịch nghỉ Tết')).toBe('Đã bỏ lịch nghỉ Tết từ thứ hai 1/2 đến thứ hai 8/2. Sếp đi học như thời khoá biểu.');
    expect(spans()).toEqual([]);
    expect(await t.say('từ mai nghỉ học')).toContain('tới ngày nào');
    expect(await t.say('nghỉ Tết từ 14/2 đến 1/2')).toContain('tối đa 120 ngày');
    expect(spans()).toEqual([]);
  });

  it('days gone by are cleaned up', async () => {
    const t = setup();
    await t.say('mai nghỉ Giải tích');
    t.store.pruneClassChanges('2026-12-25');
    t.store.setDaysOff([], [{ from: '2026-12-20', to: '2026-12-25', name: null }]);
    expect([t.store.classChanges('2026-12-01').length, t.store.daysOff('2026-12-01').length]).toEqual([1, 1]);
    t.store.pruneClassChanges('2026-12-26');
    expect([t.store.classChanges('2026-12-01'), t.store.daysOff('2026-12-01')]).toEqual([[], []]);
  });
});

describe('15 minutes before a class', () => {
  const setup = (h: number, m: number, store = new Store(':memory:')) => {
    const clock = { now: new Date(2026, 11, 24, h, m).getTime() }; // Thursday
    store.addClass({ weekday: 4, start: 750, end: 900, periods: '7-9', subject: 'Giải tích', room: 'D9' }); // 12:30
    const rec = recordingBus();
    const pushed: string[] = [];
    const config = { ...loadConfig({ LLM_ROUTER: 'mock' }), lang: 'vi' as const };
    const a = new Assistant({ bus: rec.bus, registry: simRegistry(), store, config, google: null, now: () => clock.now, push: (_, label) => void pushed.push(label) });
    const tick = async (hh: number, mm: number, ss = 0) => {
      clock.now = new Date(2026, 11, 24, hh, mm, ss).getTime();
      rec.said.length = 0;
      await a.tick();
      return [...rec.said];
    };
    return { a, store, tick, pushed, ...rec };
  };
  const SAID = '15 phút nữa sếp học Giải tích, phòng D9.';
  /** VEGAS started again at h:m on the same database. */
  const restart = (t: ReturnType<typeof setup>, h: number, m: number) => setup(h, m, t.store);

  it('due while VEGAS restarts: told once it is back, never again when it was told before', async () => {
    const down = setup(12, 14);
    await down.tick(12, 14, 50);
    const back = restart(down, 12, 20);
    expect(await back.tick(12, 20, 15)).toEqual(['10 phút nữa sếp học Giải tích, phòng D9.']);
    expect(await back.tick(12, 20, 30)).toEqual([]);
    expect(await restart(back, 12, 21).tick(12, 21, 15)).toEqual([]);
    expect(await restart(setup(10, 0), 12, 30).tick(12, 30)).toEqual([]); // it has begun
    // two classes close together, both told
    const two = setup(12, 0);
    two.store.addClass({ weekday: 4, start: 755, end: 760, periods: null, subject: 'Tin', room: null }); // 12:35
    expect([...(await two.tick(12, 15)), ...(await two.tick(12, 20))]).toEqual([SAID, '15 phút nữa sếp học Tin.']);
    expect(await restart(two, 12, 22).tick(12, 22)).toEqual([]);
  });

  it('the evening message comes up to 30 minutes late after a restart, once', async () => {
    const t = setup(19, 58);
    const study = new Study(t.store, () => new Date(2026, 11, 24, 10, 0).getTime());
    study.run({ do: 'deadline_add', title: 'báo cáo lab', day: '2026-12-25' });
    study.run({ do: 'plan_save', said: '', sessions: [{ id: 1, at: new Date(2026, 11, 24, 20, 10).getTime() }, { id: 1, at: new Date(2026, 11, 24, 21, 30).getTime() }] });
    const back = restart(t, 20, 25);
    const said = await back.tick(20, 25, 15);
    expect(said.at(-1)).toBe('Nhắc sếp: Hạn sắp tới: báo cáo lab ngày mai. Tối nay 21:30 làm báo cáo lab.'); // 20:10 is past: it comes as its own late reminder
    expect(said.filter((x) => x.includes('Mai là hạn'))).toEqual([]);
    expect(await restart(back, 20, 27).tick(20, 27)).toEqual([]);
    // nothing to say at 20:00, a class added after it: a restart does not bring the message
    const quiet = setup(19, 58);
    expect(await quiet.tick(20, 0)).toEqual([]);
    quiet.store.addClass({ weekday: 5, start: 420, end: 570, periods: null, subject: 'Mạng', room: null });
    expect(await restart(quiet, 20, 10).tick(20, 10)).toEqual([]);
  });

  it('is said once, on screen and sent to the phone', async () => {
    const t = setup(10, 0);
    expect(await t.tick(12, 14, 50)).toEqual([]);
    expect(await t.tick(12, 15, 5)).toEqual([SAID]);
    expect(t.pushed).toEqual(['Giờ học']);
    expect(t.scenes.at(-1)).toMatchObject({ scene: 'alert', data: { error: SAID } });
    expect(await t.tick(12, 15, 20)).toEqual([]);
    expect(await t.tick(12, 31)).toEqual([]);
  });

  it('is quiet on another day, once the class has begun, or when the class was only just added', async () => {
    const t = setup(10, 0);
    t.store.addClass({ weekday: 5, start: 1080, end: 1130, periods: null, subject: 'Vật lý', room: null });
    expect(await t.tick(12, 10)).toEqual([]);
    t.store.addClass({ weekday: 4, start: 740, end: 745, periods: null, subject: 'Tin', room: null }); // 12:20, its moment is past
    expect(await t.tick(12, 10, 15)).toEqual([]);
    // the PC slept through it: the minutes left are the real ones, and a class already begun is not announced
    expect(await t.tick(12, 25)).toEqual(['5 phút nữa sếp học Giải tích, phòng D9.']);
    const late = setup(10, 0);
    expect(await late.tick(12, 40)).toEqual([]);
  });

  it('speaks during Focus and leaves the Focus screen up', async () => {
    const t = setup(12, 0);
    t.a.startFocus(50);
    const n = t.scenes.length;
    expect(await t.tick(12, 15)).toEqual([SAID]);
    expect(t.scenes).toHaveLength(n);
  });

  it('at 20:00 says tomorrow in one message, in place of the deadline reminder due then', async () => {
    const t = setup(19, 50);
    const study = new Study(t.store, () => new Date(2026, 11, 24, 10, 0).getTime());
    study.run({ do: 'deadline_add', title: 'báo cáo lab', day: '2026-12-25' });
    study.run({ do: 'deadline_add', title: 'đồ án', day: '2026-12-27' });
    study.run({ do: 'deadline_add', title: 'tiểu luận', day: '2026-12-28' }); // the 4th day: not yet
    t.store.addClass({ weekday: 5, start: 420, end: 570, periods: '1-3', subject: 'Mạng', room: null });
    study.run({ do: 'plan_save', said: '', sessions: [{ id: 1, at: new Date(2026, 11, 24, 19, 30).getTime() }, { id: 2, at: new Date(2026, 11, 24, 20, 45).getTime() }] });
    t.store.addReminder(new Date(2026, 11, 24, 20, 0).getTime(), 'gọi mẹ', 0);
    await t.tick(19, 59, 50); // the 19:30 session is said, and is over for the evening message
    const TEXT = 'Hạn sắp tới: báo cáo lab ngày mai, đồ án chủ nhật. Mai sếp có 1 lớp: 7:00 Mạng. Tối nay 20:45 làm đồ án.';
    expect(await t.tick(20, 0, 5)).toEqual(['Nhắc sếp: gọi mẹ', `Nhắc sếp: ${TEXT}`]);
    expect(t.pushed.at(-1)).toBe('Ngày mai');
    expect(t.scenes.at(-1)).toMatchObject({ scene: 'alert', data: { error: TEXT } });
    expect(await t.tick(20, 0, 20)).toEqual([]);
    expect(t.store.pendingReminders().filter((r) => r.text === 'Hôm nay là hạn: báo cáo lab')).toHaveLength(1); // the morning one stays
  });

  it('the evening message: nothing to say is silence, off or missed leaves the deadline its own reminder', async () => {
    expect(await setup(19, 50).tick(20, 0)).toEqual([]);
    const OWN = 'Nhắc sếp: Mai là hạn: báo cáo lab';
    const lab = (t: ReturnType<typeof setup>) => new Study(t.store, () => new Date(2026, 11, 24, 10, 0).getTime()).run({ do: 'deadline_add', title: 'báo cáo lab', day: '2026-12-25' });
    const missed = setup(20, 31); // VEGAS was off at 20:00, for too long
    lab(missed);
    expect(await missed.tick(20, 31, 15)).toEqual([expect.stringContaining('Mai là hạn: báo cáo lab')]);
    const t = setup(19, 50);
    lab(t);
    const agent = makeAgent({ deps: { now: () => NOW, store: t.store } });
    expect((await agent.agent.handle(owner('tắt tin nhắn tối'))).answer).toContain('Nói "bật tin nhắn tối" để bật lại.');
    expect(await t.tick(20, 0)).toEqual([OWN]);
    expect((await agent.agent.handle(owner('bật tin nhắn tối'))).answer).toBe('Em sẽ nhắn sếp lúc 20 giờ về ngày mai.');
    expect(agent.llm.calls).toBe(0);
    for (const x of ['đừng nhắn buổi tối nữa', 'tắt nhắc buổi tối', 'dung nhan buoi toi nua']) expect(parseStudy(x, NOW), x).toEqual({ do: 'evening_remind', on: false });
    for (const x of ['đừng nhắn tôi', 'đừng nhắc tôi nữa', 'tắt nhạc buổi tối', 'tắt tin nhắn tối nay']) expect(parseStudy(x, NOW), x).toBeNull();
  });

  it('20:00 asks about what is due today or was due in the last 3 days; "nộp rồi" closes it, and it is let go after that', async () => {
    const add = (t: ReturnType<typeof setup>, title: string, day: string) => t.store.addDeadline(title, day, [], 0);
    const t = setup(19, 50);
    add(t, 'báo cáo lab', '2026-12-23');
    add(t, 'bài tập 3', '2026-12-24');
    add(t, 'quá cũ', '2026-12-20');
    expect(await t.tick(20, 0)).toEqual(['Nhắc sếp: Báo cáo lab hạn hôm qua, bài tập 3 hạn hôm nay, sếp nộp chưa ạ?']);
    const now = new Date(2026, 11, 24, 20, 5).getTime();
    const a = makeAgent({ deps: { now: () => now, store: t.store } });
    const say = async (x: string) => (await a.agent.handle(owner(x))).answer;
    expect(await say('nộp rồi')).toBe('Sếp nộp bài nào rồi ạ: báo cáo lab, bài tập 3? Sếp nói "đã nộp báo cáo lab" giúp em.');
    expect(await say('đã nộp báo cáo lab')).toContain('Xong hạn báo cáo lab.');
    expect(await say('tôi nộp rồi nhé')).toContain('Xong hạn bài tập 3.');
    expect(await say('nộp rồi')).toBe('Em không thấy hạn nào đang chờ sếp nộp ạ.');
    expect(a.llm.calls).toBe(0);
    for (const x of ['nộp học phí rồi', 'nộp rồi à?', 'chưa nộp']) expect(parseStudy(x, NOW), x).not.toEqual({ do: 'deadline_done' });
  });

  it('"bắt đầu" begins the planned session that was just announced, and nothing at any other time', async () => {
    const t = setup(19, 20);
    const at = new Date(2026, 11, 24, 19, 30).getTime();
    t.store.addDeadline('đồ án', '2026-12-27', [], 0);
    new Study(t.store, () => at - 3_600_000).run({ do: 'plan_save', said: '', sessions: [{ id: 1, at }] });
    expect(startsPlan(t.store, 'bắt đầu', at - 60_000)).toBeNull();
    expect((await t.tick(19, 30, 5))[0]).toContain('Sếp nói "bắt đầu" là em tính giờ.');
    expect(startsPlan(t.store, 'Ok bắt đầu đi', at + 60_000)).toEqual({ do: 'session_start', subject: 'đồ án', minutes: 60 });
    for (const x of ['bắt đầu chưa', 'phim bắt đầu lúc mấy giờ', 'ừ']) expect(startsPlan(t.store, x, at + 60_000), x).toBeNull();
    expect(startsPlan(t.store, 'bắt đầu', at + 46 * 60_000)).toBeNull();
    const now = () => at + 60_000;
    const config = { ...loadConfig({ LLM_ROUTER: 'mock' }), lang: 'vi' as const };
    const a = makeAgent({ deps: { now, store: t.store, assistant: new Assistant({ bus: recordingBus().bus, registry: simRegistry(), store: t.store, config, google: null, now }) } });
    expect((await a.agent.handle(owner('bắt đầu'))).answer).toContain('Bắt đầu học Đồ án 1 giờ, tới 20:31.');
  });

  it('the evening message fits what can be said: at most 3 deadlines, and the others keep their reminder', async () => {
    const t = setup(19, 50);
    const study = new Study(t.store, () => new Date(2026, 11, 24, 10, 0).getTime());
    for (const n of [1, 2, 3, 4]) study.run({ do: 'deadline_add', title: `bài ${n}`, day: '2026-12-25' });
    expect(await t.tick(20, 0)).toEqual(['Nhắc sếp: Mai là hạn: bài 4', 'Nhắc sếp: Hạn sắp tới: bài 1 ngày mai, bài 2 ngày mai, bài 3 ngày mai, và 1 hạn nữa.']);
  });

  it('is switched off and on by voice, with no AI', async () => {
    for (const x of ['tắt nhắc giờ học', 'đừng nhắc giờ học nữa', 'tắt nhắc nhở giờ học đi']) expect(parseStudy(x, NOW), x).toEqual({ do: 'class_remind', on: false });
    for (const x of ['bật nhắc giờ học', 'bật lại nhắc giờ học']) expect(parseStudy(x, NOW), x).toEqual({ do: 'class_remind', on: true });
    for (const x of ['tắt nhạc', 'nhắc giờ học tiếng Anh lúc 8 giờ']) expect(parseStudy(x, NOW)?.do, x).not.toBe('class_remind');
    const t = setup(10, 0);
    const agent = makeAgent({ deps: { now: () => NOW, store: t.store } });
    expect((await agent.agent.handle(owner('tắt nhắc giờ học'))).answer).toBe('Em sẽ không nhắc trước giờ học nữa. Nói "bật nhắc giờ học" để bật lại.');
    expect(await t.tick(12, 15)).toEqual([]);
    expect((await agent.agent.handle(owner('bật nhắc giờ học'))).answer).toBe('Em sẽ nhắc sếp 15 phút trước mỗi lớp.');
    expect(await t.tick(12, 15, 15)).toEqual([]);
    expect(agent.llm.calls).toBe(0);
  });
});

describe('the day ahead, without an AI', () => {
  const NOW = new Date(2026, 11, 24, 19).getTime(); // a Thursday
  const setup = () => {
    const store = new Store(':memory:');
    const config = { ...loadConfig({ LLM_ROUTER: 'mock' }), lang: 'vi' as const };
    const t = makeAgent({ deps: { store, now: () => NOW, assistant: new Assistant({ bus: recordingBus().bus, registry: simRegistry(), store, config, google: null, now: () => NOW }) } });
    store.addClass({ weekday: 5, start: 480, end: 570, periods: null, subject: 'Hoá', room: null });
    store.addClass({ weekday: 5, start: 840, end: 900, periods: null, subject: 'Sử', room: null });
    let n = 0;
    return { store, say: async (text: string) => t.agent.handle({ id: `D-${n++}`, text, origin: 'owner' }) };
  };
  it('"chiều thì sao" is the afternoon of the day just listed', async () => {
    const t = setup();
    await t.say('mai học gì');
    expect(await t.say('thế buổi chiều có gì không')).toMatchObject({ answer: 'Chiều mai sếp có 1 lớp: 14:00–15:00 Sử.', llmCalls: 0 });
    expect(await t.say('còn tối thì sao')).toMatchObject({ answer: 'Tối mai sếp không có lớp nào.', llmCalls: 0 });
    for (const text of ['chiều nay trời thế nào', 'tối nay ăn gì', 'chiều']) expect(partAsked(text), text).toBeNull();
  });
  it('when to get up comes from the first class', async () => {
    const t = setup();
    expect(await t.say('mai tôi cần dậy lúc mấy giờ')).toMatchObject({ answer: 'Mai 8:00 sếp học Hoá, nên dậy tầm 6:45 là vừa ạ. Cần báo thức thì sếp bảo em nhé.', llmCalls: 0 });
    expect((await t.say('chủ nhật tôi phải dậy mấy giờ')).answer).toMatch(/không có lớp nào/);
  });
  it('the note for the PC\'s AI: today, tomorrow and what is due, only when the sentence is about the days', () => {
    const t = setup();
    t.store.addDeadline('nộp <b>bài', '2026-12-28', [], NOW);
    const note = dayNote(t.store, NOW, 'mai tôi có rảnh không')!;
    expect(note).toContain('Mai: 8:00–9:30 Hoá; 14:00–15:00 Sử.');
    expect(note).not.toContain('<b>');
    for (const text of ['phòng khách tối quá', 'học tiếng Nhật thế nào cho nhanh']) expect(dayNote(t.store, NOW, text), text).toBeNull();
    expect(dayNote(new Store(':memory:'), NOW, 'mai tôi có rảnh không')).toBeNull();
  });
  it('"học xong hết" is no spending, and a weekend is not the whole week', () => {
    expect(parseStudy('mai mấy giờ thì tôi học xong hết', NOW)?.do).not.toBe('spend_sum');
    expect(parseStudy('hôm nay hết bao nhiêu', NOW)?.do).toBe('spend_sum');
    expect(parseStudy('cuối tuần này tôi có bận học gì không', NOW)).toBeNull();
  });
  it('the note reaches the rest of the week only when asked, and has what is late and what is planned', () => {
    const t = setup(); // a Thursday, 19:00
    t.store.addClass({ weekday: 1, start: 780, end: 900, periods: null, subject: 'Vật lý', room: 'D3' });
    t.store.addDeadline('báo cáo lab', '2026-12-23', [], NOW);
    const done = t.store.addDeadline('đồ án', '2026-12-28', [], NOW);
    t.store.setDeadlinePlan(done.id, [t.store.addReminder(new Date(2026, 11, 24, 20, 45).getTime(), 'Đến giờ làm đồ án', NOW).id]);
    const week = dayNote(t.store, NOW, 'tuần này hôm nào tôi bận nhất')!;
    expect(week).toContain('Thứ hai: 13:00–15:00 Vật lý phòng D3.');
    expect(week).toContain('Quá hạn, chưa đánh dấu xong: báo cáo lab thứ tư 23/12 (đã qua).');
    expect(week).toContain('Buổi học đã xếp: tối nay 20:45 làm đồ án.');
    const tonight = dayNote(t.store, NOW, 'tối nay tôi nên làm gì trước')!;
    expect(tonight).toContain('đồ án thứ hai 28/12 (còn 4 ngày)');
    expect(tonight).not.toContain('Vật lý');
  });
});
