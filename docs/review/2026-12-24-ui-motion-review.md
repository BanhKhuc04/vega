# Đánh giá giao diện và chuyển động của VEGAS (2026-12-24)

| | |
|---|---|
| **Người đánh giá** | Góc nhìn product designer kiêm kỹ sư UI và chuyển động, khoảng 20 năm (phiên Claude, theo yêu cầu của chủ) |
| **Phạm vi** | HUD `dashboard/index.html` + `src/**` (cảnh, lõi plasma, `CssOrb`, sfx), trang quản trị `admin.html`, màn mini `mini.html`, quả cầu và ô hỏi trên PC (`orb.py`, `ask.py`, `glow.py`, `desktop.py`), logo `packages/brand`, kế hoạch và mockup app PC (`docs/plan/2026-12-24-*`) |
| **Không trùng với** | Hai chuyên gia chạy song song về ổn định và bảo mật. Bài này chỉ nói giao diện, chữ, màu, chuyển động, trợ năng và chi phí vẽ |
| **Trạng thái repo** | `main` ở `da35bbb` (PR 225). Không sửa code sản phẩm. Ảnh chú thích ở [`2026-12-24-ui-motion/`](2026-12-24-ui-motion/) |
| **Văn phong** | Thẳng, có số đo. Chỗ nào không đo được thì ghi rõ là suy luận |

---

## 0. Tóm tắt cho người bận

VEGAS **đẹp ở ảnh chụp và yếu khi dùng thật**. Lõi plasma, logo pha lê chữ V và quả cầu nổi trên PC có bản sắc rõ, tay nghề chuyển động
khá (GSAP `expo`, chuyển cảnh mượt, quả cầu PC hoà trạng thái trong 0,3 s). Nhưng giao diện đang được thiết kế cho **người xem** chứ
chưa cho **người dùng**. Ba điều nặng nhất:

1. **Màn chính nói sai sự thật.** Ô nào chưa có dữ liệu thật thì giữ nguyên số mẫu của template. Bản đang chạy trên Pi hiện
   `28.4 °C · CO₂ 1,180 ppm (màu cảnh báo) · Occupied · 16:30 lab report` cạnh `MQTT 0/5`, dưới dòng `ALL SYSTEMS NOMINAL`. Số giả có cùng
   kiểu chữ với số thật, chỉ phân biệt bằng dòng `sample data` 9,5 px. Một trợ lý nhà mà số liệu không tin được thì mọi thứ khác vô nghĩa.
2. **Không phân biệt được các trạng thái giọng, đúng như chủ nói.** Lý do không phải màu chưa đủ đẹp: trạng thái được mã hoá **chỉ bằng
   màu**. Năm trạng thái của quả cầu PC có cùng hình, cùng cỡ, cùng độ sáng; "đang nghe" và "đang trả lời" chuyển động gần như nhau (đo:
   12,5 và 12,9) vì cả hai là vòng lặp vẽ sẵn, **không theo mic hay giọng đọc thật**. HUD trên web còn không có trạng thái "đang nói" và
   "sẵn sàng nghe tiếp".
3. **Bốn bề mặt, bốn ngôn ngữ thiết kế, hai thứ tiếng.** HUD là khoa học viễn tưởng tiếng Anh (`lang="en"`, chữ mono 9–11 px viết hoa),
   admin là Astryx xám trung tính tiếng Việt (còn chữ "Bạn"), màn mini là thẻ trắng kiểu iOS, quả cầu PC là plasma với chú thích tiếng
   Việt. Màu, chữ và trạng thái được định nghĩa lại ở bốn chỗ (`style.css`, `main.js MODES`, `orb.py LOOKS`, bảng `P` của mini).

Thêm một điều về chi phí: HUD **vẽ 60 khung/giây mãi mãi**, kể cả khi đứng yên, ở bậc `css` dành cho máy yếu, và khi bật giảm chuyển động.
Quả cầu PC ăn khoảng **7 % một nhân CPU suốt 24 giờ** chỉ để trộn khung hình bằng số thực.

**Điểm tổng: 5,2 / 10.** Bản sắc 7, tay nghề chuyển động 7, nhưng độ tin cậy của thông tin 3, độ rõ trạng thái 3, chữ tiếng Việt 4.
Kế hoạch app PC (PR 225) đi **đúng hướng** ở hầu hết chỗ (Segoe UI Variable, quy tắc viết tiếng Việt, "yên lặng là mặc định") nhưng lặp
lại hai lỗi: mã hoá trạng thái bằng màu, và mockup vẫn hiện số mẫu.

Lời khuyên chính: **đừng đánh bóng HUD cũ.** Sửa ngay 4 việc rẻ trên web vì kiosk Pi còn sống suốt thời gian chuyển (mục 6, nhóm A, tổng
khoảng 1 ngày), sửa quả cầu PC vì nó **là** chế độ nhỏ của app mới (nhóm B, 2–3 ngày), còn lại gộp vào app PC (nhóm C).

---

## 1. Đã làm gì để có bằng chứng

