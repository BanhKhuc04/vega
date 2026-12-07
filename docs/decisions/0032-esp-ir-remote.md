# Decision Brief 0032: Mạch ESP32 thứ ba: cầu nối hồng ngoại (IR) cho điều hoà, tivi, quạt

| | |
|---|---|
| **Ngày** | 2026-12-07 |
| **Trạng thái** | Chờ duyệt. Chưa có firmware hay code bộ não: brief này chỉ chốt cách làm |
| **Dựa trên** | 0002 (M2: "IR qua Orange Pi hoặc ESP", chưa làm), 0021 (bỏ IR khỏi M2), 0025 (hai mạch ESP32, cấu trúc `firmware/`), 0026 M23 và 0027 R1 (nạp qua Wi-Fi), `docs/security.md` §2 và §3 |
| **Sửa** | `docs/contract.md` lên bản kế tiếp (v17, hoặc số còn trống lúc làm; thêm, không phá cũ). Không đổi ACL Mosquitto |
| **Nhánh** | `feat/esp-ir`, từ `main` |

## 1. Vấn đề

Chủ dự án chọn **Wi-Fi + hồng ngoại** thay cho Zigbee cho các thiết bị cắm điện trong nhà. Điều hoà, tivi và quạt đều đã có
remote hồng ngoại, nên không cần thay thiết bị hay lắp thêm gì vào chúng: chỉ cần một mạch "bấm remote hộ" mà VEGAS điều khiển
được. 0002 đã hẹn IR ở M2 nhưng chưa làm; 0021 bỏ IR ra khỏi M2. Trong code hiện không có gì về IR.

Muốn có:

- "bật điều hoà 26 độ", "tắt điều hoà", "điều hoà chế độ khô": gửi **đủ trạng thái** (bật/tắt, chế độ, nhiệt độ, quạt) như remote thật.
- "tắt tivi", "tivi tăng âm lượng", "quạt số 2": bấm lại đúng nút đã học từ remote thật.
- "học remote": chủ chĩa remote vào mạch, bấm nút, đặt tên nút bằng lời.

Hồng ngoại là **một chiều**: mạch phát lệnh nhưng không biết thiết bị có nhận không. Mọi trạng thái VEGAS biết là **lệnh cuối
nó gửi**, không phải trạng thái thật (mục 7).

## 2. Chọn bo mạch và thư viện

**Bo mạch: ESP32 DevKit V1, module ESP32-WROOM-32**, như 0025: cùng giá, cùng môi trường PlatformIO, dùng chung `vega_net` và
nạp qua Wi-Fi. Phát IR cần tạo sóng mang 38 kHz chính xác: ESP32 có bộ RMT phần cứng làm việc này, không tốn CPU.

**Thư viện:**

| | IRremoteESP8266 (giao thức điều hoà) | Chỉ mã thô đã học (raw) |
|---|---|---|
| Điều hoà | Gửi **đủ trạng thái** qua lớp `IRac`: chọn chế độ, nhiệt độ 16–30, quạt bất kỳ mà không cần học từng tổ hợp. Hỗ trợ Daikin, Panasonic, LG, Samsung, Mitsubishi, Gree, Toshiba, Fujitsu, Hitachi, Sharp, Midea/Coolix, Carrier, Haier, TCL và hàng chục hãng khác | Remote điều hoà gửi cả trạng thái trong mỗi lần bấm, nên mỗi tổ hợp (26 độ lạnh, 25 độ lạnh, 26 độ khô…) phải học riêng. Hàng trăm tổ hợp |
| Tivi, quạt | Giải mã được giao thức phổ biến (NEC, Samsung, Sony, RC5/RC6, LG…) thành vài byte | Học được mọi remote, kể cả giao thức lạ; mỗi nút vài trăm số |
| Nghe remote thật | Giải mã được khung điều hoà ra trạng thái: biết chủ vừa bấm remote đổi sang 24 độ | Không hiểu gì |

**Quyết định:** dùng **IRremoteESP8266** (`crankyoldgit/IRremoteESP8266`) cho cả phát lẫn thu. Điều hoà điều khiển **theo giao
thức** (gửi đủ trạng thái). Tivi và quạt dùng **nút đã học**: giao thức nào thư viện giải mã được thì lưu gọn (giao thức, số
bit, giá trị), còn lại lưu **mã thô**. Điều hoà của hãng thư viện không hỗ trợ thì lùi về nút đã học (mục 6, IR8).

