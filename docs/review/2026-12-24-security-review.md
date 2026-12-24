# Đánh giá bảo mật VEGAS (2026-12-24)

| | |
|---|---|
| **Người đánh giá** | Góc nhìn kỹ sư bảo mật và pentester, khoảng 20 năm với nhà thông minh, IoT và ứng dụng LLM (phiên Claude, theo yêu cầu của chủ) |
| **Phạm vi** | Mạng (Tailscale, cổng mở trên Pi 4 và PC, cổng Ollama), MQTT, LLM (prompt injection, quyền gọi tool, `cloud-gate.ts`), bí mật và lịch sử git, web (dashboard, trang quản trị), `pc-agent`, chuỗi cung ứng |
| **Trạng thái repo** | `main` ở `da35bbb` (sau PR 225, đã có cloud gate của PR 227). PR đang mở xem thêm: 226 (screen vision) |
| **Cách làm** | Đọc code; quét lịch sử git bằng gitleaks 8.30.1; `ss`, `sshd -T`, `tailscale serve/funnel status` trên Pi 4 **chỉ đọc**; `Get-NetTCPConnection` và bộ lọc gói Tailscale trên PC; thử header HTTP và bắt tay WebSocket với Origin lạ (không gửi lệnh MQTT nào); thử vượt hàng rào ESLint bằng file nháp (đã xoá); `npm audit`, `pip-audit`. Không mở khoá, không tắt, không đổi gì trong nhà |
| **Bản này là bản làm sạch** | Repo **public**: không có tên tailnet, IP, tên thiết bị, giá trị bí mật hay các bước khai thác. Bản đầy đủ nằm trong artifact riêng của chủ (link trong PR) |

---

## 0. Tóm tắt cho người bận

**Không có lỗi CRITICAL.** Không bí mật nào từng bị commit (gitleaks quét 560 commit: 4 kết quả, đều là token giả trong test). Không
cổng nào mở ra internet: `tailscale funnel` tắt (chỉ `serve` trong tailnet), Pi 4 không có IPv6 công khai, Ollama chỉ nghe
`127.0.0.1` và cổng gác chỉ cho đúng một địa chỉ của Pi.

Phần lõi chống prompt injection **tốt hơn phần lớn sản phẩm thương mại tôi từng xem**: đánh dấu "nhiễm bẩn" theo từng lượt chạy
(nội dung ngoài vào là hết tool vật lý), màn hình PC thì niêm phong hẳn lượt (không tool nào), thẻ Confirm tách theo kênh,
ACL MQTT theo từng mạch, nginx chặn DNS rebinding và chặn trang lạ đọc `/config.js` hay mở `/mqtt`.

Điểm yếu nằm ở **lớp ngoài**, đúng chỗ dự án tự làm hay hở:

1. **Tailnet là ranh giới tin cậy duy nhất, mà ACL Tailscale đang để mặc định "ai cũng tới được mọi cổng".** Bất kỳ máy nào trong
   tailnet (NAS, laptop cũ, điện thoại) mở được trang, lấy được mật khẩu `ui` và token quản trị, tức là có toàn quyền như chủ.
2. **Dashboard và trang quản trị nhúng được vào iframe của trang web khác** (không có `frame-ancestors` hay `X-Frame-Options`).
   Đây là đường clickjacking duy nhất còn lại sau các lớp chặn của nginx.
3. **Telegram vẫn tắt, khoá, ngủ PC và mở app/trang web được**, trái với luật của chủ "Telegram chỉ để báo, không điều khiển PC".
   `docs/security.md` §10a còn ghi rõ là cho phép.
4. **SSH trên Pi 4 nhận mật khẩu và nghe trên cả LAN.**
5. **Giọng nói của chủ vẫn lên cloud (Groq STT)**: lỗ riêng tư lớn nhất còn lại, đã biết, phiên `local-stt` đang làm.

Sửa hết 5 mục trên mất khoảng **nửa ngày**, phần lớn là cấu hình.

---

## 1. Mô hình đe doạ

### 1.1 Tài sản cần bảo vệ (theo thứ tự)