| Việc | Cách | Kết quả |
|---|---|---|
| Chạy HUD, admin, mini cục bộ với dữ liệu giả | `npm run vega` (broker, thiết bị giả, brain không AI, Vite) trong worktree, cổng riêng | Đủ 12 cảnh, admin 12 mục, mini 4 trang |
| Ảnh chụp | Playwright (Chromium headless, GPU thật qua ANGLE D3D11 trên RTX 3050), 1920×1080 và iPhone 13 (390×844 @3x), admin 1440×900, mini 320×240 @2x | 40 ảnh; 10 ảnh chọn lọc có chú thích trong repo |
| FPS và CPU của HUD | `requestAnimationFrame` 8 s + `SystemInfo.getProcessInfo` 12 s cho từng bậc chất lượng; Long Animation Frames API để tìm nguyên nhân khựng | Bảng ở mục 8 |
| CPU quả cầu PC | Thời gian CPU của tiến trình `pythonw main.py` (agent đang chạy thật, PR 213) và của từng luồng, cộng một phép đo vi mô phép trộn khung hình | Mục 8 |
| Trạng thái quả cầu PC | Dựng lại khung hình từ chính các vòng lặp đã cache (`pc-agent/.webview/orb-<trạng thái>-240-*.npy`) trên nền tối, nền sáng và chỉ độ sáng | [Ảnh 03](2026-12-24-ui-motion/03-pc-orb-states.jpg) |
| Bản thật trên Pi | Chỉ GET (mọi request khác bị chặn trong trình duyệt tự động), không bấm gì, không đổi cài đặt | Đọc chữ trên HUD và admin. **Ảnh bản thật không đưa vào repo** vì repo public và ảnh có dữ liệu của chủ |
| Tương phản | Tính theo công thức WCAG từ màu trong CSS, và đo pixel thật trên ảnh chụp ở chỗ chữ nằm đè plasma | Mục 4.3 |
| Bàn phím | Tab qua HUD và admin, ghi phần tử được focus và kiểu viền | Mục 4.6 |

**Giới hạn cần biết.** (1) Trình duyệt headless giới hạn 60 Hz dù màn hình 144 Hz. (2) Trong lúc đo, GPU đang chạy bench nhận dạng giọng
(`faster-whisper large-v3` CUDA, phiên local-stt), nên mọi trang HUD có khoảng 3 lần khựng 0,5–1 s mỗi 8 s; Long Animation Frames không
thấy khung dài nào ở luồng chính, vậy khựng nằm ở GPU, không phải JavaScript. Số trung bình FPS vì vậy thấp hơn thật; số đáng tin là p95
(16,7–16,8 ms, tức 60 khung/giây) và CPU. (3) Chưa đo trên kiosk Pi và điện thoại thật. (4) Quả cầu PC chưa thử bằng chuột thật.
(5) Luồng nào của agent là quả cầu thì **suy ra** (phép đo vi mô khớp với luồng 7 %), không có tên luồng trong Windows.

---

## 2. Bảng điểm theo hạng mục

| Hạng mục | Điểm /10 | Một câu |
|---|---|---|
| Bản sắc thị giác, logo | **7** | Lõi plasma và chữ V pha lê nhớ được ngay. Nhưng HUD không dùng logo, chữ VEGAS viết bốn kiểu ở bốn nơi |
| Phân cấp và bố cục HUD | **5** | Lõi chiếm tâm và mọi ánh nhìn; dữ liệu nằm sát mép, 9–11 px. Trang trí (mưa mã, 17 vòng, callout) to hơn thông tin |
| Chữ, kể cả dấu tiếng Việt | **4** | Font có bộ tiếng Việt (tốt), nhưng câu tiếng Việt viết hoa giãn .26em, văn xuôi trong font mono, Michroma cho chữ thương hiệu |
| Màu và tương phản | **6** | Màu token đạt AA trên nền (5,8–14:1). Trượt ở chữ đè plasma (~1,8:1) và màu ngữ nghĩa bị nhuộm theo cảnh |
| Tay nghề chuyển động (nhịp, easing) | **7** | GSAP `expo.inOut` 1,2 s cho lõi bay, crossfade 0,3 s trên PC, đếm số chạy. Mượt và có chủ ý |
| Chuyển động để báo trạng thái | **3** | Trạng thái chỉ khác màu; sóng nghe và nói là đường bao giả; HUD thiếu "đang nói" và "sẵn sàng" |
| Chi phí vẽ | **4** | 60 khung/giây không bao giờ dừng; bậc `css` không rẻ hơn; quả cầu PC 7 % một nhân suốt ngày |
| Phản hồi, trạng thái trống, lỗi, offline | **3** | Số mẫu thay cho "chưa có dữ liệu"; "All systems nominal" khi hỏng; báo lỗi build chỉ có "Dismiss" |
| Chữ tiếng Việt và giọng "em/sếp" | **4** | Trả lời của brain đúng giọng; giao diện HUD tiếng Anh, admin còn "Bạn", cảnh báo tiếng Anh trong trang tiếng Việt |
| Trợ năng (bàn phím, focus, đọc màn hình) | **5** | Nhãn `aria` tốt, giữ Space để nói (hay), Ctrl+K ở admin. Nhưng `lang="en"`, ô lệnh mất viền focus, trạng thái giọng không được đọc |
| Trang quản trị | **7** | Dễ đọc, nhất quán, chạy tốt trên điện thoại, có bàn phím. Thưa, trống, và không có chút VEGAS nào |
| Màn mini | **6** | Gọn, chữ to, đọc được từ xa. "Bedroom" tiếng Anh, lặp ý "có / Có người" |
| Quả cầu và ô hỏi trên PC | **6** | Đẹp nhất trong bốn bề mặt, có chú thích tiếng Việt. Trạng thái khó phân biệt, tốn CPU, bỏ qua cài đặt tắt hiệu ứng của Windows |
| Kế hoạch và mockup app PC | **7** | Đúng hướng về chữ, giọng và sự yên lặng. Thiếu đặc tả chuyển động, token, theme sáng muộn, mockup còn số mẫu |
| **Tổng (có trọng số theo việc dùng hằng ngày)** | **5,2** | |

---

## 3. Mười vấn đề, xếp theo mức hại

### 1. Màn chính hiện số mẫu như số thật, và trạng thái tổng luôn "ổn" (nghiêm trọng)

- `dashboard/src/ui/live.ts`, hàm `liveText`: *"Fields left undefined keep the template's own text."* Không có cảm biến thì
  `index.html` giữ `data-count="28.4"`, `72`, `1180` (với class `warn` màu cam), `Occupied · radar · desk zone`, `16:30 lab report ·
  computer networks`.
- Bản thật trên Pi lúc 15:12 hôm nay: đúng các số đó, cạnh `MESH · 0/5 ONLINE`, chip `LIVE`, và dòng trạng thái `ALL SYSTEMS NOMINAL`.
  Admin cùng lúc báo "1 vấn đề" (Pi 3 im 10 ngày).
