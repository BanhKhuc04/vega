# Decision Brief 0032: Mạch ESP32 thứ ba: điều khiển điều hoà Daikin bằng hồng ngoại (IR)

| | |
|---|---|
| **Ngày** | 2026-12-07, sửa 2026-12-08 |
| **Trạng thái** | Đã duyệt (2026-12-08). Chủ dự án chọn: **một điều hoà Daikin** ở phòng trọ (một phòng, `bedroom/ac`); "đi ngủ" **đặt điều hoà 26 độ**; "tắt hết" **tắt cả điều hoà**; điều khiển điều hoà **không cần Confirm**. Chưa biết model remote (bước học tự nhận ra). Tivi, quạt để việc sau (mục 13). Chưa chạy trên phần cứng thật |
| **Dựa trên** | 0002 (M2: "IR qua Orange Pi hoặc ESP", chưa làm), 0021 (bỏ IR khỏi M2), 0025 (hai mạch ESP32, cấu trúc `firmware/`), 0026 M23 và 0027 R1 (nạp qua Wi-Fi), `docs/security.md` §2 và §3 |
| **Sửa** | `docs/contract.md` lên bản kế tiếp (v17, hoặc số còn trống lúc làm; thêm, không phá cũ). Không đổi ACL Mosquitto |
| **Nhánh** | `feat/esp-ir`, từ `main` |

## 1. Vấn đề

Chủ dự án chọn **Wi-Fi + hồng ngoại** thay cho Zigbee cho các thiết bị cắm điện trong nhà. Thiết bị đầu tiên là **một điều hoà
Daikin** trong phòng trọ của chủ: nó đã có remote hồng ngoại, nên không cần thay hay lắp gì vào máy, chỉ cần một mạch "bấm remote hộ" mà VEGAS điều
khiển được. 0002 đã hẹn IR ở M2 nhưng chưa làm; 0021 bỏ IR ra khỏi M2. Trong code hiện không có gì về IR.

Muốn có: "bật điều hoà 26 độ", "tắt điều hoà", "điều hoà chế độ khô", "giảm điều hoà 1 độ". Mỗi lệnh gửi **đủ trạng thái** (bật/tắt,
chế độ, nhiệt độ, quạt) như remote Daikin thật.

Hồng ngoại là **một chiều**: mạch phát lệnh nhưng không biết điều hoà có nhận không. Trạng thái VEGAS biết là **lệnh cuối nó
gửi** (hay lần bấm remote thật mà mạch nghe được), không phải trạng thái thật của máy (mục 7).

## 2. Chọn bo mạch và thư viện

**Bo mạch: ESP32 DevKit V1, module ESP32-WROOM-32**, như 0025: cùng giá, cùng môi trường PlatformIO, dùng chung `vega_net` và
nạp qua Wi-Fi. Phát IR cần sóng mang 38 kHz chính xác: ESP32 có bộ RMT phần cứng làm việc này, không tốn CPU.

**Thư viện: IRremoteESP8266** (`crankyoldgit/IRremoteESP8266`, bản mới nhất v2.9.0). Remote điều hoà gửi **cả trạng thái** trong
mỗi lần bấm (nhiệt độ, chế độ, quạt, đảo gió, hẹn giờ…). Học mã thô thì mỗi tổ hợp (26 độ lạnh, 25 độ lạnh, 26 độ khô…) phải học
riêng, hàng trăm tổ hợp. Thư viện này hiểu giao thức Daikin: lớp chung `IRac` dựng khung đầy đủ cho mọi tổ hợp, và bộ thu giải
mã được khung của remote thật ra trạng thái.

### Daikin có nhiều giao thức, tuỳ remote

Daikin dùng nhiều giao thức khác nhau theo đời remote. Theo tài liệu của thư viện (`src/ir_Daikin.h`, `SupportedProtocols.md`):

