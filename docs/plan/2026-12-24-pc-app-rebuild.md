# Kế hoạch: VEGAS thành ứng dụng trên PC (2026-12-24)

| | |
|---|---|
| **Trạng thái** | Kế hoạch, chưa có code. Chủ đọc, quyết các mục ở §9, rồi mới bắt đầu giai đoạn 1 |
| **Dựa trên** | Đánh giá chuyên gia `docs/review/2026-12-24-expert-review.md` (PR 223), brief 0040–0044, `docs/contract.md` (v25), `pc-agent/README.md` (bản của PR 213), `docs/mini-screen.md`, `docs/security.md` §10d |
| **Không làm lại** | PR 213 (khay, quả cầu nổi, ô hỏi, trạng thái giọng), screen vision (brief 0045 nhánh `claude/screen-vision`, contract v26, `overlay.py`), trí nhớ tự học và gợi ý (brief 0045 nhánh `claude/memory-proactive-7c57ca`), PR 222 (báo ổ đầy). Kế hoạch này **đứng trên** các việc đó |
| **Hình mẫu** | `docs/plan/2026-12-24-pc-app-mockups.html` (6 màn chính, mở bằng trình duyệt) |

---

## 0. Tóm tắt cho người bận

**Đề xuất:** một ứng dụng desktop tên **VEGAS** trên PC, gồm hai phần đã có sẵn một nửa:

1. **Vỏ Windows = pc-agent (Python) + cửa sổ WebView2** (`pywebview`, đã cài và đang chạy trong PR 213). Không thêm runtime
   mới, không thêm ngôn ngữ mới, không chiếm thêm ổ C. pc-agent vẫn giữ mic, wake word, STT, đọc màn hình, camera của PC, quả cầu nổi.
2. **Giao diện = một trang React mới trong `dashboard/`** (`desk.html`, cạnh `admin.html` và `mini.html`), dùng lại contract, lớp
   dữ liệu MQTT, các mục của trang quản trị và lõi plasma của màn chính. Một nguồn code giao diện cho PC, điện thoại và (nếu giữ) kiosk.

Vì sao không Tauri hay Electron: cả hai đều phải chạy **thêm** một tiến trình cạnh pc-agent (Python vẫn cần cho mic, OCR, camera,
Ollama cục bộ), thêm một ngôn ngữ hoặc 200 MB Chromium, mà không cho thêm gì chủ cần lúc này. Giao diện viết bằng web nên nếu
sau này cần Tauri, chỉ thay vỏ (§2.2).

**Sáu giai đoạn**, mỗi giai đoạn dùng được ngay và có mục nghiệm thu (§5):

| GĐ | Tên | Kết quả cho chủ | Công sức |
|---|---|---|---|
| 0 | Dọn nền | PC chạy từ `main` sạch, Ollama đủ context, luật riêng tư đã quyết | 2–3 ngày |
| 1 | Khung app, Hôm nay, Trò chuyện | `Ctrl+Alt+V` mở VEGAS: đồng hồ, việc tiếp theo, chat có lịch sử, trạng thái giọng rõ | 6–8 ngày |
| 2 | Tập trung, nhắc việc, báo thức | Deep Work không còn chạy lại từ 25:00, nhắc và báo thức hiện trên PC | 5–6 ngày |
| 3 | Nhà, Trí nhớ, Hệ thống, Cài đặt | Toàn bộ trang quản trị nằm trong app; `admin.html` chuyển hướng | 5–7 ngày |
| 4 | Camera | Xem camera, "cái gì đây", dạy đồ vật, ngay trong app | 6–8 ngày |
| 5 | Giọng và AI riêng tư cục bộ | STT trên GPU của PC, không lượt riêng tư nào lên cloud | 6–9 ngày |
| 6 | Dọn web cũ | Màn chính chỉ còn vai kiosk, bỏ bản `mini.html` trùng | 2–3 ngày |

Tổng khoảng **6–8 tuần** làm buổi tối. GĐ 5 chạy song song với GĐ 2–4 được (khác file).

**Ba bước đầu tiên:** (1) gộp hoặc đóng PR 213 và 222, cho PC chạy từ `main` sạch; (2) đặt `OLLAMA_CONTEXT_LENGTH=8192` và chủ chọn
luật "PC tắt thì sao"; (3) tạo `dashboard/desk.html` với khung điều hướng và màn Hôm nay, `desktop.py` mở `/desk.html` thay cho `/`.

---

## 1. Kiểm kê: có gì hôm nay, đi đâu

Ký hiệu: **→ App** chuyển sang app PC · **Giữ** ở lại Pi (kiosk, màn mini, điện thoại) · **Gộp** nhập vào một màn khác · **Bỏ**.

### 1.1 Màn chính `index.html` (HUD, 12 cảnh của `vega/ui/scene`)

| Thứ | Hôm nay | Đi đâu | Ghi chú |
|---|---|---|---|
| Lõi plasma WebGL, nhãn VEGAS, `orbcss.ts`, `noise.js` | Tâm màn chính | **→ App** (thu nhỏ) + **Giữ** | Lõi to ở đầu màn Hôm nay và Trò chuyện; quả cầu nổi của PR 213 đã port cùng hàm nhiễu |
| Cảnh `idle`: phòng (nhiệt, ẩm, CO₂, có người), lưới thiết bị, CI, ngân sách AI, việc tiếp theo | Hai cột hai bên lõi | **Gộp** vào Hôm nay | Cảm biến chưa có phần cứng: thẻ hiện trạng thái trống thật thà, không dữ liệu mẫu |
| Cảnh `listen`, `think` (sóng, transcript, chip Parse/Plan) | Toàn màn | **Gộp** vào trạng thái giọng (thanh trên, quả cầu, khung chat) | Không còn chiếm màn: chủ vẫn làm việc khác |
| Cảnh `research` (nguồn, bước, so sánh, log) | Lưới 7 panel | **Gộp** thành thẻ trả lời trong Trò chuyện | Giữ nguồn trích dẫn và bước; bỏ panel trang trí |
| Cảnh `locate` (bản đồ OSM, lộ trình, NMEA) | Toàn màn | **Gộp** thành thẻ trong Trò chuyện | `osm.ts` dùng lại; bỏ luồng NMEA giả |
| Cảnh `vision` (khung camera, hộp đồ vật, "Xem trực tiếp") | Toàn màn | **→ App** màn Camera | `vision.js` (424 dòng) là mẫu, phần sống ở `/vision/live` |
| Cảnh `briefing` (lịch, mail, phòng, CI) | Toàn màn | **Gộp** thành thẻ đầu màn Hôm nay buổi sáng | |
| Cảnh `focus` (25:00, Pause, End) | Thẻ dưới lõi | **→ App** màn Tập trung | Sửa lỗi F6: thêm `ends_at`, bỏ chữ mẫu "VEGAS phase 1 · registry service" |
| Cảnh `alert` (Confirm/Cancel, Explain, Open, Snooze) | Thẻ đỏ + viền nháy | **→ App** hộp xác nhận + thông báo Windows | Confirm vẫn do brain quyết; app chỉ gửi "có"/"không" như hôm nay |
| Cảnh `success` | Thẻ xanh | **Gộp** thành thông báo nhỏ (toast) | |
| Cảnh `sleep` | "Good night", đếm tắt đèn | **Giữ** trên kiosk; app chỉ mờ đi và tắt âm báo | |
| Cảnh `media` + `#player` (YouTube) | Thanh dưới | **→ App** thanh "Đang phát" | Nhạc trên PC đã mở Spotify (PR 212); video YouTube phát trong app |
| Thanh trên: đồng hồ, `PI · 52°C`, chip SIM/LIVE, MIC OFF, CAM OFF, AWAY, LOCAL AI | Đầu màn | **→ App** thanh trạng thái | Chip AI đổi thành 3 trạng thái: Cục bộ / Cloud / Không có AI |
| Nút QUALITY, mưa (`rain.js`), viền nháy, scanline, callout CORE TEMP | Trang trí | **Bỏ** trong app, **Giữ** trên kiosk | App dùng hằng ngày cần yên, không trang trí chạy liên tục |
| Ô gõ "Ask VEGAS…", khung chat (`chat.ts`) | Dưới màn | **→ App** màn Trò chuyện + bảng chat gọn | Thêm lịch sử (hôm nay chat mất khi tải lại) |
| Nút mic (`ptt.ts`, ghi bằng trình duyệt, gửi `/voice/stt`) | Ô gõ | **Bỏ** trên PC, **Giữ** trên điện thoại | Trên PC chỉ pc-agent giữ mic: hai nơi cùng mở mic là lỗi |
| Nút loa (`speech.ts`, đọc bằng trình duyệt) | Ô gõ | **Bỏ** trên PC | pc-agent đã đọc (Piper hoặc VieNeu) |
| Chia sẻ vị trí điện thoại (`geo.ts`) | Ẩn | **Giữ** trên điện thoại | Không có nghĩa trên PC |
| PWA (`manifest`, `sw.js`) | Cài trên điện thoại | **Giữ** | Thêm `desk.html` vào cache, tăng `CACHE` |

