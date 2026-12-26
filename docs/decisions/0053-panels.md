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
| Nút | "Nhắc lại sau 10 phút", "Xong lời nhắc <số>", "Hủy hẹn giờ <số>", đi đường của ô gõ. VEGAS đang bận thì chờ tối đa 30 giây rồi báo |
| Nói | "tắt bảng", "mở thẻ nhạc", "đang phát bài gì" xử lý ngay trên PC; không có nhạc thì câu hỏi vẫn đi tới bộ não |
| Nhạc | `music.py`, hỏi Windows mỗi giây. Bài phải còn đó sau hai lần hỏi mới hiện, nên lướt qua thì không bật thẻ. Bìa: Pillow giải mã rồi vẽ lại JPEG 160 px |

Gói của thẻ nhạc: `winrt-Windows.Media.Control` 4!10.0.28000.3231, giấy phép MIT, tệp cài 14.624 byte, thuần Python, không kéo thêm gói nào ngoài
những gói `winrt` đã có. **Chưa cài**: chờ chủ đồng ý. Vì vậy thẻ nhạc mới chạy với dữ liệu giả; đọc bìa thử được với luồng thật của Windows.

### Ảnh chụp và chia sẻ màn hình (B4)

`SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` **làm được** với cửa sổ WebView2 trong suốt này. Đo trên màn hình ẩn: bảng máy tính
(ai xem cũng được) thì `PrintWindow` và ảnh thu nhỏ của Windows đều lấy được hình; bảng hôm nay thì cả hai chỉ được một mảng đen. Vòng hẹn giờ cũng là dữ liệu của chủ,
nên khi vòng đang đứng thì mọi bảng cùng cửa sổ đều bị che khỏi ảnh chụp. Chưa đo: chụp hay chia sẻ cả màn hình thật (người xem không thấy
gì, hay thấy một mảng đen 1000 × 660), vì màn hình ẩn không cho chụp cả màn. Có một dòng nghiệm thu ở mục 9k.

### Số đo (cửa sổ thật trên màn hình ẩn, trang của nhóm thiết kế bản `c72d01d`)

| Lúc | CPU, % của một nhân |
|---|---|
| Có cửa sổ, chưa hiện gì | 0,8 |
| Chỉ vòng hẹn giờ | 2,2 |
| Hôm nay | 4,5 |
| Nhạc | 11,5 |
| Đồng hồ đo | 26 |
| Thời tiết (mưa) | 30 |
| Sau khi đóng hết | 0,5 |

- Gõ 633 chữ vào chương trình bên dưới trong lúc bốn bảng hiện, bị bấm và đóng: tới đủ, đúng thứ tự.
- Nút "Nhắc lại sau 10 phút", "Xong", × và nút tắt của từng vòng: bấm được, đúng câu. Tải lại trang: các vòng tự hiện lại.
- Game bắt đầu: cửa sổ ẩn sau 0,5 giây; hết game: vòng quay lại sau 0,1 giây.

![Bảng thật trên một chương trình nền tối và nền sáng](../design/panels-pc.png)
