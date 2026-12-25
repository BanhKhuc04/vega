import { describe, expect, it } from 'vitest';
import { routeIntent } from '../src/intent';
import { Lists } from '../src/lists';
import { routeLocal } from '../src/local';
import { Store } from '../src/store';
import { parseStudy } from '../src/study';
import { asksFor } from '../src/text';
import { simRegistry } from '../bench/registry';
import { makeAgent, script } from './harness';

const NOW = new Date(2026, 11, 24, 10, 0).getTime();
const HOME = { defaultRoom: 'bedroom' };
const owner = (text: string) => ({ id: text, text, origin: 'owner' as const });

describe('a sentence that asks for something records nothing', () => {
  const ASKS = ['tìm hiểu', 'Vegas ơi, tìm hiểu', 'em tìm hiểu giúp tôi', 'tôi muốn tìm hiểu cách', 'tim hieu cach', 'nghiên cứu', 'so sánh', 'tìm', 'cách', 'chỉ tôi cách', 'cho tôi biết cách', 'làm sao để', 'làm thế nào để', 'có nên', 'nên', 'vì sao', 'hướng dẫn', 'giải thích', 'research', 'how to', 'should I'];
  const TOPICS = ['trả nợ 20 triệu', 'vay tín chấp 50 triệu', 'bài tập lớn nộp ngày 27/12', 'thi Giải tích ngày 28/12', 'thứ 3 tiết 1-3 Giải tích phòng D9', 'mua laptop 15 triệu', 'học Giải tích 45 phút', 'thêm sữa vào danh sách mua', 'thêm việc gọi mẹ', 'nhắc tôi 9 giờ sáng mai gọi mẹ', 'nhắc tôi uống thuốc 8 giờ sáng mỗi ngày'];

  it.each(ASKS)('%s …', async (ask) => {
    const h = makeAgent({ chat: script(...TOPICS.map(() => [])), deps: { now: () => NOW } });
    for (const t of TOPICS) await h.agent.handle(owner(`${ask} ${t}`));
    expect(h.store.deadlines('2000-01-01', '2100-01-01')).toEqual([]);
    expect(h.store.classes()).toEqual([]);
    expect(h.store.pendingReminders()).toEqual([]);
    expect([...h.store.listItems('shop'), ...h.store.listItems('todo')]).toEqual([]);
    for (const t of TOPICS) expect(parseStudy(`${ask} ${t}`, NOW)?.do ?? '', t).not.toMatch(/_add|_start/);
    expect(routeLocal(`${ask} tập trung 25 phút`, simRegistry(), HOME) ?? [], ask).not.toContainEqual(expect.objectContaining({ name: 'run_scene' }));
    expect(routeIntent(`${ask} học bài 45 phút`, simRegistry(), HOME) ?? [], ask).not.toContainEqual(expect.objectContaining({ name: 'run_scene' }));
  });

  it.each(['mua laptop 15 triệu có nên không', 'vay 50 triệu thì có nên', 'ăn phở 50k ở đâu', 'học Giải tích 45 phút ở đâu'])('asked at the end: %s', (t) => expect(parseStudy(t, NOW)).toBeNull());

  it('the same words inside a record stay a record', () => {
    for (const t of ['sách hướng dẫn 50k', 'mua sách cách nấu ăn 80k', 'hướng dẫn viên 500k', 'chi 50k ăn phở', 'trả nợ 20 triệu']) expect(parseStudy(t, NOW), t).toMatchObject({ do: 'spend_add' });
    for (const t of ['nghiên cứu khoa học nộp ngày 27/12', 'Cách mạng công nghiệp thi ngày 28/12', 'tim mạch thi ngày 28/12', 'nộp bài tìm hiểu văn hoá ngày 27/12']) expect(parseStudy(t, NOW), t).toMatchObject({ do: 'deadline_add' });
    expect(new Lists(new Store(':memory:')).parse('thêm việc tìm hiểu học bổng')).toEqual({ name: 'list_add', args: { list: 'todo', items: ['tìm hiểu học bổng'] } });
    for (const t of ['nhắc tôi 9 giờ sáng mai tìm hiểu học bổng', 'bật đèn', 'hôm nay tiêu bao nhiêu']) expect(asksFor(t), t).toBe(false);
  });

  it('"đã mua sữa chưa" does not take the milk off the list, "đã mua sữa chua" and "đã mua sữa" do', () => {
    const l = new Lists(new Store(':memory:'));
    for (const t of ['đã mua sữa chưa', 'đã mua sữa chưa?', 'đã mua sữa ở đâu', 'mua sữa rồi có tốt không', 'làm xong bài tập chưa']) expect(l.parse(t), t).toBeNull();
    expect(l.parse('đã mua sữa chua')).toMatchObject({ name: 'list_done', args: { item: 'sữa chua' } });
    expect(l.parse('đã mua sữa')).toMatchObject({ name: 'list_done', args: { item: 'sữa' } });
  });
});

it('"what is a black hole" is not the bedroom temperature', () => {
  for (const t of ['what is a black hole', 'black hole là gì', 'how do black holes form']) expect(routeIntent(t, simRegistry(), HOME), t).toBeNull();
  expect(routeIntent('how hot is it', simRegistry(), HOME)).toEqual([{ name: 'get_sensor', args: { metric: 'temp', room: 'bedroom' } }]);
});
