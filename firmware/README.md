# firmware/

Firmware cho các mạch ESP32 DevKit (ESP32-WROOM-32) của VEGAS: tưới cây và khoá cửa ở brief `docs/decisions/0025-esp-plant-fingerprint.md`
(lý do chọn bo, danh sách linh kiện, sơ đồ nối dây, fail-safe/fail-secure), điều hoà hồng ngoại ở `docs/decisions/0032-esp-ir-remote.md`.

| Môi trường | Mạch | Topic |
|---|---|---|
| `plant` | Tưới cây: cảm biến độ ẩm đất điện dung, bơm 5 V qua MOSFET, phao báo cạn | `vega/balcony/plant/…` |
| `door` | Khóa cửa vân tay: R503/AS608, chốt điện 12 V qua MOSFET, nút exit, nút đăng ký | `vega/entry/door/…` |
| `ir` | Điều hoà Daikin qua hồng ngoại: 2 LED IR 940 nm qua S8050, mắt thu VS1838B/TSOP38238 | `vega/bedroom/ac/…` |
| `native` | Chỉ test logic (`lib/logic`) trên máy, không cần mạch | |

Payload theo `docs/contract.md`. Logic quyết định (ngưỡng, trần thời gian bơm, khóa tạm, cửa sổ đăng ký) nằm ở
`lib/logic`, C++ thuần; Wi-Fi/MQTT ở `lib/vega`; mỗi mạch một `src/<tên>/main.cpp`. Phòng, chân GPIO, ngưỡng và số hiệu
chỉnh là hằng số ở đầu `main.cpp`.

**Chưa nạp vào mạch thật lần nào**: CI chỉ build và chạy test logic.

## Nạp lần đầu

