# Đánh giá chuyên gia VEGAS, vòng 2 (2026-12-24, chiều)

Vòng 1: [`2026-12-24-expert-review.md`](2026-12-24-expert-review.md). Vòng này đọc lại sau khi PR 227 (chặn dữ liệu lên cloud),
224 (trí nhớ tự học, gợi ý), 213 (orb), 221, 223, 225 đã merge và triển khai lên Pi (`main` `da35bbb`, `LLM_OLLAMA_NUM_CTX=8192`).

**Phạm vi:** chất lượng AI và sản phẩm nói chung. Giao diện/chuyển động, độ ổn định và bảo mật có ba người đánh giá riêng, nên ở
đây các mảng đó giữ điểm vòng 1 và ghi "không chấm lại".

## 0. Tóm tắt

Điểm tổng **5,9 → 6,3 / 10**. Luật riêng tư giờ là code có hàng rào CI chứ không chỉ là chữ, và trí nhớ, bài học, camera, màn hình
đều chỉ chạy trên PC. Ba việc còn sai rõ nhất:

1. **Router không AI bắt nhầm câu có chữ "những gì".** 7/17 câu hỏi không liên quan thiết bị bị trả bằng danh sách thiết bị, gồm cả
   câu chủ hỏi trên Pi chiều nay. Sửa nhỏ (S), nên làm ngay.