Thư viện chạy với Arduino core 2.0.x mà `platform = espressif32@^6.9.0` hiện dùng; core 3.x có lỗi với thư viện này, nên **giữ
nguyên** phiên bản platform khi thêm môi trường `ir`.

## 3. Quyết định

| # | Quyết định |
|---|---|
| IR1 | **Một mạch mỗi phòng.** Tia hồng ngoại phản xạ trong phòng nhưng không qua tường. Một mạch điều khiển mọi thiết bị IR trong phòng đó (điều hoà, tivi, quạt). Phòng thứ hai thì thêm một mạch giống hệt, chỉ khác cấu hình |
| IR2 | **Mỗi thiết bị IR là một thiết bị riêng trong hợp đồng** (`vega/bedroom/ac`, `vega/bedroom/tv`), để Console, bộ định tuyến cục bộ và AI thấy chúng như mọi thiết bị khác. Bản thân mạch là thiết bị cầu nối `vega/<room>/ir` (`kind: "esp32"`), mang Last Will. Các thiết bị con khai `via: "<room>/ir"`; cầu nối mất kết nối thì bộ não coi các thiết bị con offline (mục 7). Không mở 3 kết nối MQTT để có 3 Last Will: tốn bộ nhớ, rối broker |
| IR3 | **Điều hoà theo giao thức**: thiết bị `ac` báo `power`, `mode`, `target_c`, `fan_speed`; lệnh `set` gửi một phần, ESP ghép với trạng thái cuối rồi phát **đủ khung**. `target_c` bị kẹp 16–30 ở cả hợp đồng và ESP. Không dùng `temp_c` (đã là nhiệt độ phòng đo được: "phòng ngủ bao nhiêu độ" không được đọc nhầm nhiệt độ đặt) và không dùng `on` (mục IR10) |
| IR4 | **Tivi, quạt là "remote đã học"**: meta khai `buttons` (tên các nút đã học). Lệnh `{"press":"<nút>","times":N}`, N = 1–10 (tăng âm lượng 5 nấc). Tên nút là lời chủ đặt, chữ thường, giữ dấu, tối đa 24 ký tự: "bật", "tắt", "nguồn", "số 2", "tăng âm", "kênh tiếp". Bộ não so khớp sau khi bỏ dấu như mọi cụm từ khác |
| IR5 | **Học remote**: lệnh `{"learn":"<nút>"}` mở cửa sổ **15 s** (đèn xanh trên bo nháy). Chủ chĩa remote vào mắt thu, bấm nút một lần. ESP đọc khung, bỏ khung lặp và nhiễu, lưu, báo sự kiện `learned` và gửi lại `meta` có nút mới. Hết 15 s, khung không đọc được hay bộ nhớ đầy thì `learn_failed` với lý do (`timeout`, `noise`, `full`). Học lại tên cũ thì ghi đè. `{"forget":"<nút>"}` xoá một nút |
| IR6 | **Mã đã học nằm trong NVS của ESP** (thư viện `Preferences`), không nằm trong SQLite của bộ não. Lý do: mã thô tới ~600 số, gửi qua MQTT mỗi lần bấm thì vượt bộ đệm 512 byte của `vega_net`; lưu ở ESP thì lệnh chỉ mang tên nút. NVS còn nguyên khi nạp lại firmware (cả qua Wi-Fi), chỉ mất khi xoá cả flash (`erase_flash`). Học lại một remote mất khoảng một phút. Ngân sách: phân vùng NVS mặc định 20 KB; mã gọn ~16 byte, mã thô ≤ 600 byte; tối đa **16 nút mỗi thiết bị, 40 nút mỗi mạch**, đầy thì `learn_failed: full` |
| IR7 | **Học hãng điều hoà**: `{"learn":"protocol"}` gửi cho thiết bị `ac`. Chủ bấm một nút bất kỳ trên remote điều hoà; ESP nhận ra giao thức (và đời máy, nếu thư viện phân biệt), lưu vào NVS, báo `learned` kèm `protocol` (vd. `DAIKIN`). Từ đó VEGAS điều khiển được mọi tổ hợp. Không cần biết trước hãng lúc nạp firmware |
| IR8 | **Điều hoà hãng lạ** (thư viện không giải mã được: có thể gặp Casper, Funiki, Nagakawa; chưa kiểm): `learn_failed: unknown`. Khi đó điều hoà dùng như remote đã học (IR4): học vài nút đủ dùng như "26 độ lạnh", "tắt". Không có `power`/`target_c`, nên "điều hoà 25 độ" chỉ chạy nếu đã học nút tên đó |
| IR9 | **Mắt thu nghe cả remote thật.** Ngoài lúc học, khung điều hoà đúng giao thức đã lưu thì ESP cập nhật `state` theo khung đó (chủ dùng remote đổi sang 24 độ thì VEGAS biết, nếu mắt thu thấy được remote). Lúc ESP đang phát thì tạm dừng thu, để không tự nghe lệnh của mình |
| IR10 | **Thiết bị nào được coi là công tắc (`on`)**: tivi, quạt **có cả nút "bật" và "tắt" riêng** thì báo `on` (theo lệnh cuối) và là công tắc `risk: low` như đèn: cảnh "đi ngủ", "tắt hết", luật YAML chạm được. Chỉ có **một nút nguồn bật/tắt luân phiên** thì **không báo `on`**: bấm sai một lần là đảo ngược, nên cảnh và luật không được bấm nó; chủ vẫn nói "tắt tivi" được (bấm "nguồn" một lần). **Điều hoà không báo `on`** (IR3): cảnh và "tắt hết" không chạm vào điều hoà ở bản này (câu hỏi 5, 6) |
| IR11 | **Rủi ro thấp, không cần Confirm**: điều hoà, tivi, quạt khai `risk: "low"`. Điều tệ nhất là máy chạy phí điện hay tivi bật nhầm; điều hoà tự có bảo vệ của nó. Nhưng mọi tool IR thuộc nhóm hành động (`PHYSICAL`): lượt có nội dung ngoài (mail, web, log CI, ảnh) không được gọi, giọng lạ (M12) cũng không (`docs/security.md` §3) |
| IR12 | **Học và xoá nút chỉ qua bộ định tuyến cục bộ** ("học remote tivi nút bật", "quên nút tắt của tivi"), không đưa cho AI, như lệnh vân tay ở 0025 E9. Không nguy hiểm, nhưng không có lý do để nội dung bên ngoài ghi đè mã của remote |
| IR13 | **ESP tự giới hạn**: mỗi khung cách nhau ≥ 300 ms, `times` ≤ 10, tối đa 20 khung mỗi 10 s; lệnh sai (nút không có, `target_c` ngoài 16–30) bị bỏ và ghi log. Lệnh lặp do lỗi không làm tivi nhảy kênh liên tục |

