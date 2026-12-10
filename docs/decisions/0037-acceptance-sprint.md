# Decision Brief 0037: đợt nghiệm thu, tạm dừng tính năng mới

| | |
|---|---|
| **Ngày** | 2026-12-10 |
| **Trạng thái** | Đề xuất. Chủ dự án đồng ý hướng này trong chat (2026-12-10); chờ trả lời mục 6 |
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
| A3 | 2. Pi 3 trạm điều hành (trừ dòng "sau một tuần" `0x0`, chờ B1) | |
| A4 | 8a và 9: danh sách, cảnh, quy đổi, giọng mới, mở và phát, tìm kiếm, hẹn giờ, báo thức | Chỉ cần PC và Pi 4 |
| A5 | 9a. Diễn tập khôi phục (mục mới) | Cần một thẻ nhớ hay SSD trống. Không có thì làm ngay sau khi có |
| A6 | 8, các dòng chỉ cần thời gian: M18 (sau một ngày), M22 (tối Chủ nhật), M26 (CO₂ nếu đã có cảm biến) | Để chạy song song với A2–A5 |
| A7 | 6. AI cục bộ trên PC (Ollama) | Không bắt buộc cho phần A; làm nếu còn thời gian |

**B. Cần mua đồ** (theo thứ tự đề xuất):

| Bước | Mua | Mở khoá mục |
|---|---|---|
| B1 | Nguồn 5V/2.5A và dây mạng cho Pi 3 (P3.0) | 0, 2 (dòng một tuần), rồi mới tới 3 (DNS) |
| B2 | Linh kiện mạch hồng ngoại điều hoà (0032 mục 4) | 7a: dùng hằng ngày ở phòng trọ, không khoan |
| B3 | Linh kiện mạch tưới (0025 mục 4) | 7 (phần tưới), 8 (M19, M20) |
| B4 | USB Zigbee và thiết bị Zigbee | 4 |
| B5 | Mic USB và loa cho Pi 3 | 5 |
| — | Khoá vân tay | Để sau: cửa chưa lắp (0033 G8) |

## 4. Sau phần A

Chỉ khi phần A xong mới mở lại việc mới. Các việc nhỏ đã thấy, chưa làm, mỗi việc một brief hoặc PR riêng:

- **Bộ đo từ lệnh thật:** mỗi tuần lấy những câu thật đã đi qua AI mà bộ định tuyến cục bộ (M11) lẽ ra làm được, và những câu bị
  chủ sửa (M25), đưa vào `brain/bench/` và thêm mẫu cho M11. Nhanh hơn, tốn ít ngân sách AI hơn, bench sát cách chủ nói thật.
- **Phiên bản đang chạy trên từng máy:** board ESP đã báo firmware (0036); Pi 4, Pi 3 và pc-agent chưa báo commit hay contract.
  Một dòng trên trang Hệ thống giúp thấy ngay khi hai Pi lệch `main` (contract v21 cần cả hai cùng bản).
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