### 1.2 Trang quản trị `admin.html` (12 mục, React)

| Mục | Đi đâu trong app | Ghi chú |
|---|---|---|
| Hôm nay (tổng quan, cảnh báo đỏ) | **Gộp** vào Hôm nay (cảnh báo) và Hệ thống (số liệu) | Dịch cảnh báo đỏ sang tiếng Việt (review §6.2) |
| Thiết bị | **→ App** màn Nhà | |
| Cây & cửa (ESP) | **Gộp** vào Nhà | Trống tới khi có board |
| Danh sách & nhắc | **→ App** màn Việc | Thêm báo thức |
| Cảnh & luật (YAML, diff) | **Gộp** vào Nhà, mục "Cảnh & luật" | Giữ trình sửa YAML và diff hiện có |
| Trí nhớ | **→ App** màn Trí nhớ | Nhận thêm mục "tự học" của brief 0045 khi nhánh đó vào |
| Lệnh | **Gộp** vào Hệ thống | |
| Chi phí | **Gộp** vào Hệ thống | |
| Hệ thống (container, backup, khởi động lại) | **→ App** màn Hệ thống | Thêm: commit pc-agent, trạng thái gate Ollama (review F3, F4) |
| Module | **Gộp** vào Cài đặt | |
| Cài đặt | **→ App** màn Cài đặt | Thêm nhóm "Trên PC này" (giọng, mic, phím tắt, camera) do pc-agent giữ |
| Nhật ký (audit) | **Gộp** vào Hệ thống | |

Trang `admin.html` **giữ** tới hết GĐ 3, rồi chuyển hướng tới `desk.html` cùng mục (điện thoại mở cùng app, bố cục hẹp).

### 1.3 Màn mini (`mini.html` và `vega_mini.py`)

| Thứ | Đi đâu | Ghi chú |
|---|---|---|
| Màn thật 2.8" (`infra/pi/mini-screen/vega_mini.py`, Python vẽ framebuffer) | **Giữ** nguyên | Chỉ đọc MQTT; mọi thay đổi contract ở đây là thêm trường tuỳ chọn nên không vỡ |
| Trang `dashboard/mini.html` (bản xem thử viết lại bằng TypeScript) | **Bỏ** ở GĐ 6 | `docs/mini-screen.md` ghi "sửa trang nào thì sửa cả bên kia": hai bản viết tay là nợ. `vega_mini.py --png` đã xem thử được không cần màn |

### 1.4 pc-agent (bản PR 213)

| Thứ | File | Đi đâu |
|---|---|---|
| Wake word "Hey VEGAS", ghi câu, nghe tiếp, barge-in, "thôi/dừng" | `agent.py`, `ear.py` | **Giữ** trong pc-agent; app hiện trạng thái qua cầu nối (§2.4) |
| STT: sherpa-onnx tiếng Việt cục bộ cho câu ngắn, Groq cho câu dài | `ear.py`, `bench_stt.py` | **Giữ**, đổi mặc định ở GĐ 5 (§6.2) |
| TTS: Piper qua Pi, VieNeu trên PC | `agent.py` | **Giữ** |
| Nhận giọng chủ, sự kiện âm thanh (M12, M13) | `enrol.py`, `ear.py` | **Giữ**; nút "Thu giọng" ở Cài đặt › Giọng nói (2026-12-25) |
| Khoá/ngủ/tắt, mở app, đóng app, âm lượng, hỏi PC | `power.py`, `opener.py`, `control.py`, `query.py` | **Giữ**; thêm nút nhanh ở Hôm nay (vẫn đi brain, vẫn Confirm) |
| Khay, cửa sổ WebView2 | `desktop.py` | **Giữ**, mở `desk.html`, thêm cầu nối JS |
| Quả cầu nổi, ô hỏi một dòng, viền sáng | `orb.py`, `ask.py`, `glow.py` | **Giữ** làm "chế độ nhỏ" của app |
| Lớp vẽ trên màn (screen vision) | `overlay.py` (nhánh đang làm) | **Giữ** |
| `mic_check.py`, `record_wake.py` | công cụ | **Giữ** (dòng lệnh) |

### 1.5 Pi 4

Bộ não, Mosquitto, luật, cảm biến, Telegram, Piper, `vega-vision` (camera cắm Pi), backup, health, màn mini: **giữ nguyên trên Pi**.
App PC là một màn hình nữa của bộ não, không thay bộ não. Lý do: Pi bật 24/7, PC thì không; nhắc việc, luật nhà, Telegram phải chạy
khi PC tắt.

---

## 2. Kiến trúc đích

### 2.1 So sánh bốn cách

| Tiêu chí | **A. WebView2 + pywebview trong pc-agent** | B. Tauri (Rust + WebView2) | C. Electron | D. PySide6/Qt trong pc-agent |
|---|---|---|---|---|
| Runtime thêm vào PC | **Không** (WebView2 có sẵn trong Windows 11; pywebview 6.2 đã cài trong `.venv`) | Rust toolchain ~2–3 GB lúc build; app ~10 MB | ~200 MB Chromium + Node mỗi bản | PySide6 ~400 MB trong `.venv` |
| Ổ C | Không đụng (repo, `.venv`, profile WebView2 đều trên E) | Phải dời `RUSTUP_HOME`/`CARGO_HOME` sang E | Cài vào E được, cache Electron vẫn đòi chỗ | Không đụng |
| Số tiến trình | 1 (pc-agent) | 2 (Tauri + pc-agent Python cho mic/OCR/camera) | 2 | 1 |
| Ngôn ngữ mới | Không | Rust | Không | Không, nhưng giao diện viết lại bằng Qt |
| Dùng lại code giao diện có sẵn | **Toàn bộ**: contract zod, `minimqtt`, `mqtt-source`, `reduce`, `chat.ts`, 12 mục React của admin, lõi plasma | Toàn bộ | Toàn bộ | **Không**: viết lại mọi màn bằng QML/Widgets, contract phải port sang Python |
| Cùng giao diện trên điện thoại/kiosk | Có (cùng trang do Pi phục vụ) | Có | Có | Không |
| RAM khi mở cửa sổ | ~100–150 MB (WebView2) | ~100–150 MB | ~200–300 MB | ~80–120 MB |
| Cửa sổ trong suốt, luôn trên cùng, xuyên chuột (quả cầu) | Không cần: quả cầu đã là cửa sổ native `orb.py` | Làm được nhưng phải viết lại quả cầu | Làm được, phải viết lại | Làm được, phải viết lại |
| Tự cập nhật | `git pull` + khởi động lại task (như hôm nay) | Có updater, cần ký bản build | Có updater | Như A |
| Rủi ro chính | pywebview một luồng GUI, ít tính năng cửa sổ hơn | Thêm stack, chủ phải học Rust để sửa vỏ | Nặng, trùng WebView2 | Hai bộ giao diện mãi mãi |

