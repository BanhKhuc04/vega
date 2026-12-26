# Decision Brief 0043: máy tính, vòng C (câu lệnh gộp, ổ đĩa, tập trung, nhật ký; contract v25)

| | |
|---|---|
| **Ngày** | 2026-12-23 |
| **Trạng thái** | Phía Pi 4 xong trên nhánh (contract v25, bộ não, ACL, trang quản trị); pc-agent không đổi (dùng `pc_query`, `pc_close`, `pc_volume`, `pc_power` sẵn có của v24) |
| **Dựa trên** | 0041 (`pc_state`, `space`, `pc_close`, `pc_volume`), 0040 (`pcPrivate`, `window`), 0034 (trang quản trị: cài đặt, file cấu hình), 0032 (điều hoà IR), G8 (Focus giữ thông báo) |
| **Nhánh** | `claude/pc-control-pi4-71978b` |

## 1. Vấn đề

Chủ muốn một câu làm nhiều việc ("tôi đi ngủ": khoá PC, tắt tiếng, tắt điều hoà, cảnh ngủ), được nhắc khi ổ PC sắp đầy, được
nhắc nhẹ khi sa vào YouTube lúc đang tập trung, và biết hôm nay đã dùng máy tính vào việc gì. Màn mini mới cần biết PC online,
ổ đầy nhất và Focus mà không đọc được gì riêng tư.

## 2. Cách làm

| # | Quyết định |
|---|---|
| C1 | **Contract v25: `vega/system/pc_summary`** (retained, chỉ bộ não ghi): `{v, ts, online, host?, disk?: {drive, freeGb, usedPct}, focus?}`, `.strict()`. Không bao giờ có tiêu đề cửa sổ hay tên app: tin retained nằm trên đĩa của broker và tới mọi màn nối sau. User `ui` (dashboard, màn mini) đọc được; `agent` không. Bộ não gửi lại khi kết nối lại broker, và mỗi khi có gì đổi (`brain/src/pcwatch.ts`). Snapshot của dashboard có thêm `pc` |
| C2 | **Màn mini không cần lệnh mới**: khoá máy từ màn mini là gửi lệnh chữ như mọi màn ("khoá máy tính" lên `vega/system/command`); bộ não hiện thẻ Confirm trên màn, chạm Confirm hay nói "có" mới gửi `pc_power` |
| C3 | **Câu lệnh gộp** (mục 1) nằm trong `infra/pi/pc.yaml` (`PC_FILE`), sửa ở trang quản trị › Cấu hình › Máy tính như cảnh và luật (lịch sử 20 bản, khôi phục, bản của repo là gốc). Không có file thì dùng mặc định giống file của repo. Bước: `pc: lock\|sleep\|shutdown`, `volume: 0-100`, `mute`, `close`, `open`, `ac: on\|off`, `scene`. Hai câu mặc định, Việt lẫn Anh, không cần AI: "tôi đi ngủ"/"good night" (khoá PC, tắt tiếng, tắt điều hoà, cảnh ngủ) và "làm việc thôi"/"work mode" (mở VS Code, âm lượng 30, cảnh tập trung). Câu lệnh gộp được hiểu trước cảnh ("good night" vốn là câu của cảnh ngủ; "đi ngủ" một mình vẫn là cảnh ngủ) |
| C4 | Một **thẻ Confirm chung** liệt kê đủ các bước. Sau "có", từng bước chạy dù bước trước hỏng (PC tắt, mạch IR mất kết nối, lỗi ném ra); câu trả lời nêu các bước đã làm và các bước hỏng kèm lý do. Có bước `ac` thì cảnh ngủ không đặt điều hoà 26 °C trước (không gửi hai lệnh IR ngược nhau). Telegram bị chặn khi câu lệnh gộp có bước `pc` hay `close` (`remoteDenied`) |
| C5 | **Ổ đĩa** (mục 3): khi PC online, `disks` mỗi 30 phút (ngay lần đầu thấy PC online). Ổ cố định dùng quá `DISK_ALERT_PCT` (mặc định 90, Cài đặt) thì báo một lần mỗi ngày cho mỗi ổ qua `notify` (giữ lại trong Focus, gửi điện thoại), kèm "nói 'thư mục nào nặng nhất' để xem". Chỉ gợi ý, không xoá gì. `pc_summary.disk` là ổ đầy nhất |
| C6 | **Tập trung** (mục 2): mặc định tắt. Bật bằng Focus sẵn có ("bật chế độ tập trung", "tập trung 45 phút") hoặc luôn bật bằng cài đặt `PC_FOCUS`. Khi bật và PC online: `window` mỗi 60 giây, so tên app và tiêu đề với `distractions` của `pc.yaml` (mặc định youtube, facebook, tiktok) **trong RAM rồi bỏ**. Cùng một thứ xao nhãng quá `distraction_min` (20) phút liền thì nói một câu (một lần cho mỗi đợt): Piper đọc (câu được ghi vào `privateSaid`), hiện trên mọi màn kể cả lúc Focus (không qua `notify`, không gửi điện thoại), hỏi có đóng không; đóng là thẻ Confirm `pc_close` dài như mọi thẻ (`CONFIRM_TTL_S`, 30 s), câu nói và thẻ ghi rõ đóng cả trình duyệt hay chương trình, mọi tab (review vòng C, C3). Thẻ (scene retained) không ghi tên trang hay app, chỉ câu nói mới ghi |
| C7 | **Nhật ký** (mục 4): mặc định tắt, bật bằng `PC_JOURNAL`. Cùng mẫu 60 giây: một phút cho tên thân thiện của app (`friendlyApp`: `Code.exe` → "VS Code"), bảng SQLite `pc_journal (day, app, minutes, first, last)`, **không có tiêu đề**. Giữ 7 ngày (hôm nay và 6 ngày trước). "Hôm nay tôi làm gì"/"what did I do today" trả lời ngay trên Pi bằng câu tự dựng (tổng giờ, từ mấy giờ tới mấy giờ, 3 app nhiều nhất). `pc_journal` thuộc `pcPrivate`: `(riêng tư)` trong SQLite và log, không retained, chỉ Piper đọc, Telegram bị chặn, không có tool cho AI. "Xoá nhật ký" qua thẻ Confirm; nút "Xoá hết nhật ký" ở mục Hệ thống (ghi audit). Xoá thì ghi đè (`secure_delete`) và làm rỗng WAL; bản sao lưu cũ vẫn còn nhật ký tới khi hết vòng giữ (review vòng C, C4) |

