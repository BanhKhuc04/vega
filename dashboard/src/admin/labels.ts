/** Names of the brain settings (brief 0034 S4), shared by Cài đặt and Nhật ký. */
export const SETTING: Record<string, { label: string; hint: string; unit?: string }> = {
  BUDGET_USD_DAY: { label: 'Ngân sách AI mỗi ngày', hint: 'Tới trần thì VEGAS chỉ chạy lệnh cục bộ tới hết ngày.', unit: 'USD' },
  TASK_MAX_USD: { label: 'Trần AI cho một việc', hint: 'Một việc nhiều bước dừng lại khi tiêu tới mức này.', unit: 'USD' },
  RATE_LIMIT_PER_MIN: { label: 'Số lệnh tối đa mỗi phút', hint: 'Chặn một vòng lặp hay ai đó gửi lệnh liên tục.', unit: 'lệnh' },
  CONFIRM_TTL_S: { label: 'Thời gian chờ xác nhận', hint: 'Mở khoá, tắt máy tính… chờ Confirm trên màn VEGAS bấy lâu rồi tự huỷ.', unit: 'giây' },
  BRIEFING_AT: { label: 'Giờ bản tin sáng', hint: 'Lịch, thời tiết, nhắc việc trong ngày.' },
  DOOR_ALARM: { label: 'Báo động cửa khi vắng nhà', hint: '"Chỉ ghi log" để thử một tuần trước khi gửi thật.' },
  MOOD: { label: 'Tâm trạng mô phỏng', hint: 'VEGAS đổi giọng theo luật đơn giản (CO₂, việc làm được hay không); không phải cảm xúc.' },
  DISK_ALERT_PCT: { label: 'Báo ổ máy tính đầy (%)', hint: 'Ổ cố định của PC dùng quá mức này thì VEGAS báo một lần mỗi ngày cho mỗi ổ. Chỉ gợi ý, không xoá gì.' },
  PC_FOCUS: { label: 'Tập trung luôn bật', hint: 'VEGAS xem cửa sổ trên PC mỗi phút (chỉ phân loại trong RAM, không lưu, không lên AI) và nhắc nhẹ khi một trang gây xao nhãng chiếm quá lâu. Tắt: chỉ khi sếp nói "bật chế độ tập trung".' },
  PC_JOURNAL: { label: 'Nhật ký máy tính', hint: 'Mỗi phút ghi tên app đang ở trước trên PC và số phút (không ghi tiêu đề cửa sổ), giữ 7 ngày. "Hôm nay tôi làm gì" trả lời ngay trên Pi; không lên AI, không qua Telegram. Nút xoá ở mục Hệ thống.' },
  MEMORY_SUGGEST: { label: 'Gợi ý ghi nhớ', hint: 'AI có thể hỏi "nhớ điều này nhé?" khi sếp nói một sở thích; luôn chờ sếp đồng ý.' },
  MEMORY_AUTO: { label: 'Tự học điều đáng nhớ', hint: 'Mỗi ngày một lần, AI trên PC (không bao giờ cloud) đọc các lệnh gần đây và ghi điều đáng nhớ: sở thích, thói quen, người, ngày quan trọng. Mục "tự học" chỉ tới AI trên PC tới khi sếp bấm Giữ ở mục Trí nhớ.' },
  HINTS: { label: 'Gợi ý đúng lúc', hint: 'CO₂ cao thì gợi ý mở cửa sổ, khuya mà PC còn bật thì hỏi chạy "đi ngủ", dùng PC lâu thì gợi ý nghỉ. Tối đa 1 gợi ý mỗi 30 phút, 4 mỗi ngày; hành động luôn chờ Confirm. Tắt rồi bật lại: các loại đã "không nhắc nữa" quay lại.' },
  HINT_QUIET_FROM: { label: 'Giờ yên lặng từ', hint: 'Không gợi ý gì từ giờ này…' },
  HINT_QUIET_TO: { label: 'Giờ yên lặng tới', hint: '…tới giờ này.' },
  HINT_CO2_PPM: { label: 'Ngưỡng CO₂ để gợi ý', hint: 'CO₂ cao nhất trong nhà từ mức này thì gợi ý mở cửa sổ (2 giờ một lần).', unit: 'ppm' },
  HINT_BREAK_MIN: { label: 'Gợi ý nghỉ sau', hint: 'PC bật liền bấy lâu thì gợi ý nghỉ mắt.', unit: 'phút' },
  VEGA_LANG: { label: 'Ngôn ngữ VEGAS tự nói', hint: 'Bản tin, lời nhắc. Câu trả lời vẫn theo ngôn ngữ sếp hỏi.' },
  TTS_VOICE_VI: { label: 'Giọng đọc tiếng Việt', hint: 'Tên giọng Azure, ví dụ vi-VN-HoaiMyNeural hay vi-VN-NamMinhNeural.' },
  TTS_VOICE_EN: { label: 'Giọng đọc tiếng Anh', hint: 'Tên giọng Azure, ví dụ en-US-AvaMultilingualNeural.' },
};

