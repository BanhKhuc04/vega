# Decision Brief 0021: M2 thiết bị thật bằng Zigbee, sổ thiết bị và luật YAML (phần bộ não)

| | |
|---|---|
| **Ngày** | 2026-11-28 |
| **Trạng thái** | Đã merge (PR #32, 2026-12-04), chưa chạy trên phần cứng thật. Trước đó: Đang làm. Chủ dự án yêu cầu làm hết lộ trình ngay (0012, 0016) |
| **Dựa trên** | 0002 (M2: luật YAML, rút internet luật vẫn chạy), 0012 (R3 Zigbee cho thiết bị mua sẵn), 0016 (T2: Pi 4 chỉ làm phần bộ não; P3.3: Zigbee2MQTT và dò Bluetooth chạy trên Pi 3, đẩy vào broker của Pi 4) |
| **Sửa** | 0002 mốc M2: thiết bị mua sẵn đi qua Zigbee2MQTT thay vì node ESP tự làm (ESP chỉ cho thứ phải tự làm, R3). Cảnh "đi ngủ" và IR không nằm trong mốc này |
| **Nhánh** | `feat/m2-zigbee`, từ `main` |

## 1. Vấn đề

Thiết bị trong VEGA hiện chỉ là ESP tự làm, nói thẳng hợp đồng `vega/<room>/<id>/*`. Thiết bị Zigbee mua sẵn (nút bấm, cảm biến cửa,
chuyển động, nhiệt độ, ổ cắm, bóng đèn) đi qua Zigbee2MQTT, vốn có định dạng riêng: `zigbee2mqtt/<tên>` với JSON kiểu
`{"state":"ON"}`, `{"occupancy":true}`, `{"action":"single"}`. Bộ não chưa hiểu định dạng đó, và cũng chưa có luật nào chạy tự động
("bấm nút thì bật đèn"). Theo 0016, Zigbee2MQTT chạy trên Pi 3 (script cài là việc của P3.3), còn **dịch và quyết định vẫn ở Pi 4**.

## 2. Quyết định

| # | Quyết định |
|---|---|
| Z1 | **Bộ não dịch hai chiều** giữa `zigbee2mqtt/<tên>` và `vega/<room>/<id>/{meta,state,availability,set}` (`brain/src/zigbee.ts`). Màn hình, bộ định tuyến cục bộ và tool của LLM thấy thiết bị Zigbee y như thiết bị ESP, không cần sửa gì thêm |
| Z2 | **Sổ thiết bị** `infra/pi/devices.yaml`: tên Zigbee2MQTT (friendly name) → `room`, `id`, `kind`, và tuỳ chọn `room_name`, `name`, `aliases`, `risk`. Thiết bị chưa có trong sổ thì bị bỏ qua (log một lần: "thêm vào devices.yaml"). Tên không được chứa `/`, `+`, `#` (ACL bên dưới dùng `+`) |
| Z3 | **Không đổi `packages/contract`.** Mỗi `kind` dùng trường đã có (mục 3). Nút bấm và cảm biến cửa không có trường trong hợp đồng: chúng chỉ đi vào bộ luật ngay trong bộ não, còn trên `vega/` chỉ có `meta` và `availability` (đếm vào lưới thiết bị). `meta.kind` của thiết bị Zigbee là `other` |
| Z4 | **Chỉ gửi lệnh `set` cho `light`, `plug`, `switch`.** `vega/<room>/<id>/set` của cảm biến bị bỏ qua. `risk` đi nguyên vào `meta`: thiếu `risk` thì như hợp đồng nói, coi là `high` (phải xác nhận trên màn) |
| Z5 | **Mất cầu nối:** `zigbee2mqtt/bridge/state` báo `offline` (Last Will của Zigbee2MQTT khi Pi 3 sập) thì mọi thiết bị trong sổ chuyển `offline`. Thiết bị gửi tin thì coi là `online`. **Cấu hình Zigbee2MQTT cần** (việc của P3.3): `availability: { enabled: true }` và `device_options: { retain: true }`. Không retain thì bộ não khởi động sau khi bóng đèn báo trạng thái sẽ không biết đèn đang bật hay tắt (test end-to-end đã bắt được lỗi này); lần bấm nút cũ được retain thì bộ não bỏ qua (Z8) |
| Z6 | **Luật YAML** `infra/pi/rules.yaml`, chạy trong bộ não (`brain/src/rules.ts`), không cần internet. Một luật là **khi → thì** (mục 4). Luật sai cú pháp hay sai kiểu thì bị bỏ qua kèm log, các luật khác vẫn chạy; bộ não không bao giờ dừng vì file luật |
| Z7 | **Luật không bật tắt thiết bị `risk: high`** (hợp đồng: thiết bị đó cần chủ xác nhận trên màn). Luật như vậy bị bỏ qua lúc chạy, có log |
| Z8 | **Luật chỉ chạy khi giá trị đổi**, không chạy lại khi broker gửi lại tin cũ (retained) sau khi kết nối lại. Riêng `action` của nút bấm là sự kiện: mỗi lần bấm là một lần chạy, trừ tin retained |
| Z9 | **User MQTT mới** trong `infra/pi/mosquitto/acl`, `.env.example` và bước tạo user của `infra/pi/setup.sh`: `zigbee` (Zigbee2MQTT: ghi `zigbee2mqtt/#`, đọc `zigbee2mqtt/+/set`, mật khẩu `MQTT_ZIGBEE_PASS`). User `brain` được đọc `zigbee2mqtt/#` và ghi `zigbee2mqtt/+/set`. User `ble` của bộ dò điện thoại (ghi `vega/home/ble/#`, `MQTT_BLE_PASS`) do PR của P3.2–P3.4 (brief 0024) thêm, không thêm hai lần. Pi 3 dùng đúng các tên này |
| Z10 | **Bật bằng biến môi trường:** `DEVICES_FILE` và `RULES_FILE`. Trên Pi, compose gắn hai file trong `infra/pi/` vào container (chỉ đọc). Không đặt biến thì không có cầu Zigbee và không có luật, như trước. Sửa file xong thì khởi động lại `vega-brain` |
| Z11 | **Thử trên PC:** `npm run vega` (và `npm run sim -- --zigbee`) có thêm thiết bị Zigbee giả đúng tên trong `devices.yaml`: nút hành lang, đèn hành lang, cảm biến chuyển động, cửa trước, cảm biến nhiệt độ bếp. Gõ `press`, `press double`, `motion`, `door open`, `door close` vào terminal |

## 3. Sổ thiết bị và cách dịch

```yaml
# infra/pi/devices.yaml: tên trong Zigbee2MQTT → thiết bị VEGA
Hallway light:
  room: hallway
  id: light
  kind: light
  room_name: Hallway
  aliases: [đèn hành lang, hallway light]
  risk: low
```

| `kind` | Zigbee2MQTT gửi | Bộ não đăng trên `vega/` | Bộ luật thấy |
|---|---|---|---|
| `light`, `plug`, `switch` | `{"state":"ON"}` | `state {on: true}`; `set {on}` → `zigbee2mqtt/<tên>/set {"state":"ON"}` | `on` |
| `motion` | `{"occupancy":true}` | `state {presence: true}` | `presence` |
| `climate` | `{"temperature":28.4,"humidity":70,"co2":900}` | `state {temp_c, humidity, co2_ppm}` | (không có trigger nhiệt độ ở M2) |
| `contact` | `{"contact":false}` (Zigbee2MQTT: `true` là đóng) | chỉ `meta`, `availability` | `contact: open` / `closed` |
| `button` | `{"action":"single"}` | chỉ `meta`, `availability` | `action: single` (hoặc `double`, `hold`…) |

Các trường khác (pin, linkquality, brightness…) bị bỏ qua. Giá trị ngoài khoảng của hợp đồng (ví dụ `temperature: 200`) thì bỏ cả tin.
`availability` của Zigbee2MQTT nhận cả dạng `{"state":"online"}` lẫn chuỗi `online`.

## 4. Luật

```yaml
# infra/pi/rules.yaml
- name: Nút hành lang bật/tắt đèn
  when: { device: hallway/button, action: single }
  then: { device: hallway/light, on: toggle }

- name: Có người đi qua lúc đêm thì sáng đèn 5 phút
  when: { device: hallway/motion, presence: true, between: "22:00-06:00" }
  then: { device: hallway/light, on: true, for_min: 5 }
```

| Phần | Cho phép |
|---|---|
| `when.device` | `room/id` của bất kỳ thiết bị nào (Zigbee hay ESP, cả `home/ble` của Pi 3) |
| trigger (đúng một) | `action: <chuỗi>`, `contact: open \| closed`, `presence: true \| false`, `on: true \| false` |
| `when.between` | tuỳ chọn, `"HH:MM-HH:MM"` giờ địa phương, qua nửa đêm được |
| `then` | một hành động hoặc danh sách: `device`, `on: true \| false \| toggle`, tuỳ chọn `for_min` (1–720): sau ngần ấy phút đặt lại trạng thái ngược. Trigger lại trong lúc chờ thì tính lại từ đầu |

M16 (brief 0022) thêm trigger giờ cố định và luật do VEGA gợi ý, cùng định dạng này.

## 5. Xong khi

1. Bấm nút Zigbee **giả lập** (`npm run vega`, gõ `press`) thì đèn hành lang bật qua bộ não: `zigbee2mqtt/Hallway button` →
   luật → `vega/hallway/light/set` → `zigbee2mqtt/Hallway light/set` → đèn giả báo `ON` → `vega/hallway/light/state {on: true}`.
   Có test end-to-end trên broker trong tiến trình.
2. Test cho: dịch từng `kind` hai chiều, sổ thiết bị sai (trùng `room/id`, tên có `/`, `kind` lạ), cầu nối mất, luật (toggle,
   `between` qua nửa đêm, `for_min`, chỉ chạy khi đổi, bỏ qua retained, không đụng thiết bị `high`, luật sai không làm hỏng luật khác).
3. Rút internet thì luật vẫn chạy (luật chỉ cần broker và bộ não, không gọi gì ra ngoài).
4. `npm test`, `npm run lint`, `npm run check`, shellcheck của `setup.sh` xanh.

**Chưa thử trên phần cứng thật:** chưa có USB Zigbee và thiết bị Zigbee. Tên trường lấy theo tài liệu Zigbee2MQTT 2.x. Khi có thiết bị
thật, kiểm lại từng loại (đặc biệt `action` của nút và `contact` của cảm biến cửa) và sửa bảng mục 3 nếu khác.

## 6. Ngoài phạm vi

- Cài Zigbee2MQTT và bộ dò Bluetooth trên Pi 3 (P3.3, phiên khác).
- Độ sáng, màu đèn, rèm, điều hoà; trigger theo ngưỡng nhiệt độ hay CO₂ (M16 làm phần bất thường).
- Sửa luật bằng giọng nói hay trên màn; tự đọc lại file khi sửa (khởi động lại `vega-brain`).
- Cảnh "đi ngủ" và IR của 0002.

## 7. Rủi ro

1. **Tên trường khác giữa các hãng** (ví dụ nút gửi `1_single`). Luật so chuỗi `action` nguyên văn nên vẫn viết được luật; chỉ cần
   xem log Zigbee2MQTT để biết chuỗi.
2. **Đổi friendly name trong Zigbee2MQTT** làm thiết bị "biến mất" khỏi VEGA. Log báo tên lạ; sửa `devices.yaml` theo.
3. **Hẹn giờ `for_min` mất khi bộ não khởi động lại** trong lúc chờ: đèn sẽ không tự tắt. Chấp nhận ở M2.
4. **Pi 3 sập thì mọi thiết bị Zigbee offline** (Z5). Luật dùng thiết bị ESP vẫn chạy.

## 8. Chủ dự án cần

1. Mua USB Zigbee coordinator và thiết bị Zigbee (0012 mục 7.2), khi P3.3 cài xong thì ghép đôi và đặt tên đúng như `devices.yaml`
   (hoặc sửa file theo tên đã đặt).
2. Sau khi merge: chạy lại `infra/pi/setup.sh` để có mật khẩu `MQTT_ZIGBEE_PASS` và user mới, rồi chép mật khẩu sang Pi 3 khi
   P3.3 hỏi.
