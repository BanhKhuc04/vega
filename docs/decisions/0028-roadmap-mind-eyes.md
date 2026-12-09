# Decision Brief 0028: lộ trình "tầng mới": hiểu sâu, cảm xúc mô phỏng, mắt tốt hơn

| | |
|---|---|
| **Ngày** | 2026-12-05 |
| **Trạng thái** | Đã duyệt (2026-12-05). Xong M24: tool đọc `home_state` (có ai ở nhà, thiết bị theo phòng, sự kiện 24 giờ, thói quen), bảng `device_events` ghi thêm bật/tắt công tắc, thói quen = cùng một giờ trên 7 trong 14 ngày (dùng lại `findRepeats` của M16), Console tab Memory có mục Habits để xoá thói quen sai. Bench `brain/bench/cases-m24.jsonl` 30/30 với `deepseek-v4.1-flash`; 50 câu cũ 74–76% cả khi có và không có tool mới (không tụt). Chưa có: vật thể đã thấy (chờ M27); bench chỉ đo AI chọn đúng tool, chưa chấm câu trả lời. Xong M25: agent làm tối đa 6 lượt (trước là 4); khi gọi nhiều tool cùng lúc, dòng kế hoạch của AI hiện trên màn Think; trần chi phí mỗi việc `TASK_MAX_USD` (mặc định $0,02), chạm trần thì dừng và nói đã làm gì; công tắc 5 giây sau chưa báo trạng thái mới thì VEGAS nói "không phản hồi"; 03:00 mỗi đêm, các cặp lệnh mà chủ sửa trong 2 phút ("không, …", "ý tôi là …") thành bài học trong M9, gửi kèm câu lệnh liên quan lần sau. Bench `--multi --cases brain/bench/cases-m25.jsonl` (chấm mọi lượt: đủ bước, không hành động thừa) 19–20/20 với `deepseek-v4.1-flash`; không có câu hướng dẫn mới trong system prompt cũng 20/20, nên chỉ giữ hai câu cần cho tính năng (dòng kế hoạch, nói thật bước hỏng). 50 câu cũ lên 84% vì sửa cách chấm (cảnh ngủ không có phút, tập trung mặc định 25 phút), không phải model giỏi hơn. Giới hạn: bài học chỉ tới được lệnh đi qua AI, bộ định tuyến không AI (M11) không đọc trí nhớ. M27 (một phần): (a) xong. vega-vision nhớ giờ cuối thấy từng loại vật (`GET /seen`, chỉ nhãn và giờ, không ảnh); bộ não đọc mỗi 30 giây vào bảng `last_seen`, giữ 7 ngày, kèm vật mà model cloud thấy khi hỏi "trên bàn có gì"; `home_state` có dòng "Seen by the camera". Theo D8 của 0002, camera chỉ chạy khi có người xem hoặc hỏi, nên mặc định chỉ nhớ được vật thấy lúc đó; `SIGHT_EVERY_S` (tắt sẵn, tối thiểu 60 giây) cho phép chụp định kỳ để tìm đồ, chủ dự án quyết. (b) mới có bước đầu: Console, tab Memory, mục Teach objects chụp ảnh "để dạy" hoặc "để kiểm" theo tên vật, lưu trên Pi ở `vision-set/` cạnh database (ảnh duy nhất được giữ, do chủ chụp có chủ đích). Chưa train: YOLOX cần khung (box) cho từng ảnh và môi trường train trên PC, chờ chủ dự án chọn cách (mục 7). (c) `vision/eval.py` đo tỉ lệ tìm thấy và nhận nhầm trên ảnh kiểm, thoát mã 1 khi chưa đạt 90 % / 5 %; chưa có số vì chưa có ảnh thật. M26: xong, chỉ từ chữ (mục 7: giọng nói chưa làm). `brain/src/mood.ts`: luật theo thứ tự CO₂ ≥ 1000 ppm → lo; việc vừa hỏng (10 phút) → lo nhẹ; chủ vắng ≥ 6 giờ → nhớ; việc vừa xong (10 phút) → vui; còn lại bình thản (đêm thì yên hơn). Gửi sự kiện `mood` (contract v15, retained) khi đổi; quả cầu Idle đổi màu (xanh lá, vàng, tím) và nhịp. Câu lệnh đi qua AI mang thêm một dòng: cảm xúc hiện tại kèm lý do, và giọng của chủ trong câu đó (mệt → một câu ngắn nhẹ; bực → vào thẳng việc; vui → ấm hơn), đọc tại chỗ, không lưu. Hỏi "bạn có cảm xúc thật không" / "bạn đang cảm thấy thế nào" thì trả lời không qua AI: là mô phỏng, nêu trạng thái và lý do. `MOOD=off` tắt hết. 10 tình huống trong `brain/tests/mood.test.ts`. Giới hạn: lệnh không qua AI (bộ định tuyến M11) không đổi cách nói; chữ không dấu chỉ đọc theo cụm ("met qua", "buc ghe", "tuyet voi"), không theo từ đơn vì dễ nhầm ("met" cũng là "mét", "dien" là "điện"). Mục 7 đã trả lời (2026-12-07), xem cuối mục 7. Cánh tay robot đã bỏ khỏi lộ trình (chủ dự án, 2026-12-05: tốn tiền, chưa muốn) |
| **Dựa trên** | 0010, 0011 (M7, M7.1: ảnh qua model cloud `LLM_VISION`, YOLOX trên Pi 4), 0015 (M9, trí nhớ riêng tư), 0018 (M11, phân loại ý định), 0019 (M15, model trên PC), 0022 (M16, chủ động, có mặt hay vắng nhà), 0026, 0027 |
| **Sửa** | Không sửa quyết định cũ. Mỗi mốc có brief riêng trước khi làm (R8 của 0012) |
| **Nhánh** | `docs/brief-0028-roadmap`, từ `main` |

