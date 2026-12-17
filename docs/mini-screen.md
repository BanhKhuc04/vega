# Màn nhỏ 2.8" và nút xoay (hộp homeserver)

Mặt trước hộp homeserver (`homeserver-rack`) có một màn TFT 2.8" SPI 320×240 (chip ST7789) cảm ứng điện trở (chip XPT2046) và
một nút xoay EC11 có nhấn. Pi 4 mở trang `/mini` (`dashboard/mini.html`) trên màn này ở chế độ kiosk. Dùng núm, cảm ứng
hoặc cả hai đều được.

| Thao tác | Tác dụng |
|---|---|
| Xoay | Chuyển trang: Phòng → Pi 4 → Việc tiếp theo → Lệnh nhanh. Trong danh sách hoặc hộp hỏi: chọn mục |
| Nhấn | Mở Lệnh nhanh, gửi lệnh đang chọn, trả lời hộp hỏi |
| Giữ 0.6 giây | Quay lại (thoát danh sách, đóng hộp hỏi, về trang Phòng) |

| Cảm ứng | Tác dụng |
|---|---|
| Vuốt trái / phải | Như xoay: sang trang sau / trang trước, hoặc chọn mục trong danh sách |
| Chạm nửa trái / nửa phải màn | Trang trước / trang sau |
| Chạm một lệnh ở trang Lệnh nhanh | Gửi lệnh đó ngay |
| Chạm **Huỷ** / **Đồng ý** trong hộp hỏi | Trả lời. Chạm chỗ khác trong hộp hỏi không làm gì |
| Giữ 0.6 giây rồi nhả | Quay lại, như giữ núm |

Khi brain hỏi xác nhận (cảnh `alert` có `confirm`), màn hiện hai lựa chọn **Huỷ / Đồng ý** và mặc định chọn Huỷ, nên lỡ tay
nhấn cũng không xác nhận. Lời nhắc (`snooze`) cho chọn **Đã xem / Báo lại 10 phút**. Câu trả lời của brain và lời nhắc hiện
thành dòng thông báo ở cuối màn.

Trên PC, mở `http://localhost:5173/mini.html` (`npm run dev` hoặc `npm run vega`) và dùng phím mũi tên, Enter, Esc thay cho núm;
chuột thay cho cảm ứng.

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
- Dòng `dtoverlay=ads7846,cs=1,penirq=23,…` cho cảm ứng (driver `ads7846` có sẵn trong kernel), và luật udev
  `/etc/udev/rules.d/99-vega-touch.rules` xoay trục cảm ứng cho khớp màn nằm ngang. Máy đã cài màn từ trước
  chỉ cần chạy lại lệnh trên để thêm hai thứ này.
- Dịch vụ `vega-knob` (`mini-screen/knob.py`): đọc nút xoay qua GPIO rồi giả lập phím mũi tên, Enter, Esc qua `/dev/uinput`.
- Kiosk mở `http://localhost:8080/mini` qua `vega-kiosk-mini` (`mini-screen/kiosk-mini.sh`). Script này chỉ vẽ lên màn SPI,
  vẽ bằng phần mềm (pixman), nên cổng HDMI vẫn trống.

## Kiểm tra và sửa lỗi

Màn đã chạy trên phần cứng thật (17/12/2026, module đỏ ST7789). Cảm ứng và nút xoay chưa thử. Nếu có trục trặc:

| Triệu chứng | Kiểm tra |
|---|---|
| Màn tối hẳn | Đèn nền chỉ bật khi driver đã nạp: chạy setup và reboot trước. Sau đó vẫn tối: kiểm tra dây LED, VCC, GND |
| Màn trắng hoặc không có hình | `dmesg \| grep -i panel-mipi-dbi` phải có dòng `Initialized`. Không có: kiểm tra dây CS, DC, RESET, và `/lib/firmware/vega-ili9341.bin` có tồn tại |
| Hình vỡ, sọc, chữ nát | Lệnh khởi tạo không khớp chip. Xem nhãn hộp: file `vega-ili9341.txt` viết cho ST7789 |
| Hình lật hoặc ngược | Sửa số sau `0x36` trong `vega-ili9341.txt`: `0x60` là mặc định (ngang, hàng chân bên phải); lộn ngược: `0xa0`; lật trên–dưới: `0x20`; lật trái–phải: `0xe0`. Chạy lại setup, reboot |
| Màu sai (xanh và đỏ đổi chỗ) | Cộng thêm `0x08` vào số sau `0x36` (ví dụ `0x68`). Màu bị âm bản: thêm dòng `0x21` ngay trước dòng `0x29` |
| Kiosk không lên | `journalctl -u vega-kiosk -n 50`. Dòng "no panel-mipi-dbi display found" nghĩa là overlay chưa nạp |
| Chạm không ăn | `sudo evtest` phải có thiết bị `ADS7846 Touchscreen`, và chạm vào thì hiện số. Không có thiết bị: dòng `dtoverlay=ads7846` chưa nạp. Có thiết bị nhưng không có số: kiểm tra T_CS, T_DO, T_IRQ |
| Chạm lệch chỗ (chạm trái mà nhận phải, hoặc trên/dưới) | Thử lần lượt các ma trận dưới đây trong `/etc/udev/rules.d/99-vega-touch.rules`, sau mỗi lần chạy `sudo udevadm trigger` rồi `sudo systemctl restart vega-kiosk` |
| Chạm đúng chiều nhưng hụt gần mép | Chỉnh `xmin`, `xmax`, `ymin`, `ymax` trong dòng `dtoverlay=ads7846` của `config.txt` (đọc số thật ở góc màn bằng `sudo evtest`), rồi reboot |
| Xoay ngược chiều | Đổi chỗ hai dây A và B, hoặc đặt `Environment=VEGA_KNOB_PINS=27,17,22` trong `vega-knob.service` |
| Xoay không ăn | `journalctl -u vega-knob -n 20`; thử `sudo evtest` và chọn thiết bị `vega-knob` |

Ma trận cảm ứng (giá trị `LIBINPUT_CALIBRATION_MATRIX`), thử theo thứ tự:

| Ma trận | Khi nào |
|---|---|
| `0 -1 1 1 0 0` | Mặc định |
| `0 1 0 -1 0 1` | Mọi hướng chạm đều ngược |
| `0 1 0 1 0 0` | Chỉ trái/phải bị ngược |
| `0 -1 1 -1 0 1` | Chỉ trên/dưới bị ngược |
| `1 0 0 0 1 0`, rồi `-1 0 1 0 1 0`, `1 0 0 0 -1 1`, `-1 0 1 0 -1 1` | Vuốt ngang mà màn hiểu thành dọc (trục bị tráo) |

Chạy lại `setup.sh` sẽ ghi lại ma trận mặc định. Đã chọn được ma trận đúng thì báo lại để sửa luôn trong `setup.sh`.

Chạy lại `sudo ./infra/pi/setup.sh` sau `git pull` (không cờ) vẫn giữ kiosk trên màn nhỏ. Muốn quay lại màn HDMI:
`sudo ./infra/pi/setup.sh --hdmi` sẽ viết lại kiosk về trang chính, rồi xoá
dòng `dtoverlay=vega-ili9341` trong `config.txt` và `sudo systemctl disable --now vega-knob`.
