# Decision Brief 0042: ESP32 tìm Pi theo tên, trang cài Wi-Fi trên mạch, Pi 4 bền hơn

| | |
|---|---|
| **Ngày** | 2026-12-23 |
| **Trạng thái** | Đã viết code, chưa chạy trên máy thật. Chủ dự án giao việc trong đêm (làm liên tục tới 06:00, không hỏi) |
| **Dựa trên** | 0025 (mạch tưới, khoá cửa, `VegaNet`), 0032 (mạch hồng ngoại), 0026 M23 (OTA), 0013 (health, backup), báo cáo đánh giá đêm 2026-12-22 |
| **Sửa** | 0025: `MQTT_HOST` không còn phải là IP giữ cố định trong router. `docs/pi-setup.md`: bỏ yêu cầu DHCP reservation cho Pi 4 |
| **Nhánh** | `claude/esp-infra-c0e050`, từ `feat/mini-touch` (`ef19d54`) |

## 1. Vấn đề

1. **Ba mạch ESP32 ghi cứng IP của Pi.** Chủ vừa chuyển sang phòng trọ. Pi 4 giờ là `192.168.0.243` (DHCP, gateway `192.168.0.1`),
   router dùng chung nên thường không đặt được DHCP reservation. `firmware/include/secrets.h` của cả ba mạch (plant, door, ac)
   vẫn trỏ `MQTT_HOST` và Wi-Fi về nhà cũ, nên không mạch nào nối được. Lần sau router cấp IP khác cho Pi thì lại hỏng y như vậy.
2. **Pi không có đồng hồ chạy khi tắt (RTC).** Sau mỗi lần khởi động, container chạy với giờ lưu lúc tắt máy khoảng 2 phút,
   tới khi NTP trả lời. Log của khoảng đó lệch 15 giờ.
3. **Thẻ 14 GB đầy 82 %.** Journal hiện chỉ 12 MB (đọc trên Pi), nên chỗ còn lại là image Docker và dữ liệu; mỗi lần build lại để
   lại image không tên.
4. **Pillow 12.3.0 ghim trong CI** (bước `vega-mini`) có nhiều CVE.

## 2. Quyết định

### 2.1 Mạch tìm Pi bằng mDNS

- `MQTT_HOST "vega.local"` trong `secrets.example.h`. `VegaNet` thấy host kết thúc bằng `.local` thì hỏi `MDNS.queryHost` (chờ tối
  đa 1,5 giây) **trước mỗi lần thử nối MQTT**, nên Pi đổi IP thì lần nối lại sau đã có IP mới. Không tìm thấy thì dùng địa chỉ
  lần trước (nếu có), rồi thử lại theo back-off như cũ (5 giây, gấp đôi, tối đa 60 giây). IP trần hay tên DNS thường vẫn chạy
  như trước (đưa thẳng cho PubSubClient).
- **Trừ mạch khoá cửa (E1, review chéo 2026-12-23):** mạch này chỉ nối MQTT tới IP trần (`MQTT_HOST_DOOR` riêng trong
  `secrets.h`, `VegaNet::ipOnly()`), cho tới khi có TLS. mDNS không xác thực: trên Wi-Fi phòng trọ dùng chung, máy nào cũng trả
  lời `vega.local` được, rồi nhận mật khẩu MQTT của mạch khoá và gửi `{"unlock":true}`. DNS của router dùng chung cũng không
  phải của mình, nên tên DNS thường cũng bị từ chối. `MQTT_HOST_DOOR` không có dạng IP thì build dừng (`static_assert`); host lưu
  trong NVS không phải IP thì mạch không nối; trang cài Wi-Fi của mạch khoá chỉ nhận IP. Đổi lại: Pi đổi IP thì mạch khoá mất
  MQTT tới khi nhập IP mới qua trang cài Wi-Fi hay nạp lại (khoá vẫn mở bằng vân tay và nút exit). Plant và ac vẫn dùng mDNS:
  broker giả chỉ tưới cây hay bật điều hoà, và lấy được mật khẩu MQTT của mạch đó (mỗi mạch một user, ACL chỉ topic của nó).
- Pi quảng bá `vega.local` bằng `avahi-daemon`. Hostname của Pi 4 đúng là `vega` và avahi đang chạy (đọc bằng SSH ngày
  2026-12-23). `setup.sh` (bước `step_mdns`) cài avahi nếu thiếu, bật nó, và nhắc đổi `MQTT_HOST` khi hostname không phải `vega`.
- Phần thuần C++ (nhận ra tên `.local`) ở `firmware/lib/logic/net_logic.h`, có test native.

### 2.2 Trang cài Wi-Fi trên mạch

- Không vào được Wi-Fi trong **60 giây** (lúc khởi động hay sau khi mất mạng) thì mạch mở điểm phát riêng `VEGAS-<id>`, WPA2 với
  mật khẩu `PORTAL_PASS_<MẠCH>`, và trang ở `http://192.168.4.1` để nhập tên Wi-Fi, mật khẩu Wi-Fi và MQTT host.