- Các nhãn phụ cố định cũng nói dối nhẹ: `thermal nominal` dưới nhiệt độ Pi bất kể bao nhiêu độ.
- Ảnh: [01](2026-12-24-ui-motion/01-hud-idle-desktop.jpg) (ảnh chạy cục bộ; số trên bản thật đã ghi ở trên).

Tại sao số 1: CO₂ 1.180 màu cam kèm "open a window" là **lời khuyên hành động dựa trên số giả**. Một trợ lý mất lòng tin một lần thì chủ
sẽ thôi nhìn màn hình. Mục tiêu của review trước ("VEGAS chưa thành thói quen") không đạt được nếu màn chính không đáng tin.

### 2. Trạng thái giọng không phân biệt được (nghiêm trọng, đúng điều chủ phàn nàn)

- **Quả cầu PC** (`pc-agent/orb.py`, `LOOKS`): idle và follow cùng xanh dương; thinking và speaking cùng tím; listening xanh lá. Hình
  dạng, cỡ, độ sáng gần như không đổi. Trong ảnh chỉ còn độ sáng (hàng 3 của [ảnh 03](2026-12-24-ui-motion/03-pc-orb-states.jpg)), năm
  trạng thái trông y hệt. Đó là thứ khoé mắt thấy khi chủ đang nhìn chỗ khác, và là thứ người mù màu đỏ-lục thấy.
