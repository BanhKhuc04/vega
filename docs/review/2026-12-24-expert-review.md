# Đánh giá chuyên gia toàn bộ VEGAS (2026-12-24)

| | |
|---|---|
| **Người đánh giá** | Góc nhìn kiến trúc sư AI và nhà thông minh, khoảng 25 năm kinh nghiệm (phiên Claude, theo yêu cầu của chủ) |
| **Phạm vi** | `brain`, `packages/contract`, dashboard, admin, màn mini, `pc-agent`, giọng nói, thị giác, firmware, `infra/pi`, `infra/pc` |
| **Trạng thái repo** | `main` ở `0cdad15` (PR 220), contract v25. PR đang mở: 213 (orb trên PC), 221 (tick màn mini), 222 (báo ổ đầy) |
| **Cách làm** | Đọc code và tài liệu, chạy lại toàn bộ CI trên máy, chạy bench model cục bộ thật, đọc log và SQLite của Pi 4 **chỉ đọc**, mở dashboard và trang quản trị thật. Không sửa code sản phẩm |
| **Văn phong** | Thẳng thắn, không khen cho vui. Mỗi nhận định có bằng chứng (đường dẫn, số đo, lệnh đã chạy). Số liệu riêng tư (IP, tên máy, email) cố ý không ghi vì repo là **public** |

---

## 0. Tóm tắt cho người bận

VEGAS là một dự án **kỹ thuật tốt hơn hẳn mức hobby**: contract MQTT có schema (zod) làm nguồn chuẩn, 1.464 test TypeScript và
141 test Python xanh, CI 5 job, mô hình đe doạ viết rõ ràng, chống prompt injection bằng code chứ không bằng lời nhắc. Nhưng nó đang
gặp đúng cái bẫy kinh điển của dự án nhà thông minh tự làm: **hạ tầng và tính năng chạy nhanh hơn việc dùng thật**.

Năm phát hiện quan trọng nhất:

1. **Luật riêng tư của chủ và code đang nói hai điều khác nhau.** `CLAUDE.md` ghi: dữ liệu của chủ "không lên cloud kể cả khi PC
   tắt". Code (`brain/src/agent.ts`, khoảng dòng 755) và `docs/security.md` §10d làm ngược lại: PC tắt, hoặc model PC lỗi giữa
   lượt, thì lượt riêng tư **chạy lại trên cloud** kèm mục nhớ và lịch sử. Thêm nữa: mọi câu nói được nhận dạng bằng **Groq (cloud)**,
   và bài học M25 gọi cloud (đã thấy trong SQLite: `lessons` → `gwai`).
2. **Model cục bộ đang chạy với prompt bị cắt.** Ollama trên PC có `context_length` **4.096** token. Trong SQLite của Pi, 8 lượt
   `router` gần nhất gửi tới Ollama có `tokens_in` từ **4.014 đến 4.094**, tức là chạm trần; log có
   `HTTP 400 the prompt is longer than the context length`. Bench (17 tool) không thấy lỗi này vì bộ não thật đưa ra 40+ tool.
   Model cũng chỉ nằm một nửa trên GPU (1,87 / 3,75 GB VRAM).
3. **Giọng nói trên PC là điểm yếu nhất về trải nghiệm.** Sau mỗi câu trả lời mic **mở thêm 30 s** (`FOLLOW_UP_S=30` trong `.env`)
   nhưng agent báo trạng thái `idle` (`pc-agent/agent.py`, hàm `handle`, nhánh `follow`). Đó chính là lý do chủ không phân biệt được
   "đang nghe", "sẵn sàng" và "nghỉ". Không có cách dừng VEGAS khi đang nói (chế độ `busy` bỏ qua mic). Log hôm nay: 47 lần nghe thấy
   wake word, 14 lần (30 %) không có câu nào sau đó, 25 lần bắt câu trong cửa sổ 30 s.
4. **Pi 4 là điểm chết duy nhất và đang yếu dần.** Thẻ nhớ đầy **83 %** (còn 2,4 GB, trong đó cache build Docker chiếm 3,6 GB);
   kernel có `cgroup_disable=memory` nên **mọi `mem_limit` trong compose đều vô tác dụng** (`docker info`: "No memory limit support");
   người gác Pi 3 im lặng **10 ngày** nên Pi 4 chết thì không ai báo; backup chạy đều mỗi đêm và có bản ngoài nhà, nhưng **chưa từng
   khôi phục thử** (mục 9a).
5. **Gần như chưa ai dùng VEGAS hằng ngày.** Bảng `commands` có **177 lệnh trong 36 ngày**, 63 trong số đó là đêm nghiệm thu hôm nay;
   0 lời nhắc đang chờ, 1 mục nhớ, thiết bị 0/5 online, không có số đo cảm biến 24 giờ qua. Cùng lúc đó repo có 818 commit, 216 PR,
   25 phiên bản contract và khoảng 600 KB tài liệu. Đây là rủi ro lớn nhất về sản phẩm: xây tiếp tính năng sẽ không sửa được việc
   VEGAS chưa thành thói quen.

Năm việc nên làm tiếp (chi tiết ở mục 10 và 11):

1. **Thời khoá biểu và lịch thi** ("mai học gì", nhắc trước giờ học). AI cục bộ.
2. **Hạn nộp bài và đếm ngược** (nhập bằng giọng, Telegram, hoặc từ Google Classroom). AI cục bộ.
3. **Sổ chi tiêu sinh viên bằng một câu nói** ("trưa nay ăn 35 nghìn"), không cần AI.
4. **Nhận dạng giọng nói ngay trên PC** (faster-whisper hoặc PhoWhisper trên RTX 3050) để giọng của chủ không lên cloud.
5. **Phím tắt và lệnh "dừng"** cho giọng nói, cộng với trạng thái "đang chờ câu tiếp" riêng (cùng làm với PR 213).

Điểm tổng: **5,9 / 10**. Code và test hạng A, vận hành và sản phẩm hạng C–D (mục 8).

---

## 1. Đã chạy những gì

