/** Names of the brain settings (brief 0034 S4), shared by Cài đặt and Nhật ký thay đổi. */
export const SETTING: Record<string, { label: string; hint: string; unit?: string }> = {
  TTS_VOICE_VI: { label: 'Giọng đọc tiếng Việt', hint: 'Giọng Azure. Máy tính có giọng cài sẵn thì đọc bằng giọng đó.' },
  VEGA_LANG: { label: 'Ngôn ngữ em tự nói', hint: 'Cho bản tin và lời nhắc. Câu trả lời vẫn theo ngôn ngữ sếp hỏi.' },
  MOOD: { label: 'Tâm trạng mô phỏng', hint: 'Em đổi giọng một chút theo không khí trong phòng và việc làm được hay không. Không phải cảm xúc thật.' },
  BRIEFING_AT: { label: 'Giờ bản tin sáng', hint: 'Lịch, thời tiết và việc trong ngày.' },
  HINTS: { label: 'Gợi ý đúng lúc', hint: 'Ví dụ mở cửa sổ khi phòng ngột, nghỉ mắt khi dùng máy lâu. Nhiều nhất 4 lần mỗi ngày. Tắt rồi bật lại thì các loại sếp đã bảo thôi cũng quay lại.' },
  HINT_QUIET_FROM: { label: 'Không gợi ý từ', hint: 'Bắt đầu giờ yên lặng.' },
  HINT_QUIET_TO: { label: 'Không gợi ý tới', hint: 'Hết giờ yên lặng.' },
  HINT_BREAK_MIN: { label: 'Gợi ý nghỉ sau', hint: 'Khi máy tính bật liền bấy lâu.', unit: 'phút' },
  PC_FOCUS: { label: 'Nhắc tập trung', hint: 'Em xem tên cửa sổ đang mở mỗi phút và nhắc nhẹ khi sếp xao nhãng quá lâu. Em không lưu, không gửi đi đâu. Tắt thì em chỉ nhắc khi sếp nói "bật chế độ tập trung".' },
  DOOR_ALARM: { label: 'Báo động cửa khi vắng nhà', hint: 'Chọn "Chỉ ghi lại" để thử trước khi báo thật.' },
  MEMORY_SUGGEST: { label: 'Hỏi trước khi nhớ', hint: 'Sếp nói một sở thích thì em hỏi có nên nhớ không.' },
  MEMORY_AUTO: { label: 'Tự học điều đáng nhớ', hint: 'Mỗi ngày một lần, AI trên máy tính của sếp đọc các lệnh gần đây. Không gửi lên mạng cho tới khi sếp bấm Giữ ở Trí nhớ.' },
  PC_JOURNAL: { label: 'Nhật ký máy tính', hint: 'Chỉ ghi tên phần mềm và số phút dùng, giữ 7 ngày trên Pi, để trả lời "hôm nay tôi làm gì". Không đưa cho AI.' },
  BUDGET_USD_DAY: { label: 'Tiền AI mỗi ngày', hint: 'Tới mức này em chỉ làm các lệnh chạy tại nhà tới hết ngày.', unit: 'USD' },
  TASK_MAX_USD: { label: 'Tiền AI cho một việc', hint: 'Việc nhiều bước dừng lại khi tiêu tới mức này.', unit: 'USD' },
  RATE_LIMIT_PER_MIN: { label: 'Số lệnh tối đa mỗi phút', hint: 'Chặn khi có ai hoặc thứ gì gửi lệnh liên tục.', unit: 'lệnh' },
  CONFIRM_TTL_S: { label: 'Thời gian chờ xác nhận', hint: 'Mở khoá, tắt máy tính… tự huỷ sau bấy lâu nếu sếp chưa đồng ý.', unit: 'giây' },
  DISK_ALERT_PCT: { label: 'Báo ổ máy tính đầy', hint: 'Báo mỗi ngày một lần cho mỗi ổ dùng quá mức này. Em không xoá gì.', unit: '%' },
  HINT_CO2_PPM: { label: 'Ngưỡng CO₂ để gợi ý', hint: 'Từ mức này em gợi ý mở cửa sổ, 2 giờ một lần.', unit: 'ppm' },
  TTS_VOICE_EN: { label: 'Giọng đọc tiếng Anh', hint: 'Tên giọng Azure, ví dụ en-US-AvaMultilingualNeural.' },
};

type Groups = [title: string, keys: string[]][];
/** Cài đặt's first part, in order: what the owner changes. Giọng nói starts with the microphone, which is not one of these. */
export const SETTING_GROUPS: Groups = [
  ['Giọng nói', ['TTS_VOICE_VI', 'VEGA_LANG', 'MOOD']],
  ['Thông báo và gợi ý', ['BRIEFING_AT', 'HINTS', 'HINT_QUIET_FROM', 'HINT_QUIET_TO', 'HINT_BREAK_MIN', 'PC_FOCUS', 'DOOR_ALARM']],
  ['Riêng tư', ['MEMORY_SUGGEST', 'MEMORY_AUTO', 'PC_JOURNAL']],
  ['AI', ['BUDGET_USD_DAY']],
];
/** Giới hạn và khoá, under Chi tiết kỹ thuật. A SETTING key in neither list never shows. */
export const TECH_GROUPS: Groups = [
  ['Giới hạn', ['TASK_MAX_USD', 'RATE_LIMIT_PER_MIN', 'CONFIRM_TTL_S']],
  ['Ngưỡng báo', ['DISK_ALERT_PCT', 'HINT_CO2_PPM']],
  ['Giọng nói', ['TTS_VOICE_EN']],
];

