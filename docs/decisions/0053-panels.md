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
- Trang → pc-agent: `vegaDesk.panel(act, id?)`, `act` một trong `close snooze done timer_stop prev play_pause next`, `id` là số của
  hẹn giờ cần tắt; chỗ nhận chuột vẫn
  báo bằng `vegaDesk.solid(rects)`.

## 4. Chia tệp (không ai sửa tệp của người khác)

| Người | Tệp |
|---|---|
| vegas-lead | `pc-agent/` trừ `overlay.py`: nhận `pc_panel`, cửa sổ, nút, nhạc |
| design-lead | `dashboard/src/desk/`: hình và chuyển động của mọi bảng, phim demo |
| product-lead | `brain/src/panels.ts` mới và chỗ gọi nó: dữ liệu P1–P5, câu lệnh |
| voice-ai-lead | `brain/src/` phần màn hình (dịch, soi), `pc-agent/overlay.py` |

## 5. Phần pc-agent (nhánh `claude/panels-pc`)

| Việc | Cách làm |
|---|---|
| Nhận bảng | `panel.py`: kiểm như mọi lệnh (retained, cũ quá 30 giây, đúng từng trường của contract). Log chỉ có loại bảng |
| Chờ bao lâu | Hôm nay 12 giây, thời tiết và đồng hồ đo 10, danh sách 15, lời nhắc 60, nhạc 6 (15 khi chủ hỏi). Đếm từ lúc VEGAS đọc xong; lời nhắc đếm từ lúc chủ có mặt (30 giây không chạm chuột phím là vắng); chuột ở trên thì chưa đi |
| Esc | Bảng giữ Esc một lần như thẻ trả lời. Thẻ nhạc tự hiện và vòng hẹn giờ thì không giữ, vì chủ không gọi chúng |
| Lời nhắc | Bảng đã hiện thì không có thông báo Windows. Bảng bị game, thẻ trả lời hay lời nhắc sau đẩy đi thì thông báo hiện thay, ghi "chưa xem" |
| Nút | "Nhắc lại lời nhắc <số> sau 10 phút", "Xong lời nhắc <số>", "Hủy hẹn giờ <số>", đi đường của ô gõ. VEGAS đang bận thì chờ tối đa 30 giây rồi báo |
| Nói | "tắt bảng", "mở thẻ nhạc", "đang phát bài gì" xử lý ngay trên PC; không có nhạc thì câu hỏi vẫn đi tới bộ não |
| Nhạc | `music.py`, hỏi Windows mỗi giây. Bài phải còn đó sau hai lần hỏi mới hiện, nên lướt qua thì không bật thẻ. Bìa: Pillow giải mã rồi vẽ lại JPEG 160 px |

Gói của thẻ nhạc: `winrt-Windows.Media.Control` 4!10.0.28000.3231, giấy phép MIT, tệp cài 14.624 byte, thuần Python, không kéo thêm gói nào ngoài
những gói `winrt` đã có. **Chưa cài**: chờ chủ đồng ý. Vì vậy thẻ nhạc mới chạy với dữ liệu giả; đọc bìa thử được với luồng thật của Windows.

### Chuyển động của quả cầu và cửa sổ (vòng 2)