- Độ chuyển động đo từ khung hình (trung bình chênh lệch alpha giữa hai khung liên tiếp): idle 3,7 · follow 4,9 · listening 12,5 ·
  thinking 7,0 · speaking 12,9. **Nghe và nói chuyển động như nhau.** Đó là hai trạng thái quan trọng nhất ("tới lượt mình hay lượt
  VEGAS?").
- Cả "đang nghe" lẫn "đang nói" là vòng lặp 5 s **vẽ sẵn** (`voice()` mô phỏng đường bao giọng). Sếp im hay nói, quả cầu nhảy như nhau.
  Không có phản hồi "em nghe thấy sếp" thật. Đây là phản hồi quan trọng nhất của một giao diện giọng nói.
- Chú thích "Sẵn sàng / Đang nghe… / Đang nghĩ… / Đang trả lời" khoảng 13 px trong cửa sổ 240 px: đọc được khi ngồi ở bàn, không đọc được
  từ giường.
- **HUD web** (`main.js MODES`): chỉ có `idle`, `listen`, `think`. Không có `speaking` và `ready`; agent còn đổi `follow` thành `idle` trước
  khi gửi MQTT. Idle và Listen cùng màu, khác nhau ở chỗ lõi dời lên 7 %; tín hiệu "đang nghe" thật là thanh sóng ở đáy, cách lõi
  khoảng 450 px, và cũng là sóng giả (`Math.sin`, `main.js` dòng ~319). Lượt hỏi thường không bao giờ hiện "đang nghĩ".
  Ảnh [02](2026-12-24-ui-motion/02-hud-orb-states.jpg).

### 3. Không có hệ thống thiết kế chung

- Bốn bề mặt, bốn ngôn ngữ: HUD neon mono, admin Astryx xám, mini thẻ trắng iOS, quả cầu PC plasma. Ảnh [07](2026-12-24-ui-motion/07-admin-today-desktop.jpg), [09](2026-12-24-ui-motion/09-mini-home.jpg).
- Màu trạng thái định nghĩa bốn lần: `style.css :root`, `main.js MODES/LEVELS`, `orb.py BLUE/GREEN/VIOLET/PAL`, bảng `P` trong `mini.html`
  (chép tay từ `vega_mini.py`). Kế hoạch app nói "màu lấy từ `orb.LOOKS`: một nguồn", nhưng một `dict` Python không phải token mà CSS
  dùng được.
- Chữ "VEGAS": Michroma trên HUD, font Astryx ở admin, font hệ thống ở mini, nét logo `VEGΛS` trên quả cầu PC. HUD không dùng logo chữ V.
- Cùng một màu mang hai nghĩa: xanh lá là "thành công" trên HUD và "đang nghe" trên PC; cam là "cảnh báo" và cũng là màu cảnh Bản tin sáng
  (`DEFAULT_LVL.briefing = 'medium'`); tím là mức "cao" và cũng là "đang nghĩ".

### 4. Giao diện chưa nói tiếng Việt, và giọng "em/sếp" chưa tới giao diện

- HUD: `<html lang="en">`, mọi chữ cố định tiếng Anh (`Standing by · say "Hey Vegas"`, `All systems nominal`, `Ask VEGAS…`, `Dismiss`,
  `sample data`). Trong khi câu trả lời là tiếng Việt. Trình đọc màn hình sẽ đọc tiếng Việt bằng giọng Anh.
- Khi câu tiếng Việt vào chỗ thiết kế cho tiếng Anh, nó bị **viết hoa và giãn chữ .26em** (`.caption`): "HIỆN EM CHỈ HIỂU LỆNH THIẾT BỊ…",
  dấu chồng lên nhau, rồi cắt bằng "…" mà không có cách xem hết. Ảnh [04](2026-12-24-ui-motion/04-hud-phone-idle.jpg).
- Admin: thẻ "Bạn" ở Hôm nay; gợi ý `PC_FOCUS`, `PC_JOURNAL`, `MEMORY_SUGGEST`, `MEMORY_AUTO` trong `labels.ts` còn "bạn"; cảnh báo tiếng Anh
  trong trang tiếng Việt (bản thật: "Pi 3 watchdog silent · No heartbeat from the Pi 3 for 10 d…"); "Confirm" tiếng Anh giữa câu tiếng Việt.
- Số kiểu Mỹ: `$0.0000`, `1,180 ppm`, `28.4°C`. Màn mini: "Bedroom".

### 5. Chuyển động không bao giờ dừng, và tốn hơn cần thiết

- HUD đứng yên ở 1920×1080, bậc `full`: tiến trình renderer **19 %** một nhân, tiến trình GPU của Chrome **42 %** một nhân, 60 khung/giây.
  Bậc `lite`: gần như y hệt (18 % / 41 %). Bậc `css`, dành cho Pi 3: renderer **22 %**, GPU 31 %. Giảm chuyển động: 11 % / 28 %, vẫn 60
  khung/giây vì vòng `frame()` chỉ chạy chậm lại (`speed = .25`) chứ không dừng. Trang trắng: 0 % / 0,1 %.
- Nghĩa là: "lite" không nhẹ hơn trên máy này, và "css" không nhẹ hơn về CPU. Phần lớn chi phí là **vẽ lại cả màn mỗi khung** (lớp mưa,
  callout SVG cập nhật vị trí bằng JS, nhiều lớp `backdrop-filter: blur`), không phải shader.
- Bộ tự hạ chất lượng (`quality.ts`, trung bình 3 s, ngưỡng 30) đã hạ `full` xuống `lite` trên RTX 3050 sau một lần khựng, và **chỉ lên
  lại khi tải lại trang**. Một lần khựng (đổi tab, GC, GPU bận) là mất vĩnh viễn chất lượng.
- Quả cầu PC: luồng vẽ khoảng **7 % một nhân, 24/7**, kể cả khi idle và không ai nhìn. Mỗi khung trộn hai khung 240×240×4 bằng `float64`
  rồi ép về `uint8` (đo vi mô: 5,4 ms/khung, lúc chuyển trạng thái 12,4 ms). Năm vòng lặp cache 92 MB trên đĩa. (Tiến trình agent có 2,48
  GB bộ nhớ riêng, nhưng phần lớn là model giọng nói, không phải quả cầu; ghi ở đây để người làm ổn định biết.)

### 6. Chữ quá nhỏ, viết hoa, giãn rộng, và chữ đè lên plasma

- Trong `style.css` có khoảng 33 khai báo cỡ chữ 9–11 px, hầu hết kèm `text-transform: uppercase` và `letter-spacing` .1–.34em. Màu thì đạt
  AA (`#7F93B6` trên nền đo được 5,8:1), nhưng ở 10 px viết hoa, đọc từ 1,5 m là đoán.
- Nhãn trạng thái của lõi (`.sub`, 9 px, `#9EDEFF`) nằm đè lên plasma sáng: nền đo được trung vị `#6FA4D1`, tương phản khoảng **1,8:1**.
  Chữ "VEGAS" trắng trên lõi trắng cũng chìm khi lõi sáng nhất.
- Văn xuôi (chat, ghi chú, trả lời) trong JetBrains Mono: chữ mono rộng và đều, đọc câu tiếng Việt dài chậm hơn rõ so với font có tỉ lệ.

### 7. Trên điện thoại, HUD gần như vô dụng

- Dưới 900 px các cột dữ liệu bị ẩn: còn lõi, một câu và ô lệnh. Màn chính không trả lời được câu "nhà thế nào?". Ảnh [04](2026-12-24-ui-motion/04-hud-phone-idle.jpg).
- Điện thoại vẫn chạy bậc `full` (WebGL, bloom, 60 khung/giây): tốn pin cho một màn trang trí.
- Lõi "đỗ" đè lên góc thẻ ở cảnh Research. Ảnh [05](2026-12-24-ui-motion/05-hud-phone-research.jpg).
- Nút chạm: chất lượng 42×28, các nút cảnh 32 px cao, ô tròn 36 px. Đạt mức tối thiểu WCAG 2.2 (24 px) nhưng dưới 44–48 px mà iOS và
  Android khuyên.

### 8. Màu ngữ nghĩa bị nhuộm theo cảnh

- Màu nhấn của cảnh (`--accent`) đổ lên mọi thứ, kể cả chip trạng thái và nút Gửi. Cảnh Alert: chip `LIVE` thành đỏ (trông như mất kết nối),
  nút Gửi đỏ (trông như nút nguy hiểm). Cảnh Bản tin: chip thành vàng. Ảnh [06](2026-12-24-ui-motion/06-hud-phone-alert.jpg).
- Màu của trạng thái hệ thống (kết nối, mic, AI cục bộ) phải cố định; chỉ lõi mới đổi màu theo cảnh.

### 9. Lỗ trợ năng

- `lang="en"` cho nội dung tiếng Việt (mục 4).
- Ô lệnh mất viền focus: `.cmd input{outline:0}` đứng sau `input:focus-visible{outline:2px…}` cùng độ đặc hiệu nên thắng; chỉ còn viền
  1 px của khung đổi màu. Đo: `outline=none/0px` khi Tab tới.
- Trạng thái giọng (nghe, nghĩ, nói) không được đọc cho trình đọc màn hình: `#orbLabel` là `aria-hidden`, `#status` không có `aria-live`.
- Quả cầu PC: bỏ qua cài đặt Windows "Hiệu ứng hoạt hình" (không đọc `SPI_GETCLIENTAREAANIMATION`); thẻ trả lời cạnh quả cầu tự tắt sau
  4–14 s (`ask.py`, `say_time`) và không có cách giữ lại khi rê chuột (WCAG 2.2.1).
- Giảm chuyển động trên web: CSS tắt hết (tốt, có cả `::before/::after`), nhưng GSAP vẫn bay lõi, đếm số và gõ chữ; vòng vẽ vẫn 60
  khung/giây.

### 10. Báo động quá kịch, thiếu lối ra

- Một lỗi build kích hoạt: viền đỏ nhấp nháy 1,4 s vô hạn, scanline, lõi giật ngẫu nhiên, âm sawtooth đi xuống, cả màn chuyển đỏ. Dùng
  vài lần là "nhờn", rồi tới khi báo động thật (cửa mở khi vắng nhà) thì chủ đã quen bỏ qua.
- Thẻ chỉ có "Dismiss" (các nút "Snooze 10 min", "Explain", "Open on GitHub" có nhưng ẩn trừ khi brain gửi kèm). Không nói phải làm gì.
- Hộp xác nhận (mở khoá, tắt máy) dùng cùng cảnh `alert` và cùng độ kịch: việc cần bình tĩnh nhất lại được trình bày hoảng nhất.

---

## 4. Ghi chép theo từng bề mặt

### 4.1 HUD (`index.html`, `main.js`, `orbcss.ts`, `style.css`, `sfx.js`)

Làm tốt: lõi plasma là tác phẩm thật (shader nhiễu, vỏ hạt, vòng nghiêng, bloom); bậc `css` vẽ lại cùng bố cục vòng bằng SVG, mỗi vòng một
lớp chỉ đổi `transform`; `placeOrb` tính chỗ đỗ theo cảnh và cỡ màn; có `FpsMeter` có khởi động; `sfx` chỉ tạo `AudioContext` sau thao tác
đầu tiên và âm lượng rất nhỏ (0,01–0,05), đúng mức cho UI.

Chưa tốt, ngoài mười mục trên:
- 12 cảnh, 7 màu nhấn, 3 mức "level", 4 "mood" chồng lên nhau trên một quả cầu. Ma trận đó lớn hơn khả năng phân biệt của mắt.
- Nội dung mẫu cố định trong cảnh Research, Locate, Vision, Focus ("VEGAS phase 1 · registry service"), Success ("vega-brain #43").
  Trên bản thật Focus khởi động lại 25:00 khi tải lại (review trước đã ghi).
- `#rain` có `opacity` khai báo ba lần (`.22`, theo cảnh, rồi `#rain{opacity:.3}` ở cuối đè hết); CSS theo kiểu "v0.3 additions",
  "v0.4 vision" nối thêm, nhiều `!important`. Đây là dấu hiệu giao diện được vá chứ không được thiết kế lại.
- Hiệu ứng "zap" (bóng đỏ-lục lệch) mỗi lần một số đổi: với số đổi liên tục (CO₂ mỗi vài giây) nó thành nhiễu thị giác.

### 4.2 Chuyển động: nhịp, easing, chi phí

| Thứ | Hiện tại | Nhận xét |
|---|---|---|
| Lõi bay giữa chỗ | GSAP `expo.inOut` 1,2 s | Đẹp nhưng chậm cho phản hồi. Chuyển sang "đang nghe" phải trong 150 ms kể từ wake word, nếu không chủ sẽ nói trước khi màn kịp đổi |
| Đổi bảng màu | lerp mũ `1 - 0.02^dt` (~0,9 s) | Hợp cho đổi cảnh, quá chậm cho đổi trạng thái giọng |
| Quả cầu PC | crossfade 0,3 s giữa hai vòng lặp | Đúng mức. Thiếu khác biệt về hình để crossfade có ý nghĩa |
| Đếm số, gõ chữ | GSAP, mỗi lần vào cảnh | Vui lần đầu, phiền lần thứ mười; nên chỉ chạy khi giá trị đổi thật |
| Alert | nhấp nháy 1,4 s vô hạn + giật | 0,7 Hz, dưới ngưỡng gây co giật (3 Hz), nhưng vô hạn là quá nhiều |
| Vòng vẽ | 60 khung/giây không dừng | Không có trạng thái "đứng yên thì vẽ ít" |

### 4.3 Màu và tương phản (WCAG 2.1)

| Cặp | Tỉ lệ | AA chữ thường (4,5) |
|---|---|---|
| Chữ phụ `#7F93B6` trên nền `#010207` | 6,7 | đạt |
| Chữ phụ trên nền thật đo được `#0D162E` | 5,8 | đạt |
| Chữ nhấn `#9EDEFF` trên nền | 14,2 | đạt |
| Chỗ trống ô lệnh `#6F84A8` | 5,4 | đạt |
| Nút `#03050B` trên `#4FC3FF` | 10,3 | đạt |
| Nhãn lõi `#9EDEFF` trên plasma (đo pixel, trung vị `#6FA4D1`) | **~1,8** | **trượt** |
| Năm trạng thái quả cầu PC khi chỉ xét độ sáng | ~1,0 giữa nhau | **không phân biệt** (WCAG 1.4.1: không dùng màu làm cách duy nhất) |

Kết luận: **bảng màu tốt; cách đặt chữ và cách mã hoá trạng thái mới là vấn đề.**

### 4.4 Trang quản trị

Tốt nhất về dùng được: tiếng Việt có dấu chuẩn, chữ đủ to, drawer trên điện thoại, Ctrl+K, "Skip to content", Tab theo đúng thứ tự điều
hướng, viền focus rõ. Ảnh [08](2026-12-24-ui-motion/08-admin-settings-phone.jpg).

Chưa tốt: thẻ Hôm nay cao 128 px với chữ chính 18 px và hơn 60 % màn trống ở 1440 px; "mặc định" và "áp dụng ngay" là nhãn nhưng trông như
nút; mỗi cài đặt một nút "Lưu" (khoảng 20 nút trên một trang) và không có dấu "đã sửa, chưa lưu"; số tiền 4 số lẻ; "Bạn ở nhà · 1 tháng
trước" như sự thật hiện tại; không có màu hay logo VEGAS nào (đây là thế giới thứ hai).

### 4.5 Màn mini

Đúng tinh thần: chữ to, ít, đọc được từ xa, chỉ báo trang dưới đáy, núm vặn. "Bedroom" tiếng Anh; ô "có / Có người" lặp ý; chữ 200 (rất
mảnh) cho số lớn trên màn điện trở 2,8" có thể mờ ở góc nhìn nghiêng (chưa thử trên màn thật). Kế hoạch app đề xuất bỏ `mini.html` (bản
chép tay của `vega_mini.py`): đồng ý.

