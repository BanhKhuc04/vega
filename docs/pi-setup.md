# Cài VEGAS lên Raspberry Pi 3

Mục tiêu: trên Pi, kiosk Chromium mở màn VEGAS ở mức `css`, dữ liệu đi qua Mosquitto có mật khẩu, `vega-brain` (M1) trả lời
lệnh từ thanh lệnh.
Script `infra/pi/setup.sh` và `infra/pi/docker-compose.yml` được viết và kiểm tra cú pháp (`bash -n`, `shellcheck`,
`docker compose config`) **ngoài Pi**; lần chạy thật đầu tiên là của chủ dự án.

## Chuẩn bị

- Raspberry Pi OS Lite **64-bit** (Bookworm), thẻ nhớ ≥ 16 GB (khuyến nghị SSD qua USB), Ethernet hoặc Wi-Fi, màn hình HDMI.
- SSH vào Pi, `git clone` repo này (hoặc `rsync`).
- Pi và PC cùng mạng LAN. **Không** forward cổng 1883, 9001, 8080 ra internet (chưa có TLS).
- **Pi 4 không cần IP cố định cho các mạch ESP32** (brief 0042): mạch tìm Pi theo tên `vega.local` qua mDNS (`avahi-daemon`,
  `setup.sh` bật), nên router cho Pi IP khác cũng không sao. Giữ hostname của Pi là `vega`, hoặc đổi `MQTT_HOST` trên mạch thành
  `<hostname>.local`. Mạch nạp trước brief 0042 còn ghi IP cũ: nạp lại một lần (`firmware/README.md`). DHCP reservation vẫn
  nên đặt nếu router cho phép. Pi 3 vẫn cần IP cố định khi làm DNS (P3.2).
- **Tailscale** trên Pi và PC (khuyến nghị): từ M1, dashboard (8080) và MQTT (1883) chỉ nghe ở `localhost` và địa chỉ
  Tailscale của Pi, không nghe ở LAN; WebSocket MQTT (9001) chỉ `localhost`, trình duyệt đi qua `/mqtt` (`docs/security.md`). Cài Tailscale trước khi chạy `setup.sh` để script tự điền `TAILSCALE_IP`.

## Cài

```bash
cd vega
./infra/pi/setup.sh --dry-run        # xem trước sẽ làm gì, không đổi gì
sudo ./infra/pi/setup.sh             # cài Docker, zram, tạo mật khẩu, bật stack, cài kiosk
sudo reboot                          # kiosk lên sau khi khởi động lại
```

Chạy lại `setup.sh` sau khi cập nhật code (xem "Cập nhật" bên dưới: image tải từ CI): nếu kiosk đang chạy (không có `--mini-screen`), script khởi động lại `vega-kiosk.service` để màn hình nạp bản dashboard mới.

`setup.sh` chạy lại được nhiều lần (idempotent): chỉ làm bước còn thiếu, giữ nguyên `.env` đã có.

Các bước và nơi chỉnh:

| Bước | Chi tiết |
|---|---|
| Docker | cài bằng script chính thức nếu chưa có; bật `docker.service` |
| zram | `zram-tools`, zstd, 50% RAM (`/etc/default/zramswap`) |
| Bí mật | tạo `infra/pi/.env` (quyền 600, **không commit**) với mật khẩu ngẫu nhiên cho mọi user MQTT (bảng dưới) và token trang quản trị |
| Tailscale | điền `TAILSCALE_IP` trong `.env` bằng `tailscale ip -4` (trống = dashboard chỉ mở được trên chính Pi) |
| Bộ não | tạo `infra/pi/brain.env` (quyền 600, **không commit**) từ `brain.env.example`: nhà cung cấp AI, trần chi phí ngày. Để `LLM_ROUTER=none` thì chỉ chạy lệnh cục bộ |
| Mosquitto | `mosquitto/passwd` dựng lại từ `.env`; ACL ở `mosquitto/acl` |
| Stack | `infra/pi/docker-compose.yml`: `mosquitto` (64 MB), `vega-brain` (256 MB, SQLite ở volume `brain-data`), `vega-ui` nginx (48 MB), `vega-voice` Piper (768 MB, giọng nói có sẵn trong image ~130 MB), `restart: unless-stopped` |
| HTTPS | `tailscale serve --bg http://127.0.0.1:8080`: trang có `https://<tên-máy>.<tailnet>.ts.net`, để trình duyệt cho dùng mic (M5). Cần bật **MagicDNS** và **HTTPS Certificates** trong trang quản trị Tailscale trước; thiếu thì script báo và đi tiếp |
| Journal | `/etc/systemd/journald.conf.d/vega.conf`: `Storage=persistent`, `SystemMaxUse=100M`. Log còn lại sau khi mất điện hay reboot (`journalctl -b -1`); tên file xếp sau `40-rpi-volatile-storage.conf` của Raspberry Pi OS nên thắng nó |
| Dọn đĩa | mỗi lần deploy và Chủ nhật 04:30 (timer `vega-prune`): `docker image prune -f` (chỉ image không tên) và `docker builder prune -f --keep-storage 1GB` (cache build không quá 1 GB). Không bao giờ đụng volume hay image `:prev` |
| RAM container | `cgroup_enable=memory` thêm vào cuối dòng `/boot/firmware/cmdline.txt` (bản cũ giữ ở `cmdline.txt.before-vega`), chỉ khi `mem_limit` của `vega-voice` đã ≥ 768m (RSS thật 553 MB) và của `vega-brain` ≥ 256m (107 MB, thêm worker ghi `brain.db`). **Cần reboot** mới có hiệu lực: script in "NEEDS A REBOOT" và không tự reboot. Sau reboot **chạy lại `setup.sh` một lần**: container tạo lúc cgroup còn tắt không có giới hạn (Docker bỏ đi), script thấy và tạo lại chúng. Khi đó `docker stats` hiện giới hạn trong compose. Bỏ: xoá chữ đó khỏi `cmdline.txt` rồi reboot |
| Lỗi đĩa gốc | `tune2fs -e remount-ro` trên ext4 của `/`: gặp lỗi hệ thống file thì chuyển sang chỉ-đọc ngay, không ghi tiếp lên dữ liệu hỏng. Có hiệu lực ngay, không reboot. Bỏ: `ROOT_FS_ERRORS=continue` trong `.env` rồi chạy lại `setup.sh` |
| Tự chữa | `health.sh` (mỗi phút) thấy `vega-brain` unhealthy 3 phút liền thì nhờ `ops.sh` restart nó, cách nhau ít nhất 60 s; một dòng `vega-ops: restarting vega-brain (vega-health-…)` trong `journalctl -u vega-health` |
| Kiosk | `cage` + Chromium, unit `vega-kiosk.service`, mở `http://localhost:8080/?quality=css&player=1` (`player`: nhạc tự phát ở màn này, brief 0031) |