## 1. Vấn đề

VEGAS hiện nghe, nói, nhìn, nhớ và điều khiển thiết bị. Nhưng mỗi câu hỏi gần như là một lần gọi AI riêng lẻ:

- Nó không có bức tranh chung về ngôi nhà.
- Nó không tự kiểm lại việc mình vừa làm.
- Nó không rút kinh nghiệm từ lỗi.

Chủ dự án muốn lên một tầng mới: AI suy nghĩ sâu hơn, hiểu cảm xúc và nhận diện vật thể tốt hơn. Brief này chia việc đó thành
bốn mốc nhỏ, đo được. **Không mốc nào cần mua đồ.**

Nói thẳng về **cảm xúc**: VEGAS sẽ không có cảm xúc thật, và không ai biết cách làm điều đó. Điều làm được là:

1. Một **trạng thái cảm xúc mô phỏng**, đổi theo những gì xảy ra trong nhà, làm giọng nói và giao diện tự nhiên hơn.
2. **Hiểu cảm xúc của chủ nhà** qua lời nói, để trả lời cho phù hợp.

VEGAS không được giả vờ có cảm xúc thật, và không dùng cảm xúc để thuyết phục hay níu kéo người dùng.

## 2. Nguyên tắc

- **Nghiệm thu 0026 trước.** Khi Pi về vẫn chạy `docs/acceptance.md` trước mọi mốc ở đây.
- **Dữ liệu ở trong nhà** như 0026. Ảnh gửi cloud chỉ khi chủ dự án đã cho (`LLM_VISION`, như M7).
- **Mỗi mốc có số đo.** Bench của bộ não (`brain/bench`) và bộ ảnh kiểm của nhà là thước đo. Không có con số thì chưa xong.
- **Tôn trọng máy hiện có.** Pi 4 còn khoảng 3 GB RAM, không có NPU (0012). PC (i7-12700H, 32 GB RAM, RTX 3050 Laptop 4 GB, 0019)
  chỉ bật vài giờ mỗi ngày. Việc nặng như train model chạy trên PC, không chạy trên Pi.

## 3. Đã có, chưa có (kiểm trong code ngày 2026-12-05)