### 4.6 Bàn phím và đọc màn hình

| HUD, Tab lần lượt | Kết quả |
|---|---|
| 1. Nút chất lượng | viền 2 px, nhãn rõ |
| 2. Ô lệnh | **không có viền** (`outline: 0`) |
| 3–5. Đọc to, Nói, Gửi | viền 2 px, `aria-label` tốt ("Talk: hold to speak") |
| 6. `body` | focus rơi vào trang, không có gì |

Điểm cộng thật: giữ Space trong ô trống để nói, Enter/Space trên nút mic là chạm (`boot.ts` dòng ~214). Ít dự án làm được điều này.

### 4.7 Quả cầu và ô hỏi trên PC

Làm tốt: luôn trên cùng nhưng không cướp focus (`WM_MOUSEACTIVATE → MA_NOACTIVATE`), chỉ nhận chuột trong vòng tròn (còn lại xuyên qua),
nhớ chỗ, crossfade, viên thuốc tối dưới chú thích để đọc được trên mọi nền, chạm để dừng khi đang nói. Ô hỏi là `EDIT` gốc của Windows
(IME tiếng Việt chạy, đúng lựa chọn).

Chưa tốt: trạng thái (mục 3.2); CPU (mục 3.5); tắt hiệu ứng của Windows bị bỏ qua; quả cầu 240 px luôn sáng ở góc là thứ chói mắt nhất trên
màn làm việc mà không có chế độ "mờ khi idle lâu"; trên nền sáng, đĩa kính tối thành vết bẩn ([ảnh 03](2026-12-24-ui-motion/03-pc-orb-states.jpg), hàng 2);
kế hoạch ghi 160 px, code là 240 px.

