# Màn nhỏ 2.8" và nút xoay (hộp homeserver)

Mặt trước hộp homeserver (`homeserver-rack`) có một màn TFT 2.8" SPI 320×240 (chip ST7789) cảm ứng điện trở (chip XPT2046) và
một nút xoay EC11 có nhấn. Pi 4 vẽ màn này bằng chương trình riêng `vega-mini` (`infra/pi/mini-screen/vega_mini.py`):
Python vẽ thẳng vào framebuffer, không dùng trình duyệt. Chương trình nhẹ (vài chục MB RAM, gần như không tốn CPU khi màn đứng
yên), lên hình vài giây sau khi khởi động, không có con trỏ chuột hay hộp thoại nào chen vào. Dùng núm, cảm ứng hoặc cả hai đều
được.

| Thao tác | Tác dụng |
|---|---|
| Xoay | Chuyển trang: Phòng → Pi 4 → Việc tiếp theo → Máy tính → Lệnh nhanh. Trong danh sách hoặc hộp hỏi: chọn mục |
| Nhấn | Mở Lệnh nhanh hay các nút Máy tính, gửi lệnh đang chọn, trả lời hộp hỏi |
| Giữ 0.6 giây | Quay lại (thoát danh sách, đóng hộp hỏi, về trang Phòng) |

| Cảm ứng | Tác dụng |
|---|---|
| Vuốt trái / phải | Như xoay: sang trang sau / trang trước, hoặc chọn mục trong danh sách |
| Chạm nửa trái / nửa phải màn | Trang trước / trang sau |
| Chạm một lệnh ở trang Lệnh nhanh | Gửi lệnh đó ngay |
| Chạm một nút ở trang Máy tính | Gửi lệnh đó; **Khoá máy** chờ thêm một chạm **Đồng ý** trong hộp hỏi của brain |
| Chạm **Huỷ** / **Đồng ý** trong hộp hỏi | Trả lời. Chạm chỗ khác trong hộp hỏi không làm gì |
| Giữ 0.6 giây rồi nhả | Quay lại, như giữ núm |

Một phút không ai chạm hay xoay (và không có cảnh, hộp hỏi hay thông báo), màn chạy đoạn giới thiệu VEGAS khoảng 2,6 giây
rồi chuyển sang đồng hồ lớn với hai đốm sáng trôi chậm phía sau. Lần chạm hoặc xoay đầu tiên chỉ đánh thức màn về trang
chính, không làm gì khác. Thông báo, hộp hỏi hay cảnh của brain luôn hiện đè lên chế độ chờ.

Khi brain hỏi xác nhận (cảnh `alert` có `confirm`), màn hiện hai lựa chọn **Huỷ / Đồng ý** và mặc định chọn Huỷ, nên lỡ tay
nhấn cũng không xác nhận. Lời nhắc (`snooze`) cho chọn **Đã xem / Báo lại 10 phút**. Câu trả lời ngắn cho một nút vừa bấm và lời
nhắc hiện thành dòng thông báo ở đầu màn.

Hỏi VEGAS bằng giọng nói thì màn hiện câu hỏi và câu trả lời bằng chữ lớn dưới quả cầu, 8 đến 25 giây tuỳ độ dài; chạm hoặc nhấn
là cất, nói câu khác thì nó tự nhường chỗ. Câu gõ tay không hiện ở đây, vì có thể chỉ dành cho người đang gõ. Chỉ màn thật có.

Giao diện giống trang `/mini` của dashboard (`dashboard/mini.html`, nền xanh trắng), và trang đó vẫn còn để xem thử trên PC:
mở `http://localhost:5173/mini.html` (`npm run dev` hoặc `npm run vega`), dùng phím mũi tên, Enter, Esc thay cho núm, chuột
thay cho cảm ứng. Hai bản viết riêng (TypeScript và Python): sửa trang nào thì sửa cả bên kia. Riêng trang Máy tính chỉ có
trên màn thật (brief 0044): dashboard chưa đọc `vega/system/pc_summary`. Xem trước ảnh của chương trình mà không cần màn:
`python3 infra/pi/mini-screen/vega_mini.py --png anh.png 0` (0–4 là năm trang, `pc-off` là trang Máy tính lúc máy tắt;
`prompt`, `scene`, `answer`, `toast` là hộp hỏi, cảnh, câu trả lời và thông báo).