**Chọn A.** Nó là đường ngắn nhất từ thứ đang chạy (PR 213 đã mở `index.html` và `admin.html` trong WebView2 với dữ liệu MQTT sống),
giữ một tiến trình, một bộ giao diện. Điểm yếu của pywebview (một cửa sổ chính, ít điều khiển cửa sổ) không chạm tới nhu cầu của
chủ, vì quả cầu, ô hỏi, viền sáng và lớp vẽ đều là cửa sổ Win32 native trong pc-agent rồi.

### 2.2 Lối thoát nếu A không đủ

Giao diện chỉ nói chuyện với vỏ qua một đối tượng `window.vegaDesk` (§2.4). Nếu sau này cần nhiều cửa sổ web, menu native hay
updater ký số: viết vỏ Tauri gọi cùng trang, cài `window.vegaDesk` bằng lệnh Tauri, pc-agent chạy như sidecar. Giao diện không đổi
dòng nào. Ngưỡng để làm việc đó: chủ cần hai cửa sổ web cùng lúc, hoặc pywebview gây treo cửa sổ hơn một lần mỗi tuần.

### 2.3 Hình chung

```
PC Windows (E:)                                              Pi 4 (24/7)
┌───────────────────────────────────────────────┐            ┌─────────────────────────────────────┐
│ pc-agent (Python, task "VEGA pc-agent")       │            │ nginx  /  /admin.html  /desk.html   │
│  ├─ giọng: wake word, VAD, STT cục bộ, TTS     │  wss/mqtt  │        /mqtt /api /vision/live      │
│  ├─ PC: query, opener, control, power         │◀──────────▶│ Mosquitto ◀── brain (luật, nhắc,    │
│  ├─ orb.py + ask.py + glow.py + overlay.py    │ (user      │               trí nhớ, Confirm,     │
│  ├─ camera PC (GĐ 4, chỉ khi mở màn Camera)    │  agent)    │               chia việc AI)         │
│  └─ desktop.py: cửa sổ WebView2 ──────────────┼──https────▶│ vega-vision (camera cắm Pi)         │
│        trang desk.html (React)                │  (user ui, │ vega-voice (Piper), màn mini, health│
│        window.vegaDesk ◀─ cầu nối JS ─▶ Python │  token     │                                     │
│ Ollama 127.0.0.1:11434 ◀─ gate Tailscale ◀────┼─admin)─────│── brain gọi model PC cho việc riêng │
└───────────────────────────────────────────────┘            └─────────────────────────────────────┘
```

- **Trang tải từ Pi** (`https://vega.<tailnet>.ts.net/desk.html`), như PR 213 đang tải `/`. Lợi: cùng origin nên `config.js` (mật
  khẩu `ui`, token admin), `/api/*`, `/mqtt`, `/vision/live` dùng ngay, không thêm user MQTT hay CORS. Một lần build và triển khai
  cùng dashboard. Hại: Pi chết thì không tải được trang (xem dưới).
- **Pi mất liên lạc:** `desktop.py` hiện trang `offline.html` đóng gói sẵn trong pc-agent: đồng hồ, bấm giờ tập trung chạy cục bộ,
  dòng "Pi 4 mất liên lạc, em thử lại mỗi 10 giây". Giọng nói vẫn báo lỗi như hôm nay. Không giả vờ có dữ liệu.
- **Một kết nối MQTT cho giao diện** (user `ui`, qua `minimqtt` có sẵn), một kết nối cho pc-agent (user `agent`). Không gộp: ACL hai
  user khác nhau là đúng ý (giao diện không được gửi `pc_power`).
- **Contract:** cả kế hoạch chỉ cần **một** lần tăng version (GĐ 2: `ends_at` cho Tập trung). Mọi thứ khác đi API có sẵn hoặc cầu nối
  cục bộ. Đúng lời khuyên "đóng băng contract" của review (rủi ro 8).

### 2.4 Cầu nối `window.vegaDesk` (chỉ có khi trang chạy trong vỏ PC)

pywebview đưa `js_api` vào trang. Giao diện chỉ gọi qua một lớp mỏng `dashboard/src/desk/bridge.ts`; trên điện thoại lớp đó trả
"không có" và các nút liên quan ẩn đi.

| Gọi | Chiều | Dùng cho |
|---|---|---|
| `voice()` + sự kiện `vega:voice` `{state, until?}` | Python → trang | Trạng thái thật của agent: `off`, `idle`, `listening`, `thinking`, `speaking`, `ready` (cửa sổ nghe tiếp, có giờ hết), `muted` |
| `stop()`, `talk()`, `mic(on)` | trang → Python | Nút Dừng, nói không cần wake word, bật/tắt mic |
| `local()` / `setLocal(k, v)` | hai chiều | Cài đặt chỉ của PC: `FOLLOW_UP_S`, phím tắt, giọng VieNeu, `PC_SCREEN`, camera PC. Ghi vào `pc-agent/.env` qua danh sách khoá cho phép |
| `camera.list()`, `camera.frame()` | trang ↔ Python | GĐ 4, webcam của PC (§3.6) |
| `window.compact()`, `window.hide()` | trang → Python | Thu về chế độ gọn, ẩn xuống khay |
| `notify(title, body)` | trang → Python | Thông báo Windows khi cửa sổ đang ẩn |

Bảo vệ: cầu nối chỉ gắn khi URL của cửa sổ đúng origin Pi trong `MQTT_URL`; mọi điều hướng sang origin khác bị chặn và mở bằng
trình duyệt mặc định. Lý do: trang có quyền gọi camera và cài đặt của PC, nên không trang lạ nào được nằm trong cửa sổ đó.
`setLocal` chỉ nhận khoá trong danh sách, kiểm kiểu, không bao giờ ghi `MQTT_PASS`.

Trạng thái `ready` đi qua cầu nối chứ không qua MQTT: không phải tăng contract, và review đã chỉ ra `follow` hiện bị báo là `idle`.

### 2.5 Cái gì chạy ở đâu

| Việc | Chạy ở | Vì sao |
|---|---|---|
| Wake word, VAD, ghi âm | PC (pc-agent) | Mic ở PC |
| STT | PC: sherpa-onnx (CPU) + Whisper tiếng Việt trên GPU (GĐ 5) | Giọng chủ là dữ liệu riêng |
| TTS | PC (VieNeu) hoặc Pi (Piper) | Đã vậy, không lên cloud |
| OCR, chụp cửa sổ, vẽ trên màn | PC | Đã vậy (0040, screen vision) |
| Camera PC, nhận đồ vật trên ảnh webcam | PC: ảnh trong RAM, hỏi qua brain tới Ollama trên PC | Như đường `look` của screen vision |
| Camera cắm Pi, YOLOX liên tục | Pi (`vega-vision`) | Đã vậy; app chỉ xem `/vision/live` |
| Model riêng tư `qwen3.5:4b` | PC (Ollama, chỉ `127.0.0.1`, gate Tailscale) | Luật của chủ |
| Chia việc AI, Confirm, trí nhớ, nhắc việc, luật nhà | Pi (brain) | Phải chạy khi PC tắt, một chỗ quyết |
| Giao diện | PC (WebView2), mã do Pi phục vụ | Một nguồn code |

**VRAM 4 GB của RTX 3050 là giới hạn cứng.** `qwen3.5:4b` ở context 8192 với KV q8 cần khoảng 3,3–3,8 GB. Whisper lớn trên GPU sẽ
giành chỗ và đẩy model AI ra CPU. Kế hoạch ở §6.2: STT dùng model nhỏ (PhoWhisper-small hoặc zipformer), đo bằng `bench_stt.py`
trước khi chọn.

---

## 3. Thiết kế lại trải nghiệm

### 3.1 Ba cỡ, một VEGAS