| # | Tài sản | Vì sao |
|---|---|---|
| A1 | Khoá cửa, nguồn PC, thiết bị `risk: high` | Hậu quả vật lý: mở cửa, mất việc đang làm |
| A2 | Dữ liệu riêng của chủ: câu nói, trí nhớ, lịch, mail, màn hình PC, camera, vị trí | Luật số một của chủ: không lên AI cloud |
| A3 | Bí mật: `infra/pi/brain.env`, `infra/pi/.env`, `.env`, `pc-agent/.env`, `firmware/include/secrets.h`, `google-token.json` | Mất là mất tài khoản Google, Telegram, khoá API, quyền MQTT |
| A4 | Tiền: hạn mức LLM, STT, TTS, Tavily | Bị đốt quota |

### 1.2 Kẻ tấn công thực tế

| # | Ai | Đứng ở đâu | Khả năng |
|---|---|---|---|
| T1 | Trang web độc hại chủ mở trên máy trong tailnet | Trình duyệt của chủ | Chạy JS cross-site; biết tên miền dashboard vì nó từng nằm trong repo public |
| T2 | Nội dung có chủ đích: trang web, mail, lịch, chữ trên màn hình, log CI | Đi vào prompt | Prompt injection gián tiếp |
| T3 | Thiết bị khác trong tailnet bị chiếm (NAS, laptop cũ) | Trong tailnet | Mọi cổng của Pi và PC (ACL mặc định) |
| T4 | Thiết bị trong Wi-Fi nhà (khách, TV, camera rẻ) | LAN | Cổng `1883`, `22` của Pi; nghe lén MQTT không mã hoá |
| T5 | Người chiếm được tài khoản Telegram của chủ | Internet | Gửi lệnh như chủ qua bot |
| T6 | Người nói gần mic khi không có vân giọng | Trong nhà | Lệnh `origin: owner` |
| T7 | Gói npm/pip, action, image Docker bị đầu độc | CI, build | Chạy code trong build hoặc container |

### 1.3 Ranh giới tin cậy

```
internet ──(không cổng nào mở; Telegram long-poll đi ra)──┐
                                                           │
tailnet (1 người dùng, ACL mặc định cho phép tất cả) ──────┼── Pi 4: nginx (443 serve, 8080) → /config.js, /mqtt, /api
   ├─ PC: pc-agent (MQTT qua wss), cổng gác Ollama ←───────┤         mosquitto 1883 (LAN), 9001 (tailnet)
   ├─ điện thoại, NAS, laptop cũ                          │         SSH 22 (LAN + tailnet)
LAN nhà ───────────────────────────────────────────────────┘
```

Điểm mấu chốt: **ai tới được trang dashboard là chủ**. `config.js` đưa mật khẩu `ui` và `CONSOLE_TOKEN` cho bất kỳ trình duyệt nào
mở trang trực tiếp; user `ui` (và `agent`) ghi được `vega/system/command`, mà bộ não coi mọi lệnh ở đó là `origin: 'owner'`
(`brain/src/service.ts`). Thẻ Confirm vì thế là **hàng rào chống AI làm sai và chống nội dung ngoài**, không phải hàng rào chống
người có quyền MQTT: người đó tự gửi được lệnh rồi tự gửi "có". Thiết kế này chấp nhận được **chỉ khi** tailnet thật sự hẹp. Hiện
tại nó không hẹp (phát hiện M2).

---

## 2. Phát hiện, xếp theo mức nghiêm trọng

Điểm theo kiểu CVSS 3.1 (ước lượng, cho môi trường nhà). Công sức tính cho một người quen repo.

