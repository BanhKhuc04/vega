# Đánh giá độ ổn định và khả năng phục hồi VEGAS (24/12/2026)

Góc nhìn: kỹ sư SRE / độ tin cậy hệ nhúng, 20 năm. Chỉ đánh giá, không sửa code sản phẩm, không đổi gì trên máy.
Mọi số liệu dưới đây đo bằng lệnh chỉ-đọc trên máy thật lúc 14:55–15:10 ngày 24/12/2026 (Pi 4: `df`, `free`,
`vmstat`, `vcgencmd`, `docker ps/stats/inspect/system df`, `journalctl`, `dmesg`, `tune2fs -l`, `tailscale status`;
PC: Task Scheduler, Event Log, tiến trình; GitHub: 100 lần chạy CI gần nhất). Không chạy stress test nào.

Không trùng với các chuyên gia khác: chất lượng AI, giao diện/chuyển động và bảo mật có báo cáo riêng. Ở đây chỉ nói tới
AI hay bảo mật khi nó làm hệ thống ngừng chạy hoặc không dựng lại được.

## Tóm tắt một đoạn

Phần mềm của VEGAS được viết cẩn thận hơn mức thường thấy ở một hệ thống trong nhà. Nó có restart policy, healthcheck,
watchdog phần cứng của systemd, sao lưu mã hoá mỗi đêm có kiểm `quick_check` và có bản ngoài nhà, SQLite chạy WAL, và
có cơ chế cách ly khi DB hỏng. Điểm yếu nằm ở **nền phần cứng và khả năng biết khi nó hỏng**:

- Toàn bộ chạy trên **một thẻ SD 16 GB không thương hiệu, sản xuất 06/2018, đã đầy 83%**. Mọi lần deploy còn build image
  ngay trên thẻ đó.
- **Không có gì báo cho sếp khi Pi 4 chết.** Watchdog Pi 3 đã im 10 ngày, và Telegram lại do chính bộ não trên Pi 4 gửi.
- **Log mất sạch sau mỗi lần khởi động lại** (journal để `volatile`, không có `LOG_HOST`). Ngày 23/12 Pi 4 đã tắt khoảng
  4 giờ (từ ~12:09 tới 16:16) mà giờ không ai biết vì sao.
- **Chưa từng diễn tập khôi phục**, và em không tìm thấy chìa khoá giải mã backup ở các thư mục thường gặp trên PC.

Kết luận: hệ thống **chịu được lỗi phần mềm tốt nhưng chịu lỗi phần cứng kém**. Lỗi phần cứng lại là kiểu lỗi chắc chắn
sẽ tới trong 12 tháng tới. Bốn việc P0 bên dưới tốn tổng cộng khoảng nửa ngày và đóng được phần lớn rủi ro.

## Bảng điểm

