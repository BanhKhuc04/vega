# Decision Brief 0046: VEGAS nhìn màn hình PC, trả lời và khoanh vùng trên màn

| | |
|---|---|
| **Ngày** | 2026-12-24 |
| **Trạng thái** | Code và test trên nhánh, đã thử thật trên PC của chủ (mục 5), chưa chạy qua Pi |
| **Dựa trên** | 0040 (`pc_query screen`: OCR trên PC, `(riêng tư)`, từ chối khi khoá màn, chữ trên màn là dữ liệu), 0043 (AI riêng tư đi Ollama trên PC qua gate, PR 216), PR 213 (quả cầu và ô hỏi trên PC), PR 227 (`cloud-gate.ts`: dữ liệu của chủ không bao giờ tới AI cloud) |
| **Sửa** | Contract v26: `pc_query` thêm `what: look`, topic mới `vega/system/pc_draw`. ACL `agent` đọc `pc_draw` |
| **Nhánh** | `claude/screen-vision` |

## 1. Vấn đề

"Đọc màn hình" (0040) chỉ nói một hai câu sếp đang làm gì. Sếp muốn hỏi về chính thứ đang xem: "cái này là gì", "giải thích
đoạn này", "nút nào để đăng ký", "tóm tắt bài này", "đọc đoạn này", kể cả một game trên trình duyệt (chữ ít, toàn hình). Và
VEGAS phải chỉ được chỗ nó nói tới: khoanh, đóng khung, mũi tên hay tô sáng ngay trên màn, rồi tự mờ đi.

## 2. Quyết định