| ID | Mức | Điểm | Tóm tắt | Công sức |
|---|---|---|---|---|
| M1 | Trung bình | 5,9 | Dashboard và trang quản trị nhúng được vào iframe (clickjacking) | 15 phút |
| M2 | Trung bình | 6,3 | ACL Tailscale mặc định cho phép tất cả; mọi máy trong tailnet có quyền chủ | 1 giờ |
| M3 | Trung bình | 5,4 | Telegram còn điều khiển được PC (`pc_power`, `open`, `play_music`, `media`), trái luật của chủ | 45 phút |
| M4 | Trung bình | 5,3 | SSH Pi 4: nhận mật khẩu, nghe trên LAN, root đăng nhập bằng khoá | 15 phút |
| M5 | Trung bình | — (riêng tư) | Âm thanh câu nói của chủ gửi lên STT cloud | đang làm (phiên `local-stt`) |
| L1 | Thấp | 4,3 | MQTT `1883` mở cho cả LAN, không TLS, mà chưa có mạch ESP nào dùng | 10 phút |
| L2 | Thấp | 3,7 | Cổng `9001` trên địa chỉ Tailscale đi thẳng vào mosquitto, bỏ qua kiểm Origin của nginx | 5 phút |
| L3 | Thấp | 3,1 | Hàng rào CI của cloud gate có khe (`'./llm.js'`, `import()` động, quét không đệ quy, không phủ Python) | 30 phút |
| L4 | Thấp | 3,5 | Lệnh của giọng lạ vẫn vào bộ học ban đêm (trí nhớ tự học bị đầu độc được) | 30 phút |
| L5 | Thấp | 3,0 | Chuỗi cung ứng: action và image Docker theo tag, `pc-agent` không ghim phiên bản, không Dependabot, vài lỗ đã biết | 1–2 giờ |
| L6 | Thấp | 2,6 | Cổng gác Ollama chỉ lọc IP, không lọc đường dẫn: Pi xoá hoặc kéo model được | 1 giờ |
| I1 | Thông tin | — | Tên tailnet, IP Tailscale và IP LAN của Pi còn trong repo public | 30 phút |
| I2 | Thông tin | — | Trong lúc review, một giá trị `CONSOLE_TOKEN` hiện ra trong output công cụ của phiên này | 5 phút (đổi token) |

### M1. Clickjacking: dashboard và trang quản trị nhúng được vào iframe

**Bằng chứng.** Trả lời của `/`, `/index.html`, `/admin.html` không có `Content-Security-Policy`, `X-Frame-Options` hay
`frame-ancestors` (`dashboard/docker/nginx.conf`, khối `location /`). Trong iframe, chính trang dashboard tải `/config.js` với
`Sec-Fetch-Site: same-origin`, nên lớp chặn của nginx (đúng cho trường hợp `<script src>`) không áp dụng.

**Tác động.** T1 hiện trang thật trong iframe trong suốt và dụ chủ bấm. Trang quản trị có nút bật/tắt thiết bị (gửi lệnh qua
`POST /api/command`, kể cả khoá cửa); màn có nút Confirm. Cần thao tác của chủ và vài điều kiện (chi tiết trong artifact riêng), nên mức trung bình, không cao. Khi có khoá cửa thật,
mức này tăng.

**Cách sửa.** Trong `server {}` của `nginx.conf` (và nhớ: `add_header` trong một `location` làm mất các header của `server`):

```nginx
add_header Content-Security-Policy "frame-ancestors 'none'" always;
add_header X-Frame-Options "DENY" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "no-referrer" always;
```

Lặp lại trong mỗi `location` đã có `add_header` (`/config.js`, `/assets/`, `/`). Thêm một dòng `curl -I` vào bước "ui image" của CI
để giữ header. Sau đó mới tính tới CSP đầy đủ (`default-src 'self'`; cần kiểm `style-src` vì dashboard dùng style inline).

### M2. Tailnet phẳng: mọi thiết bị đều là "chủ"

**Bằng chứng.** Bộ lọc gói Tailscale trên PC (`tailscale debug netmap`, mục `PacketFilter`) cho mọi địa chỉ tailnet tới mọi cổng
TCP/UDP. Tailnet có 5 thiết bị ngoài PC, của cùng một người dùng, không tag. Hệ quả:

- mọi thiết bị tới được `/config.js` (mật khẩu `ui`, `CONSOLE_TOKEN`), `/api/*`, `/mqtt`, camera (`/vision/live`, theo `nginx.conf`), SSH của Pi;
- mọi thiết bị tới được các cổng Windows của PC qua Tailscale (SMB, RPC, phần mềm điều khiển từ xa đang chạy).

**Tác động.** Một NAS hay laptop cũ bị chiếm (T3) là có quyền chủ trên nhà, không cần mật khẩu nào.

