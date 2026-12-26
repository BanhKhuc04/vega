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
- Trang → pc-agent: `vegaDesk.panel(act)`, `act` một trong `close snooze done timer_stop prev play_pause next`; chỗ nhận chuột vẫn
  báo bằng `vegaDesk.solid(rects)`.

## 4. Chia tệp (không ai sửa tệp của người khác)

| Người | Tệp |
|---|---|
| vegas-lead | `pc-agent/` trừ `overlay.py`: nhận `pc_panel`, cửa sổ, nút, nhạc |
| design-lead | `dashboard/src/desk/`: hình và chuyển động của mọi bảng, phim demo |
| product-lead | `brain/src/panels.ts` mới và chỗ gọi nó: dữ liệu P1–P5, câu lệnh |
| voice-ai-lead | `brain/src/` phần màn hình (dịch, soi), `pc-agent/overlay.py` |