| Hạng mục | Điểm /10 | Lý do ngắn |
|---|---|---|
| Tự phục hồi lỗi phần mềm | 8 | `restart: unless-stopped` cho cả 5 container. Restart count = 0, không có OOM. Watchdog phần cứng của systemd bật (timeout 1 phút). Brain crash thì Docker dựng lại. MQTT tự nối lại sau 2 s. |
| Phát hiện sự cố (alerting) | **2** | Kênh báo duy nhất là Telegram do brain gửi. Watchdog Pi 3 im 10 ngày. Cảnh báo "watchdog silent" đã lặp mỗi lần brain khởi động suốt 10 ngày mà không ai xử lý, tức là cảnh báo đã bị nhờn. |
| Lưu trữ (SD) | **3** | Thẻ SD16G đời 2018 (manfid 0x27, hàng không tên tuổi). `/` đầy 83%. ext4 để `errors=continue`. Build Docker chạy trên thẻ. Không có cách đo độ mòn của thẻ. |
| Thiết kế sao lưu | 8 | `VACUUM INTO` nhất quán, mã hoá `age`, giữ 14 bản, có rclone ra ngoài (`offsite: true` đêm 24/12), không backup khi DB hỏng. Báo kết quả lên MQTT. |
| Khôi phục đã được chứng minh | **2** | Mục 9a trong acceptance còn trống cả 3 ô. Chưa xác minh được chìa khoá nằm ở đâu. Chưa ai đo RTO thật. |
| Quan sát / log | 3 | Journal `Storage=volatile` (do `40-rpi-volatile-storage.conf` của Raspberry Pi OS), chỉ có 1 boot trong journal. `LOG_HOST` trống. `docker stats` không có số RAM vì cgroup memory bị tắt. |
| Triển khai / rollback | 4 | Build trên Pi, tải model từ mạng lúc build (CI từng gặp HTTP 429). Image `:local` bị ghi đè nên rollback = checkout + build lại. Deploy nào cũng restart mosquitto, làm mọi client MQTT rớt kết nối. |
| Tài nguyên (RAM, nhiệt, nguồn) | 7 | Pi 4 có 4 GB RAM, còn trống 2,4 GB. Nhiệt 41,8 °C, `throttled=0x0`. zram 2 GB chưa dùng tới. Riêng `mem_limit` trong compose không có tác dụng. |
| Phía PC | 6 | Không ngủ khi cắm điện AC. Task `VEGA pc-agent` chỉ restart 3 lần rồi bỏ cuộc. Gate Ollama chạy từ Startup `.lnk`, chết thì không ai dựng lại. File gate khớp với repo. |
| CI | 7 | 61 lần thành công, 6 thất bại, 32 bị huỷ trong 100 lần gần nhất. Lỗi đều là test chập chờn (hoạt ảnh, giờ, timeout, 429), chưa thấy lỗi thật bị che. |
| **Tổng** | **~5** | Code tốt, nền móng mỏng. |

## Bằng chứng chính (đo 24/12/2026)

**Pi 4.** Raspberry Pi 4 Model B Rev 1.5, 4 GB RAM, Debian 13 trixie, kernel 6.18. Uptime 22 giờ 39 phút, tức khởi động
lúc 16:16 ngày 23/12.

- **Thẻ SD:** `mmcblk0` tên `SD16G`, ngày sản xuất 06/2018, manfid `0x000027`, 14,5 GiB, chạy UHS-I DDR50.
- **Dung lượng:** `/` đã dùng 11 GB trên 14 GB (83%), còn 2,4 GB.
- **Ghi:** ext4 đã ghi tổng 34 GB từ ngày 06/10 (khoảng 0,4 GB/ngày). Riêng 22 giờ gần nhất ghi 1,7 GB, phần lớn do hai
  lần deploy hôm nay.
- **Docker:** image 1,5 GB. Build cache 3,6 GB (135 mục), trong đó 2,1 GB dọn được. `/var/lib/containerd` chiếm 4,4 GB.
- **Chỗ khác dọn được:** `/var/cache/apt` 873 MB. `/var/swap` 2 GB là file nền của zram, đang được dùng qua `loop0`, đừng
  xoá tay.
- **Kernel:** `cgroup_disable=memory` nằm trên cmdline, nên Docker in "No memory limit support". RSS thật của từng
  container so với `mem_limit`:

  | Container | RSS thật | `mem_limit` |
  |---|---|---|
  | brain | 102 MB | 160 MB |
  | ui | 23 MB | 48 MB |
  | voice | **553 MB** | **512 MB** |
  | vision | 136 MB | 384 MB |
  | mosquitto | 12 MB | 64 MB |

  vega-voice **đã vượt** giới hạn của nó. Nếu chỉ bật lại cgroup memory mà không nâng giới hạn, vega-voice sẽ bị OOM-kill
  liên tục.
- **Nhiệt và nguồn:** 41,8 °C, `throttled=0x0`. Chưa có dấu hiệu thiếu nguồn từ lúc khởi động.
- **Watchdog phần cứng:** systemd đang giữ `/dev/watchdog0` (`RuntimeWatchdogUSec=1min`). Kernel treo thì Pi tự khởi
  động lại. Đây là điểm tốt.
- **Journal:** `Storage=volatile`, `--list-boots` chỉ có 1 boot. Không có `LOG_HOST` nên log không chuyển sang Pi 3.
- **Container:** cả 5 đều healthy, restart count 0, `OOMKilled=false`. `live-restore` tắt.
- **Sao lưu:** 14 bản trong `/var/backups/vega`, mỗi bản khoảng 29–34 KB. Đêm 24/12 có dòng
  `backup: … (33620 bytes, offsite: true)`.