**Chưa có board cảm biến** (chưa từng nhận số đo hay radar): trang đầu hiện việc tiếp theo (giờ, tên, phòng) với bốn ô Máy tính,
Pi 4, Mạng, VEGAS, thay cho năm dấu "—"; đồng hồ lúc nghỉ có thêm một dòng việc tiếp theo. Việc tiếp theo là lịch Google hoặc lớp
trong thời khoá biểu, cái nào tới trước. Chỉ màn thật có, trang `/mini` trên web thì chưa. Xem thử: `--png anh.png next` và `clock`.

Trang **Máy tính** đọc `vega/system/pc_summary` (retained, brain gửi): tên máy, máy đang bật hay đã tắt, ổ còn trống bao
nhiêu GB (chữ cam và nhãn "Ổ sắp đầy" khi ổ dùng trên 90 %), chế độ tập trung. Chưa có topic đó thì hiện "—". Ba nút
**Khoá máy**, **Tắt tiếng**, **Bật tiếng** gửi câu "khoá máy tính", "tắt tiếng máy tính", "bật tiếng máy tính" như Lệnh nhanh;
máy tắt hay chưa biết thì nút mờ và chạm vào chỉ hiện lý do.

## Nối dây (số chân BCM, chân vật lý trong ngoặc)

| Màn 2.8" | Pi 4 |
|---|---|
| VCC | 3.3V (1) |
| GND | GND (6) |
| CS | GPIO8 / CE0 (24) |
| RESET | GPIO24 (18) |
| DC | GPIO25 (22) |
| SDI (MOSI) | GPIO10 (19) |
| SCK | GPIO11 (23) |
| LED | GPIO18 (12) |
| SDO (MISO) | **không nối** (chip màn chiếm đường MISO, làm hỏng số đọc cảm ứng) |
| T_CLK | GPIO11 (23), chung với SCK |
| T_DIN | GPIO10 (19), chung với SDI |
| T_DO | GPIO9 / MISO (21) |
| T_CS | GPIO7 / CE1 (26) |
| T_IRQ | GPIO23 (16) |

T_CLK và SCK cùng vào chân 23, T_DIN và SDI cùng vào chân 19. Cách gọn nhất là nối tắt hai chân đó ngay trên hàng chân
của màn, rồi kéo một dây về Pi; hoặc dùng dây chữ Y.

| Nút xoay EC11 | Pi 4 |
|---|---|
| A (CLK) | GPIO17 (11) |
| B (DT) | GPIO27 (13) |
| C (chân giữa, chung) | GND (14) |
| Nút nhấn, chân 1 | GPIO22 (15) |
| Nút nhấn, chân 2 | GND (9) |

Không cần điện trở: dịch vụ bật điện trở kéo lên trong Pi.

## Cài trên Pi 4

```bash
cd ~/vega && git pull
sudo ./infra/pi/setup.sh --mini-screen
sudo reboot
```

Lệnh này thêm vào hệ thống:
- Overlay `vega-ili9341` (`infra/pi/mini-screen/vega-ili9341.dts`) và hai dòng `dtparam=spi=on`, `dtoverlay=vega-ili9341`
  vào `/boot/firmware/config.txt`. Màn chạy bằng driver DRM chung `panel-mipi-dbi` có sẵn trong kernel, với lệnh khởi tạo
  trong `mini-screen/vega-ili9341.txt` (setup dịch thành `/lib/firmware/vega-ili9341.bin`). Chip điều khiển của module là
  **ST7789** (nhãn hộp ghi "7789") dù loại bo đỏ này hay được bán là ILI9341; lệnh khởi tạo ILI9341 làm vỡ hình.
- Dòng `dtoverlay=ads7846,cs=1,penirq=23,…` cho cảm ứng (driver `ads7846` có sẵn trong kernel).
- Dịch vụ `vega-knob` (`mini-screen/knob.py`): đọc nút xoay qua GPIO rồi giả lập phím mũi tên, Enter, Esc qua `/dev/uinput`.
- Dịch vụ `vega-mini` (chạy bằng user `vega-kiosk`, file trong `/usr/local/lib/vega-mini/`): vẽ màn, đọc cảm ứng và núm,
  nhận dữ liệu qua MQTT bằng user `ui` (mật khẩu chép từ `infra/pi/.env` vào `/etc/vega/mini.env`). Khi chạy, nó tắt chữ của
  console trên màn nhỏ; dừng dịch vụ thì console hiện lại. Kiosk Chromium (`vega-kiosk`) bị tắt: hai cái không chạy cùng lúc.

