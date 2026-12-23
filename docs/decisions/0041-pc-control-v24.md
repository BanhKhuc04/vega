# Decision Brief 0041: máy tính, vòng B (contract v24, phía Pi 4)

| | |
|---|---|
| **Ngày** | 2026-12-23 |
| **Trạng thái** | Phía Pi 4 (contract v24, bộ não, ACL, trang quản trị, sim) xong trên nhánh; phía PC (`pc-agent/`) làm song song ở phiên khác theo cùng đặc tả |
| **Dựa trên** | 0040 (`pc_query`, riêng tư, `run.sealed`), 0020 (`pc_power`, thẻ Confirm), 0031 (`pc_open`), 0034 (trang quản trị, mục Hệ thống), 0030 (giọng đọc) |
| **Nhánh** | `claude/pc-control-pi4-71978b` (Pi 4), phiên pc-agent trên nhánh riêng |

## 1. Vấn đề

Sau 0040, VEGAS hỏi được máy tính nhưng: khi PC tắt, mỗi câu phải chờ 5 giây mới nói "máy tính chưa trả lời"; chưa biết thư mục
nào làm đầy ổ; chưa đóng được app hay chỉnh âm lượng theo số; "khoá máy tính" khi không có AI thì không hiểu; "mở cảnh xem phim"
không chạy cảnh. Trang quản trị không cho biết PC có đang chạy pc-agent không, cũng không biết Pi 4 đang chạy commit nào. Và
lần đọc thành tiếng đầu tiên sau khi khởi động thường trả 503.

## 2. Cách làm

| # | Quyết định |
|---|---|
| B1 | **Contract v24**, mọi schema `.strict()`, `ts` là chuỗi ISO, `id` theo `^[\w.-]{1,64}$`. `vega/system/pc_state` (pc-agent gửi, **retained**, Last Will `{"v":1,"online":false}`): `{v, online: true, ts, agent ≤ 20, contract, host ≤ 40}` hoặc `{v, online: false}`. `pc_query.what` thêm `space`: `{drive: "D:", items ≤ 15 × {path ≤ 120, gb ≥ 0}, partial}`, các thư mục nặng nhất của ổ cố định đầy nhất. `vega/system/pc_close` `{v, ts, id, app}` (`app` theo `START_NAME`), kết quả trên `pc_close/result` với `error` ∈ `not_running denied failed stale invalid`. `vega/system/pc_volume` `{v, ts, id, level 0–100}` hoặc `{v, ts, id, mute}`, kết quả trên `pc_volume/result` với `error` ∈ `failed stale invalid`. Cả bốn lệnh không retained |
| B2 | **PC tắt thì nói ngay**: `pc_state` có `online: false` (sửa sau review: chưa từng có `pc_state` = pc-agent cũ hơn v24, vẫn gửi và chờ như v23), thì mọi lệnh tới PC (`pc_query`, `pc_open`, `pc_close`, `pc_volume`, `pc_power`) trả lời ngay "Máy tính đang tắt hoặc chưa chạy VEGAS." và không gửi gì; với lệnh cần Confirm thì không hiện thẻ. Bộ não giữ `pc_state` trong RAM (tin retained là trạng thái lúc này) |
| B3 | **`space` là riêng tư** như `apps`, `window`, `screen` (đường dẫn thư mục là chuyện riêng): `pcPrivate`, nên không giữ lại, không retained, chỉ Piper đọc, không hỏi được từ Telegram, qua vòng AI thì câu của bộ não kết thúc lượt. Bộ não tự viết câu: tối đa 5 thư mục nặng nhất kèm GB, "(chưa quét hết ổ)" khi `partial`. Chờ 10 giây; pc-agent trả lời trong 7 giây, cắt ngắn bằng `partial: true` nếu cần |
| B4 | **`pc_close` là việc ghi**: nằm trong `WRITE` (luôn chờ thẻ Confirm như `pc_power`), `PHYSICAL` (chỉ lệnh trực tiếp của chủ) và `REMOTE_DENY` (Telegram bị chặn, kể cả qua thẻ). Tên dưới 3 ký tự không gửi ("Tên phần mềm ngắn quá"), như `start`. Câu trả lời từ từ cố định. Chờ 5 giây; pc-agent trả lời trong 4 giây |
| B5 | **`pc_volume`** không cần Confirm (như phím media); chỉ lệnh trực tiếp của chủ. "tắt tiếng" giờ là `mute: true` (trước là phím `mute` bật/tắt luân phiên), "bật tiếng" là `mute: false`. Chờ 3 giây; pc-agent trả lời trong 2,5 giây |
| B6 | **Bộ định tuyến cục bộ**, không AI, Việt lẫn Anh: "thư mục nào nặng nhất", "ổ C đầy vì gì", "what's using my disk" → `space` (kiểm trước `disks`); "âm lượng 30", "chỉnh âm lượng 50%", "volume 20", "tắt tiếng", "bật tiếng" → `pc_volume` (trên 100 thì để AI); "khoá máy tính", "lock my pc", "cho máy tính ngủ", "tắt máy tính" → `pc_power` (luôn có tên máy tính trong câu; vẫn chờ Confirm). `routeClose` chạy trước bộ định tuyến thiết bị: "đóng/close/quit <tên>" với mọi tên không phải thiết bị, phòng, cửa, rèm, "tất cả", chế độ, tiền, góp, học phí… khi **không có AI**; có AI thì chỉ tên trong `PC_APPS`, còn lại để AI hiểu ("đóng" cũng là trả hay góp: "đóng tiền điện", "đóng góp"); "tắt <tên>" chỉ khi tên là app trong `PC_APPS` ("tắt đèn", "tắt nhạc" giữ nghĩa cũ). Tên gửi đúng như chủ nói |
| B7 | **"mở cảnh xem phim"**: `sceneCommand` bỏ thêm động từ "mở" trước "cảnh/chế độ", nên chạy cảnh của chủ như "bật chế độ xem phim" |
| B8 | **Tool cho AI**: `pc_close { app }` (chờ Confirm) và `pc_volume { level } \| { mute }`; `parseToolCall` kiểm lại (một trong hai, 0–100, tên không phải đường dẫn) |
| B9 | **Trang quản trị, mục Hệ thống** (việc số 8 của báo cáo đánh giá): ô "Máy tính" (online/offline, host, phiên bản agent, contract, bật từ lúc nào hay lần cuối thấy; vàng khi contract của PC khác của Pi) và ô "Phiên bản Pi 4" (commit, contract). `setup.sh` đặt `VEGA_COMMIT` = `git rev-parse --short=12 HEAD` khi dựng stack; chạy tay thì commit hiện "—". `/api/system` thêm `version` và `pc` |
| B10 | **503 ở lần đọc đầu**: edge-tts chờ hết 10 giây, rồi Piper mới nạp giọng (vài giây trên Pi 4) và đọc, vượt 15 giây bộ não chờ vega-voice, nên bộ não trả 503 trong khi vega-voice vẫn đọc xong; trang sau 503 còn tạm bỏ giọng Pi. Sửa: vega-voice nạp giọng Piper `vi` và module edge-tts ở nền ngay khi khởi động, và bộ não chờ 22 giây (`VOICE_WAIT_MS`: 10 giây edge cộng Piper đọc vẫn vừa; cộng 4 giây của Azure vẫn dưới 30 giây của nginx). Một test giữ ba con số khớp nhau |

