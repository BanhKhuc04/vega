# Decision Brief 0026: lộ trình tiếp theo sau 0012

| | |
|---|---|
| **Ngày** | 2026-12-04 |
| **Trạng thái** | Đã duyệt (2026-12-04). Xong: M17, M18 (bảng `readings`, tool `sensor_history`, `GET /api/history`, biểu đồ 24 giờ trong Console), M19 (tab Plant & door của Console: độ ẩm đất, bình, nút tưới, lịch sử cửa từ bảng `device_events`, đăng ký và xoá vân tay; mở khoá vẫn qua Confirm trên màn VEGAS), M20 (`PLANTS_OUTDOOR`, lệnh `hold_h` của contract v14: hoãn tưới tự động 1 giờ, gia hạn mỗi 30 phút khi mưa ≥ 70 % trong 12 giờ tới), M21 (lúc không ai ở nhà: khoá tạm hoặc mở từ bên trong thành tin khẩn `door-alarm-`, kèm ảnh khi `CAMERA_SEES_DOOR=1`; vân tay người nhà vẫn mức thường; "có khách" tắt báo khẩn đến nửa đêm; mặc định chỉ ghi log `[guard]`, `DOOR_ALARM=on` mới gửi, theo rủi ro 2), M22 (tối Chủ nhật 20:00: chi phí AI, tỉ lệ lệnh không cần AI, số lần service đỏ, số lần tưới và mở cửa, gợi ý chưa trả lời; mẫu có sẵn, dưới 600 ký tự, gửi cả khi ở nhà), M23 (ArduinoOTA với `OTA_PASS` trong `secrets.h`, `firmware/flash-ota.sh` build bằng secrets của chủ nhà rồi nạp; không phục vụ khi đang tưới hoặc cửa mở. Khác bản đề xuất: CI không phát hành `.bin`, vì mật khẩu Wi-Fi nằm trong firmware nên file của CI không dùng được). Ba câu hỏi ở mục 8 chưa trả lời, tạm dùng mặc định an toàn: mở khoá từ Console vẫn qua Confirm, cây trong nhà (ngoài trời là cờ cấu hình), ảnh camera là tuỳ chọn |
| **Dựa trên** | 0012 (lộ trình M9–M16), 0016 (hai phần Pi 4 và Pi 3, trần RAM T4, giữ thẻ nhớ T5), 0021 (M2, luật YAML), 0022 (M16, có mặt hay vắng nhà), 0025 (mạch tưới cây và khoá cửa) |
| **Sửa** | Không sửa quyết định cũ. Mỗi mốc dưới đây có brief riêng trước khi làm (R8 của 0012) |
| **Nhánh** | `docs/brief-0026-roadmap`, từ `main` |

## 1. Vấn đề

Ngày 2026-12-04 toàn bộ code của lộ trình 0012 (M2, M11 đến M16), các mốc Pi 3 (P3.1 đến P3.4) và hai mạch ESP32 đã vào `main`.
Tất cả mới qua CI. **Chưa mốc nào chạy trên phần cứng thật**: Pi 3 và Pi 4 đang không ở đây, mạch ESP chưa mua.

Có hai loại việc tiếp theo:

1. **Kiểm trên máy thật** những gì đã viết. Rủi ro lớn nhất bây giờ là code đúng trên CI nhưng sai trên Pi: thiếu RAM, sai quyền,
   sai tên thiết bị.
2. **Tính năng mới** dựa trên những gì đã có: dữ liệu cảm biến, hai mạch ESP, biết chủ có ở nhà không, camera, ntfy.

## 2. Nguyên tắc

- **Nghiệm thu trước, tính năng sau.** Khi Pi về, mốc đầu tiên là chạy hết các tiêu chí "xong khi" đã viết, rồi ghi số đo vào brief.
- **Không thêm việc cho Pi 3** ngoài những gì 0016 đã giao. Tính năng mới chạy trong bộ não trên Pi 4.
- **Dữ liệu ở trong nhà.** Không thêm dịch vụ cloud mới.
- **Mỗi mốc làm được khi chưa có phần cứng**, thử bằng sim (`npm run sim`). Việc cần mua để riêng ở mục 5.

## 3. Đã có, chưa có (kiểm trong code ngày 2026-12-04)