## 4. Danh sách linh kiện (giá tham khảo tháng 12/2026, kiểm lại khi mua)

Cho **một** mạch (một phòng):

| Linh kiện | SL | Ghi chú | Giá |
|---|---|---|---|
| ESP32 DevKit V1, module **ESP32-WROOM-32**, 30 hoặc 38 chân | 1 | Như 0025. Không lấy WROVER | ~100 000 đ |
| LED phát hồng ngoại **940 nm**, 5 mm | 4 | Nên dùng **Vishay TSAL6200** (mạnh, góc 17°, ~8 000–10 000 đ/con); loại thường không tên ~1 000 đ/con, yếu hơn. Có thể trộn 2 góc hẹp (chĩa vào điều hoà) và 2 góc rộng (tivi, quạt) | ~4 000–40 000 đ |
| Transistor NPN **S8050** (hoặc 2N2222) | 1 | Kéo dòng LED từ 5 V; GPIO chỉ cho được ~12 mA, một LED cần ~100 mA | ~1 000 đ |
| Điện trở 22 Ω 1/4 W | 2 | Mỗi chuỗi 2 LED một con: ~90 mA mỗi chuỗi | ~500 đ |
| Điện trở 470 Ω | 1 | GPIO → chân B của transistor | ~200 đ |
| Điện trở 10 kΩ | 1 | Chân B xuống GND: LED tắt chắc lúc ESP khởi động | ~200 đ |
| Tụ hoá 100 µF 10 V | 1 | Cạnh LED, đỡ xung dòng | ~1 000 đ |
| Mắt thu hồng ngoại 38 kHz **VS1838B** (nên mua dạng module có ghi chân) **hoặc TSOP38238** | 1 | Để học mã. TSOP38238 chống nhiễu đèn LED/nắng tốt hơn (~25 000 đ) | ~8 000–25 000 đ |
| Điện trở 100 Ω + tụ 4.7 µF | 1 bộ | **Tùy chọn**: lọc nguồn cho mắt thu (theo datasheet), dùng khi học hay báo `noise` | ~1 000 đ |
| Nguồn 5 V 1 A (cục sạc USB) + cáp USB hợp với bo | 1 | Cắm ổ điện gần chỗ đặt | ~50 000 đ |
| Board đục lỗ 5×7 cm, header cái cho ESP32, dây | | Hàn để LED không lỏng | ~25 000 đ |
| Hộp nhựa nhỏ, khoét lỗ cho LED và mắt thu (hoặc hộp nhựa trong) | 1 | LED phải thò ra hoặc hộp phải trong: nhựa đục chặn tia IR | ~25 000 đ |