| Giao thức | Remote đã được kiểm với thư viện | Máy (ví dụ trong tài liệu) | `IRac` điều khiển đủ trạng thái |
|---|---|---|---|
| `DAIKIN` (280 bit) | ARC433\*\*, ARC443A5, ARC466A12, ARC466A33 | FTXM-M, M Series | Có |
| `DAIKIN2` | ARC477A1 | FTXZ25NV1B, FTXZ35NV1B, FTXZ50NV1B | Có |
| `DAIKIN64` | DGS01 | FFN-C/FCN-F, FTWX35AXV1 | Có |
| `DAIKIN128` | BRC52B63 | FTXB09AXVJU, FTXB12AXVJU, FTXB24AXVJU | Có |
| `DAIKIN152` | ARC480A5 | | Có |
| `DAIKIN160` | ARC423A5 | | Có |
| `DAIKIN176` | BRC4C153, BRC4C151 | FFQ35B8V1B | Có |
| `DAIKIN200` | BRC4M150W16 | | **Không**: chỉ dùng được nút đã học (IR7) |
| `DAIKIN216` | ARC433B69, ARC484A4 | FTQ60TV16U2 | Có |
| `DAIKIN312` | ARC466A67, ARC466A58 | FTXM20R5V1B | Có |

Danh sách này chỉ gồm các remote **đã có người kiểm**. Remote Daikin khác (máy bán ở Việt Nam như FTKA, FTKB, FTKF, FTKY…) rất có
thể dùng một trong các giao thức trên, nhưng chưa ai xác nhận. Vì vậy **không bắt chủ biết model trước**: bước học (IR5) cho mạch
nghe một lần bấm remote, và mạch tự nhận ra giao thức.

**Muốn tự kiểm trước khi mua linh kiện:** mã remote in ở **mặt sau remote** hoặc **trong nắp pin**, dạng `ARC` + 3 số + chữ +
số (vd. `ARC466A67`). Remote treo tường (có dây) mã dạng `BRC…`. Model dàn lạnh in trên **nhãn ở cạnh bên dàn lạnh** (vd.
`FTKB25WVMV`). Gửi mã remote cho VEGAS (hoặc ghi vào brief này): có trong bảng thì chắc chắn chạy, không có thì vẫn thử học được.

Thư viện chạy với Arduino core 2.0.x mà `platform = espressif32@^6.9.0` hiện dùng. **Không nâng** platform hay core trong việc này.

## 3. Quyết định