| Việc | Kết quả |
|---|---|
| `npm run lint` | xanh, 9,6 s |
| `npm run check` (tsc mọi workspace) | xanh, 21,8 s |
| `npm test` (vitest) | **85 file, 1.464 test đạt, 1 bỏ qua**, 16,7 s |
| `pc-agent\.venv\Scripts\python -m unittest discover pc-agent` | **141 test OK**, 17,7 s |
| CI GitHub trên `main` | lần chạy cuối (PR 220) xanh cả 5 job (check, e2e, docker, firmware, shell). 30 lần gần nhất: 10 xanh, 3 đỏ (13/12), 17 huỷ do gộp nhiều PR liền nhau |
| `npm run bench -- --local` (50 câu) | tầng khớp chính xác 20/42, thêm tầng theo nghĩa **41/42 (98 %), 0 tool sai**, 9/50 câu cần AI, chậm nhất 22 ms |
| `npm run bench -- --local --cases cases-m24.jsonl` | 0/32 (đúng như thiết kế: câu ghép nhiều ý luôn đi AI), 1 tool sai |
| `npm run bench -- --provider ollama` (qwen3.5:4b, `REASONING_EFFORT=none`, Ollama 0.40.25, PC này) | **42/50 (84 %)**, p50 **3,2 s**, 0 lỗi (lần trước: 82 %, p50 2,9 s, 1 lỗi hết giờ) |
| `--cases cases-m24.jsonl` | **28/32 (88 %)**, p50 2,4 s |
| `--multi --cases cases-m25.jsonl` (việc nhiều bước) | **14/20 (70 %)**, p50 6,0 s; 1 lần làm hành động có điều kiện khi điều kiện chưa thoả |
| Pi 4 (chỉ đọc qua `ssh vega-pi`) | uptime 19 giờ, RAM dùng 1,1/3,8 GB, nhiệt 43,8 °C, `/` 83 %, 5 container healthy, commit `0cdad15` |
| SQLite của bộ não (mở `readOnly`) | thống kê `commands`, `llm_usage`, `stt_usage`, `memory`, `reminders` (mục 3, 6) |
| `pc-agent/agent.log` | thống kê wake word, cửa sổ nghe tiếp (mục 3.4) |
| Dashboard và `/admin.html` thật (trình duyệt trong app) | ảnh chụp và chữ trên trang (mục 6) |
| Quét bí mật trong cây và lịch sử git | không thấy khoá thật nào; chỉ token giả trong test |

---

## 2. Kiến trúc

### 2.1 Bức tranh chung

```
PC Windows (bật vài giờ/ngày)          Pi 4 (24/7, thẻ nhớ)                       Pi 3 (đang tắt 10 ngày)
 pc-agent: wake word, mic, OCR,  ─wss─▶ Mosquitto ◀── brain (Node 22, SQLite)      người gác: Telegram khi Pi 4 im
 điều khiển PC, orb (PR 213)            │          ├─ vega-voice (Piper, STT proxy)  (+ DNS, Zigbee, tai vệ tinh: chưa chạy)
 Ollama 127.0.0.1 + gate Tailscale ◀────┘          ├─ vega-vision (YOLOX, camera)
                                       nginx: dashboard, admin, màn mini (SPI)
ESP32 (chưa có board) ─mqtt 1883 LAN─▶ Mosquitto
Cloud: LLM router "gwai" (deepseek-v4.1-flash), Groq STT, Tavily, Google, GitHub, Telegram
```

### 2.2 Phần chắc

| Phần | Vì sao chắc | Bằng chứng |
|---|---|---|
| Contract | Một nguồn chuẩn bằng zod, có `CONTRACT_VERSION`, `parseMessage` dùng chung cho brain, dashboard, sim; payload strict (thừa khoá là bỏ) | `packages/contract/src/*.ts` (1.049 dòng), `docs/contract.md` |
| Chống lệnh cũ, lệnh giả | Bỏ tin retained và tin lệch `ts` quá 30 s; ACL theo từng user; ESP không gửi được lệnh | `docs/security.md` §1, `infra/pi/mosquitto/acl` |
| Prompt injection | Nội dung ngoài bọc trong `<external>`, có nội dung ngoài thì **không đưa** tool vật lý, lượt có chữ màn hình/PC bị "niêm phong" (không quay lại model) | `brain/src/agent.ts` (`wrapExternal`, `run.sealed`), `brain/tests/security.test.ts` |
| Router không AI | 98 % lệnh thiết bị trong bench làm đúng không cần AI, 0 tool sai, dưới 25 ms | bench `--local` |
| Bảo vệ PC | pc-agent gọi chương trình bằng đường dẫn đầy đủ, không qua shell, có hạn giờ từng probe, fuzz test | `pc-agent/query.py`, `opener.py`, `test_fuzz.py` |
| Gate Ollama | 92 dòng, chỉ stdlib, chỉ cho IP Tailscale của Pi 4 qua, Ollama vẫn ở loopback | `infra/pc/ollama_gate.py`, `test_ollama_gate.py` |
| Ngân sách | Mọi lượt AI ghi token và USD; trần ngày; hôm nay tiêu $0,0016 trên trần $0,05 | bảng `llm_usage`, trang Hôm nay |
| Backup | `age`, mỗi đêm 03:30, có bản ngoài nhà (`offsite: true` trong journal), CI chạy round-trip và test file hỏng | `infra/pi/backup.sh`, `infra/pi/tests/*.sh`, `journalctl -u vega-backup` |

### 2.3 Phần dễ vỡ

| # | Vấn đề | Bằng chứng | Hệ quả |
|---|---|---|---|
| F1 | `agent.ts` 1.608 dòng làm gần hết: chọn AI, chia việc riêng/công khai, vòng tool, Confirm, Focus, PC, nhạc, camera | `wc -l brain/src/*.ts` | Mỗi thay đổi về AI chạm cùng một file; các phiên Claude song song dễ đụng nhau; khó kiểm luật riêng tư bằng mắt |
| F2 | Contract đổi 25 lần trong 36 ngày | `packages/contract/src/version.ts` | Mỗi lần đổi phải triển khai cả Pi lẫn PC cùng lúc; pc-agent cũ hơn thì có nhánh tương thích riêng (`noPcState`) |
| F3 | pc-agent đang chạy **không phải** từ `main`: checkout chính ở `848b5a5` (sau PR 215, trước PR 216–220) cộng 9 file chưa commit của PR 213 | `git status` trong `E:\Home Lab\vega` | Không biết chính xác code nào đang chạy trên PC; một `git pull` sai thứ tự sẽ làm hỏng orb hoặc agent |
| F4 | Gate Ollama chạy từ một **bản sao** ngoài repo (`E:\Home Lab\Ollama\gate`), khởi động bằng shortcut Startup, không có gì tự bật lại khi nó chết | ghi chú `pi4-ollama-gate.md` | Gate chết là AI cục bộ chết im lặng, và (theo F-AI1) lượt riêng tư rơi lên cloud |
| F5 | `mem_limit` trong compose (brain 160 MB, voice 512 MB, vision 384 MB…) **không được áp** | `docker info`: "WARNING: No memory limit support"; `/proc/cmdline` có `cgroup_disable=memory`; `docker inspect … HostConfig.Memory` = 0 | Một container rò RAM có thể kéo OOM cả Pi, kể cả Mosquitto |
| F6 | Dashboard: cảnh Focus chỉ có `minutes`, không có mốc kết thúc | `packages/contract/src/scene.ts` (`focusData`) | Tải lại trang là đồng hồ chạy lại từ 25:00 (đã thấy 2 lần: 24:56 rồi 24:57), kèm chữ mẫu của template "Deep work · VEGAS phase 1 · registry service" (`dashboard/index.html:209`) |
| F7 | Nửa "nhà thông minh" chưa có phần cứng: không ESP, không Zigbee, Pi 3 tắt | trang Hôm nay: thiết bị **0/5**, "Chưa có số đo cảm biến 24 giờ qua" | Các tính năng CO₂, tưới cây, khoá cửa, luật Zigbee, gợi ý theo cảm biến đều chưa có dữ liệu thật |

