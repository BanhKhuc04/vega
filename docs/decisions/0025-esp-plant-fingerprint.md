# Decision Brief 0025: Hai mạch ESP32: tưới cây tự động và khóa cửa vân tay

| | |
|---|---|
| **Ngày** | 2026-11-28 |
| **Trạng thái** | Đã merge (PR #31, 2026-12-04), chưa chạy trên phần cứng thật. Trước đó: Đã duyệt (2026-11-28). Chủ dự án chọn: vân tay khớp thì **mở cửa và báo VEGAS** |
| **Dựa trên** | 0004 (bộ não, cảnh `alert` có Confirm), 0012 (lộ trình M9–M16; hai mạch này nằm ngoài lộ trình), 0013 (điện thoại, `vega/system/presence`), 0014 (ntfy trên Pi 3) |
| **Sửa** | `docs/contract.md` lên bản 10 (thêm trường, không phá cũ). ACL Mosquitto: user `device` được ghi `vega/+/+/event` |
| **Nhánh** | `feat/esp-plant-door`, từ `main` |

## 1. Vấn đề

`firmware/` mới chỉ có README giữ chỗ. Chủ dự án muốn hai thiết bị thật cho nhà:

1. **Tưới cây**: cây ở ban công chết khô khi đi vắng vài ngày. Phải tự tưới khi đất khô, kể cả khi Pi tắt.
2. **Khóa cửa vân tay**: vào nhà không cần chìa, biết ai vừa vào. Đây là thiết bị **rủi ro cao**: sai một chỗ là người lạ vào
   được nhà, hoặc chủ bị nhốt ngoài.

Chưa có bo mạch nào. Chưa Pi nào truy cập được lúc viết brief, nên mọi thứ được phát triển và kiểm bằng test (logic chạy
trên máy, sim, CI build firmware) và **chưa thử trên phần cứng thật** (mục 9).

## 2. Chọn bo mạch: ESP32 DevKit (ESP32-WROOM-32) cho cả hai

| | ESP32 DevKit V1 (WROOM-32) | ESP32-S3 DevKit |
|---|---|---|
| Giá (tham khảo) | ~100 000 đ | ~180 000–250 000 đ |
| UART phần cứng rảnh cho cảm biến vân tay | UART2 (GPIO16/17) | Có |
| ADC dùng được khi bật Wi-Fi | ADC1 (GPIO32–39) | ADC1 |
| Cần gì thêm của S3 | Không: không camera, không USB thiết bị, không AI trên chip | |

Không có lý do cứng nào để dùng S3: hai mạch chỉ đọc một cảm biến, bật một MOSFET và nói MQTT. Chọn **ESP32 DevKit V1 với
module ESP32-WROOM-32** (không lấy bản **WROVER**: WROVER dùng GPIO16/17 cho PSRAM, trùng chân cảm biến vân tay). Hợp
đồng thêm `kind: "esp32"` (mục 7).

## 3. Quyết định

| # | Quyết định |
|---|---|
| E1 | **PlatformIO + Arduino**, một dự án `firmware/` có hai môi trường `plant` và `door` (bo `esp32dev`), thư viện PubSubClient, ArduinoJson 7, Adafruit Fingerprint. Payload viết đúng `docs/contract.md`: `{"v":1,…}`, topic `vega/<room>/<id>/{meta,state,availability,set,event}`, `availability` là Last Will |
| E2 | **Logic quyết định là C++ thuần** (`firmware/lib/logic`): ngưỡng, trần thời gian bơm, khoảng nghỉ, đếm quét sai, khóa tạm, cửa sổ đăng ký vân tay. Không dùng hàm Arduino nào trong đó, nên chạy được bằng `pio test -e native` trên máy và trên CI |
| E3 | **Mật khẩu Wi-Fi/MQTT nằm trong `firmware/include/secrets.h`**, bị git bỏ qua; kho chỉ có `secrets.example.h`. CI copy file mẫu để build |
| E4 | **Mạch tự làm việc của nó khi mất mạng:** tưới tự động chạy trên ESP; vân tay khớp thì mở khóa ngay trên ESP. MQTT chỉ để báo cáo và nhận lệnh. Mất MQTT thì thử nối lại thưa dần (5 s, gấp đôi tới 60 s) để vòng lặp không bị treo lâu |
| E5 | **Tưới cây:** đất dưới **35 %** thì tưới **8 s**; mỗi lần bơm tối đa **30 s** dù ai yêu cầu; tự động cách nhau ít nhất **30 phút** (tính từ lúc bơm dừng, và **từ lúc khởi động**, để mạch khởi động lại liên tục vì sụt áp không bơm liên tục); tổng thời gian bơm tối đa **120 s mỗi 24 giờ**; bình cạn thì không bơm và dừng ngay nếu đang bơm; số đọc ADC sát 0 hoặc 4095 (dây lỏng, chạm) thì coi như không có số đọc, không tự tưới |
| E6 | **VEGAS tưới theo lệnh** `set` `{"v":1,"water_s":N}`, N = 1–30 giây, `0` = dừng. ESP vẫn áp trần E5 (bình cạn, trần ngày) nên lệnh sai hay lặp cũng không làm ngập chậu. Tưới là rủi ro thấp: không cần xác nhận |
| E7 | **Khóa cửa vân tay:** khớp thì mở **5 s** rồi tự khóa; quét sai **5 lần liền** thì **khóa tạm 60 s** (bỏ qua mọi ngón tay, đèn cảm biến nháy đỏ) và gửi sự kiện `lockout`. Ảnh mờ, ngón đặt lệch không tính là quét sai. Phải nhấc ngón lên mới quét lần sau, để giữ ngón lâu không bị đếm thành 5 lần sai. Khớp đúng thì đếm lại từ đầu |
| E8 | **Nút exit bên trong luôn mở**, kể cả lúc khóa tạm. Đường ra không phụ thuộc vào cảm biến hay mạng |
| E9 | **Đăng ký và xóa vân tay cần cả lệnh MQTT lẫn nút bấm thật:** `{"v":1,"enroll":N}` hoặc `{"v":1,"delete":N}` (N = 1–127) chỉ *chờ* 30 s; phải bấm **nút đăng ký trong hộp mạch (bên trong nhà)** thì mới làm. Ai lấy được mật khẩu MQTT cũng không tự thêm vân tay của mình được. Bộ não chỉ gửi lệnh này khi chủ nói trực tiếp "thêm vân tay số 3" / "xoá vân tay số 3" (bộ định tuyến cục bộ); lệnh không bao giờ được đưa cho AI, nên nội dung bên ngoài (mail, web, log) không thể kích hoạt |
| E10 | **Mở cửa từ xa đi qua Confirm của bộ não**: lệnh "mở cửa" luôn hiện cảnh `alert` có `confirm: true` và chỉ chạy khi chủ bấm Confirm hoặc trả lời "yes", **không phụ thuộc** `risk` mà thiết bị tự khai. Lệnh chỉ chạy cục bộ, không đưa cho AI. Chỉ user MQTT `brain` ghi được `vega/+/+/set` (ACL có sẵn), nên dashboard hay một ESP khác không tự mở được |
| E11 | **Báo VEGAS:** ESP gửi sự kiện (topic mới `vega/<room>/<id>/event`, không retained, có `ts` khi đã có giờ NTP; mất mạng thì giữ tối đa 8 sự kiện và gửi khi nối lại). Bộ não đọc to "Cửa chính mở bằng vân tay: Mẹ" (tên lấy từ `FINGER_NAMES` trong `brain.env`, không nằm trong kho), báo `lockout` và "bình nước cạn" bằng cảnh `alert`. Khi chủ vắng nhà, các báo cáo này đi tới điện thoại qua ntfy (0014) |
| E12 | **Cửa và bơm không phải "công tắc"** (`on`): chúng báo `locked`, `watering` chứ không báo `on`. Như vậy cảnh "đi ngủ", lệnh "tắt hết" và luật tự động sau này (M16) không bao giờ chạm vào khóa cửa hay bơm |
| E13 | **Sim:** `npm run sim` thêm hai thiết bị ảo `balcony/plant` (đất khô dần, tự tưới) và `entry/door`, để thử với `npm run vega` mà không cần mạch. Các test dùng sim vẫn thấy 6 thiết bị như cũ |

## 4. Danh sách linh kiện (giá tham khảo tháng 11/2026, kiểm lại khi mua)

### Tưới cây

| Linh kiện | SL | Ghi chú | Giá |
|---|---|---|---|
| ESP32 DevKit V1, module **ESP32-WROOM-32**, 30 hoặc 38 chân | 1 | Chip USB CP2102 hoặc CH340 đều được | ~100 000 đ |
| Cảm biến độ ẩm đất **điện dung** (capacitive soil moisture sensor v2.0) | 1 | Không mua loại hai que kim loại: bị ăn mòn sau vài tuần | ~25 000 đ |
| Bơm chìm mini 5 V (3–6 V, ~120 L/giờ) + 1–2 m ống silicon 5×8 mm | 1 | Thả trong bình/xô nước | ~30 000 đ |
| Module MOSFET **D4184** (hoặc AO3400) | 1 | Kích được bằng 3.3 V. Module relay 5 V thường không đóng chắc với 3.3 V | ~20 000 đ |
| Diode **1N5819** (hoặc 1N4007) | 1 | Song song với bơm, chặn xung ngược của motor | ~1 000 đ |
| Điện trở 10 kΩ | 1 | GPIO26 xuống GND: bơm chắc chắn tắt lúc khởi động | ~500 đ |
| Tụ hóa 470 µF 10 V | 1 | Cạnh bơm, đỡ sụt áp lúc bơm khởi động | ~2 000 đ |
| Phao báo mực nước dạng đứng (float switch, 2 dây) | 1 | **Tùy chọn**, nên có: không có thì bơm có thể chạy khô | ~20 000 đ |
| Nguồn 5 V 2 A (adapter hoặc cục sạc USB tốt) | 1 | Nuôi cả ESP32 và bơm | ~50 000 đ |
| Hộp nhựa kín nước, dây, domino | | | ~50 000 đ |

### Khóa cửa vân tay

| Linh kiện | SL | Ghi chú | Giá |
|---|---|---|---|
| ESP32 DevKit V1, module **ESP32-WROOM-32** | 1 | | ~100 000 đ |
| Cảm biến vân tay **R503** (tròn, có vòng LED, 3.3 V) | 1 | Cùng giao thức AS608/R307. Điện dung, chịu nước tốt hơn AS608 quang học. AS608 (3.3 V) cũng được; R307 cần nguồn 5 V | ~250 000–350 000 đ |
| Khóa: **thử nghiệm**: khóa chốt điện 12 V kiểu solenoid (LY-03) | 1 | Rẻ, để thử trên bàn hoặc cửa tủ | ~100 000 đ |
| Khóa: **cửa thật**: chốt điện (electric strike) 12 V loại **fail-secure** (mất điện vẫn khóa) | 1 | Lắp vào khung cửa, cạnh ổ khóa cơ hiện có (mục 6) | ~300 000–500 000 đ |
| Module MOSFET **D4184** | 1 | Như mạch tưới | ~20 000 đ |
| Diode **1N5819** (hoặc 1N4007) | 1 | Song song với cuộn khóa | ~1 000 đ |
| Điện trở 10 kΩ | 1 | GPIO26 xuống GND: khóa không nhả lúc ESP khởi động | ~500 đ |
| Nút **exit** (nút nhấn mở cửa, loại thường hở NO) | 1 | Gắn bên trong, cạnh cửa | ~40 000 đ |
| Nút nhấn nhỏ 6×6 mm | 1 | Nút đăng ký vân tay, trong hộp mạch | ~1 000 đ |
| Nguồn 12 V 2 A | 1 | | ~80 000 đ |
| Mạch hạ áp 12 V → 5 V (mini buck MP1584 hoặc LM2596) | 1 | Chỉnh ra đúng 5.0 V **trước khi** nối ESP32 | ~20 000 đ |
| Dây 6 lõi (cảm biến ra ngoài cửa), hộp mạch | | | ~60 000 đ |

## 5. Nối dây (số GPIO của ESP32 DevKit)

### Tưới cây

| Cảm biến độ ẩm đất | ESP32 |
|---|---|
| VCC | 3V3 |
| GND | GND |
| AOUT | GPIO34 (ADC1; ADC2 không dùng được khi bật Wi-Fi) |

| Module MOSFET D4184 | Nối với |
|---|---|
| VIN+ / VIN− | +5 V / GND của nguồn |
| OUT+ / OUT− | Bơm + / bơm − |
| TRIG (PWM) | GPIO26 (thêm 10 kΩ từ GPIO26 xuống GND) |
| GND tín hiệu | GND của ESP32 |

| Linh kiện khác | Nối |
|---|---|
| Diode 1N5819 | Song song với bơm: đầu có vạch về bơm +, đầu kia về bơm − |
| Tụ 470 µF | Song song với bơm, chân dài (+) về bơm + |
| Phao (2 dây) | Một dây vào GPIO27, dây kia vào GND. Lắp sao cho **có nước thì phao nổi và tiếp điểm đóng**. Ngược lại thì lật phao trên thân. Dây đứt đọc là "cạn" nên bơm không chạy khô |
| Nguồn 5 V | +5 V vào chân 5V/VIN của ESP32 và VIN+ của D4184; GND chung |

Không lắp phao: đặt `HAS_TANK_SWITCH = false` trong `firmware/src/plant/main.cpp`.

### Khóa cửa vân tay

| Cảm biến R503 | ESP32 |
|---|---|
| VCC (đỏ) | 3V3 |
| GND (đen) | GND |
| TX (vàng) | GPIO16 (RX2) |
| RX (xanh lá) | GPIO17 (TX2) |
| WAKEUP, 3.3VT | Không nối |

Màu dây khác nhau giữa các lô hàng: kiểm theo tờ thông số đi kèm. AS608 nối giống hệt (V+, TX, RX, GND).

| Module MOSFET D4184 | Nối với |
|---|---|
| VIN+ / VIN− | +12 V / GND của nguồn |
| OUT+ / OUT− | Khóa + / khóa − |
| TRIG (PWM) | GPIO26 (thêm 10 kΩ từ GPIO26 xuống GND) |
| GND tín hiệu | GND của ESP32 |

| Linh kiện khác | Nối |
|---|---|
| Diode 1N5819 | Song song với cuộn khóa: đầu có vạch về khóa +, đầu kia về khóa − |
| Nút exit (NO) | GPIO25 và GND |
| Nút đăng ký | GPIO33 và GND |
| Mạch hạ áp | IN: +12 V, GND. OUT (5.0 V): chân 5V/VIN của ESP32. GND chung với nguồn 12 V |

Không cần điện trở cho hai nút: firmware bật điện trở kéo lên trong ESP32.

## 6. Fail-safe hay fail-secure, và chìa khóa cơ

| | Fail-secure (mất điện = khóa) | Fail-safe (mất điện = mở) |
|---|---|---|
| Ví dụ | Chốt điện fail-secure, khóa chốt solenoid | Khóa từ (maglock) |
| Mất điện, ESP treo, dây đứt | Cửa vẫn khóa từ ngoài | Cửa mở cho bất kỳ ai |
| Thoát hiểm từ trong | Tay nắm cơ bên trong vẫn mở (chốt điện chỉ giữ lưỡi gà phía khung) | Mở vì mất điện |
| Điện | Chỉ tốn điện lúc mở (5 s) | Tốn điện liên tục (~0.5 A), cần nguồn dự phòng |

**Quyết định: fail-secure, và giữ nguyên ổ khóa cơ có chìa.**

- Chốt điện lắp **thêm** vào khung, không thay ổ khóa cơ. Bên trong luôn mở được bằng tay nắm (thoát hiểm không cần điện,
  không cần ESP). Bên ngoài luôn mở được bằng chìa.
- **Chìa cơ là đường vào dự phòng** khi mất điện, ESP hỏng, cảm biến hỏng, đang khóa tạm vì quét sai, hay chưa đăng ký vân
  tay. Mang chìa theo người; không giấu chìa cạnh cửa.
- Không dùng khóa từ làm khóa duy nhất của cửa chính.
- Khóa solenoid (LY-03) chỉ chịu được điện trong thời gian ngắn: firmware chỉ cấp 5 s mỗi lần mở.
- Lúc ESP khởi động, GPIO26 bị kéo xuống GND (điện trở 10 kΩ) nên MOSFET tắt và khóa không nhả.

## 7. Hợp đồng, bản 10 (thêm, không phá)

| Thay đổi | Chi tiết |
|---|---|
| `meta.kind` | Thêm `esp32` (ESP32 thường, không phải S3) |
| `state` | Thêm `soil_pct` (0–100), `watering`, `tank_empty`, `locked`, `lockout` (boolean) |
| `set` của mạch tưới | `{"v":1,"water_s":N}`, N nguyên 0–30 (0 = dừng) |
| `set` của khóa cửa | Một hành động mỗi tin: `{"v":1,"unlock":true}`, `{"v":1,"enroll":N}`, `{"v":1,"delete":N}`, N = 1–127 |
| Topic mới `vega/<room>/<id>/event` | Thiết bị → bộ não, không retained: `{"v":1,"ts":"…","event":"unlock","by":"finger","finger":3}`. `event` ∈ `unlock` (`by` ∈ `finger \| button \| remote`), `lockout` (`tries`), `enrolled`, `enroll_failed`, `deleted` (`finger`), `tank_empty` |

`relaySet` (`{"v":1,"on":…}`) giữ nguyên cho relay. ACL: user `device` được ghi thêm `vega/+/+/event`.

## 8. Bộ não

| Chủ nói | Bộ não làm | Đường đi |
|---|---|---|
| "tưới cây", "tưới cây 15 giây", "water the plant" | `water_plant`: gửi `water_s` (mặc định 8 s), trả lời số giây | Cục bộ hoặc AI; chỉ lệnh trực tiếp của chủ |
| "độ ẩm đất", "cây có cần tưới không", "đất khô chưa" | `plant_status`: độ ẩm, đang tưới, bình cạn | Cục bộ hoặc AI |
| "cửa khóa chưa", "ai vừa mở cửa" | `door_status`: khóa hay mở, khóa tạm, lần mở gần nhất (ai, lúc nào) | **Chỉ cục bộ**: ai ra vào nhà không gửi cho AI, không vào lịch sử hội thoại |
| "mở cửa" | `unlock_door`: luôn hỏi Confirm (E10) | **Chỉ cục bộ** |
| "thêm vân tay số 3", "xoá vân tay số 3" | `finger`: gửi `enroll`/`delete`, nhắc bấm nút trong 30 s (E9) | **Chỉ cục bộ** |

`FINGER_NAMES=1:Vanh,2:Mẹ` trong `brain.env` đặt tên cho số vân tay. Không có tên thì nói "vân tay số 3".

Dashboard không có màn mới: hai mạch hiện trong "Device mesh" như mọi thiết bị khác; sự kiện hiện qua chat và cảnh `alert`.

## 9. Chưa thử trên phần cứng (cần chủ dự án làm lần đầu)

- Toàn bộ firmware chỉ được **build** trên CI và logic được **test trên máy**. Chưa nạp vào ESP32 thật lần nào.
- Số hiệu chỉnh độ ẩm (`SOIL_DRY_RAW`, `SOIL_WET_RAW`) là giá trị thường gặp; mỗi cảm biến một khác, phải đo lại
  (`firmware/README.md`, mục Hiệu chỉnh).
- Bơm khởi động có làm ESP32 sụt áp và khởi động lại không (nếu có: tụ to hơn, nguồn tốt hơn, dây ngắn hơn).
- Cảm biến R503/AS608 thật: tốc độ 57600, `verifyPassword`, lệnh đèn LED (AS608 không có đèn vòng, lệnh bị bỏ qua).
- Lực giữ và dòng của chốt điện thật với nguồn 12 V 2 A.
- Nối lại MQTT khi Pi tắt: lúc Wi-Fi còn mà broker mất, mỗi lần thử nối có thể làm vòng lặp đứng tới ~3 s (thưa dần tới 60 s
  một lần). Vân tay và nút exit chậm theo trong lúc đó.

## 10. Ngoài phạm vi (việc sau)

- User MQTT và ACL riêng cho từng thiết bị (đã hẹn ở M2): hiện mọi ESP dùng chung user `device`, nên một ESP bị chiếm có thể
  giả trạng thái hay sự kiện của khóa cửa (giả lời báo, **không** mở được cửa: chỉ `brain` ghi được `set`).
- Công tắc từ báo cửa đang mở/đóng, nạp firmware qua Wi-Fi (OTA), TLS cho MQTT, pin dự phòng, bàn phím mã số.