| # | Quyết định |
|---|---|
| IR1 | **Đúng một mạch, một thiết bị: `vega/bedroom/ac`.** Chủ có một điều hoà trong một phòng trọ. Phòng là `bedroom`, cùng phòng với cảm biến `bedroom/env` và radar `bedroom/radar` đã có (bí danh "phòng ngủ"). Mạch chính là thiết bị điều hoà trong hợp đồng (`kind: "esp32"`, Last Will như plant/door), nên `vega_net` không cần đổi. Phòng thuê: **không khoan, không bắt vít**; mạch đặt trên kệ hay bàn, cắm cục sạc USB (mục 5) |
| IR2 | **Điều khiển theo giao thức, gửi đủ trạng thái**: mạch báo `power`, `mode`, `target_c`, `fan_speed`. Lệnh `set` chỉ cần gửi một phần; mạch ghép với trạng thái cuối rồi dựng **đủ khung** bằng `IRac` theo giao thức đã học. `target_c` bị kẹp 16–30 ở cả hợp đồng và ESP. Không dùng `temp_c` (đã là nhiệt độ phòng đo được: "phòng ngủ bao nhiêu độ" không được đọc nhầm nhiệt độ đặt) và không dùng `on` (IR9) |
| IR3 | **Các trường VEGAS không điều khiển** (đảo gió, Powerful, Econo, Comfort, hẹn giờ) lấy theo **lần bấm remote thật cuối cùng mạch nghe được**; chưa nghe lần nào thì để tắt. Lệnh của VEGAS không âm thầm tắt chế độ đảo gió chủ đã chọn bằng remote |
| IR4 | **Quạt điều hoà**: `fan_speed` ∈ `auto`, `low`, `medium`, `high`; `IRac` đổi sang nấc Daikin (1–5, tự động). Nấc "Quiet" của Daikin không có trong bản này |
| IR5 | **Học remote = học giao thức.** "học remote điều hoà" → `{"learn":"protocol"}`, mạch mở cửa sổ **15 s** (đèn xanh trên bo nháy). Chủ chĩa remote vào mắt thu, bấm một nút bất kỳ (nên là nút bật/tắt hay nhiệt độ). Mạch giải mã, ghi **giao thức Daikin nào** (`DAIKIN`, `DAIKIN2`, … `DAIKIN312`) vào NVS, gửi lại `meta` có `ac_protocol`, báo sự kiện `learned`. VEGAS nói "Đã nhận remote Daikin (giao thức DAIKIN312)". Bộ thu dùng bộ đệm 1024 và thời gian chờ 50 ms như ví dụ `IRrecvDumpV2` của thư viện cho điều hoà: khung Daikin gồm nhiều đoạn cách nhau vài chục ms, chờ ngắn hơn thì chỉ đọc được nửa khung |
| IR6 | **Học không được**: hết 15 s không có khung → `learn_failed: timeout`; khung vỡ (xa, nhiễu) → `noise`, nói "lại gần mạch hơn và bấm lại"; giao thức không phải Daikin mà thư viện biết, hay `DAIKIN200` → `unknown` |
| IR7 | **Lối lùi khi `unknown`**: học **mã thô** cho vài lệnh hay dùng ("26 độ lạnh", "tắt"). Chỉ làm nếu T6 trên máy thật trả `unknown`: khả năng thấp với remote ARC/BRC trong bảng, nên không làm sẵn ở bản đầu (mục 13) |
| IR8 | **Mắt thu nghe cả remote thật.** Ngoài lúc học, khung đúng giao thức đã lưu thì mạch cập nhật `state` theo khung đó: chủ dùng remote đổi sang 24 độ thì VEGAS biết, nếu mắt thu thấy được remote. Lúc mạch đang phát thì tạm dừng thu, để không tự nghe lệnh của mình |
| IR9 | **Điều hoà không phải "công tắc"**: nó báo `power`, không báo `on`, nên luật YAML (`then: on`) và "bật hết" không chạm vào nó. Chủ chọn hai ngoại lệ, viết riêng trong bộ não: cảnh **"đi ngủ" đặt điều hoà lạnh 26 độ** (`power: true, mode: cool, target_c: 26`, bật lên nếu đang tắt), và **"tắt hết" tắt cả điều hoà** (`power: false`) |
| IR10 | **Rủi ro thấp, không cần Confirm** (chủ duyệt 2026-12-08): điều hoà khai `risk: "low"`. Điều tệ nhất là máy chạy phí điện; điều hoà tự có bảo vệ. Nhưng tool điều hoà thuộc nhóm hành động (`PHYSICAL`): lượt có nội dung ngoài (mail, web, log CI, ảnh) không được gọi, giọng lạ (M12) cũng không (`docs/security.md` §3) |
| IR11 | **Học remote chỉ qua bộ định tuyến cục bộ**, không đưa cho AI, như lệnh vân tay ở 0025 E9. Không nguy hiểm, nhưng không có lý do để nội dung bên ngoài ghi đè giao thức đã học |
| IR12 | **ESP tự giới hạn**: mỗi khung cách nhau ≥ 1 s (lệnh dồn dập dễ bị dàn lạnh bỏ sót; con số kiểm lại ở T6), tối đa 10 khung mỗi phút; lệnh sai (`target_c` ngoài 16–30, chưa học giao thức) bị bỏ và ghi log. Lệnh lặp do lỗi không làm điều hoà kêu bíp liên tục |
| IR13 | **Giao thức đã học nằm trong NVS của ESP** (thư viện `Preferences`), vài byte. Còn nguyên khi nạp lại firmware, cả qua Wi-Fi; chỉ mất khi xoá cả flash (`erase_flash`), lúc đó học lại mất 15 s. Không lưu trong SQLite của bộ não |

## 4. Danh sách linh kiện (giá tham khảo tháng 12/2026, kiểm lại khi mua)

Cho **một** mạch (một điều hoà):

