# Decision Brief 0030: Giọng nữ tự nhiên bằng TTS neural trên cloud

| | |
|---|---|
| **Ngày** | 2026-12-07 |
| **Trạng thái** | Đã duyệt (2026-12-07). T1 xong trên PC, đổi hướng theo N0 (edge-tts) |
| **Dựa trên** | 0008 (V3 Piper offline, V6′ nghe nằm trong bộ não vì trần ngân sách và PC dev không Docker, V8 ngôn ngữ đọc), chủ dự án chọn "giọng neural cloud" ngày 2026-12-07 |
| **Sửa** | 0008 V3: Piper không còn là giọng chính khi có key cloud, chỉ là giọng dự phòng |
| **Nhánh** | `feat/voice-neural`, từ `main` |

## 1. Vấn đề

VEGAS đọc bằng Piper `vi_VN-vais1000-medium`. Giọng nữ, nhưng đều đều, ngắt sai chỗ, nghe rõ là máy. Trên PC dev (không Docker)
nó rơi về giọng của trình duyệt, mỗi máy một kiểu, Windows thường là giọng nam. Chủ nhà muốn một giọng nữ ngọt, tự nhiên, giống nhau
trên mọi màn.

## 2. Cách làm

| # | Quyết định |
|---|---|
| N0 | *Sửa khi triển khai (2026-12-07):* chủ nhà thấy tạo tài khoản Azure phiền. **Giọng chính là `edge-tts` trong `vega-voice`**: cùng giọng HoaiMy, qua dịch vụ đọc to của Edge, không key, không tài khoản. Trả MP3, `VOICE_ENGINE=piper` để tắt. Lỗi hay quá 10 s thì Piper đọc. Đo trên PC: lần kết nối đầu 5–7 s, sau đó 0,5–1,1 s một câu. Không phải API chính thức: Microsoft có thể chặn bất cứ lúc nào, khi đó Piper đọc. Azure có key (N1–N7) vẫn có trong bộ não, tuỳ chọn, chạy trước `vega-voice` khi có `AZURE_SPEECH_KEY`. Bộ não chuyển nguyên loại âm thanh (MP3 hay WAV) cho dashboard |
| N1 | **Azure Speech, giọng `vi-VN-HoaiMyNeural`** (nữ, tiếng Việt), tiếng Anh `en-US-AvaMultilingualNeural`. Đổi được bằng `TTS_VOICE_VI`, `TTS_VOICE_EN`. Lý do chọn Azure: giọng Việt neural tự nhiên nhất trong các nhà cung cấp lớn, có gói miễn phí F0 (0,5 triệu ký tự mỗi tháng), REST đơn giản trả WAV |
| N2 | **TTS nằm trong bộ não**, cạnh `/voice/stt` (cùng lý do 0008 V6′): key ở `brain.env`, chi phí vào sổ SQLite và trần `BUDGET_USD_DAY`, PC dev không Docker vẫn có giọng. Bộ não mở `GET /voice/tts?text=…&lang=vi|en`, cùng giới hạn ≤ 500 ký tự |
| N3 | **Piper là dự phòng**: Azure tắt, lỗi, hết ngân sách hay hết `TTS_MAX_CHARS_DAY` thì bộ não chuyển request sang `VOICE_TTS_URL` (trên Pi `http://vega-voice:5002`). Không có cả hai thì trả 503 và dashboard dùng giọng trình duyệt như nay. Dashboard không đổi |
| N4 | **nginx**: `/voice/tts` chuyển vào bộ não thay vì `vega-voice` |
| N5 | **Chi phí**: `TTS_USD_PER_MCHARS` (giá mỗi triệu ký tự, theo trang giá Azure, bắt buộc như `STT_USD_PER_HOUR`), `TTS_MAX_CHARS_DAY` mặc định 20 000. Mỗi câu ghi vào sổ chi phí với task `tts`. Gói F0 miễn phí thì đặt giá 0, vẫn giữ trần ký tự |
| N6 | **Riêng tư**: chữ của câu trả lời được gửi tới Azure (vùng do `AZURE_SPEECH_REGION` chọn, đề xuất `southeastasia`). Không gửi âm thanh hay gì khác. Đây là thay đổi so với V3 "không gửi gì ra ngoài"; câu trả lời vốn đã đi qua nhà cung cấp AI |
| N7 | **Bộ nhớ đệm**: câu giống hệt (lời chào, "Đã bật đèn …") lưu WAV trong RAM, tối đa 200 câu, để không trả tiền hai lần |

Cấu hình:

```
AZURE_SPEECH_KEY=...
AZURE_SPEECH_REGION=southeastasia
TTS_USD_PER_MCHARS=0           # F0 miễn phí; gói S0 xem trang giá Azure
# TTS_VOICE_VI=vi-VN-HoaiMyNeural
# TTS_VOICE_EN=en-US-AvaMultilingualNeural
# TTS_MAX_CHARS_DAY=20000
```

## 3. Việc

| Việc | Xong khi |
|---|---|
| **T1 · Bộ não** | `brain/src/tts.ts`: gọi Azure (SSML, `riff-24khz-16bit-mono-pcm`), đệm, đếm ký tự, chuyển Piper khi lỗi. Route `/voice/tts` trên server voice. Config và cảnh báo như STT. Test với fetch giả |
| **T2 · Pi** (xong 2026-12-07) | nginx `/voice/tts` → bộ não; `brain.env` ví dụ; README mục giọng nói; e2e vẫn xanh |
| **T3 · Nghe thử** | Chủ nhà nghe 5 câu trên PC (`npm run vega`) và trên màn Pi, so với Piper |

## 4. Rủi ro

1. Mất mạng hay Azure chậm: câu đầu chậm hơn Piper. Hết thời gian 4 s thì chuyển Piper.
2. Giọng HoaiMy vẫn có thể chưa "ngọt" theo ý chủ nhà: đổi giọng chỉ là một biến (`vi-VN-NamMinhNeural` là giọng nam duy nhất khác).
3. Giá Azure có thể đổi: giá nằm trong `.env`, không cứng trong code.

## 5. Câu hỏi cho chủ dự án

*Cập nhật 2026-12-07:* N0 (`edge-tts` HoaiMy trong `vega-voice`, không key) đã cho giọng nữ HoaiMy, nên hai câu dưới đây giờ
là **tuỳ chọn**: chỉ cần khi muốn Azure chính thức (có SLA, đếm ký tự, vào sổ chi phí) chạy trước `vega-voice`. Không trả lời thì
VEGAS vẫn đọc bằng HoaiMy qua edge-tts, Piper dự phòng.

1. Duyệt Azure `vi-VN-HoaiMyNeural`? Bạn có thể nghe thử trước ở trang Voice Gallery của Azure Speech Studio.
2. Tạo tài nguyên Azure Speech gói F0 (miễn phí) vùng Southeast Asia và đặt key vào `.env` (tôi không tạo tài khoản hay nhập key thay bạn).