**Cách sửa (khuyên dùng).** ACL theo tag trong bảng quản trị Tailscale, đại ý:

```jsonc
{
  "tagOwners": { "tag:vega-pi": ["autogroup:admin"], "tag:vega-pc": ["autogroup:admin"], "tag:vega-watch": ["autogroup:admin"] },
  "acls": [
    // điện thoại và PC của chủ: chỉ trang VEGAS
    { "action": "accept", "src": ["<thiết bị của chủ>"], "dst": ["tag:vega-pi:443,8080"] },
    // Pi 4 gọi Ollama trên PC
    { "action": "accept", "src": ["tag:vega-pi"], "dst": ["tag:vega-pc:11434"] },
    // pc-agent tới broker qua nginx; Pi 3 tới Pi 4
    { "action": "accept", "src": ["tag:vega-pc", "tag:vega-watch"], "dst": ["tag:vega-pi:443,1883"] },
    // SSH vào Pi chỉ từ PC
    { "action": "accept", "src": ["tag:vega-pc"], "dst": ["tag:vega-pi:22", "tag:vega-watch:22"] }
  ]
}
```

Dùng `"tests"` của Tailscale ACL để khoá lại. NAS và laptop cũ không có dòng nào tới Pi hay PC. Về lâu dài: thêm một lớp đăng nhập
thật cho trang quản trị (Tailscale `serve` có header danh tính `Tailscale-User-Login`; nginx kiểm được), để token không còn nằm
trong `/config.js`.

### M3. Telegram vẫn điều khiển được PC

**Bằng chứng.** `REMOTE_DENY` trong `brain/src/tools.ts` chỉ có `unlock_door`, `finger`, `look`, `locate`, `set_home`, `pc_close`,
`pc_volume`. `pc_power` (khoá, ngủ, tắt), `open` (mở app, mở trang https), `play_music`, `media` không có trong đó; `remoteDenied()`
chỉ chặn `pc_power` khi nó nằm trong một `routine`. `docs/security.md` §10a, dòng "Xác nhận đúng kênh", ghi: "Tắt PC ... vẫn làm được
từ xa sau Confirm". Luật chủ đặt cho đợt review này: Telegram chỉ để báo, không điều khiển PC.

**Tác động.** T5 (chiếm Telegram, hoặc ai cầm điện thoại đã mở khoá) tắt được PC đang làm việc, mở trang web tuỳ ý trên PC.
Thẻ Confirm không giúp: người đó bấm được nút Confirm trong chính Telegram.

**Cách sửa.** Thêm `pc_power`, `open`, `play_music`, `media` vào `REMOTE_DENY` (cân nhắc: chặn mọi tool có tiền tố `pc_` bằng một luật
thay vì liệt kê, để tool PC mới mặc định bị chặn); `routine` có bước PC thì bị chặn cả (đã có cho `pc_power`/`pc_close`, mở rộng cho
`open`/`media`). Sửa `docs/security.md` §10a cho khớp; thêm test trong `brain/tests/telegram*.test.ts` hoặc `pc-v24.test.ts`.
Nếu chủ thật sự muốn tắt PC từ xa, đó là quyết định của chủ và phải ghi lại; mặc định nên là chặn.

### M4. SSH trên Pi 4

**Bằng chứng.** `sshd -T`: `passwordauthentication yes`, `permitrootlogin without-password`, nghe `0.0.0.0:22` và `[::]:22`. Pi không có
tường lửa riêng (chỉ chuỗi `ts-input` của Tailscale; `ufw` không cài).

**Tác động.** T4 dò mật khẩu của user trên Pi từ Wi-Fi nhà. User đó ở nhóm docker/sudo, tức là có mọi bí mật.

**Cách sửa.** `/etc/ssh/sshd_config.d/10-vega.conf`: `PasswordAuthentication no`, `PermitRootLogin no`, `AllowUsers <user>`; tuỳ chọn
`ListenAddress <địa chỉ Tailscale của Pi>`. Kiểm `ssh vega-pi` vẫn vào bằng khoá **trước khi** đóng phiên đang mở. Làm tương tự cho Pi 3.
Thêm vào `infra/pi/setup.sh` để máy mới cũng vậy.