/** Names of the optional modules (brief 0034 S6), shared by Tính năng and Nhật ký thay đổi. */
export const MODULE: Record<string, { label: string; hint: string }> = {
  search: { label: 'Tìm web', hint: 'Tìm và đọc nhiều trang qua Tavily.' },
  youtube: { label: 'YouTube', hint: 'Tìm và mở video, nhạc trên màn VEGAS.' },
  tts: { label: 'Giọng Azure', hint: 'Giọng đọc trên mạng. Không có thì em dùng giọng cài sẵn trong nhà.' },
  telegram: { label: 'Telegram', hint: 'Nhắn lệnh và nhận báo động qua bot riêng.' },
  github: { label: 'GitHub', hint: 'Tình trạng các kho mã mà sếp cho em đọc.' },
  google: { label: 'Google', hint: 'Đọc lịch và Gmail. Thêm hay dời sự kiện thì em hỏi trước.' },
  weather: { label: 'Thời tiết', hint: 'Dự báo cho bản tin sáng.' },
  ollama: { label: 'AI riêng', hint: 'AI chạy trên máy tính của sếp, không tốn tiền và không gửi gì lên mạng.' },
  zigbee: { label: 'Zigbee', hint: 'Đèn, nút bấm và cảm biến Zigbee, nối qua Pi 3.' },
  vision: { label: 'Camera', hint: 'Nhận đồ vật và tìm đồ.' },
  plant: { label: 'Tưới cây', hint: 'Đo độ ẩm đất và bơm nước.' },
  door: { label: 'Khoá cửa', hint: 'Mở bằng vân tay. Nhờ em mở thì em luôn hỏi trước.' },
  ac: { label: 'Điều hoà', hint: 'Điều khiển bằng hồng ngoại.' },
};

/** The modules' own settings (never a secret), shared by Tính năng and Nhật ký thay đổi. */
export const CONFIG: Record<string, { label: string; hint: string }> = {
  GITHUB_REPOS: { label: 'Kho GitHub được đọc', hint: 'Dạng tên/kho, cách nhau bằng dấu phẩy.' },
  WEATHER_LAT: { label: 'Vĩ độ xem thời tiết', hint: 'Chỉ để xem dự báo, không phải vị trí nhà.' },
  WEATHER_LON: { label: 'Kinh độ xem thời tiết', hint: 'Chỉ để xem dự báo, không phải vị trí nhà.' },
  LLM_LOCAL: { label: 'Phần mềm chạy AI riêng', hint: 'Tên trong cấu hình trên Pi, thường là ollama.' },
};

/** What each secret is for; the name itself is what brain.env takes. */
export const SECRET: Record<string, string> = {
  LLM_OLLAMA_API_KEY: 'AI riêng',
  STT_API_KEY: 'Giọng nói thành chữ',
  AZURE_SPEECH_KEY: 'Giọng Azure',
  TAVILY_API_KEY: 'Tìm web',
  YOUTUBE_API_KEY: 'YouTube',
  GITHUB_TOKEN: 'GitHub',
  GOOGLE_CLIENT_SECRET: 'Google',
  GOOGLE_REFRESH_TOKEN: 'Google: phiên đăng nhập',
  TELEGRAM_BOT_TOKEN: 'Telegram: bot',
  TELEGRAM_CHAT_ID: 'Telegram: cuộc trò chuyện của sếp',
  MQTT_PASS: 'Kết nối giữa các phần',
  CONSOLE_TOKEN: 'Mở Cài đặt và dữ liệu',
};

/** What an AI call was for. */
export const TASK: Record<string, string> = { router: 'hiểu lệnh', chat: 'trò chuyện', research: 'nghiên cứu', vision: 'nhìn ảnh', stt: 'giọng nói thành chữ', tts: 'đọc thành tiếng', briefing: 'bản tin', memory: 'trí nhớ', lessons: 'bài học', summary: 'tóm tắt', 'teach-check': 'xem ảnh dạy' };

/** Azure's Vietnamese voices: all there are. */
export const VOICES_VI = ['vi-VN-HoaiMyNeural', 'vi-VN-NamMinhNeural'];
export const OPTION: Record<string, string> = { log: 'Chỉ ghi lại', on: 'Báo thật', 'vi-VN-HoaiMyNeural': 'Hoài My (nữ)', 'vi-VN-NamMinhNeural': 'Nam Minh (nam)', vi: 'Tiếng Việt', en: 'English' };
