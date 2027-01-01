import { expect, it } from 'vitest';
import { Assistant } from '../src/assistant';
import { Store } from '../src/store';
import { Study, nearDay, parseStudy } from '../src/study';
import { makeAgent } from './harness';

const NOW = new Date(2026, 11, 24, 14, 32).getTime(); // a Thursday
function home() {
  const store = new Store(':memory:');
  store.addClass({ weekday: 5, start: 420, end: 570, periods: null, subject: 'Giải tích', room: 'D9' });
  store.addClass({ weekday: 5, start: 780, end: 900, periods: null, subject: 'Vật lý', room: null });
  store.addClass({ weekday: 1, start: 780, end: 840, periods: null, subject: 'Điện tử', room: null });
  store.addDeadline('báo cáo lab', '2026-12-28', [], NOW);
  const study = new Study(store, () => NOW);
  return (said: string) => {
    const call = parseStudy(said, NOW, ['Giải tích', 'Vật lý', 'Điện tử']);
    return call ? study.run(call).text : null;
  };
}

it('the week is read from the timetable, not guessed by the AI', () => {
  const ask = home();
  for (const [said, answer] of [
    ['hôm nào được dậy muộn', 'Bảy ngày tới sếp chỉ có lớp sáng mai, các hôm khác dậy muộn được ạ.'],
    ['hôm nào trong tuần tôi được dậy muộn', 'Bảy ngày tới sếp chỉ có lớp sáng mai, các hôm khác dậy muộn được ạ.'],
    ['tuần sau hôm nào tôi được ngủ nướng', 'Tuần sau sếp chỉ có lớp sáng thứ sáu, các hôm khác dậy muộn được ạ.'],
    ['tuần sau hôm nào tôi rảnh', 'Tuần sau sếp chỉ có lớp thứ hai và thứ sáu, các hôm khác không có lớp ạ.'],
    ['tuần sau tôi bận hôm nào', 'Tuần sau sếp có lớp thứ hai và thứ sáu, các hôm khác thì không ạ.'],
    ['hôm nào bận nhất tuần sau', 'Tuần sau bận nhất là thứ sáu, sếp có 2 lớp: 7:00–9:30 Giải tích phòng D9; 13:00–15:00 Vật lý.'],
    ['bạn tôi hỏi thứ bảy tôi rảnh không', 'Theo lịch học thì thứ bảy sếp rảnh, không có lớp nào ạ.'],
    ['sáng thứ hai tôi có rảnh không', 'Theo lịch học thì sáng thứ hai sếp rảnh, không có lớp nào ạ.'],
    ['chiều thứ hai tôi có bận không', 'Chiều thứ hai sếp bận, có 1 lớp: 13:00–14:00 Điện tử.'],
    ['thứ hai mấy giờ tan', 'Thứ hai sếp tan lúc 14:00, sau Điện tử ạ.'],
    ['mai mấy giờ thì tôi học xong hết', 'Mai sếp tan lúc 15:00, sau Vật lý ạ.'],
    ['tối chủ nhật chuẩn bị gì', 'Thứ hai sếp có lớp đầu là 13:00–14:00 Điện tử, và phải nộp báo cáo lab.'],
    ['tối nay cần chuẩn bị gì cho mai', 'Mai sếp có lớp đầu là 7:00–9:30 Giải tích phòng D9, cả ngày 2 lớp.'],
    ['thứ bảy chuẩn bị gì', 'Thứ bảy sếp không có lớp hay hạn nộp nào, nên không phải chuẩn bị gì ạ.'],
  ]) expect(ask(said!), said).toBe(answer);
  expect(ask('sáng mai tôi có phải dậy sớm không')).toContain('Mai 7:00 sếp học Giải tích');
});

it('what is not about the days of the owner is left alone', () => {
  const ask = home();
  for (const said of ['mẹ tôi mai có bận không', 'cuối tuần đi chơi đâu cho vui nhỉ', 'trưa mai nên nấu gì cho nhanh', 'mai tôi dậy muộn', 'tối nay nên uống trà hay cà phê', 'bao giờ thì xong', 'mai tôi có rảnh không', 'chuẩn bị gì cho buổi phỏng vấn thứ hai'])
    expect(ask(said), said).toBeNull();
});

it('tomorrow called by its weekday is tomorrow', () => {
  expect(nearDay('chiều thứ sáu tôi có rảnh không', NOW)).toBe('chiều ngày mai tôi có rảnh không');
  expect(nearDay('bạn tôi hỏi thứ năm này tôi bận gì không', NOW)).toBe('hôm nay tôi bận gì không');
  for (const far of ['thứ sáu tuần sau tôi rảnh không', 'thứ bảy tôi rảnh không']) expect(nearDay(far, NOW)).toBe(far);
});

it('a day with classes is never called empty', async () => {
  const ask = async (events: object[]) => {
    const t = makeAgent({ deps: { now: () => NOW } });
    const assistant = new Assistant({ bus: t.bus, registry: t.registry, store: t.store, config: t.config, now: () => NOW, later: () => {} });
    Object.assign(assistant, { calendarAt: NOW, events });
    t.agent['deps'].assistant = assistant;
    t.store.addClass({ weekday: 5, start: 420, end: 570, periods: null, subject: 'Giải tích', room: null });
    return (await t.agent.handle({ id: 'w', text: 'mai tôi có rảnh không', origin: 'owner' })).calls.map((c) => c.name);
  };
  expect(await ask([])).toEqual(['study']);
  expect(await ask([{ id: 'e', title: 'Họp', start: NOW + 86_400_000, end: NOW + 90_000_000, allDay: false }])).toEqual(['calendar_list', 'study']);
});
