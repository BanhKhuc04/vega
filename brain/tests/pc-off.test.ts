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
      expect(await h.say(what)).toContain(`em nhắc sếp: ${what}`);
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

  it('reminders: "kém" after the part of the day, days from today, midnight, the working week', async () => {
    for (const [s, when, text] of [
      ['tối nay tám giờ kém mười nhắc tôi gọi bố', at(29, 19, 50), 'gọi bố'],
      ['hai ngày nữa 10 giờ sáng nhắc tôi trả phòng', at(31, 10), 'trả phòng'],
      ['một tuần nữa nhắc tôi thay nước bể cá', at(36, 8), 'thay nước bể cá'],
      ['12 giờ đêm nay nhắc tôi khoá cổng', at(30, 0), 'khoá cổng'],
      ['12 giờ đêm mai nhắc tôi khoá cổng', at(31, 0), 'khoá cổng'],
      ['1 giờ đêm nay nhắc tôi xem máy bơm', at(30, 1), 'xem máy bơm'],
      ['nhắc giúp tôi 8 giờ tối cắm cơm với nha em', at(29, 20), 'cắm cơm'],
    ] as const) {
      const h = home();
      await h.say(s);
      expect(h.store.pendingReminders(), s).toMatchObject([{ at: when, text }]);
    }
    for (const s of ['ngày đi làm 7 giờ sáng nhắc tôi mang thẻ', 'báo thức 6 giờ mỗi ngày trừ cuối tuần', 'ngày thường 7 giờ gọi tôi dậy']) {
      const h = home();
      expect(await h.say(s), s).toContain('thứ hai đến thứ sáu hằng tuần');
    }
    const h = home();
    expect(await h.say('nhắc tôi 26 giờ gọi mẹ')).toBe('Không có 26 giờ ạ, sếp nói lại giờ nhé.');
    for (const s of ['9 giờ sáng nay nhắc tôi uống nước', 'mỗi sáng 6 giờ mẹ gọi tôi dậy', '3 ngày nữa là sinh nhật bố', 'đi sớm hơn 10 phút nhé']) await h.say(s);
    expect(h.store.pendingReminders()).toEqual([]);
  });

  it('reminders: when one rings, moved by an amount, some cancelled by their count', async () => {
    const h = home();
    await h.say('nhắc tôi 9 giờ tối uống thuốc');
    await h.say('đặt báo thức 6 giờ sáng mai');
    expect(await h.say('mấy giờ nhắc tôi uống thuốc')).toBe('Uống thuốc lúc 21:00 hôm nay ạ.');
    expect(await h.say('báo thức mai mấy giờ')).toBe('Báo thức lúc 06:00 ngày mai ạ.');
    await h.say('nhắc uống thuốc sớm hơn 10 phút nhé');
    await h.say('cho báo thức lùi 15 phút');
    expect(h.store.pendingReminders().map((r) => r.at).sort()).toEqual([at(29, 20, 50), at(30, 6, 15)]);
    expect(await h.say('xoá ba lời nhắc')).not.toContain('huỷ');
    expect(await h.say('xoá cả hai lời nhắc')).toContain('Xác nhận');
    expect(h.store.pendingReminders()).toHaveLength(2);
  });

  it('"everything but this one" never touches that one, and does nothing when the name is not known', async () => {
    const h = home();
    for (const s of ['tắt hết, để lại đèn phòng khách', 'tắt hết trừ đèn phòng khách', 'tắt hết đèn trừ đèn phòng khách', 'tắt hết trừ tủ lạnh', 'tắt hết đèn trừ', 'đừng tắt hết, để lại đèn phòng khách']) await h.say(s);
    expect(h.sets.filter((x) => JSON.stringify(x).includes('livingroom'))).toEqual([]);
    expect(await h.say('tắt hết trừ quạt trần')).toContain('chưa tắt gì');
    for (const [s, answer] of [['bật đèn phòng khách, à mà thôi', 'không bật'], ['tắt đèn đi à thôi khỏi', 'không tắt']] as const) expect(await h.say(s), s).toContain(answer);
    expect(h.sets).toEqual([]);
    await h.say('thôi tắt đèn đi');
    expect(h.sets).toHaveLength(1);
  });

  it('a light, a socket and a door asked in other words; good night inside a sentence', async () => {
    const h = home();
    for (const s of ['đèn phòng khách thế nào rồi', 'phòng khách có đang bật đèn không', 'tôi có quên tắt đèn phòng khách không']) expect(await h.say(s), s).toBe('Đèn phòng khách đang tắt ạ.');
    expect(await h.say('ổ cắm bếp có điện không')).toBe('Ổ cắm bếp đang tắt ạ.');
    expect(await h.say('đèn nào chưa tắt')).toBe('Không có đèn nào đang bật ạ.');
    expect(await h.say('hôm qua ai bật đèn phòng khách')).toContain('Hôm qua em không thấy');
    expect(await h.say('cửa sổ đóng chưa')).toContain('chưa có cảm biến');
    for (const s of ['cửa hàng mở chưa', 'khu mình có điện không', 'con tôi ngủ ngon rồi', 'anh ngủ rồi', 'sao tôi ngủ không ngon']) await h.say(s);
    expect(h.sets).toEqual([]);
    expect(await h.say('muộn rồi, chúc em ngủ ngon nhé')).toContain('Chế độ ngủ');
  });

  it('dates, appointments, rain', async () => {
    const h = home();
    const say = h.say;
    expect(await say('hôm nay là ngày mấy tháng mấy')).toContain('29/12/2026');
    expect(await say('nay ngày bao nhiêu rồi')).toContain('29/12/2026');
    expect(await say('mai là thứ mấy')).toBe('Mai là thứ Tư, 30/12/2026.');
    expect(await say('hôm nay ngày mấy âm lịch')).toBe('Hôm nay là ngày 21 tháng 11 âm lịch ạ.');
    expect(await say('ngày 5 tháng 3 dương là mấy âm lịch')).toBe('Em chưa xem được lịch âm ạ.');
    expect(await say('chiều nay có cần mang ô không')).toContain('mưa');
    const { deps } = h.agent as unknown as { deps: { assistant: { events: unknown[] } } };
    deps.assistant.events = [{ id: 'e', title: 'Họp nhóm đồ án', start: at(30, 14), end: at(30, 15), allDay: false }];
    for (const s of ['mai họp mấy giờ', 'khi nào thì họp nhóm']) expect(await say(s), s).toBe('Họp nhóm đồ án lúc 14:00 ngày mai ạ.');
    expect(await say('ngày mai tôi phải gặp ai không')).toContain('Họp nhóm đồ án');
    for (const s of ['mấy giờ mặt trời mọc', 'họp phụ huynh thường mấy giờ']) expect(await say(s), s).not.toContain('Họp nhóm');
  });

  it('the shopping list, a fact and the last spending in everyday words', async () => {
    const h = home();
    for (const s of ['có trứng rồi', 'trứng không cần nữa', 'mẹ mua trứng rồi', 'trong danh sách mua bỏ trứng đi']) {
      await h.say('thêm trứng vào danh sách mua');
      for (const no of ['hết trứng rồi', 'đừng bỏ trứng', 'trứng rán ngon rồi', 'mua trứng chưa', 'tôi có rồi']) await h.say(no);
      expect(h.store.listItems('shop'), s).toHaveLength(1);
      await h.say(s);
      expect(h.store.listItems('shop'), s).toEqual([]);
    }
    await h.say('thêm sữa vào danh sách mua');
    expect(await h.say('danh sách mua còn mấy món')).toContain('(1)');
    expect(await h.say('note lại là tôi gửi xe ở tầng hầm B2')).toContain('Đã nhớ');
    expect(await h.say('xe tôi để đâu ấy nhỉ')).toContain('tầng hầm B2');
    expect(await h.say('ghi chú là gì')).not.toContain('Đã nhớ');
    await h.say('ăn trưa 40k');
    expect(await h.say('ghi nhầm rồi, xoá khoản vừa rồi đi')).toContain('Đã xoá khoản 40 nghìn');
  });

  it('a purchase is written on the day it was made; a day that is not sure is asked and nothing is written', async () => {
    const day = async (s: string) => {
      const h = home();
      const answer = await h.say(s);
      const [x] = h.store.spends(5);
      return x ? `${new Date(x.ts).getDate()}/${new Date(x.ts).getMonth() + 1} ${x.amount} ${x.note}` : answer.slice(0, 27);
    };
    expect(await day('hôm qua uống cà phê 45k')).toBe('28/12 45000 uống cà phê');
    expect(await day('đổ xăng 60k tối qua')).toBe('28/12 60000 đổ xăng');
    expect(await day('ngày 24 mua hoa 150k')).toBe('24/12 150000 ngày 24 mua hoa');
    expect(await day('tôi qua chợ mua thịt 90k')).toBe('29/12 90000 tôi qua chợ mua thịt');
    expect(await day('đóng tiền điện tháng trước 400k')).toBe('29/12 400000 đóng tiền điện tháng trước');
    expect(await day('ăn tối trăm rưỡi')).toBe('29/12 150000 ăn tối');
    for (const s of ['tuần trước mua giày 800k', 'thứ hai đóng học phí 3 triệu', 'tháng 11 mua giày 800k', 'hôm qua ăn 50k hôm nay đổ xăng 70k']) expect(await day(s), s).toBe('Sếp chi khoản đó hôm nào ạ?');
    for (const s of ['tôi còn 200k', 'trong ví còn 300k', 'suýt nữa mất 500k', 'mẹ mua áo 300k', 'mai đóng tiền nhà 3 triệu', 'tôi chưa đóng tiền điện 400k']) expect(await day(s), s).not.toMatch(/^\d/);
  });

  it('the air of a room with no sensor is not told from another room', async () => {
    const h = home();
    expect(await h.say('phòng tắm mấy độ')).toBe('Phòng tắm chưa có cảm biến nối với em nên em không biết ạ.');
    expect(await h.say('độ ẩm phòng của mẹ')).toContain('chưa có cảm biến');
    for (const s of ['phòng ngủ mấy độ', 'phòng mấy độ', 'phòng tôi mấy độ']) expect(await h.say(s), s).toContain('Phòng ngủ 27,4');
  });

  it('the room of a subject with no day said is the next class of it', async () => {
    const h = home();
    await h.say('thứ 5 tiết 1-3 Giải tích phòng D9');
    await h.say('có');
    expect(await h.say('Giải tích học phòng nào')).toMatch(/^Thứ năm .*Giải tích phòng D9/);
    expect(await h.say('hôm nay học phòng nào')).not.toContain('D9');
  });

  it('a reminder with no hour asks for it; moved by the name alone; called back in some minutes', async () => {
    const h = home();
    expect(await h.say('nhắc tôi gọi cho bố nhé')).toBe('Mấy giờ em nhắc ạ?');
    expect(h.store.pendingReminders()).toEqual([]);
    await h.say('8 giờ tối');
    expect(h.store.pendingReminders()).toMatchObject([{ at: at(29, 20), text: 'gọi cho bố' }]);
    await h.say('đổi giờ gọi cho bố sang 9 giờ tối');
    await h.say('5 phút nữa gọi tôi');
    await h.say('mốt nhắc tôi trả sách');
    expect(h.store.pendingReminders().map((r) => r.at).sort()).toEqual([at(29, 15, 5), at(29, 21), at(31, 8)]);
  });

  it('the shopping list: something needed goes on it, all of it goes only after a yes; "leave it" switches nothing', async () => {
    const h = home();
    await h.say('cần mua kem đánh răng');
    await h.say('thêm bột giặt vào danh sách');
    for (const s of ['tôi cần mua nhà', 'cần mua gì không', 'tôi phải mua vé máy bay']) await h.say(s);
    expect(h.store.listItems('shop').map((x) => x.text)).toEqual(['kem đánh răng', 'bột giặt']);
    expect(await h.say('xoá hết danh sách mua')).toContain('gạch kem đánh răng khỏi danh sách');
    expect(h.store.listItems('shop')).toHaveLength(2);
    await h.say('có');
    expect(h.store.listItems('shop')).toEqual([]);
    for (const s of ['để nguyên đèn phòng khách nhé', 'cứ để đèn sáng']) expect(await h.say(s), s).toBe('Vâng, em để nguyên ạ.');
    expect(h.sets).toEqual([]);
    await h.say('tắt đèn khách');
    expect(h.sets).toHaveLength(1);
  });

  it('while VEGAS waits for the hour or the task, an order or a question of its own runs and what was asked is dropped', async () => {
    const after = async (first: string, second: string) => {
      const h = home();
      await h.say(first);
      const answer = await h.say(second);
      return { answer, sets: h.sets.length, spends: h.store.spends(5).length, list: h.store.listItems('shop').length, reminders: h.store.pendingReminders() };
    };
    for (const first of ['nhắc tôi gọi cho bố', '9 giờ tối nhắc tôi']) {
      expect(await after(first, 'bật đèn phòng khách đi'), first).toMatchObject({ sets: 1, reminders: [] });
      expect((await after(first, 'tắt ổ cắm bếp đi')).answer, first).toContain('Xác nhận: tắt ổ cắm bếp');
      expect(await after(first, 'ăn phở 50k'), first).toMatchObject({ spends: 1, reminders: [] });
      expect(await after(first, 'thêm sữa vào danh sách mua'), first).toMatchObject({ list: 1, reminders: [] });
      expect(await after(first, 'đèn phòng khách sáng chưa'), first).toMatchObject({ answer: 'Đèn phòng khách đang tắt ạ.', reminders: [] });
      for (const no of ['thôi', 'thôi khỏi', 'không cần nữa']) expect(await after(first, no), no).toMatchObject({ answer: 'Vâng, em bỏ ạ.', reminders: [] });
    }
    expect(await after('nhắc tôi gọi cho bố', 'bật đèn phòng khách')).toMatchObject({ sets: 1, reminders: [] });
    for (const [s, when] of [['8', at(29, 20)], ['lúc 7 rưỡi tối nhé', at(29, 19, 30)], ['mai', at(30, 8)]] as const) expect((await after('nhắc tôi gọi cho bố', s)).reminders, s).toMatchObject([{ at: when, text: 'gọi cho bố' }]);
    // what to be reminded of may well be a lamp; another hour is no task
    expect(await after('9 giờ tối nhắc tôi', 'tắt đèn phòng khách')).toMatchObject({ sets: 0, reminders: [{ at: at(29, 21), text: 'tắt đèn phòng khách' }] });
    expect(await after('9 giờ tối nhắc tôi', '8 giờ tối')).toMatchObject({ answer: 'Nhắc sếp việc gì ạ?', reminders: [] });
    // a time of its own is never put at the hour that waited: an alarm of 6 was set for 21:00 the next day
    expect((await after('9 giờ tối nhắc tôi', 'đặt báo thức 6 giờ sáng mai')).reminders).toMatchObject([{ at: at(30, 6), text: 'Báo thức' }]);
    for (const s of ['sáng mai bật đèn phòng khách', '15 phút nữa uống thuốc', 'đặt báo thức sáng mai', 'đừng tắt đèn', 'kể chuyện đi', 'tôi mệt quá', 'bật chế độ tập trung', 'tập trung 25 phút', 'đèn phòng khách đang bật hay tắt']) expect(await after('9 giờ tối nhắc tôi', s), s).toMatchObject({ sets: 0, reminders: [] });
    for (const s of ['đón con', 'kiểm tra xem cửa khoá chưa', 'đừng quên khoá cửa', 'kể chuyện cho con', 'mua đồ ăn tối', 'học bài']) expect((await after('9 giờ tối nhắc tôi', s)).reminders, s).toMatchObject([{ at: at(29, 21), text: s }]);
    for (const s of ['ừm 8 giờ tối', 'nhắc tôi lúc 8 giờ tối nhé', '8 giờ tối nhắc tôi', 'tám giờ tối đi']) expect((await after('nhắc tôi gọi cho bố', s)).reminders, s).toMatchObject([{ at: at(29, 20), text: 'gọi cho bố' }]);
    expect((await after('nhắc tôi gọi cho bố', '30 phút nữa đi')).reminders).toMatchObject([{ at: at(29, 15, 30), text: 'gọi cho bố' }]);
  });

  it('a complaint is no task; "mai đi khám" asks the hour; an alarm "cho tôi" is not called that', async () => {
    const first = async (...said: string[]) => {
      const h = home();
      let answer = '';
      for (const s of said) answer = await h.say(s);
      return { answer, reminders: h.store.pendingReminders() };
    };
    for (const s of ['em chậm thế', 'bực mình thật', 'hỏi hoài', 'em nghe nhầm rồi', 'sai rồi', 'lại hỏi nữa', 'dở thế']) expect((await first('9 giờ tối nhắc tôi', s)).reminders, s).toEqual([]);
    for (const s of ['nói lại với mẹ', 'làm lại bài tập', 'hỏi lại cô giáo', 'lại nhà bà ngoại', 'nhớ mua sữa']) expect((await first('9 giờ tối nhắc tôi', s)).reminders, s).toMatchObject([{ at: at(29, 21), text: s }]);
    expect(await first('9 giờ tối nhắc tôi', 'mai đi khám')).toMatchObject({ answer: 'Mấy giờ em nhắc ạ?', reminders: [] });
    for (const [s, when] of [['8 giờ sáng', at(30, 8)], ['9 giờ tối nay', at(29, 21)]] as const) expect((await first('9 giờ tối nhắc tôi', 'mai đi khám', s)).reminders, s).toMatchObject([{ at: when, text: 'đi khám' }]);
    expect((await first('nhắc tôi mai đi khám')).reminders).toMatchObject([{ at: at(30, 8), text: 'đi khám' }]);
    expect((await first('nhắc tôi Mai đi khám')).reminders).toEqual([]); // a name
    for (const s of ['đặt báo thức 6 giờ sáng cho tôi', 'đặt báo thức cho tôi lúc 6 giờ', 'đặt cho tôi báo thức 6 giờ sáng', 'đặt báo thức 6 giờ sáng mỗi ngày cho tôi']) expect((await first(s)).reminders, s).toMatchObject([{ at: at(30, 6), text: 'Báo thức' }]);
  });

  it('"bực" is a mood, "bức" the heat; what it can do is told with no AI', async () => {
    const h = home();
    for (const s of ['bực mình thật', 'bực quá']) expect(await h.say(s), s).not.toContain('°C');
    for (const s of ['oi bức không', 'trong phòng oi bức quá']) expect(await h.say(s), s).toContain('Phòng ngủ 27,4');
    for (const s of ['bạn có thể làm được những gì', 'em giúp được gì cho tôi', 'em có những tính năng gì']) expect(await h.say(s), s).toContain('Em làm được');
  });

  it('a sum is told, not written down as spending', async () => {
    const h = home();
    expect(await h.say('15 phần trăm của 300 nghìn')).toBe('15 phần trăm của 300 nghìn là 45.000 ạ.');
    await h.say('giảm 15 phần trăm của 300 nghìn');
    expect(h.store.spends(5)).toEqual([]);
    await h.say('trả nợ 300 nghìn');
    expect(h.store.spends(5)).toHaveLength(1);
  });

  it('"nói lại đi" says the last answer again; private it is not said on Telegram', async () => {
    const h = home();
    await h.say('nhắc tôi 9 giờ tối gọi mẹ');
    expect(await h.say('em nói lại đi')).toContain('gọi mẹ');
    expect((await h.agent.handle({ id: 'TG-1', text: 'nói lại đi', origin: 'owner', remote: true })).answer).not.toContain('gọi mẹ');
    expect(await h.say('lời nhắc tiếp theo là gì')).toBe('Còn 6 tiếng nữa: gọi mẹ, lúc 21:00 ạ.');
    expect(await h.say('đèn nào đang bật')).toContain('đèn phòng khách: đang tắt');
  });

  it('what it is about or the day may come first', async () => {
    const set = async (s: string) => {
      const h = home();
      await h.say(s);
      return h.store.pendingReminders();
    };
    expect(await set('mai tôi đi khám nhắc tôi nhé')).toMatchObject([{ at: at(30, 8), text: 'đi khám' }]);
    expect(await set('tối nay họp nhóm lúc 8 giờ nhắc mình nhé')).toMatchObject([{ at: at(29, 20), text: 'họp nhóm' }]);
    expect(await set('sáng mai gọi tôi dậy lúc 6 giờ')).toMatchObject([{ at: at(30, 6), text: 'Báo thức' }]);
    expect(await set('hằng ngày báo thức 6 giờ cho tôi')).toMatchObject([{ at: at(30, 6), text: 'Báo thức' }]);
    for (const s of ['chiều nay mẹ nhắc tôi', 'mai gọi tôi dậy sớm', 'mai em đừng nhắc tôi']) expect(await set(s), s).toEqual([]);
  });

  it('money given, found again or of old times is not spent; "gia hạn" is no deadline; a remark is not asked its hour', async () => {
    const h = home();
    for (const s of ['Nam trả tôi 200k', 'mất 200k rồi tìm lại được', 'ngày xưa phở có 10k']) await h.say(s);
    expect(h.store.spends(5)).toEqual([]);
    for (const s of ['trả anh Nam 200k', 'mua cho mình cái áo 300k', 'nạp thẻ điện thoại 100k']) await h.say(s);
    expect(h.store.spends(5)).toHaveLength(3);
    await h.say('thứ sáu 9 giờ sáng nhắc tôi gia hạn bảo hiểm');
    expect(h.store.pendingReminders()).toMatchObject([{ at: at(32, 9), text: 'gia hạn bảo hiểm' }]);
    expect(await h.say('em nhắc tôi sớm quá')).not.toContain('Mấy giờ');
  });
});
