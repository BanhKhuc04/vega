# Decision Brief 0053: bảng nổi trên màn hình

| | |
|---|---|
| **Ngày** | 2026-12-26 |
| **Trạng thái** | Chủ yêu cầu ("thêm nhiều tính năng nữa, hiện lên trên màn hình"), đang làm |
| **Dựa trên** | 0046 (vẽ lên màn hình), 0050 mục 6b (thẻ nổi trong suốt), 0051 (con chuột) |
| **Contract** | v34: `vega/system/pc_panel`, hình `spot` và `text` của `pc_draw` |
| **Chạy ở đâu** | Tất cả ở nhà. Dịch màn hình dùng model trên PC qua gate, không bao giờ lên cloud |

## 1. Tám tính năng

| # | Chủ nói | Hiện gì trên màn hình | Người làm |
|---|---|---|---|
| P1 | "hôm nay có gì" | Bảng hôm nay: lịch học, lịch, hạn nộp, thời tiết, bay ra từ quả cầu | product (dữ liệu), design (hình) |
| P2 | "thời tiết" | Trời thật (nắng, mây, mưa, dông) chuyển động, nhiệt độ, giờ mưa | product, design |
| P3 | "hẹn giờ 10 phút" | Vòng đếm ngược cạnh quả cầu, đứng đó tới khi hết; hết giờ thì toả sáng | product, design |
| P4 | (tới giờ nhắc) | Thẻ nhắc với hai nút: Xong, Nhắc lại sau 10 phút | product, design |
| P5 | "máy thế nào", "nhà thế nào" | Đồng hồ đo CPU, RAM, ổ đĩa, nhiệt độ, CO₂ | product, design |
| P6 | (đang phát nhạc) | Thẻ nhạc: bìa, tên bài, thanh chạy, lùi, dừng, tới; đọc từ Windows, không qua Pi | vegas, design |
| P7 | "dịch màn hình này" | Lời Việt phủ đúng lên chỗ chữ ngoại ngữ | voice-ai |
| P8 | "soi chỗ này", "giải thích chỗ này" | Cả cửa sổ tối đi, chỉ chỗ đang trỏ sáng lên và em giải thích | voice-ai |

## 2. Quyết định

| # | Quyết định |
|---|---|
| B1 | **Một cửa sổ nổi, không thêm cửa sổ mới.** Bảng dùng lại cửa sổ trong suốt của `cards.py` và trang `desk.html?float`; P7, P8 dùng lại lớp vẽ của `overlay.py` |
| B2 | **Một bảng lớn mỗi lúc.** Thẻ trả lời (0050) thắng bảng; bảng mới thay bảng cũ. Riêng vòng hẹn giờ là một dấu nhỏ sát quả cầu, đứng cùng được với bảng khác. Thẻ nhạc chỉ tự hiện khi đổi bài, 6 giây rồi thu về, và khi chủ gọi |
| B3 | **Không cướp bàn phím, không chặn chuột** ngoài chỗ bảng. Không hiện khi chơi game, khi có chương trình toàn màn hình, khi khoá máy. Bấm ×, Esc hay nói "tắt bảng" là mất |
| B4 | **Bảng có dữ liệu của chủ** (P1, P3, P4, `list`): không ghi log nội dung, không lên cloud, không hiện khi giọng nói không phải của chủ, và không lọt vào ảnh chụp hay chia sẻ màn hình (`SetWindowDisplayAffinity`). Nếu Windows không làm được với cửa sổ này thì ghi rõ, không giả vờ |
| B5 | **Nút là câu nói.** Bấm nút của bảng thì gửi đúng câu chủ sẽ nói ("nhắc lại sau 10 phút"), nên đi qua cùng luật và không cần đường mới |
| B6 | **Mọi chữ là chữ.** Tên bài, lời dịch, tên sự kiện vào bằng React/Pillow như chữ, không bao giờ thành HTML. Bìa nhạc chỉ là `data:image/jpeg` hoặc `png` do pc-agent đọc từ Windows và vẽ lại |
| B7 | **Không thêm model.** P6 cần gói `winrt-Windows.Media.Control` (cùng bộ với các gói winrt đang dùng); không có gói thì tính năng tự tắt |
| B8 | **Tắt được từng cái** trong phần cài đặt đang có của pc-agent: `PANELS=0` tắt hết, `MUSIC_CARD=0` tắt thẻ nhạc tự hiện |