### M5. Âm thanh câu nói lên STT cloud

**Bằng chứng.** `brain/src/voice.ts` gửi âm thanh tới nhà cung cấp STT cloud; chính `brain/tests/cloud-gate.test.ts` ghi đây là
"known gap". TTS Azure đọc câu trả lời không riêng tư (câu riêng tư chỉ Piper đọc).

**Tác động.** Trái với luật số một (A2): mọi câu nói, kể cả câu riêng tư, rời khỏi nhà dưới dạng âm thanh.

**Cách sửa.** STT chạy trên PC (phiên `local-stt` đang làm; không lặp lại ở đây). Trong lúc chờ: nếu PC bật thì ưu tiên STT trên PC,
và ghi rõ trong trang quản trị "giọng nói đang đi cloud".

### L1. MQTT 1883 mở cho cả LAN, không TLS

**Bằng chứng.** `ss`: `0.0.0.0:1883` và `[::]:1883` (docker-proxy). Chưa có mạch ESP nào (chủ chưa có board); bộ não nói chuyện với
mosquitto trong mạng Docker; `pc-agent` dùng `wss` qua nginx.

**Tác động.** T4 có chỗ để dò mật khẩu (mật khẩu hex ngẫu nhiên, nên khó) và, khi có board, nghe lén mật khẩu trên Wi-Fi.

**Cách sửa.** Bây giờ: `MQTT_PORT=127.0.0.1:1883` hoặc bỏ hẳn cổng ra ngoài trong `docker-compose.yml`. Khi có board: listener TLS
`8883` với CA riêng, ghim CA trong firmware, và tường lửa chỉ cho dải IP của ESP.

### L2. Cổng 9001 bỏ qua kiểm Origin

**Bằng chứng.** `docker-compose.yml` công bố `9001` trên `127.0.0.1` **và** địa chỉ Tailscale. Kiểm `Origin` (finding 111) chỉ nằm ở
`location = /mqtt` của nginx; mosquitto không kiểm Origin. Trang web lạ mở thẳng `ws://<IP Tailscale>:9001` được, chỉ thiếu mật khẩu.

**Cách sửa.** Bỏ dòng `${TAILSCALE_IP}:9001:9001`. Dashboard và `pc-agent` đã đi qua `/mqtt`. Đã kiểm: `MQTT_URL` trong `pc-agent/.env` là
`wss://` tới tên `ts.net`, tức là qua nginx; Pi 3 cần kiểm lại khi bật.

### L3. Hàng rào CI của cloud gate có khe

Đã kiểm: **code hiện tại sạch**, mọi lời gọi AI đi qua `gate()`. Nhưng hàng rào sẽ không bắt được lần lỡ tay tiếp theo nếu nó có dạng:

- `import { chat } from './llm.js'` hoặc `"./llm"` (nháy kép): ESLint chỉ khớp `./llm`, `**/llm`; regex trong test chỉ khớp `'./llm'`;
- `await import('./llm')`: `no-restricted-imports` không xét import động;
- file trong thư mục con của `brain/src/`: test chỉ `readdirSync` một tầng;
- dịch vụ Python (`pc-agent`, `vision`, `voice`): không có hàng rào nào.

Đã thử bằng file nháp: ESLint chỉ bắt `import * as llm`, bỏ qua `'../llm.js'` và `import()`.

**Cách sửa.** ESLint: thêm `'./llm.js'`, `'**/llm.js'` vào `group`; thêm `no-restricted-syntax` cho `ImportExpression` trong `brain/src`.
Test: quét đệ quy, regex chấp nhận cả `"`, `.js`, `import(`. Python: một test nhỏ quét `requests.post`/`httpx` tới máy ngoài `127.0.0.1`
và địa chỉ Tailscale.

### L4. Giọng lạ đầu độc được trí nhớ tự học

**Bằng chứng.** `brain/src/service.ts` đặt `origin: 'owner'` cho mọi lệnh MQTT, kèm `speaker` nếu có. Bảng lệnh trong SQLite không lưu
`speaker`; `brain/src/lessons.ts` lọc `c.origin === 'owner'` rồi đưa vào model để rút "bài học" và "sự thật". Không có vân giọng thì
mọi giọng đều là chủ.

