# Decision Brief 0033: Kênh Telegram

| | |
|---|---|
| **Ngày** | 2026-12-07 |
| **Trạng thái** | Đã duyệt (2026-12-08): G8 như đề xuất (cửa chưa lắp nên chưa cần mở từ xa), tắt PC từ xa có Confirm (G9), giấu trí nhớ riêng tư (G10), **Telegram thay hẳn ntfy** (G12, G14) |
| **Dựa trên** | 0004 B7–B8 (ai được ra lệnh, xác nhận), 0014 (ntfy, "Telegram khoá theo ID người dùng"), 0020 (hành động ghi, thẻ Confirm), `docs/security.md` §1, §2, §9, §10a, §10b, §10c, §11 |
| **Nhánh** | `claude/telegram-d964b9`, từ `main` |

## 1. Vấn đề

Ra khỏi nhà, chủ chỉ nói chuyện được với VEGAS khi điện thoại vào tailnet và mở trang VEGAS. Thông báo thì đi qua ntfy, một chiều:
thấy "CI failed" hay "cửa mở lúc vắng nhà" nhưng không hỏi lại được, không bấm Confirm được. Telegram có sẵn trên điện thoại, chạy
cả khi Tailscale tắt, và bot Telegram không cần mở cổng nào trên Pi: bộ não tự gọi ra `api.telegram.org` (long polling).

Đổi lại, Telegram là **một nguồn từ xa** đi qua máy chủ của bên thứ ba: tin nhắn bot **không mã hoá đầu cuối**, Telegram đọc và lưu
được mọi thứ đi qua. Ai chiếm được tài khoản Telegram của chủ là ra lệnh được cho nhà. Brief này quyết định những gì được làm từ xa.

## 2. Cách làm