/** The Cài đặt page's sections, in order: a SETTING key missing here never shows on the page. */
export const SETTING_GROUPS: [string, string[]][] = [
  ['AI và chi phí', ['BUDGET_USD_DAY', 'TASK_MAX_USD']],
  ['Lệnh và xác nhận', ['RATE_LIMIT_PER_MIN', 'CONFIRM_TTL_S']],
  ['Hằng ngày', ['BRIEFING_AT', 'DOOR_ALARM']],
  ['Máy tính', ['DISK_ALERT_PCT', 'PC_FOCUS', 'PC_JOURNAL']],
  ['Tính cách', ['MOOD', 'MEMORY_SUGGEST', 'MEMORY_AUTO']],
  ['Gợi ý', ['HINTS', 'HINT_QUIET_FROM', 'HINT_QUIET_TO', 'HINT_CO2_PPM', 'HINT_BREAK_MIN']],
  ['Giọng và ngôn ngữ', ['VEGA_LANG', 'TTS_VOICE_VI', 'TTS_VOICE_EN']],
];

/** Names of the optional modules (brief 0034 S6), shared by Module and Nhật ký. */
export const MODULE: Record<string, { label: string; hint: string }> = {
  search: { label: 'Tìm web', hint: 'Tìm kiếm và nghiên cứu nhiều nguồn qua Tavily.' },
  youtube: { label: 'YouTube', hint: 'Tìm và mở video, nhạc trên màn VEGAS.' },
  tts: { label: 'Giọng Azure', hint: 'Giọng đọc tự nhiên; tắt thì dùng Piper trên Pi.' },
  telegram: { label: 'Telegram', hint: 'Nhắn lệnh và nhận báo động qua bot riêng.' },
  github: { label: 'GitHub', hint: 'CI, issue và pull request của các repo được phép.' },
  google: { label: 'Google', hint: 'Lịch và Gmail (chỉ đọc).' },
  weather: { label: 'Thời tiết', hint: 'Dự báo cho bản tin sáng. Toạ độ này chỉ cho thời tiết, không phải vị trí nhà ("đây là nhà").' },
  ollama: { label: 'AI cục bộ', hint: 'Mô hình chạy trên máy trong nhà qua Ollama, không tốn tiền.' },
  zigbee: { label: 'Zigbee', hint: 'Thiết bị Zigbee qua Zigbee2MQTT trên Pi 3.' },
  vision: { label: 'Camera', hint: 'Nhận đồ vật và tìm đồ (vega-vision).' },
  plant: { label: 'Tưới cây', hint: 'Board ESP đo độ ẩm đất và bơm nước.' },
  door: { label: 'Khoá cửa', hint: 'Board ESP vân tay; mở khoá luôn chờ Confirm.' },
  ac: { label: 'Điều hoà', hint: 'Board ESP phát hồng ngoại.' },
};

export const OPTION: Record<string, string> = { log: 'Chỉ ghi log', on: 'Gửi thật', vi: 'Tiếng Việt', en: 'English' };
