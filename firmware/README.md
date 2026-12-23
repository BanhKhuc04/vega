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
2. `cp firmware/include/secrets.example.h firmware/include/secrets.h` rồi điền Wi-Fi (2.4 GHz), `MQTT_HOST "vega.local"` (tên
   mDNS của Pi 4, không cần IP cố định; xem mục dưới) cho plant và ac, `MQTT_HOST_DOOR` là **IP trần** của Pi cho khoá cửa,
   `PORTAL_PASS_PLANT`, `PORTAL_PASS_DOOR`, `PORTAL_PASS_AC` cho trang cài
   Wi-Fi, và mật khẩu MQTT của từng mạch: `MQTT_PLANT_PASS`, `MQTT_DOOR_PASS`, `MQTT_AC_PASS` trong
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

## Tìm Pi theo tên và trang cài Wi-Fi (brief 0042)

Mạch không cần biết IP của Pi nữa. `MQTT_HOST "vega.local"`: mỗi lần nối lại MQTT, mạch hỏi mDNS địa chỉ hiện tại của Pi
(`avahi-daemon` trên Pi trả lời, `setup.sh` cài nếu thiếu). Đổi router hay đổi IP do DHCP thì không phải nạp lại. Log có
`[net] vega.local is 192.168.0.243`. Không tìm thấy thì mạch dùng địa chỉ lần trước, rồi thử lại. Ghi IP trần vào `MQTT_HOST`
vẫn chạy như cũ. Pi đặt tên khác `vega` (`hostname` trên Pi) thì dùng `<tên>.local`.

**Riêng mạch khoá cửa chỉ dùng IP trần** (`MQTT_HOST_DOOR`, brief 0042 E1), cho tới khi MQTT có TLS. Trên Wi-Fi dùng chung (phòng
trọ), máy nào cũng trả lời mDNS cho `vega.local` được: mạch khoá sẽ gửi mật khẩu MQTT cho broker giả và làm theo lệnh mở cửa của
nó. Ghi tên vào `MQTT_HOST_DOOR` thì build dừng; trang cài Wi-Fi của mạch khoá cũng chỉ nhận IP. Pi đổi IP thì mạch khoá mất kết
nối (cửa vẫn mở bằng vân tay và nút exit): đặt DHCP reservation nếu router cho, không thì vào trang cài Wi-Fi của mạch khoá (tắt
router hơn 60 giây, hoặc mang mạch ra chỗ không có Wi-Fi nhà) để nhập IP mới, hoặc nạp lại.

**Chuyển sang mạng mới (ví dụ phòng trọ), một lần qua USB** cho mỗi mạch đang chạy bản trước 0042:
1. Trong `include/secrets.h`: `WIFI_SSID`, `WIFI_PASS` của mạng mới, `MQTT_HOST "vega.local"`, `MQTT_HOST_DOOR` là IP hiện
   tại của Pi (`hostname -I` trên Pi), và một `PORTAL_PASS_<MẠCH>`
   riêng cho từng mạch (12 tới 63 ký tự, `openssl rand -hex 8`). Để `""` thì mạch không có trang cài Wi-Fi.
   `secrets.h` cũ thiếu ba dòng `PORTAL_PASS_*` thì build báo lỗi, tới khi thêm vào.
2. Trên Pi: `cd ~/vega && git pull && sudo infra/pi/setup.sh` (bật `avahi-daemon`). Từ PC, `ping vega.local` phải trả lời.
3. Cắm USB từng mạch: `pio run -e plant -t upload && pio device monitor` (rồi `door`, `ir`). Log phải có
   `[net] mqtt connected as …`.

**Trang cài Wi-Fi (khi mạng đổi mà không muốn cắm USB):** mạch không vào được Wi-Fi trong 60 giây thì tự mở điểm phát
`VEGAS-plant` (hoặc `VEGAS-door`, `VEGAS-ac`), mật khẩu là `PORTAL_PASS_<MẠCH>`. Dùng điện thoại vào điểm phát đó, mở
`http://192.168.4.1`, nhập tên Wi-Fi, mật khẩu Wi-Fi và MQTT host (thường là `vega.local`; mạch khoá cửa: IP của Pi), bấm **Lưu**. Mạch lưu vào NVS rồi
khởi động lại (không khởi động lại giữa lúc đang tưới hay cửa đang mở). Từ đó mạch dùng giá trị trong NVS trước, rồi mới tới
`secrets.h`. Nạp lại firmware không xoá NVS. Muốn quay về giá trị trong `secrets.h` thì xoá cả flash (`pio run -e plant -t erase`,
mất luôn giao thức remote đã học của mạch `ir`) rồi nạp lại.
- Trang không bao giờ hiện lại mật khẩu Wi-Fi đã lưu. Để trống ô mật khẩu là giữ mật khẩu đang dùng.
- Tên Wi-Fi 1 tới 32 byte, mật khẩu 8 tới 63 ký tự ASCII, host chỉ gồm chữ, số, `.` và `-`. Mạng Wi-Fi không mật khẩu thì
  không nhập được qua trang này (dùng `secrets.h`).
- Trong lúc điểm phát mở và không ai dùng trang, cứ 30 giây mạch thử Wi-Fi đã lưu một lần; vào được thì điểm phát tắt ngay.
- Không ai mở trang trong 5 phút (chỉ nối vào điểm phát mà không mở trang thì không tính) thì điểm phát tắt, mạch thử lại Wi-Fi đã lưu thêm 60 giây (router chỉ khởi động lại thì mạch tự
  vào lại), rồi mở trang lần nữa nếu vẫn chưa được. Trong lúc trang mở, mạch vẫn làm việc của nó: khoá vân tay, nút exit, tưới
  theo lịch đều chạy như khi mất mạng.
- Ai biết `PORTAL_PASS` của một mạch thì trỏ được mạch đó sang broker khác khi Wi-Fi nhà bị phá (brief 0042 mục 5): mỗi mạch một
  mật khẩu riêng, như OTA. Mạch khoá cửa để `""` nếu không cần.

Sau lần nạp USB này, các lần sau dùng `firmware/flash-ota.sh` với `include/secrets.h` của bạn (mục dưới). **Không bao giờ nạp
file `.bin` do CI build**: CI build bằng `secrets.example.h`.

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
