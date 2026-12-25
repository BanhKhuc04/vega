# VEGAS

> Trước 2026-11-23 tên là VEGA. Đổi tên chỉ ở những gì bạn thấy và nghe (màn hình, câu trả lời, thông báo điện thoại, "Hey Vegas");
> phần bên trong vẫn là `vega`: repo, topic MQTT `vega/…`, container, tên máy Tailscale, thư mục `~/vega`. Các brief cũ trong
> `docs/decisions` giữ tên cũ.

Trợ lý cá nhân chạy 24/7 trên hai Raspberry Pi, có màn hình FUI ở bàn và trên PC. Dự án chia hai phần (brief 0016):

| Phần | Máy | Làm gì | Hiện tại |
|---|---|---|---|
| **Bộ não** | Pi 4 | MQTT, `vega-brain`, giọng nói, camera, dashboard, trí nhớ | Mốc M0 đến M27 đã merge, CI xanh; nhiều mốc chưa chạy trên phần cứng thật |
| **Hạ tầng** | Pi 3 | Gác Pi 4 (báo qua Telegram); sắp tới: trạm điều hành, DNS, cổng Zigbee và Bluetooth, tai vệ tinh | P3.1 đến P3.4 code xong và đã merge, chưa nghiệm thu trên Pi 3 thật |

Hiện tại (2026-12-07): mọi mốc tới **M27** đã merge vào `main` và qua CI: bộ não hiểu lệnh cục bộ trước, AI sau; giọng nói (nghe,
đọc to bằng giọng nữ HoaiMy, "Hey Vegas"), camera và YOLO, trí nhớ, Google, GitHub, trang quản trị trên điện thoại, Telegram (trò chuyện và thông báo), Zigbee
và luật, ESP32. Phần Pi 3 (P3.1 đến P3.4) code xong. Phần lớn mới qua CI và thử trên PC, **chưa nghiệm thu trên phần cứng thật**
(Pi, mic, USB Zigbee, ESP32). Lộ trình và lý do từng bước: `docs/decisions/` (0002 phương án 1.0, 0012, 0016, 0026–0028 lộ trình sau).
Các mục bên dưới viết theo từng mốc, mốc nào thêm gì.

> Chữ trên giao diện giữ tiếng Anh như template; tài liệu và ghi chú dự án bằng tiếng Việt.

## Cấu trúc

| Thư mục | Nội dung |
|---|---|
| `packages/contract` | topic MQTT, schema payload (zod) và **giao thức cảnh** `vega/ui/scene` cho 11 template. Nơi duy nhất định nghĩa hợp đồng |
| `dashboard` | màn VEGAS Core (template `design/final:vega/`: Three.js + GSAP), lớp dữ liệu, bộ vẽ cảnh |
| `tools/sim` | thiết bị ảo, `npm run scene`, broker MQTT chạy trong tiến trình (không cần Docker) |
| `infra` | compose cho dev và cho Pi (Mosquitto có mật khẩu + ACL, nginx), `setup.sh` |
| `brain` | `vega-brain` (Node 26, TypeScript): sổ thiết bị, định tuyến cục bộ, cổng LLM + provider `mock`, SQLite (nhật ký lệnh, sổ chi phí), bảo mật lệnh, bench chọn nhà cung cấp AI |
| `pc-agent` | chỗ giữ chỗ cho các mốc sau (M5) |
| `firmware` | ESP32 (PlatformIO): tưới cây tự động và khóa cửa vân tay (brief 0025), điều hoà Daikin qua hồng ngoại (brief 0032), cách nạp ở `firmware/README.md` |
| `docs` | hợp đồng, hướng dẫn Pi, các Decision Brief |

## Chạy thử (PC)

Cần Node.js 22.

### Dùng VEGAS: một lệnh

```bash
npm ci
npm run vega         # broker + thiết bị ảo (cả máy tưới, khoá cửa, điều hoà) + bộ não (đọc .env) + màn VEGAS, trong một tiến trình. Mở địa chỉ nó in ra
```

Gõ vào ô **Ask VEGAS…** rồi Enter, hoặc **giữ nút mic** (hay phím Space khi ô nhập trống) để nói, thả ra để gửi. Chạm nhanh một
lần thì nghe tới khi chạm lần nữa (tối đa 15 giây). Câu hỏi và câu trả lời hiện trong khung trò chuyện
phía trên ô nhập, và VEGAS **đọc to** câu trả lời (nút loa để bật/tắt; Esc hoặc nhắn "thôi" để ngắt). Hành động cần xác nhận hiện thẻ có nút **Confirm / Cancel**.

| | Yêu cầu |
|---|---|
| Nhắn | trình duyệt nào cũng được |
| Đọc to | mở từ Pi: giọng **Piper** chạy offline trên Pi, máy nào cũng như nhau (M5). Trên PC dev: giọng có sẵn của máy (câu tiếng Việt cần giọng tiếng Việt: Edge có sẵn, hoặc thêm trong Windows Settings › Time & language › Speech; không có thì VEGAS im lặng và báo trong khung chat), hoặc Piper nếu đặt `VOICE_TTS_URL` (mục M5) |
| Nói (mic) | trang **HTTPS** hoặc `localhost`, có internet. Có `STT_API_KEY`: bộ não nhận dạng (mọi trình duyệt có mic, kể cả iPhone). Không có: nhận dạng của Chrome/Edge (Google/Microsoft) |

AI dùng nhà cung cấp trong `.env` (`LLM_ROUTER`); không có thì chỉ chạy lệnh cục bộ. VEGAS nhớ hội thoại ngắn: 12 lượt gần nhất (chỉ trong RAM, mất sau 10 phút im lặng), nên hỏi tiếp được kiểu "tắt nó đi", "thế còn thứ hai?", "à 15 phút cơ". Nói "trợ giúp" để xem các lệnh đang dùng được.
Cột phải của màn Idle có ô **AI budget · today**: số tiền AI đã dùng hôm nay, còn lại bao nhiêu so với trần `BUDGET_USD_DAY`, số lượt gọi
(lấy từ sổ chi phí của bộ não). Màn hẹp hơn 900 px thì hai cột số liệu ẩn đi.

### Theo dõi CI trên GitHub (M3)

Thêm vào `.env` (hoặc `infra/pi/brain.env` trên Pi):

```bash
GITHUB_TOKEN=github_pat_...        # fine-grained: Actions (read and write: chạy lại build hỏng, M14) + Metadata (read), chỉ các repo cần theo dõi
GITHUB_REPOS=owner/repo,owner/repo2
```

Bộ não hỏi GitHub mỗi 60 giây (dùng ETag: kết quả không đổi thì GitHub trả 304, không tốn hạn mức) và xét lần chạy
**đã hoàn tất mới nhất của từng workflow** trên nhánh mặc định.