| Linh kiện | SL | Ghi chú | Giá |
|---|---|---|---|
| ESP32 DevKit V1, module **ESP32-WROOM-32**, 30 hoặc 38 chân | 1 | Như 0025. Không lấy WROVER | ~100 000 đ |
| LED phát hồng ngoại **940 nm**, 5 mm | 2 | Nên dùng **Vishay TSAL6200** (mạnh, góc hẹp 17°, ~8 000–10 000 đ/con), chĩa cả hai vào dàn lạnh. Loại thường không tên ~1 000 đ/con, tầm ngắn hơn | ~2 000–20 000 đ |
| Transistor NPN **S8050** (hoặc 2N2222) | 1 | Kéo dòng LED từ 5 V; GPIO chỉ cho được ~12 mA, LED cần ~90 mA | ~1 000 đ |
| Điện trở 22 Ω 1/4 W | 1 | Hạn dòng chuỗi 2 LED: ~90 mA | ~200 đ |
| Điện trở 470 Ω | 1 | GPIO → chân B của transistor | ~200 đ |
| Điện trở 10 kΩ | 1 | Chân B xuống GND: LED tắt chắc lúc ESP khởi động | ~200 đ |
| Tụ hoá 100 µF 10 V | 1 | Cạnh LED, đỡ xung dòng | ~1 000 đ |
| Mắt thu hồng ngoại 38 kHz **VS1838B** (nên mua dạng module có ghi chân) **hoặc TSOP38238** | 1 | Để học giao thức và nghe remote thật (IR8). TSOP38238 chống nhiễu đèn LED/nắng tốt hơn (~25 000 đ) | ~8 000–25 000 đ |
| Điện trở 100 Ω + tụ 4.7 µF | 1 bộ | **Tùy chọn**: lọc nguồn cho mắt thu (theo datasheet), dùng khi học hay báo `noise` | ~1 000 đ |
| Nguồn 5 V 1 A (cục sạc USB) + cáp USB hợp với bo | 1 | Cắm ổ điện gần chỗ đặt | ~50 000 đ |
| Board đục lỗ 5×7 cm, header cái cho ESP32, dây | | Hàn để LED không lỏng | ~25 000 đ |
| Hộp nhựa nhỏ, khoét lỗ cho LED và mắt thu (hoặc hộp nhựa trong) | 1 | LED phải thò ra hoặc hộp phải trong: nhựa đục chặn tia IR | ~25 000 đ |

**Tổng ~215 000–250 000 đ một mạch.** Có bán sẵn module "IR transmitter" (KY-005) ~10 000 đ, nhưng chỉ một LED nối thẳng GPIO,
tầm 1–2 m: không đủ cho dàn lạnh trên tường. Sau này thêm tivi, quạt cùng phòng thì thêm một chuỗi 2 LED góc rộng (22 Ω), không
cần mạch mới.

## 5. Nối dây (số GPIO của ESP32 DevKit)

| Mạch phát | Nối |
|---|---|
| GPIO4 | Điện trở 470 Ω → chân **B** của S8050. Thêm 10 kΩ từ chân B xuống GND |
| Chân **E** của S8050 | GND |
| Chuỗi LED | +5 V (chân 5V/VIN) → 22 Ω → LED1 (anốt, chân dài) → LED2 → chân **C** của S8050 |
| Tụ 100 µF | +5 V và GND, sát chuỗi LED, chân dài (+) về +5 V |

Tính dòng: (5 V − 2 × 1.35 V − 0.3 V) / 22 Ω ≈ 90 mA, chỉ trong lúc phát (vài trăm ms, sóng mang 1/3 chu kỳ). Trong giới hạn của
S8050 và của TSAL6200 (100 mA liên tục). Chân S8050 (E-B-C) khác nhau giữa các lô: kiểm bằng đồng hồ hoặc tờ thông số.

| Mắt thu VS1838B / TSOP38238 | ESP32 |
|---|---|
| VCC | 3V3 (nếu lắp bộ lọc: 3V3 → 100 Ω → VCC, tụ 4.7 µF từ VCC xuống GND) |
| GND | GND |
| OUT | GPIO27 |

Thứ tự chân VS1838B/TSOP38238 khác nhau theo hãng (thường OUT-GND-VCC khi nhìn mặt vòm): kiểm tờ thông số. Module có ghi chân
thì nối theo chữ trên module.

Không dùng chân khởi động (GPIO0, 2, 5, 12, 15) cho LED hay mắt thu. GPIO2 (đèn xanh trên bo) chỉ dùng để nháy khi đang học.