Máy từng chạy màn nhỏ bằng kiosk Chromium (trước bản này) chỉ cần `git pull` rồi chạy lại lệnh setup, không cần reboot.

## Căn cảm ứng

Lần đầu (hoặc khi chạm lệch chỗ), căn bằng năm lần chạm:

```bash
sudo systemctl stop vega-mini
sudo -u vega-kiosk python3 /usr/local/lib/vega-mini/vega_mini.py --calibrate
sudo systemctl start vega-mini
```

Màn hiện lần lượt năm dấu **+** (bốn góc rồi giữa màn): chạm đúng tâm từng dấu, bằng đầu bút hoặc móng tay.
Kết quả lưu ở `/var/lib/vega-mini/touch.json`, chạy lại setup không ghi đè. Trên module đỏ của hộp, trục cảm ứng bị
tráo so với màn (chạm ngang thì chip báo dọc) và tấm cảm ứng hơi cong: chưa căn thì chạm trúng sai ô, căn năm điểm thì
lệch còn khoảng 10 px (đo 19/12/2026), đủ cho các ô và nút trên màn.

## Kiểm tra và sửa lỗi

Màn đã chạy trên phần cứng thật (17/12/2026, module đỏ ST7789). Nút xoay chưa thử. Nếu có trục trặc:

| Triệu chứng | Kiểm tra |
|---|---|
| Màn tối hẳn | Đèn nền chỉ bật khi driver đã nạp: chạy setup và reboot trước. Sau đó vẫn tối: kiểm tra dây LED, VCC, GND |
| Màn trắng hoặc không có hình | `dmesg \| grep -i panel-mipi-dbi` phải có dòng `Initialized`. Không có: kiểm tra dây CS, DC, RESET, và `/lib/firmware/vega-ili9341.bin` có tồn tại |
| Hình vỡ, sọc, chữ nát | Lệnh khởi tạo không khớp chip. Xem nhãn hộp: file `vega-ili9341.txt` viết cho ST7789 |
| Hình lật hoặc ngược | Sửa số sau `0x36` trong `vega-ili9341.txt`: `0x60` là mặc định (ngang, hàng chân bên phải); lộn ngược: `0xa0`; lật trên–dưới: `0x20`; lật trái–phải: `0xe0`. Chạy lại setup, reboot |
| Màu sai (xanh và đỏ đổi chỗ) | Cộng thêm `0x08` vào số sau `0x36` (ví dụ `0x68`). Màu bị âm bản: thêm dòng `0x21` ngay trước dòng `0x29` |
| Màn đứng ở hình cũ hoặc hiện chữ console | `systemctl status vega-mini` và `journalctl -u vega-mini -n 50` |
| Chấm cạnh chữ VEGAS màu đỏ hoặc cam | Không kết nối được MQTT: `docker ps` xem `mosquitto` có chạy, và `/etc/vega/mini.env` có mật khẩu (chạy lại setup) |
| Chạm không ăn | `journalctl -u vega-mini` phải có dòng `touch ADS7846 Touchscreen`. Không có: dòng `dtoverlay=ads7846` chưa nạp, hoặc kiểm tra T_CS, T_DO, T_IRQ |
| Chạm lệch chỗ | Căn cảm ứng (mục trên) |
| Xoay ngược chiều | Đổi chỗ hai dây A và B, hoặc đặt `Environment=VEGA_KNOB_PINS=27,17,22` trong `vega-knob.service` |
| Xoay không ăn | `journalctl -u vega-knob -n 20`; thử `sudo evtest` và chọn thiết bị `vega-knob` |

Chạy lại `sudo ./infra/pi/setup.sh` sau `git pull` (không cờ) vẫn giữ màn nhỏ. Muốn quay lại màn HDMI:
`sudo ./infra/pi/setup.sh --hdmi` sẽ tắt `vega-mini` và dựng lại kiosk Chromium trên HDMI, rồi xoá
dòng `dtoverlay=vega-ili9341` trong `config.txt` và `sudo systemctl disable --now vega-knob`.