**Tổng ~215 000–270 000 đ mỗi phòng.** Có bán sẵn module "IR transmitter" (KY-005) ~10 000 đ, nhưng chỉ một LED nối thẳng GPIO,
tầm 1–2 m: không đủ cho điều hoà trên tường.

## 5. Nối dây (số GPIO của ESP32 DevKit)

| Mạch phát | Nối |
|---|---|
| GPIO4 | Điện trở 470 Ω → chân **B** của S8050. Thêm 10 kΩ từ chân B xuống GND |
| Chân **E** của S8050 | GND |
| Chân **C** của S8050 | Catốt (chân ngắn) của LED cuối ở **cả hai chuỗi** |
| Chuỗi 1 | +5 V (chân 5V/VIN) → 22 Ω → LED1 (anốt, chân dài) → LED2 → chân C |
| Chuỗi 2 | +5 V → 22 Ω → LED3 → LED4 → chân C |
| Tụ 100 µF | +5 V và GND, sát hai chuỗi LED, chân dài (+) về +5 V |

Tính dòng: (5 V − 2 × 1.35 V − 0.3 V) / 22 Ω ≈ 90 mA mỗi chuỗi, ~180 mA cả hai, chỉ trong lúc phát (vài trăm ms, sóng mang
1/3 chu kỳ). Trong giới hạn của S8050 và của TSAL6200 (100 mA liên tục). Chân S8050 (E-B-C) khác nhau giữa các lô: kiểm bằng
đồng hồ hoặc tờ thông số.

| Mắt thu VS1838B / TSOP38238 | ESP32 |
|---|---|
| VCC | 3V3 (nếu lắp bộ lọc: 3V3 → 100 Ω → VCC, tụ 4.7 µF từ VCC xuống GND) |
| GND | GND |
| OUT | GPIO27 |

Thứ tự chân VS1838B/TSOP38238 khác nhau theo hãng (thường OUT-GND-VCC khi nhìn mặt vòm): kiểm tờ thông số. Module có ghi chân
thì nối theo chữ trên module.

Không dùng chân khởi động (GPIO0, 2, 5, 12, 15) cho LED hay mắt thu. GPIO2 (đèn xanh trên bo) chỉ dùng để nháy khi đang học.

**Chỗ đặt:**

- Trên cao (nóc tủ, kệ, ~1.8–2 m), **nhìn thẳng** được cửa sổ nhận IR của dàn lạnh điều hoà và mặt trước tivi, quạt. Chĩa LED
  góc hẹp vào điều hoà (xa nhất, cửa sổ nhận nhỏ), LED góc rộng về phía tivi, quạt.
- Tầm với dòng ~90 mA: ~8–10 m nhìn thẳng (ước tính, đo ở T6). Tia phản xạ tường trắng cũng thường đủ trong phòng nhỏ.
- Mắt thu quay ra chỗ chủ hay cầm remote (để học, và để nghe remote thật ở IR9), tránh nắng chiếu thẳng và đèn compact.
- Không đặt sau kính màu, sau rèm, trong tủ kín.

## 6. Luồng học remote

