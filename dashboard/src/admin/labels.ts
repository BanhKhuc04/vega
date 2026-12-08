/** Names of the brain settings (brief 0034 S4), shared by Cài đặt and Nhật ký. */
export const SETTING: Record<string, { label: string; hint: string; unit?: string }> = {
  BUDGET_USD_DAY: { label: 'Ngân sách AI mỗi ngày', hint: 'Tới trần thì VEGAS chỉ chạy lệnh cục bộ tới hết ngày.', unit: 'USD' },
  TASK_MAX_USD: { label: 'Trần AI cho một việc', hint: 'Một việc nhiều bước dừng lại khi tiêu tới mức này.', unit: 'USD' },
  RATE_LIMIT_PER_MIN: { label: 'Số lệnh tối đa mỗi phút', hint: 'Chặn một vòng lặp hay ai đó gửi lệnh liên tục.', unit: 'lệnh' },
  CONFIRM_TTL_S: { label: 'Thời gian chờ xác nhận', hint: 'Mở khoá, tắt máy tính… chờ Confirm trên màn VEGAS bấy lâu rồi tự huỷ.', unit: 'giây' },
  BRIEFING_AT: { label: 'Giờ bản tin sáng', hint: 'Lịch, thời tiết, nhắc việc trong ngày.' },
  DOOR_ALARM: { label: 'Báo động cửa khi vắng nhà', hint: '"Chỉ ghi log" để thử một tuần trước khi gửi thật.' },
  MOOD: { label: 'Tâm trạng mô phỏng', hint: 'VEGAS đổi giọng theo luật đơn giản (CO₂, việc làm được hay không); không phải cảm xúc.' },
  MEMORY_SUGGEST: { label: 'Gợi ý ghi nhớ', hint: 'AI có thể hỏi "nhớ điều này nhé?" khi bạn nói một sở thích; luôn chờ bạn đồng ý.' },
  VEGA_LANG: { label: 'Ngôn ngữ VEGAS tự nói', hint: 'Bản tin, lời nhắc. Câu trả lời vẫn theo ngôn ngữ bạn hỏi.' },
  TTS_VOICE_VI: { label: 'Giọng đọc tiếng Việt', hint: 'Tên giọng Azure, ví dụ vi-VN-HoaiMyNeural hay vi-VN-NamMinhNeural.' },
  TTS_VOICE_EN: { label: 'Giọng đọc tiếng Anh', hint: 'Tên giọng Azure, ví dụ en-US-AvaMultilingualNeural.' },
};

export const OPTION: Record<string, string> = { log: 'Chỉ ghi log', on: 'Gửi thật', vi: 'Tiếng Việt', en: 'English' };
