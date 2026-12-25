# Decision Brief 0045: bộ não khôn hơn (tự nhớ, tự học từ lời sửa, gợi ý đúng lúc)

| | |
|---|---|
| **Ngày** | 2026-12-24 |
| **Trạng thái** | Xong trên nhánh (bộ não, trang quản trị, test); chưa triển khai lên Pi |
| **Dựa trên** | 0015 (M9 trí nhớ, mức riêng tư, `relevant()`), 0028 (M25 bài học từ lời sửa), 0022 (M16 gợi ý luật mỗi tuần), 0043 (chia việc AI, câu lệnh gộp "đi ngủ", nhật ký PC), PR 216 (Ollama qua gate), PR 219 ("không" huỷ thẻ Confirm không phải lời sửa), nhánh `claude/privacy-guard` (`cloud-gate.ts`: mọi lời gọi AI nói rõ `public`/`private`; `private` tới provider không phải PC bị chặn trước khi gửi) |
| **Nhánh** | `claude/memory-proactive-7c57ca` |

## 1. Vấn đề

VEGAS chỉ nhớ khi chủ nói "nhớ là…". Bài học M25 chỉ tới lệnh đi qua AI (router không AI `local.ts` không đọc trí nhớ), và
M25 gọi AI trên cloud cho dữ liệu của chủ, trái luật chia việc. Gợi ý thì chỉ có gợi ý luật mỗi tuần, không có gì đúng lúc:
sáng nay CO₂ 1.180 ppm mà VEGAS im lặng.

## 2. Cách làm

Mọi thứ ở đây chạm dữ liệu của chủ: **chỉ AI trên PC** (Ollama qua gate, `LLM_LOCAL`). Việc học đêm gọi model qua `GatedChat` của `cloud-gate.ts` với loại `'private'`: dù cấu hình sai, lời gọi tới cloud bị chặn trước khi gửi. PC tắt thì việc học chờ, không bao giờ lên
cloud. Không đổi tin MQTT nào: không tăng contract (thẻ gợi ý là scene `alert` sẵn có).

### Trí nhớ tự học (mục 1)

| # | Quyết định |
|---|---|
| A1 | Cột mới `memory.auto`: 0 (chủ dặn, như trước) hoặc 1 (VEGAS tự rút ra). Mục `auto` có nhãn "tự học" ở trang quản trị › Trí nhớ, hai nút **Giữ** (thành `owner`) và **Quên** |
| A2 | **Việc học đêm** (`brain/src/lessons.ts`, chung với bài học M25): mỗi ngày một lần, từ 03:00, ngay khi AI trên PC sẵn sàng (PC tắt ban đêm thì chạy lúc PC bật buổi sáng). Đọc lệnh của chủ từ lần học trước (tối đa 3 ngày, mốc lưu trong SQLite nên khởi động lại không mất ngày), bỏ câu `(riêng tư)` và câu chạm mục riêng tư. Một lần gọi model PC cho tối đa 40 câu |
| A3 | Model trả từng dòng `NEW: …` hoặc `UPDATE #id: …`. **Chống trùng**: bỏ câu trùng (gấp dấu) hoặc gần trùng (≥ 70 % từ chung) với mục đã có; `UPDATE` chỉ sửa mục `auto` (không bao giờ đè lời chủ dặn), qua `Memory.edit` nên vẫn kiểm mật khẩu và đặt bí danh. Tối đa 5 mục mới mỗi đêm |
| A4 | Mức riêng tư như M9: `levelOf` quyết định; câu mật khẩu/số thẻ bị bỏ. Mục `auto` **chỉ tới model PC**: nằm trong một khối system riêng, bị gỡ khỏi lượt nào chạy trên cloud (PC lỗi giữa chừng rồi chạy lại trên cloud cũng không mang theo). Chủ bấm **Giữ** thì nó là mục thường như lời chủ dặn |
| A5 | Cài đặt `MEMORY_AUTO` (mặc định bật) ở Cài đặt › Tính cách |

### Tự học từ lời sửa (mục 2)