| # | Quyết định |
|---|---|
| G1 | **Long polling, không webhook.** `brain/src/telegram.ts` gọi `getUpdates` (`timeout=50`) bằng `fetch` của Node, không thêm thư viện. Pi sau NAT, không mở cổng, không `tailscale funnel`. Mất mạng thì chờ lùi dần (tối đa 60 s) rồi gọi lại; không bao giờ làm hỏng bộ não |
| G2 | **Cấu hình:** `TELEGRAM_BOT_TOKEN` (từ @BotFather) và `TELEGRAM_CHAT_ID` (ID của chủ). Không có token thì tắt, `offNotes` ghi một dòng; token sai dạng thì cảnh báo và tắt. Có token mà chưa có chat id thì bot chỉ nghe, không trả lời ai, và log ghi `ignored chat <id>`: chủ nhắn bot một câu rồi đọc id của mình trong log (README hướng dẫn, kể cả tạo bot với @BotFather). Bot không bao giờ nói chat id cho người lạ |
| G3 | **Chỉ chủ, chỉ chat riêng.** Nhận khi `chat.type = private` **và** `chat.id = from.id = TELEGRAM_CHAT_ID`. Tin từ người khác, nhóm, kênh: bỏ, không trả lời, ghi log `[telegram] ignored chat <id>` **một lần mỗi id** (không ghi nội dung). ID do Telegram gán theo tài khoản gửi, người khác không giả được |
| G4 | **Không phát lại.** Tin có `date` cũ hơn 60 s bị bỏ (cùng ý với lệnh MQTT cũ hơn 30 s, §1): bộ não khởi động lại sau một ngày tắt không chạy lại lệnh cũ còn trong hàng đợi của Telegram. `offset` luôn được báo lại nên mỗi tin chỉ xử lý một lần |
| G5 | **Chữ đến → cùng đường với thanh lệnh:** cùng hàng đợi một-lệnh-một-lúc, cùng `Agent.handle`, cùng giới hạn `RATE_LIMIT_PER_MIN` (10 lệnh/phút, đếm chung với màn hình), cùng log lệnh (Console › Commands hiện `origin: owner`, id `tg-…`). Trả lời bằng chữ thường (không `parse_mode`, nên chữ từ web hay mail không định dạng được gì), kèm danh sách nguồn `[n] tiêu đề https://…`, tắt xem trước link |
| G6 | **Thẻ Confirm → nút.** Câu trả lời cần xác nhận kèm hai nút **Confirm / Cancel** (inline keyboard). Bấm nút = gửi "yes" / "no" qua cùng hàng đợi, nên **hạn 30 s (`CONFIRM_TTL_S`) và luật "lệnh khác thì huỷ" giữ nguyên**. Nút mang id của lệnh: chỉ nút của thẻ mới nhất có tác dụng, bấm nút cũ thì báo "thẻ đã hết hạn". Bấm xong thì gỡ nút. Gõ "có" trong Telegram cũng được |
| G7 | **Xác nhận đúng kênh.** Lệnh từ Telegram mang cờ `remote`. Thẻ do lệnh Telegram tạo chỉ được xác nhận từ Telegram, thẻ trên màn chỉ xác nhận từ màn (cờ lưu cùng thẻ trong `agent.ts`). Như vậy người ở nhà nói "mở cửa" rồi chủ ở xa lỡ gõ "có" không mở được gì, và ngược lại |
| G8 | **Từ xa bị từ chối** (bộ não cưỡng chế, `REMOTE_DENY` trong `tools.ts`, có test): `unlock_door` và `finger` (mở cửa, thêm/xoá vân tay: người ở xa không thấy ai đứng ở cửa), `look` (camera trong nhà khi chủ vắng là nhìn người khác trong nhà, §9), `locate` và `set_home` (toạ độ không đi qua Telegram, §10). Trả lời: "Lệnh này chỉ làm được ở nhà hoặc trên Console." |
| G9 | **Từ xa vẫn làm được, vẫn Confirm như cũ:** đèn, quạt (`low`, làm ngay); thiết bị `high`, `pc_power`, thêm/dời lịch, chạy lại CI, mở URL lạ (thẻ Confirm → nút). Tưới cây, lời nhắc, tìm web, hỏi lịch, mail, CI, thời tiết, cảm biến: như gõ trên màn |
| G10 | **Trí nhớ riêng tư không lên Telegram.** Lệnh từ xa hỏi trí nhớ ("bạn nhớ gì về tôi", "tôi dậy mấy giờ") chỉ thấy mục *thường*; mục *riêng tư* (§10b) chỉ hiện trên màn và Console, câu trả lời nói "và n mục riêng tư, xem trên màn" |
| G11 | **Tin nhắn thoại:** có `STT_API_KEY` thì tải file `.ogg` (tối đa 1 MB, như `/voice/stt`) qua `getFile`, chạy `speechToText` (cùng trần `STT_MAX_MIN_DAY`, `BUDGET_USD_DAY`, cùng bộ lọc câu ảo), gửi lại "🎤 <chữ nghe được>" rồi xử lý như chữ. Không có key: "Chưa bật nghe giọng nói (STT_API_KEY), hãy gõ chữ." Âm thanh không xuống đĩa |
| G12 | **Thông báo đi: Telegram thay ntfy.** `phone.ts` gửi lên chat của chủ thay cho ntfy, cùng luật (`levelOf`: sức khoẻ, báo động luôn gửi; CI, lời nhắc, cửa chỉ khi vắng nhà; briefing, báo cáo tuần). Khẩn **có chuông**, còn lại `disable_notification`. Chỉ tiêu đề và dòng `error` ngắn, không gửi màn trả lời. Ảnh cửa (`CAMERA_SEES_DOOR=1`) gửi bằng `sendPhoto`. `NTFY_*` bị bỏ |
| G14 | **Ngoài bộ não cũng bỏ ntfy.** Pi 4 chết thì bộ não không gửi được gì, nên `infra/pi3/vega-watch.sh` tự gọi Bot API bằng `curl` (cùng bot; token trong `/etc/vega-watch.env` root `600`, đưa cho `curl` qua stdin để không hiện trong `ps`). Uptime Kuma dùng thông báo **Telegram có sẵn** của nó. `infra/pi3/setup.sh` không cài ntfy nữa, hỏi token và chat id, và tự tắt ntfy cũ (`systemctl disable --now ntfy`, gỡ `tailscale serve` cổng 443). `docs/pi-setup.md` có mục chuyển đổi cho Pi 3 đã cài |
| G13 | **Bí mật:** token nằm trong URL của mọi lệnh gọi Telegram, nên mọi chuỗi lỗi đi qua một hàm che token trước khi ghi log (có test). Không ghi nội dung tin nhắn đến từ người lạ. Token và chat id chỉ trong `.env` / `brain.env` |