### 2.4 Điểm chết duy nhất

| Thành phần | Chết thì sao | Ai báo | Đánh giá |
|---|---|---|---|
| Pi 4 (thẻ nhớ 14 GB, đầy 83 %) | Mất toàn bộ: broker, bộ não, giọng, dashboard | Pi 3, nhưng **Pi 3 đã im 10 ngày** | **Nghiêm trọng.** Thẻ nhớ + SQLite + Mosquitto ghi đĩa là công thức hỏng thẻ kinh điển |
| Mosquitto | Mọi thứ ngừng nói chuyện | health.sh trên chính Pi 4 | Chấp nhận được cho nhà một người, nếu có người gác bên ngoài |
| PC | Mất AI cục bộ, giọng nói, điều khiển PC | `pc_state` (Will) | Đúng thiết kế, nhưng xem F-AI1: lượt riêng tư lên cloud |
| Gate Ollama | Như PC tắt, nhưng **không ai biết** | không có | Thêm một dòng vào health hoặc trang Hệ thống |
| Tài khoản Telegram/Groq/gwai | Mất kênh báo hoặc STT | không có | Chấp nhận được |

---

## 3. Chất lượng AI

### 3.1 Chia việc cục bộ và cloud

Thiết kế (brief 0043 §5, `brain/src/ai-split.ts`) cẩn thận hơn đa số dự án thương mại: câu công khai lên cloud **không kèm** trí nhớ
và lịch sử, chỉ có `web_search`, `convert` và tool giả `owner_data` để trả lượt về PC. Chữ màn hình chỉ model PC tóm tắt, không tool.

Nhưng có bốn lỗ, xếp theo mức nặng:

| # | Lỗ | Bằng chứng |
|---|---|---|
| AI1 | PC tắt, hoặc model PC lỗi/hết giờ giữa lượt, thì lượt riêng tư (trò chuyện, nhà, lịch, mail, nhắc việc) **chạy trên cloud kèm mục nhớ thường và lịch sử 6 lượt** | `agent.ts`: `const local = (...) && (await this.localReady()); … config.providers[local ? config.localAi! : cloud!]`; `docs/security.md` §10d dòng "Trò chuyện thường ngày… PC tắt: Cloud như trước". Trái với `CLAUDE.md` |
| AI2 | Do context 4.096 (mục 3.2), lỗi 400 của Ollama **đẩy chính các lượt riêng tư lên cloud** theo đường AI1 | log Pi 04:42: `LLM error: ollama: HTTP 400 … longer than the context length` |
| AI3 | Toàn bộ giọng nói của chủ nhận dạng ở **Groq** | bảng `stt_usage`: 8 lượt, 17 s, `groq`; cả câu bắt được trong cửa sổ 30 s không có wake word |
| AI4 | Bài học M25 từ lời sửa của chủ gọi cloud | `llm_usage`: `lessons-2026-1…` → `gwai`. Brief 0045 (đang làm) đã định chuyển sang model PC: đúng hướng |