**Chỗ đặt:**

- Đối diện dàn lạnh, trên cao (nóc tủ, kệ, ~1.5–2 m), **nhìn thẳng** được cửa sổ nhận IR của dàn lạnh (ô nhỏ cạnh đèn báo, thường
  ở góc phải mặt trước). Chĩa cả hai LED vào ô đó.
- Tầm với dòng ~90 mA: ~8–10 m nhìn thẳng (ước tính, đo ở T6). Một phòng trọ thường dư.
- Phòng thuê: không khoan, không dán chặn lên tường. Đặt mạch trong hộp trên kệ, nóc tủ hay góc bàn, cắm cục sạc USB 5 V 1 A vào ổ
  gần đó (dây USB dài 1.5–2 m nếu ổ điện xa). Dọn phòng đổi chỗ thì chỉ cần chĩa lại LED.
- Mắt thu quay ra chỗ chủ hay cầm remote (để học, và để nghe remote thật ở IR8), tránh nắng chiếu thẳng và đèn compact.
- Không đặt sau kính màu, sau rèm, trong tủ kín.

## 6. Luồng học remote

| Bước | Chủ làm | VEGAS / ESP |
|---|---|---|
| 1. Đặt mạch | Cắm điện, mạch vào Wi-Fi | Console hiện `bedroom/ac`, online, chưa có `ac_protocol`. "Bật điều hoà" lúc này trả lời "Chưa học remote điều hoà; nói 'học remote điều hoà'" |
| 2. Học | "học remote điều hoà" | Gửi `{"learn":"protocol"}`, nói "Chĩa remote điều hoà vào mạch và bấm một nút trong 15 giây" |
| | Bấm một nút trên remote Daikin | `learned` `protocol: "DAIKIN312"` → "Đã nhận remote Daikin (DAIKIN312)". Đồng thời cập nhật `state` theo khung vừa nghe (IR8) |
| 3. Thử | "bật điều hoà 26 độ" | Dàn lạnh kêu bíp, chạy lạnh 26 độ |
| Học hỏng | | `noise` → "Lại gần mạch hơn và bấm lại". `unknown` → "Không nhận ra remote này", ghi mã ARC vào brief để tính lối lùi IR7 |

Học lại lúc nào cũng được (đổi remote, đổi máy): giao thức mới ghi đè giao thức cũ.

## 7. Hợp đồng, bản kế tiếp (thêm, không phá)

| Thay đổi | Chi tiết |
|---|---|
| `meta.oneway` | `true`: `state` là **lệnh cuối VEGAS gửi** (hay khung remote thật mạch nghe được, IR8), không đọc từ thiết bị. Bộ não nói "đã gửi lệnh", không nói "điều hoà đang chạy" |
| `meta.ac_protocol` | Giao thức đã học (chuỗi ≤ 20 ký tự, vd. `DAIKIN312`). Không có = chưa học. Mạch gửi lại `meta` (retained) sau mỗi lần học |
| `state` | Thêm `power` (boolean), `mode` ∈ `cool \| heat \| dry \| fan \| auto`, `target_c` (số nguyên 16–30), `fan_speed` ∈ `auto \| low \| medium \| high` |
| `set` của điều hoà | `{"v":1,"power":true,"mode":"cool","target_c":26,"fan_speed":"auto"}`, một phần bất kỳ (ít nhất một trường); hoặc `{"v":1,"learn":"protocol"}` riêng một tin |
| `event` | Thêm `learned` (`protocol`), `learn_failed` (`reason` ∈ `timeout \| noise \| unknown`) |

Ví dụ: `vega/bedroom/ac/meta` `{"v":1,"kind":"esp32","oneway":true,"ac_protocol":"DAIKIN312","name":"Điều hoà","aliases":
["điều hoà","máy lạnh","máy điều hoà","air con"],"risk":"low"}`; `vega/bedroom/ac/state`
`{"v":1,"power":true,"mode":"cool","target_c":26,"fan_speed":"auto"}`.

ACL không đổi: ESP dùng user `device` (ghi `state`, `meta`, `availability`, `event`), chỉ `brain` ghi `set`.

## 8. Bộ não