## 3. Việc

| Việc | Xong khi |
|---|---|
| **T1 · Bộ não** | `telegram.ts` (polling, lọc chủ, nút, thoại), `phone.ts` (thông báo qua Telegram), `config.ts` (`telegram` thay `phone`), `service.ts` (nối vào hàng đợi và `push`), `health.ts`, `agent.ts` (`remote`: G7, G8, G10), `tools.ts` (`REMOTE_DENY`), `memory.ts` |
| **T2 · Test** | Vitest với Telegram giả (`brain/tests/faketelegram.ts`): người lạ bị bỏ, tin cũ bị bỏ, chữ → câu trả lời kèm nguồn, thẻ Confirm → nút → chạy; nút cũ, "có" trên màn không xác nhận thẻ Telegram; mở cửa, camera, vị trí bị từ chối từ xa; mục riêng tư không lên; thoại có/không STT; thông báo theo `levelOf` có/không chuông; token không bao giờ có trong log. `infra/pi3/tests/watch-test.sh` với `curl` giả |
| **T3 · Pi 3** | `vega-watch.sh`, `setup.sh` (bỏ ntfy, tắt ntfy cũ), `infra/acceptance.sh`, CI |
| **T4 · Tài liệu** | README (tạo bot với @BotFather, lấy chat id), `.env.example`, `infra/pi/brain.env.example`, `docs/pi-setup.md` (Pi 3, Uptime Kuma, chuyển đổi), `docs/security.md` §10a (thay ntfy, bỏ dòng Telegram ở §11), `docs/acceptance.md` |
| **T5 · Thử thật** | Chủ tạo bot, đặt hai biến trên Pi 4 và Pi 3, nhắn "nhiệt độ phòng ngủ", "tắt máy tính" (bấm Confirm), "mở cửa" (bị từ chối), gửi một tin thoại; rút điện Pi 4 thì Pi 3 nhắn |

## 4. Rủi ro

1. **Telegram đọc được mọi thứ** gửi qua bot: câu lệnh, câu trả lời (tiêu đề lịch, người gửi mail, lời nhắc, mục nhớ thường). Đây là cái
   giá của việc không cần Tailscale. Điều không muốn Telegram biết thì hỏi trên màn hay Console.
2. **Mất tài khoản Telegram = mất quyền ra lệnh từ xa** (trong giới hạn G8, G9). Bật mật khẩu bước 2 cho Telegram. Lộ token bot thì
   kẻ khác chỉ đọc được tin sắp tới và gửi tin *dưới tên bot*, không ra lệnh được (G3); thu hồi bằng `/revoke` ở @BotFather.
3. **Một tài khoản, một máy chạy bot:** Telegram chỉ cho một nơi gọi `getUpdates`; chạy bộ não dev trên PC với cùng token thì hai bên
   giành nhau (lỗi 409, log một dòng). Dùng bot thứ hai cho dev.
4. **Cần internet ở nhà.** Mất internet cả nhà thì cả bộ não lẫn Pi 3 đều không nhắn được, như ntfy trước đây (điện thoại ở ngoài cũng chỉ
   tới được ntfy qua internet nhà, Tailscale). Không có ntfy.sh làm trung gian nữa, nhưng Telegram thấy nội dung tin (rủi ro 1).
5. Chưa thử với Telegram thật: test dùng API giả.

## 5. Trả lời của chủ dự án (2026-12-08)

1. Cửa chưa lắp nên chưa cần mở từ xa: G8 giữ nguyên (mở cửa, vân tay, camera, vị trí bị từ chối). Tắt PC từ xa thì cần: có Confirm (G9).
2. Giấu mục nhớ riêng tư khỏi Telegram: đồng ý (G10).
3. Chuyển hẳn sang Telegram, bỏ ntfy (G12, G14).