1. Cài [PlatformIO](https://platformio.org/install/cli) (`pip install platformio`, hoặc extension PlatformIO cho VS Code).
   Lần build đầu tải bộ công cụ ESP32 (vài trăm MB).
2. `cp firmware/include/secrets.example.h firmware/include/secrets.h` rồi điền Wi-Fi (2.4 GHz), địa chỉ Pi 4 (IP đã giữ cố định
   trong router, `docs/pi-setup.md`) và mật khẩu của từng mạch: `MQTT_PLANT_PASS`, `MQTT_DOOR_PASS`, `MQTT_AC_PASS` trong
   `infra/pi/.env`. Mỗi mạch đăng nhập bằng user riêng mang tên id của nó (`plant`, `door`, `ac`), chỉ ghi được topic của
   chính nó. File này không bao giờ vào git.
3. Cập nhật user và ACL trên Pi: `cd ~/vega && git pull && sudo infra/pi/setup.sh` (thêm mật khẩu mới vào `.env`, dựng lại
   `mosquitto/passwd`, khởi động lại mosquitto). Mạch đã nạp bằng user chung `device` cũ phải nạp lại với `secrets.h` mới.
4. Cắm ESP32 bằng USB (driver CP2102 hoặc CH340 nếu Windows không nhận), rồi:
   ```bash
   cd firmware
   pio run -e plant -t upload && pio device monitor   # hoặc -e door
   ```
   Không nạp được: giữ nút **BOOT** trên mạch khi dòng `Connecting…` hiện ra.
5. Log ở 115200 baud phải có `[net] mqtt connected as vega-balcony-plant` (hoặc `vega-entry-door`). Trên PC, `npm run vega`
   với `MQTT_URL` trỏ tới Pi, hoặc xem Console, sẽ thấy thiết bị online.

## Nạp qua Wi-Fi (OTA, M23)

Mạch đã lắp vào hộp thì không cần mở hộp cắm USB nữa.
1. Đặt `OTA_PASS_PLANT`, `OTA_PASS_DOOR`, `OTA_PASS_AC` trong `include/secrets.h`: **mỗi mạch một mật khẩu riêng**, ít nhất
   16 ký tự ngẫu nhiên (`openssl rand -hex 16`), không dùng lại mật khẩu Wi-Fi hay MQTT. Mạch tưới ngoài ban công ai cũng tháo
   được và đọc được flash, nên nó không được mang mật khẩu nạp của khoá cửa. Để `""` thì mạch không nhận nạp qua Wi-Fi; mật khẩu
   ngắn hơn 16 ký tự thì build báo lỗi. `secrets.h` cũ chỉ có một `OTA_PASS` cũng báo lỗi, tới khi tách thành ba.
2. Nạp **lần đầu bằng USB** như trên. Log có `[ota] ready as vega-plant.local:3232` (hoặc `vega-door`).
3. Các lần sau, từ PC trong mạng nhà: `firmware/flash-ota.sh plant` (hoặc `door`; thêm địa chỉ IP nếu `.local` không phân giải được).
   Script build lại bằng `secrets.h` của bạn rồi gửi qua cổng 3232.

Mạch từ chối khi sai mật khẩu, và không nhận bản nạp khi đang tưới hoặc cửa đang mở (script báo hết giờ chờ, thử lại sau một
phút). Trong lúc nạp (khoảng 20 giây) mạch không quét vân tay; khoá vẫn đóng, bơm vẫn tắt. Cổng 3232 chỉ mở trong mạng nhà:
không chuyển tiếp cổng ra Internet. Từ xa thì qua Tailscale tới một máy trong nhà rồi chạy script từ đó.
Không nạp file `.bin` do CI build: file đó dùng `secrets.example.h`, mạch sẽ mất Wi-Fi và phải cắm USB lại.

Tự quay về bản cũ (brief 0027 R1): sau khi nạp qua Wi-Fi, log có `[ota] running app0 (hoặc app1), new: ...`. Bản mới chỉ được giữ khi đã
vào MQTT liền 2 phút (`[ota] new firmware kept`). Không vào được trong 10 phút, hoặc bản mới treo rồi khởi động lại, thì mạch
tự về bản trước. Việc này cần bootloader có hỗ trợ rollback. Bootloader dựng sẵn của Arduino chưa chắc đã có: nếu log không bao
giờ hiện chữ `new:`, nghĩa là bootloader không hỗ trợ. Khi đó bản lỗi vẫn phải cắm USB để nạp lại.

Thử trên bàn không cần Pi: `npm run broker` trên PC, `MQTT_HOST` là IP của PC, mật khẩu của mạch là `""` (không đăng nhập).

## Hiệu chỉnh cảm biến độ ẩm (bắt buộc)

Mỗi 2 giây log in `[plant] soil raw 2710 = 5 %`.
1. Cảm biến khô, để ngoài không khí: ghi số `raw` (thường 2600–3000) vào `SOIL_DRY_RAW`.
2. Nhúng cảm biến vào cốc nước tới vạch giới hạn trên mạch (không nhúng phần linh kiện): ghi số `raw` (thường 1100–1500)
   vào `SOIL_WET_RAW`.
3. Nạp lại. Cắm vào chậu, tưới đẫm, xem số %: đất vừa tưới khoảng 70–90 %. Ngưỡng tưới mặc định là dưới 35 %. Chậu để ngoài trời: thêm `PLANTS_OUTDOOR=<room>/<id>` vào `infra/pi/brain.env`, bộ não sẽ hoãn tưới tự động khi dự báo mưa ≥ 70 % trong 12 giờ tới (M20, lệnh `hold_h` của contract v14). Cần nạp lại firmware bản có `hold_h`.

Số `raw` sát 0 hoặc trên 4000 là dây lỏng: mạch không báo độ ẩm và không tự tưới.

## Đăng ký vân tay

1. Nói với VEGAS "thêm vân tay số 1" (hoặc gửi `{"v":1,"enroll":1}` tới `vega/entry/door/set` bằng user `brain`).
2. Trong 30 giây, bấm **nút đăng ký** trong hộp mạch.
3. Đặt ngón tay, nhấc lên, đặt lại lần nữa. Log: `[door] enrol #1 done`; VEGAS báo "Đã thêm vân tay số 1".
4. Đặt tên trong `infra/pi/brain.env`: `FINGER_NAMES=1:Vanh,2:Mẹ`, rồi khởi động lại brain.

Xoá: "xoá vân tay số 1" rồi bấm nút đăng ký. Số vân tay từ 1 tới 127.

## Học remote điều hoà (`ir`)

Nối dây và chỗ đặt: brief 0032 mục 5. Mạch nhìn thẳng ô nhận IR của dàn lạnh (góc phải mặt trước), trên kệ hay bàn.
1. Nạp `pio run -e ir -t upload`. Log: `[ac] protocol not learned: say "học remote điều hoà"`.
2. Nói "học remote điều hoà" (hoặc gửi `{"v":1,"learn":"protocol"}` tới `vega/bedroom/ac/set` bằng user `brain`). Đèn xanh trên bo nháy.
3. Trong 15 giây, chĩa remote Daikin vào mắt thu, bấm một nút bất kỳ. VEGAS nói "Đã nhận remote điều hoà (DAIKIN…)".
   Giao thức nằm trong NVS: nạp lại firmware không mất, chỉ mất khi xoá cả flash.
4. Thử "bật điều hoà 26 độ". Log `[ac] sent on cool 26 C fan auto (DAIKIN…)`.

`noise`: lại gần hơn, tránh đèn compact, bấm lại. `unknown`: remote không phải loại Daikin thư viện điều khiển được; ghi mã remote
(`ARC…`, mặt sau hoặc trong nắp pin) vào brief 0032. Dùng remote thật bình thường: mạch nghe thấy thì cập nhật trạng thái theo.

## Kiểm tra trước khi lắp lên cửa

| Kiểm | Cách |
|---|---|
| Khóa không nhả lúc cắm điện, lúc bấm reset | Quan sát chốt khi cắm nguồn và bấm EN nhiều lần |
| Vân tay đúng mở 5 s rồi tự khóa | Log `[net] event {"v":1,…"event":"unlock","by":"finger","finger":1}` |
| 5 lần ngón lạ thì khóa tạm 60 s | Đèn đỏ, log `"event":"lockout"`, VEGAS báo |
| Nút exit mở cả khi đang khóa tạm | |
| Rút Wi-Fi: vân tay và nút exit vẫn mở | |
| Chìa cơ vẫn mở cửa từ ngoài, tay nắm trong vẫn mở khi rút điện | Bắt buộc trước khi dùng thật (brief mục 6) |