Hai điều dễ vấp khi làm tay (gặp ngày 2026-12-25, trong `~/vega/infra/pi`):

- Sau lần reboot đầu tiên có `cgroup_enable=memory`, container tạo từ trước vẫn **chưa có trần RAM** cho tới khi được tạo lại.
- `docker compose up` gõ tay làm mất `VEGA_COMMIT` (trang quản trị và `--rollback` cần nó). Tạo lại đúng cách, xử lý cả hai:
  `sudo env VEGA_COMMIT=$(git rev-parse --short=12 HEAD) docker compose up -d --no-build --force-recreate`

Biến môi trường tùy chọn của script: `KIOSK_URL`, `KIOSK_USER` (mặc định `vega-kiosk`, một user hệ thống riêng
không có sudo, không thuộc nhóm docker, script tự tạo). Đừng đặt nó là tài khoản quản trị: trên Raspberry Pi OS user đầu tiên có
sudo không cần mật khẩu, nên trình duyệt kiosk (tải YouTube, bản đồ) chạy bằng user đó chỉ cách quyền root một bước.
`--no-kiosk` bỏ qua phần kiosk. `--build` build image trên Pi thay vì tải từ CI. `--mini-screen` thay màn HDMI bằng màn SPI 2.8" và nút xoay của hộp homeserver
(trang `/mini`, nối dây và sửa lỗi: `docs/mini-screen.md`).

## MQTT: người dùng và quyền

| User | Quyền | Dùng cho |
|---|---|---|
| `brain` | đọc/ghi `vega/#` | bộ não (M1), công cụ `npm run sim` / `npm run scene` |
| `ui` | đọc đúng các topic dashboard đăng ký (`DASHBOARD_SUBSCRIPTIONS`: trạng thái, meta, sự kiện, cảnh, `/status`; không có câu trả lời của PC, brief 0040), ghi `vega/system/command` | dashboard. Mật khẩu này nằm trong `/config.js` nên ai mở được dashboard đều thấy: vì vậy nó không ghi được gì khác, và dashboard chỉ mở được qua `localhost`/Tailscale |
| `plant`, `door`, `ac` | mỗi user chỉ ghi `state`, `meta`, `availability`, `event`, `diag` và đọc `set` của mạch mang đúng id đó (`vega/+/<id>/…`) | ba mạch ESP32: tưới cây, khoá cửa, điều hoà. Mạch này bị lấy mất thì không giả được mạch khác |
| `health` | chỉ ghi `vega/system/health`, `vega/system/backup` | `health.sh`, `backup.sh` (M8) |
| `phone` | ghi `owntracks/vega/+`, đọc `owntracks/vega/+/cmd` | app OwnTracks trên điện thoại (M8) |
| `watch` | đọc `vega/system/health`, ghi `vega/system/watch` | người gác trên Pi 3 (M10) |
| `agent` | ghi `vega/system/command`, `vega/desk/core/state`; đọc `vega/system/events/command_result` | `pc-agent` trên PC, và tai vệ tinh trên Pi 3 (P3.4) |
| `ble` | chỉ ghi `vega/home/ble/#` | bộ dò iPhone bằng Bluetooth trên Pi 3 (P3.3) |

Mật khẩu: `grep MQTT_ infra/pi/.env`.

## Kiểm tra sau khi cài

```bash
docker compose -f infra/pi/docker-compose.yml --env-file infra/pi/.env ps      # 4 container
curl -s -o /tmp/hi.wav -w '%{http_code} %{content_type}\n' 'http://localhost:8080/voice/tts?text=Xin%20ch%C3%A0o&lang=vi'   # 200 audio/wav
curl -s http://localhost:8080/voice/stt                                        # {"on":true} khi brain.env có STT_API_KEY
tailscale serve status                                                         # https://….ts.net -> http://127.0.0.1:8080
docker compose -f infra/pi/docker-compose.yml --env-file infra/pi/.env logs vega-brain | tail   # "connected to mqtt://mosquitto:1883"
curl -s http://localhost:8080/config.js                                        # source: "mqtt"
```

Từ PC (cùng LAN), bắn một cảnh vào broker của Pi: màn Pi và mọi tab dashboard trên PC cùng đổi.

```bash
MQTT_URL=mqtt://<ip-tailscale-pi>:1883 MQTT_USER=brain MQTT_PASS=<mật khẩu brain> npm run scene -- briefing
```

Mở dashboard trên PC bằng `http://<ip-tailscale-của-pi>:8080/` (mức `full`) để xem cùng một cảnh với Pi. Gõ
`phòng mấy độ, bật đèn giúp` trên thanh lệnh để thử bộ não (cần thiết bị thật, hoặc chạy `npm run sim` trỏ vào broker của Pi).

Thử giọng nói (M5): trên PC hoặc điện thoại trong tailnet, mở `https://<tên-máy-pi>.<tailnet>.ts.net`, giữ nút mic nói "phòng mấy
độ", thả ra: VEGAS hiện câu bạn nói, trả lời và đọc to bằng giọng tiếng Việt.

Thử camera (M7, M7.1): cắm camera USB, kiểm tra `ls /dev/video0` và `v4l2-ctl --list-formats-ext` (cần MJPEG). Gõ "xem camera":
màn Vision chạy video trực tiếp (log `vega-vision` ghi `[vision] camera on`). Đặt `LLM_VISION` trong `brain.env` (README, mục M7),
`sudo ./infra/pi/setup.sh`, rồi hỏi "trên bàn có gì?". Log bộ não ghi `[vision] camera /hostdev/video0 ready`. Camera ở số khác (`/dev/video2`…): đặt `CAMERA_DEVICE=/hostdev/video2` trong `infra/pi/.env`. Nhóm `video` của
máy khác 44: đặt `VIDEO_GID` (xem `getent group video`).

## Backup (M8)

`setup.sh` cài `age` và `rclone`, tạo khoá backup và **in khoá bí mật đúng một lần**. Lưu ngay vào trình quản lý mật khẩu **và** thành
file `vega-backup-key.txt` trên PC. Pi chỉ giữ khoá công khai (`AGE_RECIPIENT` trong `.env`): ai lấy được thẻ nhớ hay file backup cũng
không đọc được.