- Lưu vào NVS (`Preferences`, namespace `vega-net`) rồi khởi động lại, **không khởi động lại khi đang tưới hay cửa đang mở** (dùng
  lại hàm "bận" của OTA). Khi khởi động, `VegaNet` đọc NVS trước, rồi mới tới `secrets.h`.
- Trang không bao giờ hiện lại mật khẩu đã lưu; ô trống nghĩa là giữ mật khẩu đang dùng. Tên Wi-Fi 1 tới 32 byte, không có ký tự
  điều khiển (tên có dấu dạng UTF-8 vẫn được); mật khẩu 8 tới 63 ký tự ASCII in được (chuẩn WPA2); host gồm 1 tới 63 ký tự
  `[A-Za-z0-9.-]`. Giá trị hiện lại trên trang được escape HTML. Mạng không mật khẩu không nhập được qua trang (dùng `secrets.h`).
- Trong lúc trang mở, mạch không thử Wi-Fi đã lưu: ESP32 đi tìm router thì nhảy kênh, điện thoại đang ở trang sẽ rớt. Không ai
  mở trang trong **5 phút** thì điểm phát tắt (tính theo lần mở trang, không theo điện thoại đang nối: điện thoại đã nối một lần
  sẽ tự nối lại mỗi khi router tắt, và giữ mạch ở ngoài Wi-Fi mãi), Wi-Fi đã lưu được thêm 60 giây (router chỉ khởi động lại thì mạch tự vào lại), rồi mở
  trang lần nữa. Ngoài ra (E2, review chéo): trong lúc trang mở mà 30 giây không ai dùng, mạch thử Wi-Fi đã lưu một lần (một lượt
  quét ngắn, không thử khi có người đang ở trang vì sẽ làm rớt điện thoại); vào được thì tắt điểm phát ngay, nên router lên lại
  thì mạch về trong khoảng 30 giây thay vì tới 5 phút. Thời gian này nằm trong `vega::PortalClock` (test native, gồm cả khi `millis()` quay vòng).
- **Mỗi mạch một mật khẩu riêng**, như `OTA_PASS_*` (M23): mạch tưới ngoài ban công ai cũng tháo được và đọc được flash, không được
  mang mật khẩu của khoá cửa. `""` là không có trang. Có thì 12 tới 63 ký tự, sai thì build báo lỗi. `secrets.h` cũ thiếu cả ba
  dòng `PORTAL_PASS_*` cũng báo lỗi, để chủ chọn rõ ràng có trang hay không.
- Tự viết, nhỏ gọn bằng `WebServer` có sẵn trong core, không thêm WiFiManager (nặng hơn, kéo thêm DNSServer). Mỗi mạch tốn
  thêm khoảng 39 KB flash: plant 66,2 %, door 66,0 %, ir 81,0 % của phân vùng app 1,25 MB (build ngày 2026-12-23, có bật trang).

### 2.3 Pi 4 bền hơn (chỉ sửa script; chủ chạy `setup.sh`)

- **Đồng hồ:** `step_time_sync` bật `systemd-time-wait-sync` và thêm drop-in `docker.service.d/vega-time-sync.conf` với
  `After=time-sync.target` (chỉ xếp thứ tự, không kéo target vào, theo systemd.special(7)). Unit đó mặc định chờ vô hạn, nên thêm
  drop-in `TimeoutStartSec=3min`: không có Internet thì sau 3 phút Docker vẫn chạy với giờ đang có. Khoá cửa, tưới cây và màn nhỏ
  phải chạy cả khi mất mạng. Không khởi động lại Docker lúc chạy `setup.sh`: có hiệu lực từ lần khởi động sau. Pi không có
  `systemd-timesyncd` (dùng chrony) thì bỏ qua bước này và in ra.
- **Journal:** `/etc/systemd/journald.conf.d/vega.conf` với `SystemMaxUse=100M`.
- **Image Docker:** timer `vega-prune.timer` chạy 04:30 Chủ nhật hằng tuần, `docker image prune -f`: chỉ xoá image không tên (bản cũ
  sau mỗi lần build lại), không bao giờ `-a`, không bao giờ xoá volume. `step_stack` vẫn dọn image và build cache cũ như trước.
- **Cảnh báo đĩa:** `health.sh` ghi `vega-health: warning: / is N% full` vào journal mỗi phút khi `/` dùng trên 85 %
  (`DISK_WARN_PCT`). Payload `vega/system/health` trong contract chưa có chỗ cho đĩa, nên **không đổi contract** (`packages/contract`
  đang có phiên khác sửa). Dòng log tới sổ log Pi 3 qua rsyslog như mọi log khác.