| Việc | Cách làm |
|---|---|
| Bảng bay ra | Quả cầu thu lại 0,12 giây rồi đẩy bảng ra. `cards.py` gửi `{"orb": "leave"}`, trang nhận bảng khi quả cầu đã thu xong |
| Bảng về | Quả cầu phồng một nhịp 0,28 giây sau khi trang được báo đóng (`{"orb": "home"}`) |
| Bảng mới thay bảng cũ | Trang nhận thẳng bảng mới, không có lệnh đóng ở giữa, nên không có lúc nào trống |
| "Xong", "Nhắc lại" | Trang trả lời ngay trên bảng rồi mới về: quả cầu phồng sau 0,76 và 1,78 giây |
| Thứ tự cửa sổ | Cửa sổ bảng đứng ngay dưới quả cầu: bảng chui ra từ phía sau và về phía sau, không che quả cầu |
| Đổi trạng thái | Hình, màu và độ sáng của sóng đi cùng nhau trong 0,2 đến 0,3 giây; chữ cũ tắt hết rồi chữ mới mới hiện |
| Nền quả cầu | Đặc hoàn toàn ở cả hai nền: chữ của cửa sổ phía sau không lọt qua |
| Lần hiện đầu | Lúc cửa sổ vừa tải xong, mưa dông, nắng, một thẻ nhạc và đồng hồ đo mẫu chạy thử 0,7 giây mỗi cái ở ngoài mọi màn hình, trong suốt. Đã có bảng thật chờ sẵn thì bỏ qua; bảng gọi giữa lúc chạy thử thì chờ mẫu đang chạy xong, khoảng 1 giây. Tiến trình cửa sổ được mở từ lúc VEGAS bắt đầu nghe hay nghĩ |
| Báo trước khi đi | Khi bắt đầu đếm, trang nhận `vega:leaving` `{ms, kept}` và viền sáng cháy dần tới lúc đi. Chuột ở trên bảng, hay VEGAS nói tiếp, thì thôi đếm; chuột rời ra thì đếm lại từ đầu |
| Giữ lại | Bấm vào bảng (không trúng nút) hay vào ghim: bảng đứng yên tới khi bấm lần nữa, ×, Esc, "tắt bảng" hoặc có bảng khác. Thẻ nhạc đã giữ thì bài sau vẫn giữ |
| Tránh chỗ đang làm | Bảng mới tới thì gửi kèm `avoid`: chỗ con trỏ chữ, không có thì chỗ con chuột. Nhiều chương trình (trình duyệt, VS Code) không báo con trỏ chữ cho Windows, lúc đó chỉ tránh được chuột. Khi phải tránh thì cửa sổ cao 980 thay vì 660, để bảng có chỗ đứng cao hơn; đang có vòng hẹn giờ thì giữ 660 cho vòng khỏi nhảy |
| "hiện lại bảng", "bảng vừa nãy" | Trong 10 phút sau khi bảng đi. Chỉ nằm trong bộ nhớ của pc-agent, không ghi đĩa hay log. Không mở lại lời nhắc đã trả lời, và không mở cho giọng lạ |
| Sáng theo lời nói | `parts` của `pc_panel` (v34): mỗi câu VEGAS đọc thì mục của câu đó sáng (`vega:panel-lit`). Bảng không hiện được, hay PC không có quả cầu, thì đọc câu trả lời đầy đủ |
| Hết giờ | Cửa sổ còn đó 7 giây sau khi vòng cuối cùng hết |

### Ảnh chụp và chia sẻ màn hình (B4)

`SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` **làm được** với cửa sổ WebView2 trong suốt này. Đo trên màn hình ẩn: bảng máy tính
(ai xem cũng được) thì `PrintWindow` và ảnh thu nhỏ của Windows đều lấy được hình; bảng hôm nay thì cả hai chỉ được một mảng đen. Vòng hẹn giờ cũng là dữ liệu của chủ,
nên khi vòng đang đứng thì mọi bảng cùng cửa sổ đều bị che khỏi ảnh chụp. Chưa đo: chụp hay chia sẻ cả màn hình thật (người xem không thấy
gì, hay thấy một mảng đen 1000 × 660), vì màn hình ẩn không cho chụp cả màn. Có một dòng nghiệm thu ở mục 9k.

### Số đo (cửa sổ thật trên màn hình ẩn 2560 × 1440, 144 Hz, dữ liệu mẫu)

Trước: vỏ `fb62e67` với trang `c72d01d`. Sau: vỏ vòng 2 với trang `66134f1`. CPU là % của một nhân, 7 giây sau khi bảng hiện, đo trong 10 giây, xen
kẽ trước và sau, mỗi bên hai lượt.

| Lúc | Trước | Sau | Mức đề ra |
|---|---|---|---|
| Có cửa sổ, chưa hiện gì (một lượt) | 0,8 | 0,7 | 1 |
| Chỉ vòng hẹn giờ (một lượt) | 1,7 | 0,8 | 5 |
| Hôm nay, có dải mưa | 15 và 54 | 7 và 12 | 5 |
| Mưa | 27 và 26 | 7 và 8 | 20 |
| Nắng | 28 và 17 | 5 và 20 | 20 |
| Mưa dông | 27 và 29 | 6 và 8 | 20 |
| Đồng hồ đo | 13 và 17 | 8 và 7 | 12 |
| Nhạc | 10 và 13 | 6 và 1 | 5 |
| Lời nhắc | 14 và 20 | 1 và 3 | 5 |
| Danh sách | 8 và 5 | 4 và 1 | 5 |

Vài giây đầu tốn hơn: đo một lượt từ giây 4 đến giây 16 thì bản mới dùng 13 đến 47 %, bản cũ 6 đến 54 %. Máy có việc khác chạy cùng nên các lượt lệch nhau
tới vài lần; đọc bảng như cỡ lớn, đừng đọc từng số lẻ.