### 4.8 Logo

Chữ V pha lê bốn mặt cộng ngôi sao nhỏ: đơn giản, đọc được ở 16 px (sao tự bỏ dưới 40 px, đúng), có bản cho nền sáng. Thiếu: không có
token màu ngữ nghĩa đi kèm, HUD không dùng logo, và wordmark `VEGΛS` (chữ A không gạch) chỉ có trên quả cầu PC.

### 4.9 Kế hoạch và mockup app PC

Đồng ý: ba cỡ (quả cầu, gọn, đầy đủ); ô lệnh ở đáy mọi màn; Segoe UI Variable cho chữ, bỏ Michroma và Chakra Petch; bảng quy tắc viết tiếng
Việt ở §3.8 (rất tốt, nên đưa thành lint); "yên lặng là mặc định"; mặc định chọn Huỷ trong hộp xác nhận; `ready` đi qua cầu nối.

Cần sửa trong kế hoạch:
1. §3.3 vẫn mã hoá trạng thái bằng màu (xanh, xanh lá, tím, tím sáng). Thay bằng ngữ pháp trạng thái ở mục 5 dưới đây.
2. Mockup Nhà hiện số mẫu (24,5 °C, CO₂ 1.180, Đèn bàn bật) với dòng "Dữ liệu mẫu" nhỏ: lặp lại đúng vấn đề số 1, trái với chính §3.5.
   Ảnh [10](2026-12-24-ui-motion/10-mockup-nha.jpg).
3. Số trong JetBrains Mono có dấu phẩy thập phân: "24 , 5" bị hở. Dùng Segoe UI Variable với `font-variant-numeric: tabular-nums`.
4. Không mockup nào vẽ quả cầu ở từng trạng thái, cũng không có đặc tả nhịp chuyển động. Phần khó nhất chưa được vẽ.
5. Theme sáng để tới GĐ 3, nhưng quả cầu PC đã sống trên desktop sáng ngay hôm nay.
6. Thiếu một nguồn token (màu, cỡ chữ, khoảng cách, thời lượng, bảng trạng thái) dùng chung cho React và Python.

---

## 5. Đề xuất: ngữ pháp trạng thái giọng (dùng chung cho quả cầu PC, app và kiosk)

Nguyên tắc: **mỗi trạng thái khác nhau ở ít nhất hai trong ba kênh: hình, chuyển động, độ sáng.** Màu chỉ là kênh thứ tư. Phải phân biệt
được khi chỉ nhìn độ sáng, ở khoé mắt, từ 3 m.

| Trạng thái | Hình | Chuyển động | Độ sáng | Màu | Âm | Chữ |
|---|---|---|---|---|---|---|
| `off` | vòng mảnh, không lõi | đứng yên | 25 % | xám | — | "Giọng nói tắt" |
| `muted` | vòng mảnh + gạch chéo | đứng yên | 35 % | xám + đỏ | — | "Mic tắt" |
| `idle` | lõi nhỏ (0,85×) | thở chậm 6 s, biên độ 3 % | 45 % | xanh dương | — | (không chữ) |
| `ready` | lõi đầy đủ + **cung dày 4 px chạy hết** quanh vòng | cung rút tuyến tính theo thời gian còn lại | 75 % | xanh dương | bíp xuống khi hết | "Sẵn sàng · 0:06" |
| `listening` | lõi đầy đủ, viền tròn trơn + **gợn lan ra theo âm lượng mic THẬT** | biên độ = RMS mic (attack 40 ms, release 200 ms) | 100 % | xanh ngọc | bíp lên khi bắt đầu | "Đang nghe" |
| `thinking` | vòng + **sao chổi chạy quanh** | quay đều 1,2 s/vòng, lõi đứng yên | 70 % | tím | — | "Đang nghĩ" |
| `speaking` | lõi **gợn sóng từ trong ra** | biên độ = đường bao âm TTS thật | 100 % | tím sáng | — | "Đang trả lời · chạm để dừng" |
| `error` | vòng có khấc đỏ | đứng yên | 60 % | xám + đỏ | — | một câu: chuyện gì, làm gì |

Nhịp: vào `listening` **≤ 150 ms** kể từ wake word (ease-out 120 ms); giữa các trạng thái khác 250–300 ms ease-in-out; về `idle` 600 ms
ease-out. Giảm chuyển động (web `prefers-reduced-motion`, Windows `SPI_GETCLIENTAREAANIMATION`): giữ hình và độ sáng, bỏ gợn và quay; `ready`
thành chữ đếm ngược.