2. **Giọng của chủ vẫn lên Groq:** 58 lượt STT trong 24 giờ. Đây là lỗ riêng tư lớn nhất còn lại (đã có thẻ phiên "Local
   Vietnamese speech-to-text on the PC").
3. **Trí nhớ tự học chạy đúng chỗ nhưng chưa học được gì.** Lần đầu đọc 40 lệnh, model trả "NONE" (2 token): đa số là lệnh thiết bị
   và lệnh thử. Tái hiện trên PC còn thấy một lỗi làm mất điều đáng nhớ (mục 3.3).

Context 8192 đã cấu hình và đã đo trên PC (full tool: 0 lỗi so với 2 lỗi ở 4096), nhưng **chưa có lượt AI thật nào sau khi khởi
động lại** để thấy nó trên Pi.

## 1. Đã chạy những gì

| Việc | Kết quả |
|---|---|
| SQLite trên Pi (chỉ đọc, chỉ đếm, không in nội dung lệnh) | 185 lệnh tổng (vòng 1: 177); 24 giờ qua: 38 `local` (TB 245 ms), 12 `llm` (TB 7,1 s, tối đa 13,9 s), 10 `confirm`, 7 `cancelled` |
| `llm_usage` 8 giờ qua | router: 10 lượt `ollama` (`tokens_in` 4.011–4.094, tất cả trước khi khởi động lại), 1 lượt cloud `gwai`; memory: 1 lượt `ollama` (1.350 vào, 2 ra) |
| `stt_usage` 24 giờ | 58 lượt, tất cả `groq` |
| Log brain sau khi khởi động lại (07:50 UTC) | Không cảnh báo provider (tức là `NUM_CTX=8192` hợp lệ); `[memory] learned 0 facts from 40 commands`; chưa có dòng `[security]` nào |
| Router: truy vết câu chủ hỏi + 20 câu thăm dò | mục 3.1 |
| Học trí nhớ: tái hiện trên `qwen3.5:4b` của PC với cùng prompt | mục 3.3 |
| Bench trên PC, `NUM_CTX=8192` | mục 2 |

## 2. Đã tốt hơn so với vòng 1

| Vòng 1 | Bây giờ | Bằng chứng |
|---|---|---|
| AI1: PC tắt thì câu riêng tư chạy lại trên cloud kèm trí nhớ và lịch sử | PC tắt hay model PC lỗi: "Máy tính đang tắt nên em chưa trả lời được câu riêng tư này, sếp ạ…"; câu công khai vẫn lên cloud | `brain/src/cloud-gate.ts`, `docs/security.md` §10f |
| Luật chỉ là chữ | Hàng rào CI: ESLint chỉ cho `cloud-gate.ts` gọi model; một bộ não chỉ có cloud chạy 8 loại câu riêng tư mà cloud nhận 0 lượt; cố tình phá luật thì 10–12 test đỏ | `brain/tests/cloud-gate.test.ts`, bước "Privacy barrier" trong CI |
| AI4: bài học M25 gọi cloud | Bài học và trí nhớ tự học chỉ trên model PC | `llm_usage`: `memory` → `ollama` |
| AI2: context 4.096, prompt bị cắt | `LLM_OLLAMA_NUM_CTX=8192` qua `/api/chat` | Bench full tool: 4096 → 41/50, **2 lỗi**; 8192 → 42/50, **0 lỗi**; VRAM vẫn 1,87 GB |
| Mic mở 30 s mà báo "nghỉ", không dừng được | pc-agent báo `follow` riêng; chạm orb hoặc nói "thôi" thì dừng hẳn | `pc-agent/agent.py` (trạng thái `follow`, `stop()`, `hush()`) |
| Camera, ảnh dạy đồ vật, tóm tắt màn hình có thể lên cloud | Chỉ model PC; `PC_SCREEN_CLOUD` đã bỏ | `agent.ts` `visionProvider()` |
| Lượt AI trung bình 11,4 s | 7,1 s (n=12, 24 giờ) | bảng `commands` |
| 15/113 mục nghiệm thu | 18/119 | `docs/acceptance.md` |

Bench trên PC (`qwen3.5:4b`, `NUM_CTX=8192`):

| Bộ | Kết quả | p50 |
|---|---|---|
| 50 câu, 17 tool | 42/50 (84 %) | 3,5 s |
| 50 câu, đủ 32 tool | 42/50 (84 %), 0 lỗi | 3,8 s |
| M24, đủ tool | 29/32 (91 %), vòng 1: 28/32 | 8,4 s (vòng 1: 2,4 s với 17 tool) |
| M25 nhiều lượt | 14/20 (70 %), như vòng 1 | 7,2 s (vòng 1: 6,0 s) |

Độ chính xác giữ nguyên hoặc tốt hơn. Độ trễ M24 tăng gấp 3 khi có đủ tool, nhưng vòng này chưa tách được do số tool hay do
8192: cần đo lại hai biến riêng trước khi kết luận (R7).

## 3. Ba vấn đề thật trên Pi

### 3.1 "dựa vào những gì em nhớ, chiều nay tôi nên làm gì" → danh sách thiết bị

**Gốc lỗi** (`brain/src/intent.ts`, tầng "ý nghĩa" M11; tầng khớp đúng `local.ts` không bắt câu này):

1. Câu được cắt theo dấu phẩy. Mảnh "dựa vào những gì em nhớ" giống ví dụ `list` **"những gì đang bật"** với điểm 0,52, vượt
   `MIN_SCORE` 0,45. Nhóm `list` không đòi chữ nào chỉ thiết bị, chỉ loại trừ chữ của danh sách mua sắm (`OTHER_LIST`).
2. Mảnh chứa câu hỏi thật, "chiều nay tôi nên làm gì", chỉ được 0,30. Hàm `context()` coi mọi mảnh điểm thấp là "ngữ cảnh" và
   **bỏ qua**, nên còn lại mỗi `list_devices`.

**Thăm dò 20 câu** (tầng ý nghĩa, nhà giả lập của test):

| Bị bắt thành `list_devices` (sai) | Đúng là để cho AI |
|---|---|
| dựa vào những gì em nhớ, chiều nay tôi nên làm gì · dựa vào những gì em biết, tối nay nên làm gì · em nhớ những gì về thói quen của tôi · những gì tôi đã làm hôm nay · kể những gì em làm được · em giúp được những gì · những gì cần mua | có gì mới không · hôm nay có gì đáng chú ý · nhà có gì lạ không · tối nay nên ăn gì · cuối tuần nên làm gì · em nghĩ sao về lịch của tôi |

Ba câu thật về thiết bị ("những gì đang bật", "có những thiết bị gì", "thiết bị nào đang mở") vẫn đúng. Bench 98 % không thấy lỗi
này vì bộ câu không có câu "những gì" nào ngoài thiết bị. **Một câu sai nhanh tệ hơn một câu đúng chậm:** chủ nhận câu trả lời vô
nghĩa trong 140 ms và mất tin.

**Sửa (S):**
- `list` chỉ nhận khi có chữ chỉ thiết bị (`DEVICE_WORDS`) hoặc chữ trạng thái ("đang bật/mở/chạy", "điều khiển", "switched on").
- Mảnh có dạng câu hỏi xin ý kiến ("nên … gì", "làm gì", "nghĩ sao") không bao giờ là "ngữ cảnh".
- Mảnh nhắc tới trí nhớ ("em nhớ", "em biết") trả `null` để đi AI cùng trí nhớ.
- Thêm 7 câu sai ở trên vào `brain/bench/cases.jsonl` với kết quả "để cho AI", và một test hồi quy trong `intent.test.ts`.

### 3.2 `drive C: 92% used: told the owner` sau khi khởi động lại

PR 222 (đang mở) sửa đúng việc này, phần ổn định đã có người đánh giá. Về sản phẩm: một cảnh báo lặp mỗi lần khởi động lại làm chủ quen
bỏ qua cảnh báo, kể cả cảnh báo thật. Nên merge 222 trước đợt triển khai sau.

### 3.3 Trí nhớ học 0 điều từ 40 lệnh

**Trên Pi:** lượt `memory` nhận 1.350 token, trả 2 token, tức là "NONE". Phần lớn 40 lệnh gần nhất là lệnh thiết bị và đêm nghiệm
thu, nên "không có gì đáng nhớ" là **đúng**. Không phải lỗi cấu hình: lượt đó chạy trên `ollama`, đúng luật.

**Tái hiện trên PC** (cùng prompt, `qwen3.5:4b`, 8192):

| Bộ lệnh | Model trả | Giữ lại |
|---|---|---|
| 40 lệnh thiết bị | `NONE` | 0 (đúng) |
| 37 lệnh thiết bị + 3 câu có thông tin (mẹ tên Lan, thích cà phê đen, sinh nhật vợ 3/5) | `NEW` cà phê, **`UPDATE #1`** sinh nhật vợ, `NEW` "nhắc nhở gọi cho mẹ…" | 2/3, mất đúng điều quan trọng nhất |

*Đính chính:* trên Pi, câu về mẹ và vợ không tới AI nào: luật M9 (`levelOf`) coi chữ chỉ người thân là riêng tư, nên lệnh được ghi
là `(riêng tư)` và bị lọc khỏi đầu vào học. Chỉ "nhớ là…" mới dạy được những điều đó. Phép thử trên PC vẫn cho thấy lỗi
`UPDATE` (lỗi 1), nhưng ví dụ thật sẽ là sở thích hay thói quen, không phải người thân.

Ba lỗi chất lượng:
1. **`UPDATE #N` với số không có** (danh sách đã biết đang trống) bị bỏ im lặng (`lessons.ts`, `facts()`). Nên coi là `NEW`.
2. Model viết "Chủ nhân thích…" thay vì "Tôi thích…" như prompt yêu cầu, và ghi một lời nhắc một lần thành sự thật lâu dài. Prompt
   cho model 4B cần 2–3 ví dụ mẫu (đầu vào → dòng `NEW:`), không chỉ mô tả.
3. Đầu vào gồm cả lệnh thiết bị, lệnh huỷ, lệnh thử: tốn token và loãng tín hiệu. Chỉ đưa câu nói tự do (path `llm`, câu dài hơn ~25
   ký tự), bỏ lệnh router đã hiểu.

Nên có một bộ đo nhỏ cố định, khoảng 20 lệnh với 8 điều đáng nhớ, chạy bằng `npm run bench`, để biết sửa prompt có tốt hơn không.

**Cập nhật:** PR 231 (chưa merge) sửa cả ba lỗi và thêm `npm run bench:facts` (20 lệnh, 8 điều): trên `qwen3.5:4b` từ 5/8 kèm 1
mục rác lên 7/8, không rác, giống nhau qua 3 lần chạy.
Với lượng dùng hiện tại (vài câu tự do mỗi ngày), trí nhớ sẽ chỉ có giá trị khi chủ nói chuyện với VEGAS nhiều hơn (mục 4).

## 4. Vẫn sai hoặc còn thiếu

| # | Vấn đề | Bằng chứng | Mức | Việc |
|---|---|---|---|---|
| R1 | Router bắt nhầm "những gì" | mục 3.1 | Cao (sai, mất tin) | Sửa S, hôm nay |
| R2 | STT trên Groq cho mọi câu nói | `stt_usage`: 58/58 `groq` | Cao (riêng tư) | STT trên PC, phiên đã đề xuất |
| R3 | 8192 chưa thấy trên Pi | Không lượt AI nào sau 07:50 | Trung bình | Lượt AI đầu tiên: xem `tokens_in` có vượt 4.096 được không, `/api/ps` báo `context_length` 8192; cảnh báo trong log khi `tokens_in` > 90 % `numCtx` |
| R4 | Trí nhớ tự học gần như rỗng | 1 mục nhớ, 0 điều tự học | Trung bình | Mục 3.3; PR 231 |
| R5 | Câu chào vẫn qua AI (5–13 s) | Thăm dò: "xin chào", "chào em", "hi" → không tầng nào bắt | Trung bình (cảm giác chậm) | Thêm câu chào vào router không AI |
| R6 | Wake word lọt vào chữ: "Hai Vegas", "Hoi Vegas" | Chỉ gọt "hey vegas", "vegas ơi" (`memory.ts`, `lists.ts`, `ear.ts`) | Thấp | Gọt cả các biến thể STT hay nghe nhầm, một chỗ dùng chung |
| R7 | Model 4B gọi tool kém ở hội thoại nhiều lượt, và chậm hơn khi có đủ tool | M25 14/20 không đổi; M24 đủ tool p50 8,4 s | Trung bình | Few-shot từ lời sửa (0045 B2) đang đúng hướng; đo lại M25 sau 1 tuần dữ liệu thật |
| R8 | `agent.ts` vẫn lớn lên | 1.608 → 1.689 dòng | Thấp–trung bình | Tách phần chọn AI/chia việc khi mở PR tiếp theo chạm vào nó |
| R9 | Dùng thật vẫn rất ít | +8 lệnh từ sáng tới giờ, 1 mục nhớ | Cao về giá trị | Không đổi so với vòng 1: tính năng hằng ngày của sinh viên (TKB, hạn nộp, chi tiêu) |

## 5. Bảng điểm cập nhật

| Mảng | Vòng 1 | Vòng 2 | Lý do |
|---|---|---|---|
| Kiến trúc tổng thể | 7,0 | 7,0 | Có một cửa riêng tư rõ ràng; `agent.ts` vẫn to thêm |
| Chất lượng code và test | 8,5 | 8,5 | Thêm hàng rào có thử phá; vẫn xanh |
| Router không AI | 9,0 | **7,5** | Bench 98 % nhưng một họ câu thật bị bắt sai nhanh; bench thiếu câu phủ định |
| AI cục bộ và chia việc | 5,0 | **6,5** | 8192, 0 lỗi với đủ tool, mọi việc riêng chỉ trên PC; chưa xác nhận trên Pi; trí nhớ tự học chưa ra gì |
| Giọng nói | 4,5 | **5,5** | Trạng thái `follow`, dừng bằng orb và "thôi"; STT vẫn cloud, câu chào chậm |
| Bảo mật | 7,5 | 7,5 | Không chấm lại (người đánh giá bảo mật) |
| Riêng tư | 5,0 | **7,0** | Luật thành code có CI; còn STT (R2) |
| Độ tin cậy, vận hành | 5,0 | 5,0 | Không chấm lại (người đánh giá độ ổn định) |
| Tài liệu và nghiệm thu | 6,0 | **6,5** | §10f, 18/119 mục đạt |
| Sản phẩm và UX | 4,0 | **4,5** | Dừng được giọng nói; dùng thật vẫn ít |
| **Tổng** (riêng tư, vận hành, sản phẩm nặng gấp đôi) | **5,9** | **6,3** | |

## 6. Làm gì tiếp, theo thứ tự

1. **Sửa router "những gì"** (R1, S), kèm 7 câu vào bench và test hồi quy.
2. **STT trên PC** (R2, M): faster-whisper/PhoWhisper trên RTX 3050, đo so với Groq trên bản ghi thật; PC tắt thì nói rõ là chưa
   nghe được, không gửi Groq.
3. **Sửa học trí nhớ** (R4, S): `UPDATE` số lạ thành `NEW`, ví dụ mẫu trong prompt, chỉ đưa câu nói tự do; thêm bộ đo 20 lệnh.
4. **Xác nhận 8192 trên Pi** ở lượt AI đầu tiên (R3), thêm cảnh báo khi gần trần.
5. **Câu chào và gọt wake word** trong router không AI (R5, R6, S).
6. Sau đó mới tới tính năng mới: ba việc hằng ngày của sinh viên ở mục 10 vòng 1.

## Phụ lục. Lệnh đã chạy

```
ssh vega-pi 'docker logs vega-vega-brain-1 | grep -E "\[memory\]|\[lessons\]|\[security\]"'
ssh vega-pi 'docker exec vega-vega-brain-1 node /tmp/q.js'   # node:sqlite, readOnly, chỉ COUNT/MAX, không in text
npx vitest run (test tạm: routeLocal/routeIntent trên 20 câu, classify từng mảnh)
npx tsx (script tạm: prompt facts() của lessons.ts trên qwen3.5:4b, /api/chat, num_ctx 8192)
LLM_OLLAMA_NUM_CTX=8192 npm run bench -- --provider ollama [--full-tools] [--multi --cases brain/bench/cases-m25.jsonl]
```