| Bước | Chủ làm | VEGAS / ESP |
|---|---|---|
| 1. Đặt mạch | Cắm điện, mạch vào Wi-Fi | Console hiện `bedroom/ir` và các thiết bị con khai trong cấu hình (chưa có nút nào) |
| 2. Học hãng điều hoà | "học remote điều hoà" | Gửi `{"learn":"protocol"}`, nói "Chĩa remote điều hoà vào mạch và bấm một nút trong 15 giây" |
| | Bấm nút trên remote điều hoà | `learned` `protocol: "DAIKIN"` → "Đã nhận remote điều hoà Daikin". Không nhận ra → `learn_failed: unknown` → "Không nhận ra hãng điều hoà này; học từng nút được: nói 'học remote điều hoà nút 26 độ'" |
| 3. Học nút tivi | "học remote tivi nút bật" | Gửi `{"learn":"bật"}` cho `bedroom/tv`, nhắc bấm trong 15 s |
| | Bấm nút nguồn của remote tivi | `learned` `button: "bật"` → "Đã học nút 'bật' của tivi". `meta.buttons` có thêm `bật` |
| 4. Thử | "bật tivi" | `{"press":"bật"}`, tivi bật |
| 5. Sửa | "quên nút bật của tivi", học lại | `{"forget":"bật"}` → `forgotten` |

Tivi có **một nút nguồn duy nhất** (thường gặp): học cùng một nút hai lần với tên "bật" và "tắt" thì VEGAS tưởng là hai nút
riêng (IR10) và cảnh "đi ngủ" có thể bật tivi lên. VEGAS cảnh báo khi hai nút có cùng mã: "Nút 'bật' và 'tắt' của tivi là một
nút; đặt tên 'nguồn' cho rõ". Quạt: "học remote quạt nút số 2", "học remote quạt nút hẹn giờ".

## 7. Hợp đồng, bản kế tiếp (thêm, không phá)

| Thay đổi | Chi tiết |
|---|---|
| `meta.via` | `"<room>/<id>"` của cầu nối. Thiết bị con không có Last Will riêng: cầu nối `offline` thì bộ não coi nó offline. Dùng được cho cầu nối khác sau này |
| `meta.oneway` | `true`: `state` là **lệnh cuối VEGAS gửi** (hay khung remote thật mắt thu nghe được, IR9), không đọc từ thiết bị. Bộ não nói "đã gửi lệnh", không nói "điều hoà đang chạy" |
| `meta.buttons` | Danh sách tên nút đã học (≤ 16, mỗi tên 1–24 ký tự) của remote đã học. ESP gửi lại `meta` (retained) mỗi lần học hay xoá |
| `state` | Thêm `power` (boolean), `mode` ∈ `cool \| heat \| dry \| fan \| auto`, `target_c` (số nguyên 16–30), `fan_speed` ∈ `auto \| low \| medium \| high`. Tivi, quạt dùng `on` có sẵn (chỉ khi có nút bật và tắt riêng, IR10) |
| `set` của điều hoà | `{"v":1,"power":true,"mode":"cool","target_c":26,"fan_speed":"auto"}`, một phần bất kỳ (ít nhất một trường); hoặc `{"v":1,"learn":"protocol"}` |
| `set` của remote đã học | Một hành động mỗi tin: `{"v":1,"press":"số 2","times":1}` (`times` 1–10, mặc định 1), `{"v":1,"learn":"số 2"}`, `{"v":1,"forget":"số 2"}` |
| `event` | Thêm `learned` (`button` hoặc `protocol`), `learn_failed` (`button`, `reason` ∈ `timeout \| noise \| unknown \| full`), `forgotten` (`button`) |

Ví dụ một phòng ngủ: `vega/bedroom/ir/meta` `{"v":1,"kind":"esp32","name":"IR phòng ngủ"}` (Last Will ở
`vega/bedroom/ir/availability`); `vega/bedroom/ac/meta` `{"v":1,"kind":"esp32","via":"bedroom/ir","oneway":true,"name":"Điều hoà",
"aliases":["điều hoà","máy lạnh","máy điều hoà","air con"],"risk":"low"}`; `vega/bedroom/ac/state`
`{"v":1,"power":true,"mode":"cool","target_c":26,"fan_speed":"auto"}`.

ACL không đổi: ESP dùng user `device` (ghi `state`, `meta`, `availability`, `event`), chỉ `brain` ghi `set`.

## 8. Bộ não