Chi phí: `idle` vẽ 10–15 khung/giây (thở 6 s không cần 30); `listening/speaking` 30; quả cầu PC ngừng vẽ khi màn tắt, khi khoá máy, hoặc khi
một app toàn màn hình ở trước.

---

## 6. Cách sửa, công sức, và sửa ở đâu

**A = sửa ngay trên web cũ** (kiosk Pi và điện thoại còn dùng tới hết GĐ 6). **B = sửa quả cầu PC ngay** (nó là chế độ nhỏ của app mới, công
không mất). **C = gộp vào app PC** (đừng làm trên HUD cũ). Công sức tính cho một người quen code.

| # | Việc | Vấn đề | Nhóm | Công | Ghi chú |
|---|---|---|---|---|---|
| 1 | `liveText`: ô không có dữ liệu hiện "—" và một dòng "Chưa có cảm biến" thay vì giữ số template; xoá `warn` mặc định khỏi CO₂ trong `index.html`; bỏ nhãn cố định `thermal nominal`, `radar · desk zone` | 1 | **A** | 2–3 giờ | Kèm test vitest: snapshot rỗng thì không còn chữ "28.4", "1,180", "lab report" |
| 2 | Dòng trạng thái lấy từ vấn đề thật (`/api/alerts` hoặc đếm thiết bị offline, Pi 3 im), không còn "All systems nominal" cố định | 1 | **A** | 2 giờ | |
| 3 | `lang="vi"` cho `index.html`; dịch các chuỗi cố định của HUD (khoảng 50 chuỗi); bỏ `uppercase` và `letter-spacing` lớn cho mọi chữ có thể là tiếng Việt (`.caption`, `.hint`, `.k`) | 4, 6 | **A** | 4–6 giờ | Giữ ngắn; HUD sẽ bị thay |
| 4 | Admin: "Bạn" → "Sếp" (thẻ Hôm nay và 4 gợi ý trong `labels.ts`); dịch cảnh báo; "không rõ (1 tháng trước)" cho vị trí cũ; số tiền "$0" / "$0,0035" | 4 | **A** | 1–2 giờ | Kế hoạch để GĐ 3; nên làm ngay vì rẻ |
| 5 | Chip trạng thái và nút Gửi dùng màu cố định, không theo `--accent` của cảnh | 8 | **A** | 1 giờ | |
| 6 | Viền focus cho ô lệnh (`.cmd input:focus-visible`); `aria-live="polite"` cho `#status` | 9 | **A** | 30 phút | |
| 7 | Điện thoại: `lite` mặc định khi `pointer: coarse`; dưới 900 px hiện 3 số chính (nhiệt, CO₂, việc tiếp theo) dưới lõi thay vì ẩn hết | 7 | **A** | 3–4 giờ | Hoặc đơn giản hơn: điện thoại mở `admin.html#today` |
| 8 | Vòng vẽ HUD: idle thì 20 khung/giây, ẩn tab hoặc không tương tác 2 phút thì 5; giảm chuyển động thì dừng vòng khi không có chuyển cảnh | 5, 9 | **A** | 3–4 giờ | Lợi nhất cho kiosk Pi |
| 9 | Bộ tự hạ chất lượng: dùng p50 thay trung bình, cần 2 cửa sổ liền chậm mới hạ, cho lên lại sau 5 phút tốt | 5 | **A** | 1–2 giờ | `quality.ts` có test sẵn |
| 10 | Quả cầu PC theo ngữ pháp mục 5: hình và độ sáng khác nhau từng trạng thái; `listening` theo RMS mic thật, `speaking` theo đường bao TTS thật (agent đã có cả hai luồng âm thanh) | 2 | **B** | 1,5–2 ngày | Việc đáng làm nhất của cả bài |
| 11 | Quả cầu PC: trộn khung bằng `uint16` hoặc vẽ sẵn 30 khung/giây để khỏi trộn; idle 12 khung/giây; ngừng khi màn tắt, khoá máy, app toàn màn hình | 5 | **B** | 3–4 giờ | Mục tiêu dưới 1 % một nhân khi idle |
| 12 | Quả cầu PC: đọc `SPI_GETCLIENTAREAANIMATION`; rê chuột lên thẻ trả lời thì giữ, có nút "Xem trong app" | 9 | **B** | 2 giờ | |
| 13 | Quả cầu PC: mờ dần xuống 40 % sau 2 phút idle, sáng lại khi rê chuột hoặc khi có trạng thái | 5 | **B** | 1 giờ | Đỡ chói khi làm việc |
| 14 | `packages/brand/tokens.json`: màu ngữ nghĩa, màu trạng thái, cỡ chữ, khoảng cách, thời lượng, bảng trạng thái giọng; sinh `tokens.css` và `tokens.py` | 3 | **C** (GĐ 1) | 1 ngày | Thay câu "một nguồn là `orb.LOOKS`" trong kế hoạch |
| 15 | Sửa §3.3 kế hoạch theo mục 5; vẽ quả cầu từng trạng thái trong mockup; bỏ số mẫu khỏi mockup Nhà; số dùng Segoe UI Variable tabular | 2, 3 | **C** (trước GĐ 1) | 3–4 giờ | Docs, không code |
| 16 | Hệ chữ của app: Segoe UI Variable, tối thiểu 13 px nội dung và 12 px nhãn, viết hoa đầu câu, mono chỉ cho số đo | 6 | **C** (GĐ 1) | trong khung app | |
| 17 | Hộp xác nhận và báo động: ba mức (thông tin, cần chú ý, khẩn); chỉ "khẩn" mới có âm và đỏ toàn màn; xác nhận là hộp bình tĩnh, mặc định Huỷ; mỗi báo động có ít nhất một hành động và câu "làm gì" | 10 | **C** (GĐ 2) | 1 ngày | |
| 18 | Theme sáng sớm hơn: ít nhất cho quả cầu và chế độ gọn ở GĐ 1 | 3 | **C** (GĐ 1) | 0,5 ngày | |
| 19 | Lint chữ tiếng Việt từ bảng §3.8: chặn "bạn", chữ viết hoa toàn bộ, số kiểu Mỹ trong chuỗi giao diện | 4 | **C** | 3–4 giờ | Giống lint `innerHTML` đã có |
| 20 | Không làm thêm gì cho cảnh Research, Locate, Vision, Briefing của HUD cũ | — | **C** | 0 | Chúng sẽ thành thẻ trong Trò chuyện |