| Việc | Kết quả |
|---|---|
| Build vừa hỏng | màn **Alert**: repo, workflow, commit, người push; nút **Explain** và **Open on GitHub** |
| Hỏi `sao fail` / `vì sao build lỗi` / `why did it fail` (hoặc bấm Explain) | VEGAS đọc khoảng 150 dòng log quanh lỗi và giải thích ngắn gọn. Không có AI thì trả lời bằng bước bị hỏng và dòng lỗi đầu tiên |
| Hỏi `ci thế nào` / `build status` | trạng thái các workflow, chạy cục bộ, 0 đồng |
| Nói `chạy lại build hỏng` (M14) | thẻ **Confirm** ghi repo, workflow, commit; bấm Confirm thì GitHub chạy lại các job hỏng (token cần Actions read and write) |
| Gõ `/status` (hoặc `tình trạng hệ thống`) | Pi (nhiệt độ, CPU, RAM, uptime), thiết bị online, CI, AI budget hôm nay, chạy cục bộ |
| Build xanh lại | màn **Success** |
| GitHub không trả lời quá 5 phút | ô CI/CD ghi thêm `stale`; không bắn Alert giả |

Log và thông điệp commit do người khác viết, nên VEGAS coi chúng là dữ liệu ngoài: khi chúng có mặt thì không lệnh vật lý nào
được chạy (`docs/security.md`).

### Trợ lý cá nhân: lịch, mail, thời tiết, nhắc việc, Focus (M4)

| Gõ hoặc nói | Kết quả |
|---|---|
| `hôm nay có lịch gì`, `lịch ngày mai`, `sự kiện tiếp theo`, `what's on today` | lịch Google, trả lời cục bộ (0 đồng) |
| `có mail gì mới không`, `any new mail` | thư **chưa đọc trong Hộp thư chính** 24 giờ qua: người gửi và tiêu đề |
| `thời tiết thế nào`, `có mưa không`, `mai có mưa không` | Open-Meteo, theo toạ độ `WEATHER_LAT` / `WEATHER_LON` |
| `briefing`, `tóm tắt hôm nay` | màn **Briefing**: lịch hôm nay, mail, thời tiết, phòng, CI. Tự hiện mỗi ngày lúc `BRIEFING_AT` (mặc định `07:00`) |
| `chào buổi sáng`, `tôi dậy rồi` | trước 11:00, lần đầu trong ngày: lớp đầu tiên và phòng, có mưa không, hạn gần nhất; các lần sau chỉ chào. Chào trước giờ bản tin thì bản tin hôm đó chỉ hiện, không đọc |
| `nhắc tôi 3 giờ chiều gọi mẹ`, `nhắc tôi sau 20 phút uống nước`, `remind me at 5pm to call mom` | tới giờ: thẻ Alert có nút **Snooze 10 min**, và VEGAS đọc to. Lời nhắc lưu trong SQLite, khởi động lại không mất |
| `nhắc nhở của tôi`, `huỷ nhắc 2` | xem / huỷ lời nhắc |
| `tập trung 25 phút`, `focus for 1 hour`, `dừng tập trung` | màn **Focus**: build hỏng và lời nhắc chờ tới khi hết giờ rồi mới hiện |
| `học Giải tích 45 phút`, `học xong rồi`, `tuần này học được bao nhiêu` | buổi học: màn **Focus** có ghi môn và số phút học thật (dưới 5 phút thì bỏ), không AI; tối Chủ nhật có tin tổng giờ học và hạn nộp |

Câu trả lời theo ngôn ngữ của câu hỏi. Briefing tự hiện thì dùng `VEGA_LANG` (mặc định `vi`). Những gì VEGAS tự nói (lời nhắc,
Briefing) hiện trong khung chat và được đọc to trên **mọi** màn đang mở.

**Kết nối Google (một lần, chỉ quyền đọc):**