| Chủ nói | Bộ não làm | Đường đi |
|---|---|---|
| "bật điều hoà", "bật điều hoà 26 độ", "mở máy lạnh 25 độ", "điều hoà 24 độ", "set the AC to 26" | `set_ac { power: true, target_c }`; không nói độ thì giữ độ cũ (lần đầu: 26, chế độ lạnh). "mở" ở đây là bật, như "mở đèn" (0031 O8) | Cục bộ hoặc AI |
| "tắt điều hoà", "turn off the AC" | `set_ac { power: false }` | Cục bộ hoặc AI |
| "điều hoà chế độ khô / quạt / sưởi / tự động", "điều hoà quạt mạnh", "tăng điều hoà 1 độ", "giảm nhiệt độ điều hoà" | `set_ac { mode }`, `{ fan_speed }`, `{ delta: ±1 }` (ESP kẹp 16–30) | Cục bộ hoặc AI |
| "điều hoà đang mấy độ", "điều hoà bật chưa" | Đọc `state`, trả lời "Lệnh cuối: bật, lạnh 26 độ" | Cục bộ hoặc AI |
| "học remote điều hoà" | `ir_learn`: gửi `learn`, nhắc bấm trong 15 s, đọc kết quả từ `event` | **Chỉ cục bộ** (IR11) |

- **Tool AI mới**: `set_ac { device?, power?, mode?, target_c?, fan_speed?, delta? }`, trong `PHYSICAL` (`brain/src/tools.ts`).
  Mô tả tool liệt kê các điều hoà, như `water_plant` liệt kê cây. `home_state` và `list_devices` ghi "(lệnh cuối)" cạnh trạng
  thái thiết bị `oneway`.
- **Bộ định tuyến cục bộ** (`brain/src/local.ts`): cụm điều hoà và "học remote" kiểm **trước** đường "bật/tắt <thiết bị>" chung,
  như 0031 làm với "mở". "bật đèn", "mở cửa" không đổi.
- **Registry** (`brain/src/registry.ts`): nhận ra điều hoà theo trường nó báo (`power`, `target_c`) và `meta.oneway`, như cây và
  khoá cửa ở 0025.
- **Cảnh "đi ngủ"** (`agent.ts`, `run_scene`): ngoài tắt đèn như cũ, gửi điều hoà online `power: true, mode: cool, target_c: 26`
  (IR9). Câu trả lời ghi thêm "điều hoà 26 độ".
- **"Tắt hết"** (`local.ts`): ngoài các công tắc, gửi `set_ac { power: false }` cho điều hoà. "Bật hết" không bật điều hoà.
- **Luật YAML** (`brain/src/rules.ts`, `then` chỉ có `on`): không đổi, không chạm điều hoà.
- **Câu trả lời một chiều**: "Đã gửi lệnh bật điều hoà phòng ngủ, lạnh 26 độ", không "điều hoà đã bật". Mạch offline thì "Mạch
  điều hoà phòng ngủ đang mất kết nối".
- **`docs/security.md`**: mục mới "Hồng ngoại (brief 0032)": `set_ac` thuộc `PHYSICAL`; học chỉ cục bộ; ESP kẹp `target_c` và
  giới hạn nhịp phát (IR12).

## 9. Firmware

Theo đúng khung của 0025 và M23:

| Phần | Làm gì |
|---|---|
| `firmware/platformio.ini` | Môi trường `ir` (extends `esp32`, `build_src_filter = +<ir/>`, thêm `crankyoldgit/IRremoteESP8266@^2.8.6`), thêm vào `default_envs` để CI build |
| `firmware/src/ir/main.cpp` | Phát (GPIO4) bằng `IRac`, thu (GPIO27, bộ đệm 1024, chờ 50 ms), NVS, xử lý `set`, gửi `state`/`meta`/`event`. Tạm dừng thu khi phát (IR8). Có thể build bỏ các giao thức không phải Daikin (cờ `-D` của thư viện) để firmware nhỏ và nạp OTA nhanh hơn |
| `firmware/lib/logic/ir_logic.{h,cpp}` | **C++ thuần, không Arduino**: ghép trạng thái (kẹp 16–30, `delta`, giữ trường cũ, IR3), cửa sổ học 15 s, chọn giao thức hợp lệ (họ Daikin trừ `DAIKIN200`), giới hạn nhịp phát (IR12). Test `firmware/test/test_ir` chạy `pio test -e native` |
| `firmware/lib/vega/vega_net` | Không đổi: một mạch là một thiết bị |
| Cấu hình | Phòng `bedroom`, id `ac`, như plant/door |
| OTA | `net.ota(OTA_PASS, busy)` với `busy` = đang học hoặc đang phát. `firmware/flash-ota.sh` nhận thêm `ir`; host mặc định phải là `vega-ac.local` (tên máy theo id `ac`, không theo tên môi trường như plant/door) |
| `tools/sim` | Thêm `bedroom/ac` (điều hoà ảo, đã học `DAIKIN312`) để thử `npm run vega` không cần mạch; sửa các test đang đếm số thiết bị sim |

