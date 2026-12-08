# Decision Brief 0034: Trang quản trị (Admin) dựng bằng Astryx, thay Console

| | |
|---|---|
| **Ngày** | 2026-12-08 |
| **Trạng thái** | Đã duyệt (2026-12-08): như đề xuất, mọi câu hỏi mục 13 theo đề xuất. PR 1 (T1, T2) đã merge (#71). PR 2 (T3 cảnh & luật, T4 danh sách & nhắc) #72. PR thiết kế (bảng có tìm và sắp xếp, ngăn chi tiết, Ctrl+K, biểu đồ; A3 đo theo từng màn) #73. PR 3 (T5 cài đặt + nhật ký) #74. PR 4 (T6 hệ thống + `ops.sh`) #75. PR 5 (T7 module) trên nhánh |
| **Dựa trên** | 0013 (M8, Console B7–B9), 0003 (trần JS 300 KB gzip), `docs/security.md` §1, §3, §10, §10c; 0021 (luật Zigbee), 0031 + PR #67 (`scenes.yaml`) |
| **Sửa** | 0013 B7: Console thuần TS được **thay** bằng trang Admin (React 19 + Astryx). 0003: trần 300 KB giữ cho màn VEGAS, trang Admin có trần riêng (A3) |
| **Liên quan đang mở** | 0032 (điều hoà IR, PR #65), 0033 (Telegram thay ntfy): cả hai thành module ở mục 6; dễ đụng README, `config.ts`, `brain.env.example`, số contract |
| **Nhánh** | `claude/admin-astryx-10a808`, từ `main`; nhiều PR (mục 9) |

## 1. Vấn đề

Console (M8) là một trang một cột với 8 tab chỉ đọc, thêm vài nút gửi lệnh (huỷ nhắc, bật/tắt, tưới, mở cửa, có khách, dạy đồ vật).
Mọi thứ khác phải sửa bằng tay trên Pi qua SSH: `scenes.yaml`, `rules.yaml`, `brain.env` (ngân sách AI, giọng, mood…), bật/tắt
tính năng, khởi động lại container. Chủ dự án muốn **một trang quản trị đầy đủ** cho cả dự án, dùng được trên điện thoại và PC,
dựng bằng design system Astryx của Meta, thay hẳn Console.

## 2. Ngăn xếp (đã thử, 2026-12-08)

Đã dựng thử một trang Vite 8.3 + React 19 + `@astryxdesign/core` 0.7.20 + `@astryxdesign/theme-neutral` 0.7.20 trong thư mục tạm.

| # | Quyết định |
|---|---|
| A1 | **Một entry Vite mới trong `dashboard/`**: `admin.html` + `src/admin/` (TSX). Cùng `vite.config.ts`, cùng `npm run build`, cùng ảnh `vega-ui`. Vite 8 tự biên JSX (oxc), **không cần** `@vitejs/plugin-react` (chỉ mất fast refresh lúc dev; F5 là đủ). `tsconfig` thêm `"jsx": "react-jsx"` cho `src/admin` |
| A2 | **StyleX: không cần trình biên dịch.** Astryx phát hành JS và CSS **đã biên sẵn** (`@astryxdesign/core/astryx.css`, README: *"Vite: no build plugins needed"*); `@stylexjs/stylex` chỉ là peer dep (runtime ~9 KB). Bố cục của ta dùng component bố cục của Astryx (`Stack`, `Grid`, `Layout`, `Card`) và biến token (`--spacing-*`, `--color-*`); vài dòng CSS thuần nếu cần. **Đã kiểm** plugin chính thức `@stylexjs/unplugin` 0.19.2 (`stylex.vite()`) chạy được với Vite 8/rolldown: `stylex.create` biên ra class, CSS tách ra file. Chỉ thêm nó khi thật sự viết `stylex.create` riêng (nó kéo Babel + lightningcss, binary native khi build trên Pi arm64) |
| A3 | **Kích thước: trần riêng cho từng trang.** Đo được (gzip): React 19 = 66 KB; AppShell + SideNav + Switch = 278 KB; đủ bộ (Table, Slider, Selector, Dialog, Toast, Badge, StatusDot, CodeBlock, FormLayout, TextInput, Button) = ~400 KB (chunk chính 382 KB + vài chunk tải sau). CSS Astryx 60 KB gzip (không tính vào trần JS). JS hiện tại của `dist/` là 234 KB, nên gộp chung thì vượt 300 KB. `scripts/check-size.mjs` chuyển sang đọc `manifest.json` của Vite và cộng JS **theo entry** (chunk của entry + mọi chunk nó import): `main` (màn VEGAS, kiosk Pi) ≤ **300 KB** như 0003; `admin` ≤ **450 KB**; `mini` ≤ 60 KB (dùng chung chunk nguồn dữ liệu 33 KB). Mỗi mục Admin là `lazy()` riêng nên lần mở đầu chỉ tải khung + mục đang xem. **Sửa (PR thiết kế):** trần 450 KB của `admin` là **theo từng màn**: khung trang + một mục (mọi chunk mục đó import tĩnh), lấy màn nặng nhất; tổng mọi mục chỉ in ra, không tính trần, vì không ai tải hết các mục cùng lúc. Sửa luôn lỗi đường dẫn có dấu cách trên Windows (`new URL().pathname` → `fileURLToPath`) |
| A4 | **Phục vụ trên Pi 4**: không đổi đường. `vega-ui` (nginx) đã có `try_files $uri $uri.html`, nên `/admin` → `admin.html`. `/console` và `/console.html` → `301 /admin` (giữ link cũ, bookmark trên điện thoại). Ảnh `vega-ui` vẫn build trên Pi (`npm ci` thêm react, react-dom, `@astryxdesign/core`, theme, stylex: thuần JS, không native). Gói core nặng 35 MB lúc cài nhưng chỉ phần dùng vào bundle |
| A5 | **Điện thoại**: `AppShell` tự đổi `SideNav` thành ngăn kéo dưới breakpoint; `viewport-fit=cover`; bảng dài cuộn ngang trong khung riêng như Console. e2e kiểm không cuộn ngang ở 390 px (như M8). PWA: thêm `admin.html` vào vỏ cache của `sw.js`; `/api`, `/config.js` vẫn luôn qua mạng (§10). Không làm manifest riêng (thêm vào màn hình chính từ `/admin` vẫn được) |
| A6 | **Giao diện tối**, `Theme mode="dark"` của theme neutral (Console cũ tối, Pi kiosk tối). Tiếng Việt cho nhãn (Console cũ tiếng Anh; câu lệnh gửi đi vẫn tiếng Việt như cũ) |
| A7 | **Component Astryx dùng**: `AppShell`, `SideNav`/`SideNavItem`/`SideNavSection`, `TopNav`, `Layout`, `Card`, `Table`, `Switch`, `Slider`, `Selector`, `NumberInput`, `TextInput`, `TextArea`, `FormLayout`, `Field`, `Button`, `Dialog`/`AlertDialog` (xác nhận), `Toast` (`useToast`), `Badge`, `StatusDot`, `CodeBlock` (YAML, đoạn `brain.env` để chép), `Banner` (lỗi kết nối), `EmptyState`, `Skeleton`, `Timestamp`, `ProgressBar` (ngân sách), `TabList` |

## 3. Các mục của trang

Thanh bên: **Hôm nay · Thiết bị · Cảnh & luật · Danh sách & nhắc · Trí nhớ · Cài đặt · Hệ thống · Module · Nhật ký**.

| # | Mục | Nội dung |
|---|---|---|
| S1 | **Ngang bằng Console** (làm trước, rồi xoá Console) | *Hôm nay*: Pi, AI hôm nay, thiết bị, nhắc, vị trí, backup, ổ đĩa, Pi 3 watchdog, sự cố, container. *Thiết bị*: bảng + `Switch` bật/tắt (vẫn qua `POST /api/command`, nên rủi ro cao vẫn Confirm), sparkline 24 h. *Cây & cửa* (tab ESP): độ ẩm đất, bồn, tưới N giây, mở khoá, đăng ký/xoá vân tay, nhật ký cửa, nút **có khách / hết khách**. *Nhắc*: huỷ. *Lệnh*: lọc 500 lệnh gần nhất. *Chi phí 30 ngày*. *Quyền truy cập*. *Trí nhớ*: mục nhớ, thói quen, **dạy đồ vật** (chụp, xoá ảnh mờ, học lại) |
| S2 | **Cảnh & luật** | Xem và **sửa** `scenes.yaml`, `rules.yaml` trong `TextArea` font mono; nút **Kiểm tra** (dry-run, mục 4) cho lỗi theo dòng từ `parseScenes`/`parseRules` và bảng "cảnh X bật/tắt thiết bị nào; bỏ qua khoá cửa/bơm; thiết bị chưa có"; **Lưu** chỉ bật khi không lỗi; lịch sử 20 bản, **Khôi phục**; nút chạy thử một cảnh (gửi lệnh như nói). Bật/tắt nhanh thiết bị ở mục Thiết bị |
| S3 | **Danh sách & nhắc** | Danh sách `shop`/`todo` (thêm, đánh dấu xong), lời nhắc, hẹn giờ (timer), báo thức (kể cả hằng ngày): thêm/huỷ. Mọi thay đổi đi qua `command` (cùng bộ định tuyến cục bộ, không AI). Trí nhớ như S1 |
| S4 | **Cài đặt bộ não** | Ngân sách AI/ngày (`Slider` + số), trần mỗi việc, giới hạn lệnh/phút, thời gian chờ Confirm, giờ bản tin sáng, ngôn ngữ, giọng đọc vi/en, mood bật/tắt, gợi ý ghi nhớ, báo động cửa (log/on), **app PC được phép** (tập con của `PC_APPS`). Mỗi dòng ghi nguồn (mặc định / `brain.env` / sửa trên trang) và **áp dụng ngay** hay **cần khởi động lại**. **Bí mật không bao giờ hiện hay sửa**: chỉ "đã đặt / chưa đặt" (khoá AI, STT, Azure, Tavily, YouTube, GitHub, Google, ntfy/Telegram, mật khẩu MQTT) |
| S5 | **Hệ thống** | Pi 4 (nhiệt, CPU, RAM, uptime, ổ đĩa), Pi 3 watchdog, container (`health.sh`), board ESP (online, lần cuối, firmware nếu có), backup (lần cuối, có off-site), chi phí, nhật ký lệnh. **Khởi động lại một container** trong danh sách cố định (mục 5) |
| S6 | **Module** | Bảng module tuỳ chọn với trạng thái, cấu hình cần, bật/tắt, form hướng dẫn (mục 6) |
| S7 | **Nhật ký quản trị** | Mọi thay đổi từ trang: lúc nào, cái gì, giá trị cũ → mới (không bao giờ ghi bí mật) |

## 4. Sửa `scenes.yaml` và `rules.yaml`

| # | Quyết định |
|---|---|
| Y1 | **Bản đang chạy nằm trong SQLite** (bảng `config_files(name, text, ts, by)`, giữ 20 bản mỗi tên). Lúc khởi động: có bản trong SQLite thì dùng, không thì đọc `/config/*.yaml` (repo, mount chỉ đọc như cũ) làm bản gốc. Lý do: không phải mount file đọc-ghi vào container (đổi tên nguyên tử không chạy trên file bind-mount), `brain.db` đã có trong backup mã hoá, lịch sử sẵn trong bảng. Trang ghi rõ "đang dùng bản sửa trên trang (từ …)" và có nút **Về bản gốc của repo** |
| Y2 | **Kiểm tra trước, ghi sau**: `POST /api/config/{scenes,rules}/check {text}` chạy đúng `parseScenes`/`parseRules` (không viết parser mới), trả lỗi + bản tóm tắt dry-run: thiết bị được chạm, thiết bị không có trong registry, khoá cửa/bơm bị bỏ qua, luật trùng tên, cảnh trùng tên với cảnh có sẵn (`sleep`, `focus`). Không chạy hành động nào |
| Y3 | **Ghi an toàn**: `PUT /api/config/{name} {text, base}`: `base` là mã băm bản đang sửa; khác bản hiện tại thì `409` (hai tab cùng sửa). Văn bản có lỗi → `422`, không ghi. Ghi bản mới trong một transaction, bản cũ giữ trong lịch sử, rồi **nạp lại nóng** (luật và cảnh dựng lại từ văn bản mới; không khởi động lại). Tối đa 64 KB (route này riêng; các route khác giữ 4 KB; nginx `client_max_body_size 64k` chỉ cho `/api/config/`) |
| Y4 | `devices.yaml` (sổ Zigbee) **chỉ xem** ở bước này: nó đổi topic MQTT mà Zigbee2MQTT dùng, sửa sai là mất điều khiển thiết bị |

## 5. Khởi động lại dịch vụ an toàn

Bộ não **không** có quyền vào Docker (§10: socket Docker = root, không bao giờ mount vào container). Cách làm, theo mẫu `health.sh`
và `pc_power`:

| # | Quyết định |
|---|---|
| O1 | **Người trợ giúp trên máy chủ** `infra/pi/ops.sh`, chạy bằng systemd (`vega-ops.service`, cài bởi `setup.sh`), user root như `health.sh` (cần docker). Nó nghe topic **`vega/system/ops`** qua `mosquitto_sub -u ops` (bỏ tin retained) và chỉ hiểu đúng một việc: `{"v":1,"ts":…,"id":…,"action":"restart","service":"<tên>"}` |
| O2 | **Danh sách cố định trong script**: `vega-brain`, `vega-voice`, `vega-vision`, `vega-ui`, `mosquitto`. Tên khác, `ts` lệch quá 30 s, thiếu trường, JSON sai → bỏ, ghi journald. Lệnh chạy là `docker compose restart <tên>` với tên lấy từ danh sách (không bao giờ nội suy chuỗi từ tin nhắn). Tối đa 1 lần mỗi 60 s cho mỗi container |
| O3 | **Kết quả** về `vega/system/ops/result {id, ok, error?}`. **Sửa (PR 4):** thêm topic thứ ba `vega/system/ops/state` (retained): `ops.sh` báo đang chạy lúc khởi động, broker xoá bằng Last Will khi nó dừng; nhờ vậy trang biết có helper hay không mà không phải đoán. ACL: chỉ `brain` ghi `vega/system/ops`; user mới `ops` chỉ đọc `vega/system/ops`, chỉ ghi `.../result`. Contract +1 (hai topic). Chưa cài `ops.sh` thì nút khởi động lại bị khoá, kèm câu hướng dẫn |
| O4 | **Mọi lần khởi động lại phải xác nhận** bằng `AlertDialog` ghi đúng tên container và hậu quả ("VEGAS sẽ không nghe lệnh khoảng 20 s"), và ghi nhật ký quản trị. Lệnh tự nhiên ("khởi động lại vision") **không** được làm: chỉ nút trên trang, không có tool AI |
| O5 | Pi 3 (Uptime Kuma, Zigbee2MQTT, DNS, tai vệ tinh) chỉ hiện trạng thái ở bước này; khởi động lại trên Pi 3 để sau |

## 6. Module

Module là một tính năng tuỳ chọn cần phần cứng, khoá, hay dịch vụ riêng. Danh sách nằm trong code (`brain/src/modules.ts`), không
tải gì từ ngoài, không "cài" code mới lúc chạy.

| Module | Cần gì | Trạng thái lấy từ |
|---|---|---|
| Zigbee (0021, 0024) | `DEVICES_FILE`, Zigbee2MQTT trên Pi 3 | sổ thiết bị, tin trạng thái của Zigbee2MQTT |
| ESP cây (0025) | board ESP + `device` MQTT | registry (online, lần cuối) |
| ESP cửa (0025) | board ESP + vân tay | registry |
| Điều hoà IR Daikin (0032) | board ESP IR | registry (sau khi PR #65 vào) |
| Telegram (0033) | bot token (bí mật), chat ID | config (sau khi 0033 vào); thay ntfy |
| Camera / vision (M7, 0029) | `vega-vision`, camera, model nhúng | `health.sh`, `/vision` |
| Tai nghe "Hey Vegas" (M12) | pc-agent / Pi 3 | lần cuối nghe |
| Ollama (M15) | `LLM_LOCAL` URL | gọi thử `/api/tags` khi mở trang |
| Google lịch, Gmail (M4) | client ID/secret, token | config, lần làm mới token |
| GitHub CI (M3) | token (bí mật), `GITHUB_REPOS` | config, lần hỏi gần nhất |
| Tìm web (M6) | `TAVILY_API_KEY` | config, số lần/tháng |
| YouTube (0031) | `YOUTUBE_API_KEY` | config |
| Giọng Azure (0030) | khoá + vùng | config, ký tự hôm nay |
| Thời tiết | `WEATHER_LAT/LON` | config |

| # | Quyết định |
|---|---|
| M1 | **Trạng thái**: `bật` / `tắt` / `thiếu cấu hình` (liệt kê khoá thiếu, bí mật chỉ "chưa đặt") / `lỗi` (đã bật nhưng không thấy thiết bị/dịch vụ). Mỗi module ghi brief của nó |
| M2 | **Bật/tắt lưu trong SQLite** (`settings`, khoá `module.<id>`). Mặc định = có cấu hình thì bật (giữ đúng hành vi hiện nay). Tắt = bộ não không khởi động phần đó lúc chạy. Phần lớn module dựng một lần trong `service.ts`, nên **cần khởi động lại `vega-brain`**: trang nói rõ và có nút (qua O1–O4). Module nào bật/tắt nóng được (tìm web, YouTube, thời tiết, Ollama: chỉ là tra config lúc gọi) thì áp dụng ngay |
| M3 | **Form hướng dẫn chỉ cho cấu hình không bí mật** (`GITHUB_REPOS`, `WEATHER_LAT/LON`, chat ID Telegram, `LLM_LOCAL` URL…), kiểm bằng zod như `config.ts`, lưu thành ghi đè trong `settings`. **Bí mật thì không nhập qua trang**: trang hiện đoạn `brain.env` mẫu trong `CodeBlock` để chép, và các bước (`nano infra/pi/brain.env`, rồi bấm khởi động lại) |
| M4 | Phần cứng (board ESP) không bật/tắt từ trang: chỉ hiện trạng thái và hướng dẫn nạp firmware/ghép MQTT |
| M5 | **Sửa (PR 5):** bật/tắt nóng là tìm web, YouTube và giọng Azure (tra config lúc dùng). Thời tiết và Ollama dựng một lần trong `service.ts` nên cần khởi động lại như Telegram, GitHub, Google, Zigbee. Camera chỉ hiện trạng thái (container `vega-vision`), như phần cứng. Giá trị không bí mật lưu thành `env.<KEY>` trong `settings` và `main.ts` gộp vào trước `loadConfig`, nên qua đúng kiểm tra của `brain.env`. Đoạn `brain.env` mẫu là một khối `<pre>` thay cho `CodeBlock` (giữ trần kích thước). Tắt một module không đổi "đã đặt" của khoá trong Cài đặt |

## 7. Cài đặt bộ não

| # | Quyết định |
|---|---|
| C1 | **Ghi đè trong SQLite** (`settings(key, value, ts)`), lớp trên `brain.env`: `loadConfig(env, overrides)`. Danh sách khoá **cố định** với zod và cùng giới hạn như `config.ts` (thêm cận trên: ngân sách ≤ $5/ngày, lệnh/phút 1–30, Confirm 5–120 s). Khoá ngoài danh sách → `400` |
| C2 | **Áp dụng ngay** (đọc `config` lúc dùng): ngân sách, trần mỗi việc, mood, gợi ý ghi nhớ, báo động cửa, giờ bản tin, app PC được phép, giọng đọc. **Cần khởi động lại**: ngôn ngữ, module (M2). `GET /api/settings` trả từng khoá với `source` và `live` |
| C3 | **Không thể tắt an toàn qua trang**: Confirm của khoá cửa và `pc_power`, quy tắc nội dung ngoài, ACL, trần 4 KB… không phải là cài đặt |
| C4 | **Bí mật**: API chỉ trả `{set: boolean}`; không có route nào ghi bí mật |

## 8. Bảo mật

| # | Quyết định |
|---|---|
| B1 | **Ai mở được**: như Console. Trang và `/api/*` chỉ nghe `127.0.0.1` và địa chỉ Tailscale (§1), token `CONSOLE_TOKEN` trong `/config.js`, so sánh thời gian cố định. Không mở ra LAN |
| B2 | **Sửa một lỗ có sẵn**: `/config.js` là một script, nên một trang web lạ mở trên máy trong tailnet có thể nhúng `<script src="http://<pi>:8080/config.js">` và đọc token Console cùng mật khẩu MQTT `ui`. nginx trả `403` cho `/config.js` khi `Sec-Fetch-Site: cross-site` (Chrome, Edge, Firefox, Safari ≥ 16.4 đều gửi). Kiểm trong CI (job `docker`, curl) |
| B3 | **CSRF**: token đi trong header `Authorization`, không phải cookie, nên trang lạ không gửi kèm được. Các route ghi còn đòi `content-type: application/json` (trình duyệt phải preflight; ta không trả header CORS nào) và từ chối `Sec-Fetch-Site: cross-site` |
| B4 | **Xác nhận**: `AlertDialog` cho khởi động lại, lưu luật/cảnh, khôi phục bản cũ, về bản gốc, tắt module, xoá vân tay, xoá đồ vật. Mở cửa và `pc_power` vẫn đi qua lệnh nên **vẫn cần Confirm trên màn VEGAS** như cũ (trang không có đường tắt) |
| B5 | **Nhật ký quản trị** bảng `admin_audit(ts, action, target, before, after)`; không bao giờ ghi bí mật; giữ 1000 dòng; có trong backup |
| B6 | **Nội dung ngoài không kích hoạt gì**: không tool AI nào sửa cài đặt, luật, cảnh, module, hay khởi động lại; chỉ route HTTP có token. Văn bản trên trang (tên lệnh, câu trả lời, YAML) vẫn chèn dạng text (React không dùng `dangerouslySetInnerHTML`) |
| B7 | `docs/security.md` thêm mục §10e (trang Admin, ops helper, B2) |

## 9. Thay đổi API bộ não, contract

Route mới (đều cần token, JSON, `no-store`):

- `GET /api/lists`, `GET /api/timers` (hẹn giờ + báo thức); thêm/xoá đi qua `POST /api/command`.
- `GET /api/config/:name`, `POST /api/config/:name/check`, `PUT /api/config/:name`, `GET /api/config/:name/history`,
  `POST /api/config/:name/restore {ts | "repo"}` với `name ∈ {scenes, rules, devices}` (`devices` chỉ GET).
- `GET /api/settings`, `PUT /api/settings {key, value}`.
- `GET /api/system` (gộp Pi, container, Pi 3, ESP, backup, ops helper có hay không), `POST /api/system/restart {service}`.
- `GET /api/modules`, `PUT /api/modules/:id {enabled?, config?}`.
- `GET /api/audit`.

Contract: `vega/system/ops`, `vega/system/ops/result` (+1 version; sắp xếp lại số nếu 0032/0033 vào trước). ACL thêm user `ops`.

## 10. Việc

| Việc | PR | Xong khi |
|---|---|---|
| **T1 · Khung** | 1 | Deps (react, react-dom, `@astryxdesign/core`, theme-neutral, `@stylexjs/stylex`), `admin.html`, `src/admin/main.tsx` với AppShell/SideNav/định tuyến hash, `api()` + lỗi như Console, `check-size.mjs` theo entry, nginx `/console → /admin`, B2 |
| **T2 · Ngang bằng Console** | 1 | S1 đủ mọi thứ Console làm; e2e `m8.spec.ts`, `m19.spec.ts`, `m27b.spec.ts` chuyển sang `/admin` và vẫn qua; xoá `console.html`, `src/console/`; sửa link (màn VEGAS, README, setup.sh, docs) |
| **T3 · Cảnh & luật** | 2 | Y1–Y4, route `config`; vitest: lỗi không ghi, `409` khi `base` cũ, lịch sử 20, nạp lại nóng, về bản gốc; e2e sửa một cảnh |
| **T4 · Danh sách & nhắc** | 2 | S3; vitest route; e2e thêm/xong một món |
| **T5 · Cài đặt + nhật ký** | 3 | C1–C4, B5; vitest: khoá lạ `400`, ngoài khoảng `400`, bí mật chỉ `set`, ngân sách áp dụng ngay; e2e đổi ngân sách |
| **T6 · Hệ thống + ops** | 4 | O1–O5, `ops.sh` + unit systemd + `setup.sh` + ACL + contract; test shell cho `ops.sh` (tên lạ, `ts` cũ, retained bị bỏ); vitest route; e2e nút bị khoá khi chưa có helper |
| **T7 · Module** | 5 | M1–M4, `modules.ts`, đọc `module.<id>` trong `service.ts`; vitest trạng thái và bật/tắt; e2e trang Module |
| **T8 · Tài liệu** | mỗi PR | README, `docs/security.md` §10e, `docs/contract.md` |

Mỗi PR: `npm run lint`, `npm run check`, `npx vitest run`, e2e, `npm run size` qua; merge `origin/main` mới nhất trước khi mở;
mô tả tiếng Việt có ảnh chụp (PC + điện thoại 390 px).

## 11. Nghiệm thu

| # | Kiểm |
|---|---|
| N1 | Trên Pi: `/admin` mở được qua Tailscale, `/console` chuyển sang `/admin`; mở từ máy LAN ngoài tailnet thì không vào được |
| N2 | Mọi nút của Console cũ làm được trên Admin; mở cửa vẫn hiện Confirm trên màn VEGAS |
| N3 | Sửa `scenes.yaml` có lỗi → không lưu, báo đúng dòng; sửa đúng → "xem phim" chạy theo bản mới không cần khởi động lại; khôi phục bản trước được |
| N4 | Đổi ngân sách AI trên trang → chip `BUDGET` theo trần mới ngay; `brain.env` không đổi; nhật ký ghi cũ → mới |
| N5 | Không trang/route nào trả về giá trị bí mật (test quét JSON của mọi `GET`) |
| N6 | Khởi động lại `vega-vision` từ trang → có hộp xác nhận, container khởi động lại, kết quả hiện; gửi tay `vega/system/ops` với tên lạ → bị bỏ |
| N7 | Tắt module Tìm web → hỏi web thì VEGAS nói tính năng đang tắt; bật lại được ngay |
| N8 | `npm run size`: `main` ≤ 300 KB, `admin` ≤ 450 KB mỗi màn (A3); không cuộn ngang ở 390 px |
| N9 | Trang lạ nhúng `/config.js` từ origin khác → `403` |

## 12. Rủi ro

1. **Astryx còn 0.x** (0.7.20, đổi API giữa các bản nhỏ): khoá phiên bản chính xác (`-E`), nâng cấp có chủ đích bằng
   `astryx upgrade`. Gói lớn (~400 KB gzip đủ bộ) so với Console 6 KB: chấp nhận vì trang chỉ mở trên điện thoại/PC, không trên kiosk.
2. **Hai nguồn cấu hình** (`brain.env` và ghi đè trong SQLite) dễ gây "sao sửa file không ăn": trang và log khởi động luôn ghi nguồn
   của mỗi khoá; có nút "bỏ ghi đè".
3. **Sửa luật sai** có thể bật/tắt thiết bị bất ngờ: dry-run + xác nhận + lịch sử để quay lại. Luật vẫn không chạm khoá cửa, bơm.
4. **`ops.sh` chạy root**: nhỏ, danh sách cứng, không nội suy chuỗi, có test. Lộ mật khẩu `brain` (đã ghi được mọi lệnh) thì thêm
   được khả năng khởi động lại 5 container, không hơn.
5. **Đụng PR đang mở** (0032, 0033): số contract, `config.ts`, README. Merge `main` trước mỗi PR; module IR/Telegram chỉ thêm khi
   các PR đó vào.

## 13. Câu hỏi cho chủ dự án

1. **Ai mở được**: giữ như Console (ai mở được trang trong tailnet/kiosk là quản trị được, B1), hay muốn **mã quản trị riêng** gõ
   một lần trên mỗi máy (kiosk Pi chỉ xem)? Đề xuất: giữ như Console + B2–B5.
2. **Bản sửa cảnh/luật nằm trong SQLite** (Y1), file trong repo thành bản gốc: đồng ý? (Cách khác: mount thư mục cấu hình đọc-ghi.)
3. **Khởi động lại qua `ops.sh` trên máy chủ** (O1–O5): đồng ý? Hay chỉ cho khởi động lại `vega-brain` (tự thoát, Docker dựng lại)
   và bỏ helper?
4. **Trần JS riêng cho Admin 450 KB gzip** (A3), màn VEGAS giữ 300 KB: đồng ý?
5. **Tiếng Việt** cho nhãn trang (A6): đồng ý? Không làm ở bước này: nhập bí mật qua trang, sửa `devices.yaml`, khởi động lại trên Pi 3,
   cài module "từ chợ" (tải code lúc chạy).