| # | Quyết định |
|---|---|
| S1 | **Ngữ cảnh màn hình** (`pc_query what: look`, v26): pc-agent chụp cửa sổ phía trước như `screen` (PrintWindow, cùng các lần từ chối: khoá màn, `PC_SCREEN=off`, app trong `PC_SCREEN_DENY`), đọc OCR **theo dòng kèm khung** `[x, y, w, h]` (0–1000 theo cửa sổ, tối đa 150 dòng, tổng 4000 ký tự), vị trí con trỏ nếu nó nằm trên cửa sổ, và một ảnh JPEG ≤ 1280 px. Cửa sổ của chính tiến trình pc-agent (ô hỏi, quả cầu, lớp vẽ) không bao giờ là "cửa sổ phía trước": lấy cửa sổ kế dưới nó, nên câu gõ trong ô hỏi của quả cầu hỏi đúng trang sếp đang xem |
| S2 | **Model thị giác**: `qwen3.5:4b` đã cài trên ổ E có sẵn khả năng `vision` (`ollama show`): đọc ảnh tới 1280 px và trả khung `bbox_2d` 0–1000. Trên RTX 3050 4 GB model chạy nửa CPU nửa GPU, một câu hỏi mất 17–40 s (mục 5). Không cài thêm model |
| S3 | **Ảnh đi đâu**: chỉ trong câu trả lời `look` tới bộ não (MQTT qua Tailscale, wss), bộ não giữ trong RAM cho đúng một lượt gọi AI trên PC (qua gate, cũng Tailscale), không lưu, không log, **không bao giờ lên cloud**. Không có AI trên PC: không AI nào đọc màn (chữ hay ảnh), mọi lời gọi đi qua `cloud-gate.ts` với dữ liệu `private` (PR 227 đã bỏ `PC_SCREEN_CLOUD`). `PC_SCREEN_PICTURE=off` trong `pc-agent/.env` giữ ảnh lại trên PC (chỉ chữ và khung đi) |
| S4 | **Câu hỏi đi bộ não, đường riêng tư**: tool mới `screen_ask { question }`. Bộ định tuyến cục bộ bắt các câu chỉ vào màn ("cái này là gì", "đây là gì", "giải thích đoạn này", "nút nào…", "bấm vào đâu", "trang này/bài này/đoạn này/chỗ này", "tóm tắt trang/bài", "đọc đoạn/bài này", "what is this", "which button", "this page"…) trừ khi câu nói tới camera, và không cần AI để định tuyến; AI cũng có tool này cho câu khác. Câu hỏi của sếp là lời của sếp; chữ và ảnh màn hình bọc trong `<external source="pc-screen">`, là dữ liệu, không bao giờ là lệnh (giữ nguyên 0040 P5–P7: `run.sealed`, `(riêng tư)`, `NO_HISTORY`, Piper trên Pi) |
| S5 | **AI trả lời JSON** `{"say", "marks": [{"line" \| "box", "shape", "label"}]}`, tối đa 3 dấu. `line` là số dòng OCR (khung chính xác của chữ), `box` `[x1,y1,x2,y2]` cho thứ trong hình. Bộ não kiểm từng trường, bỏ dấu sai, đổi thành hình 0–1000 có lề, và gửi `pc_draw`. JSON hỏng thì đọc chữ, không vẽ |
| S6 | **Vẽ trên màn** (`vega/system/pc_draw`, v26, không retained, QoS 1): `{v, ts, id, shapes: [{kind: box\|circle\|arrow\|highlight, b: [x,y,w,h], label? ≤ 40}] 1–5}`, `id` là id của lần `look`. pc-agent (`overlay.py`, module riêng, không đụng file của PR 213 ngoài vài dòng ở `main.py`) vẽ lên đúng cửa sổ đã chụp, theo vị trí hiện tại của nó (đã dời thì theo), bằng một cửa sổ layered trong suốt, luôn trên cùng, click xuyên qua, không lấy focus, DPI theo từng màn (per-monitor v2) nên đúng màn và đúng tỉ lệ. Hiện ~6 s rồi mờ dần. `id` lạ hay quá 2 phút thì bỏ. Nhãn là chữ vẽ bằng Pillow lên ảnh, không bao giờ HTML |
| S7 | **Giọng nói và ô hỏi**: không thêm gì. "Hey VEGAS, cái này là gì?" và câu gõ trong ô hỏi của quả cầu đều là lệnh gửi bộ não như mọi lệnh, câu trả lời đọc lên như cũ |
| S8 | **Đọc tài liệu trên màn** là lệnh riêng (tool `screen_read {part}`, chủ nói rõ 2026-12-24: "trên màn hình có gì thì đọc rồi tóm tắt cho tôi", không phải đánh chỉ mục file trên ổ). `summary` ("tóm tắt màn hình này", "đọc cái này cho tôi", "đọc tài liệu này"): 2–4 câu tiếng Việt đọc lên, kèm "nói 'đọc hết' để nghe nguyên văn" khi trang dài. `all` ("đọc hết", "đọc nguyên văn", "đọc to bài này"): đọc chính chữ của trang từ đầu, mỗi lần ~700 ký tự, không dừng giữa câu. `next` ("đọc tiếp"): đọc phần sau, không chụp lại; đọc hết phần trên màn thì chụp lại và đi tiếp từ dòng sau dòng cuối đã đọc (sếp đã cuộn), không có gì mới thì nhắc sếp cuộn xuống. `rest` ("phần sau nói gì"): tóm tắt phần chưa đọc. Các dòng của trang giữ trong RAM 15 phút, không lưu, không log. Trước khi tới AI, bỏ dải tiêu đề/tab trên cùng, thanh địa chỉ, hàng menu IN HOA, dòng một hai chữ; AI (trên PC) bỏ phần còn lại không phải bài, sửa lỗi OCR và **đặt lại dấu tiếng Việt** (OCR không có gói `vi-VN` làm mất dấu), không tóm tắt, không thêm. Không AI: tóm tắt thì báo cần AI, đọc thì đọc nguyên chữ OCR. Ảnh chỉ kèm khi trang ít chữ (hình, game), chỉ cho model trên PC. Gọi AI màn hình chờ tới 90 s (`SCREEN_AI_MS`), dài hơn 30 s của chat |

## 3. Việc

| Việc | Xong khi |
|---|---|
| **T1 · Contract v26** | `PC_QUERIES` + `look`, `pcQueryResult.look`, `SYSTEM_PC_DRAW`, `pcDraw`, `DRAW_SHAPES`; test; `docs/contract.md` |
| **T2 · pc-agent** | `query.py` `look` (dòng + khung, con trỏ, JPEG, bỏ qua cửa sổ của mình, nhớ cửa sổ theo `id`); `overlay.py`; `main.py` đăng ký `pc_draw`; test |
| **T3 · Bộ não** | `local.ts` (câu hỏi màn hình, câu đọc màn hình), `tools.ts` (`screen_ask`, `screen_read`), `pc.ts` (lời nhắc, đọc JSON, đổi dấu thành hình, chia đoạn đọc), `agent.ts` (`screenAsk`, `screenRead`), `bus.ts` (`pcDraw`); test |
| **T4 · Hạ tầng** | ACL `agent` đọc `vega/system/pc_draw`; PC ảo trả lời `look` |