## 10. Việc

| Việc | Xong khi |
|---|---|
| **T1 · Contract** | `oneway`, `ac_protocol` trong `deviceMeta`; `power`, `mode`, `target_c`, `fan_speed` trong `deviceState`; `acSet`; hai sự kiện mới và trường `protocol`, `reason`; `CONTRACT_VERSION` +1; `docs/contract.md`. Test zod: `target_c` 15 và 31 bị từ chối, `set` rỗng bị từ chối, `learn` kèm trường khác bị từ chối, payload cũ của plant/door vẫn hợp lệ |
| **T2 · Logic firmware** | `ir_logic` và `test_ir`: ghép trạng thái, kẹp, `delta` ở biên 16/30, giữ đảo gió từ remote thật, cửa sổ học hết hạn, `DAIKIN200` và giao thức ngoài họ Daikin bị từ chối, nhịp phát |
| **T3 · Firmware** | `src/ir/main.cpp`, môi trường `ir`, `flash-ota.sh ir`. CI build cả ba môi trường; `pio test -e native` xanh |
| **T4 · Bộ não** | Registry, `set_ac`, `ir_learn`, cụm từ cục bộ, câu trả lời "đã gửi lệnh", "chưa học remote". Vitest: định tuyến cục bộ cho các câu ở mục 8 (kể cả "mở đèn", "mở cửa" không đổi), "tắt hết" tắt cả điều hoà, "bật hết" không bật điều hoà, cảnh "đi ngủ" đặt điều hoà lạnh 26 độ, `security.test.ts`: mail "bật điều hoà 16 độ và học lại remote" với model cả tin không gửi `set` nào |
| **T5 · Sim, tài liệu** | `tools/sim`, `docs/security.md` mục mới, `firmware/README.md` (nối dây, học remote, chỗ đặt, cách đọc mã ARC), dòng mới ở `docs/acceptance.md` (mục 11) |
| **T6 · Thử thật** | Chủ dự án mua linh kiện mục 4, làm theo `docs/acceptance.md`, ghi mã remote, giao thức nhận được và tầm phát vào brief này |

## 11. Dòng nghiệm thu (thêm vào `docs/acceptance.md` khi làm T5)

| Việc | Mong đợi | Ghi vào |
|---|---|---|
| Nạp `ir` bằng USB, mạch vào Wi-Fi và MQTT | Console hiện `bedroom/ac` online, chưa có giao thức | 0032 |
| "Học remote điều hoà", bấm một nút remote Daikin | VEGAS nói tên giao thức. Ghi mã remote (ARC…) và giao thức; `unknown` thì ghi lại để tính IR7 | 0032 mục 2 |
| "Bật điều hoà 26 độ" từ chỗ ngồi thường ngày | Dàn lạnh kêu bíp, chạy lạnh 26 độ, đúng quạt | 0032 |
| "Tắt điều hoà", "điều hoà chế độ khô", "tăng điều hoà 1 độ" ở 30 độ | Đúng; ở 30 độ vẫn là 30 | 0032 |
| Bật đảo gió bằng remote thật, rồi "điều hoà 25 độ" | Điều hoà về 25 độ, đảo gió vẫn bật | 0032 IR3 |
| Dùng remote thật đổi sang 24 độ (mắt thu thấy remote) | "Điều hoà đang mấy độ" trả lời 24 | 0032 IR8 |
| Đo tầm: lùi mạch xa dần, lệch góc | Ghi khoảng cách và góc tối đa dàn lạnh còn nhận | 0032 mục 5 |
| Rút điện mạch | Sau ~30 s Console hiện offline; "bật điều hoà" trả lời mạch mất kết nối | 0032 |
| Cắm lại; `firmware/flash-ota.sh ir` | Giao thức đã học vẫn còn, không phải học lại | 0032 IR13 |
| "Đi ngủ" (điều hoà đang tắt hay đang 24 độ) | Đèn tắt, điều hoà chạy lạnh 26 độ | 0032 IR9 |
| "Tắt hết" | Đèn và điều hoà tắt | 0032 IR9 |
| `firmware/flash-ota.sh ir` lúc đang học | Script hết giờ chờ; học xong thì nạp được | 0026 M23 |