## 3. Việc

| Việc | Xong khi |
|---|---|
| **T1 · Contract** | `SYSTEM_PC_STATE`, `SYSTEM_PC_CLOSE(_RESULT)`, `SYSTEM_PC_VOLUME(_RESULT)`, `pcState`, `pcClose`, `pcCloseResult`, `pcVolume`, `pcVolumeResult`, `space`, v24; `packages/contract/tests/system.test.ts`; `docs/contract.md` |
| **T2 · Bộ não** | `agent.ts` (`pcStateMsg`, `pcOff`, `pcStatus`, `pc_close`, `pcVolume`), `local.ts` (`PC_ASK.space`, `PC_POWER`, `VOLUME`, `routeClose`), `scenes.ts`, `tools.ts`, `pc.ts` (`spaceText`), `bus.ts`, `service.ts`, `api.ts`, `config.ts` (`commit`), `tts.ts`; `brain/tests/pc-v24.test.ts` |
| **T3 · Hạ tầng** | ACL (`agent` ghi `pc_state` và hai `/result`, đọc `pc_close`, `pc_volume`); `setup.sh` và `docker-compose.yml` (`VEGA_COMMIT`); `voice/server.py` (làm ấm); `tools/sim` `--pc` |
| **T4 · Trang quản trị** | `dashboard/src/admin/sections/System.tsx` |
| **T5 · pc-agent** (phiên khác) | Gửi `pc_state` retained khi nối và đặt Last Will; trả lời `space`, `pc_close`, `pc_volume` trên Windows |

## 4. Giới hạn đã biết

- pc-agent bản v23 không gửi `pc_state`, nên với bộ não v24 mọi lệnh tới PC trả lời "Máy tính đang tắt…": phải triển khai cả hai
  phía cùng lúc (mục Triển khai).
- "close the curtains" hay tên thiết bị không có trong `devices.yaml` có thể thành thẻ "đóng … trên máy tính": chủ thấy thẻ và từ
  chối; pc-agent trả `not_running` nếu có gửi.
- Trả lời "yes" cho thẻ thì câu kết quả vẫn bằng tiếng Việt (ngôn ngữ lấy theo câu "yes", có từ trước).

## Triển khai

Như 0040, theo thứ tự (chủ nhà làm, không tự merge): nhánh Pi 4 rồi nhánh PC, rồi `cd ~/vega && git pull && sudo
infra/pi/setup.sh` trên Pi 4 (ACL mới, `VEGA_COMMIT`, dựng lại bộ não và vega-voice), rồi trên PC `git pull` và khởi động lại task
"VEGAS pc-agent". Thử các dòng 0041 trong `docs/acceptance.md`, đánh `[x]` khi đạt.