| Việc | Hiện trạng |
|---|---|
| Trí nhớ | M9: ghi nhớ điều chủ dặn. Không tự rút kinh nghiệm, không có bức tranh về nhà |
| Suy nghĩ nhiều bước | Agent gọi tool trong một vòng. Không lập kế hoạch rõ ràng, không kiểm lại kết quả sau khi làm |
| Dữ liệu để suy luận | M18 có lịch sử cảm biến, `device_events` có lịch sử cửa và tưới, M16 biết có người ở nhà hay không |
| Cảm xúc | Không có. Quả cầu (`CssOrb`) và giọng nói chỉ có một kiểu |
| Nhìn | YOLOX trên Pi 4: 80 loại vật thể phổ thông (COCO), chạy liên tục. Ảnh chụp gửi model cloud khi được hỏi. Không biết đồ riêng của nhà (chìa khoá của chủ, cái cốc này) và không nhớ đã thấy vật ở đâu |

## 4. Các mốc

| Mốc | Làm gì | Vì sao | Cần mua | Xong khi |
|---|---|---|---|---|
| **M24 · Hiểu ngôi nhà** | Một "bản đồ nhà" trong SQLite của bộ não: phòng, thiết bị, vật thể đã thấy (từ M27), thói quen rút từ M18 và `device_events` ("thường tắt đèn lúc 23:30"). Tool đọc `home_state` để AI suy luận trên dữ kiện thay vì đoán. Console có trang xem và xoá | Muốn suy nghĩ sâu thì phải có dữ kiện. Hiện AI chỉ thấy câu hỏi và vài tool | Không | Bench có 30 câu cần ghép nhiều dữ kiện ("tối qua ai về muộn nhất và lúc đó phòng khách nóng không"), đúng ≥ 80% trên sim |
| **M25 · Suy nghĩ nhiều bước và tự kiểm** | Với yêu cầu khó (M11 phân loại "phức tạp"): lập kế hoạch → làm từng bước → **kiểm kết quả** (ví dụ bật đèn xong thì đọc lại trạng thái) → báo thật nếu hỏng. Kế hoạch hiện thành các chip trên màn VEGAS. Mỗi tối, VEGAS xem lại lệnh hỏng và lần bị chủ sửa, rồi ghi "bài học" vào M9. Chủ xem và xoá được trong Console | Đây là phần "suy nghĩ thật". Một vòng gọi tool không đủ cho việc nhiều bước, và không học được từ lỗi | Không | Bench thêm 20 việc nhiều bước, đúng ≥ 80%. Chi phí mỗi việc có trần, vượt trần thì dừng và hỏi. Một lỗi bị chủ sửa thì tuần sau không lặp lại (kiểm trên sim) |
| **M26 · Cảm xúc mô phỏng** | (a) Trạng thái của VEGAS: hai số, vui–buồn và yên–gấp, đổi theo luật rõ ràng (CO₂ cao thì lo, việc xong thì vui, chủ đi vắng lâu thì "nhớ"). Trạng thái đổi màu và nhịp của quả cầu, đổi cách nói. (b) Hiểu cảm xúc chủ nhà **từ chữ** trong câu lệnh (mệt, bực, vui) để trả lời ngắn hơn hoặc nhẹ nhàng hơn. Xử lý trong nhà, không lưu thành hồ sơ | Làm VEGAS gần gũi hơn mà không giả dối. Luật rõ ràng nên giải thích được vì sao nó "lo" | Không | Mười tình huống trên sim cho đúng trạng thái và lý do. Hỏi "bạn có cảm xúc thật không" thì trả lời thật: đó là mô phỏng. Tắt được bằng cờ |
| **M27 · Mắt tốt hơn** | (a) **Nhớ vật đã thấy**: mỗi lần YOLOX thấy vật thì lưu nhãn, camera và giờ, giữ 7 ngày. Hỏi "lần cuối thấy điện thoại ở đâu" là trả lời được. (b) **Dạy đồ của nhà**: chụp khoảng 30–50 ảnh mỗi vật bằng Console, train lại YOLOX trên GPU của PC, đưa model mới về Pi. (c) Bộ ảnh kiểm chụp trong nhà để đo trước và sau mỗi lần train | Nhận đúng "cái cốc của tôi", không chỉ "cái cốc". Tìm đồ thất lạc là việc dùng hằng ngày | Không | Với 5 vật đã dạy, trên bộ ảnh kiểm: tìm thấy ≥ 90%, nhận nhầm ≤ 5%. YOLOX trên Pi vẫn dưới 1 giây mỗi khung (0011) |