| Việc | Hiện trạng |
|---|---|
| Lưu lịch sử cảm biến | Chưa có. SQLite chỉ lưu lệnh, chi phí AI, nhắc việc, trí nhớ, vị trí, luật. Câu hỏi "hôm qua…" đi tới LLM, và LLM không có số liệu |
| Console cho tưới cây và khoá cửa | Chưa có. Console chỉ có công tắc bật/tắt; tưới và mở cửa chỉ làm được bằng lệnh nói hoặc gõ |
| Tưới theo thời tiết | Chưa có. `weather.ts` đã có khả năng mưa (`rainPct`) |
| Cửa mở lúc vắng nhà | Đã báo điện thoại (sự kiện `door-` của 0025), nhưng chưa kèm ảnh camera và chưa phân biệt người nhà với chuyện bất thường |
| Báo cáo tuần | Chưa có |
| Nạp firmware ESP qua Wi-Fi (OTA) | Chưa có. Mỗi lần sửa firmware phải mở hộp, cắm USB |

## 4. Các mốc

Mốc của bộ não tiếp tục đặt tên M (M17 trở đi), như 0016.

| Mốc | Nội dung | Vì sao | Cần mua | Xong khi |
|---|---|---|---|---|
| **M17 · Ngày nghiệm thu** | `docs/acceptance.md`: danh sách kiểm từng mốc theo thứ tự cài (P3.0 → P3.1 → Pi 4 → P3.2 → P3.3 → P3.4 → M2/M16 → ESP), mỗi dòng có lệnh chạy, kết quả mong đợi, và brief để ghi số đo. Kèm `infra/acceptance.sh` kiểm phần tự động được: service nào đang chạy, RAM Pi 3 so với trần 600 MB, user MQTT nào đăng nhập được, `npm run bench -- --local` trên Pi 4 | Hơn 10 mốc chờ kiểm cùng lúc. Có danh sách sẵn thì ngày Pi về làm một lượt, không sót. Đây cũng là nơi ghi các số còn trống: M11 dưới 50 ms trên Pi 4, RAM Pi 3, WER của M12 | Không | Script chạy được trên Pi thật, in đạt hoặc không đạt cho từng dòng. Mọi brief 0017–0025 có số đo thật |
| **M18 · Lịch sử cảm biến** | Bảng `readings` trong SQLite của bộ não: mỗi cảm biến một dòng mỗi 5 phút (trung bình, nhỏ nhất, lớn nhất), giữ 90 ngày, tự xoá cũ. Tool `sensor_history` (đọc, không phải lệnh vật lý) để trả lời "hôm qua phòng ngủ nóng nhất mấy độ", "tuần này độ ẩm đất thế nào". Console có biểu đồ nhỏ cho từng cảm biến | Có số liệu thì AI mới trả lời đúng câu hỏi về quá khứ, M16 tìm bất thường tốt hơn, và M19, M21 có dữ liệu để dùng | Không | Sim chạy một ngày, hỏi "hôm qua lúc nào nóng nhất" thì đúng với số đã lưu. Dung lượng: 10 cảm biến × 288 dòng/ngày × 90 ngày ≈ 260 nghìn dòng, dưới 20 MB |
| **M19 · Console cho hai mạch ESP** | Thẻ **tưới cây**: độ ẩm đất (kèm biểu đồ của M18), lần tưới cuối, bình cạn, nút tưới N giây. Thẻ **khoá cửa**: khoá hay mở, lịch sử mở cửa (vân tay số mấy, tên ai, hay nút exit), trạng thái khoá tạm, đăng ký và xoá vân tay | Hiện phải nói hoặc gõ đúng câu lệnh. Console đã có đăng nhập và chỉ mở qua Tailscale | Không | Trên sim: bấm tưới thì bơm ảo chạy. Mở cửa từ Console vẫn phải qua bước Confirm như lệnh nói (0025), có ghi log |
| **M20 · Tưới theo thời tiết** | Luật tưới đọc độ ẩm đất và dự báo: cây **ngoài trời** thì bỏ lượt tưới khi khả năng mưa trong 12 giờ tới ≥ 70%. Cây trong nhà không xét mưa. Giới hạn 120 s mỗi ngày của firmware giữ nguyên | Đỡ tưới thừa trước cơn mưa. Dùng luật YAML của M2 và thời tiết đã có, không cần thêm dịch vụ | Không | Sim: đất khô, dự báo mưa 80% thì không tưới và ghi lý do vào log. Hết mưa mà đất vẫn khô thì tưới |
| **M21 · An ninh cửa khi vắng nhà** | Cửa mở hoặc bị khoá tạm (sai vân tay nhiều lần) khi M16 báo **vắng nhà**: gửi ntfy mức khẩn kèm ảnh camera, nếu camera nhìn thấy cửa. Mở bằng vân tay của người nhà thì gửi mức thường, kèm tên. Có cờ tắt cho ngày có khách | Hiện mọi sự kiện cửa lúc vắng nhà đều báo giống nhau. Có ảnh thì biết ngay ai vào | Không, nếu camera hiện có nhìn thấy cửa | Sim: vắng nhà, khoá tạm thì điện thoại nhận tin khẩn có ảnh. Vân tay số 1 mở cửa thì nhận tin thường "Vanh vừa mở cửa" |
| **M22 · Báo cáo tuần** | Tối Chủ nhật, VEGAS gửi một tin ntfy và hiện trên màn: (từ 2026-12-25 mở đầu bằng giờ học và hạn, không còn chi phí AI: brief 0047 D10) chi phí AI trong tuần, tỉ lệ lệnh không tốn AI, số lần mỗi service bị đỏ, số lần tưới và mở cửa, gợi ý luật chưa trả lời. Viết bằng mẫu có sẵn, không gọi AI | Nhìn một lần biết cả tuần nhà chạy thế nào, khỏi mở Console | Không | Sim chạy với dữ liệu giả một tuần thì tin nhắn đúng số và dài dưới 600 ký tự |
| **M23 · Nạp firmware qua Wi-Fi (OTA)** | ArduinoOTA trên hai mạch ESP32, có mật khẩu riêng trong `secrets.h` (không vào repo). Chỉ nạp được từ máy trong mạng nhà hoặc Tailscale. Script `firmware/flash-ota.sh` build từ máy bạn (với `include/secrets.h` của bạn) rồi nạp từ PC; không bao giờ nạp file `.bin` do CI build | Mạch nằm trong hộp kín nước và cạnh cửa. Mở hộp để cắm USB dễ làm hỏng dây | Không | Lần đầu nạp bằng USB, các lần sau nạp qua Wi-Fi được. Sai mật khẩu thì mạch từ chối. Đang tưới hoặc đang mở cửa thì không nhận bản nạp |

