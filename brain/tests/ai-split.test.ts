import { describe, expect, it } from 'vitest';
import { isPublicQuestion } from '../src/ai-split';
import { simRegistry } from '../bench/registry';

describe('the owner\'s AI split (brief 0043): which questions are public', () => {
  const reg = simRegistry();
  it('the news, general knowledge, a search: public', () => {
    for (const t of ['thủ đô của Úc là gì', 'tin tức hôm nay', 'giải thích thuyết tương đối', 'lịch sử Việt Nam thời Lý', 'what is the capital of Peru', 'who was Ada Lovelace', 'tra cứu giá vàng', 'translate hello into French', 'Đà Nẵng cách Huế bao xa', 'tháp Eiffel cao bao nhiêu', 'ai phát minh ra điện thoại', 'nước nào đông dân nhất', 'châu Á có bao nhiêu nước'])
      expect(isPublicQuestion(t, reg), t).toBe(true);
  });
  it('anything about the owner, their home, their PC, their data: not public', () => {
    for (const t of ['lịch hôm nay của tôi là gì', 'tại sao đèn phòng ngủ không sáng', 'máy tính của mình là gì', 'what is my schedule', 'what is the temperature in the bedroom', 'who is at the door', 'nhật ký hôm nay là gì', 'what did I do today', 'chào bạn', 'bật đèn', 'mình nên ăn gì tối nay', 'cuộc họp tiếp theo là gì', 'việc tiếp theo là gì', 'what is the next meeting', 'tại sao ổ đĩa đầy', 'what is on the screen', 'mở google tìm thời tiết hà nội', 'trường tôi cách nhà bao xa', 'tôi cao bao nhiêu', 'phòng này rộng bao nhiêu', 'trường cách đây bao xa', 'quê cách đây bao xa'])
      expect(isPublicQuestion(t, reg), t).toBe(false);
  });
});