- **Mạng:** Pi dùng cáp Ethernet, Wi-Fi tắt. Đồng hồ đã đồng bộ NTP, TZ `Asia/Ho_Chi_Minh`.
- **Log của brain trong 23 giờ:**
  - `ENOTFOUND mosquitto` hoặc `ECONNREFUSED` sau mỗi lần deploy. Mỗi lần kết nối lại trong 2–6 s, vô hại nhưng do mosquitto
    bị restart.
  - 11 lần `groq: HTTP 429` cho STT trong 3 phút (07:46–07:49Z), tức nói không được.
  - 1 lần Ollama `HTTP 400` vì prompt dài hơn context (đã có trong review AI).
  - "Pi 3 watchdog silent… 10 d" in ra mỗi lần brain khởi động.

**Sự cố 23/12.** PC tắt sạch lúc 12:07 (Event 1074/6006). Pi 4 dừng ở khoảng 12:09: đó là giờ đồng hồ lưu cuối cùng, và
journal của boot hiện tại bắt đầu từ mốc ấy. Đến 16:13 PC bật lại, 16:16 Pi bật lại. Có thể là cắt nguồn cả ổ cắm hoặc
mất điện. Pi 4 **không có log nào** của lần tắt đó, vì journal nằm trong RAM. Ext4 vẫn `clean`, lần này may mắn.

**Pi 3 (`vega-watch`).** Tailscale báo "offline, last seen 6d ago". Brain thì báo không nhận được nhịp tim 10 ngày. Như vậy
script đã ngừng gửi trước khi máy rớt mạng hẳn, có thể do nguồn, Wi-Fi hoặc thẻ nhớ của Pi 3.

**PC.**
- Task `VEGA pc-agent`: trigger lúc đăng nhập, đang Running, `RestartCount=3` mỗi 1 phút, không giới hạn thời gian chạy.
- Startup có `Ollama.lnk` và `VEGA Ollama gate.lnk`. Gate (pythonw) đang nghe đúng cổng, file trùng hash với
  `infra/pc/ollama_gate.py`.
- Nguồn: cắm điện AC thì không bao giờ ngủ; chạy pin thì ngủ sau 10 phút.
- Thư mục `.webview` của tray hiện là 142,6 MB (trước báo 92 MB). Đây là profile WebView2, tự giới hạn cache, nằm trên ổ E
  còn 228 GB, nên rủi ro thấp. `agent.log` có xoay vòng 1 MB × 3.
- Ổ C còn 20,6 GB.

**CI.** Trong 100 lần chạy gần nhất có 6 lần thất bại, tất cả là test chập chờn:
- e2e `#orbLabel never came to rest`: 3 lần, do hoạt ảnh.
- e2e nhắc việc lệch giờ (`10:01 em sẽ nhắc`): 1 lần, test phụ thuộc giờ thật.
- `service.test.ts` "door lock… timeout waiting for condition": 1 lần, đây là test với broker và simulator thật, chính là
  "test Zigbee/cửa thỉnh thoảng hỏng".
- Docker build gặp `HTTP 429 Too Many Requests` khi tải model: 1 lần.

## Các kiểu hỏng, xếp theo khả năng × tác động

Thang điểm 1–5. Khả năng tính trong 12 tháng tới. Tác động: 5 = nhà mất trợ lý và mất dữ liệu, 1 = phiền nhẹ.

