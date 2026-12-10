# Decision Brief 0037: đợt nghiệm thu, tạm dừng tính năng mới

| | |
|---|---|
| **Ngày** | 2026-12-10 |
| **Trạng thái** | Đề xuất. Chủ dự án đồng ý hướng này trong chat (2026-12-10) và sẽ mua đủ đồ ở phần B cùng thẻ cho A5 (mục 7). Còn chờ câu 2 của mục 6 (journal Pi 3) |
| **Dựa trên** | 0016 (P3.0, T5), 0026 (M17, `docs/acceptance.md`), 0028 mục 2 ("nghiệm thu 0026 trước"), 0013 (backup, dựng lại) |
| **Sửa** | Không sửa quyết định cũ. Thêm một mục diễn tập khôi phục vào `docs/acceptance.md` |
| **Nhánh** | `docs/brief-0037-acceptance-sprint`, từ `main` |

## 1. Vấn đề

Tới 2026-12-10 đã có 36 brief và 91 PR; M0–M27 và P3.1–P3.4 đã merge, CI xanh. Nhưng `docs/acceptance.md` chưa có mục nào
đánh `[x]`, dù cả hai Pi đã chạy (Pi 3 gác Pi 4 và gửi Telegram từ 2026-12-08). Mỗi mốc mới chưa chạy trên máy thật là thêm một
chỗ có thể hỏng mà chưa ai biết, và các mốc sau dựa lên nó.

Pi 3 còn cắm cổng USB của laptop, luôn báo `throttled=0x50000`. Ngày 2026-12-09 nó rớt mạng khoảng 6 giờ, khoảng 20 phút sau khi
Uptime Kuma có thêm 9 monitor, và không còn log để biết vì sao: journal của Pi 3 chỉ ở RAM (T5). 0016 coi P3.0 (nguồn riêng, dây
mạng) là điều kiện trước P3.2 trở đi.

## 2. Quyết định đề xuất

1. **Tạm dừng tính năng mới** cho tới khi xong phần **A** (mục 3). Trong thời gian này chỉ nhận PR sửa lỗi tìm ra khi nghiệm thu,
   và việc nhỏ phục vụ nghiệm thu. Thước đo là số mục `[x]` trong `docs/acceptance.md`, không phải số PR.
2. **Làm phần không cần mua đồ trước**, rồi mới tới phần cần linh kiện, theo thứ tự giá trị dùng hằng ngày (mục 4).
3. **Không làm P3.2 (DNS cả nhà) trên Pi 3 khi chưa xong P3.0**: Pi 3 sập thì cả nhà mất DNS.
4. **Diễn tập khôi phục** một lần (mục 3, A5): backup chạy hằng đêm và có cách dựng lại (`docs/pi-setup.md`), nhưng chưa ai thử.

## 3. Thứ tự

**A. Không cần mua đồ** (có thể làm ngay khi ở nhà, cạnh hai Pi):

| Bước | Mục trong `docs/acceptance.md` | Ghi chú |
|---|---|---|
| A1 | 0. Chuẩn bị (trừ nguồn Pi 3), chạy `acceptance.sh` trên cả hai Pi | Cả hai cần sudo. Ghi kết quả PASS/FAIL vào PR nghiệm thu |
| A2 | 1. Pi 4: bench dưới 50 ms, lệnh cục bộ, Google, khoá PC, Telegram từ 4G | |
| A3 | 2. Pi 3 trạm điều hành, trừ hai dòng chờ B1: dòng đầu (`throttled=0x0`, `eth0` có địa chỉ) và dòng "sau một tuần" `0x0` | Dòng đầu vẫn chạy để thấy service; phần nguồn và dây mạng đánh `[x]` sau B1 |
| A4 | 8a và 9: danh sách, cảnh, quy đổi, giọng mới, mở và phát, tìm kiếm, hẹn giờ, báo thức | Cần PC và Pi 4. Riêng dòng "phát bài Lạc trôi khi kiosk Pi đang chạy" cần màn và loa trên Pi 4: chưa có thì để sau, không chặn phần A |
| A5 | 9a. Diễn tập khôi phục (mục mới) | Cần một thẻ nhớ hay SSD trống. Không có thì làm ngay sau khi có |
| A6 | 8, các dòng chỉ cần thời gian: M18 (sau một ngày), M22 (tối Chủ nhật), M26 (CO₂ nếu đã có cảm biến) | Để chạy song song với A2–A5 |
| A7 | 6. AI cục bộ trên PC (Ollama) | Không bắt buộc cho phần A; làm nếu còn thời gian |

**B. Cần mua đồ** (theo thứ tự đề xuất):

| Bước | Mua | Mở khoá mục |
|---|---|---|
| B1 | Nguồn 5V/2.5A và dây mạng cho Pi 3 (P3.0) | 0 (dòng nguồn), 2 (dòng đầu và dòng một tuần), rồi mới tới 3 (DNS) |
| B2 | Linh kiện mạch hồng ngoại điều hoà (0032 mục 4) | 7a: dùng hằng ngày ở phòng trọ, không khoan |
| B3 | Linh kiện mạch tưới (0025 mục 4) | 7 (phần tưới), 8 (M19 phần Tưới 5 s, M20). Phần Mở khoá của M19 chờ mạch khoá cửa |
| B4 | USB Zigbee và thiết bị Zigbee | 4 |
| B5 | Mic USB và loa cho Pi 3 | 5 |
| — | Khoá vân tay | Để sau: cửa chưa lắp (0033 G8) |