- **CI:** Pillow cho bước `vega-mini` thành `>=13,<14` (14 test của `infra/pi/mini-screen` qua với Pillow 13.0.0).

## 3. Rủi ro và cách giảm

| Rủi ro | Giảm |
|---|---|
| Mạch chặn 1,5 giây mỗi lần hỏi mDNS khi Pi không trả lời. Khoá cửa không quét vân tay trong lúc đó | Chỉ hỏi giữa hai lần thử MQTT (5 tới 60 giây một lần). Nút exit chạy task riêng nên không bị chặn. Dòng "Tắt Pi 4" ở mục 7 của `acceptance.md` giờ có thể chậm tới khoảng 4,5 giây thay vì 3 |
| Mạng chặn multicast (một số router dùng chung bật cách ly khách) thì `vega.local` không phân giải | Mạch dùng địa chỉ lần trước. Không có thì vào trang cài Wi-Fi ghi IP trần |
| Kẻ phá Wi-Fi nhà (deauth) 60 giây làm mạch mở điểm phát. Ai có `PORTAL_PASS` của mạch đó trỏ được nó sang broker khác: broker giả gửi lệnh `set` (với khoá cửa là mở cửa) và nhận mật khẩu MQTT của mạch | WPA2 với mật khẩu riêng từng mạch, ≥ 12 ký tự. Khoá cửa nên để `PORTAL_PASS_DOOR ""` nếu không cần, đổi mạng thì nạp USB |
| `systemd-time-wait-sync` chờ quá lâu khi mất Internet | Trần 3 phút |
| Dọn image xoá nhầm thứ đang dùng | Chỉ image không tên (dangling). Volume không bao giờ bị đụng |

## 4. Việc sau (chưa làm)

- **Ghi vào `docs/security.md`** (đêm nay không được sửa file đó): mạch khoá cửa không dùng mDNS hay DNS (E1), và broker giả
  trên mạng dùng chung lấy được mật khẩu MQTT của plant và ac.
- **MQTT 1883 vẫn không mã hoá** trên LAN, và mạng phòng trọ là mạng dùng chung: ai cùng Wi-Fi cũng nghe được mật khẩu MQTT của
  mạch và lệnh mở cửa. Việc sau: listener TLS 8883 trên mosquitto (chứng chỉ tự ký, CA nạp vào firmware), các mạch chuyển sang
  `WiFiClientSecure`. Có TLS (mạch kiểm chứng chỉ của Pi) thì mạch khoá cửa mới quay lại dùng `vega.local`. Cần đo flash của mạch `ir` (đang 81 %) và đụng `infra/pi/mosquitto/`.
- **Trường đĩa trong contract:** thêm `disk_pct` (tuỳ chọn) vào `systemHealth` khi phiên đang sửa contract xong, để bộ não báo lên
  Telegram thay vì chỉ ghi log.
- **Thêm `infra/pi/tests/setup-net-test.sh` vào job `shell` của CI** (lệnh `shellcheck` và một bước `bash`). Đêm nay chỉ được sửa
  phần Pillow trong `ci.yml`.
- `shellcheck` 0.11 báo SC2059 (mức info) ở hàm `mipi_dbi_fw` có sẵn trong `setup.sh`. Bản trên CI không báo; không sửa ở đây.

## 5. Kiểm tra

- `pio run -e plant -e door -e ir`: qua, có bật trang và không có trang (`PORTAL_PASS_* ""`, như CI). `PORTAL_PASS_DOOR "short"`:
  build dừng ở `static_assert`. `secrets.h` thiếu `PORTAL_PASS_*`: build dừng ở `#error`.
- `pio test -e native`: 6 bộ test qua, gồm `test_net` mới (10 test).
- `bash -n` và `shellcheck -x` cho `setup.sh`, `health.sh` và hai test. `infra/pi/tests/setup-net-test.sh` (mới) và
  `infra/tests/health-test.sh` qua. Các test shell khác trong `infra/pi/tests` và `infra/tests` cũng qua, trừ `backup-roundtrip.sh`
  vì máy build không có `age` (không liên quan thay đổi này).
- Chưa chạy trên mạch hay Pi thật: các dòng nghiệm thu ở `docs/acceptance.md` mục 7b.

## 6. Chủ dự án cần

1. Điền `secrets.h` mới (Wi-Fi phòng trọ, `MQTT_HOST "vega.local"`, `MQTT_HOST_DOOR` là IP hiện tại của Pi, ba `PORTAL_PASS_*`) và nạp USB một lần cho từng mạch
   (`firmware/README.md`, mục "Tìm Pi theo tên và trang cài Wi-Fi").
2. Trên Pi 4: `cd ~/vega && git pull && sudo infra/pi/setup.sh`, rồi `sudo reboot` một lần để thấy Docker chờ NTP.
3. Chọn: khoá cửa có trang cài Wi-Fi không (rủi ro ở mục 3).
