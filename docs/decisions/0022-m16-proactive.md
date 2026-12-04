# Decision Brief 0022: M16 tự động hoá chủ động (gợi ý luật, có mặt hay vắng nhà, bất thường cảm biến)

| | |
|---|---|
| **Ngày** | 2026-12-04 |
| **Trạng thái** | Đã merge (PR #35, 2026-12-04), chưa chạy trên phần cứng thật. Trước đó: Đang làm. Chủ dự án yêu cầu làm hết lộ trình ngay (0012, 0016) |
| **Dựa trên** | 0012 (M16), 0016 (P3.3: dò điện thoại bằng Bluetooth trên Pi 3), 0021 (luật YAML của M2), 0013 (OwnTracks, `vega/system/presence`), 0014 (đẩy điện thoại khi vắng nhà), 0024 (bộ dò BLE trên Pi 3: `vega/home/ble/state`) |
| **Sửa** | 0012 M16: "vắng nhà thì tự bật M13" nằm ở `brain/src/ear.ts` của M12–M13 (brief 0023), M16 chỉ lo `presence` cho đúng. 0013: `presence` không còn đổi ngay theo OwnTracks mà theo mục 2 dưới đây |
| **Nhánh** | `feat/m16-proactive`, từ `feat/m2-zigbee` (cần luật của M2) |

## 1. Vấn đề

Đến M2, VEGA chỉ làm khi được bảo, hoặc khi chủ tự viết luật. Ba chỗ hụt:

- Chủ lặp lại cùng một lệnh mỗi ngày ("bật đèn" lúc 7 giờ) mà VEGA không nhận ra.
- `presence` chỉ dựa vào OwnTracks và đổi ngay khi điện thoại báo một điểm ra khỏi vòng tròn nhà. GPS nhảy một lần là thành vắng nhà.
  Pi 3 sắp có bộ dò Bluetooth, radar LD2410 và cảm biến chuyển động Zigbee cũng biết có người, nhưng chưa ai gộp lại.
- Cảnh báo cảm biến chỉ có ngưỡng cố định (Pi nóng 80 °C). CO₂ tăng gấp đôi lúc trưa, Pi nóng hơn thường lệ 15 °C vì quạt chết, hay
  một thiết bị vốn luôn online biến mất thì không ai báo.

## 2. Quyết định

| # | Quyết định |
|---|---|
| A1 | **Gợi ý luật** (`brain/src/suggest.ts`): xét lệnh 7 ngày gần nhất trong nhật ký, chỉ lệnh bộ định tuyến cục bộ đã hiểu (`path = local`, không tốn AI). Một câu (so sau khi bỏ dấu, chữ thường) nói trong cùng một khoảng 60 phút của ngày, **ít nhất 4 ngày khác nhau**, là việc lặp lại. Giờ của luật là giữa cụm, làm tròn 5 phút. Khoảng qua nửa đêm vẫn tính |
| A2 | **Chỉ gợi ý câu gồm toàn lệnh bật tắt thiết bị `risk: low`**, chạy lại bộ định tuyến cục bộ để lấy thiết bị. Luật sinh ra đúng định dạng M2, thêm trigger `when: { at: "HH:MM" }` (mỗi ngày một lần lúc đó) |
| A3 | **Tối đa một gợi ý mỗi tuần, một thẻ một lúc**, chỉ từ 9 đến 21 giờ và khi chủ không vắng nhà. Thẻ Alert có Confirm (= **Create**) và Cancel (= **Not now**), sống 10 phút; nói "không bao giờ" / "never" là **Never**. Lệnh khác trong lúc thẻ đang hiện thì thẻ đóng (như thẻ xác nhận của bộ não), coi như Not now |
| A4 | **Không tạo luật nào khi chủ chưa bấm Create.** Never được nhớ trong SQLite (`suggestions`) và câu đó không bao giờ được gợi ý lại. Luật đã tạo nằm trong bảng `rules` của `brain.db` (backup.sh đã sao lưu file này), chạy cùng các luật trong `infra/pi/rules.yaml`. File của chủ không bị bộ não ghi đè |
| A5 | **Có mặt hay vắng nhà** (`brain/src/presence.ts`). **Điện thoại quyết định:** OwnTracks và bộ dò BLE của Pi 3 (thiết bị `home/ble`). **Cảm biến phòng** (radar, chuyển động Zigbee, mọi thiết bị khác có `presence`) chỉ nói được "có người": phòng ngủ trống không có nghĩa nhà trống. Có nhà ngay khi bất kỳ nguồn nào nói có. **Vắng nhà khi mọi điện thoại cùng nói vắng suốt 10 phút** và không phòng nào thấy người. Không có nguồn điện thoại nào thì giữ trạng thái cũ |
| A6 | **Nguồn im lặng quá 10 phút thì không tính** (bộ dò BLE gửi mỗi 30 giây; cảm biến chuyển động im khi hết người). Thiết bị `offline` cũng không tính |
| A7 | **Một kết quả duy nhất** `vega/system/presence` (retained, như M8). Đẩy điện thoại (M10) và nghe âm thanh khi vắng nhà (M13, 0023) đều theo nó |
| A8 | **Bất thường cảm biến** (`brain/src/anomaly.ts`): CO₂, nhiệt độ của từng thiết bị và nhiệt độ Pi so với **mức thường của chính nó**: trung bình trượt theo thời gian (nhớ khoảng 6 giờ) và độ lệch trượt, không dùng ML. Bất thường khi lệch quá 4 lần độ lệch thường **và** quá một khoảng tối thiểu (CO₂ 400 ppm, nhiệt độ 5 °C, Pi 12 °C), sau ít nhất 30 lần đo. Một Alert khi bắt đầu; về lại mức thường rồi mới báo lần sau |
| A9 | **Thiết bị mất kết nối:** thiết bị online ít nhất 90% thời gian (trung bình trượt khoảng một ngày) mà `offline` 10 phút thì báo. Nhiều thiết bị cùng mất (Pi 3 sập kéo theo mọi thiết bị Zigbee) gộp thành **một** Alert |
| A10 | Alert đi qua `assistant.notify` như Alert sức khoẻ: giữ lại khi đang Focus, đẩy điện thoại khi vắng nhà |
| A11 | Một bộ đếm 30 giây trong bộ não chạy: luật `at`, đếm ngược vắng nhà, kiểm thiết bị mất kết nối, gợi ý luật |

## 3. Xong khi

1. Test cho: tìm việc lặp lại (≥ 4 ngày, cùng ngày tính một lần, qua nửa đêm), thẻ gợi ý (một lúc một thẻ, một tuần một lần, không
   gợi ý ban đêm, khi vắng nhà, hay cho thiết bị `high`), Create (luật vào SQLite, chạy ngay, khởi động lại vẫn còn), Not now (đợi một
   tuần), **Never (không bao giờ gợi ý lại)**, lệnh khác đóng thẻ; luật `at` chạy một lần mỗi ngày; có mặt hay vắng nhà (10 phút
   đồng ý, nguồn nào nói có thì có ngay, radar chặn vắng nhà, phòng trống một mình không đổi gì, nguồn im lặng hay offline không
   tính); bất thường (CO₂, Pi, khởi động chưa đủ dữ liệu, một Alert mỗi lần, thiết bị offline gộp, thiết bị vốn hay offline thì im).
2. Test end-to-end trên broker: thẻ gợi ý hiện, `yes` gửi qua `vega/system/command` tạo luật, trả lời trên `command_result`, và lệnh
   đó không tới bộ não hiểu lệnh.
3. `npm test`, `npm run lint`, `npm run check` xanh.

**Chưa thử trên phần cứng thật:** bộ dò BLE của Pi 3 chưa chạy (0024), chưa có radar thật và cảm biến Zigbee thật, OwnTracks đi ra
ngoài thật chưa thử với luật 10 phút. Ngưỡng bất thường chọn bằng tay, cần chỉnh theo số đo một tuần trên Pi. Tiêu chí của 0012
"một luật do VEGA gợi ý chạy đúng một tuần" chỉ đo được khi đã dùng thật.

## 4. Ngoài phạm vi

- Bật/tắt nghe âm thanh khi vắng nhà (0023 làm, theo `vega/system/presence`).
- Gợi ý luật cho lệnh không phải bật tắt thiết bị (thời tiết, lịch), luật theo ngày trong tuần, luật theo cảm biến.
- Xem và xoá luật đã tạo trên màn hay bằng giọng: tạm thời xoá trong SQLite (`DELETE FROM rules WHERE id = …`) rồi khởi động lại.
- Nhận ra ai về nhà (nhiều người).

## 5. Rủi ro

1. **Quên điện thoại ở nhà** thì BLE vẫn thấy, VEGA nghĩ chủ còn ở nhà. Chấp nhận: thà báo nhầm "ở nhà" (bớt đẩy điện thoại) hơn bật
   chế độ vắng nhà khi chủ đang ngủ.
2. **Radar thấy thú cưng** giữ trạng thái ở nhà. Nếu bị, bỏ radar khỏi nguồn "có người" (chỉ cần đổi danh sách nguồn).
3. **Báo bất thường nhầm** khi đổi chỗ đặt cảm biến: trung bình trượt sẽ quen mức mới sau vài giờ.
4. **Câu lặp lại vì bộ định tuyến hiểu sai** cũng có thể được gợi ý. Thẻ ghi rõ bật/tắt thiết bị nào và giờ nào trước khi chủ bấm.

## 6. Chủ dự án cần

1. Sau khi chạy vài ngày, xem log `[anomaly]` và `[presence]` để chỉnh ngưỡng nếu báo nhầm.
2. Khi P3.3 cài xong bộ dò BLE, ghép đôi iPhone theo 0024 rồi thử ra khỏi nhà 10 phút.