- Mỗi đêm 03:30 (timer `vega-backup`): một file `vega-YYYYMMDD-HHMMSS.tar.gz.age` trong `BACKUP_DIR` (mặc định `/var/backups/vega`,
  nên đặt trên SSD), giữ 14 bản.
- Chạy tay và xem kết quả: `sudo ./infra/pi/backup.sh`, `systemctl list-timers 'vega-*'`, `journalctl -u vega-backup`.
- **Một bản ra khỏi Pi (khuyên dùng):** `rclone config` → tạo remote `gdrive` loại Google Drive (làm theo hướng dẫn trên màn hình, đăng
  nhập trên PC khi rclone hỏi) → thêm `RCLONE_REMOTE=gdrive:vega-backups` vào `infra/pi/.env`. Không đặt thì backup chỉ nằm trên Pi và
  trang quản trị ghi "chỉ trên Pi".
- Thử giải mã một lần ngay sau khi cài, trên PC: `age -d -i vega-backup-key.txt vega-….tar.gz.age | tar -tzf -`.

## Cập nhật: image từ CI, không build trên Pi

```bash
cd ~/vega && git pull && sudo ./infra/pi/setup.sh    # khoảng 2–5 phút: tải image của đúng commit này
```

CI (`.github/workflows/ci.yml`, job `images`) build 4 image `vega-brain`, `vega-ui`, `vega-voice`, `vega-vision` cho arm64
trên máy arm64 của GitHub và đẩy lên `ghcr.io/banhkhuc04/vega-<tên>:<commit đầy đủ>` sau mỗi lần push vào `main` (PR chỉ
build, không đẩy). `setup.sh` tải image của commit đang checkout, gắn tag `vega-<tên>:local` rồi `up -d --no-build`. Pi không
còn build 10–20 phút và ghi hàng GB lên thẻ mỗi lần deploy.

- **CI chưa xong:** commit đã nằm trong `origin/main` mà image chưa có thì script chờ, thử lại mỗi 30 s, tối đa 15 phút
  (`VEGA_PULL_WAIT=<giây>` để đổi), rồi dừng. Một job CI thường xong trong 5–10 phút.
- **Không tải được image** (mất mạng, GHCR từ chối, commit của một nhánh mà CI không đẩy): script dừng và báo lỗi, stack đang
  chạy vẫn chạy, không tự build. Chạy lại khi có mạng. Chạy lại trên đúng commit đang chạy thì không cần mạng để lấy image.
- **Chỉ build tại chỗ** (10–20 phút) khi có `--build`, hoặc checkout có sửa đổi chưa commit ngoài `infra/` và `docs/` (image của
  CI không có chúng).

```bash
sudo ./infra/pi/setup.sh --build     # bỏ qua GHCR, build cả 4 image trên Pi (thử một nhánh hay code sửa trên Pi)
```

- Image công khai (repo công khai): chỉ chứa những gì đã commit. `.dockerignore` bỏ `infra/` và mọi `.env`, `brain.env`,
  `google-token.json`, `*.db`, `secrets.h`; bí mật đến từ `infra/pi/.env` và `brain.env` lúc chạy. Model (giọng Piper,
  YOLOX, DINOv2) được tải lúc build trên CI và giữ trong cache lớp (`type=gha`), không tải lại mỗi lần.
- Fork của repo: `sudo VEGA_REGISTRY=ghcr.io/<owner> ./infra/pi/setup.sh`.
- Lần đầu trên GitHub (chủ repo làm một lần): sau lần push vào `main` đầu tiên, vào **Profile › Packages**, mở từng gói
  `vega-brain`, `vega-ui`, `vega-voice`, `vega-vision` › **Package settings** › **Change visibility** › **Public** (Pi tải
  không cần đăng nhập). Gói chưa public thì Pi nhận "denied" và script dừng (`--build` để build tại chỗ).

## Lùi về bản trước (rollback)

Mỗi lần `setup.sh` deploy bản mới (tải hay build), nó gắn tag các image đang chạy thành `:prev` (`vega-brain:local` → `vega-brain:prev`, chỉ image
VEGAS tự build) và ghi commit của chúng vào `VEGA_COMMIT_PREV` trong `.env`. `:prev` luôn là
bản **chạy tốt** gần nhất trước đó: nếu lúc deploy có container đã dừng, unhealthy hay chưa kịp healthy thì `:prev` cũ được giữ
(script in ra container nào). Chạy lại `setup.sh` trên cùng commit cũng giữ nguyên `:prev`. Bản mới lỗi thì:

```bash
cd ~/vega && sudo ./infra/pi/setup.sh --rollback     # khoảng 1 phút: gắn :prev về :local, up -d không build, không cần mạng
```

- Trang quản trị › Hệ thống hiện commit cũ. Kiosk đang chạy thì được khởi động lại để nạp dashboard cũ.
- Chỉ các container lùi lại. Checkout, `setup.sh`, `health.sh`, `ops.sh` và màn mini vẫn là bản mới. Muốn giữ hẳn bản cũ:
  `git checkout <VEGA_COMMIT_PREV>` rồi chạy lại `setup.sh`. Muốn quay về bản vừa rời: `sudo ./infra/pi/setup.sh` trên
  checkout chưa đổi; `--rollback` đã giữ image của nó thành `:next` nên không tải, không build.
- Lần deploy đầu tiên sau khi có tính năng này chưa có `:prev` (chưa có gì để lùi). Image `:prev` chiếm thêm đĩa: chỉ các lớp khác bản
  mới, thường vài trăm MB.

### Diễn tập lùi bản

Đã chạy trên máy arm64 của GitHub với đúng image của Pi (2026-12-25), chưa chạy trên Pi. Dành 10 phút, tránh 03:30 (backup) và
04:30 Chủ nhật (dọn image), không ai khác đang deploy.

1. Chỉ xem. Dừng lại nếu thiếu một `:prev`, `VEGA_COMMIT_PREV` trống, đĩa trên 80 % hay backup đêm qua lỗi:

   ```bash
   cd ~/vega && git status -sb && git rev-parse --short=12 HEAD
   sudo docker ps && sudo docker images | grep vega-
   sudo grep '^VEGA_COMMIT_PREV=' infra/pi/.env
   df -h / && systemctl status vega-backup.service --no-pager | head -5
   ```