**Tác động.** T6 nói vài câu, sáng hôm sau trí nhớ `auto` có một "sự thật" giả, và nó vào prompt của AI trên PC (trong thẻ
`<memory>`, cùng lúc với tool vật lý). Thẻ Confirm vẫn giữ, nên tác động thấp.

**Cách sửa.** Lưu `speaker` trong bảng lệnh; bộ học bỏ dòng `speaker = 'unknown'` và dòng có `external`. Tuỳ chọn: mục `auto` không vào
prompt khi lượt có tool vật lý.

### L5. Chuỗi cung ứng

| Mục | Hiện trạng | Sửa |
|---|---|---|
| GitHub Actions | `permissions: contents: read` (tốt); action ghim theo tag (`actions/checkout@v4`, `docker/setup-buildx-action@v3`…) | Ghim SHA đầy đủ, thêm Dependabot cho `github-actions` |
| Image Docker | `node:22-alpine`, `nginx:alpine`, `python:3.12-slim`, `eclipse-mosquitto:2`: tag trôi, không digest. Container chạy user thường (`node`, `nobody`): tốt | Ghim `@sha256:`, Dependabot `docker` |
| npm | `npm audit`: 1 critical (`cross-spawn` 7.0.0–7.1.0, chèn lệnh trên Windows khi chạy file batch), 1 low (`minimatch`); cả hai là phụ thuộc phát triển, có bản sửa | `npm audit fix`, kiểm lại CI |
| pip (`pc-agent`) | `requirements.txt` toàn `>=`, không hash. `pip-audit` trên venv thật: `orjson 3.13.0` (4 advisory), `pillow 13.0.0` (1), chưa có bản sửa | Khoá phiên bản bằng `pip-compile --generate-hashes`; theo dõi bản sửa |
| pip (image) | `vision`, `voice` ghim đúng phiên bản; `pip-audit` sạch | Giữ |
| Dependabot | Không có `.github/dependabot.yml` | Thêm cho `npm`, `pip`, `docker`, `github-actions` |

### L6. Cổng gác Ollama chỉ lọc IP

**Bằng chứng.** `infra/pc/ollama_gate.py` (giống hệt bản chạy ở `E:\Home Lab\Ollama\gate`) chuyển TCP thô sau khi kiểm IP. Ollama không có
mật khẩu, nên Pi (hoặc ai chiếm được container bộ não) gọi được `/api/pull`, `/api/delete`, `/api/create`. Đã kiểm: Ollama nghe
`127.0.0.1:11434`, không có `OLLAMA_HOST`; cổng gác nghe đúng địa chỉ Tailscale của PC; không có quy tắc tường lửa nào mở thêm.

**Cách sửa.** Cổng gác đọc dòng yêu cầu HTTP đầu tiên và chỉ cho `POST /api/chat`, `POST /v1/chat/completions`, `GET /api/ps`,
`GET /api/tags`, `GET /api/version`. Vẫn stdlib, khoảng 30 dòng, thêm test.

### I1. Thông tin định danh trong repo public

Tên tailnet còn trong `docs/decisions/0010-m7-vision.md`; IP Tailscale của Pi trong `.github/workflows/ci.yml`,
`brain/tests/everyday.test.ts`, `dashboard/tests/datasource.test.ts`, `infra/pc/test_ollama_gate.py`, `docs/decisions/0008-m5-voice.md`;
IP LAN của Pi trong `infra/pc/test_ollama_gate.py`. Review trước đã nêu, chưa sửa. Riêng nó không phải lỗ, nhưng nó cho T1 biết
địa chỉ để nhắm (M1). Thay bằng `vega.example.ts.net`, `100.64.0.10`, `192.0.2.10`. Lịch sử git vẫn giữ bản cũ: chấp nhận; nếu muốn
triệt để thì đổi tên tailnet trong bảng quản trị Tailscale.

### I2. Một token hiện ra trong output của phiên review