| Khung hình dài nhất lúc bay | Trước | Sau |
|---|---|---|
| Nền tối | 49 ms (bảng đầu), 83 ms (lời nhắc), còn lại ≤ 14 | ≤ 14 ở cả hai lượt |
| Nền sáng, tỉ lệ 125 % | chưa đo | ≤ 21 ở cả hai lượt, từ khi đồng hồ đo cũng được chạy thử (trước đó 97 ms, hai lần đo đều vậy) |
| Bộ đệm đồ hoạ trống (máy vừa cập nhật WebView2 hay trình điều khiển) | 396 ms (bảng đầu), 153 (mưa), 160 (nắng), 215 (nhạc) | 208 ms (bảng đầu), 69 (mưa), 188 (nhạc), 396 (mưa thay bảng hôm nay) |

Với đủ phần báo trước, giữ, tránh và sáng theo lời nói (trang `246574e`), bảng đầu tiên lâu nhất 21 ms, các bảng khác ≤ 21. Riêng lần chạy đầu với trang
mới, mưa thay bảng hôm nay khựng 299 ms; các lượt sau 14. CPU của cả cửa sổ, hai lượt:

| Bảng | Giây 4 đến 7 | Giây 10 đến 16 | Khi đã giữ |
|---|---|---|---|
| Hôm nay | 4 và 14 | 4 và 8 | 6 và 7 |
| Mưa | 7 và 24 | 14 và 19 | 6 và 9 |
| Nắng | 20 và 6 | 3 và 3 | 6 và 8 |
| Mưa dông | 6 và 11 | 11 và 7 | 10 và 5 |
| Nhạc | 6 và 7 | 30 và 14 | 19 và 7 |
| Đồng hồ đo | 6 và 14 | 7 và 1 | 10 và 9 |
| Lời nhắc | 6 và 16 | 10 và 5 | 12 và 6 |
| Danh sách | 4 và 5 | 5 và 5 | 0 và 2 |

Cửa sổ mở mà trống: 0,3 %. Thẻ nhạc vượt mức 5 % ở cả hai lượt này, dù trước đó đo được 6 và 1 với trang chưa có viền cháy.

Phần viền sáng cháy. Đo riêng từ giây 6 đến 12 (hai lượt), đang cháy rồi đã giữ: hôm nay 18 và 10, rồi 2 và 2; nhạc 17 và 9, rồi 3 và 15;
danh sách 14 và 11, rồi 1 và 1.

Vì vậy trang `0156ba9` chỉ cho viền cháy trong 5 giây cuối. Đo lại, bảng đứng 20 giây, hai lượt:

| Bảng | Giây 10 đến 14, viền đứng yên | 5 giây cuối, viền cháy | Mức khi đứng yên |
|---|---|---|---|
| Nhạc | 0 và 1 | 6 và 12 | 5 |
| Đồng hồ đo | 6 và 5 | 7 và 11 | 12 |
| Lời nhắc | 5 và 4 | 10 và 13 | 5 |
| Hôm nay, có dải mưa | **14 và 15** | 3 và 6 | 5 |

Khung hình với trang này, một lượt nền tối: ≤ 21 ms, trừ lần đầu của mưa (69) và của mưa thay bảng hôm nay (306).

Trang `d11bdbe` (dải mưa của bảng hôm nay vẽ 15 lần mỗi giây khi đứng yên), ba lượt, giây 10 đến 14: nhạc 2, 4 và 13; hôm nay 5, 9 và 12. Lượt đo sau đó bỏ
đi vì các việc khác chiếm 62 đến 95 % máy. Vậy bảng hôm nay chưa chắc đạt mức 5, cần đo lại lúc máy rảnh. Sóng nhạc vẫn chạy khi bảng đứng yên.

Trình phát bị đóng giữa lúc đang đọc thì `music.py` ghi "not read" một lần, xin Windows một đầu đọc mới ở giây sau, và ghi "read again" khi đọc lại được.

Độ trễ của phần cửa sổ: từ lúc nhận bảng tới khung hình đầu 130 đến 152 ms (12 lần), trong đó 120 ms là quả cầu thu lại. "máy thế nào" đo CPU trong 0,2
giây thay vì 0,5.

Phím tắt đăng ký trên màn hình ẩn cũng chiếm phím đó trên màn hình thật. Bộ thử phải thay `desktop.esc_once` bằng hàm rỗng, không thì Esc của chủ bị nuốt.

- Gõ 633 chữ vào chương trình bên dưới trong lúc bốn bảng hiện, bị bấm và đóng: tới đủ, đúng thứ tự.
- Nút "Nhắc lại sau 10 phút", "Xong", × và nút tắt của từng vòng: bấm được, đúng câu. Tải lại trang: các vòng tự hiện lại.
- Game bắt đầu: cửa sổ ẩn sau 0,5 giây; hết game: vòng quay lại sau 0,1 giây.

![Bảng thật trên một chương trình nền tối và nền sáng](../design/panels-pc.png)