2. Lùi: `sudo ./infra/pi/setup.sh --rollback`.
3. Kiểm: trang quản trị › Hệ thống hiện commit cũ, `sudo docker ps` đủ 5 container, hỏi "mấy giờ rồi", một món trong danh sách ghi
   từ trước vẫn còn.
4. Quay lại: `sudo ./infra/pi/setup.sh` (không đổi checkout). Kiểm lại như bước 3, lần này là commit mới.

- **Đụng tới:** `vega-brain`, `vega-ui`, và `vega-voice`/`vega-vision` nếu image của chúng khác nhau. Volume (`brain.db`, dữ liệu MQTT)
  giữ nguyên. Mosquitto chỉ khởi động lại ở bước 4, như mọi lần deploy.
- **VEGAS vắng mặt:** 1–4 giây mỗi chiều trên máy GitHub. Trên Pi ước khoảng 1 phút, thêm tối đa 2 phút nếu thẻ SD khựng lúc brain dừng.
- **Có thể mất:** đoạn trò chuyện đang dở, thẻ đang chờ "có", lệnh gửi đúng lúc đó. Dữ liệu bản mới ghi vẫn còn, bản cũ chỉ không hiện
  phần nó chưa biết.

## Thẻ SD chậm: deploy không được làm đơ Pi

Đo trên Pi 4 ngày 2026-12-24, lúc `setup.sh` tải image: thẻ "SD16G" sản xuất 06/2018 ghi khoảng **2 MB/s**; mỗi lần ghi
chờ trung bình **4,7 s** (227 lần ghi cộng lại 1.072 s chờ trong 12 s, tức gần 90 lần ghi xếp hàng cùng lúc); iowait
**60 %**, 7 tiến trình bị chặn; kernel báo "dockerd blocked for more than 120/241 seconds" (21:14–21:20, lúc build tại
chỗ); brain trả lời sau **41–98 s**. Image của một commit: brain 62 MB nén (236 MB giải nén), ui 31 (107), vision 156
(589), voice 249 (748). Tải đủ 4 cái là ghi khoảng 2,2 GB, gần 18 phút thẻ chạy hết sức.

`setup.sh` giờ làm như sau (bước `step_docker_io`, `pull_images`, khoá deploy):

- **Mỗi lúc tải một lớp** (`/etc/docker/daemon.json`: `"max-concurrent-downloads": 1`, mặc định là 3). containerd vốn đã
  giải nén từng lớp một (dockerd không bật giải nén song song), và `setup.sh` tải từng image một. Đổi file này chỉ
  `systemctl reload docker`, container không khởi động lại. Thiết lập khác đã có trong file được giữ.
- **Tối đa 16 MB dữ liệu chờ ghi trong RAM** (`/etc/sysctl.d/90-vega-dirty.conf`: `vm.dirty_bytes` 16 MB,
  `vm.dirty_background_bytes` 4 MB; mặc định là 20 % RAM, cỡ vài trăm MB). Ai ghi nhanh hơn thẻ (containerd giải nén)
  phải tự chờ, thay vì lần fsync tiếp theo của brain xếp sau hàng trăm MB. Ở 2 MB/s, 16 MB là tối đa khoảng 8 s chờ.
- **Không tải lại image đã có, không tạo lại container không đổi.** CI đẩy cả 4 image sau mỗi commit, mỗi cái gắn nhãn
  commit nên id luôn khác, và compose sẽ tạo lại mọi container (voice, vision nạp lại model từ thẻ). Giờ image có nhãn
  đúng commit đang checkout thì bỏ qua; image tải về mà lớp và thiết lập chạy giống hệt image đang có thì bỏ, container
  cứ chạy tiếp. Riêng brain vẫn được tạo lại mỗi lần deploy: `VEGA_COMMIT` của nó đổi (trang quản trị và `--rollback`
  dựa vào đó).
- **Hai lần deploy không chạy chồng nhau:** lần thứ hai dừng ngay, báo pid của lần đang chạy (khoá `/run/vega-setup.lock`,
  tự nhả khi tiến trình kết thúc, kể cả khi bị kill). Trong lúc deploy, `health.sh` không tự khởi động lại brain.
- **Log container không chặn chương trình** (`docker-compose.yml`, `mode: non-blocking`, đệm 4 MB): journal nằm trên thẻ,
  journald kẹt thì dòng log tràn đệm bị bỏ, brain không đứng chờ dòng log của chính nó. Lần deploy đầu tiên có thiết lập
  này tạo lại mọi container một lần.
- **brain có 2 phút để dừng** (`stop_grace_period: 2m`, mặc định của Docker là 10 s): mỗi lần deploy brain được tạo lại,
  và thẻ đang kẹt vẫn phải nhận nốt những gì brain chưa ghi vào `brain.db`.

Đã cân nhắc mà **không** dùng: `IOWriteBandwidthMax` cho docker/containerd (cgroup v2 chỉ tính dữ liệu ghi qua bộ đệm
cho một service khi bật memory controller, kernel này tắt nó nếu thiếu `cgroup_enable=memory`; kể cả khi bật, bóp
write-back có thể làm journal ext4 của mọi tiến trình chờ theo), `IOSchedulingClass`/`Nice` cho containerd (shim và mọi
container thừa hưởng: chính brain bị chậm), đổi scheduler sang bfq (trọng số của nó cũng cần memory controller; ionice
cùng vấn đề thừa hưởng).

**Thẻ mới hay SSD thay đổi gì** (ước lượng theo số đo trên, chưa đo thật):

| | Thẻ hiện tại (2018) | Thẻ A1/A2 mới | SSD qua USB 3 |
|---|---|---|---|
| Ghi tuần tự | ~2 MB/s khi tải image | ≥ 10 MB/s (chuẩn A1/A2) | 200–350 MB/s |
| Ghi ngẫu nhiên 4 KB | ~19 lần/s đo được (4,7 s chờ mỗi lần) | ≥ 500 lần/s (A1) | hàng nghìn lần/s, < 1 ms |
| Thời gian đĩa bận ghi khi tải cả 4 image (~2,2 GB) | ~18 phút, Pi đơ | ~4 phút | ~10 s |
| ... khi chỉ brain đổi (~300 MB) | ~2,5 phút | ~30 s | ~1 s |