## 3. Việc

| # | Việc | Commit |
|---|---|---|
| T1 | Contract v25, ACL `ui`, bộ não gửi `pc_summary` | 3fcbf3b |
| T2 | Câu lệnh gộp, `pc.yaml`, trang Cấu hình › Máy tính | cb24b36 |
| T3 | Ổ đĩa mỗi 30 phút, `DISK_ALERT_PCT` | 36cf855 |
| T4 | Tập trung: `window` mỗi 60 giây, nhắc nhẹ, `PC_FOCUS` | 6c015af |
| T5 | Nhật ký, `PC_JOURNAL`, xoá bằng lời và bằng nút | 9d0d966 |

## 4. Giới hạn đã biết

- "Đóng" lúc tập trung đóng cả chương trình (cả trình duyệt), không riêng tab YouTube: `pc_close` đóng theo tên chương trình.
- Mốc "đã báo ổ đầy hôm nay" và đợt xao nhãng chỉ nằm trong RAM: khởi động lại bộ não có thể báo ổ đầy thêm một lần trong ngày.
- Mẫu cửa sổ 60 giây: nhật ký tính theo phút, một app ở trước dưới một phút có thể không được tính.
- Ollama bỏ model khỏi bộ nhớ sau 5 phút không dùng (`keep_alive` mặc định): câu đầu sau lúc đó vẫn chậm; bộ não chỉ làm ấm khi PC vừa bật.
- **AI trên PC có lúc đọc chậm gấp 7 lần** (26/12, 00:03–00:17 và 19:19–19:21: 100–150 từ/giây thay vì 500–1.200, cùng một lần nạp, viết vẫn nhanh như
  thường). Trong 2.795 lần đọc dài của nhật ký Ollama, ngoài hai đợt đó chỉ có 8 lần dưới 250. Nguyên nhân gốc **chưa tìm ra**. Đã loại: card đầy tự nó không gây ra
  (chiếm thêm 1–2 GB, đẩy hết model ra RAM rồi hỏi lại, thêm một Whisper thứ hai: vẫn đọc 800–1.000, chỉ xuống 470 khi chương trình kia đang chạy). Dấu hiệu còn lại:
  phần chậm tăng theo số từ, đợt đầu đến sau khi pc-agent khởi động lại lúc model đang nằm trên card. Cách xử: bộ não đo tốc độ đọc ở mỗi câu
  trả lời của Ollama; dưới 250 từ/giây thì sau khi trả lời xong nó cho model ra khỏi card rồi nạp lại (~13 giây), tối đa 10 phút một lần, không làm lúc chơi game, và ghi một dòng log.
- Trang quản trị hiện "contract v24 (Pi v25)" màu vàng cho pc-agent v24, dù v25 không đổi gì phía PC.

## 5. Chia việc giữa các AI (luật của chủ)

Việc công khai (tin tức, `web_search`, `research`, kiến thức chung không có dữ liệu của chủ) cho AI trên cloud (`gwai`); mọi việc
khác (trò chuyện, nhà, máy tính, trí nhớ, lịch, nhật ký) ưu tiên AI trên PC (`LLM_LOCAL`, Ollama qua Tailscale, M15).