**Cần chủ quyết một lần:** hoặc (a) đổi code thành "riêng tư nghiêm ngặt" (PC tắt thì chỉ lệnh cục bộ và câu "Máy tính đang tắt,
em chỉ làm được lệnh trong nhà"), hoặc (b) sửa `CLAUDE.md` cho đúng hành vi hiện tại. Đề xuất: (a) làm mặc định, thêm cài đặt
`PRIVATE_CLOUD_FALLBACK` cho ai muốn tiện hơn. Lý do: quy tắc chủ viết ra là thứ mọi phiên sau đọc và tin; code âm thầm làm khác
là loại nợ nguy hiểm nhất.

### 3.2 Model cục bộ `qwen3.5:4b`

| Đo | Số | Nguồn |
|---|---|---|
| Bench 50 câu | **84 %** (42/50), p50 3,2 s, 0 lỗi | chạy lại hôm nay |
| Bench M24 (câu ghép, đọc nhiều) | **88 %** (28/32), p50 2,4 s | chạy lại hôm nay |
| Context đang chạy | **4.096** token | `GET /api/ps` của Ollama |
| VRAM | 1,87 / 3,75 GB trên GPU, phần còn lại trên CPU | `GET /api/ps` |
| `tokens_in` của lượt `router` thật | 3.991–4.094 (8/8 lượt gần nhất chạm trần) | `llm_usage` |
| Cùng câu "hi" trên cloud | 2.529 token | `llm_usage` |

Kết luận:
- **Điểm bench không đại diện cho máy thật.** Bench dùng `simRegistry()` với 17 tool (khoảng 7,6 KB JSON); bộ não thật thêm lịch,
  mail, nhắc, PC, nhạc, camera, cảnh… nên prompt vượt 4.096. Model thật đang đọc một prompt bị cắt hoặc bị từ chối.
- Các câu trượt lặp lại đúng như lần trước: gọi `list_devices` thay vì làm luôn ("bật quạt", "bật ấm đun nước"), không gọi tool cho
  "chúc ngủ ngon vega" và "hôm nay là thứ mấy", nhầm "ngột" thành nhiệt độ. Ba sửa đã ghi trong brief 0019 §5 vẫn chưa làm.
- Việc nhiều bước (M25) chỉ đạt **70 %**, p50 6,0 s. Đáng lo nhất: "CO2 phòng ngủ bao nhiêu, cao quá thì bật đèn" với CO₂ giả lập
  820 ppm, model vẫn **bật đèn (và bật nhầm đèn phòng khách)**. Đèn là thiết bị `low` nên không qua Confirm. Với model 4B, câu có điều
  kiện ("nếu… thì…") nên để bộ não tự kiểm điều kiện, hoặc buộc Confirm cho mọi hành động mà model quyết định sau một lượt đọc.
- Việc nên làm theo thứ tự: (1) đặt `OLLAMA_CONTEXT_LENGTH=8192` (thử 12288) và `OLLAMA_FLASH_ATTENTION=1`,
  `OLLAMA_KV_CACHE_TYPE=q8_0` để vừa 4 GB VRAM; (2) **chọn tool trước** cho model PC: router không AI đã biết lượt này thuộc nhóm nào
  (nhà, PC, lịch…), chỉ đưa 8–12 tool liên quan; (3) cho bench dùng đúng bộ tool của bộ não thật và đo `tokens_in`; (4) ba sửa prompt
  của 0019; (5) mới tính LoRA.

### 3.3 Router không AI, trí nhớ, bài học, prompt, độ trễ, chi phí

| Mảng | Nhận xét | Bằng chứng |
|---|---|---|
| Router không AI | Tốt nhất dự án: 98 %, 0 sai. Nhưng **câu chào chưa đi đường này**: "xin chào" 6,4 s, "hi" 4,7 s, "chào buổi sáng" 9,1 s, đều qua AI | log Pi, bảng `commands` |
| Độ trễ | Lệnh cục bộ trung bình **245 ms**; lệnh qua AI trung bình **11,4 s**, tối đa **53 s** (14 ngày, n=10) | bảng `commands` theo `path` |
| Chi phí | Không phải vấn đề: $0,0016 hôm nay, trần $0,05/ngày, router cloud là model rẻ | `llm_usage` |
| Trí nhớ | Thiết kế mức riêng tư, bí danh, sổ `memory_sent` rất kỹ. Thực tế có **1 mục** | bảng `memory` |
| Bài học M25 | Đúng ý tưởng, nhưng chạy cloud (AI4) và dữ liệu sửa rất ít | `llm_usage` |
| Prompt | System prompt ngắn (1.158 ký tự), rõ; phần nặng là mô tả tool (khoảng 440 ký tự/tool). Mô tả tool viết cho model lớn, dài với model 4B | `tools.ts`, đo bằng script tạm |
| Câu trả lời lẫn tiếng Anh | "Không có cảm biến nhiệt độ ở **bedroom**": tên phòng nội bộ lọt ra câu tiếng Việt | log Pi, lệnh `VOICE-f2ee…` |

### 3.4 Giọng nói: STT, TTS, wake word, hội thoại

| Mảng | Số đo | Nhận xét |
|---|---|---|
| Wake word | model tự train `hey_vegas_v15.onnx`, ngưỡng 0,9; điểm khi kích hoạt từ 0,71 đến 0,98, trung vị 0,94 (47 lần) | Model ổn khi chủ nói rõ |
| Kích hoạt hụt | 14/47 (30 %) "wake word but no speech", 12 lần "noise?" | Hoặc báo động giả, hoặc chủ chưa kịp nói khi tiếng bíp còn kêu. Cần đo tách hai loại |
| Cửa sổ nghe tiếp | `FOLLOW_UP_S=30`, 25 lần bắt câu không có wake word | Rủi ro riêng tư (AI3) và lệnh rác: "Cái phần mà nói" đã đi tới AI |
| STT | Groq cloud; transcript còn dính wake word: "Hai Vegas.", "Hoi Vegas!", "Nghĩa, phòng ngủ mấy độ?" | Cần gọt "hey/hai/hoi vegas" trước router; nên chuyển STT về PC |
| TTS | Piper trên Pi, `tts_usage` trống (không lần nào lên cloud) | Tốt. Riêng tư đúng luật |
| Theo dõi hội thoại | Lịch sử 6 lượt trong RAM, mất sau 10 phút; lượt có dữ liệu PC riêng tư bị loại khỏi lịch sử | Đúng cho riêng tư, nhưng làm "nó" và "cái đó" hay hỏng sau một câu hỏi về PC |
| Không có "dừng" | Chế độ `busy` không nghe mic; `BYE` chỉ có tác dụng khi là một câu lệnh | Chủ không ngắt được một câu trả lời dài hay sai |

---

## 4. Bảo mật và riêng tư

| Mảng | Đánh giá | Ghi chú |
|---|---|---|
| Gate Ollama | **Tốt.** Ollama ở loopback, gate chỉ cho IP Pi 4, ghi `refused` | Giới hạn: tin theo IP. Bất kỳ tiến trình nào trên Pi 4 (cả container `vision`, `voice`) gọi được Ollama. Thêm ACL Tailscale chỉ cho `vega` vào cổng 11434 của PC (đã ghi là tuỳ chọn trong §10d; nên làm luôn) |
| Tailscale | Tốt | Tailnet còn máy cũ offline 558–580 ngày (NAS, PC cũ): xoá đi, mỗi khoá node cũ là một cửa |
| MQTT ACL | **Tốt**, chi tiết đến từng topic | Cổng 1883 vẫn mở **không mã hoá trên LAN** cho ESP, mà hiện chưa có ESP nào. Đóng (bind vào loopback/Tailscale) tới khi có board. Người dùng `agent` (PC) ghi được `vega/system/command`: PC bị chiếm là có quyền như chủ. Chấp nhận được, nhưng nên ghi rõ |
| `/config.js` chứa mật khẩu user `ui` | Đã giảm rủi ro bằng `Sec-Fetch-Site` và chỉ nghe Tailscale | Mọi thiết bị trong tailnet = chủ. Thêm lý do để dọn tailnet |
| Prompt injection từ web, mail, CI | **Rất tốt**, cưỡng chế bằng code, có test với provider "cả tin" | `security.test.ts` |
| Prompt injection từ màn hình | **Tốt**: tóm tắt không tool, lượt bị niêm phong | Việc "khoanh vùng trên màn hình" đang làm (screen vision) là một **đường ghi mới**: phải giữ nguyên tắc chữ trên màn hình không bao giờ quyết định hành động, chỉ vẽ |
| Bí mật | Không có khoá thật trong cây hay lịch sử git (đã quét) | Log không in câu nói (`heard: N chars`), tốt |
| Repo public | Lộ tên tailnet, IP Tailscale của Pi, tên NAS (`docs/decisions/0010`, `0013`, `ci.yml`, test) | Rủi ro thấp (chỉ trong tailnet mới tới được) nhưng là bản đồ trinh sát miễn phí. Cân nhắc để repo private, hoặc thay bằng giá trị mẫu |
| Telegram | **Tốt**: chỉ chat riêng, `chat.id` và `from.id` phải khớp; lệnh PC, khoá cửa, âm lượng bị `REMOTE_DENY` | Đã thấy trong log: "Đóng zalo" từ Telegram bị từ chối đúng |
| Riêng tư tổng thể | **Chưa nhất quán** | Xem AI1–AI4 |

---

## 5. Độ tin cậy và vận hành

| Mảng | Đánh giá | Bằng chứng |
|---|---|---|
| Test và CI | **A.** 1.464 + 141 test, e2e Playwright, docker smoke test, shellcheck, firmware build, ngân sách kích thước bundle | `.github/workflows/ci.yml`, kết quả chạy hôm nay |
| Nhịp gộp PR | Gộp 6 PR trong 1 phút làm 5 lần CI trên `main` bị huỷ; chỉ lần cuối xanh | `gh run list --branch main` |
| Triển khai | Thủ công: `git pull && sudo setup.sh`, build ảnh **trên Pi** | `infra/pi/setup.sh`; build cache 3,6 GB (2,1 GB thu hồi được) trên thẻ 83 % |
| Backup | Mỗi đêm, có bản ngoài nhà, file 29–34 KB, giữ 6 bản trong `/var/backups/vega` | `journalctl -u vega-backup` |
| Khôi phục | **Chưa từng chạy** (9a: 0/3) | `docs/acceptance.md` |
| Giám sát | `health.sh` mỗi phút trên Pi 4; người gác Pi 3 im 10 ngày; trang admin hiện cảnh báo đỏ đúng | trang Hôm nay |
| `docs/acceptance.md` | **15 mục đạt / 98 mục mở.** Hai mục cùng tên "9c"; 9a đứng sau 9c; mục 0 "Trên PC: git pull" chưa tick (đúng là PC đang không ở `main`) | file |
| Tài liệu khác | `README.md` ghi "Hiện tại (2026-12-07)" và `pc-agent` là "chỗ giữ chỗ cho các mốc sau (M5)" | `README.md` |

---

## 6. Sản phẩm và trải nghiệm

### 6.1 Luồng giọng nói trên PC

Gốc của việc "không biết nó đang nghe hay nghỉ" nằm ở agent chứ không chỉ ở giao diện:

| Trạng thái thật trong `agent.py` | Agent báo ra MQTT | Chủ thấy |
|---|---|---|
| `idle` (chờ wake word) | `idle` | nghỉ |
| `listening` (đang ghi) | `listening` | đang nghe |
| `busy` (STT, hỏi, chờ) | `thinking` | đang nghĩ |
| `busy` (đang nói) | `speaking` | đang nói |
| **`follow` (mic mở 30 s, câu nào cũng thành lệnh)** | **`idle`** | **nghỉ, nhưng thật ra đang nghe** |

Đề xuất cho PR 213 (orb) và pc-agent, không làm lại phần đang làm:
1. Báo `follow` thành trạng thái riêng (ví dụ `ready`), orb có vòng mờ đếm ngược thời gian còn lại.
2. Hạ `FOLLOW_UP_S` về 6–8 s (mặc định của code là 6).
3. **Dừng**: chạm orb, phím tắt toàn cục (ví dụ Ctrl+Alt+Space), hoặc nói "thôi / dừng" trong lúc VEGAS đang nói (chỉ cần nghe
   wake word hoặc một từ khoá trong lúc `speaking`, dùng tai nghe thì không cần khử vọng). Dừng nghĩa là: cắt tiếng, huỷ lượt AI
   đang chờ, về `idle`.
4. Tiếng bíp khác nhau cho "bắt đầu nghe" và "hết nghe".
5. Gọt wake word khỏi transcript, và trả lời câu chào bằng router không AI.

### 6.2 Dashboard và trang quản trị

- Màn chính đẹp, đúng chất FUI, nhẹ (ngân sách 300 KB). Lỗi thấy ngay: cảnh Focus khởi động lại khi tải trang và hiện chữ mẫu của
  template (F6). Trang có cả chữ Anh lẫn Việt.
- Trang quản trị trên điện thoại rõ ràng, có cảnh báo đỏ về người gác Pi 3. Hai điểm sai về thông tin: ô **"Bạn: ở nhà · phone ·
  1 tháng trước"** (vị trí cũ 1 tháng mà vẫn nói "ở nhà": nên ghi "không rõ"), cảnh báo đỏ bằng tiếng Anh giữa trang tiếng Việt.

### 6.3 Màn mini

Đã nghiệm thu trang Máy tính (PR 221 đang mở để tick). Màn đọc `pc_summary` không có tên app, đúng riêng tư. Không có gì đáng lo.

### 6.4 Vấn đề sản phẩm thật sự

177 lệnh trong 36 ngày, chủ yếu vào các đêm thử. Theo nguồn: 47 từ màn chính, 36 giọng nói, 11 màn mini, 6 Telegram, 5 trang
quản trị (30 ngày). Không có lời nhắc nào đang chờ, danh sách gần như trống. Nghĩa là **chưa có vòng lặp hằng ngày** nào kéo chủ quay
lại. Các tính năng hiện có hướng về nhà (cảm biến, cửa, cây, điều hoà) nhưng phần cứng chưa có; phần thật sự dùng được là PC và
thông tin. Vì vậy mục 10 ưu tiên những việc **một sinh viên dùng mỗi ngày trên PC và điện thoại**.

---

## 7. Nhận xét thiết kế của việc đang làm

| Việc | Nhận xét |
|---|---|
| PR 213, orb và trạng thái giọng | Hướng đúng. Phải đi cùng sửa ở `agent.py` (mục 6.1), nếu không orb sẽ vẽ "nghỉ" lúc mic đang mở. PR này mở đã lâu và đang chạy thật từ file chưa commit (F3): gộp hoặc tách nhỏ sớm |
| Screen vision (đọc, tóm tắt, khoanh vùng) | Giữ đúng ba luật hiện có: chữ màn hình chỉ tới model PC, lượt niêm phong, không tool vật lý. Khoanh vùng là lớp vẽ chỉ đọc; không bao giờ "bấm hộ" theo chữ trên màn. OCR hiện chỉ có gói en-US nên tiếng Việt mất dấu: cài gói `vi-VN` trước khi đánh giá chất lượng. qwen3.5:4b có khả năng `vision`: có thể bỏ OCR cho câu hỏi về ảnh, nhưng tốn context (mục 3.2) |
| Brief 0045 (trí nhớ tự học, ví dụ sửa, gợi ý đúng lúc) | Đúng luật riêng tư (chỉ model PC). Ba lưu ý: (1) few-shot và mục `auto` **thêm token** vào prompt đã chạm 4.096: phải sửa context trước, nếu không sẽ làm model tệ hơn; (2) gợi ý CO₂ chưa có cảm biến thật nào (thiết bị 0/5); (3) với khoảng 2 lệnh thật mỗi ngày, ngưỡng 200 ví dụ cho LoRA sẽ không tới trong năm nay. Router dùng ví dụ sửa (B2) là phần giá trị nhất, rẻ nhất: làm trước |
| PR 222, báo ổ đầy qua khởi động lại | Đúng và nhỏ. Gộp được |

---

## 8. Bảng điểm

| Mảng | Điểm /10 | Hạng | Lý do ngắn |
|---|---|---|---|
| Kiến trúc tổng thể | 7,0 | B | Contract và ranh giới tốt; `agent.ts` quá to, Pi 4 là điểm chết |
| Chất lượng code và test | 8,5 | A− | 1.605 test xanh, CI 5 job, lint, ngân sách bundle |
| Router không AI | 9,0 | A | 98 %, 0 sai, dưới 25 ms |
| AI cục bộ và chia việc | 5,0 | C | Thiết kế kỹ nhưng context 4.096, bench không đại diện, lượt AI 11 s |
| Giọng nói | 4,5 | D+ | STT cloud, mic mở 30 s báo `idle`, không có "dừng", 30 % kích hoạt hụt |
| Bảo mật | 7,5 | B+ | Mô hình đe doạ tốt, injection cưỡng chế bằng code; còn 1883 trên LAN, tailnet cũ, repo public lộ tên |
| Riêng tư | 5,0 | C | Luật viết ra và code khác nhau (AI1–AI4) |
| Độ tin cậy, vận hành | 5,0 | C | Backup tốt nhưng chưa khôi phục thử; người gác tắt; thẻ nhớ 83 %; giới hạn RAM vô tác dụng; PC chạy code lệch `main` |
| Tài liệu và nghiệm thu | 6,0 | C+ | Rất nhiều và kỹ, nhưng 15/113 mục đạt, README cũ, mục trùng tên |
| Sản phẩm và UX | 4,0 | D | Dùng thật rất ít, phần cứng nhà chưa có, lỗi hiển thị nhỏ nhưng làm mất tin |
| **Tổng (trung bình có trọng số: riêng tư, vận hành, sản phẩm nặng gấp đôi)** | **5,9** | **C+** | |

---

## 9. Mười rủi ro lớn nhất

| # | Rủi ro | Khả năng | Tác động | Sửa |
|---|---|---|---|---|
| 1 | Dữ liệu riêng tư lên cloud trái luật của chủ (AI1–AI4) | Đang xảy ra | Cao | Chế độ riêng tư nghiêm ngặt mặc định; STT trên PC; M25 sang model PC |
| 2 | Model PC đọc prompt bị cắt (context 4.096), lỗi 400 đẩy lượt lên cloud | Đang xảy ra | Cao | `OLLAMA_CONTEXT_LENGTH=8192`, chọn tool trước, bench với bộ tool thật |
| 3 | Pi 4 chết không ai biết: thẻ nhớ 83 %, người gác tắt 10 ngày, không giới hạn RAM | Trung bình | Rất cao | SSD USB, bật cgroup memory, người gác ngoài nhà (Pi 3 hoặc heartbeat ra một dịch vụ "dead man's switch") |
| 4 | Backup không khôi phục được (chưa diễn tập) | Thấp–trung bình | Rất cao | Chạy 9a trong 2 tuần tới, ghi thời gian thật |
| 5 | Mic mở 30 s mà báo "nghỉ", không dừng được | Đang xảy ra | Trung bình (riêng tư + mất tin) | Mục 6.1 |
| 6 | Lệch triển khai: PC chạy `848b5a5` + file chưa commit, gate là bản sao | Đang xảy ra | Trung bình | Gộp/đóng 213, 221, 222; pc-agent và gate chạy từ checkout sạch của `main`; health ghi commit PC |
| 7 | VEGAS không thành thói quen (177 lệnh/36 ngày) | Đang xảy ra | Cao về giá trị | Mục 10: việc hằng ngày của sinh viên, đo số lệnh thật mỗi tuần |
| 8 | Độ phức tạp tăng nhanh hơn khả năng một người giữ (25 contract, `agent.ts` 1.608 dòng, nhiều phiên AI song song) | Trung bình | Trung bình | Đóng băng contract 4 tuần; tách `agent.ts` theo ranh giới riêng tư (chọn AI / vòng tool / hành động) |
| 9 | 1883 không mã hoá trên LAN, `ui` trong `/config.js`, tailnet còn node cũ | Thấp | Trung bình | Đóng 1883 tới khi có ESP; dọn tailnet; ACL Tailscale cho 11434 |
| 10 | Độ trễ lượt AI 11 s trung bình, 53 s tối đa | Đang xảy ra | Trung bình | Câu chào không qua AI; context đủ; model nằm hết trên GPU; trả lời từng phần (stream) |

---

## 10. 20 tính năng mới cho một sinh viên Việt Nam

Không lặp lại việc đang làm (orb, screen vision, trí nhớ và gợi ý của 0045, báo ổ đầy). "Cục bộ" = model PC qua gate hoặc không AI.
Công sức: S (≤ 2 ngày), M (≤ 1 tuần), L (> 1 tuần).

| # | Tính năng | Giá trị hằng ngày | Công sức | AI | Phụ thuộc |
|---|---|---|---|---|---|
| 1 | **Thời khoá biểu và lịch thi**: nhập từ Excel/ảnh chụp TKB/Google Calendar; "mai học gì", "thứ 5 có thi không", nhắc trước 30 phút, đổi phòng | Rất cao | M | Cục bộ (đọc ảnh bằng khả năng vision của qwen3.5 hoặc OCR vi-VN) | Lịch Google (đã có), gói OCR vi-VN |
| 2 | **Hạn nộp bài**: "bài tập mạng máy tính nộp thứ 6", đếm ngược trên màn mini, nhắc 3 ngày/1 ngày/3 giờ; tuỳ chọn đọc Google Classroom | Rất cao | M | Cục bộ (router không AI cho mẫu câu, model PC cho câu tự do) | Nhắc việc (đã có), Google OAuth nếu đọc Classroom |
| 3 | **Sổ chi tiêu bằng một câu**: "trưa ăn 35 nghìn", "đổ xăng 50k"; tổng ngày/tuần/tháng, trần tháng, "tháng này còn bao nhiêu" | Rất cao | S–M | Không AI (bắt số tiền và "k/nghìn/củ"), model PC cho phân loại khó | SQLite, Telegram |
| 4 | **Nhắc tiền trọ, điện, nước, mạng, học phí** hằng tháng, kèm số tiền tháng trước | Cao | S | Không AI | Nhắc việc |
| 5 | **Lịch âm, ngày lễ, sinh nhật bạn bè, giỗ**: "mùng 1 là ngày nào", nhắc mua quà trước 3 ngày, đếm ngược Tết | Cao | S | Không AI | Bảng âm lịch tĩnh |
| 6 | **Báo mưa trước giờ đi học**: dựa vào TKB, 30 phút trước giờ đi "7 giờ mưa, nhớ áo mưa" | Cao | S | Cloud (thời tiết công khai) | #1, thời tiết (đã có) |
| 7 | **Thống kê học tập theo môn**: Focus + nhật ký PC → "tuần này học 11 giờ, Toán 4 giờ"; báo cáo Chủ nhật | Cao | M | Không AI (câu tự dựng) | Focus và nhật ký PC (đã có) |
| 8 | **Tổng kết tuần Chủ nhật 20:00**: giờ học, chi tiêu, hạn nộp tuần tới, lịch thi; đọc bằng Piper, gửi Telegram | Cao | S | Cục bộ | #2, #3, #7 |
| 9 | **Dịch nhanh bằng phím tắt trên PC**: bôi đen chữ, Ctrl+Alt+D, thẻ nhỏ cạnh orb có nghĩa Anh–Việt | Cao | S–M | Cục bộ (chữ bôi đen có thể riêng tư) | PR 213 (orb/thẻ), pc-agent |
| 10 | **Gửi ảnh bài tập qua Telegram, VEGAS giải thích từng bước** (Toán, Lý, lập trình) | Cao | M | Cục bộ (vision của qwen3.5), cloud chỉ khi chủ nói "hỏi kỹ" | Telegram, context lớn hơn |
| 11 | **Hộp thu nhanh**: voice note, ảnh, link gửi Telegram → vào danh sách, ghi chú, hoặc hạn nộp | Trung bình–cao | M | Cục bộ | Telegram, danh sách (đã có) |
| 12 | **Thẻ ôn tập lặp lại ngắt quãng** (từ vựng IELTS, định nghĩa môn học): 10 thẻ mỗi sáng trên màn mini hoặc hỏi đáp bằng giọng | Cao | M | Cục bộ (tạo thẻ từ ghi chú), chấm điểm không AI | SQLite |
| 13 | **Hỏi tài liệu học trên PC** (PDF, slide trong một thư mục): "slide tuần 5 nói gì về TCP" | Rất cao | L | Cục bộ (embedding `nomic-embed-text` qua Ollama, chỉ mục trên ổ E) | Context lớn hơn, pc-agent đọc file |
| 14 | **Ghi âm buổi học → bản chép và tóm tắt** | Cao | L | Cục bộ (faster-whisper trên RTX 3050) | STT cục bộ (mục 11) |
| 15 | **Luyện nói tiếng Anh** (IELTS Speaking part 1–3): hỏi, nghe, nhận xét ngữ pháp và từ | Trung bình–cao | M | Cục bộ mặc định; cloud chỉ khi chủ bật (giọng là dữ liệu riêng) | STT cục bộ, TTS tiếng Anh của Piper |
| 16 | **Tìm file bằng giọng**: "file báo cáo môn mạng tuần trước đâu", mở thư mục chứa | Cao | M | Cục bộ (Windows Search index) | pc-agent |
| 17 | **Điều khiển nhạc và video**: "dừng", "bài tiếp", "tua 10 giây" bằng phím media | Trung bình | S | Không AI | pc-agent |
| 18 | **Chăm pin laptop**: báo rút sạc ở 80 %, cắm lại ở 20 %, sức khoẻ pin hằng tháng | Trung bình | S | Không AI | pc-agent đã đọc `battery_pct` |
| 19 | **Săn vé xe/tàu Tết** (Tết Đinh Mùi 2027 rơi vào đầu tháng 2): nhắc ngày mở bán, theo dõi một trang giá | Theo mùa, cao | M | Cloud (công khai) | Tìm web (đã có) |
| 20 | **Báo cáo giấc ngủ**: giờ khoá/tắt PC cuối cùng và giờ mở đầu tiên → "tuần này ngủ trung bình 6 giờ 10" | Trung bình | S | Không AI | `pc_state`, nhật ký PC |

Vì sao năm việc đầu: #1, #2, #3 tạo **lý do mở VEGAS mỗi ngày**, chạy được ngay không cần ESP hay Pi 3, gần như không cần AI nên
nhanh và riêng tư. STT cục bộ và "dừng" (mục 11) là điều kiện để giọng nói được dùng thật.

---

## 11. Lộ trình

### Giai đoạn 1: 2 tuần tới (đến khoảng 2027-01-07) — "đúng luật, đứng vững, dùng được"

| Việc | Vì sao | Công sức |
|---|---|---|
| Chủ quyết luật riêng tư khi PC tắt; code và `CLAUDE.md`/`security.md` khớp nhau; M25 sang model PC | Rủi ro 1 | S–M |
| `OLLAMA_CONTEXT_LENGTH=8192`, flash attention, KV q8; đo lại `tokens_in` thật; bench dùng bộ tool thật | Rủi ro 2 | S |
| Ba sửa prompt của 0019 (không `list_devices` trước, "ngột" = CO₂, giới hạn câu trả lời không tool) | Bench < 85 % | S |
| pc-agent: trạng thái `ready` riêng, `FOLLOW_UP_S` 8 s, lệnh dừng và phím tắt, gọt wake word, câu chào không qua AI | Rủi ro 5, 10 | M |
| Pi 4: bỏ `cgroup_disable=memory` (thêm `cgroup_enable=memory`), `docker builder prune`, mua SSD USB và chuyển `/var/lib/docker` + dữ liệu | Rủi ro 3 | S + mua đồ |
| Người gác: bật lại Pi 3, hoặc heartbeat mỗi 5 phút ra một dịch vụ dead man's switch (chỉ gửi "còn sống") | Rủi ro 3 | S |
| Diễn tập khôi phục 9a | Rủi ro 4 | S (một buổi tối) |
| Gộp hoặc đóng PR 213, 221, 222; PC chạy từ `main` sạch; gate chạy từ repo; trang Hệ thống hiện commit của PC và trạng thái gate | Rủi ro 6 | S |
| Sửa nhỏ làm mất tin: Focus có `ends_at`, bỏ chữ mẫu template; "ở nhà" thành "không rõ" khi vị trí quá 1 ngày; tên phòng tiếng Việt trong câu trả lời; cảnh báo admin bằng tiếng Việt | UX | S |
| Đóng cổng 1883 trên LAN, dọn tailnet, ACL Tailscale cho 11434 | Rủi ro 9 | S |
| Tính năng #3 (chi tiêu) và #4 (hoá đơn) | Bắt đầu thói quen | S–M |

### Giai đoạn 2: 1–2 tháng — "trợ lý của sinh viên"

- STT cục bộ trên PC (faster-whisper `large-v3-turbo` int8 hoặc PhoWhisper, GPU), Groq chỉ khi chủ cho phép.
- Chọn tool trước cho model PC; tách `agent.ts` thành `ai-route` (chọn provider, luật riêng tư, có test bảng), `tool-loop`, `actions`.
- Tính năng #1, #2, #5, #6, #7, #8, #9, #17, #18, #20.
- Đóng băng contract 4 tuần (chỉ sửa lỗi), gom thay đổi vào một lần tăng.
- Đo mỗi tuần: số lệnh thật (bỏ ngày nghiệm thu), tỉ lệ lệnh cục bộ, độ trễ p50/p95 lượt AI, tỉ lệ lượt riêng tư lên cloud (mục tiêu 0).
- Dọn `docs/acceptance.md`: tách "đang có phần cứng" và "chờ phần cứng", sửa tên mục trùng; cập nhật `README.md`.

### Giai đoạn 3: sau đó — "nhà thật và AI riêng"

- Tính năng #10–#16, #19.
- Khi có ESP32: chỉ nạp bằng `firmware/flash-ota.sh`; khi có cảm biến thật thì mới bật gợi ý CO₂ của 0045.
- Pi 3: DNS, Zigbee, tai vệ tinh, theo thứ tự trong `docs/acceptance.md`.
- LoRA cho `qwen3.5:4b` chỉ khi có ≥ 200 ví dụ sửa thật và bench với bộ tool thật cho thấy cần.
- Cân nhắc model PC lớn hơn hoặc một mini-PC có GPU luôn bật nếu muốn "riêng tư nghiêm ngặt" mà vẫn có AI khi laptop tắt.

---

## Phụ lục A. Số đo thô

**Bench cục bộ không AI (`npm run bench -- --local`, 50 câu):**

| tầng | đúng không cần AI | tool sai | sang AI | chậm nhất |
|---|---|---|---|---|
| khớp chính xác (`local.ts`) | 20/42 (48 %) | 0 | 30 | 22,1 ms |
| khớp chính xác + theo nghĩa (`intent.ts`) | 41/42 (98 %) | 0 | 9 | 10,4 ms |

**Bench Ollama (qwen3.5:4b, PC này, 2026-12-24 trưa):**

| bộ câu | đúng | p50 | lỗi |
|---|---|---|---|
| `cases.jsonl` (50) | 42/50 (84 %) | 3.217 ms | 0 |
| `cases-m24.jsonl` (32) | 28/32 (88 %) | 2.392 ms | 0 |
| `cases-m25.jsonl` (20, nhiều lượt) | 14/20 (70 %) | 6.022 ms | 0 |

Câu trượt ở bộ 50: "bật ấm đun nước" → `list_devices`; "tắt tất cả thiết bị" → không tool; "không khí trong phòng có ngột ngạt
không" → CO₂ + độ ẩm; "hôm nay phòng ngủ có lạnh không" → lịch sử thay vì đọc ngay; "chúc ngủ ngon vega" → không tool; "hôm nay là
thứ mấy" → không tool; "bật quạt" → `list_devices`; "phòng ngủ có ngột không" → nhiệt độ.

Câu trượt ở bộ M24: "có ai ở nhà không và đèn nào đang bật" (gọi thêm `list_devices`), "cả tuần nay cửa có bị khoá tạm lần nào
không" (không tool), "có thiết bị nào mất kết nối không và từ lúc nào" và "tôi quên tắt đèn nào không" (`list_devices` thay vì
`home_state`).