- Thẻ A2 trên Pi 4 chạy gần như A1 khi ghi ngẫu nhiên: Pi 4 không bật hàng đợi lệnh và bộ đệm của chuẩn A2 (Pi 5 có).
  Mua thẻ A1 hay A2 của hãng lớn đều được; khác biệt lớn là so với thẻ không có hạng A.
- SSD: Pi 4 khởi động được từ USB (bootloader từ 09/2020), cắm cổng USB 3 (xanh), bộ chuyển SATA có UASP. Chuyển sang
  thẻ mới hay SSD: làm như "Dựng lại từ đầu (M8)" bên dưới, từ backup mới nhất. Các thiết lập trên không hại gì khi đĩa
  nhanh: giữ nguyên.
- Với đĩa nhanh, thứ giới hạn deploy là mạng và giải nén (CPU), không còn là ghi: Pi không đơ nữa.

## Dựng lại từ đầu (M8)

Thẻ nhớ hỏng, mua Pi mới, hay chỉ muốn chắc backup dùng được. Mục tiêu: dưới 1 giờ. Ghi lại thời gian thật của bạn vào bảng.

| Bước | Việc | Thời gian |
|---|---|---|
| 1 | Ghi Pi OS Lite 64-bit bằng Raspberry Pi Imager (cùng tên máy và user như cũ, bật SSH bằng khoá, đặt Wi-Fi nếu cần) | ~10 phút |
| 2 | Cài Tailscale và đăng nhập (`sudo tailscale up --hostname=vega`), xem "Tên trong tailnet" bên dưới | ~3 phút |
| 3 | `git clone` repo, chép file backup mới nhất (từ Google Drive hoặc ổ khác) và `vega-backup-key.txt` sang Pi | ~5 phút |
| 4 | `sudo ./infra/pi/setup.sh --restore vega-….tar.gz.age` (thêm `--kiosk` nếu Pi có màn hình; hỏi đường dẫn file khoá, hoặc đặt sẵn `AGE_KEY=…`) | ~10 phút (tải image từ CI; ~25 phút nếu phải build) |
| 5 | Kiểm tra: `/status`, trang quản trị › Nhắc còn lời nhắc cũ, hỏi "lịch hôm nay" (Google không cần đăng nhập lại), trang quản trị › Hôm nay › Backup ghi "có cả bản ngoài Pi" sau lần backup kế tiếp | ~5 phút |

`--restore` đặt lại `.env`, `brain.env`, `mosquitto/passwd` và cấu hình rclone (bản cũ giữ lại thành `*.before-restore`), nạp
`brain.db` và `google-token.json` vào volume của bộ não trước khi nó chạy (chạy `--restore` lần nữa thì dừng bộ não trước, giữ
`brain.db` đang dùng cùng `-wal`, `-shm` thành `brain.db.before-restore-<giờ>`), rồi làm tiếp như một lần cài thường. Khoá backup cũ vẫn
dùng tiếp, bản sao lên Google Drive cũng chạy tiếp mà không cần `rclone config` lại. Xong thì xoá `vega-backup-key.txt` khỏi Pi.

**Diễn tập (khi thẻ cũ vẫn tốt):** cài lên một thẻ hoặc SSD khác, cất thẻ cũ. Hỏng giữa chừng thì cắm lại thẻ cũ là về như trước.

**Tên trong tailnet:** máy cũ vẫn giữ tên `vega` trong Tailscale, nên máy mới sẽ thành `vega-1` và mọi đường dẫn (PWA trên điện
thoại, trang quản trị) đổi theo. Trước bước 2, vào trang Machines của Tailscale, đổi tên máy cũ thành `vega-old`. Dựng lại thành công thì xoá
`vega-old`. Phải lùi về thẻ cũ thì xoá máy mới rồi đổi `vega-old` về `vega`.

**SSH báo khoá máy đổi:** Pi mới có khoá SSH mới. Trên PC xoá khoá cũ (`ssh-keygen -R vega.<tailnet>.ts.net` và `-R <IP Tailscale>`)
rồi nối lại, so vân tay với dòng `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` trên màn hình Pi.

## Điện thoại: vị trí

**Cách đơn giản (không cài app):** mở VEGAS trên điện thoại (`https://<tên-máy-pi>.<tailnet>.ts.net`, hoặc bản đã cài lên màn hình
chính), cho phép **Vị trí** khi iPhone hay Android hỏi. Trang đang mở thì cứ 2 phút gửi vị trí của trình duyệt cho bộ não
(`POST /api/location`). Máy tính và kiosk trên Pi không bao giờ gửi. Giới hạn: trang web không lấy được vị trí khi đã đóng, nên chip
**AWAY** chỉ đổi khi bạn mở VEGAS trên điện thoại. Muốn theo dõi cả lúc không mở trang thì dùng OwnTracks bên dưới.

**Đặt nhà:** khi đang ở nhà, mở VEGAS trên điện thoại rồi nói hoặc gõ **"đây là nhà"**: vị trí điện thoại vừa gửi (mới hơn 10 phút,
sai số dưới 150 m) thành tâm vòng tròn nhà, lưu trong SQLite. Chưa đặt thì dùng `HOME_LAT` / `HOME_LON` trong `brain.env`; không bao giờ
dùng toạ độ thời tiết (thường làm tròn, lệch tới ~750 m). Chưa có cả hai thì vị trí điện thoại không cho biết ở nhà hay đi vắng. Bán kính: `HOME_RADIUS_M` (mặc định 150 m).

### OwnTracks (theo dõi cả khi không mở trang)

1. Cài **Tailscale** trên điện thoại, đăng nhập cùng tailnet.
2. Cài **OwnTracks** (Android, iOS). *Preferences › Connection*: Mode **MQTT**, Host = địa chỉ Tailscale của Pi (`tailscale ip -4`),
   Port `1883`, TLS **tắt** (Tailscale đã mã hoá), Username `phone`, Password = `MQTT_PHONE_PASS` trong `infra/pi/.env`, User ID `vega`,
   Device ID tuỳ đặt (vd. `phone`).
3. *Regions*: thêm vùng tên **Nhà** quanh nhà (bán kính ~100 m). Không có vùng thì bộ não dùng vòng tròn `HOME_LAT` / `HOME_LON` /
   `HOME_RADIUS_M` (mặc định 150 m) trong `brain.env`, hoặc nhà lưu bằng "đây là nhà".
4. Hỏi "tôi đang ở đâu". Ra khỏi nhà vài phút thì header hiện **AWAY**. iPhone gửi vị trí thưa hơn khi app chạy nền, nên có thể trễ vài
   phút.