| # | Quyết định |
|---|---|
| S1 | `isPublicQuestion` (`brain/src/ai-split.ts`): câu có từ của câu hỏi chung ("là gì", "tin tức", "giải thích", "what is", "who was"…) và không có từ nào chỉ chủ, nhà, thiết bị, phòng, lịch, nhật ký, máy tính, trí nhớ. Đoán nhầm về phía riêng tư: câu nghi ngờ thì ở nhà. Có nội dung ngoài, hay chạm từ riêng tư của M9, thì không công khai |
| S2 | PC sẵn sàng (`pc_state` không nói tắt + `/v1/models` trả lời, nhớ 60 s): model PC chọn tool và viết mọi câu không công khai; cloud không được hỏi. Câu công khai cho cloud, không kèm mục nhớ hay lịch sử hội thoại. Trước đây cloud luôn chọn tool và PC chỉ viết câu trả lời |
| S3 | PC tắt (`pc_state` `online: false`): không thử Ollama, không chậm. Chưa từng có `pc_state` (pc-agent cũ hơn v24): thử `/v1/models` như M15. Câu thường ngày lên cloud như trước M15: câu lệnh, lịch sử ngắn, kết quả tool, mục nhớ thường. **Không bao giờ** lên cloud: mục nhớ riêng tư, dữ liệu `pcPrivate` (PC tắt thì không có, "Máy tính đang tắt…"), nhật ký (câu tự dựng), tóm tắt màn hình (trừ khi chủ bật `PC_SCREEN_CLOUD`) |
| S3b | **Lượt công khai trên cloud chỉ có tool công khai** (`web_search`, `convert`) và một tool giả `owner_data`. Cloud gọi `owner_data` (hay một tool khác) thì không chạy gì: lượt đó hỏi lại như câu riêng, trên AI của PC hoặc như khi PC tắt. Câu có lệnh (mở, bật, tắt, open, play) hay họp, việc, lịch, màn hình, ổ đĩa, meeting, screen… không bao giờ là công khai (review vòng C, C2) |
| S4 | Model PC lỗi giữa chừng: lượt đó chạy lại trên cloud, PC coi như tắt tới lần thử sau (như M15). Hết ngân sách hay mất internet: PC làm cả việc công khai |

| S5 | **Thời gian chờ:** một lần gọi model PC chờ tối đa **30 s** (`LLM_LOCAL_TIMEOUT_MS`, mặc định 30000), cloud vẫn 20 s (`LLM_TIMEOUT_MS`). Đo trên PC của chủ (Ollama 0.40.25, `qwen3.5:4b`, nửa CPU nửa RTX 3050 4 GB): một câu tiếng Việt ngắn ~10 s khi model đã nạp; một câu cần tool là hai lần gọi (chọn tool, viết câu). Thử qua bộ não trên PC (2026-12-23, `reasoning_effort: none`, model đã nạp): "với cái nóng thế này mình có nên mặc áo khoác không" 5,3 s (đúng `get_sensor`, hai lần gọi), một câu chuyện cười 4,5 s, "thủ đô của Úc là gì" đi cloud; lần gọi đầu khi model chưa nạp tới ~38 s. Quá 30 s (hay model PC lỗi): lượt đó chạy lại trên cloud và PC coi như tắt tới lần thử sau (60 s), **chỉ khi lượt đó không có chữ từ PC**. Đã có kết quả `pc_query` trong lượt thì không gửi lên cloud: bộ não tự nói "Máy tính đang bận, chưa trả lời kịp. Thử lại sau nhé." (kèm "Đã làm" nếu có). Kết quả riêng tư (`apps`, `window`, `screen`, `space`) vốn đã kết thúc lượt; nhật ký không phải tool của AI; mục nhớ riêng tư và câu trả lời có `pc_query`, lịch, mail không vào lịch sử hội thoại. Kết quả tool trong nhà (cảm biến, thiết bị, lịch đọc trong lượt) thì lên cloud như khi PC tắt. Khi `pc_state` chuyển sang online, bộ não gửi một lần gọi nhỏ (1 token, chữ "ok", không có gì của chủ) để Ollama nạp model trước câu hỏi đầu, không đổi cấu hình Ollama. Màn hình nói "chưa có câu trả lời" sau 30 s nhưng câu trả lời vẫn hiện khi tới |
| S6 | `LLM_OLLAMA_REASONING_EFFORT=none` gửi `reasoning_effort: "none"` để qwen3.5 không suy nghĩ trước (nhanh hơn nhiều); giá trị khác `none low medium high` thì bỏ provider kèm cảnh báo; không đặt thì không gửi |

*Đổi 2026-12-24 (`docs/security.md` §10f):* S3, S4, S5 không còn chạy lại lượt riêng tư trên cloud. PC tắt hay model PC lỗi thì
VEGAS nói "Máy tính đang tắt nên em chưa trả lời được câu riêng tư này"; `PC_SCREEN_CLOUD` đã bỏ.

Kiểm thử bằng Ollama giả (`brain/tests/fakeollama.ts`), không cài gì lên PC. Bảng "dữ liệu nào đi đâu": `docs/security.md` §10d.

## 6. Triển khai

`sudo infra/pi/setup.sh` (ACL mới cho `ui`, `pc.yaml` gắn vào vega-brain). Không cần cập nhật pc-agent.