| Cỡ | Là gì | Mở bằng | Khi nào dùng |
|---|---|---|---|
| **Quả cầu** (đã có, PR 213) | 160 px, luôn trên cùng, xuyên chuột ngoài vòng | Luôn có khi agent chạy | Lúc làm việc khác: nhìn trạng thái, chạm để hỏi hoặc dừng |
| **Gọn** (mới) | Cửa sổ 400×640 sát khay: chat 10 câu gần nhất, việc tiếp theo, Tập trung đang chạy, 4 nút nhanh | `Ctrl+Alt+V` lần 1, chạm đúp quả cầu, bấm icon khay | Hỏi nhanh có lịch sử, xem nhanh |
| **Đầy đủ** | Cửa sổ 1280×800 (nhớ cỡ, vị trí), thanh điều hướng trái | `Ctrl+Alt+V` lần 2 khi đang gọn, nút ⤢ | Ngồi xem cả ngày, cài đặt, camera |

`Esc` trong cửa sổ: đầy đủ → gọn → ẩn. Đóng (X) là ẩn xuống khay, không thoát; Thoát chỉ ở menu chuột phải.

### 3.2 Điều hướng (màn đầy đủ)

```
┌──────┬───────────────────────────────────────────────────────────────────────┐
│ VEGΛS│ Hôm nay                     ● Pi  ● PC  ◆ AI cục bộ   🎤 Sẵn sàng 0:05  14:32 │
│      ├───────────────────────────────────────────────────────────────────────┤
│ ⌂ Hôm nay   Ctrl+1                                                           │
│ ◯ Trò chuyện Ctrl+2           (nội dung của màn đang chọn)                    │
│ ◷ Tập trung Ctrl+3                                                           │
│ ◉ Camera    Ctrl+4                                                           │
│ ⌂ Nhà       Ctrl+5                                                           │
│ ✓ Việc      Ctrl+6                                                           │
│ ✦ Trí nhớ   Ctrl+7                                                           │
│ ─────                                                                        │
│ ▤ Hệ thống                                                                   │
│ ⚙ Cài đặt   Ctrl+,                                                           │
│      ├───────────────────────────────────────────────────────────────────────┤
│ (◯)  │ Sếp cần gì? Gõ hoặc nói "Hey VEGAS"…                     Ctrl+K   ⏎   │
└──────┴───────────────────────────────────────────────────────────────────────┘
```

- **Ô lệnh luôn ở đáy mọi màn.** Gõ một câu là gửi brain như hôm nay (`/api/command` hoặc MQTT `vega/system/command`). `Ctrl+K` mở
  bảng lệnh: gõ "tập", hiện "Tập trung 25 phút", "Màn Tập trung"; Enter để làm.
- **Thanh trạng thái** (trên): Pi, PC, AI (Cục bộ / Cloud / Không có AI), mic và trạng thái giọng có đếm ngược, đồng hồ. Mỗi chip
  bấm vào ra lời giải thích một câu.
- **Hộp xác nhận** của brain (cảnh `alert` có `confirm`) hiện giữa cửa sổ đang mở, hoặc thành thông báo Windows có hai nút khi cửa sổ
  ẩn. Mặc định chọn **Huỷ** như màn mini.

### 3.3 Trạng thái giọng: một bảng cho quả cầu, thanh trạng thái và màn Trò chuyện

Theo ngữ pháp ở mục 5 của `docs/review/2026-12-24-ui-motion-review.md`: hai trạng thái bất kỳ khác nhau ở ít nhất hai trong ba thứ
hình, chuyển động, độ sáng; màu chỉ là kênh thứ tư.

| Trạng thái (`vega:voice`) | Hình | Chuyển động | Độ sáng | Màu | Chữ |
|---|---|---|---|---|---|
| `off` (agent chưa mở được micro) | vòng mảnh, không lõi | đứng yên | 25 % | xám | "Giọng nói tắt" |
| `muted` (Ctrl+Alt+M) | vòng mảnh, gạch chéo | đứng yên | 35 % | xám + đỏ | "Mic tắt" |
| `idle` | lõi nhỏ | thở chậm 6 s | 70 % (review đề 45 %, chủ thấy như vòng xám chết, PR 264) | xanh dương | "Nghỉ" ở thanh trạng thái, quả cầu không chữ |
| `ready` (nghe tiếp) | lõi đầy đủ, cung dày quanh vòng | cung rút hết theo giờ còn lại | 75 % | xanh dương | "Sẵn sàng · 0:06" |
| `listening` | lõi đầy đủ, viền tròn, gợn ở viền | gợn theo âm lượng mic thật | 100 % | xanh ngọc | "Đang nghe" |
| `thinking` | vòng có sao chổi | quay đều 1,2 s một vòng | 70 % | tím | "Đang nghĩ" |
| `speaking` | gợn từ lõi lan ra | theo giọng đang đọc | 100 % | tím sáng | "Đang trả lời" (quả cầu thêm "chạm để dừng") |
| `error` | vòng có khấc đỏ | đứng yên | 60 % | xám + đỏ | một câu: chuyện gì, làm gì |

Bảng này nằm trong `packages/brand/tokens.json` (`voice`, cùng màu, cỡ chữ, nhịp): `tokens.mjs` sinh `tokens.css` cho trang và
`pc-agent/tokens.py` cho quả cầu, một nguồn. Giao diện không tự suy trạng thái từ cảnh MQTT.

### 3.4 Phím tắt toàn cục (pc-agent giữ, đổi được trong Cài đặt › Trên PC này)

| Phím | Làm gì | Ghi chú |
|---|---|---|
| `Ctrl+Alt+V` | Mở gọn → đầy đủ → ẩn | |
| `Ctrl+Alt+N` | Nói ngay (như vừa gọi "Hey VEGAS"); đang nói/nghe thì **Dừng** | Review §6.1 mục 3. Bản đầu chọn `Ctrl+Alt+Space`, nhưng trên PC này một app khác đã giữ phím đó (brief 0048) |
| `Ctrl+Alt+M` | Bật/tắt mic | Đã có |
| `Ctrl+Alt+F` | Bắt đầu / dừng Tập trung 25 phút | Gửi câu "tập trung 25 phút" / "dừng tập trung" |
| `Ctrl+Alt+K` | Ô hỏi một dòng cạnh quả cầu | Đã có (chạm quả cầu) |

Trong cửa sổ: `Ctrl+1…7` đổi màn, `Ctrl+,` Cài đặt, `Ctrl+K` bảng lệnh, `/` vào ô lệnh, `Esc` thu nhỏ. Mọi nút có `aria-label`
tiếng Việt, vòng focus rõ, bấm được bằng Tab.

### 3.5 Từng màn

Bố cục của Hôm nay và Trò chuyện nay theo [docs/design.md](../design.md) (chủ duyệt 24/12); hai mục dưới là bản đầu, giữ để biết từng phần lấy dữ liệu ở đâu.

**Hôm nay** (màn mở mặc định)
- Trái: lõi plasma nhỏ, lời chào theo giờ ("Chào buổi sáng, sếp"), một câu tóm tắt ngày. Buổi sáng có thẻ Bản tin (cảnh `briefing`).
- Giữa: **Việc tiếp theo** (lịch + nhắc, 5 mục), **Tập trung hôm nay** (phút đã làm, phiên đang chạy), **Máy tính** (ổ đầy nhất, CPU,
  RAM, app chiếm thời gian nhất hôm nay từ nhật ký PC).
- Phải: **Nút nhanh** (Bản tin, Tập trung 25 phút, Chế độ ngủ, Khoá máy, Âm lượng), **Nhà** (chỉ hiện khi có thiết bị online),
  **Cảnh báo** (đỏ, từ `/api/alerts`, tiếng Việt).
- Đồng hồ lớn và lịch âm nhỏ ở góc (widget đồng hồ của yêu cầu).

**Trò chuyện**
- Cột chính: hội thoại (giọng và gõ chung một dòng thời gian), mỗi câu trả lời có nhãn nhỏ "AI cục bộ", "Cloud" hay "Không AI" và
  thời gian. Câu riêng tư có khoá nhỏ. Thẻ đặc biệt: nghiên cứu (nguồn, bước), bản đồ, ảnh camera, xác nhận.