## Báo khi Pi 4 chết: nhịp ping ra ngoài nhà

Mỗi phút `health.sh` gọi một địa chỉ ở ngoài nhà. Quá 8 phút không có nhịp thì dịch vụ đó nhắn điện thoại. Bắt được cả khi mất điện hay
mất internet cả nhà, thứ mà Pi 3 không báo được. Nhịp cũng ngừng khi broker chết, hoặc `vega-brain` không chạy hay unhealthy.

Thứ rời khỏi nhà: một yêu cầu HTTPS rỗng, không nội dung, không tên máy. Dịch vụ thấy địa chỉ IP của nhà và giờ của từng nhịp.

1. Tạo tài khoản ở [healthchecks.io](https://healthchecks.io) (gói miễn phí đủ dùng), thêm một check: **Period 1 minute**, **Grace Time 7 minutes**.
   Đặt tên không lộ gì về nhà. Trong **Integrations** bật Telegram hoặc email.
2. Trên Pi 4, mở `sudo nano ~/vega/infra/pi/.env`, điền `DEADMAN_URL=https://hc-ping.com/<uuid>`. Không gửi địa chỉ này vào chat: ai có nó
   giả được nhịp và che việc Pi chết. Không phải khởi động lại gì, nhịp bắt đầu trong vòng một phút.
3. Kiểm: check chuyển xanh; `journalctl -u vega-health -n 20` không có dòng `ping did not go out`.

Tắt: để trống `DEADMAN_URL`, và bấm Pause ở trang của dịch vụ để nó không báo nhầm. Triển khai làm bộ não dừng quá 8 phút cũng sẽ có tin.

## Pi 3: người gác (M10)

Pi 3 đứng ngoài trông Pi 4 (brief 0014). Pi 4 mất điện, treo hay rớt mạng quá 3 phút thì Pi 3 **tự nhắn Telegram** một tin có chuông;
Pi 4 lên lại thì có tin "đã trở lại" không chuông. Mọi thông báo khác do bộ não trên Pi 4 gửi thẳng lên Telegram (README, mục "Telegram",
brief 0033). Pi 3 im quá 5 phút thì màn VEGAS hiện Alert.

1. **Pi 4 trước:** `cd ~/vega && git pull && sudo ./infra/pi/setup.sh` (tạo user MQTT `watch`). Lấy mật khẩu của nó:
   `grep MQTT_WATCH_PASS ~/vega/infra/pi/.env`. Tạo bot Telegram và lấy chat id theo README, mục "Telegram".
2. **Pi 3:** ghi **Pi OS Lite 64-bit** bằng Raspberry Pi Imager (bật SSH, nên cắm dây mạng và khác ổ điện với Pi 4), rồi:
   ```bash
   curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up --hostname=vega-watch
   sudo apt install -y git && git clone https://github.com/BanhKhuc04/vega.git ~/vega
   sudo ~/vega/infra/pi3/setup.sh
   ```
   Script hỏi tên Pi 4 trong tailnet (mặc định `vega`), mật khẩu `MQTT_WATCH_PASS`, **token bot** và **chat id** Telegram (cùng bot với
   Pi 4). Chúng nằm trong `/etc/vega-watch.env` (root, `600`). Script gửi một tin thử "Pi 3 sẵn sàng" vào chat với bot.
3. Cuối script nhắc chép hai dòng `TELEGRAM_BOT_TOKEN` và `TELEGRAM_CHAT_ID` sang `~/vega/infra/pi/brain.env` trên Pi 4. Script không in
   giá trị (chúng sẽ nằm lại trong lịch sử terminal): xem chúng bằng `sudo grep TELEGRAM_ /etc/vega-watch.env` trên Pi 3.

Kiểm tra: `systemctl list-timers vega-watch`, `journalctl -u vega-watch -n 20`, trang quản trị › Hôm nay › **Pi 3 watchdog**. Thử thật: rút điện
Pi 4, đợi khoảng 4 phút, Telegram phải báo; cắm lại, có tin "đã trở lại". Pi 3 cũng báo "bộ não không chạy" khi báo cáo sức
khoẻ cho thấy `vega-brain` không chạy, unhealthy hoặc khởi động lại 2 phút liền (bộ não gửi mọi cảnh báo khác nên không tự báo
được). Nếu `brain.db` hỏng, bộ não chuyển nó sang `brain.db.corrupt-<giờ>`, chạy với db trống và báo "brain.db was corrupt";
sao lưu hằng đêm dừng lại (báo "backup failed") để giữ các bản tốt. Khôi phục bằng `setup.sh --restore`: file hỏng thành
`brain.db.before-restore-<giờ>-corrupt-…`, cảnh báo tắt và sao lưu chạy lại. Cập nhật Pi 3: `cd ~/vega && git pull && sudo ./infra/pi3/setup.sh`.

**Thẻ SD chậm và mất điện:** bộ não đọc và ghi trên một bản của `brain.db` trong RAM; một luồng riêng ghi lại từng thay đổi xuống file,
đúng thứ tự, mỗi lần đều `fsync`. Thẻ kẹt thì VEGAS vẫn trả lời ngay, và file không hỏng thêm kiểu nào so với trước. Mất điện thì mất
những thay đổi thẻ chưa kịp nhận, **kể cả lời nhắc hay sự kiện cửa vừa báo xong**: thường là vài mili giây, lúc thẻ kẹt là cả đoạn kẹt.
Log báo `[store] the disk is behind: N writes waiting` hoặc `not saved to disk`. Quá 5 phút file vẫn không nhận (thẻ hỏng, đầy, hệ thống file
thành chỉ đọc) thì có cảnh báo **brain.db is not being saved** kèm lý do: **đừng khởi động lại** trước khi xem thẻ, vì phần chưa ghi chỉ còn trong RAM. Tắt bộ não thì nó chờ ghi nốt (Docker chỉ cho 10 giây nếu
compose không đặt `stop_grace_period`).

Giới hạn: **mất điện hay mất internet cả nhà** thì Pi 3 cũng tắt hoặc không gửi được (như ntfy trước đây: điện thoại ở ngoài cũng chỉ tới
được nó qua internet nhà).

### Chuyển từ ntfy sang Telegram (Pi 3 đã cài trước brief 0033)

1. Tạo bot, lấy chat id, đặt hai dòng `TELEGRAM_…` vào `brain.env` trên Pi 4 (README, mục "Telegram"); **xoá ba dòng `NTFY_…`** ở đó, rồi
   `cd ~/vega && sudo ./infra/pi/setup.sh`.
2. Pi 3: `cd ~/vega && git pull && sudo ./infra/pi3/setup.sh` (thêm `--ops` nếu đã cài trạm điều hành). Script hỏi token và chat id, rồi
   tự **tắt ntfy** (`systemctl disable --now ntfy`, gỡ `tailscale serve` cổng 443) và xoá các dòng `NTFY_…` khỏi `/etc/vega-watch.env`.
   Chưa chạy lại script thì `vega-watch` báo thiếu `TELEGRAM_BOT_TOKEN` và không gửi gì.
3. Gỡ hẳn (tuỳ chọn): `sudo apt purge ntfy && sudo rm -rf /var/lib/ntfy /var/cache/ntfy /etc/ntfy /etc/apt/sources.list.d/ntfy.list`.
   Trên iPhone xoá app ntfy. Trong Uptime Kuma thay thông báo ntfy bằng Telegram (mục dưới) và xoá monitor `ntfy`.

## Pi 3: trạm điều hành (P3.1)

Thêm ba thứ lên Pi 3 (brief 0017): **Uptime Kuma** cho biết *service nào* hỏng, **cổng Tailscale** để ở ngoài vẫn vào được router và mạng
nhà, **sổ log** giữ log của Pi 4 và router để đọc lại sau khi Pi 4 sập.

1. **Pi 3:** `cd ~/vega && git pull && sudo ./infra/pi3/setup.sh --ops`. Lần đầu mất 5–15 phút để cài Uptime Kuma. Cuối script in các bước
   còn lại.
2. **Uptime Kuma:** mở `https://vega-watch.<tailnet>.ts.net:8443` (Tailscale đang bật), tạo tài khoản. Settings › Notifications: thêm
   loại **Telegram** (có sẵn trong Uptime Kuma), Bot Token và Chat ID như trong `brain.env`, bấm Test, bật "Default enabled". Settings ›
   Monitor History: **30 ngày**.
3. **Tailscale admin console** › Machines › `vega-watch` › Edit route settings: duyệt subnet route và "Use as exit node".
4. **Pi 4:** ghi `LOG_HOST=<Tailscale IPv4 của Pi 3>` (script đã in) vào `~/vega/infra/pi/.env`, rồi `sudo ./infra/pi/setup.sh --no-kiosk`.
   Script chuyển log container sang journald, tạo lại container, và chuyển tiếp log sang Pi 3. Pi 3 tắt thì log chờ trong journal
   (tối đa 100 MB, đầy thì bỏ dòng cũ nhất); Pi 3 bật lại thì chuyển tiếp từ chỗ dừng.
5. **Router:** nếu trang quản trị có mục "Remote syslog" thì trỏ về IP LAN của Pi 3, cổng 514 UDP.

**Monitor** (Add New Monitor, khoảng kiểm tra 60 giây). Monitor MQTT dùng host `mqtt://` + Pi 4 trong tailnet (`mqtt://vega`: Uptime Kuma 2
không lưu nếu thiếu `mqtt://`, và không báo lỗi), Retries 2, cổng 1883, user
`watch` và mật khẩu `MQTT_WATCH_PASS` (Pi 4: `grep MQTT_WATCH_PASS ~/vega/infra/pi/.env`), topic `vega/system/health`, kiểu kiểm tra
Keyword:

| Tên | Kiểu | Đích | Keyword | Báo điện thoại |
|---|---|---|---|---|
| mosquitto | MQTT | như trên | `"name":"mosquitto","state":"running","health":"healthy"` | Có |
| vega-brain | MQTT | như trên | `"name":"vega-brain","state":"running","health":"healthy"` | Có |
| vega-voice | MQTT | như trên | `"name":"vega-voice","state":"running","health":"healthy"` | Có |
| vega-vision | MQTT | như trên | `"name":"vega-vision","state":"running","health":"healthy"` | Có |
| vega-ui | MQTT | như trên | `"name":"vega-ui","state":"running"` | Có |
| Dashboard | HTTP(s) - Keyword | `http://<Tailscale IP Pi 4>:8080/` | `VEGAS` | Có |
| Router | Ping | `192.168.1.1` | | Có |
| Pi 4 | Ping | Tailscale IP Pi 4 | | **Không**: người gác M10 đã báo |
| Internet | Ping | `1.1.1.1` | | Không |
| PC | Ping | Tailscale IP của PC | | Không |

Với monitor "Không", bỏ chọn thông báo Telegram trong phần Notifications của monitor đó. Làm xong monitor MQTT đầu tiên, dùng **Clone** cho bốn
cái còn lại: bản sao giữ mật khẩu, chỉ đổi tên và Keyword.

Kiểm tra: trên Pi 4 chạy `cd ~/vega/infra/pi && sudo docker compose stop vega-voice`. Trong 3 phút monitor `vega-voice` phải đỏ và Telegram
nhận tin; `sudo docker compose start vega-voice` thì xanh lại. Log của Pi 4: `sudo tail -f /var/log/remote/<tên Pi 4>.log` trên Pi 3. RAM:
`systemctl status uptime-kuma` (dòng Memory), `free -m`.

## Pi 3: DNS cả nhà, cổng thiết bị, tai vệ tinh (P3.2–P3.4)

Brief 0024. Ba cờ mới của `infra/pi3/setup.sh`, chạy **theo thứ tự** sau `--ops`, mỗi lần một cờ, và chỉ khi Pi 3 đã có nguồn riêng (P3.0).
Cuối mỗi lần chạy, script in `free -m` và RAM của từng service: sau 24 giờ ghi số đó vào PR (trần 600 MB, brief 0024 mục 5). Nếu script
cảnh báo "no memory cgroup", các trần RAM của service không có tác dụng: thêm `cgroup_enable=memory` vào cuối dòng
`/boot/firmware/cmdline.txt` rồi khởi động lại.

**Chưa chạy trên Pi 3 thật** khi viết: báo lại bước nào lỗi.

### DNS cả nhà (P3.2): `--dns`

Chỉ trỏ router về Pi 3 khi router đã có **DNS phụ**: Pi 3 sập thì cả nhà vẫn vào được mạng (brief 0016 T3).

1. **Pi 3:** `cd ~/vega && git pull && sudo ./infra/pi3/setup.sh --dns`. Script hỏi mật khẩu trang AdGuard Home (user `admin`).
2. **Thử** từ máy khác: `nslookup doubleclick.net <IP Pi 3>` phải trả `0.0.0.0`. Trang quản trị: `https://vega-watch.<tailnet>.ts.net:8444`
   (Tailscale đang bật).
3. **Router:** giữ IP cố định cho Pi 3 (DHCP reservation), rồi trong DHCP: DNS chính là IP Pi 3, DNS phụ `1.1.1.1`. Điện thoại và TV nhận DNS
   mới khi kết nối lại Wi-Fi.
4. **Thử DNS phụ:** trên Pi 3 `sudo systemctl stop AdGuardHome`, điện thoại vẫn mở được web; xong `sudo systemctl start AdGuardHome`.
5. Tên nội bộ (tuỳ chọn): trang AdGuard › Filters › DNS rewrites, ví dụ `vegas.home` → IP LAN của Pi 4.

Nhật ký truy vấn chỉ giữ 5000 truy vấn gần nhất trong RAM, mất khi khởi động lại (không ghi thẻ nhớ). Một ít quảng cáo vẫn lọt khi thiết
bị hỏi DNS phụ. Kiểm tra: `systemctl status AdGuardHome`, `journalctl -u AdGuardHome -n 50`.

### Cổng thiết bị (P3.3): `--zigbee`

1. **Pi 4 trước:** `cd ~/vega && git pull && sudo ./infra/pi/setup.sh` (tạo user MQTT `ble`; user `zigbee` do M2 thêm). Lấy hai mật khẩu:
   `grep -E 'MQTT_(ZIGBEE|BLE)_PASS' ~/vega/infra/pi/.env`.
2. **Pi 3:** `sudo ./infra/pi3/setup.sh --zigbee`. Script hỏi hai mật khẩu đó và **địa chỉ Bluetooth của iPhone** (Cài đặt › Cài đặt chung ›
   Giới thiệu › Bluetooth, dạng `A1:B2:C3:D4:E5:F6`). Lần đầu `npm install` mất 5–15 phút.
3. **Ghép đôi iPhone một lần:** mở Cài đặt › Bluetooth trên iPhone và để nguyên màn đó, rồi trên Pi 3 chạy `sudo bluetoothctl` và gõ
   `scan on`, `pair <địa chỉ>` (bấm xác nhận mã trên cả hai), `trust <địa chỉ>`, `scan off`, `quit`.
4. **Dongle Zigbee:** cắm qua dây nối USB 0,5–1 m, để xa Pi 3, rồi chạy lại `sudo ./infra/pi3/setup.sh --zigbee`. Trang Zigbee2MQTT:
   `https://vega-watch.<tailnet>.ts.net:8445`, token script đã in. Ghép thiết bị Zigbee bằng nút "Permit join" trên trang đó. Tên thiết bị
   (friendly name) không được chứa `/`, `+` hay `#` (ACL của Pi 4 dùng `zigbee2mqtt/+/set`). Sổ thiết bị của bộ não: `infra/pi/devices.yaml` (M2).

Kiểm tra: `journalctl -u vega-ble -f` in `presence true` khi iPhone trả lời và `presence false` sau khoảng 90 giây không thấy iPhone. Trên Pi 4:
`docker compose exec mosquitto mosquitto_sub -u brain -P <MQTT_BRAIN_PASS> -t 'vega/home/ble/#' -v`. Zigbee2MQTT: `journalctl -u zigbee2mqtt -f`.

Giới hạn của dò Bluetooth: tắt Bluetooth hay chế độ máy bay thì bị coi là vắng; tầm khoảng 10 m nên đặt Pi 3 giữa nhà. Nếu iPhone không bao
giờ trả lời dù đã ghép đôi, dùng OwnTracks (mục "Điện thoại: vị trí").

### Tai vệ tinh (P3.4): `--ear`

Chỉ cài khi số đo RAM sau P3.3 cho phép (brief 0024 mục 5); script hỏi lại nếu còn dưới 500 MB trống.

1. Cắm **mic USB** (loại có công tắc tắt mic) và loa vào giắc 3.5 mm của Pi 3.
2. **Từ PC**, chép model "Hey Vegas" (không có trong git): `scp pc-agent\models\hey_vegas.onnx <user>@vega-watch:~/vega/pc-agent/models/`.
3. **Pi 3:** `sudo ./infra/pi3/setup.sh --ear`. Script hỏi `MQTT_AGENT_PASS` (Pi 4: `grep MQTT_AGENT_PASS ~/vega/infra/pi/.env`). Lần đầu
   `pip install` mất 5–15 phút.

Thử: PC tắt, nói "Hey Vegas, bật đèn" cạnh Pi 3. Log: `journalctl -u vega-ear -f`. Ngồi cạnh Pi 3 thì dừng `pc-agent` trên PC, nếu không
lệnh bị gửi hai lần. Muốn tắt mic thì gạt công tắc trên mic. Cập nhật `pc-agent` (ví dụ sau M12, M13): `git pull` rồi chạy lại `--ear`.

## Mất điện, rút điện cắm lại

Docker tự bật lại các container (`restart: unless-stopped`) và `vega-kiosk.service` tự mở trình duyệt. Kiosk chờ nginx
sẵn sàng rồi mới mở trang. Log của lần chạy trước khi mất điện: `journalctl -b -1` (journal lưu qua reboot, bảng "Các bước").

Cảnh báo sức khoẻ còn mở (ví dụ "Pi 3 watchdog silent") gửi lại Telegram **có chuông** mỗi ngày lúc 09:00 cho tới khi hết lỗi, và màn
mini giữ một chip đỏ ở thanh trên ("Pi 3 im lặng", hay "2 lỗi hệ thống") suốt thời gian đó.

## Hiệu năng trên Pi 3 (cần kiểm tra thật)

- Mức `css` không tạo WebGL context, chỉ dùng transform CSS (mỗi vòng là một layer riêng).
- Mục tiêu của M0: kiosk ≥ 30 FPS, tổng RAM < 800 MB. Đo bằng `free -m` và `chrome://gpu`/`Performance` sau 1 giờ.
- Nếu vẫn giật: hạ thêm bằng cách bỏ tab khác, tăng zram, hoặc báo lại để giảm số vòng của quả cầu CSS.

## Gỡ

```bash
docker compose -f infra/pi/docker-compose.yml --env-file infra/pi/.env down
sudo systemctl disable --now vega-kiosk.service vega-backup.timer vega-health.timer
```
