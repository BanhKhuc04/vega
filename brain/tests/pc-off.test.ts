import { describe, expect, it } from 'vitest';
import { notNow, notThere } from '../src/local';
import { home } from './pc-off-home';

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();

describe('from the phone with the PC off', () => {
  it('an hour the owner names for a reminder is kept, also for homework; without one it stays a deadline', async () => {
    const h = home();
    expect(await h.say('thứ năm này 7 giờ tối nhắc tôi nộp báo cáo')).toContain('19:00');
    expect(h.store.pendingReminders()).toMatchObject([{ at: at(31, 19), text: 'nộp báo cáo' }]);
    expect(await h.say('thứ năm này nộp bài tập lý')).toContain('Đã ghi hạn');
    expect(await h.say('hạn nộp bài tập hoá thứ năm trước 8 giờ sáng')).toContain('Đã ghi hạn');
  });

  it('a reminder is cancelled and moved by its words, and the answer says which', async () => {
    const h = home();
    await h.say('nhắc tôi 9 giờ rưỡi tối tưới cây');
    expect(await h.say('dời lời nhắc tưới cây sang 10 giờ')).toMatch(/22:00.*tưới cây/);
    expect(h.store.pendingReminders()).toMatchObject([{ at: at(29, 22), text: 'tưới cây' }]);
    expect(await h.say('thôi đừng nhắc tưới cây nữa')).toContain('tưới cây');
    expect(h.store.pendingReminders()).toEqual([]);
    expect(await h.say('huỷ lời nhắc tưới cây')).toContain('không thấy lời nhắc nào');
  });

  it('a switch forgotten is switched, not a memory forgotten; asked about, it is only read', async () => {
    const h = home();
    await h.say('bật đèn phòng khách lên giúp tôi');
    h.sets.length = 0;
    expect(await h.say('đèn phòng khách tắt chưa')).toBe('Đèn phòng khách đang tắt ạ.'); // the simulator reports nothing back
    expect(await h.say('quạt trần còn chạy không')).toBe('Nhà chưa có quạt trần nào nối với em ạ.');
    expect(h.sets).toEqual([]);
    expect(await h.say('tôi quên tắt đèn phòng khách rồi, em tắt giúp tôi nhé')).toBe('Đã tắt đèn phòng khách');
    expect(await h.say('quên tắt ổ cắm bếp rồi, tắt hộ anh')).toContain('Xác nhận'); // a plug that asks first still does
  });

  it('rain is answered with rain; who is in, the PC and the Pi are answered from what is known', async () => {
    const h = home();
    expect(await h.say('hôm nay trời có mưa không')).toBe('Hôm nay có thể mưa, khả năng cao nhất 60% vào khoảng 19 giờ, sếp mang áo mưa nhé.');
    expect(await h.say('trời có mưa không')).toContain('60%');
    expect(await h.say('hôm nay trời thế nào')).toContain('19 độ');
    expect(await h.say('có ai ở nhà không')).toBe('Em không thấy ai ở nhà ạ.');
    h.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    expect(await h.say('máy tính bật chưa')).toContain('Máy tính đang tắt');
    h.registry.pi = { cpuPct: 12, tempC: 51, memPct: 40, uptimeS: 9 };
    expect(await h.say('con pi có ổn không')).toBe('Pi ổn ạ, 51 độ, CPU 12%, RAM 40%.');
    expect(await h.say('bật đèn khi tôi về tới nhà')).toContain('chưa làm theo lúc sếp về');
  });

  it("a machine's heat is never a room's", async () => {
    const h = home();
    h.agent.pcStateMsg(JSON.stringify({ v: 1, online: false }));
    h.registry.pi = { cpuPct: 12, tempC: 51, memPct: 40, uptimeS: 90000 };
    for (const s of ['cpu bao nhiêu độ', 'laptop có nóng không', 'card đồ hoạ mấy độ']) expect(await h.say(s), s).toContain('Máy tính đang tắt');
    for (const s of ['pi nóng không', 'máy chủ mấy độ rồi']) expect(await h.say(s), s).toContain('51 độ');
    expect(await h.say('tủ lạnh mấy độ')).toContain('không có cảm biến');
    expect(await h.say('phòng ngủ mấy độ')).toContain('Phòng ngủ');
    for (const s of ['cây trồng bao nhiêu độ là hợp', 'điện thoại tôi nóng quá', 'máy lạnh mấy độ']) expect(await h.say(s), s).not.toContain('Phòng ngủ');
    expect(await h.say('hệ thống có ổn không')).toContain('Mọi thứ ổn');
  });

  it('a time with nothing to be reminded of asks what for; the next words are it, even an order', async () => {
    const h = home();
    for (const [s, what] of [['nhắc tôi lúc 8 giờ tối', 'gọi mẹ'], ['5 giờ chiều nhắc tôi với', 'tắt đèn phòng khách']] as const) {
      expect(await h.say(s)).toBe('Nhắc sếp việc gì ạ?');
      expect(await h.say(what)).toContain(`em sẽ nhắc: ${what}`);
    }
    expect(h.store.pendingReminders().map((r) => r.text)).toEqual(['tắt đèn phòng khách', 'gọi mẹ']);
    expect(h.sets).toEqual([]);
    expect(await h.say('trưa nay nhắc tôi uống thuốc')).toContain('Giờ đó qua rồi'); // it is 15:00
  });

  it('all reminders go only after a yes; an alarm every day is not dropped for one day', async () => {
    const h = home();
    await h.say('nhắc tôi 9 giờ tối uống thuốc');
    await h.say('báo thức 6 giờ sáng mỗi ngày');
    expect(await h.say('xoá hết lời nhắc')).toContain('Xác nhận');
    expect(h.store.pendingReminders()).toHaveLength(2);
    expect(await h.say('mai đừng báo thức')).toContain('lặp lại');
    expect(h.store.pendingReminders()).toHaveLength(2);
    await h.say('xoá hết lời nhắc');
    await h.say('có');
    expect(h.store.pendingReminders()).toEqual([]);
  });

  it('an order not to, later, or when something happens does nothing and says the true reason', async () => {
    const h = home();
    for (const [s, answer] of [
      ['đừng bật đèn', 'Vâng, em không bật'], ['khoan tắt đèn đã', 'Vâng, em không tắt'], ['khoan đã', 'em đợi'],
      ['10 phút nữa tắt đèn phòng khách', 'chưa hẹn giờ tắt'], ['tắt đèn lúc 11 giờ', 'chưa hẹn giờ tắt'],
      ['trời tối thì bật đèn', 'đợi điều kiện'], ['tắt đèn khi tôi ngủ', 'đợi điều kiện'], ['trên 30 độ thì bật quạt', 'đợi điều kiện'],
      ['bật đèn phòng tắm', 'Nhà chưa có đèn phòng tắm'],
    ] as const) expect(await h.say(s), s).toContain(answer);
    expect(h.sets).toEqual([]);
    for (const s of ['đừng quên tắt đèn nhé', 'khi nào thì nên bật quạt', 'khi tắt đèn tôi hay sợ', 'đừng bật đèn, bật quạt', 'sao em không bật đèn', 'mở đèn pin']) expect(notNow(s) ?? notThere(s, h.registry), s).toBeNull();
  });

  it('who switched it: the hour is known, the person is not', async () => {
    const h = home();
    h.store.addDeviceEvent({ ts: new Date(2026, 11, 28, 22, 5).getTime(), device: 'livingroom/light', event: 'on', by: null, finger: null });
    expect(await h.say('ai bật đèn phòng khách vậy')).toBe('Đèn phòng khách bật lần cuối lúc 22:05 ngày 28/12 ạ. Em chỉ ghi giờ, không ghi ai bật.');
    expect(await h.say('còn đèn nào sáng không')).toBe('Không có đèn nào đang bật ạ.');
  });

  it('things joined by "với" are separate; an item leaves the list in other words', async () => {
    const h = home();
    await h.say('thêm trứng với rau, thịt vào danh sách đi chợ');
    expect(h.store.listItems('shop').map((x) => x.text)).toEqual(['trứng', 'rau', 'thịt']);
    for (const s of ['khỏi mua trứng nữa', 'tôi mua rau rồi', 'lấy thịt ra khỏi danh sách']) await h.say(s);
    expect(h.store.listItems('shop')).toEqual([]);
  });

  it('a price, a wish or money coming in is never written as spent; two purchases are two', async () => {
    const h = home();
    const total = () => h.store.spendTotal(at(1, 0), at(31, 23));
    for (const s of ['cái laptop này 25 triệu', 'iphone mới giá 30 triệu đắt quá', 'lương tháng này được 15 triệu', 'mẹ cho tôi 500k', 'tôi muốn mua cái áo 300k', 'vàng hôm nay 85 triệu một lượng', 'nhà ở đây 3 tỷ 500 triệu', 'sắp phải đóng học phí 12 triệu', 'bạn tôi vừa mua xe 60 triệu']) {
      await h.say(s);
      expect(total(), s).toBe(0);
    }
    await h.say('ăn trưa 40k, đổ xăng 50k');
    expect(h.store.spends(5).map((x) => [x.amount, x.note]).sort()).toEqual([[40000, 'ăn trưa'], [50000, 'đổ xăng']]);
    await h.say('35k ăn sáng, 10k gửi xe');
    await h.say('mua laptop 18 triệu');
    expect(total()).toBe(18_135_000);
    expect(await h.say('xoá khoản chi vừa nãy đi')).toContain('18 triệu mua laptop');
  });

  it("spoiled food is no deadline; the system's state is a Vietnamese sentence even with no numbers from the Pi", async () => {
    const h = home();
    expect(await h.say('sữa hết hạn hai ngày uống được không')).not.toContain('hạn nào');
    for (const s of ['hệ thống có ổn không', 'pi nóng không']) expect(await h.say(s), s).toMatch(/Pi.*chưa gửi số đo/);
  });
});