- Cột phải: lõi plasma lớn phản ánh trạng thái giọng, nút **Nói** (giữ để nói), **Dừng**, bật/tắt đọc to.
- Lịch sử: `GET /api/commands` của brain (đã có cho mục Lệnh: `text`, `answer`, `path`, `ms`); nhãn AI lấy từ `path` và `GET /api/command` (các lượt AI kèm provider). Lượt có dữ liệu PC riêng tư hiện "(riêng tư)" như brain ghi.

**Tập trung (Deep Work)**
- Đồng hồ đếm ngược lớn tính từ `ends_at` (không còn chạy lại khi tải lại), tên việc sếp gõ ("Ôn mạng máy tính chương 5"), nút
  Tạm dừng / Kết thúc / +5 phút.
- Dưới: thông báo đang giữ (số và nguồn), nhắc nhẹ của `PC_FOCUS` gần nhất, thanh thời gian hôm nay theo app (nhật ký PC, không tiêu đề).
- Tuần này: cột phút tập trung mỗi ngày.

**Camera**
- Nguồn: **Camera bàn (Pi)** mặc định (`/vision/live` + hộp đồ vật từ `/vision/live/objects`), **Webcam PC** khi chủ bật.
- Nút: **Cái gì đây?** (chụp một ảnh, hỏi AI cục bộ, trả lời trong Trò chuyện và đọc lên), **Dạy đồ vật** (đặt tên, chụp ảnh vào bộ
  `teach`, thay cho luồng hiện tại), **Tìm đồ** ("điện thoại em thấy lần cuối 14:05").
- Đèn đỏ "Đang mở camera" luôn hiện khi camera chạy; rời màn là đóng camera (giữ luật L5 của `vega-vision`).

**Nhà**
- Phòng (nhiệt, ẩm, CO₂), thiết bị (bật/tắt, điều hoà), Cây & cửa, Cảnh & luật (trình sửa YAML hiện có).
- Không có thiết bị online: một thẻ "Chưa có thiết bị nào trực tuyến. Khi board ESP32 về, em sẽ hiện ở đây." Không dữ liệu mẫu.

**Việc**: danh sách, nhắc việc (kéo đổi giờ như admin), báo thức (mới, §5 GĐ 2), nhật ký máy tính (xoá được).

**Trí nhớ**: các mục nhớ, mức riêng tư, bí danh; mục "tự học" khi brief 0045 vào.

**Hệ thống**: container, backup, Pi 3 gác, chi phí, lệnh gần đây, audit; **mới**: commit của pc-agent, gate Ollama sống hay chết,
context Ollama, tỉ lệ lượt riêng tư lên cloud (mục tiêu 0).

**Cài đặt**: các nhóm của trang Cài đặt hiện có + Module + nhóm **Trên PC này** (mic, wake word, nghe tiếp, giọng đọc, phím tắt,
đọc màn hình, camera PC, khởi động cùng Windows).

### 3.6 Hình mẫu

Sáu màn (Hôm nay, Tập trung, Camera, Trò chuyện, Nhà, Cài đặt) và chế độ gọn có trong
`docs/plan/2026-12-24-pc-app-mockups.html`. Đó là bản vẽ tĩnh với dữ liệu mẫu, không phải code sản phẩm.

### 3.7 Thương hiệu và nhìn

- Logo: `packages/brand` (`vegas-lockup.svg` ở đầu thanh điều hướng, `vegas-mark.svg` khi thu hẹp, `vegas.ico` cho cửa sổ).
  Chữ luôn viết **VEGΛS** trong logo; trong câu viết **VEGAS**.
- Nền `#010207` như màn chính, mực `#DDEBFF`, phụ `#7F93B6`, nhấn plasma `#4FC3FF`, xanh lá `#5EF0A0` (nghe), tím `#B48CFF` (nghĩ/nói),
  cam `#FFC266` (cảnh báo), đỏ `#FF5C77` (lỗi, camera đang mở).
- Chữ: **Segoe UI Variable** (có sẵn, dấu tiếng Việt đẹp) cho nội dung; JetBrains Mono chỉ cho số (đồng hồ, GB, ppm). Bỏ Michroma
  và Chakra Petch trong app (khó đọc ở cỡ nhỏ với dấu tiếng Việt).
- Yên lặng là mặc định: lõi plasma chỉ chuyển động mạnh khi nghe/nói; không mưa, scanline, viền nháy. `prefers-reduced-motion` tắt sóng.
- Theme sáng: theo `SystemUsesLightTheme` như icon khay; nền `#F4F8FF`, mực `#0B1433`. Làm ở GĐ 3, không chặn GĐ 1.

### 3.8 Hướng dẫn viết chữ tiếng Việt

| Luật | Đúng | Sai |
|---|---|---|
| VEGAS xưng **em**, gọi **sếp** (`VI_ADDRESS`, PR 214) | "Em đã tắt đèn phòng ngủ, sếp." | "Tôi đã tắt…", "Bạn muốn…" |
| Câu ngắn, việc trước, lý do sau | "Máy tính đang tắt, em chỉ làm được lệnh trong nhà." | "Không thể thực hiện yêu cầu do…" |
| Không chữ Anh trong giao diện, trừ tên riêng | "Đang nghe", "Sẵn sàng", "Cloud", "Spotify" | "STANDBY", "All systems nominal", "LISTENING" |
| Tên phòng, thiết bị bằng tiếng Việt | "phòng ngủ" | "bedroom" (review §3.3) |
| Lỗi = chuyện gì + làm gì | "Pi 4 mất liên lạc. Em thử lại mỗi 10 giây." | "Error: connection refused" |
| Số kiểu Việt | "24,5 °C", "1.180 ppm", "còn 12,4 GB" | "24.5°C", "1,180 ppm" |
| Giờ 24 giờ, ngày có thứ | "16:30", "Thứ Năm, 24/12" | "4:30 PM", "Thu 24 Dec" |
| Nhãn nút là động từ | "Tập trung 25 phút", "Dừng", "Dạy đồ vật" | "OK", "Submit" |
| Viết hoa đầu câu, không viết hoa cả chữ | "Việc tiếp theo" | "VIỆC TIẾP THEO" |
| Trạng thái không chắc thì nói không chắc | "Vị trí: không rõ (1 tháng trước)" | "Sếp: ở nhà · 1 tháng trước" (review §6.2) |
| Riêng tư nói rõ | "Câu này chạy trên máy tính của sếp, không lên cloud." | (không nói gì) |

Mẫu câu hay dùng:

| Chỗ | Câu |
|---|---|
| Ô lệnh (chỗ trống) | "Sếp cần gì? Gõ hoặc nói "Hey VEGAS"…" |
| Chào sáng / chiều / tối | "Chào buổi sáng, sếp." / "Chiều nay sếp có 2 việc." / "Tối rồi, sếp nghỉ sớm nhé." |
| Hỏi xác nhận | "Sếp muốn khoá máy tính bây giờ?" — nút **Huỷ** / **Khoá máy** |
| Tập trung bắt đầu | "Em giữ thông báo tới 15:25. Nói "dừng tập trung" nếu sếp cần nghỉ sớm." |
| Tập trung xong | "Xong 25 phút. Có 3 thông báo em đã giữ." |
| Camera mở | "Đang mở camera bàn. Rời màn này là em tắt." |
| PC tắt, câu riêng tư | "Máy tính đang tắt nên em không dùng AI riêng được. Lệnh trong nhà vẫn chạy." |
| Không hiểu | "Em chưa hiểu câu này. Sếp nói lại ngắn hơn được không?" |

Việc kèm theo: các gợi ý trong `dashboard/src/admin/labels.ts` còn chữ "bạn" (ví dụ `PC_FOCUS`, `PC_JOURNAL`, `MEMORY_SUGGEST`),
sửa thành "sếp" khi chuyển sang app (GĐ 3).