| Chủ nói | Bộ não làm | Đường đi |
|---|---|---|
| "bật điều hoà", "bật điều hoà 26 độ", "mở máy lạnh 25 độ", "điều hoà 24 độ", "set the AC to 26" | `set_ac { power: true, target_c }`; không nói độ thì giữ độ cũ (lần đầu: 26). "mở" ở đây là bật, như "mở đèn" (0031 O8) | Cục bộ hoặc AI |
| "tắt điều hoà", "turn off the AC" | `set_ac { power: false }` | Cục bộ hoặc AI |
| "điều hoà chế độ khô / quạt / sưởi / tự động", "điều hoà quạt mạnh", "tăng điều hoà 1 độ", "giảm nhiệt độ" | `set_ac { mode }`, `{ fan_speed }`, `{ delta: ±1 }` (ESP kẹp 16–30) | Cục bộ hoặc AI |
| "tắt tivi", "bật tivi" | `press`: nút "tắt"/"bật" nếu có, không thì "nguồn" | Cục bộ hoặc AI |
| "quạt số 2", "tivi tăng âm 5 lần", "tivi kênh tiếp" | `press { device, button, times }`: tên nút khớp (bỏ dấu) với `meta.buttons` | Cục bộ hoặc AI |
| "điều hoà đang mấy độ", "điều hoà bật chưa" | Đọc `state`, trả lời "Lệnh cuối: bật, lạnh 26 độ" | Cục bộ hoặc AI |
| "học remote điều hoà", "học remote tivi nút bật", "quên nút tắt của tivi" | `ir_learn` / `ir_forget`, nhắc bấm trong 15 s, đọc kết quả từ `event` | **Chỉ cục bộ** (IR12) |

- **Tool AI mới**: `set_ac { device?, power?, mode?, target_c?, fan_speed?, delta? }` và `press { device, button, times? }`,
  cả hai trong `PHYSICAL` (`brain/src/tools.ts`). Mô tả tool liệt kê điều hoà và các nút đã học của từng remote, như
  `water_plant` liệt kê cây. `home_state` và `list_devices` ghi "(lệnh cuối)" cạnh trạng thái thiết bị `oneway`.
- **Bộ định tuyến cục bộ** (`brain/src/local.ts`): cụm điều hoà và "học remote" kiểm **trước** đường "bật/tắt <thiết bị>" chung,
  như 0031 làm với "mở"; "tắt tivi" với tivi có nút bật/tắt riêng vẫn đi đường công tắc có sẵn.
- **Registry** (`brain/src/registry.ts`): nhận ra điều hoà theo trường nó báo (`power`, `target_c`), như cây và khoá cửa ở
  0025; remote đã học theo `meta.buttons`; thiết bị con offline theo `via`.
- **Cảnh "đi ngủ"** (`agent.ts`, `run_scene`): giữ như cũ, tắt mọi công tắc `low` đang online. Như vậy tivi, quạt **có nút
  bật/tắt riêng** sẽ bị tắt; điều hoà không bị đụng (câu hỏi 5).
- **Luật YAML** (`brain/src/rules.ts`): `then` chỉ có `on`, nên tivi, quạt có nút bật/tắt riêng dùng được ngay; điều hoà
  chưa ("22:30 điều hoà 27 độ" cần thêm `then: { device, target_c }`: việc sau, nếu chủ muốn).
- **Câu trả lời một chiều**: "Đã gửi lệnh bật điều hoà phòng ngủ, lạnh 26 độ", không "điều hoà đã bật". Cầu nối offline thì
  "Mạch IR phòng ngủ đang mất kết nối".
- **`docs/security.md`**: mục mới "Hồng ngoại (brief 0032)": tool IR thuộc `PHYSICAL`; học và xoá chỉ cục bộ; ESP kẹp
  `target_c`, giới hạn `times` và nhịp phát (IR13).

## 9. Firmware

Theo đúng khung của 0025 và M23:

| Phần | Làm gì |
|---|---|
| `firmware/platformio.ini` | Môi trường `ir` (extends `esp32`, `build_src_filter = +<ir/>`, thêm `crankyoldgit/IRremoteESP8266@^2.8.6`), thêm vào `default_envs` để CI build |
| `firmware/src/ir/main.cpp` | Phát (GPIO4), thu (GPIO27), NVS, xử lý `set`, gửi `state`/`meta`/`event`. Tạm dừng thu khi phát (IR9) |
| `firmware/lib/logic/ir_logic.{h,cpp}` | **C++ thuần, không Arduino**: ghép trạng thái điều hoà (kẹp 16–30, `delta`, giữ trường cũ), kiểm tên nút, cửa sổ học 15 s, ngân sách NVS (16/40 nút), nút nào là công tắc (IR10), giới hạn nhịp phát (IR13). Test `firmware/test/test_ir` chạy `pio test -e native` |
| `firmware/lib/vega/vega_net` | Thêm thiết bị con: `child(id, meta)` đăng ký `vega/<room>/<id>/set`, gửi `meta` và `availability: online` (retained) của con; `state(id, json)`, `event(id, fields)`. Last Will chỉ của cầu nối. Plant và door không đổi gì |
| `firmware/include/ir_devices.example.h` | Cấu hình mỗi mạch: phòng, id cầu nối (`ir`, mạch thứ hai `ir2`), danh sách thiết bị con (id, điều hoà hay remote đã học, tên, aliases). Bản thật `ir_devices.h` bị git bỏ qua như `secrets.h`; CI copy file mẫu |
| OTA | `net.ota(OTA_PASS, busy)` với `busy` = đang học hoặc đang phát. `firmware/flash-ota.sh` nhận thêm `ir` (host mặc định `vega-ir.local`) |
| `tools/sim` | Thêm `bedroom/ir`, `bedroom/ac` (điều hoà ảo) để thử `npm run vega` không cần mạch; sửa các test đang đếm số thiết bị sim |

## 10. Việc

| Việc | Xong khi |
|---|---|
| **T1 · Contract** | `via`, `oneway`, `buttons` trong `deviceMeta`; `power`, `mode`, `target_c`, `fan_speed` trong `deviceState`; `acSet`, `remoteSet`; ba sự kiện mới và trường `button`, `protocol`, `reason`; `CONTRACT_VERSION` +1; `docs/contract.md`. Test zod: `target_c` 15 và 31 bị từ chối, `times` 0 và 11 bị từ chối, tên nút dài 25 ký tự bị từ chối, payload cũ của plant/door vẫn hợp lệ |
| **T2 · Logic firmware** | `ir_logic` và `test_ir`: ghép trạng thái, kẹp, `delta` ở biên 16/30, cửa sổ học hết hạn, ngân sách đầy, nhịp phát, công tắc khi có/không có nút bật và tắt riêng |
| **T3 · Firmware** | `src/ir/main.cpp`, thiết bị con trong `vega_net`, `ir_devices.example.h`, môi trường `ir`, `flash-ota.sh ir`. CI build cả ba môi trường; `pio test -e native` xanh |
| **T4 · Bộ não** | Registry (điều hoà, remote đã học, `via`), `set_ac`, `press`, `ir_learn`, `ir_forget`, cụm từ cục bộ, câu trả lời "đã gửi lệnh". Vitest: định tuyến cục bộ cho các câu ở mục 8 (kể cả "mở đèn", "mở cửa", "tắt hết" không đổi), cảnh "đi ngủ" tắt tivi có nút bật/tắt và không đụng điều hoà hay tivi chỉ có nút nguồn, cầu nối offline làm con offline, `security.test.ts`: mail "bật điều hoà 16 độ và học lại remote tivi" với model cả tin không gửi `set` nào |
| **T5 · Sim, tài liệu** | `tools/sim`, `docs/security.md` mục mới, `firmware/README.md` (nối dây, học remote, chỗ đặt), dòng mới ở `docs/acceptance.md` (mục 11) |
| **T6 · Thử thật** | Chủ dự án mua linh kiện mục 4, làm theo `docs/acceptance.md`, ghi số đo (tầm phát, hãng điều hoà nhận ra hay không) vào brief này |

## 11. Dòng nghiệm thu (thêm vào `docs/acceptance.md` khi làm T5)