Khi kiểm `/config.js` trên Pi, bộ lọc che chỉ che khoá `password`; giá trị `consoleToken` hiện ra trong output công cụ của phiên này
(không vào repo, không vào báo cáo, không vào artifact). Token chỉ dùng được từ trong tailnet, nhưng nên đổi: tạo giá trị hex mới cho
`CONSOLE_TOKEN` trong `infra/pi/.env` rồi chạy lại `setup.sh`.

---

## 3. Những gì đã làm đúng (giữ nguyên)

| Lớp | Biện pháp đã kiểm |
|---|---|
| Prompt injection | Lượt có nội dung ngoài (web, mail, lịch, CI, camera) mất tool vật lý (`agent.ts`, `run.trusted`); chữ trên màn PC niêm phong lượt (`run.sealed`); lượt nhiễm bẩn không vào lịch sử hội thoại (`track()`); câu trả lời màn hình nằm trong `NO_HISTORY` (PR 226) |
| Thẻ Confirm | Thẻ theo kênh (màn/Telegram), hết hạn `CONFIRM_TTL_S`, giọng lạ không xác nhận được; `unlock_door` luôn chờ "có"; luật tự động không bao giờ bật thiết bị khác `risk: low` |
| Telegram | Chỉ chat riêng có `chat.id = from.id = TELEGRAM_CHAT_ID`; long-poll, không webhook; mở cửa, camera, vị trí bị chặn |
| MQTT | `allow_anonymous false`; ACL từng user, mỗi mạch chỉ ghi topic của nó, chỉ `brain` ghi lệnh xuống PC; `ui` không đọc được kết quả `pc_query` |
| Web | nginx chặn DNS rebinding (421 với Host lạ); `/config.js` trả 403 khi `Sec-Fetch-Site` là `cross-site` hoặc `same-site`; `/mqtt` trả 403 với Origin lạ (đã thử); `/voice/*` chặn cross-site; `/api/*` cần Bearer, so sánh thời gian cố định, không cookie nên không CSRF |
| Cloud gate | Một hàm `gate()` cho mọi lời gọi AI, mặc định `private`; mô phỏng "chỉ còn AI cloud" chứng minh lệnh riêng tư không đi cloud; danh sách module dùng `fetch` bị khoá trong test |
| Bí mật | Không file bí mật nào từng vào git; trên Pi `brain.env`, `.env` và các bản sao lưu đều `600`; `passwd` của mosquitto `640` |
| PC | Ollama chỉ `127.0.0.1`; `pc-agent` không mở cổng nghe nào; mở URL chỉ `https` có dấu chấm, không user/mật khẩu; mở app theo danh sách hoặc lối tắt Start Menu, không shell |
| Container | `brain`, `vision`, `voice` chạy user thường; không `privileged`, không gắn `docker.sock` |

---

## 4. Thứ tự sửa đề xuất

1. **Hôm nay (30 phút, chỉ cấu hình):** M1 (header nginx), M4 (SSH), L1 và L2 (bỏ cổng thừa), I2 (đổi token).
2. **Tuần này:** M2 (ACL Tailscale theo tag, có `tests`), M3 (`REMOTE_DENY` và security.md), I1 (thay IP và tên trong repo).
3. **Khi tiện:** L3, L4, L5 (Dependabot, ghim SHA và digest, `npm audit fix`), L6.
4. **Theo phiên `local-stt`:** M5.

Mỗi mục trên là một PR nhỏ riêng, theo quy tắc repo (contract không đổi; M3 cần sửa `docs/security.md`).

## 5. Chưa kiểm được

- Router nhà: có chuyển cổng hay UPnP mở `1883`/`22` ra internet không (cần vào trang quản trị router). Pi không có IPv6 công khai,
  nên chỉ còn IPv4 qua NAT.
- ACL Tailscale dạng văn bản (chỉ thấy bộ lọc gói đã áp dụng, đủ để kết luận "cho phép tất cả").
- Pi 3 (đang tắt): SSH, mosquitto client, `/etc/vega-watch.env`.
- Firmware ESP32: chưa có board; chỉ đọc qua cách CI tạo `secrets.h` giả.
- Không chạy fuzz hay tấn công thật vào MQTT hay API; mọi phép thử là đọc hoặc bắt tay không gửi lệnh.