---

## 4. Code: một nguồn giao diện

```
dashboard/
  desk.html                 mới: điểm vào app (Vite nhiều trang, như admin.html, mini.html)
  src/desk/
    main.tsx                khung: thanh trái, thanh trạng thái, ô lệnh, định tuyến #hom-nay …
    bridge.ts               window.vegaDesk (có thì dùng, không thì ẩn nút)
    screens/Today.tsx, Chat.tsx, Focus.tsx, Camera.tsx, Home.tsx, Tasks.tsx
    theme.css               màu và chữ ở §3.7
  src/admin/sections/*.tsx  giữ nguyên, app gắn lại (lazy) vào Nhà, Việc, Trí nhớ, Hệ thống, Cài đặt
  src/data/*                giữ nguyên: minimqtt, mqtt-source, reduce (dùng chung với màn chính)
  src/ui/chat.ts, osm.ts    dùng lại logic; phần vẽ viết lại bằng React
pc-agent/
  desktop.py                mở /desk.html, cầu nối js_api, chặn điều hướng lạ, chế độ gọn
  offline.html              trang khi Pi mất liên lạc
```

- Không thêm thư viện: React và `lucide-react` đã có cho admin. Bundle `desk` có ngân sách riêng trong `npm run size` (đề xuất
  250 KB gzip, mục admin tải lười).
- e2e Playwright: thêm `desk.spec.ts` chạy với `MockSource` như các spec hiện có; `window.vegaDesk` giả trong test.
- pc-agent: test cho cầu nối (khoá cho phép, chặn origin), như `test_desktop.py` hiện có.

---

## 5. Kế hoạch chuyển, từng giai đoạn

Mỗi giai đoạn là một PR (hoặc hai: Pi và PC), qua CI, chủ thử trên máy thật rồi mới gộp. Bảng nghiệm thu theo kiểu
`docs/acceptance.md`; khi bắt đầu giai đoạn, chép bảng của nó vào `docs/acceptance.md` mục mới "PC app".

### GĐ 0 · Dọn nền (2–3 ngày) — phần lớn là việc review đã nêu

| Việc | Ai/đâu |
|---|---|
| Gộp hoặc đóng PR 213, 221, 222; xoá file chưa commit trong checkout chính theo ghi chú `vegas-tray.md`; pc-agent chạy từ `main` sạch | Chủ + PC |
| `OLLAMA_CONTEXT_LENGTH=8192`, `OLLAMA_FLASH_ATTENTION=1`, `OLLAMA_KV_CACHE_TYPE=q8_0`; đo lại `tokens_in` | PC |
| Chủ quyết luật "PC tắt" (§9 Q1); code, `CLAUDE.md`, `security.md` khớp nhau | Brain |
| Đặt lại số brief: hai nhánh đang cùng dùng **0045** (screen vision, trí nhớ) | Docs |

| Đạt | Việc | Mong đợi | Ghi vào |
|---|---|---|---|
| [ ] | `git status` trong `E:\Home Lab\vega` | Sạch, ở `main`; agent log ghi đúng commit | — |
| [ ] | `curl http://127.0.0.1:11434/api/ps` sau một câu riêng tư | `context_length` ≥ 8192; log Pi không còn `HTTP 400 … context length` trong một tuần | review §3.2 |

### GĐ 1 · Khung app, Hôm nay, Trò chuyện (6–8 ngày)

Việc: `desk.html` + khung (thanh trái, thanh trạng thái, ô lệnh, `Ctrl+K`); màn Hôm nay (đồng hồ, việc tiếp theo, máy tính, nút
nhanh, cảnh báo); màn Trò chuyện (lịch sử, nhãn AI, thẻ xác nhận); cầu nối `voice/stop/talk/mic`; `desktop.py` mở `/desk.html`,
chế độ gọn, `Ctrl+Alt+V`; `offline.html`; nginx không đổi (Vite thêm trang).

| Đạt | Việc | Mong đợi | Ghi vào |
|---|---|---|---|
| [ ] | `Ctrl+Alt+V` hai lần rồi `Esc` hai lần | Gọn (sát khay) → đầy đủ → gọn → ẩn; mở lại đúng cỡ và vị trí cũ | brief PC app |
| [ ] | Gõ "mấy giờ rồi" ở ô lệnh, rồi nói "Hey VEGAS, phòng ngủ mấy độ" | Cả hai vào cùng một dòng chat, có nhãn "Không AI"; tải lại cửa sổ vẫn còn | |
| [ ] | Nói "Hey VEGAS", im, chờ hết cửa sổ nghe tiếp | Thanh trạng thái: Đang nghe → Đang nghĩ → Đang trả lời → **Sẵn sàng** đếm ngược → Nghỉ, khớp quả cầu | review §6.1 |
| [ ] | Bấm Dừng (hoặc `Ctrl+Alt+N`) khi VEGAS đang đọc | Im ngay, về Nghỉ | |
| [ ] | "Khoá máy tính" | Hộp xác nhận trong app (mặc định Huỷ); khi cửa sổ ẩn là thông báo Windows hai nút | 0020 |
| [ ] | Tắt Tailscale trên PC, mở app | `offline.html`: đồng hồ, "Pi 4 mất liên lạc…"; bật lại thì tự vào app trong 10 s | |
| [ ] | Mở `desk.html` trên điện thoại | Bố cục một cột, nút giọng/camera PC ẩn, ô lệnh chạy | |
| [ ] | Một ngày dùng thật | `commands` có ≥ 10 lệnh từ `via` của app (đo thói quen, review rủi ro 7) | |

### GĐ 2 · Tập trung, nhắc việc, báo thức (5–6 ngày)

Việc: contract tăng một lần: `focusData.ends_at` (ISO, tuỳ chọn) và `pcSummary.focus_until` (tuỳ chọn); brain gửi `ends_at` từ
`assistant.ts` (`focus.until` đã có); màn chính và app đều đếm theo `ends_at`; bỏ chữ mẫu ở `index.html:209`. Màn Tập trung (tên
việc, +5 phút, giữ thông báo, nhật ký PC hôm nay, tuần này). Màn Việc (danh sách, nhắc, báo thức: lời nhắc tới giờ đã là cảnh `alert`
có `snooze` (màn mini đang dùng), nên app chỉ cần kêu và hiện thông báo Windows hai nút "Đã xem" / "Báo lại 10 phút", không đổi
contract; Pi vẫn đọc/Telegram như cũ khi PC tắt).

| Đạt | Việc | Mong đợi | Ghi vào |
|---|---|---|---|
| [ ] | "Tập trung 25 phút", đợi 3 phút, tải lại app và màn chính | Cả hai hiện ~22:00, không phải 25:00; không còn chữ "VEGAS phase 1" | review F6 |
| [ ] | `Ctrl+Alt+F` hai lần | Bắt đầu rồi dừng; câu "Xong … phút. Có N thông báo em đã giữ." | 0043 |
| [ ] | Mở YouTube 6 phút khi `PC_FOCUS` bật | Một lời nhắc nhẹ, hiện ở màn Tập trung | 0043 |
| [ ] | "Báo thức 6 giờ 30 sáng mai" với PC bật | 06:30 app kêu, thông báo Windows hai nút, "Báo lại" kêu lại sau 10 phút | |
| [ ] | Cùng báo thức khi PC tắt | Pi đọc và Telegram như hôm nay | |
| [ ] | Màn mini sau khi contract tăng | Trang Máy tính vẫn đúng (trường mới tuỳ chọn) | 0044 |

### GĐ 3 · Nhà, Trí nhớ, Hệ thống, Cài đặt (5–7 ngày)

Việc: gắn lại 12 mục admin vào 5 màn của app (§1.2); sửa chữ "bạn" → "sếp", cảnh báo tiếng Việt, "không rõ" cho vị trí cũ; Hệ thống
thêm commit pc-agent, gate Ollama, context, tỉ lệ lượt riêng tư lên cloud; Cài đặt thêm nhóm "Trên PC này" (cầu nối `local/setLocal`);
theme sáng; `admin.html` chuyển hướng tới `desk.html#he-thong` (giữ đường `/console` cũ).

