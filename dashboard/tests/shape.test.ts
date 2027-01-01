import { describe, expect, it } from 'vitest';
import { shape } from '../src/desk/shape';

describe('an answer drawn in its own shape', () => {
  it('a week of classes: a card for each day, then what follows as words', () => {
    expect(shape('Thứ hai: 9:00–11:00 Kỹ thuật điện tử phòng DB-512. Thứ sáu: 7:00–9:30 Giải tích phòng D9-301 (tiết 1-3), 13:00–15:00 Vật lý · Tuần này không có hạn nào, sếp ạ.')).toEqual([
      { kind: 'rows', title: 'Thứ hai', rows: [{ at: '9:00–11:00', text: 'Kỹ thuật điện tử', note: 'DB-512' }] },
      { kind: 'rows', title: 'Thứ sáu', rows: [{ at: '7:00–9:30', text: 'Giải tích', note: 'D9-301, tiết 1-3' }, { at: '13:00–15:00', text: 'Vật lý', note: undefined }] },
      { kind: 'text', text: 'Tuần này không có hạn nào, sếp ạ.' },
    ]);
  });

  it('lists, deadlines and money by kind', () => {
    expect(shape('Danh sách mua sắm (2): 1. sữa · 2. trứng gà')).toEqual([{ kind: 'rows', title: 'Danh sách mua sắm (2)', rows: [{ text: 'Sữa' }, { text: 'Trứng gà' }] }]);
    expect(shape('Sắp tới có 2 hạn: #1 báo cáo lab, thứ hai 28/12 (còn 4 ngày); #2 bài tập, mạng, thứ sáu 1/1 (còn 8 ngày).')).toEqual([
      { kind: 'rows', title: 'Sắp tới có 2 hạn', rows: [{ text: 'Báo cáo lab', note: 'thứ hai 28/12 (còn 4 ngày)' }, { text: 'Bài tập, mạng', note: 'thứ sáu 1/1 (còn 8 ngày)' }] },
    ]);
    expect(shape('Hôm nay sếp tiêu 1,4 triệu: học tập 1,2 triệu, đi lại 200 nghìn.')).toEqual([
      { kind: 'bars', title: 'Hôm nay sếp tiêu 1,4 triệu', rows: [{ text: 'Học tập', amount: '1,2 triệu', share: 1 }, { text: 'Đi lại', amount: '200 nghìn', share: 200 / 1200 }] },
    ]);
  });

  it('the list an AI wrote, without its marks; ordinary words and markup stay words', () => {
    expect(shape('**Ba việc:**\n- ngủ sớm\n- uống nước\n\nSếp thử nhé.')).toEqual([{ kind: 'rows', title: 'Ba việc', rows: [{ text: 'ngủ sớm' }, { text: 'uống nước' }] }, { kind: 'text', text: 'Sếp thử nhé.' }]);
    for (const s of ['Bây giờ là 16:45 ạ.', 'Dạ, 19:15 em nhắc sếp: tắt bếp (#1).', '<b>đậm</b> 3 - 2 = 1', 'Trời 19 độ, mưa.']) expect(shape(s)).toEqual([{ kind: 'text', text: s }]);
  });
});