| # | Quyết định |
|---|---|
| B1 | **Ví dụ sửa** (bảng `examples`): khi chủ sửa VEGAS ("không, đèn phòng khách cơ") trong 2 phút sau một lệnh, và lệnh sửa làm được việc, bộ não lưu ngay `(câu đã nói → các tool call của lệnh sửa)`. Không cần AI. "Không" trả lời thẻ Confirm là huỷ, không phải lời sửa (PR 219, giữ nguyên) |
| B2 | **Router không AI dùng ví dụ** (sửa đường tắt M25): câu chủ nói trùng (gấp dấu, bỏ "vegas ơi") câu của một ví dụ thì chạy luôn các call đã lưu, trước `routeLocal`. Chỉ call thiết bị (`set_device`, `set_ac`, `run_scene`); call cần Confirm vẫn chờ Confirm như mọi lệnh. Ví dụ mới hơn thắng |
| B3 | **Few-shot cho model PC**: 6 ví dụ mới nhất thành một khối system "các lần chủ đã sửa", cùng khối với mục `auto` (A4): chỉ tới model PC |
| B4 | **Xuất JSONL** cho LoRA sau này: `GET /api/examples` trả `{rows, jsonl}` (trang Trí nhớ có nút "Tải JSONL"; từ dòng lệnh: `curl -H "authorization: Bearer $CONSOLE_TOKEN" …/api/examples \| jq -r .jsonl`), mỗi dòng `{"messages":[system, user, assistant + tool_calls]}` theo dạng chat của OpenAI/Ollama. Không train gì bây giờ |
| B5 | Trang Trí nhớ có bảng "Ví dụ sửa": câu đã nói, VEGAS làm gì lần sau, nút Quên. Bài học M25 vẫn chạy nhưng giờ gọi **model PC**, không gọi cloud |
| B6 | **Câu nghe nhầm** (2026-12-25): "mai ngọc gì" rồi "không, ý tôi là mai học gì" thì lưu **câu** đúng, không lưu call (call có ngày). Chỉ học khi câu đầu không khớp mẫu cục bộ nào và câu sửa chạy không cần AI; chỉ tra khi không mẫu cục bộ nào khớp, nên câu đang đúng không đổi nghĩa. Câu sửa không có "ý tôi là" thì phải giống câu đầu từ nửa số từ. Không học từ khách, giọng chưa kiểm tra, Telegram, câu riêng tư, lệnh trí nhớ. Không vào few-shot hay JSONL |

**Đường LoRA (chưa làm):** khi có ≥ 200 ví dụ, tải JSONL, fine-tune LoRA cho `qwen3.5:4b` trên PC (ví dụ Unsloth, 4-bit, RTX
3050 4 GB đủ cho rank 8–16, vài chục phút), xuất GGUF, `ollama create vega-qwen -f Modelfile` với `ADAPTER`, đổi
`LLM_OLLAMA_MODEL`. Chạy `npm run bench -- --provider ollama` trước và sau; chỉ đổi khi điểm tăng. File và model ở ổ E.

### Gợi ý đúng lúc (mục 3)

| # | Quyết định |
|---|---|
| C1 | `brain/src/hints.ts`, chạy theo tick 30 s của bộ não. Ba loại: **co2** (CO₂ cao nhất trong nhà ≥ `HINT_CO2_PPM`, mặc định 1000: gợi ý mở cửa sổ, chỉ thông tin), **late** (từ 23:00, PC đang bật: thẻ Confirm chạy câu lệnh gộp "đi ngủ" của `pc.yaml`), **break** (PC bật liền `HINT_BREAK_MIN` phút, mặc định 90: gợi ý nghỉ, chỉ thông tin) |
| C2 | **Giới hạn chặt**: tối đa 1 gợi ý mỗi 30 phút, 4 mỗi ngày; mỗi loại: co2 2 giờ một lần, break mỗi `HINT_BREAK_MIN`, late một lần mỗi đêm. Không gợi ý khi chủ vắng nhà, trong giờ yên lặng (`HINT_QUIET_FROM`–`HINT_QUIET_TO`, mặc định 00:30–07:00), hay khi đang có thẻ Confirm chờ. Mốc lần gợi ý lưu trong SQLite (bảng `suggestions`, khoá `hint:…`, không chặn gợi ý luật M16) |
| C3 | **"Không nhắc nữa"**: khi thẻ còn trên màn, nói "không nhắc nữa", "đừng nhắc nữa" hay "không bao giờ" thì loại đó tắt hẳn (lưu SQLite). Bật lại bằng cài đặt `HINTS` tắt rồi bật (xoá các "không nhắc nữa") |
| C4 | Hành động luôn qua thẻ Confirm của bộ não (`Agent.offer`): "có" chạy, "không" huỷ (không phải lời sửa). Không gì tự chạy |
| C5 | Cài đặt mới ở Cài đặt › Gợi ý: `HINTS`, `HINT_QUIET_FROM`, `HINT_QUIET_TO`, `HINT_CO2_PPM`, `HINT_BREAK_MIN` |