**SQLite của Pi 4 (14 ngày):**

| `path` | số lệnh | trung bình | tối đa |
|---|---|---|---|
| local | 38 | 245 ms | 5.079 ms |
| confirm | 10 | 15 ms | 52 ms |
| llm | 10 | 11.360 ms | 53.192 ms |
| cancelled | 7 | 2 ms | 4 ms |
| confirmed | 6 | 431 ms | 1.840 ms |

| provider | task | lượt | `tokens_in` TB | tối đa | USD |
|---|---|---|---|---|---|
| ollama | router | 8 | 4.049 | 4.094 | 0 |
| gwai | research | 2 | 2.232 | 4.340 | 0,0022 |
| gwai | lessons | 1 | 396 | 396 | 0,0004 |
| gwai | router | 1 | 2.529 | 2.529 | 0,0008 |
| ollama | chat | 1 | 441 | 441 | 0 |

**Pi 4:** `/dev/mmcblk0p2` 14 GB, dùng 11 GB (83 %); Docker: ảnh 1,5 GB, build cache 3,6 GB (2,1 GB thu hồi được); RAM 1,1/3,8 GB;
timer `vega-health` mỗi phút, `vega-backup` 03:30, `vega-prune` Chủ nhật; `vega-ops` active.

**pc-agent (log hôm nay, từ 11:37):** 47 lần wake word (điểm 0,71–0,98, trung vị 0,94), 14 lần không có câu, 12 lần coi là tiếng
ồn, 25 lần bắt câu trong cửa sổ nghe tiếp, 34 lần có chữ gửi đi, 1 lần STT không ra chữ.

## Phụ lục B. Lệnh đã chạy

```
npm run lint; npm run check; npm test
pc-agent\.venv\Scripts\python -m unittest discover pc-agent
npm run bench -- --local [--cases brain/bench/cases-m24.jsonl]
LLM_OLLAMA_MODEL=qwen3.5:4b LLM_OLLAMA_PRICE_IN=0 LLM_OLLAMA_PRICE_OUT=0 LLM_OLLAMA_REASONING_EFFORT=none LLM_TIMEOUT_MS=30000 \
  npm run bench -- --provider ollama --verbose [--cases brain/bench/cases-m24.jsonl | --multi --cases brain/bench/cases-m25.jsonl]
curl http://127.0.0.1:11434/api/ps
ssh vega-pi 'uptime; free -m; df -h /; docker ps; docker info; cat /proc/cmdline; journalctl -u vega-backup; docker logs vega-vega-brain-1'
ssh vega-pi 'docker exec vega-vega-brain-1 node -e "…new DatabaseSync(\"/data/brain.db\",{readOnly:true})…"'
gh pr list; gh run list --branch main
```
