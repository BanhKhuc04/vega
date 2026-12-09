# Decision Brief 0035: rà soát trang quản trị, làm lần lượt

| | |
|---|---|
| **Ngày** | 2026-12-09 |
| **Trạng thái** | Chủ dự án yêu cầu (2026-12-09): "lên plan làm lần lượt". Làm theo thứ tự mục 3, mỗi việc một PR. T1: #80. T2: Hôm nay còn 6 thẻ (một thẻ "Hệ thống" thay backup, ổ đĩa, Pi 3) và xu hướng; Quyền truy cập thành phần "Đang dùng" của Module, `#access` mở Module; `RestartBrain` và `useDraft` dùng chung cho Cài đặt và Module (#81). T3: #82. T4: #83 (lệnh cũ không có `ms`, hiện "—"). T5: #84 (chữ mới qua cùng kiểm tra như "nhớ là …"; mục riêng tư giữ riêng tư, Nhật ký ghi "(riêng tư)" thay nội dung). T6: #85 (chỉ ghi cảnh báo thật sự gửi đi; cảnh báo thường bị giữ lại khi ở nhà thì không có). Xong cả sáu |
| **Dựa trên** | 0034 (trang Admin), 0014 (watchdog Pi 3), 0033 (Telegram), sự cố Pi 3 thiếu điện ngày 2026-12-09 |
| **Sửa** | 0034 mục 3: bỏ mục "Quyền truy cập" (gộp vào Module); "Hôm nay" chỉ còn tóm tắt |

## 1. Vấn đề

Đọc lại 13 mục của trang Admin (2026-12-09), thấy ba loại việc:

- **Trùng:** "Hôm nay" và "Hệ thống" cùng hiện Pi, ổ đĩa, watchdog, backup và bảng container. "Quyền truy cập", "Module" và phần bí mật của "Cài đặt" cùng trả lời "đang nối với gì, thiếu khoá nào".
- **Thiếu chỗ:**
  - "Cài đặt" báo cần khởi động lại nhưng không có nút.
  - Ô sửa YAML không có số dòng, không so sánh trước khi lưu.
  - "Lệnh" ghi "bộ não chưa đo" thời gian xử lý.
  - Trí nhớ không sửa được nội dung.
- **Mù:** Pi 3 thiếu điện và sập lúc 01:23 ngày 2026-12-09 mà trang không hiện gì: nhịp tim chỉ có `{v, ts}`. Cảnh báo đã gửi Telegram cũng không xem lại được ở đâu.

## 2. Nguyên tắc

- Mỗi việc một PR nhỏ, có test, merge rồi mới làm việc sau.
- Không thêm dependency. Dùng thành phần Astryx và `ui.tsx` đang có.
- Không đổi quyền: mọi nút vẫn gửi lệnh như khi nói, thiết bị rủi ro cao vẫn chờ Confirm.
- Trường mới trong contract là tuỳ chọn: Pi 3 chạy bản script cũ vẫn hợp lệ.

## 3. Việc, theo thứ tự