| Đạt | Việc | Mong đợi | Ghi vào |
|---|---|---|---|
| [ ] | Đổi "Giờ bản tin sáng" trong app | Nhật ký (audit) có dòng, brain dùng giờ mới | 0034 |
| [ ] | Đổi "Nghe tiếp" thành 8 s trong "Trên PC này" | `pc-agent/.env` có `FOLLOW_UP_S=8`, agent dùng ngay hoặc sau khởi động lại (app nói rõ) | |
| [ ] | Tắt gate Ollama | Hệ thống hiện đỏ "Gate AI cục bộ không trả lời" trong 2 phút | review F4 |
| [ ] | Mở `/admin.html` cũ | Vào app đúng mục | |
| [ ] | Tìm chữ "bạn" trong giao diện app | Không còn | PR 214 |

### GĐ 4 · Camera (6–8 ngày)

Việc: màn Camera với camera Pi (`/vision/live`, `/vision/live/objects`, `/api/vision/*` có sẵn); "Cái gì đây?" đi brain như hôm nay
(ảnh từ `vega-vision`, model `vision`); dạy đồ vật và bộ `test` (thay luồng hiện tại, `vision-set.ts`); "tìm đồ" (`/seen`). Webcam PC
(nếu chủ chọn ở §9 Q3): pc-agent mở webcam bằng OpenCV **chỉ khi màn Camera mở**, khung hình trong RAM, gửi tới trang qua cầu nối
(JPEG ~8 fps); "Cái gì đây?" với webcam đi đường của screen vision: pc-agent trả ảnh cho brain qua `pc_query` (thêm `what: camera`
**chỉ khi** contract v26 đã có `look`; dùng chung schema ảnh của `look`, không tạo đường mới), brain hỏi Ollama trên PC, không lên cloud.

| Đạt | Việc | Mong đợi | Ghi vào |
|---|---|---|---|
| [ ] | Mở màn Camera | Hình camera bàn trong 2 s, hộp đồ vật, chấm đỏ "Đang mở camera" | 0011 |
| [ ] | Rời màn Camera 30 s | `GET /health` của `vega-vision` báo `viewers: 0`, camera tắt | 0011 L5 |
| [ ] | "Cái gì đây?" với một cái cốc | Câu trả lời trong Trò chuyện, nhãn "AI cục bộ", đọc lên | 0010 |
| [ ] | Dạy "bình nước" 5 ảnh rồi hỏi "bình nước ở đâu" | Nhận ra sau khi học, trả lời có giờ thấy lần cuối | 0029 |
| [ ] | Webcam PC: mở, hỏi, rời màn | Đèn webcam tắt khi rời màn; log Pi không có ảnh; `llm_usage` provider `ollama` | |

### GĐ 5 · Giọng và AI riêng tư cục bộ (6–9 ngày, song song GĐ 2–4 được)

Việc: §6. Tóm tắt: STT mặc định trên PC (sherpa-onnx cho câu ngắn, Whisper tiếng Việt nhỏ trên GPU cho câu dài), Groq chỉ khi
`STT_CLOUD=1`; gọt "hey/hai/hoi vegas" khỏi transcript; câu chào đi router không AI; brain làm đúng luật riêng tư đã chọn ở GĐ 0;
bài học M25 sang model PC (brief 0045 đã định); app hiện chip AI theo câu trả lời.

| Đạt | Việc | Mong đợi | Ghi vào |
|---|---|---|---|
| [ ] | `bench_stt.py` trên 30 câu lệnh thật của chủ, ba model | Bảng WER và độ trễ; chọn model có WER ≤ 15 % và p50 ≤ 1,2 s khi Ollama đang nạp | brief STT |
| [ ] | Một ngày dùng giọng | `stt_usage` không có dòng `groq` | review AI3 |
| [ ] | Tắt PC (agent dừng), nhắn Telegram "hôm nay tôi có lịch gì" | Theo luật đã chọn: không lên cloud, câu "Máy tính đang tắt…" (nếu chọn nghiêm ngặt) | review AI1 |
| [ ] | `llm_usage` một tuần | Không có lượt riêng tư nào provider cloud; Hệ thống hiện 0 % | |
| [ ] | "Xin chào", "chào buổi sáng" | Dưới 500 ms, nhãn "Không AI" | review §3.3 |

### GĐ 6 · Dọn web cũ (2–3 ngày)

Việc: màn chính `/` thành chế độ kiosk (giữ cảnh, lõi, trang trí; bỏ nút mic/loa khi mở trên PC); bỏ `dashboard/mini.html` và
`src/mini/*` (màn thật là `vega_mini.py`); cập nhật `README.md`, `pc-agent/README.md`, `docs/mini-screen.md`; tick `docs/acceptance.md`.

| Đạt | Việc | Mong đợi | Ghi vào |
|---|---|---|---|
| [ ] | Kiosk (nếu giữ) và điện thoại mở `/` | Như cũ, các cảnh chạy | |
| [ ] | `npm run size` | Bundle `index` nhỏ hơn hoặc bằng trước; `mini` không còn | |
| [ ] | Một tuần dùng app | ≥ 5 lệnh/ngày trung bình (đo `commands`, bỏ ngày nghiệm thu) | review §11 |

### 5.1 Giữ kiosk và màn mini sống trong lúc chuyển

| Thứ | Có vỡ không | Cách giữ |
|---|---|---|
| Màn mini thật (`vega_mini.py`) | Không: chỉ đọc MQTT, contract chỉ thêm trường tuỳ chọn | Chạy `test_mini.py` trong CI mỗi PR có sửa contract |
| Màn chính `/` (kiosk, điện thoại) | Không tới GĐ 6; GĐ 2 sửa Focus cho cả nó | Không xoá file nào của nó trước GĐ 6; e2e hiện có vẫn chạy |
| `admin.html` | Không tới GĐ 3 | Chuyển hướng chỉ khi mục cuối cùng đã có trong app và chủ tick GĐ 3 |
| pc-agent đang chạy thật | Rủi ro mỗi lần `git pull` | Mỗi PR pc-agent ghi rõ "sau khi gộp: khởi động lại task từ PowerShell" (ghi chú `vegas-tray.md`); không bao giờ chạy từ file chưa commit nữa |
| Phiên Claude song song | Dễ đụng `pc-agent/main.py`, `desktop.py`, `agent.ts` | Mỗi giai đoạn một phiên, một worktree; GĐ 5 (brain + `ear.py`) không đụng file của GĐ 2–4 |

### 5.2 Rủi ro

| # | Rủi ro | Khả năng | Giảm bằng |
|---|---|---|---|
| R1 | Trang trong WebView2 có cầu nối tới camera/cài đặt PC; nếu cửa sổ tải trang lạ | Thấp | Gắn cầu nối theo origin, chặn điều hướng, danh sách khoá cho `setLocal` (§2.4); test |
| R2 | Pi chết thì app trống | Trung bình (review rủi ro 3) | `offline.html`; sửa gốc ở Pi theo review (SSD, cgroup, người gác) |
| R3 | VRAM 4 GB: Ollama + Whisper + YOLO giành nhau | Cao nếu chọn model lớn | Whisper nhỏ hoặc CPU; YOLO PC không làm (camera Pi đã có YOLOX); đo trước khi chọn |
| R4 | Thói quen không đổi dù có app | Trung bình | Đo `commands` mỗi tuần (mục nghiệm thu GĐ 1, 6); Hôm nay phải có lý do mở hằng ngày (TKB, hạn nộp, chi tiêu của review §10 cắm vào đây sau) |
| R5 | Contract lại đổi nhiều | Trung bình | Một lần tăng duy nhất (GĐ 2); `ready` đi cầu nối; webcam dùng schema của `look` |
| R6 | pywebview treo hoặc thiếu tính năng | Thấp–trung bình | Lối thoát Tauri (§2.2), giao diện không đổi |
| R7 | Lệch triển khai: giao diện trên Pi mới hơn pc-agent trên PC | Trung bình | `bridge.ts` kiểm `vegaDesk.version`; thiếu hàm thì ẩn nút, không lỗi |
| R8 | Ổ C đầy làm WebView2 hoặc test hỏng (đã gặp ENOSPC) | Cao | Profile WebView2 ở `pc-agent\.webview` (E:); model STT ở `pc-agent\models` (E:); `TEMP` cho test trỏ E: |