| # | Kiểu hỏng | Khả năng | Tác động | Điểm | Bằng chứng / cơ chế |
|---|---|---|---|---|---|
| 1 | **Thẻ SD hỏng hoặc chuyển sang chỉ-đọc** (Pi 4 không boot, hoặc boot nhưng brain.db không ghi được) | 4 | 5 | **20** | Thẻ không tên tuổi đã 6,5 năm, đầy 83%, ghi 0,4–1,7 GB/ngày, build Docker chạy trên thẻ. Cắt điện đột ngột (đã xảy ra 23/12) là nguyên nhân số 1 làm hỏng thẻ SD. |
| 2 | **Pi 4 chết mà không ai biết**, phát hiện muộn hàng giờ tới hàng ngày | 5 | 4 | **20** | Pi 3 im 10 ngày. Telegram do brain gửi nên chết cùng Pi 4. Hiện tại không có kênh báo nào nằm ngoài Pi 4. |
| 3 | **Khôi phục thất bại khi thật sự cần** (thiếu chìa khoá, quy trình sai, mất hơn 1 giờ) | 3 | 5 | **15** | 9a chưa diễn tập. Em không tìm thấy `vega-backup-key*` ở Documents, Desktop, Downloads hay `E:\Home Lab`. Mất chìa khoá thì 14 bản backup và bản trên Drive đều vô dụng. |
| 4 | **SD đầy** làm SQLite, backup và deploy thất bại | 3 | 4 | **12** | 83% hôm nay. Build cache tăng theo số lần deploy: `--filter until=168h` không chặn được khi một ngày deploy nhiều lần. Cảnh báo ở 85% chỉ ghi vào journal, mà journal thì mất khi reboot. |
| 5 | **Deploy hỏng, không lùi nhanh được** | 3 | 4 | **12** | `up -d --build` trên Pi mất 10–20 phút khi build lại hết. Build cần mạng (YOLOX/DINOv2 từ GitHub releases, apt, npm). Image `:local` bị ghi đè nên không có bản cũ để quay về. |
| 6 | **Mất điện hoặc tắt nguồn không sạch** | 4 | 3 | **12** | Đã xảy ra 23/12, khoảng 4 giờ. Không có UPS. Mỗi lần như vậy lại là một lần thử vận may với thẻ SD (xem #1). |
| 7 | **Mất log, không chẩn đoán được nguyên nhân** | 5 | 2 | **10** | Journal volatile, không `LOG_HOST`. Sự cố 23/12 không có log nào. |
| 8 | **STT trên cloud bị giới hạn**, nói mà VEGAS không nghe | 3 | 3 | 9 | 11 lần Groq 429 trong 3 phút hôm nay. Phiên `local-stt` đang làm STT trên PC. |
| 9 | **Brain chạy nhưng "đơ"** (unhealthy), và không ai báo | 2 | 4 | 8 | Docker không tự restart container unhealthy nếu không có swarm hay autoheal. Brain lại là thứ phát cảnh báo, nên brain hỏng thì nó không tự báo được. Pi 3 lẽ ra bắt được trường hợp này (bước 3 trong `vega-watch.sh`), nhưng Pi 3 đang chết. |
| 10 | **PC tắt, ngủ, khởi động lại**, AI riêng tư dừng | 4 | 2 | 8 | Đây là thiết kế đúng: VEGAS nói thật là PC đang tắt (PR #227). Nhưng pc-agent bỏ cuộc sau 3 lần crash, và gate không ai dựng lại nếu pythonw chết. |
| 11 | **Rò bộ nhớ không bị chặn** | 2 | 3 | 6 | `mem_limit` vô hiệu. Một container rò sẽ khiến OOM killer của kernel chọn nạn nhân theo kích thước, có thể là voice hay brain. Còn trống 2,4 GB nên nguy cơ chưa gần. |
| 12 | **Deploy làm rớt mọi thiết bị MQTT** | 5 | 1 | 5 | `restart mosquitto` vô điều kiện ở mọi lần chạy `setup.sh`. Hiện chưa có ESP32 nên chỉ tốn vài giây, nhưng khi có ESP32 thì mỗi lần deploy là một đợt rớt mạng cho cả nhà. |
| 13 | **SQLite hỏng** | 1 | 4 | 4 | WAL, `quick_check` lúc mở DB, có đường cách ly file `.corrupt-*`, và backup từ chối sao lưu một DB hỏng. Đây là phần làm tốt nhất. |
| 14 | **Test chập chờn làm chậm phát triển** | 3 | 1 | 3 | 6% lần chạy CI fail vì hoạt ảnh, giờ thật, timeout hay 429. Không ảnh hưởng nhà, nhưng làm mọi người quen với việc bỏ qua CI đỏ. |
| 15 | **Quá nhiệt / thiếu nguồn trên Pi 4** | 1 | 2 | 2 | 41,8 °C, `throttled=0x0`. |

## SLO mục tiêu theo từng bề mặt

Mức đặt ra cho nhà một người dùng, đo theo cửa sổ 30 ngày. Cột "Hiện tại" là ước lượng trung thực từ bằng chứng trên.

| Bề mặt | SLI (đo cái gì) | SLO mục tiêu | Hiện tại |
|---|---|---|---|
| **Báo động "Pi 4 chết"** | Thời gian từ lúc Pi 4 mất tới khi điện thoại nhận tin | ≤ 5 phút, 99% số sự cố | **Không bao giờ** (không có kênh) |
| Lệnh nhà cục bộ (đèn, cảnh, nhắc, Telegram) | Tỉ lệ lệnh có trả lời trong 3 s | 99,5% (≈ 3,6 giờ chết/tháng) | Tháng 12 đã mất khoảng 4 giờ ngày 23/12 ⇒ khoảng 99,4% |
| Dashboard + màn mini | Trang tải và MQTT nối được | 99,5% | Như trên |
| AI riêng tư (PC bật và đã đăng nhập) | Lượt có trả lời đúng định dạng trong 15 s | 99% | Chưa đo. Có lỗi context 4096 (review AI) |
| AI riêng tư (PC tắt) | Trả lời trung thực "máy tính đang tắt" trong 5 s, **0 lượt lên cloud** | 100% | Đạt theo thiết kế PR #227, có CI chặn |
| AI công khai (cloud) | Lượt thành công | 98% (phụ thuộc nhà cung cấp) | Chưa đo |
| Giọng nói (STT) | Câu nói được chép thành chữ | 97% | Có đợt 429 hôm nay |
| Sao lưu | RPO (lượng dữ liệu tối đa có thể mất) | ≤ 24 giờ; bản ngoài nhà ≥ 27/30 đêm | Đạt (offsite true) |
| Khôi phục | RTO từ lúc thẻ chết tới khi chạy lại | ≤ 2 giờ, chứng minh mỗi quý | **Chưa từng đo** |
| Triển khai | Tỉ lệ deploy phải sửa gấp; thời gian lùi | < 10%; lùi ≤ 10 phút | Lùi = build lại 10–20 phút, cần mạng |

Ngân sách lỗi: nếu SLO "báo động" hoặc "khôi phục" không đạt, tạm dừng tính năng mới cho tới khi sửa xong. Đây là hai
SLO bảo vệ mọi SLO còn lại.

## Kế hoạch gia cố

Ước lượng công là thời gian người làm, bao gồm cả kiểm tra. Các việc có đánh dấu "(repo)" là thay đổi code hoặc tài liệu,
cần PR riêng sau khi sếp đồng ý. Các việc khác là thao tác trên máy, sếp tự làm hoặc cho phép một phiên làm.

### P0 — tuần này (tổng ≈ 4–5 giờ)

1. **Hồi sinh watchdog Pi 3** (≈ 1 giờ). Cắm màn hình hoặc SSH vào Pi 3 rồi xem lần lượt:
   - `systemctl status vega-watch.timer`;
   - `journalctl -u vega-watch -n 50`;
   - `vcgencmd get_throttled` (nếu ra `0x50005` hay tương tự thì Pi 3 thiếu nguồn, cần sạc 5 V / 2,5 A);
   - `df -h` (thẻ đầy?);
   - `dmesg | grep -i mmc` (thẻ lỗi?).

   Pi 3 dùng Wi-Fi: nếu được, đổi sang cáp. Sau khi sửa xong, **kéo điện Pi 4 thật một lần** (xem phần "Thử nghiệm nên
   làm") để đo thời gian báo.
2. **Một kênh báo thứ hai không nằm trong nhà** (≈ 1–2 giờ, **cần sếp quyết**). Pi 3 cũng là phần cứng trong cùng nhà,
   cùng ổ điện và cùng router. Cách rẻ nhất là một "dead-man switch" bên ngoài: `health.sh` ping một URL mỗi phút, quá 5
   phút không ping thì dịch vụ ngoài gửi Telegram hoặc email.
   - Gói tin chỉ là một nhịp ping, **không chứa dữ liệu của sếp**. Nó không phải AI nên không vướng quy tắc định tuyến AI,
     nhưng vẫn là một dịch vụ ngoài, nên sếp quyết.
   - Phương án không dùng cloud: để pc-agent theo dõi nhịp tim `vega/system/health` khi PC bật (pc-agent đã nối MQTT sẵn),
     rồi hiện toast hoặc phát giọng nói trên PC.
3. **Cảnh báo không được phép nhờn** (repo, ≈ 1 giờ). "Pi 3 watchdog silent" đã lặp 10 ngày mà không ai xử lý. Nên đổi
   thành: một tin Telegram **có chuông** mỗi ngày lúc 9:00 cho tới khi hết lỗi, và hiện một chip đỏ cố định trên màn mini.
4. **Dọn SD ngay** (≈ 10 phút, trên Pi):

   ```bash
   sudo apt clean
   sudo docker builder prune -f --keep-storage 1GB
   ```

   Dự kiến lấy lại khoảng 3 GB, từ 83% xuống khoảng 60%. Trong repo (repo): đổi dòng prune của `setup.sh` sang
   `--keep-storage 1GB` để cache không bao giờ vượt 1 GB, và cho `vega-prune.timer` chạy thêm lệnh đó.
5. **Journal lưu qua reboot, có trần** (repo + Pi, ≈ 20 phút). Thêm `/etc/systemd/journald.conf.d/90-vega.conf` với
   `Storage=persistent` và `SystemMaxUse=100M`. Tên file phải đứng sau `40-rpi-volatile-storage.conf` theo thứ tự chữ cái.
   Raspberry Pi OS để journal trong RAM để đỡ mòn thẻ. Khi lên SSD (P1), lý do đó không còn, và journal 100 MB là quá ít
   so với cái giá của một lần sự cố không có log. Bật `LOG_HOST` khi Pi 3 sống lại.
6. **Xác minh chìa khoá backup** (≈ 10 phút, sếp làm). Tìm `vega-backup-key.txt`. Giữ **hai bản ở hai nơi khác nhau**
   (trình quản lý mật khẩu và một USB hoặc giấy cất riêng), không chỉ để trên PC. Thử ngay bước 1 của 9a: tải bản backup
   mới nhất rồi chạy `age -d … | tar -tzf -`.

### P1 — 2–4 tuần (tổng ≈ 1–2 ngày công)

7. **SD → SSD qua USB 3, và dùng chính việc này làm diễn tập khôi phục 9a** (≈ 3 giờ, khoảng 600k–1 triệu đồng).
   - Phần cứng: SSD SATA 128–256 GB cộng hộp hoặc cáp USB 3 có UASP. Chọn loại chipset đã biết chạy tốt với Pi 4, như
     ASMedia ASM1153E; tránh JMicron cũ. Pi 4 Rev 1.5 boot thẳng từ USB.
   - Cách làm: **dựng máy mới từ backup theo đúng 5 bước "Dựng lại từ đầu" của `docs/pi-setup.md`**, không clone thẻ.
     Như vậy vừa có SSD, vừa có RTO thật ghi vào bảng của `pi-setup.md`, vừa đánh `[x]` được 9a.
   - Thẻ SD cũ cất làm bản dự phòng nguội. Trước khi cất, chạy `sudo tune2fs -e remount-ro /dev/sda2` trên SSD, để lỗi FS
     chuyển sang chỉ-đọc thay vì âm thầm ghi tiếp.
8. **UPS nhỏ cho Pi 4 và router** (≈ 1 giờ, khoảng 500k–1 triệu đồng). Loại DC-UPS 5 V/12 V, hoặc HAT UPS có báo mức pin
   qua I²C để Pi tự `shutdown` khi pin cạn. Mất điện 23/12 kéo dài 4 giờ: UPS không giữ máy chạy được lâu như vậy, nhưng
   đủ cho một lần **tắt sạch**, và đó là thứ cứu được thẻ hay SSD.
9. **Rollback trong 1 phút** (repo, ≈ 1–2 giờ). Trước `up -d --build`, `setup.sh` gắn tag image đang chạy thành
   `:prev`. Thêm `setup.sh --rollback` để gắn `:prev` về `:local` rồi chạy `up -d` không build. Ghi commit cũ vào
   `VEGA_COMMIT_PREV`.
10. **Image build trong CI, Pi chỉ pull** (repo, ≈ 1–2 ngày). CI đã build `voice` và `vision` cho arm64 bằng buildx. Chỉ
    còn thiếu bước đẩy lên GHCR với tag là SHA của commit, và compose dùng `image: ghcr.io/…:${VEGA_TAG}`. Khi đó:
    - deploy không còn ghi hàng GB lên thẻ;
    - không cần mạng tới GitHub releases hay apt lúc deploy;
    - lùi phiên bản chỉ là đổi tag.
    Repo đang công khai: image cũng sẽ công khai, nên **không bao giờ** được build bí mật vào trong image (hiện tại cũng
    đã không có).
11. **Chỉ restart mosquitto khi `passwd`/`acl` đổi** (repo, ≈ 30 phút). So hash trước và sau. Thêm
    `depends_on: mosquitto: condition: service_healthy` cho brain và ui, để hết cảnh `ENOTFOUND` khi deploy. Cần làm
    xong trước khi có ESP32.
12. **Tự chữa brain bị "đơ"** (repo, ≈ 2–4 giờ).
    - Healthcheck của brain kiểm thêm: MQTT đang nối, và vòng lặp chính có nhịp trong 60 s gần nhất.
    - `health.sh` thấy `vega-brain` unhealthy 3 phút liền thì gọi `docker compose restart vega-brain`, dùng lại đường
      `ops.sh` đã có, có giới hạn 60 s giữa hai lần.
    - Ghi một dòng vào journal, giờ đã lưu qua reboot nhờ việc số 5.
13. **PC tự đứng dậy** (≈ 30 phút, trên PC).
    - Task `VEGA pc-agent`: nâng `RestartCount` từ 3 lên 999 (giữ 1 phút).
    - Chuyển `VEGA Ollama gate.lnk` từ Startup sang một Scheduled Task có trigger lúc đăng nhập và restart khi lỗi, giống
      pc-agent. Hiện tại pythonw của gate chết thì AI riêng tư tắt cho tới lần đăng nhập sau.

### P2 — khi rảnh (≈ 1 ngày công)

14. **Bật lại cgroup memory, nhưng sửa giới hạn trước** (repo + Pi, ≈ 1 giờ cộng một lần reboot).
    - **Đầu tiên** nâng `mem_limit` của vega-voice lên ít nhất 768m, vì RSS hôm nay đã là 553 MB.
    - Theo dõi vision khi đang xem trực tiếp có YOLO.
    - Sau đó thêm `cgroup_enable=memory` vào `/boot/firmware/cmdline.txt` rồi reboot. Có cgroup thì `docker stats` mới có số
      RAM để mà theo dõi.
    - **Đừng làm ngược thứ tự**, nếu không voice sẽ bị OOM-kill liên tục.
15. **ext4 `errors=remount-ro`** trên đĩa gốc (≈ 5 phút). Lỗi FS thì dừng ghi ngay, thay vì ghi tiếp lên dữ liệu hỏng.
    Brain đã xử lý được DB không ghi được, và health hoặc dead-man sẽ báo.
16. **Sửa test chập chờn** (repo, ≈ 2–4 giờ).
    - Test e2e nhắc việc: dùng đồng hồ giả (`page.clock`), không dùng giờ thật.
    - `#orbLabel never came to rest`: tắt hoạt ảnh khi chạy e2e (`prefers-reduced-motion`), đừng chờ hoạt ảnh dừng.
    - `service.test.ts` door lock: đổi chờ có hạn sang chờ sự kiện MQTT cụ thể, và tăng timeout riêng cho CI.
    - Docker build 429: tải model qua `actions/cache`, hoặc treo trên release của repo như DINOv2 đã làm.
17. **Ngày diễn tập mỗi quý** (≈ 2 giờ mỗi quý). Chạy lại 9a và các thử nghiệm bên dưới, ghi RTO và thời gian báo vào
    `docs/acceptance.md`.

## Thử nghiệm nên làm (có gây gián đoạn, nên em chỉ mô tả, không chạy)

Mỗi thử nghiệm ghi lại: giờ bắt đầu, giờ điện thoại nhận tin, giờ hệ thống hồi lại. Làm lúc không cần nhà, ví dụ sáng
cuối tuần.

| Thử nghiệm | Cách làm | Mong đợi (đạt nếu) |
|---|---|---|
| Pi 4 mất điện | Rút nguồn Pi 4 trong 10 phút | Điện thoại có tin trong 5 phút (Pi 3 hoặc dead-man). Cắm lại thì mọi container healthy trong 3 phút, ext4 `clean`, brain.db `quick_check` ok |
| Brain chết | `sudo docker kill vega-vega-brain-1` | Docker dựng lại trong 10 s. Pi 3 báo "brain restarted" nếu đặt `BRAIN_FAILS` |
| Brain đơ | `sudo docker pause vega-vega-brain-1` trong 5 phút | Healthcheck chuyển unhealthy. Sau việc số 12: tự restart. Hiện tại: im lặng (đây là lỗ hổng #9) |
| Broker chết | `sudo docker restart vega-mosquitto-1` | Brain, pc-agent, dashboard và Pi 3 nối lại trong 15 s, không mất lệnh retained |
| PC ngủ giữa câu | Hỏi một câu riêng tư rồi cho PC ngủ ngay | VEGAS trả lời "máy tính đang tắt" trong 5 s, không gọi cloud. PC dậy thì gate và pc-agent tự nối lại |
| Disk đầy | **Chỉ trên thẻ SD dự phòng**: `fallocate` cho tới 99% | Có cảnh báo. Backup báo `ok:false` thay vì cắt ngang. Brain không crash-loop |
| Khôi phục | Mục 9a | RTO ≤ 2 giờ. Nhắc, Trí nhớ và lịch còn nguyên |

## Những gì đã làm đúng (giữ nguyên)

- **Backup:** đọc DB bằng `VACUUM INTO` khi brain vẫn chạy. Không backup DB hỏng, để không đẩy bản tốt ra khỏi vòng 14 bản.
  Mã hoá `age` trước khi ra khỏi Pi. File `.part` được dọn sau mất điện. Báo kết quả lên MQTT. Đây là thiết kế tốt.
- **Thứ tự lúc khởi động:** `time-wait-sync` có trần 3 phút nên không có mạng thì nhà vẫn chạy. TZ đặt rõ ràng.
- **`ops.sh`:** brain không bao giờ cầm Docker socket. Lệnh restart bị kiểm chặt (đúng mẫu, đúng tên, còn mới, giữa hai lần
  restart tối thiểu 60 s).
- **Kiểm soát log:** log container đi vào journald có trần 100 MB, không phình trong `/var/lib/docker`. pc-agent xoay log.
- **Watchdog phần cứng** đang bật. Pi dùng cáp Ethernet, nhiệt độ và nguồn tốt.

## Ghi chú cho các chuyên gia khác (không xử lý ở đây)

- **Bảo mật:** trong `~/vega/infra/pi/` có 4 file `brain.env.bak-*` chưa commit. Đó là bản sao bí mật dạng rõ, không được
  backup mà cũng không được dọn.
- **AI:** context 4096 trên PC và Groq 429 cho STT đã có hoặc đang được xử lý ở phiên AI và `local-stt`.

## Phạm vi và giới hạn của báo cáo

- **Chưa vào được Pi 3:** máy offline. Nguyên nhân Pi 3 im lặng chỉ là suy đoán (nguồn, Wi-Fi hoặc thẻ).
- **Độ mòn thẻ SD:** thẻ SD không có SMART. Con số 34 GB đã ghi là số của ext4 từ 06/10, không phải độ mòn thật của chip
  nhớ.
- **Nguyên nhân sự cố 23/12:** suy ra từ giờ Event Log trên PC và giờ boot của Pi, không có log nào trên Pi để xác nhận.
- **Không đo dưới tải:** không chạy stress test, RAM và CPU chỉ đo lúc nhàn.