## 2b. P7 và P8 làm thế nào

**Chạy ở đâu:** chữ trên màn hình chỉ tới model trên PC qua gate, không bao giờ lên cloud, kể cả khi PC tắt hay đang chơi game (khi đó
VEGAS nói rõ là chưa dịch được). Cửa sổ bị cấm đọc (riêng tư, ngân hàng, ô mật khẩu, danh sách cấm) thì cũng không dịch, không soi.

**P7, dịch tại chỗ** ("dịch màn hình này", "dịch trang này"; "dịch đoạn này" là đoạn dưới con chuột):
- Bộ não gom các dòng OCR thành đoạn (`brain/src/onscreen.ts`), bỏ thanh tab, địa chỉ, menu và chữ đã là tiếng Việt, rồi dịch **từng
  đoạn một** từ trên xuống, cột chữ chính trước, chú thích và khung bên cạnh sau. Các đoạn trước đi kèm để thuật ngữ không đổi giữa chừng.
- `pc_draw` đầu tiên báo mọi chỗ sẽ dịch (`more: true`, chưa có chữ). Model viết tới đâu thì chữ tới đó, mỗi 0,22 giây một lần, chỉ gồm các từ
  đã trọn. Hình `text` cùng `id` **cộng thêm vào nhau**, trùng `b` thì thay cái cũ; mọi hình khác vẫn thay hết. Không dịch được thì vạch được gỡ.
  Nhãn của `text` dài tới 900 ký tự (300 không đủ một đoạn thường).
- VEGAS chỉ nói một câu ngắn, ngay khi model viết ra những từ đầu.
- **Ánh sáng đầu tiên không chờ gì cả**: `overlay.begin(câu nói)` cho một vệt sáng chạy một lượt xuống cửa sổ trong lúc cửa sổ đang được đọc. Mỗi
  đoạn tìm thấy có một vạch mảnh; đoạn đang dịch có ánh sáng lướt qua. Cửa sổ cấm đọc thì không có ánh sáng (hoặc tắt ngay khi biết).
- **Chữ đổi mà không chồng nhau** (`pc-agent/scenes.py`): nền che chữ cũ từ trái sang trong 0,12 giây, rồi từng dòng mới hiện ra từ trái. Dòng đã
  đứng thì không động đậy nữa.
- **Chữ giống trang gốc** (`pc-agent/typeset.py`): so nét chữ trên hình với 8 bộ phông có sẵn của Windows để ra phông, đậm nhạt, cỡ, khoảng cách
  dòng, lề. Phông thiếu dấu tiếng Việt (Georgia) thì viết bằng phông gần nhất (Cambria). Chỉ nhỏ chữ lại khi lời dịch không đủ chỗ.
- Lời dịch đi theo cửa sổ, và mất khi bấm Esc, cuộn, đổi cỡ, thu nhỏ, đóng hay chuyển sang chương trình khác, khi vào game, hoặc sau 10
  phút. Đã mất thì các đoạn dịch xong sau đó không hiện lại nữa. Lăn chuột trên cửa sổ hay bấm phím cuộn là chữ ẩn ngay, rồi mới so hình cửa sổ
  (trong bộ nhớ): trang đã chạy thì đóng hẳn, không chạy thì chữ hiện lại. Nghe con lăn bằng raw input, không cài hook chuột.
- Hỏi câu khác về màn hình thì trang đang dịch dở dừng lại. Câu hỏi khác cần AI trên PC chờ nhiều nhất hết đoạn đang dịch.
- "dịch chỗ này", "dịch câu này" vẫn đọc lời dịch như trước (0051). Dịch sang tiếng Nhật, Hàn, Trung cũng chỉ đọc: phông chữ không có.

**P8, đèn soi** ("soi chỗ này", "giải thích chỗ này"): một vũng sáng nhỏ hiện ở con chuột ngay khi nói xong, rồi mở ra tới đoạn cần soi khi đọc xong
cửa sổ, trước khi AI nghĩ. Mép mềm, thở chậm, sáng theo tiếng VEGAS (`overlay.loud`). Soi chỗ khác thì đèn trượt sang; tắt thì khép về con chuột. Sáng ở đoạn chữ con chuột nằm
trong, hoặc nút hay hình Windows gọi tên được; chỗ chiếm quá nửa cửa sổ thì không soi. Đèn tắt khi đọc xong, khi bấm Esc (tiếng cũng dừng),
khi cuộn, hoặc sau 60 giây.