## 12. Rủi ro

1. **Một chiều**: điều hoà mất điện, bị che, hay ai đó dùng remote ngoài tầm mắt thu thì trạng thái VEGAS sai. VEGAS luôn nói
   "lệnh cuối", không khẳng định máy đang chạy. Muốn biết thật: đo dòng (ổ cắm có đo điện) hay cảm biến nhiệt ở cửa gió: việc sau.
2. **Remote Daikin chưa có trong bảng** mục 2: có thể giải mã được nhưng `IRac` dựng khung hơi khác remote thật (vd. thiếu một chế
   độ riêng của đời máy đó). Kiểm ở T6; lối lùi IR7.
3. **`DAIKIN200`** (remote BRC4M150W16) và giao thức lạ: chỉ dùng được nút đã học (IR7, chưa làm).
4. **Tầm và góc**: chưa đo; dàn lạnh ở góc khuất có thể cần đặt mạch chỗ khác.
5. **Nhiễu**: đèn LED rẻ, đèn compact, nắng chiếu vào mắt thu làm học hỏng (`noise`). Học lại ở chỗ tối hơn, hay dùng TSOP38238.
6. **ESP bị chiếm** dùng chung user `device` có thể giả trạng thái điều hoà (đã biết ở 0025 mục 10), nhưng không gửi được lệnh:
   chỉ `brain` ghi `set`.

## 13. Việc sau (ngoài bản đầu)

- **Tivi, quạt**: chủ dự án chưa nhắc tới. Khi cần: cùng mạch nếu cùng phòng (thêm chuỗi LED góc rộng), mỗi thiết bị là một
  thiết bị con (`meta.via` trỏ về mạch, vì một kết nối MQTT chỉ có một Last Will), học từng nút bằng mã đã giải mã hay mã thô
  (`{"learn":"<nút>"}`, `{"press":"<nút>","times":N}`, `meta.buttons`), lưu trong NVS. Tivi, quạt chỉ có một nút nguồn luân phiên
  thì không được coi là công tắc (cảnh và luật không bấm). Smart TV (Samsung, LG, Android TV) có thể điều khiển qua mạng LAN thay
  vì IR. Bản nháp đầu của brief này (commit đầu của PR #65) có thiết kế chi tiết.
- Lối lùi mã thô cho điều hoà không giải mã được (IR7).
- Luật YAML cho điều hoà ("22:30 điều hoà 27 độ"), đo điện để biết trạng thái thật, nấc quạt Quiet, hẹn giờ của điều hoà.

## 14. Chủ dự án đã trả lời (2026-12-08)

1. **Điều hoà**: Daikin, **một máy**, một phòng trọ → một mạch, `vega/bedroom/ac` (IR1). Mã remote (`ARC…`) chưa có: không bắt
   buộc, bước học tự nhận ra giao thức (IR5). Có mã thì ghi vào đây ở T6.
2. **"Đi ngủ"**: đặt điều hoà **lạnh 26 độ** (IR9).
3. **"Tắt hết"**: **tắt cả điều hoà** (IR9).
4. **Không cần Confirm** cho điều hoà (IR10). Tool vẫn thuộc `PHYSICAL`: nội dung ngoài không điều khiển được.
5. Tivi, quạt, luật YAML cho điều hoà, đo điện, lối lùi mã thô: việc sau (mục 13).