Thứ tự đề xuất: nghiệm thu 0026 → M24 → M25 → M27 → M26. M26 nhỏ nhất: nếu chủ dự án muốn thấy thay đổi sớm thì làm trước cũng được.

## 5. Không làm

| Việc | Lý do |
|---|---|
| Cánh tay robot | Chủ dự án bỏ (2026-12-05): tốn tiền, chưa muốn. Nếu sau này muốn thì viết brief mới. M27 vẫn có ích riêng, và là nền nếu một ngày quay lại |
| Nói rằng VEGAS có cảm xúc hoặc ý thức thật | Không đúng sự thật. Chỉ mô phỏng, và luôn nói rõ |
| Đọc cảm xúc qua khuôn mặt | Dữ liệu nhạy cảm, như lý do không nhận diện khuôn mặt ở 0026 mục 6 |
| Train model lớn trên Pi | Không đủ sức. Train trên PC, Pi chỉ chạy model đã train |

## 6. Rủi ro

1. **Chi phí AI:** suy nghĩ nhiều bước gọi AI nhiều lần. Mỗi việc có trần chi phí, vẫn tính vào ngân sách ngày hiện có.
2. **GPU 4 GB:** có thể không đủ để train ở M27. Đo trước khi hứa. Không đủ thì dạy ít vật hơn, hoặc chủ dự án quyết thuê GPU.
3. **Bài học sai (M25):** VEGAS có thể rút ra bài học sai từ một lần bị sửa. Bài học hiện trong Console, chủ xoá được, và không bài
   nào được phép mở rộng quyền (vẫn qua Confirm của M14).
4. **Riêng tư:** M24 và M27 lưu nhiều hơn về đời sống trong nhà. Dữ liệu ở trong nhà, có hạn giữ, chủ xem và xoá được trong Console.

## 7. Chủ dự án cần

1. Duyệt brief này, hoặc chọn lại thứ tự và bỏ mốc nào không muốn.
2. Trả lời để viết brief của từng mốc:
   - M26: chỉ hiểu cảm xúc từ chữ, hay cho phép cả từ giọng nói (âm điệu)?
   - M27: ảnh dùng để dạy vật có được gửi lên cloud không, hay chỉ train trên PC?
   - Ngân sách AI mỗi ngày giữ như hiện tại hay tăng cho M25?
   - M27: bật `SIGHT_EVERY_S` (camera tự chụp định kỳ để nhớ đồ để đâu, đổi D8) hay giữ chỉ nhớ lúc đang xem?
   - M27: dạy vật bằng cách nào? (1) Train lại YOLOX: phải vẽ khung từng ảnh, cài PyTorch và bộ train trên PC; (2) so ảnh mẫu bằng một model nhúng ảnh nhỏ (ONNX) chạy trên Pi: không cần vẽ khung, cần tải model. Đề xuất (2).

**Chủ dự án trả lời (2026-12-07):**

| Câu | Trả lời | Hệ quả |
|---|---|---|
| M26: cảm xúc chủ nhà từ đâu | Chỉ từ chữ | Không thêm model âm thanh, không đọc âm điệu |
| M27: ảnh dạy vật lên cloud | Cho phép | Ảnh trong `vision-set/` được gửi model cloud (`LLM_VISION`) để hỗ trợ dạy và kiểm. Ảnh vẫn lưu trên Pi, chủ xoá được |
| Ngân sách AI mỗi ngày | Tăng từ $0,20 lên $0,50 | Mặc định `BUDGET_USD_DAY` là 0.5. `.env` trên Pi phải sửa tay nếu đang đặt giá trị khác. Trần mỗi việc `TASK_MAX_USD` giữ $0,02 |
| M27: `SIGHT_EVERY_S` | Giữ tắt | D8 giữ nguyên: camera chỉ chạy khi có người xem hoặc hỏi |
| M27: cách dạy vật | (2) So ảnh mẫu bằng model nhúng ảnh ONNX trên Pi | Không train YOLOX. M27(b) ở brief 0029 (đề xuất) |