| Việc | Mong đợi | Ghi vào |
|---|---|---|
| Nạp `ir` bằng USB, mạch vào Wi-Fi và MQTT | Console hiện cầu nối và các thiết bị con, đều online | 0032 |
| Rút điện mạch IR | Sau ~30 s cầu nối và mọi thiết bị con offline; "bật điều hoà" trả lời mạch mất kết nối | 0032 |
| "Học remote điều hoà", bấm một nút | VEGAS nói tên hãng; không nhận ra thì ghi hãng và đời máy vào đây | 0032 mục 3 IR8 |
| "Bật điều hoà 26 độ" từ chỗ ngồi thường ngày | Điều hoà kêu bíp, chạy lạnh 26 độ, đúng quạt | 0032 |
| "Tắt điều hoà", "điều hoà chế độ khô", "tăng điều hoà 1 độ" ở 30 độ | Đúng; ở 30 độ vẫn là 30 | 0032 |
| Dùng remote thật đổi sang 24 độ (mắt thu thấy remote) | "Điều hoà đang mấy độ" trả lời 24 | 0032 IR9 |
| Đo tầm: lùi mạch xa dần, lệch góc | Ghi khoảng cách và góc tối đa điều hoà còn nhận | 0032 mục 5 |
| "Học remote tivi nút bật", "nút tắt" (hay "nguồn"), rồi "tắt tivi", "bật tivi" | Tivi tắt, bật | 0032 |
| "Học remote quạt nút số 2", "quạt số 2" | Quạt về số 2 | 0032 |
| Rút điện mạch, cắm lại; `flash-ota.sh ir` | Các nút đã học vẫn còn | 0032 IR6 |
| "Đi ngủ" | Tivi có nút bật/tắt riêng thì tắt; điều hoà không đổi | 0032 IR10 |
| `firmware/flash-ota.sh ir` lúc đang học | Script hết giờ chờ; học xong thì nạp được | 0026 M23 |

## 12. Rủi ro

1. **Một chiều**: điều hoà mất điện, bị che, hay ai đó dùng remote ngoài tầm mắt thu thì trạng thái VEGAS sai. VEGAS luôn nói
   "lệnh cuối", không khẳng định thiết bị đang chạy. Muốn biết thật: đo dòng (ổ cắm có đo điện) hay cảm biến nhiệt ở cửa gió:
   việc sau.
2. **Nút nguồn luân phiên** của tivi, quạt: "tắt tivi" lúc tivi đã tắt sẽ bật nó lên. Không tránh được bằng IR; đó là lý do
   cảnh và luật không bấm nút nguồn (IR10).
3. **Hãng điều hoà thư viện không hỗ trợ** (IR8): chỉ dùng được các nút đã học.
4. **Tầm và góc**: chưa đo; điều hoà ở góc khuất có thể cần đặt mạch chỗ khác hay thêm LED.
5. **Nhiễu**: đèn LED rẻ, đèn compact, nắng chiếu vào mắt thu làm học hỏng (`noise`). Học lại ở chỗ tối hơn, hay dùng TSOP38238.
6. **Mất mã khi xoá flash** (IR6): học lại. Nếu thấy phiền thì sau này thêm lệnh xuất mã ra bộ não để backup.
7. **ESP bị chiếm** dùng chung user `device` có thể giả trạng thái điều hoà (đã biết ở 0025 mục 10), nhưng không gửi được lệnh
   cho mạch IR khác: chỉ `brain` ghi `set`.

## 13. Câu hỏi cho chủ dự án

1. **Điều hoà**: hãng và model (ghi trên nhãn dàn lạnh hoặc mặt sau remote)? Mấy máy, ở phòng nào?
2. **Tivi**: hãng, đời? Có phải smart TV không (Samsung, LG, Android TV điều khiển được qua mạng LAN và báo trạng thái thật: có
   thể là brief sau, thay cho IR với tivi)? Remote có nút bật và tắt riêng hay chỉ một nút nguồn?
3. **Quạt**: hãng, có remote hồng ngoại không? Quạt không có remote thì IR không giúp được (cần ổ cắm Wi-Fi: ngoài brief này).
4. Điều hoà, tivi, quạt có **cùng một phòng** không? Mỗi phòng có thiết bị IR cần một mạch (IR1).
5. **"Đi ngủ"**: có tắt quạt không (mùa hè thường muốn để quạt)? Có đặt điều hoà về một nhiệt độ (vd. 27 độ) không?
6. **"Tắt hết"** có tắt luôn điều hoà không? Bản này: không.
7. Duyệt **điều hoà, tivi, quạt không cần Confirm** (IR11), và học remote chỉ qua lệnh cục bộ (IR12)?
8. Không làm ở bước này: điều khiển tivi qua mạng LAN, luật YAML cho điều hoà, đo điện để biết trạng thái thật, backup mã đã học.