Tổng nhóm A khoảng **2,5–3 ngày** nếu làm hết, **1 ngày** nếu chỉ làm 1, 2, 4, 5, 6 (đủ để màn chính hết nói sai). Nhóm B **2,5–3 ngày**.

---

## 7. Những gì đang làm tốt (để giữ khi viết lại)

- Bản sắc: lõi plasma và chữ V pha lê. Giữ lõi, nhưng làm nó **ít mà đúng**.
- Kỷ luật kỹ thuật của giao diện: chèn dữ liệu bằng `textContent`, e2e chụp ảnh từng cảnh, test cho `quality.ts`, `FpsMeter` có khởi động,
  `orbAtRest` chống ảnh chụp giữa chừng.
- Ba bậc chất lượng và nhánh `css` không tạo WebGL: ý đúng, chỉ cần thêm "đứng yên thì vẽ ít".
- Giữ Space để nói, nhãn `aria` đầy đủ trên nút, Ctrl+K ở admin, "Skip to content".
- Quả cầu PC không cướp focus và xuyên chuột ngoài vòng: chi tiết tinh tế mà nhiều app thương mại làm sai.
- Âm UI nhỏ và chỉ sau thao tác đầu tiên.
- Kế hoạch app PC đã tự thấy hầu hết vấn đề chữ và giọng; bảng §3.8 là tài liệu tốt nhất về giọng VEGAS trong repo.

---

## 8. Phụ lục số đo

### 8.1 HUD (Chromium headless, ANGLE D3D11, RTX 3050 Laptop, 1920×1080, dữ liệu giả; % là phần trăm một nhân)

| Trang | Bậc | FPS TB | p95 khung | Khung > 33 ms / 8 s | Renderer | GPU process |
|---|---|---|---|---|---|---|
| about:blank | — | 60,0 | 16,7 ms | 0 | 0 % | 0,1 % |
| idle | full | 44,3 | 16,8 ms | 3 | 19,1 % | 41,9 % |
| listen | full | 45,9 | 16,8 ms | 3 | 19,2 % | 46,1 % |
| think | full | 44,8 | 16,7 ms | 3 | 19,2 % | 41,1 % |
| research | full | 45,4 | 16,8 ms | 3 | 19,4 % | 41,1 % |
| idle | lite | 45,4 | 16,7 ms | 3 | 18,2 % | 41,0 % |
| idle | css | 47,5 | 16,7 ms | 3 | 21,6 % | 31,2 % |
| idle, giảm chuyển động | css (tự chọn) | 46,6 | 16,8 ms | 4 | 11,3 % | 28,4 % |
| idle, 1707×960 @1,5x | full | 40,7 | 16,8 ms | 3 | 20,5 % | 46,0 % |

Ba khung dài mỗi 8 s (0,5–1 s) có ở mọi trang HUD, không có ở trang trắng; Long Animation Frames không ghi khung dài nào ở luồng chính,
nên nghi do GPU đang chạy bench giọng cùng lúc. FPS trung bình vì vậy thấp; p95 cho thấy HUD tự nó giữ được 60 khung/giây.

Lần chạy đầu (ở bậc tự chọn) bộ tự hạ chất lượng đã hạ `full` → `lite` trong lúc chụp ảnh.

### 8.2 Quả cầu PC (agent thật, PR 213, i7-12700H 20 luồng)

| Đo | Kết quả |
|---|---|
| Tiến trình `pythonw main.py`, 30 s | 12,3 % một nhân (0,6 % cả máy) |
| Hai luồng nặng nhất, 20 s | 7,1 % và 4,2 % một nhân (luồng 7,1 % khớp với vòng vẽ quả cầu; luồng còn lại nghi là wake word và VAD) |
| Đo vi mô phép trộn khung 240×240×4 `float64` | 5,4 ms/khung (16 % một nhân nếu 30 khung/giây trên máy đang bận); lúc chuyển trạng thái 12,4 ms |
| Trung bình từ lúc khởi động (12:29–15:00) | 983 giây CPU, khoảng 11 % một nhân |
| Cache vòng lặp | 5 × 18,4 MB = 92 MB trong `pc-agent/.webview` |
| Độ chuyển động mỗi trạng thái (chênh alpha TB × 1000) | idle 3,7 · follow 4,9 · listening 12,5 · thinking 7,0 · speaking 12,9 |
| Màu trung bình phần sáng (RGB) | idle (49,89,113) · follow (61,103,128) · listening (69,119,104) · thinking (104,94,131) · speaking (101,89,131) |

### 8.3 Cỡ nút trên điện thoại (390×844)

Chất lượng 42×28 · Expand 88×36 · nút cảnh 65–90×32 · Pause 75×38 · ô lệnh 207×36 · Đọc to, Nói, Gửi 36×36.

### 8.4 Cách lặp lại

Các script đo và chụp nằm ngoài repo (thư mục tạm của phiên). Muốn lặp: `npm run vega` với `MQTT_PORT`, `MQTT_WS_PORT`, `VOICE_PORT` riêng,
rồi Playwright mở `http://localhost:5173/?quality=<bậc>#<cảnh>`; đo `requestAnimationFrame` riêng, CPU bằng CDP `SystemInfo.getProcessInfo`
trong một cửa sổ khác. Nên tắt mọi việc dùng GPU khác trước khi đo.