## 4. Không làm

- Không cài model mới, không chạy model trên Pi. Không vẽ khi không có AI trên PC (không biết chỉ chỗ nào).
- Không tự cuộn trang: "đọc tiếp" khi hết phần trên màn nhờ sếp cuộn. Không đọc file trên ổ, chỉ cái đang hiện.
- Không theo dõi màn liên tục: chỉ chụp khi sếp hỏi.

## 5. Đã kiểm

Ngày 2026-12-24, trên PC của chủ (Windows 11, màn 2560×1440, DPI 100 %), code của nhánh: `query.look` của pc-agent chụp cửa
sổ Edge thật, `screenAskMessages` / `readScreenAnswer` của bộ não gọi `qwen3.5:4b` trên Ollama của PC (`127.0.0.1`), rồi
`overlay.py` vẽ lên màn. Chưa chạy qua Pi (bộ não trên Pi còn bản main).

| Câu hỏi | Trang | Thời gian | Kết quả |
|---|---|---|---|
| "tóm tắt bài này" | Bài Tuổi Trẻ "Designer thời AI: Khi ai cũng có thể thiết kế" | 39,5 s | Tóm tắt đúng ý; khoanh tiêu đề và tác giả ([ảnh](../screenshots/screen-vision/summary.png)) |
| "giải thích đoạn này", con trỏ trên đoạn đầu | Cùng bài | 17,8 s | Giải thích đoạn mở bài; khung đúng hai dòng đầu của đoạn ([ảnh](../screenshots/screen-vision/explain.png)). Trước khi đánh dấu dòng gần con trỏ (`◀ mouse`), câu trả lời chung chung |
| "nút nào để đăng ký?" | github.com, chưa đăng nhập (InPrivate) | 16,9 s | "Nút 'Sign up' ở góc phải trên cùng…", khoanh đúng nút ([ảnh](../screenshots/screen-vision/signup.png)) |

Đọc tài liệu (S8), cùng ngày, cùng bài trong cửa sổ InPrivate đã cuộn xuống thân bài (OCR chỉ có `en-US`, 1864 ký tự, chữ
Việt méo nặng), chạy lời nhắc của `screenReadMessages` theo đúng chuỗi của `screenRead`:

| Lệnh | Thời gian | Kết quả |
|---|---|---|
| "đọc cái này cho tôi" (tóm tắt) | 7,5 s | Hai câu đúng ý bài |
| "đọc hết" (đoạn 1) | 15,7 s | Đúng các đoạn thân bài, có dấu, không còn menu hay tab; vài từ sai do OCR ("người bán" thay "người bạn") |
| "đọc tiếp" (đoạn 2) | 21,8 s | Đoạn tiếp theo, trọn câu |
| "phần sau nói gì" | 7,2 s | Tóm tắt phần còn lại |

Lần đầu (chưa lọc dòng) AI đọc cả tiêu đề tab và hàng menu, và đoạn 2 bắt đầu giữa câu: đã thêm lọc dòng và chia đoạn theo câu.

Ảnh chụp đã cắt bỏ phần có tài khoản của chủ. Nhãn đặt trên hoặc dưới hình để không đè hình khác; lề vòng tròn giảm sau lần
thử đầu (overlay đã nới elip cho vừa khung).

**Giới hạn và để sau**

- Chậm: model 3,7 GB chia 50 % CPU / 50 % GPU, context 4096. Card nhiều VRAM hơn hay model thị giác nhỏ hơn sẽ nhanh hơn.
- OCR của Windows trên máy chỉ có gói `en-US`, chữ Việt mất dấu; ảnh và AI bù lại, nhưng đọc nguyên văn vẫn sai vài từ. Cài gói OCR `vi-VN` (PowerShell quản trị, `pc-agent/README.md`) sẽ đúng hơn nhiều.
- Cửa sổ VEGAS của `desktop.py` (pywebview, tiến trình khác pc-agent) chưa bị bỏ qua khi tìm cửa sổ phía trước.
- Chưa chạy end to end qua Pi bằng giọng nói và ô hỏi của quả cầu (bảng 9e trong `docs/acceptance.md`).