**Đề xuất thứ tự:** M17 trước (viết ngay, chạy khi Pi về), rồi M18 (M19, M20, M22 cần dữ liệu của nó), M19, M20, M21, M22. M23 làm
trước ngày nạp firmware lần đầu, để chỉ phải cắm USB một lần.

## 5. Để sau, cần mua thêm

| Ý tưởng | Cần mua | Ghi chú |
|---|---|---|
| Đo điện: biết thiết bị nào tốn điện, tiền điện ước tính mỗi tháng, báo thiết bị quên tắt | Ổ cắm Zigbee có đo điện | Dùng lại M2 và M18, gần như không phải viết thêm phía thiết bị |
| Báo rò nước dưới bồn rửa, máy giặt | Cảm biến rò nước Zigbee | Báo ntfy mức khẩn. Nếu sau này có van điện thì khoá van |
| Mở cửa dự phòng khi vân tay không đọc được (tay ướt, cảm biến hỏng) | Bàn phím số hoặc đầu đọc NFC cho ESP32 | Cần brief an ninh riêng: mã số dễ bị nhìn trộm |

## 6. Không làm

| Việc | Lý do |
|---|---|
| Nhận diện khuôn mặt ở cửa | Dữ liệu khuôn mặt nhạy cảm. Pi 4 đã bận với camera và giọng nói. Ảnh kèm tin nhắn (M21) đủ để biết ai vào |
| Grafana hoặc Prometheus cho biểu đồ | Quá nặng (0016 mục 6). Biểu đồ nhỏ trong Console (M18) đủ dùng |
| Đưa lịch sử cảm biến lên cloud | Trái nguyên tắc dữ liệu ở trong nhà |

## 7. Rủi ro

1. **Ghi đĩa (T5 của 0016):** M18 ghi mỗi 5 phút vào SQLite của bộ não trên Pi 4. Ghi gộp theo lô và có trần dung lượng. Nếu Pi 4
   chạy trên thẻ nhớ thì đo lượng ghi trong M17 trước khi bật.
2. **Tin báo giả (M21):** M16 tính sai có mặt hay vắng nhà thì gửi tin khẩn nhầm. Chạy chế độ chỉ ghi log một tuần rồi mới gửi.
3. **Mở cửa từ Console (M19):** thêm một đường mở cửa. Phải qua cùng bước Confirm và cùng giới hạn của 0025, và có test riêng.
4. **OTA (M23):** bản nạp lỗi có thể làm mạch không khởi động. Giữ lại bản cũ để tự quay về (rollback có sẵn trong ESP32).

## 8. Chủ dự án cần

1. Duyệt brief này, hoặc chọn lại thứ tự ở mục 4.
2. Trả lời ba câu để viết brief của từng mốc:
   - Camera hiện tại có nhìn thấy cửa ra vào không (M21)?
   - Cây sẽ tưới để trong nhà hay ngoài ban công (M20)?
   - Có cho mở cửa từ Console không, hay chỉ xem lịch sử (M19)?