## 3. Việc

| # | Việc | Commit |
|---|---|---|
| T1 | Brief này | c5842b6 |
| T2 | `memory.auto`, việc học đêm trên model PC, chống trùng, `MEMORY_AUTO`, M25 sang model PC | 0cdc279 |
| T3 | Ví dụ sửa: lưu, router, few-shot, JSONL | 0cdc279 |
| T4 | Gợi ý đúng lúc, cài đặt | 0cdc279 |
| T5 | Trang Trí nhớ (tự học, ví dụ sửa), dòng nghiệm thu | 0cdc279 + docs |

## 3b. Sửa sau review vòng 2 (2026-12-24, `docs/review/2026-12-24-expert-review-r2.md` §3.3)

Trên Pi: "learned 0 facts from 40 commands" vì đầu vào toàn lệnh thiết bị và lệnh thử. Thử lại trên PC: model trả `UPDATE #1` cho một số không có, nên sự thật quan trọng nhất bị bỏ.

| # | Sửa |
|---|---|
| R1 | `UPDATE` của số không có, hay của mục chủ tự dặn, vẫn là một sự thật: giữ thành mục mới (sau khi chống trùng) |
| R2 | Chỉ đọc câu tự do mà AI trả lời (`path: llm`, dài hơn 25 ký tự): không lệnh thiết bị, không thẻ đã huỷ, không câu ngắn |
| R3 | Prompt có 4 ví dụ (2 sự thật, 1 lời nhắc, 1 lệnh) và nói rõ lời nhắc, hẹn giờ, danh sách không phải sự thật. "Chủ nhân…", "Sếp…" ở đầu câu đổi thành "Tôi…" (`ownVoice`; không đụng "Chủ nhật") |
| R4 | Bench cố định `npm run bench:facts` (`brain/bench/facts.ts`): 2 đêm, 20 câu, 8 sự thật. `qwen3.5:4b` trên PC: trước 5/8 và 1 mục rác; sau 7/8, 0 rác, 3 lần chạy như nhau, ~10 s |

## 4. Giới hạn đã biết

- "Dùng PC liền" là PC online liền (theo `pc_state`), không biết chủ có ngồi trước máy không.
- Ví dụ sửa chỉ khớp nguyên câu (gấp dấu); "bật đèn đi" và "bật đèn" là hai câu.
- Bench (`npm run bench`) bắt đầu không có ví dụ nào, nên few-shot không đổi điểm bench; nó giúp dần theo lời sửa thật.
- Thẻ gợi ý là scene `alert` như thẻ gợi ý luật M16: màn chính vẫn ghi "CRITICAL //" và tông đỏ cho mọi thẻ `alert` (đã thử trên bộ não chạy thử: thẻ CO₂ 1.180 ppm hiện đúng câu, nút Dismiss).
- Câu có tên người hay từ M9 coi là riêng tư ("mẹ", "vợ", "đường"…) không bao giờ tới AI nào, nên không được học tự động; sếp vẫn dặn được bằng "nhớ là…".
- Model 4B có thể rút ra "sự thật" sai: vì thế mục `auto` chỉ tới model PC tới khi chủ bấm Giữ, và chỉ 5 mục mỗi đêm.
