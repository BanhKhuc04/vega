import { describe, expect, it } from 'vitest';
import { promises } from '../src/honest';
import { levelOf } from '../src/privacy';
import { askedTogether, asksAiCost, asksMeaning, oneMore, rewrites, writesText } from '../src/said';
import { makeAgent } from './harness';
import { home } from './pc-off-home';

describe('what 126 everyday sentences showed (bench/cases-all.jsonl), no AI', () => {
  it('several questions in one breath are each answered', async () => {
    const h = home();
    h.store.addClass({ weekday: 3, start: 420, end: 570, periods: null, subject: 'Giải tích', room: 'D9-301' });
    h.store.addDeadline('báo cáo lab', '2027-01-04', [], 0);
    const a = await h.say('mai học gì, mấy giờ, có mưa không');
    expect(a).toMatch(/Giải tích.*mưa/);
    expect(await h.say('bây giờ mấy giờ và hạn nộp gần nhất là gì')).toMatch(/Bây giờ là .*báo cáo lab/);
    await h.say('ghi 30 nghìn tiền ăn trưa, 20 nghìn gửi xe, với thêm giấy vào danh sách mua');
    expect(h.store.listItems('shop').map((i) => i.text)).toEqual(['giấy']);
    expect(await h.say('mấy giờ rồi ấy nhỉ')).toMatch(/^Bây giờ là/);
    expect(await h.say('hôm nay tiêu bao nhiêu')).toContain('50 nghìn');
  });

  it('one thing with commas in it stays one thing', () => {
    for (const s of ['thêm sữa, trứng vào danh sách mua', 'em ơi, mấy giờ rồi']) expect(askedTogether(s)?.length ?? 0, s).toBeLessThanOrEqual(2);
    expect(askedTogether('mai học gì, ở phòng nào')).toBeNull();
  });

  it('"cả bánh mì nữa" goes on the list, "bỏ cái đó đi" takes back the last thing written', async () => {
    const h = home();
    await h.say('thêm sữa vào danh sách mua');
    await h.say('thêm cả bánh mì nữa');
    expect(h.store.listItems('shop').map((i) => i.text)).toEqual(['sữa', 'bánh mì']);
    await h.say('thứ sáu tuần sau nộp bài tập mạng');
    expect(h.store.deadlines('2026-01-01', '2028-01-01')).toHaveLength(1);
    expect(await h.say('lùi lại hai ngày đi')).toMatch(/chủ nhật/i);
    expect(h.store.deadlines('2026-01-01', '2028-01-01')).toHaveLength(1);
    await h.say('bỏ cái đó đi');
    expect(h.store.deadlines('2026-01-01', '2028-01-01').filter((d) => !('doneAt' in d && d.doneAt))).toHaveLength(0);
  });

  it('a reminder whose words are corrected is changed, not only said to be', async () => {
    const h = home();
    await h.say('nhắc tôi 7 giờ tối mai đi học');
    await h.say('không phải đi học mà là đi chạy');
    expect(h.store.pendingReminders().map((r) => r.text)).toEqual(['đi chạy']);
    expect(await h.say('còn bao lâu')).toMatch(/^Còn .*đi chạy/);
    expect(h.store.pendingReminders()).toHaveLength(1);
  });

  it('a change that no tool made is never said to be made', () => {
    for (const s of ['Được ạ, em đã lùi lại một ngày.', 'Em đổi sang 8 giờ rồi ạ.', 'Dạ, em huỷ rồi ạ.']) expect(promises(s).kept, s).toEqual([]);
    expect(promises('Sếp đổi ý cũng được ạ.').kept).toHaveLength(1);
  });

  it('asked is not ordered, and each word is taken for what it means', async () => {
    const h = home();
    h.store.addDeadline('báo cáo lab', '2027-01-04', [], 0);
    expect(await h.say('cái nào gấp nhất')).toContain('báo cáo lab');
    expect(await h.say('đèn nào đang bật')).toBe('Không có đèn nào đang bật ạ.');
    expect(asksMeaning('ram là gì')).toBe(true);
    expect(asksMeaning('ram máy tôi còn bao nhiêu')).toBe(false);
    expect(asksAiCost('hôm nay tốn bao nhiêu tiền AI')).toBe(true);
    expect(asksAiCost('hôm nay tiêu bao nhiêu tiền')).toBe(false);
    expect(asksAiCost('ai tốn tiền nhất')).toBe(false);
    expect(oneMore('thêm 5 phút nữa')).toBeNull();
    expect(writesText('viết tin nhắn xin nghỉ học cho thầy')).toBe(true);
    expect(writesText('đọc tin nhắn cho tôi')).toBe(false);
    expect(rewrites('lịch sự hơn chút')).toBe(true);
  });

  it('a price of the day the AI did not look up is not said', async () => {
    const t = makeAgent({ config: { lang: 'vi' }, chat: async () => ({ message: { role: 'assistant', content: 'Giá vàng hôm nay là 7.100.000 đồng/ounce.' }, usage: { in: 1, out: 1 } }) });
    const { answer } = await t.agent.handle({ id: 'UI-1', text: 'giá vàng hôm nay', origin: 'owner' });
    expect(t.llm.calls).toBeGreaterThan(0);
    expect(answer).not.toMatch(/\d/);
  });

  it('a battery is no PIN, and a PIN still never leaves', () => {
    expect(levelOf('tìm hiểu về pin thể rắn')).toBe('normal');
    for (const s of ['mã pin của tôi', 'pin thẻ là gì nhỉ', 'pin điện thoại là 4821', 'đổi pin ngân hàng']) expect(levelOf(s), s).toBe('refuse');
  });

  it('the forecast answers clothes, the coldest hour and the whole week', async () => {
    const h = home();
    expect(await h.say('mai mặc gì đi học')).toMatch(/^Mai 13 đến 19 độ, sếp mặc thật ấm.*áo mưa/);
    expect(await h.say('thế có cần áo mưa không')).toMatch(/^Có ạ, mai/);
    expect(await h.say('thời tiết tuần này thế nào')).toMatch(/ngày tới từ .*Dễ mưa|mưa/);
  });
});