| # | Việc | Đụng tới | Xong khi |
|---|---|---|---|
| **T1** | **Sức khoẻ Pi 3.** `vega-watch.sh` gửi thêm `throttled` (cờ `vcgencmd get_throttled`), `tempC`, `memPct` trong nhịp tim. Contract v20: ba trường tuỳ chọn trong `vega/system/watch`. Bộ não: cảnh báo "Pi 3 under-voltage" khi bit 0 (đang thiếu điện) hoặc bit 16 (đã thiếu điện từ lúc khởi động) bật, như các cảnh báo `health.ts` khác. Bit 0 chập chờn theo từng phút nên chỉ xét nó thì hay lỡ; bit 16 giữ tới lần khởi động sau nên mỗi lần khởi động chỉ báo một lần. Bit 18 (hạ xung) một mình không tính. Trang Hệ thống: thẻ Pi 3 (nhiệt độ, RAM, nguồn) | `infra/pi3/vega-watch.sh`, `packages/contract`, `brain/src/health.ts`, `System.tsx`, `docs/contract.md` | vitest: nhịp tim cũ vẫn hợp lệ, cờ thiếu điện thành cảnh báo; script qua `bash -n` |
| **T2** | **Tinh gọn.** "Hôm nay" bỏ bảng container và các thẻ trùng, chỉ còn tóm tắt + cảnh báo + xu hướng. Bỏ mục "Quyền truy cập": camera và vị trí điện thoại chuyển sang Module. Một thành phần chung cho ô "Lưu / Về brain.env / cần khởi động lại" của Cài đặt và Module. Cài đặt có banner "Khởi động lại vega-brain" như Module | `Today.tsx`, `Access.tsx`, `sections.ts`, `Modules.tsx`, `Settings.tsx`, `ui.tsx`, e2e | 12 mục; e2e admin vẫn qua; `npm run size` trong trần A3 |
| **T3** | **Sửa YAML dễ hơn.** Dưới ô sửa: tổng số dòng và vị trí con trỏ (dòng, cột); lỗi "Dòng N" có nút "Tới dòng N" chọn dòng đó (không làm cột số dòng bên cạnh: ô chữ của Astryx tự xuống dòng nên cột số sẽ lệch). Trước khi lưu hiện các dòng đổi so với bản đang dùng. Lỗi 409 giữ nguyên bản đang sửa, không bắt chép tay | `Config.tsx`, `admin.css` | vitest hàm so dòng; e2e sửa một cảnh vẫn qua |
| **T4** | **Thời gian xử lý lệnh.** Bộ não đo ms từ lúc nhận tới lúc trả lời, lưu cột `ms` trong `commands` (thêm cột, dòng cũ là null). Trang Lệnh có cột và sắp xếp theo thời gian | `brain/src/store.ts`, nơi ghi lệnh, `/api/commands`, `Commands.tsx` | vitest: lệnh mới có `ms`, dòng cũ không hỏng |
| **T5** | **Sửa mục nhớ.** `PUT /api/memory` đổi nội dung một mục (giữ id, mức, ghim), ghi vào Nhật ký, không nhận chữ rỗng hay quá dài. Ngăn chi tiết có ô sửa | `api.ts`, `store.ts`, `Memory.tsx`, `Audit.tsx` | vitest route: sửa được, rỗng `400`, id lạ `404` |
| **T6** | **Lịch sử cảnh báo.** Mỗi lần `push` (Telegram) ghi một dòng vào bảng `alerts` (lúc, nhãn, mức, đã gửi hay lỗi), giữ 30 ngày. Mục "Nhật ký" có thêm phần "Cảnh báo đã gửi" | `brain/src/store.ts`, nơi nối `push`, `api.ts`, `Audit.tsx` | vitest: push ghi dòng, cũ hơn 30 ngày bị xoá |

## 4. Để sau

| Việc | Vì sao chưa |
|---|---|
| Firmware ESP gửi phiên bản, RSSI, thời gian chạy | Phải nạp lại firmware cho board thật |
| Tóm tắt Uptime Kuma trên trang Hệ thống | Cần khoá API Uptime Kuma và Pi 3 đang tắt; T1 đã che phần quan trọng nhất (Pi 3 sống, đủ điện) |
| Tưới khi có nhiều máy tưới | Nhà mới có một máy |

## 5. Rủi ro

1. **Contract v20:** Pi 4 và Pi 3 phải cập nhật cùng `main`. Trường tuỳ chọn nên bản cũ ở hai bên vẫn chạy.
2. **Bỏ mục Quyền truy cập:** link cũ `#access` mở mục Module thay vì trang trống.
3. **Bảng `alerts`:** chỉ ghi nhãn và mức, không ghi nội dung riêng tư (như G10 của 0033).
