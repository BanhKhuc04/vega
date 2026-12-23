# Decision Brief 0044: trang Máy tính trên màn mini 2.8"

| | |
|---|---|
| **Ngày** | 2026-12-23 |
| **Trạng thái** | Code và test xong trên nhánh. Phía Pi 4 (topic `vega/system/pc_summary`, contract v25, quyền đọc cho user `ui`) xong ở `3fcbf3b` trên `claude/pc-control-pi4-71978b` (brief 0043); chạy được trên màn thật khi cả hai nhánh vào `main` |
| **Dựa trên** | 0041 (contract v24: `pc_power`, `pc_volume`), 0020 (thẻ Confirm của `pc_power`), `docs/mini-screen.md` |
| **Sửa** | Không đổi contract hay ACL ở nhánh này. Màn mini thêm một trang, đặt giữa Việc tiếp theo và Lệnh nhanh |
| **Nhánh** | `claude/mini-pc-d1227a` |

## 1. Vấn đề

Màn mini cạnh Pi 4 chưa cho biết máy tính đang bật hay tắt, ổ còn bao nhiêu chỗ, và muốn khoá máy hay tắt tiếng thì phải nói
hoặc mở dashboard.

## 2. Quyết định

1. **Một trang mới "Máy tính"** (`PAGES` thứ tư), cùng bố cục với trang Pi 4: dải trắng trên cùng ghi tên máy (`host`,
   chưa có thì "Máy tính") và "Đang bật" / "Đã tắt"; hàng giữa hai ô: ổ còn trống (GB, chữ cam và nhãn "Ổ sắp đầy" khi
   `usedPct` trên 90) và Tập trung, tức chế độ tập trung của VEGAS (ô trắng khi đang bật); hàng dưới ba nút **Khoá máy**, **Tắt tiếng**, **Bật tiếng**.
   Chưa có topic thì dải hiện "—" và các ô hiện "--".
2. **Đọc `vega/system/pc_summary` phòng thủ** (`mini_model.pc_of`): JSON hỏng, `v` khác 1 hay `online` không phải bool thì bỏ
   cả tin, màn giữ cái đang hiện. `disk` sai (ổ không dạng `C:`, số ngoài khoảng) thì bỏ riêng trường đó. Brain chỉ gửi
   `focus` khi đang bật, nên thiếu `focus` là "không", như bộ đọc của contract. `host` qua `text()` như mọi chữ từ mạng: NFC, cắt 40 ký tự, chỉ vẽ ra chữ bằng Pillow.
3. **Gửi lệnh như màn mini vẫn gửi**: câu chữ lên `vega/system/command` bằng user MQTT `ui`, như Lệnh nhanh: "khoá máy tính",
   "tắt tiếng máy tính", "bật tiếng máy tính". Bộ phân tích cục bộ của brain (0041) hiểu cả ba khi không có AI.
4. **Khoá máy cần chạm lần hai, dùng hộp hỏi sẵn có**: brain luôn giữ `pc_power` chờ Confirm và phát cảnh `alert` có
   `confirm`, màn mini đã hiện cảnh đó thành **Huỷ / Đồng ý** (mặc định Huỷ). Chạm Đồng ý là chạm thứ hai. Không thêm hộp
   xác nhận riêng ở màn mini, vì như vậy sẽ phải xác nhận hai lần. Hộp hỏi nay ghi câu hỏi của thẻ (`data.error`, ví dụ
   "Lock the PC?") thay cho nhãn `data.title` ("confirm action"). Sửa cả `dashboard/src/mini/nav.ts` cho hai bản khớp nhau.
5. **Nút mờ khi máy tắt hoặc chưa biết** (chưa có topic). Nút mờ vẫn nhận chạm: không gửi gì, chỉ hiện "Máy tính đang tắt"
   hoặc "Chưa biết máy tính có bật không", để chạm vào nút không bị hiểu thành chạm nửa màn rồi chuyển trang.
6. **Chỉ có trên màn thật**: trang `/mini` của dashboard chưa có trang này, vì phải sửa `dashboard/src/data` và contract mới
   đọc được `pc_summary`. Đây là ngoại lệ được ghi lại của quy tắc "hai bản viết riêng thì sửa cả hai".

## 3. Phía Pi 4

- Đã xong ở `3fcbf3b`: ACL `user ui` có `topic read vega/system/pc_summary`; brain gửi `pc_summary` retained theo schema
  `pcSummary` của contract (`drive` khớp `^[A-Z]:$`), `online` lấy theo `pc_state`. Ghi lệnh không cần thêm gì: `ui` đã được
  ghi `vega/system/command`.
- Còn để ý: màn mini không tự coi tin cũ là hết hạn. Nếu chính brain dừng, tin retained cuối cùng (có thể `online:true`) vẫn
  hiện tới khi brain chạy lại và gửi tin mới.
- **Thẻ Confirm bằng tiếng Việt** (không bắt buộc): `agent.ts` tạo `data.error` bằng `describe(c)` với ngôn ngữ mặc định `en`,
  nên màn mini hiện "Lock the PC?" dù lệnh gõ bằng tiếng Việt. Truyền `run.lang` vào là màn hiện "Khoá máy tính?".

## 4. Đã kiểm

- `python -m unittest discover infra/pi/mini-screen`: thêm test cho `pc_summary` (tin hỏng, tin thiếu trường, cảnh báo ổ
  trên 90 %), nút theo núm và theo chạm, nút mờ không gửi lệnh, và đường đi đủ: chạm Khoá máy, thẻ Confirm của brain, chạm
  Đồng ý thì gửi "yes".
- `vitest dashboard/tests/mini-nav.test.ts`, `tsc`, `eslint` cho phần TypeScript.
- Ảnh xem trước vẽ trên PC Windows bằng Segoe UI vì máy không có Manrope và cairosvg (nên ảnh thiếu icon). Chưa chạy trên
  màn thật.

## 5. Để sau

- Nút gộp "Tắt tiếng / Bật tiếng" theo trạng thái thật: `pc_summary` chưa có trường mute, nên hiện để hai nút riêng.
- Trên PC dev, Pillow 12 vẽ chữ bỏ qua alpha của màu (hình chữ nhật thì không bỏ qua), nên các nhãn `dim` / `hero_dim` sáng hơn
  thiết kế. Nút mờ ở đây dùng màu đặc `P["off"]` để không phụ thuộc chuyện đó. Cần xem bản Pillow trên Pi có vẽ giống vậy không.