**pc-agent bản cũ** (contract dưới 34): VEGAS đọc lời dịch và giải thích như trước, không vẽ gì mới.

**Đo trên PC này** (2026-12-26, Ollama 0.40.26, qwen3.5:4b, model đã nạp sẵn; tính từ lúc có chữ, chưa kể khoảng 1 giây đọc cửa sổ):

| Trang | Đoạn đầu (tiêu đề) | Đoạn văn đầu | Đoạn cuối |
|---|---|---|---|
| Trang mẫu, 7 đoạn, khoảng 860 ký tự | 0,9–1,2 s | 4,5–6,6 s | 17–25 s |
| Wikipedia "Photosynthesis" đầu trang, 8 đoạn, khoảng 1.800 ký tự | 0,9 s | 10 s | 34 s |
| Cùng bài, phần giữa, 10 đoạn, khoảng 2.250 ký tự | 0,9 s | 9 s | 40 s |

Lời giải thích của P8: 4,7–6,1 giây (3 lần).

**Đợt 2, trước và sau** (cùng máy, cùng model; phần vẽ đo trên màn hình ẩn 1920×1080):

| | Đợt 1 | Đợt 2 |
|---|---|---|
| Thấy gì đó đầu tiên, tính từ lúc máy biết câu nói | khoảng 1,9 s (dịch), 1,2 s (soi) | **20 ms**, 8 ms (cần dòng gọi `begin` trong `main.py`) |
| Dòng dịch đầu tiên, sau khi có chữ: trang mẫu / Wikipedia đầu / giữa | 0,9 / 0,7 / 5,8 s | 0,9 / 0,7 / **3,2 s** |
| Lâu nhất không có chữ mới, cùng ba trang | 3,3 / 9,6 / 9,7 s | **1,9 / 2,0 / 3,2 s** |
| Cả trang | 14,9 / 32,1 / 46,5 s | như cũ: model viết không nhanh hơn |
| Hai lớp chữ chồng nhau | 250 ms mỗi đoạn | không có |
| Đứng yên, dịch xong | 0,4 % một nhân | 0–0,8 % |
| Đang chờ model (ánh sáng lướt) | không có | 1–2 %, thêm khoảng 1–2 giây dò phông lúc đầu |
| Đang hiện chữ | chưa đo | 10–20 % |
| Đèn soi, VEGAS đang nói | 3,1 % (đứng yên) | 3,3–4,5 % |
| Khung hình trễ nhất khi đang chuyển động | chưa đo | 28 ms (khi chờ: vẽ 30 hình/giây) |
| Bấm Esc tới lúc sạch | 200 ms | 160 ms; đèn 175 ms |
| Lăn chuột tới lúc chữ ẩn | tới 400 ms | 10–15 ms sau khi nghe con lăn |

80–90 % thời gian là model viết chữ (17–22 token/giây). Gộp hai đoạn một lần gọi chỉ bớt khoảng 0,3 giây mỗi lần, nên không làm. "Animation
effects" của Windows tắt thì mọi thứ hiện tại chỗ, không quét, không trượt, không thở.

## 3. Giao diện giữa pc-agent và trang (`desk.html?float`)

- pc-agent → trang: sự kiện `vega:panel`, `detail = { id, panel, orb }`. `panel` là `panel` của `pc_panel`, hoặc
  `{kind: "music", title, artist, app, playing, pos_s, dur_s, art?}`, hoặc `null` (đóng bảng lớn). `orb` như của `vega:show`.
  Vòng hẹn giờ đi riêng bằng `vega:timers`, `detail = { items, orb }`.
- Trang → pc-agent: `vegaDesk.panel(act)`, `act` một trong `close snooze done timer_stop prev play_pause next`; chỗ nhận chuột vẫn
  báo bằng `vegaDesk.solid(rects)`.

## 4. Chia tệp (không ai sửa tệp của người khác)

| Người | Tệp |
|---|---|
| vegas-lead | `pc-agent/` trừ `overlay.py`: nhận `pc_panel`, cửa sổ, nút, nhạc |
| design-lead | `dashboard/src/desk/`: hình và chuyển động của mọi bảng, phim demo |
| product-lead | `brain/src/panels.ts` mới và chỗ gọi nó: dữ liệu P1–P5, câu lệnh |
| voice-ai-lead | `brain/src/` phần màn hình (dịch, soi), `pc-agent/overlay.py` |