---

## 6. Riêng tư: từng tính năng đi đâu

### 6.1 Bảng

| Tính năng | Dữ liệu | AI | Khi PC tắt |
|---|---|---|---|
| Đồng hồ, lịch âm, bấm giờ Tập trung | Không | Không AI, trong app | (app không chạy) |
| Hôm nay: lịch, nhắc, nhật ký PC | Của chủ | Không AI (brain dựng câu) | Pi vẫn nhắc, Telegram |
| Trò chuyện thường ngày, nhà, lịch, mail, nhắc | Của chủ | **Cục bộ** (Ollama trên PC qua gate) | Theo Q1: nghiêm ngặt = chỉ lệnh không AI |
| Câu công khai (tin tức, tìm web, kiến thức chung) | Công khai | Cloud, **không** kèm trí nhớ và lịch sử (brief 0043 §5) | Cloud |
| Giọng nói → chữ | Giọng chủ | **Cục bộ** trên PC (GĐ 5); Groq chỉ khi `STT_CLOUD=1` | (mic ở PC) |
| Đọc to | Câu trả lời | Cục bộ (VieNeu PC hoặc Piper Pi) | Piper Pi |
| Đọc màn hình, khoanh trên màn | Màn hình chủ | **Cục bộ** (OCR Windows + qwen3.5 vision), ảnh không lên cloud (screen vision S3) | (không có) |
| Camera Pi: "cái gì đây", tìm đồ, dạy đồ vật | Ảnh trong nhà | **Cục bộ**: YOLOX trên Pi; câu hỏi ảnh tới model PC | Chỉ YOLOX, không mô tả |
| Webcam PC | Ảnh chủ | **Cục bộ**, ảnh chỉ trong RAM | (không có) |
| Trí nhớ, tự học, bài học M25 | Của chủ | **Cục bộ** (brief 0045 đã định) | Chờ PC bật |
| Tập trung: phân loại cửa sổ | Tên app | Không AI, trong RAM (0043) | (không có) |
| Thời tiết, tin tức trong bản tin | Công khai | Cloud | Cloud |

### 6.2 Sửa hai lỗ review đã chỉ

**Lỗ 1: lượt riêng tư rơi lên cloud khi PC tắt** (`agent.ts` ~755, `security.md` §10d). Đề xuất như review: **riêng tư nghiêm ngặt
làm mặc định**. PC tắt, hoặc model PC lỗi giữa lượt: lệnh không AI vẫn chạy (98 % lệnh thiết bị), còn câu cần AI thì "Máy tính đang
tắt nên em không dùng AI riêng được. Lệnh trong nhà vẫn chạy." Không có cài đặt nào cho phép lên cloud (chủ quyết 24/12). App hiện chip "Không có AI" để chủ thấy ngay vì sao. Việc ở brain, làm ở GĐ 0
(quyết) và GĐ 5 (code + test bảng trong `ai-split`).

**Lỗ 2: STT trên Groq.** pc-agent **đã có** sherpa-onnx zipformer tiếng Việt 30M (25 MB, CPU) cho câu ≤ 6 giây; câu dài hoặc tin cậy thấp
mới lên Groq. Đề xuất:

| Bước | Làm gì |
|---|---|
| 1 | Thu 30–50 câu lệnh thật của chủ bằng `record_wake.py` vào `E:\…\voice_clips` (không commit), chạy `bench_stt.py` |
| 2 | So ba ứng viên: zipformer hiện có; **PhoWhisper-small** (VinAI, chuyên tiếng Việt, ~240M tham số) chuyển sang CTranslate2 int8 chạy bằng `faster-whisper`; `whisper large-v3-turbo` int8 (đối chứng chất lượng, nhiều khả năng quá nặng cho VRAM còn lại) |
| 3 | Chọn theo WER và p50 **khi Ollama đang nạp model** (đo thật, vì VRAM chung). Dự kiến: PhoWhisper-small trên GPU (~0,5 GB VRAM) hoặc trên CPU nếu GPU không còn chỗ |
| 4 | Thứ tự trong `ear.py`: zipformer (câu ngắn) → Whisper cục bộ (câu dài, tin cậy thấp) → Groq **chỉ khi** `STT_CLOUD=1`. Mặc định không có Groq |
| 5 | Model để ở `pc-agent\models\` trên E:, cache Hugging Face `HF_HOME` trỏ E: |

Thêm: gọt "hey/hai/hoi vegas" ở đầu transcript trước khi gửi brain (review §3.4), và hạ `FOLLOW_UP_S` về 8 (review §6.1).

---

## 7. Không làm trong kế hoạch này

- Không chuyển bộ não, luật, nhắc việc hay Mosquitto sang PC (PC không bật 24/7).
- Không viết lại quả cầu, ô hỏi, viền sáng, lớp vẽ trên màn (đã có hoặc đang làm).
- Không chạy YOLO trên PC (camera Pi đã có YOLOX; VRAM không đủ chỗ).
- Không có trình cài `.msi` hay updater ký số (chưa cần: một PC, `git pull`).
- Không thêm tính năng sinh viên của review §10 vào kế hoạch này; màn Hôm nay chừa chỗ để cắm chúng (TKB, hạn nộp, chi tiêu) sau GĐ 1.

## 8. Theo dõi tiến độ

- Mỗi giai đoạn: một brief ngắn trong `docs/decisions/` (số kế tiếp sau khi hai nhánh 0045 đã đặt lại số), một nhánh `claude/pc-app-gđN`,
  một PR. Chỉ gộp khi chủ đồng ý.
- Đo mỗi tuần (Hệ thống): lệnh thật mỗi ngày, % lệnh không AI, p50/p95 lượt AI, % lượt riêng tư lên cloud (mục tiêu 0), % STT trên PC.

## 9. Chủ cần quyết

| # | Câu hỏi | Đề xuất |
|---|---|---|
| Q1 | PC tắt thì câu riêng tư làm gì? (a) nghiêm ngặt: chỉ lệnh không AI; (b) như hôm nay: lên cloud | **(a)**, không có công tắc cho lên cloud. **Chủ quyết 24/12: "Không lên cloud"**; code đã làm đúng (`brain/src/cloud-gate.ts`) |
| Q2 | Đồng ý vỏ **pywebview + WebView2 trong pc-agent** (không Tauri/Electron)? | Đồng ý |
| Q3 | Camera: chỉ camera bàn cắm Pi, hay thêm webcam PC trong GĐ 4? | Camera Pi trước; webcam PC chỉ nếu sếp thật sự dùng |
| Q4 | Màn chính `/` sau GĐ 6: giữ làm kiosk (có màn nào cắm Pi không?) hay chỉ cho điện thoại? | Giữ, không phát triển thêm. **Chủ đồng ý 24/12** |
| Q5 | Bỏ `dashboard/mini.html` (bản xem thử trùng của màn mini)? | Bỏ ở GĐ 6. **Chủ đồng ý 24/12** |
| Q6 | Thứ tự: GĐ 2 (Tập trung) trước GĐ 4 (Camera) như kế hoạch? | Đúng: Tập trung dùng hằng ngày, camera thỉnh thoảng. **Chủ đồng ý 24/12** |
| Q7 | Mở app tự động khi đăng nhập Windows, hay chỉ quả cầu và mở app khi cần? | Chỉ quả cầu; app mở bằng `Ctrl+Alt+V`. **Chủ đồng ý 24/12** |
