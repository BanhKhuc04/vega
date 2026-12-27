# 0054: VEGAS nghe cả khi đang nghĩ và đang nói

**Trạng thái:** đã làm, chờ sếp thử bằng giọng thật (2026-12-27). Chỉ đổi `pc-agent` và bộ não; contract không đổi.

Sếp báo ba lỗi: VEGAS hiểu sai câu; lúc sếp đang nói thì nó trả lời chứ không nghe; và nó trả lời bịa.

## Nguyên nhân đo được

| Lỗi | Nguyên nhân |
|---|---|
| Cắt ngang câu | Bộ dò tiếng nói bị cho ăn khung cụt: thấy 33 % tiếng nói qua mic. Cả khung một lần: 88 %, tiếng ồn vẫn 0 % |
| Nửa sau câu bị mất | Mic bị bỏ qua từ lúc im 0,7 giây tới khi VEGAS đọc xong |
| Gọi không thưa | Bộ lọc ồn của driver ăn mất chữ "Hey": 17 trên 28 lần gọi. Nghe thêm mic thô: 22 trên 28 |
| Nghe sai chữ | Whisper một mình, `docs/stt-local.md` "Two recognisers" |
| Ca sĩ bị coi là sếp | Cửa sổ nghe tiếp nhận mọi giọng, kể cả bài hát vừa mở |
| Bịa | Câu cụt, việc không làm được và câu về tủ lạnh đều đẩy cho AI 4B đoán |

## Cách làm

- `echo.py`: trừ giọng VEGAS ra khỏi mic thô (WASAPI raw; mic đã lọc thì chỉ trừ được 6 dB). numpy, khoảng 2 % CPU, không thêm gói.
- Nói chen được nhận khi 7 trên 10 khung là tiếng nói. Đo với loa và mic thật: 0 trên 9 câu VEGAS tự ngắt mình; giọng giả lập nói nhỏ,
  vừa, to tìm được 5, 13, 18 trên 18 trong lần đo cuối. Bộ dò ở đây cố ý để kém nhạy: nhạy hơn thì VEGAS tự ngắt mình 6 trên 9 câu.
- Mic giữ tiếng trong RAM lúc nghĩ. Sếp nói tiếp trước khi câu được gửi: ghép thành một câu. Sau đó: trả lời câu mới. Tiếng nhỏ hơn hẳn câu trước (dưới 35 %: TV, người gọi điện) không thay câu hỏi.
- Bộ não: câu cụt thì hỏi lại ("Bài gì ạ, sếp?") và ghép câu sau vào; đặt hàng, gọi điện, nhắn tin thì nói thẳng là chưa làm được;
  "ở đâu", "mấy giờ bắt đầu" ngay sau lịch thì đọc lại lịch, không hỏi AI.

## Đo phần trả lời

`brain/bench`, AI trên PC (qwen3.5:4b), chạy bằng `VEGA_CASES=…` với `tests/talks.test.ts`:

- `cases-daily.jsonl` (20 cuộc, đã sửa theo chính các câu này): nhóm "không biết" và "không làm được" từ 42 % lên 100 %, cả bộ khoảng 88 %.
- `cases-held.jsonl`: ba bộ câu mới, mỗi bộ hỏi lần đầu trước khi sửa theo nó. Máy chấm bộ n và p: 61 %, 74 %. Đọc tay: khoảng 70 %, 87 %, 85 %
  (bộ q chỉ đọc tay). Đây là con số gần với đời thật hơn.

## Giới hạn

- Mọi số đo dùng giọng tổng hợp, chưa có giọng thật của sếp trong phòng. Nói rất nhỏ lúc VEGAS đang đọc thì thường không dừng được nó.
- Người khác trong phòng nói chen cũng được nghe, như ở cửa sổ nghe tiếp; `speaker` vẫn đánh dấu giọng lạ khi có mẫu giọng của sếp.
- Đang phát nhạc hay phim thì phải gọi "Hey VEGAS".
