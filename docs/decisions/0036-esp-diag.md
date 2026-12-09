# Decision Brief 0036: board ESP tự báo firmware, sóng Wi-Fi, thời gian chạy

| | |
|---|---|
| **Ngày** | 2026-12-09 |
| **Trạng thái** | Làm sau 0035 (mục "Để sau" đầu tiên). Code, contract, sim và bảng Board ESP xong; board thật cần nạp lại firmware (`firmware/flash-ota.sh`) mới gửi |
| **Dựa trên** | 0025 (board ESP), 0027 (nạp qua mạng), 0035 mục 4 |
| **Sửa** | Contract lên bản 21: thêm topic `vega/<room>/<id>/diag`. ACL Mosquitto: user `device` được ghi `vega/+/+/diag` |

## 1. Vấn đề

Bảng Board ESP trên trang Hệ thống chỉ biết board có online không và lần cuối báo. Khi một board hay rớt mạng (cây ở ban
công xa router) thì không biết vì sóng yếu hay vì board tự khởi động lại, và không biết board đang chạy firmware nào sau
khi nạp qua mạng.

## 2. Cách làm

- **Topic `diag`** (giữ lại, retained), không gộp vào `meta`: `meta` là thông tin cố định, còn sóng và thời gian chạy đổi
  từng phút. Không gộp vào `state` vì `state` là trạng thái thiết bị, mỗi lần đổi đi qua luật, thói quen và lịch sử.
- **Nội dung** `{v, fw, rssi, uptime_s}`: `fw` là commit ngắn của repo lúc build (`firmware/fw_version.py`, ngoài git là
  "dev"), `rssi` dBm (-127…0), `uptime_s` giây từ lúc khởi động (bộ đếm 64 bit, không quay vòng sau 49 ngày như `millis()`).
- **Khi nào**: lúc nối MQTT và mỗi 60 giây. Một board mới khởi động lại thì `uptime_s` nhỏ: nhìn là biết.
- **Bộ não** giữ ba giá trị trong sổ thiết bị, không làm gì thêm (không luật, không cảnh báo); `/api/system` trả kèm board.
- **Trang Hệ thống**: cột Wi-Fi (xanh từ −67 dBm, vàng tới −75, đỏ dưới), Chạy được, Firmware. Board cũ hiện "—".
- **Sim** (`npm run sim`, `npm run vega`): ba board ESP32 gửi `diag` (`fw: "sim"`, ban công −78 dBm để thấy màu đỏ).

## 3. Không làm

- Cảnh báo khi sóng yếu: chưa biết ngưỡng nào là phiền; xem bảng vài tuần đã.
- Lịch sử RSSI theo giờ: chỉ cần khi có cảnh báo.
- Board ESP8266 (relay, cảm biến của template) không chạy firmware trong repo này nên không gửi.

## 4. Kiểm tra

- vitest: contract nhận `diag` đúng và bỏ giá trị ngoài khoảng; sổ thiết bị giữ `diag` mà không đổi trạng thái; sim gửi
  `diag` hợp lệ.
- `pio test -e native` (CI): JSON đúng contract, RSSI bị giữ trong khoảng, bộ đệm nhỏ thì từ chối.
- `pio run` (CI): ba firmware build với cờ `VEGA_FW`.