1. [Google Cloud Console](https://console.cloud.google.com/) → tạo project → *APIs & Services › Library*: bật **Google Calendar API** và **Gmail API**.
2. *OAuth consent screen*: loại **External**, thêm email của bạn vào *Test users*. Nên bấm **Publish app** (sang *In production*): ở chế độ
   *Testing*, Google cho token hết hạn sau 7 ngày. App chưa xác minh nên lúc đăng nhập Google hiện cảnh báo, bấm *Advanced → Go to …* là được.
3. *Credentials › Create credentials › OAuth client ID*, loại **Desktop app**. Chép vào `.env`:
   ```bash
   GOOGLE_CLIENT_ID=....apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-...
   WEATHER_LAT=21.03          # tuỳ chọn, chỉ cho dự báo (làm tròn được); nhà là "đây là nhà" hoặc HOME_LAT / HOME_LON
   WEATHER_LON=105.85
   ```
4. `npm run google-login`: trình duyệt mở trang Google, bạn đồng ý quyền xem và sửa sự kiện lịch (M14) và **chỉ đọc** Gmail. Token được lưu vào `google-token.json`
   (cạnh `BRAIN_DB`, quyền file `600`, đã có trong `.gitignore`). Chạy lại `npm run vega`.
5. Trên Pi (không có trình duyệt): đăng nhập trên PC, mở `google-token.json`, chép giá trị `refresh_token` vào `infra/pi/brain.env`
   thành `GOOGLE_REFRESH_TOKEN=...` (cùng `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`), rồi `cd ~/vega && sudo ./infra/pi/setup.sh`.

VEGAS chỉ lấy phần đầu thư (`format=metadata`), không bao giờ tải nội dung thư, không gửi mail. Lịch chỉ được thêm hoặc dời sự kiện sau khi bạn bấm Confirm (M14). Tiêu đề lịch và mail
là dữ liệu ngoài: dù có ghi "tắt hết thiết bị" cũng không điều khiển được gì (`docs/security.md`).

### Nghiên cứu có nguồn (M6)

Gõ hoặc nói `nghiên cứu …`, `tìm hiểu …`, `so sánh …`, `research …` (hoặc `/research …`). VEGAS:
1. nhờ AI đề ra tối đa 3 câu tìm;
2. tìm trên web bằng Tavily, giữ tối đa 8 trang (tối đa 2 trang mỗi website);
3. nhờ AI viết câu trả lời ngắn kèm trích dẫn `[1] [2] [3]`.

Màn **Research** hiện từng bước. Câu so sánh có thêm bảng. Trong khung chat, mỗi trang đã đọc (kể cả trang AI không trích dẫn) là
một link mở ở tab mới. VEGAS chỉ đọc to phần tóm tắt.

- **Tìm kiếm:** gõ `tìm kiếm …`, `search …` (hoặc `/search …`) để có ngay danh sách tối đa 8 trang, mỗi trang một dòng
  `[n] Tiêu đề — đoạn trích` kèm link. Một lượt tìm web, không gọi AI, không tốn ngân sách AI. Chữ `tìm …` một mình vẫn là tìm điện thoại.
  **Nói** `tìm kiếm …` hay `tìm … trên mạng` thì VEGAS đọc 3–4 câu ngắn, mỗi câu lấy từ một trang (một lượt AI cloud); hết ngân sách hay
  AI lỗi thì đọc tiêu đề 3 trang đầu. PC từ contract v33 vừa đọc vừa hiện thẻ của trang đang nói (brief 0050).

- **Trích dẫn kiểm tra được:** số trích dẫn không có thật bị xoá, URL do AI tự viết bị xoá, link luôn lấy từ kết quả tìm. Dưới 3
  website thì câu trả lời ghi rõ "chỉ tìm được N nguồn".
- **Chi phí:**
  - Mỗi lần nghiên cứu tối đa `RESEARCH_MAX_USD` (mặc định $0.01) và vẫn chịu trần ngày. VEGAS bớt nguồn cho vừa trần.
  - Tìm web tối đa `SEARCH_MAX_MONTH` lượt mỗi tháng (mặc định 900, dưới 1.000 credit miễn phí của Tavily).
  - Câu trả lời ghi số nguồn và tiền đã tốn.
- **Tra nhanh:** trong câu hỏi thường, AI được tìm web **một lần** khi cần thông tin mới (giá, phiên bản, tin tức). Câu trả lời kèm link.
- **Bật tính năng:**
  1. Tạo tài khoản miễn phí ở [tavily.com](https://tavily.com) (không cần thẻ).
  2. Thêm `TAVILY_API_KEY=tvly-...` vào `.env` (trên Pi là `infra/pi/brain.env`).
  3. Model riêng cho nghiên cứu là tuỳ chọn: `LLM_RESEARCH=<provider>`, mặc định dùng provider của `LLM_CHAT`.

Câu hỏi nghiên cứu được gửi tới Tavily và nhà cung cấp AI. Nội dung trang web là dữ liệu ngoài: không lệnh nào trong đó điều khiển
được thiết bị hay lời nhắc (`docs/security.md`).

### Giọng nói dùng được ở mọi nơi (M5)

**Đọc to** (brief 0030) bằng giọng nữ `vi-VN-HoaiMyNeural` qua `edge-tts` trong container `vega-voice` trên Pi: không key, không
tài khoản, chỉ chữ của câu trả lời được gửi đi. Lỗi hay quá 10 giây thì [Piper](https://github.com/OHF-Voice/piper1-gpl) đọc offline
(`vi_VN-vais1000-medium`, tiếng Anh `en_US-lessac-medium`); `VOICE_ENGINE=piper` để chỉ dùng Piper. Dashboard xin
`GET /voice/tts?text=…&lang=vi|en` trên chính địa chỉ của trang; nginx chuyển vào **bộ não**, bộ não đọc bằng Azure Speech nếu
`brain.env` có `AZURE_SPEECH_KEY` (tuỳ chọn, xem `infra/pi/brain.env.example`), không thì hỏi `vega-voice` (`VOICE_TTS_URL`, trên Pi
là `http://vega-voice:5002`). Không có cả hai thì quay về giọng của trình duyệt. Muốn có giọng này trên PC dev:

```bash
docker build -f voice/Dockerfile -t vega-voice . && docker run -d -p 127.0.0.1:5002:5002 vega-voice
VOICE_TTS_URL=http://127.0.0.1:5002 npm run vega
```

**Nghe** bằng Whisper trên cloud qua bộ não (Groq `whisper-large-v3-turbo`: rẻ, nhanh, có gói miễn phí). Giữ mic → trình duyệt ghi âm
tối đa 15 giây → `POST /voice/stt` → bộ não gửi tới nhà cung cấp → chữ hiện ở ô "You" → VEGAS trả lời như khi gõ.

1. Tạo key ở [console.groq.com](https://console.groq.com) (gói miễn phí).
2. Thêm vào `.env` (trên Pi là `infra/pi/brain.env`):
   ```
   STT_API_KEY=gsk_...
   STT_USD_PER_HOUR=0.04          # giá mỗi giờ âm thanh (trang giá của nhà cung cấp); bắt buộc để giữ trần ngày
   # STT_PROVIDER=groq            # hoặc openai (+ STT_MODEL=whisper-1, STT_USD_PER_HOUR=0.36), hoặc STT_BASE_URL riêng
   # STT_MAX_MIN_DAY=30           # phút ghi âm mỗi ngày, không bao giờ vượt
   # STT_LANGUAGE=vi              # ngôn ngữ bạn nói; để trống thì Whisper tự đoán (câu tiếng Việt ngắn dễ bị nghe sai)
   # STT_PROMPT=phòng ngủ, bếp, đèn bàn   # từ cần nghe đúng (tên phòng, thiết bị); mặc định là các câu lệnh của VEGAS
   ```
3. Khởi động lại bộ não. Log có dòng `[voice] /voice/stt on … speech to text groq whisper-large-v3-turbo`.

Mỗi lần nghe tính vào `STT_MAX_MIN_DAY` **và** trần ngày `BUDGET_USD_DAY` (ô AI budget trên màn cộng cả tiền nghe). Âm thanh chỉ được
gửi đi khi bạn giữ (hoặc chạm) nút mic; không có chế độ nghe liên tục, "Hey Vegas" ở mục dưới.

**Mic trên điện thoại và PC khác** cần trang HTTPS. Trên Pi, `setup.sh` bật `tailscale serve`: mở
`https://<tên-máy-pi>.<tailnet>.ts.net` (chỉ trong mạng Tailscale của bạn, không mở ra internet). Cần bật **MagicDNS** và
**HTTPS Certificates** một lần trong trang quản trị Tailscale (mục DNS). Đổi tên máy Pi thành `vega` trong trang quản trị để có
`https://vega.<tailnet>.ts.net`.

Mic gặp sự cố thì khung chat nói rõ: chưa cho quyền mic, không có mic, mic đang bị app khác dùng, trang không phải HTTPS, hết phút
hoặc hết trần ngày, mất mạng, chưa có `STT_API_KEY`.

### "Hey Vegas": nói không cần bấm (M5.2)

`pc-agent` là chương trình Python nhỏ chạy trên PC, luôn nghe mic nhưng **chỉ trên máy**: một model wake word
([openWakeWord](https://github.com/dscripka/openWakeWord)) chờ chữ "Hey Vegas" (model tự huấn luyện, không cần
ghi âm; trước khi có model thì dùng "Hey Jarvis" có sẵn). Nghe thấy thì kêu "bíp", ghi câu lệnh tới khi bạn im lặng 0,7 giây, gửi `/voice/stt` của bộ não (agent không giữ key nào),
ra lệnh qua MQTT, rồi đọc câu trả lời bằng Piper ra loa PC. Sau câu trả lời có 6 giây để nói tiếp mà không cần gọi lại.
Màn hình chuyển sang Listen khi agent nghe thấy wake word, và hiện câu hỏi, câu trả lời trong khung chat.

Agent nói chuyện với bộ não trên Pi qua Tailscale, bằng user MQTT riêng `agent` (chỉ gửi được lệnh và trạng thái mic). Cài lần đầu
(chi tiết, kể cả lấy mật khẩu `agent` và huấn luyện model: **`pc-agent/README.md`**):

```powershell
powershell -ExecutionPolicy Bypass -File pc-agent\install-windows.ps1       # cài, chạy ẩn và tự chạy khi đăng nhập
```

Nói "**Hey Vegas**", đợi tiếng bíp, nói "phòng mấy độ". `Ctrl+Alt+M` đóng mic thật (màn hình hiện **MIC OFF**), bấm lần nữa để
mở. Log ở `pc-agent\agent.log`. Chạy tay để xem log trực tiếp: `pc-agent\.venv\Scripts\python pc-agent\main.py`. Cấu hình và cách
huấn luyện model: **`pc-agent/README.md`**.

### Mở app, mở trang, phát nhạc (brief 0031)

| Bạn nói | VEGAS làm |
|---|---|
| `mở spotify`, `mở chrome`, `khởi động zalo` | pc-agent mở app trên PC rồi báo lại: "Đã mở Spotify", "Máy tính chưa cài Zalo", hay "máy tính chưa trả lời" sau 3 giây (PC tắt, pc-agent không chạy). Chỉ app trong danh sách: chrome, edge, firefox, spotify, vscode, notepad, calculator, explorer, settings, terminal, word, excel, zalo, discord, steam |
| `mở youtube`, `vào gmail`, `mở github` | mở trang trong trình duyệt mặc định của PC. Trang khác (AI tự điền URL) hiện thẻ **Confirm** ghi rõ URL |
| `phát bài Nơi này có anh`, `mở nhạc Sơn Tùng`, `play Shape of You` | tìm trên YouTube (cần `YOUTUBE_API_KEY` hoặc `TAVILY_API_KEY`, xem dưới), PC đang bật thì mở bài đó trong trình duyệt của PC (có tự phát hay không là do trình duyệt, xem dưới), PC tắt thì phát trên màn Pi; nhạc vẫn chạy khi màn đổi cảnh. `mở nhạc` không kèm tên: lofi chill |
| `dừng nhạc`, `tắt nhạc` | tắt nhạc trên mọi màn; bài vừa mở trên PC thì bấm phím tạm dừng của PC |
| `bài tiếp`, `bài trước`, `tạm dừng nhạc`, `to lên`, `nhỏ xuống`, `tắt tiếng` | bấm phím media trên PC (Spotify, trình duyệt trên PC) |

Nói "mở bài …" thì VEGAS trả lời trước, PC đọc xong mới mở trang (từ contract v33); gõ chữ thì mở ngay.

**Nhạc trên PC không tự phát?** Edge và Chrome mặc định chỉ tự phát có tiếng ở trang mình hay nghe. Cho phép hẳn trong Edge: mở
`edge://settings/content/mediaAutoplay`, mục **Allow** bấm **Add site**, thêm `https://www.youtube.com`.

Màn có `?player=1` (kiosk Pi, `setup.sh` thêm sẵn) tự phát có tiếng. Màn khác hiện tên bài và nút **▶ Phát ở đây**; muốn PC tự phát
thì thêm `?player=1` vào địa chỉ dashboard trên PC. Pi đã cài trước brief 0031: chạy lại `sudo infra/pi/setup.sh` (URL kiosk mới,
ACL `agent` đọc `vega/system/pc_open` và ghi `vega/system/pc_open/result`) và khởi động lại pc-agent. Đổi đường dẫn một app trên PC: `PC_APP_ZALO=C:\…\Zalo.exe` trong
`pc-agent\.env`. Quy tắc an toàn: `docs/security.md` mục 10c′.

**Chọn bài đúng hơn với `YOUTUBE_API_KEY` (tuỳ chọn).** Không có key, VEGAS tìm bài bằng Tavily trên `youtube.com` và lấy video đầu
tiên tìm được (có lúc nhầm bài, hoặc trúng MV không cho nhúng). Có key, VEGAS hỏi thẳng YouTube Data API v3 (`search.list`: chỉ
video, mục Âm nhạc, khu vực Việt Nam, cho phép nhúng); key lỗi hay hết lượt thì quay về Tavily. Tạo key (miễn phí, không cần thẻ):

1. Vào [console.cloud.google.com](https://console.cloud.google.com), tạo một project (ví dụ `vega`).
2. **APIs & Services → Library**, tìm **YouTube Data API v3**, bấm **Enable**.
3. **APIs & Services → Credentials → Create credentials → API key**. Bấm vào key vừa tạo: **API restrictions → Restrict key**, chỉ
   chọn YouTube Data API v3 (key lộ ra cũng chỉ tìm được video).
4. Thêm `YOUTUBE_API_KEY=AIza...` vào `.env` (trên Pi là `infra/pi/brain.env`), khởi động lại bộ não.

Hạn mức miễn phí 10.000 đơn vị mỗi ngày, mỗi lần tìm tốn 100, tức khoảng 100 bài mỗi ngày. Câu tìm (tên bài) được gửi tới Google.

### Danh sách, cảnh, quy đổi

Không cần AI, không cần mạng (trừ tỷ giá):

| Bạn nói | VEGAS làm |
|---|---|
| `thêm sữa, trứng vào danh sách mua`, `danh sách mua sắm`, `đã mua sữa`, `xoá trứng` | danh sách mua sắm trong SQLite trên Pi. "xoá X" chỉ xoá khi X đúng tên một món trong danh sách |
| `thêm việc gọi thợ điện`, `việc cần làm`, `xong việc 2`, `xong việc gọi thợ điện` | danh sách việc cần làm; số là số thứ tự khi đọc danh sách. Tóm tắt buổi sáng đọc luôn các việc còn lại |
| `chế độ xem phim`, `bật chế độ ra khỏi nhà`, `movie mode` | chạy một cảnh bạn tự đặt trong `infra/pi/scenes.yaml` (biến `SCENES_FILE`; ví dụ có sẵn). Mỗi cảnh là danh sách `device` + `on` như `rules.yaml`. Thiết bị không `risk: low` vẫn hỏi Confirm; khoá cửa và máy tưới không bao giờ bị cảnh chạm vào |
| `5 km bằng bao nhiêu dặm`, `100 độ F là bao nhiêu độ C`, `đổi 10 kg sang pound`, `60 mph to km/h` | đổi đơn vị (dài, nặng, thể tích, nhiệt độ, tốc độ, diện tích) bằng phép tính trên Pi |
| `100 đô sang tiền Việt`, `1 triệu đồng bằng bao nhiêu đô`, `500k vnd to eur` | đổi tiền theo tỷ giá open.er-api.com (miễn phí, không cần khoá), giữ 6 giờ. Mất mạng thì dùng tỷ giá cũ và nói rõ giờ, chưa từng lấy được thì báo không có tỷ giá |

AI cũng dùng được các việc này qua tool `list_add`, `list_show`, `list_done`, `run_scene`, `convert` (không tự đoán phép tính).
Sửa cảnh dễ nhất trên trang quản trị › **Cảnh & luật**: Kiểm tra cho lỗi theo dòng và cảnh nào bật/tắt gì, Lưu dùng ngay không cần
khởi động lại, lịch sử 20 bản (brief 0034). Sửa thẳng `scenes.yaml` trong repo thì `docker compose restart vega-brain` (file đó chỉ được
dùng khi trang chưa lưu bản nào, hoặc sau "Về bản gốc của repo"); cảnh viết sai bị bỏ qua và ghi log `[scenes]`. Pi cài trước bản này:
`cd ~/vega && git pull && sudo ./infra/pi/setup.sh` (compose gắn thêm `scenes.yaml`). Quy tắc an toàn: `docs/security.md` mục 10c″.

### Camera: "Trên bàn có gì?" (M7)

Hỏi "**trên bàn có gì?**" (gõ, bấm mic, hoặc "Hey Vegas, …") thì bộ não chụp **một** ảnh từ camera USB trên Pi (qua `vega-vision`), gửi
cho model thị giác (`LLM_VISION`), rồi màn **Vision** hiện chính ảnh đó với khung và nhãn từng vật; VEGAS đọc một câu tóm tắt. Câu kiểu
"cái cốc trên bàn màu gì?" thì AI tự chụp và trả lời. Rút camera: header hiện **CAM OFF**, hỏi thì VEGAS nói "Camera đang rút".

- **Trên PC** (`npm run vega`): camera giả lập (ảnh mặt bàn mẫu `brain/fixtures/desk.jpg`) và model giả `mock`, không tốn tiền. Muốn
  thử model thật trên PC: `LLM_VISION=<provider>` trong `.env`.
- **Trên Pi:** thêm vào `infra/pi/brain.env` một provider nhận ảnh (khối `LLM_<TÊN>_*`) và `LLM_VISION=<tên>`. Camera mặc định
  `/dev/video0`, tối đa `VISION_MAX_DAY=50` ảnh/ngày.
- Ảnh chỉ nằm trong RAM của bộ não 2 phút, không ghi xuống đĩa, không đi qua MQTT (`docs/security.md`, mục 9).

### Camera trực tiếp: "Xem camera" (M7.1)

Nói hoặc gõ "**xem camera**" (hay "camera trực tiếp", "show the camera"), hoặc bấm **Xem trực tiếp** dưới một ảnh: màn **Vision**
chạy video thật từ camera, khung và nhãn tiếng Việt bám theo đồ vật, header ghi `LIVE · YOLO · N FPS`. Nhận diện chạy **ngay trên Pi**
(YOLOX-Nano, ONNX, khoảng 4 lần/giây trên 2 lõi): miễn phí, không cần mạng, video không rời nhà. YOLO chỉ biết 80 loại đồ thông dụng
(cốc, bàn phím, chuột, điện thoại, laptop…); đồ điện tử như ESP8266 chỉ có tên khi hỏi "trên bàn có gì?" (model cloud).

- Dịch vụ `vega-vision` (Python, `vision/`) là tiến trình duy nhất mở camera. Camera chỉ chạy khi có người xem: rời màn Vision thì 10
  giây sau tắt; mỗi phiên tối đa 15 phút rồi hiện **Tiếp tục xem**.
- Chỉnh trong `infra/pi/.env`: `CAMERA_SIZE` (mặc định `1280x720`), `LIVE_FPS` (10), `DETECT_HZ` (4), `LIVE_MAX_MIN` (15).
- **Trên PC** (`npm run vega`): một server giả phát ảnh mẫu kèm vài khung di chuyển, để thử màn hình.

### Backup, giám sát, trang quản trị, vị trí điện thoại (M8, brief 0034)

| Gõ hoặc mở | Kết quả |
|---|---|
| `/admin` (trên Pi; `/console` cũ tự chuyển tới), `http://localhost:5173/admin.html` (`npm run vega`) | **Trang quản trị** (Astryx, brief 0034; thay Console): Hôm nay (Pi, AI, thiết bị, lời nhắc, bạn ở nhà hay không, một dòng cho hệ thống, xu hướng 24 giờ), Thiết bị (bật/tắt, điều hoà; bấm một thiết bị để xem mọi trường, biểu đồ 24 giờ, sự kiện), Cây & cửa (tưới, mở khoá, vân tay, có khách), Danh sách & nhắc (mua sắm, việc cần làm, nhắc, hẹn giờ, báo thức; hoãn, dời giờ), Cảnh & luật (sửa `scenes.yaml` / `rules.yaml`, kiểm tra, lịch sử), Trí nhớ (mục nhớ, thói quen, dạy đồ vật), Lệnh (đường đi, công cụ, các lần gọi AI), Chi phí 30 ngày (theo ngày, việc, nhà cung cấp), Hệ thống (Pi 4, container, Pi 3: nhịp tim, nhiệt độ, RAM, thiếu điện; backup, board ESP; khởi động lại một container qua `infra/pi/ops.sh`, có hỏi lại), Module (tìm web, YouTube, giọng Azure, Telegram, GitHub, Google, thời tiết, AI cục bộ, Zigbee: bật, tắt, thiếu gì, lỗi gì; bật/tắt và cấu hình không bí mật ngay trên trang; camera, cây, cửa, điều hoà chỉ hiện trạng thái; mục Đang dùng: AI theo việc, giọng nói thành chữ, camera, vị trí điện thoại), Cài đặt (ngân sách AI, trần mỗi việc, lệnh/phút, thời gian chờ xác nhận, giờ bản tin, báo động cửa, tâm trạng, gợi ý ghi nhớ, ngôn ngữ, giọng đọc; bí mật chỉ hiện đã đặt hay chưa; nút khởi động lại khi cần), Nhật ký (mọi thay đổi trên trang, cũ → mới; cảnh báo Telegram đã gửi trong 30 ngày). Bảng nào cũng tìm và sắp xếp được; Ctrl+K để nhảy mục hay bật/tắt thiết bị. Dùng được trên điện thoại. Quên địa chỉ: hỏi VEGAS "trang quản trị ở đâu" (cả qua Telegram), không tốn AI |
| `/desk.html` (trên Pi); trên PC: `Ctrl+Alt+V` | **App VEGAS trên PC** (brief 0048): Hôm nay (việc tiếp theo, lớp, hạn, chi tiêu, máy tính) và Trò chuyện. Cửa sổ, phím tắt và quả cầu: `pc-agent/README.md` |
| `tôi đang ở đâu`, `điện thoại ở đâu`, `where am i` | màn **Locate**: bản đồ OpenStreetMap quanh điện thoại, độ chính xác, khoảng cách tới nhà. Câu trả lời không đọc toạ độ |
| `/status` | thêm container, % đĩa trống, backup lần cuối, ở nhà hay vắng nhà |

- **Backup mỗi đêm 03:30** (`infra/pi/backup.sh`, timer `vega-backup`): `brain.db`, `.env`, `brain.env`, `mosquitto/passwd`, mã hoá
  bằng `age`. Giữ 14 bản trên Pi, một bản lên Google Drive nếu đặt `RCLONE_REMOTE`. Dựng lại: `sudo ./infra/pi/setup.sh --restore <file>`
  (`docs/pi-setup.md`, mục "Dựng lại từ đầu").
- **Giám sát** (`infra/pi/health.sh` mỗi phút): container chết, khởi động lại ≥ 3 lần trong 10 phút, đĩa còn < 10%, Pi ≥ 80 °C trong 2
  phút, backup quá 36 giờ: mỗi việc hiện **Alert** một lần, `/status` và trang quản trị liệt kê.
- **Điện thoại**: mở VEGAS trên điện thoại và cho phép Vị trí là đủ: trang đang mở thì gửi vị trí trình duyệt (`POST /api/location`).
  Muốn theo dõi cả khi không mở trang: app OwnTracks qua Tailscale tới Mosquitto (user `phone`). Bộ não chỉ giữ điểm mới nhất. Ra khỏi
  nhà thì header hiện **AWAY**.
- **Cài lên màn hình chính** điện thoại: mở trang qua HTTPS (Tailscale) → *Thêm vào màn hình chính*. Mất mạng vẫn mở được, header hiện
  OFFLINE.
- Trên PC (`npm run vega`): điện thoại giả đi bộ quanh nhà (ra khỏi nhà rồi về), trang quản trị dùng dữ liệu của bộ não dev, không có giám sát
  (chỉ chạy trên Pi, `HEALTH_WATCH=1`).

### Telegram: nói chuyện từ xa và thông báo (brief 0033)

Nhắn bot Telegram của VEGAS như gõ thanh lệnh, từ bất cứ đâu, không cần Tailscale. Bot cũng là nơi nhận mọi thông báo (thay ntfy).

**Tạo bot (một lần):**

1. Trong Telegram, nhắn **@BotFather** › `/newbot` › đặt tên (vd. `VEGAS`) và username (phải kết thúc bằng `bot`). BotFather trả về
   **token** dạng `123456789:AA…`. Đây là mật khẩu của bot: chỉ dán vào `brain.env` và Pi 3, không gửi ai.
2. Trên Pi 4, thêm `TELEGRAM_BOT_TOKEN=<token>` vào `~/vega/infra/pi/brain.env`, rồi `cd ~/vega && sudo ./infra/pi/setup.sh`.
3. Mở chat với bot, bấm **Start**, nhắn một câu bất kỳ. Bot chưa trả lời (chưa biết bạn là ai), nhưng log ghi id của bạn:
   `sudo docker compose logs vega-brain | grep "ignored chat"` → `[telegram] ignored chat 123456789 …`.
4. Thêm `TELEGRAM_CHAT_ID=123456789` vào `brain.env`, chạy lại lệnh ở bước 2. Nhắn "nhiệt độ phòng ngủ": bot trả lời.
5. Pi 3 dùng **cùng bot** để báo khi Pi 4 chết: `sudo ./infra/pi3/setup.sh` hỏi token và chat id (`docs/pi-setup.md`, mục "Pi 3").

**Dùng:**

- Chữ và **tin nhắn thoại** (cần `STT_API_KEY`, cùng trần `STT_MAX_MIN_DAY`, tối đa 60 giây) đi cùng đường với thanh lệnh: cùng hàng
  đợi, cùng giới hạn 10 lệnh/phút, câu trả lời kèm link nguồn.
- Hành động cần xác nhận (tắt PC, thiết bị rủi ro cao, thêm lịch, chạy lại CI) hiện nút **Confirm / Cancel**, hạn 30 giây. Thẻ tạo từ
  Telegram chỉ xác nhận được từ Telegram, thẻ trên màn chỉ từ màn.
- **Không làm được từ Telegram:** mở cửa, thêm/xoá vân tay, camera, vị trí điện thoại ("Lệnh này chỉ làm được ở nhà hoặc trên trang quản trị").
  Mục nhớ riêng tư không hiện trên Telegram.
- Chỉ chat riêng của `TELEGRAM_CHAT_ID` được trả lời; người khác, nhóm, kênh bị bỏ qua (log ghi id một lần). Tin cũ hơn 60 giây không chạy.
- **Thông báo:** lỗi sức khoẻ, báo động cửa luôn gửi và **có chuông**; CI hỏng, lời nhắc, cửa mở chỉ gửi khi bạn **vắng nhà**, không chuông;
  Briefing và báo cáo tuần gửi không chuông. Báo động cửa kèm ảnh nếu `CAMERA_SEES_DOOR=1`.
- Telegram đọc được mọi thứ đi qua bot (không mã hoá đầu cuối). Điều không muốn Telegram biết thì hỏi trên màn hay trang quản trị.
- Cần internet ở nhà, như ntfy trước đây. Bộ não dev trên PC dùng **bot thứ hai**: một token chỉ được một nơi đọc tin (lỗi 409).

### Người gác Pi 3 (M10)

Một Pi 3 rảnh đứng ngoài trông Pi 4 (brief 0014). Cài: `docs/pi-setup.md`, mục "Pi 3".

- Pi 4 mất liên lạc quá 3 phút (mất điện, treo, rớt mạng, MQTT chết) thì Pi 3 tự nhắn Telegram **một** tin có chuông ghi nguyên nhân, lên
  lại thì có tin "đã trở lại" không chuông (`infra/pi3/vega-watch.sh`, mỗi phút).
- Pi 3 im quá 5 phút thì màn VEGAS hiện Alert, trang quản trị › Hôm nay có ô **Pi 3 watchdog**.

### Trí nhớ, giữ bí mật với AI trên cloud (M9)

| Nói | Kết quả |
|---|---|
| `nhớ là tôi dậy lúc 6 giờ`, `remember that I like warm light` | Đã nhớ, không gọi AI. Khởi động lại vẫn nhớ |
| `nhớ bí mật là …` | Nhớ ở mức **riêng tư**: không bao giờ gửi cho AI |
| `nhớ mãi là hôm nay tôi tốt nghiệp` | Chuyện đã xảy ra bình thường tự quên sau 30 ngày; "nhớ mãi" thì giữ |
| `tôi dậy mấy giờ?`, `bạn nhớ gì về tôi` | Trả lời từ trí nhớ, không gọi AI |
| `quên mục 3`; `quên chuyện …`, `quên hết` (cần xác nhận) | Xoá |
| `bật đèn phòng khách` rồi `tắt nó đi`, `bật luôn`, `phòng đó mấy độ` | Hiểu theo câu vừa nói (10 phút), không gọi AI |

- Mật khẩu, OTP, số thẻ, số tài khoản, số giấy tờ: VEGAS từ chối nhớ.
- Khi phải hỏi AI: chỉ kèm tối đa 5 mục *thường* liên quan; tên người và nơi chốn đã dạy đi dưới dạng `Người A`, `Nơi B`. AI có thể đề xuất
  nhớ một sở thích, bạn bấm Confirm mới lưu (`MEMORY_SUGGEST=0` để tắt).
- Trang quản trị › **Trí nhớ**: xem, đổi mức, xoá, và xem mục nào đã gửi AI bao nhiêu lần. Chi tiết: `docs/security.md` §10b, brief 0015.
- Tự học (brief 0045): mỗi ngày AI trên PC rút điều đáng nhớ từ các lệnh gần đây (mục "tự học", chỉ tới AI trên PC tới khi bạn bấm Giữ;
  `MEMORY_AUTO=0` để tắt). Bạn sửa VEGAS ("không, ý tôi là …") thì câu đầu làm đúng việc đó lần sau, không cần AI (mục "Ví dụ sửa", tải JSONL).
- Gợi ý đúng lúc (brief 0045): CO₂ cao, khuya mà PC còn bật, dùng PC lâu; tối đa 1 mỗi 30 phút, có giờ yên lặng, "không nhắc nữa" để tắt một loại
  (Cài đặt › Gợi ý).

### AI cục bộ trên PC (M15)

PC bật thì model trên PC (Ollama) viết câu trả lời, 0 đồng. Hết `BUDGET_USD_DAY`, mất internet, hoặc không có AI cloud nào thì PC làm
hết, thay vì chỉ còn lệnh cục bộ. PC tắt thì như cũ; VEGAS không bao giờ bật PC. Câu trả lời do PC viết thì header hiện chip
**LOCAL AI**. Chi tiết: brief 0019.

1. Trên PC: cài [Ollama](https://ollama.com/download/windows), rồi `ollama pull qwen3:4b-instruct-2507-q4_K_M` (2,5 GB).
2. Bộ não chạy ngay trên PC (`npm run vega`): thêm vào `.env`
   `LLM_LOCAL=ollama`, `LLM_OLLAMA_MODEL=qwen3:4b-instruct-2507-q4_K_M`, `LLM_OLLAMA_PRICE_IN=0`, `LLM_OLLAMA_PRICE_OUT=0`
   (preset `ollama` đã trỏ `http://localhost:11434/v1`).
3. Bộ não trên Pi: Ollama vẫn chỉ nghe localhost; cổng `infra/pc/ollama_gate.py` cho riêng Pi vào qua **địa chỉ Tailscale của PC**
   (`tailscale ip -4` trên PC). Đặt biến môi trường người dùng `OLLAMA_KEEP_ALIVE=30m`, mở lại Ollama. Tạo shortcut trong thư mục
   Startup chạy `pythonw ollama_gate.py 100.x.y.z <IP Tailscale của Pi>`. Trong `infra/pi/brain.env` thêm như bước 2 và
   `LLM_OLLAMA_BASE_URL=http://100.x.y.z:11434/v1`. Không đặt `OLLAMA_HOST` (Ollama không có mật khẩu, `docs/security.md` §10d).
   Khoá cổng: một chuỗi ngẫu nhiên trong file `gate.token` cạnh `ollama_gate.py`, cùng giá trị ở `LLM_OLLAMA_API_KEY` trong `brain.env`.
4. Đo trước khi tin: `npm run bench -- --provider ollama` (cần ≥ 85% để model PC được chọn tool).

### Chỉ màn hình, không broker

```bash
npm run dev          # http://localhost:5173, chế độ SIM: dữ liệu giả lập ngay trong trình duyệt, không có bộ não
```

Header hiện trạng thái kết nối: `SIM` (không có broker), `LIVE`, `RECONNECTING`, `OFFLINE`. `#hash` (ví dụ `/#briefing`) vẫn
chuyển cảnh bằng tay để xem thử các màn; trên giao diện không còn nút chọn cảnh, vì bộ não quyết định cảnh.

### Với broker MQTT

```bash
npm run broker                       # broker dev trong tiến trình: mqtt://localhost:1883, ws://localhost:9001 (không mật khẩu!)
#   hoặc: docker compose -f infra/docker-compose.dev.yml up      (Mosquitto, cùng cổng)
npm run sim                          # thiết bị ảo: môi trường, CO₂ theo giờ, radar, 2 relay, Pi stats, CI
VITE_DATA_SOURCE=mqtt npm run dev    # hoặc mở http://localhost:5173/?source=mqtt
```

### Bộ não

```bash
npm run broker                       # cửa sổ 1
npm run sim                          # cửa sổ 2: thiết bị ảo
LLM_ROUTER=mock npm run brain        # cửa sổ 3: bộ não (mock = AI giả chạy offline; none = chỉ lệnh cục bộ)
VITE_DATA_SOURCE=mqtt npm run dev    # cửa sổ 4: gõ lệnh trên thanh lệnh
```

Gõ `phòng mấy độ, bật đèn giúp`: màn Think hiện các bước thật, câu trả lời (nhiệt độ của sim, đèn bật) hiện ở dòng chữ của
Idle, đèn ảo trong sim bật. Lệnh này do **bộ định tuyến cục bộ** xử lý: không gọi AI, chạy cả khi mất mạng.

| Lệnh | Đi đường nào |
|---|---|
| bật/tắt thiết bị, mấy độ, độ ẩm, CO₂, đi ngủ, tập trung, có thiết bị nào (Việt/Anh) | cục bộ, 0 đồng |
| cùng những việc đó nhưng nói khác hoặc STT nghe sai (`cho đèn sáng lên`, `phòng mỹ độ`, `trời tối rồi, bật đèn lên`) | cục bộ theo nghĩa (M11, `brain/src/intent.ts`), 0 đồng |
| câu khác (`có nên mặc áo khoác không`, `kể chuyện cười`) | LLM có tool calling (`LLM_ROUTER`) |
| thiết bị khai `risk: high` (ổ cắm bếp trong sim) | màn `alert` hỏi xác nhận, gõ `yes` trong 30 giây |

Cấu hình (biến môi trường hoặc `.env` ở thư mục chạy): `MQTT_URL`, `VEGA_ROOM`, `BRAIN_DB`, `LLM_ROUTER`/`LLM_CHAT`, khối
`LLM_<NAME>_*` cho từng nhà cung cấp, `BUDGET_USD_DAY`, `RATE_LIMIT_PER_MIN`. Danh sách đầy đủ: `infra/pi/brain.env.example`.
Bảo mật lệnh: `docs/security.md`.

**Chọn nhà cung cấp AI**: điền 2–3 khối `LLM_<NAME>_*` (key, model, giá) vào `.env` rồi chạy `npm run bench`. Bench gửi 50 lệnh
tiếng Việt mẫu (`brain/bench/cases.jsonl`) thẳng tới từng nhà cung cấp và in bảng độ đúng, độ trễ p50, USD/100 lệnh.
`npm run bench -- --provider mock --verbose` chạy không cần key (CI dùng cách này). `npm run bench -- --local` đo hai tầng không
tốn AI trên cùng 50 lệnh: bao nhiêu lệnh làm đúng, bao nhiêu lệnh sai (phải là 0), bao nhiêu để lại cho LLM.

### Bắn cảnh bằng tay

Bắn một cảnh cho mọi màn đang mở:

```bash
npm run scene -- research tools/sim/examples/research.json
npm run scene -- briefing                      # dùng tools/sim/examples/briefing.json
npm run scene -- alert --ttl 20                # hết ttl thì về idle
npm run scene -- research bad.json --raw       # gửi nguyên văn một file sai để thử: các màn sẽ bỏ qua
```

Trong cửa sổ `npm run sim`, gõ `fail` hoặc `pass` để phát sự kiện CI (sim bắn cảnh `alert` / `success`),
`kill bedroom/env` để một thiết bị mất kết nối (Last Will `offline`, mesh giảm ngay), `revive bedroom/env` để bật lại.

Trỏ vào broker của Pi (qua Tailscale): `MQTT_URL=mqtt://vega:1883 MQTT_USER=brain MQTT_PASS=… npm run scene -- briefing`
(hoặc các cờ `--url`, `--user`, `--pass`).

### Ba mức chất lượng

Mặc định `full`. Nút `QUALITY` trên header chuyển `full` ↔ `lite` và nhớ bằng `localStorage` (đổi tay sẽ tải lại trang). `css` chỉ dùng khi gọi rõ `?quality=css` (kiosk Pi).

| Mức | Khác biệt |
|---|---|
| `full` | đúng template: bloom, ~6.500 hạt, mưa ký tự, scanline |
| `lite` | không bloom, ~1.500 hạt, pixel ratio 1, tắt mưa ký tự và scanline |
| `css` | **không tạo WebGL context**; quả cầu dựng bằng CSS/SVG |

Tự hạ cấp khi không chọn tay: `full` dưới 30 FPS trong 3 giây → `lite` (không bao giờ tự rơi xuống `css`); không có WebGL → `css`;
`prefers-reduced-motion` → `css` và tắt animation.

## Kiểm tra

```bash
npm run lint && npm run check && npm test      # lint, TypeScript strict (+ checkJs cho JS của template), unit test (cả brain)
python -m unittest discover voice              # vega-voice (không cần Piper: giọng giả)
python -m unittest discover pc-agent           # pc-agent (không cần mic: âm thanh giả)
PC_AGENT_PYTHON=<python có requirements của pc-agent> npm test   # thêm test tích hợp pc-agent đọc file WAV
npm run build && npm run size                  # build và ngân sách JS ≤ 300 KB gzip
npm run build -w brain                         # bundle bộ não (brain/dist/brain.mjs, chỉ cần Node để chạy)
npm run bench -- --provider mock               # bảng bench với AI giả
npm run test:e2e                               # Playwright + broker, sim, brain trong tiến trình (cần: npx playwright install chromium;
                                               # Chromium ở chỗ khác thì đặt CHROMIUM_PATH)
SHOTS=1 npm run test:e2e                       # chụp ảnh vào docs/screenshots/m0
npm run compare                                # ảnh cạnh nhau với template gốc (docs/screenshots/m0/compare)
```

## Gộp nhiều PR dựa lên nhau

GitHub từ chối gộp khi một nhánh và `main` có hơn một điểm gốc chung (criss-cross), dù git ở máy ghép sạch. Đã gặp ở PR 329, 332
và 334: chúng đã lấy `main` hoặc nhánh của PR khác vào, rồi các nhánh đó lại vào `main` bằng đường riêng.

- **Tránh từ đầu:** xếp nhánh thẳng hàng, mỗi nhánh chỉ dựa trên một nhánh ngay trước nó, gộp từ dưới lên. Đừng kéo chéo nhánh của PR khác.
- **Kiểm tra trước mỗi lần gộp** (`main` đổi sau từng PR): `git fetch && git merge-base --all origin/main origin/claude/<nhánh>`. Ra hơn một dòng thì GitHub có thể từ chối.
- **Đã bị chéo:** trên nhánh cuối, `git merge origin/main`, rồi ghép các nhánh còn lại vào đó. Đẩy lên, chờ CI xanh, gộp một PR đó bằng merge
  commit. GitHub tự ghi các PR nằm trong nó là đã gộp. Không squash, không rebase: làm vậy thì nhánh dựa trên nó lại lệch.

## Triển khai

- Chỉ dashboard, chế độ SIM: `docker compose -f infra/docker-compose.yml up --build` → http://localhost:8080
- Raspberry Pi 4 (Mosquitto có mật khẩu và ACL, `vega-brain`, dashboard, kiosk Chromium ở mức `css`): xem **`docs/pi-setup.md`**.
  Ảnh `vega-brain` build được cho cả amd64 và arm64: `docker buildx build --platform linux/arm64 -f brain/Dockerfile .`
- Dashboard (8080) và MQTT (1883) trên Pi chỉ nghe ở `localhost` và địa chỉ Tailscale, không nghe ở LAN; WebSocket MQTT (9001) chỉ `localhost`.
  HTTPS (để dùng mic) qua `tailscale serve`; trang HTTPS nối MQTT bằng `wss://<cùng host>/mqtt`.

## Tài liệu

- `docs/design.md`: hướng thiết kế của app PC và quả cầu (màu, chữ, chuyển động, bản vẽ)
- `docs/contract.md`: topic, payload, giao thức cảnh (revision 10)
- `docs/security.md`: bảo mật lệnh (ai được ra lệnh, xác nhận, giới hạn tần suất, prompt injection)
- `docs/new-tech.md`: xét thư viện, model, dịch vụ mới trước khi vào PR
- `docs/pi-setup.md`: cài Pi
- `docs/decisions/0002-vega-product-plan-1.0.md`: phương án sản phẩm 1.0 (9 mốc)
- `docs/decisions/0016-two-tracks-pi3-pi4.md`: chia hai phần, Pi 4 (bộ não) và Pi 3 (hạ tầng), các mốc P3.x
- `docs/decisions/0015-m9-memory-private.md`: brief M9 (trí nhớ, mức bí mật, bí danh khi gửi AI)
- `docs/decisions/0014-pi3-watch-m10.md`: brief M10 (Pi 3 làm người gác, thông báo điện thoại qua ntfy; từ 0033 là Telegram)
- `docs/decisions/0013-m8-phone-console-ops.md`: brief M8 (backup, giám sát, Console, Locate, PWA)
- `docs/decisions/0034-admin-astryx.md`: trang quản trị bằng Astryx, thay Console
- `docs/decisions/0012-roadmap-m9-m16.md`: lộ trình sau 1.0 (M9–M16)
- `docs/decisions/0011-m7.1-live-vision.md`: brief M7.1 (camera trực tiếp, YOLO trên Pi)
- `docs/decisions/0010-m7-vision.md`: brief M7 (camera)
- `docs/decisions/0009-m5.2-wake-word.md`: brief M5.2 ("Hey Vegas")
- `docs/decisions/0008-m5-voice.md`: brief M5 (giọng nói)
- `docs/decisions/0004-m1-brain.md`: brief M1
- `docs/decisions/0003-m0-foundation.md`: brief M0
- `docs/decisions/0001-vega-ui-v0.1.md`: *Superseded by 0002/0003*