## 4. Sau phần A

Chỉ khi phần A xong mới mở lại việc mới. Các việc nhỏ đã thấy, chưa làm, mỗi việc một brief hoặc PR riêng:

- **Bộ đo từ lệnh thật:** mỗi tuần lấy những câu thật đã đi qua AI mà bộ định tuyến cục bộ (M11) lẽ ra làm được, và những câu bị
  chủ sửa (M25), đưa vào `brain/bench/` và thêm mẫu cho M11. Nhanh hơn, tốn ít ngân sách AI hơn, bench sát cách chủ nói thật.
- **Phiên bản đang chạy trên từng máy:** board ESP đã báo firmware (0036); Pi 4, Pi 3 và pc-agent chưa báo commit hay contract.
  Một dòng trên trang Hệ thống giúp thấy ngay khi hai Pi lệch `main`. Lệch một bản contract vẫn chạy (trường mới là tuỳ chọn,
  0035 R1), nhưng tính năng mới chỉ có khi cả hai cùng cập nhật.
- **Luật YAML cho điều hoà** ("22:30 điều hoà 27 độ", 0032 mục 13), sau khi 7a đạt.
- **README ngắn lại:** chuyển lịch sử từng mốc sang một file riêng, README giữ một trang.

## 5. Không làm trong đợt này

| Việc | Lý do |
|---|---|
| Mốc lớn mới (M28 trở đi) | Mục 2.1 |
| P3.2 trên nguồn laptop | Mục 2.3 |
| Tự động đánh `[x]` từ `acceptance.sh` | Phần lớn mục cần người nói, bấm, nhìn. Đánh tay ngay khi đạt (CLAUDE.md) |

## 6. Chủ dự án cần

1. Duyệt brief, hoặc đổi thứ tự phần B.
2. **Journal của Pi 3:** hiện chỉ ở RAM (T5), nên sập là mất log. Đề xuất ghi lên thẻ có trần: `Storage=persistent`,
   `SystemMaxUse=16M`, `SyncIntervalSec=1m` (T5 cho phép log có xoay vòng và trần). Mất tối đa một phút cuối khi mất điện, đổi lại
   biết Pi 3 sập vì thiếu điện hay vì phần mềm. Hoặc giữ nguyên RAM và chờ B1.
3. Có sẵn thẻ nhớ hay SSD trống để diễn tập khôi phục (A5) không?

## 7. Chủ dự án trả lời (2026-12-10)

Câu 1 và 3: **sẽ mua đủ đồ** của phần B và thẻ cho A5. Câu 2 (journal Pi 3) chưa trả lời: giữ RAM như hiện tại.

Danh sách mua gộp, theo thứ tự phần B. Chi tiết, sơ đồ nối và lý do chọn ở brief gốc; giá là giá tham khảo trong brief gốc, kiểm
lại khi mua. Chỗ ghi "—" là brief gốc chưa có giá.

| Bước | Đồ | Brief gốc | Giá tham khảo |
|---|---|---|---|
| B1 | Nguồn **5V/2.5A** riêng cho Pi 3 (không dùng chung với Pi 4) và một dây mạng | 0016 P3.0 | — |
| B2 | Mạch hồng ngoại điều hoà: ESP32-WROOM-32, 2 LED IR 940 nm (nên TSAL6200), S8050, điện trở 22 Ω / 470 Ω / 10 kΩ, tụ 100 µF, mắt thu VS1838B hoặc TSOP38238, cục sạc 5 V 1 A, board đục lỗ, hộp khoét lỗ | 0032 mục 4 | ~215 000–250 000 đ |
| B3 | Mạch tưới: ESP32-WROOM-32, cảm biến đất **điện dung**, bơm chìm 5 V và ống, MOSFET D4184, diode 1N5819, 10 kΩ, tụ 470 µF, phao mực nước (nên có), nguồn 5 V 2 A, hộp kín nước | 0025 mục 4 | ~300 000 đ |
| B4 | USB Zigbee coordinator (đề xuất SONOFF ZBDongle-P, CC2652P), dây nối USB 0,5–1 m, thiết bị Zigbee (nút bấm, cảm biến cửa) | 0024 mục 9 | — |
| B5 | Mic USB **có công tắc tắt mic**, loa giắc 3,5 mm cho Pi 3 | 0024, 0023 | — |
| A5 | Thẻ microSD hoặc SSD trống, đủ cho Pi OS và các image Docker (32 GB trở lên). Dựng lại là cài mới rồi nạp backup, không chép nguyên thẻ, nên không cần lớn bằng thẻ cũ | 0013, `docs/pi-setup.md` | — |

B2 và B3 dùng chung loại ESP32, điện trở 10 kΩ: mua một lần cho cả hai. Khoá vân tay (0025) chưa mua, cửa chưa lắp.
