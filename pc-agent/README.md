# pc-agent: "Hey Vegas" trên PC (M5.2)

Brief: `docs/decisions/0009-m5.2-wake-word.md`.

Chương trình Python nhỏ, luôn nghe mic của PC nhưng **chỉ trên máy**: một model wake word chờ chữ gọi VEGAS. Nghe thấy thì:

1. kêu "bíp", ghi câu lệnh tới khi bạn im lặng 0,7 giây (tối đa 20 giây; không nói gì trong 4 giây thì bỏ, không gửi gì);
2. chuyển thành chữ **ngay trên PC** (Whisper trên GPU và Zipformer trên CPU cùng nghe, `ear.pick` chọn; một bên lỗi thì còn bên kia; `docs/stt-local.md`). Âm thanh không bao giờ lên cloud: không nghe được thì VEGAS nói thật là chưa nghe được;
3. publish lệnh lên `vega/system/command` với `via: "voice"`, chờ câu trả lời;
4. sau 2 giây kể từ lúc sếp nói xong mà chưa có câu trả lời thì nói "Để em xem", một lần, rồi chờ tiếp. Câu này do giọng `VOICE_LOCAL` dựng
   sẵn trên PC lúc khởi động; chưa có giọng đó thì im, vì `vega-voice` có thể gửi chữ lên cloud. Câu trả lời tới thì nó dừng ngay;
5. đọc câu trả lời bằng Piper (`vega-voice`) ra loa PC; màn hình hiện câu hỏi và câu trả lời trong khung chat;
6. nghe tiếp 6 giây: câu tiếp theo không cần gọi lại. Trong lúc VEGAS đang đọc, agent không nghe.

`Ctrl+Alt+M` đóng mic thật sự (màn hình hiện **MIC OFF**), bấm lần nữa để mở. Rút mic thì màn hình hiện **NO MIC**, agent thử mở
lại mỗi 5 giây.

**Quả cầu VEGAS trên PC:** khi agent chạy, một quả cầu (vòng sóng khoảng 126 px) nổi đè lên mọi ứng dụng, mặc định ở góc phải dưới: nhiều
sợi sóng mảnh nằm sát nhau, chữ VEGΛS của logo ở giữa, cùng hình và màu với quả cầu trong app (`packages/brand/tokens.json`), có bản riêng cho nền sáng và
nền tối, tự đổi theo Windows. Ảnh các trạng thái: [nền tối](../docs/screenshots/desk/float-dark.png), [nền sáng](../docs/screenshots/desk/float-light.png). Kéo nó đi đâu thì lần sau nó vẫn ở đó. Quả cầu không
lấy focus, không hiện trên taskbar hay Alt+Tab; bấm ra ngoài vòng (kể cả quầng sáng) là bấm vào ứng dụng bên dưới. Hai trạng thái bất kỳ
khác nhau ở ít nhất hai trong ba thứ: hình, chuyển động, độ sáng (màu chỉ là thứ tư), nên liếc khoé mắt cũng phân biệt được; một dòng chữ
ngắn bên dưới gọi tên trạng thái (theo mục 5 bài đánh giá giao diện 2026-12-24):

| Trông thế nào | Nghĩa là |
|---|---|
| Vòng xám mảnh, không sóng, "Giọng nói tắt" | Mic chưa mở (agent đang khởi động) |
| Vòng xám mảnh có gạch chéo đỏ, "Mic tắt" | Sếp đã tắt mic (`Ctrl+Alt+M` hoặc menu) |
| Sóng nhỏ xanh dương, thở chậm 12 giây rồi đứng yên, không chữ | Nghỉ: chờ "Hey VEGAS". Đứng yên thì không vẽ gì nữa. Nghỉ quá 2 phút thì sóng mờ xuống 80 % (nền vẫn đặc), rê chuột hoặc có việc là sáng và thở lại |
| Sóng xanh dương, cung xanh bên ngoài chạy dần hết, "Sẵn sàng · 0:06" | Nói tiếp không cần gọi lại; cung và số là thời gian còn lại của `FOLLOW_UP_S` |
| Xanh ngọc, sóng uốn, gợn lan ra ngoài theo đúng âm lượng mic, "Đang nghe" | Đang ghi câu của sếp: sếp im thì gợn mờ đi |
| Tím, sóng nhẹ, sao chổi chạy quanh, "Đang nghĩ" | VEGAS đang hỏi bộ não |
| Tím, sóng to, gợn lan ra ngoài theo đúng giọng đang đọc, "Đang trả lời · chạm để dừng" | VEGAS đang đọc câu trả lời |
| Vòng xám có khấc đỏ, câu báo lỗi | Có chuyện cần sếp làm, ví dụ "Không thấy mic · sếp cắm lại giúp em" |

Tắt hiệu ứng động của Windows (Cài đặt → Trợ năng → Hiệu ứng hình ảnh → Hiệu ứng động) thì quả cầu giữ nguyên hình, kể cả gợn và
sao chổi, nhưng đứng yên; "Sẵn sàng" đếm ngược mỗi giây một lần. Quả cầu không vẽ khi khoá máy, khi màn tắt, hoặc khi một ứng dụng toàn màn
hình đang ở trước mà VEGAS không trò chuyện. Rê chuột lên thẻ trả lời thì thẻ ở lại cho tới khi chuột rời đi.

- **Chạm** khi VEGAS đang trò chuyện (nghe, nghĩ, trả lời, sẵn sàng): dừng ngay, im giọng, về nghỉ. Nói "thôi", "thôi dừng lại",
  "dừng", "đủ rồi" cũng vậy (chỉ khi cả câu chỉ có thế: "tắt đèn thôi" vẫn là lệnh). Lỡ nói lại "Hey VEGAS" khi đang sẵn sàng thì VEGAS
  chỉ nghe tiếp, không hỏi bộ não câu đó.
- **Chạm** khi đang nghỉ: mở một dòng nhỏ cạnh nó để gõ câu hỏi, Enter để hỏi. Esc, chạm lần nữa hoặc bấm ra chỗ khác để đóng. Câu
  trả lời hiện cạnh quả cầu vài giây rồi mờ đi, và VEGAS đọc nó như khi hỏi bằng giọng. Không có lịch sử chat.
- **Nói "Hey VEGAS" khi VEGAS đang đọc**: nó im và nghe sếp (`BARGE_IN`).
- **Nói chen, không cần câu gọi** (0054): VEGAS đang đọc mà sếp nói thì khoảng 1 giây sau nó im và nghe trọn câu. `echo.py` trừ giọng của
  chính nó ra khỏi mic. Chương trình khác đang phát tiếng (nhạc, phim) thì chỉ câu gọi mới dừng được, vì ca sĩ không phải là sếp.
- **Ngừng để nghĩ rồi nói tiếp**: mic vẫn nghe lúc VEGAS đang nghĩ. Nói tiếp thì hai nửa thành một câu; nói câu khác thì câu đó được trả lời.
- **Đang gọi điện trên máy** (Zalo, Teams, Discord, trình duyệt… đang dùng mic): trả lời xong VEGAS không chờ câu nói tiếp, chỉ câu gọi mới
  được nghe. Chương trình nào giữ mic mãi thì `agent.log` có tên nó: `… uses the microphone`.
- **Nhạc và phim nhỏ lại** (còn 20 %) lúc VEGAS nghe, nghĩ và đọc, rồi trở lại như cũ (`duck.py`).
- **Chuột phải** (trên quả cầu hoặc icon ở khay): Mở VEGAS (cửa sổ app), Cài đặt (trang quản trị, ngay trong cửa sổ đó), Dừng, Nghe sếp nói (bật tắt mic, như `Ctrl+Alt+M`),
  Thoát.

**Lời nhắc (`remind.py`):** bộ não nhắc việc, hạn nộp hay lớp sắp tới thì Windows hiện một thông báo không tiếng, kể cả khi cửa sổ app đóng; bấm vào mở
app ở Hôm nay. Có app toàn màn hình thì chờ tới khi nó đóng, rồi hiện mọi lời nhắc đã chờ trong một thông báo. Nội dung không vào `agent.log`.

**Khi sếp chơi game (`game.py`):** cứ 5 giây pc-agent nhìn từ bên ngoài xem có game không: tên chương trình trong danh sách (`PC_GAMES`), hoặc một
cửa sổ phủ kín màn hình và dùng từ 30% card đồ hoạ mà không phải trình duyệt, trình phát phim, cuộc gọi hay phần mềm dựng hình. Nó không mở tiến
trình của game, không đọc bộ nhớ, không móc phím hay chuột, không vẽ gì lên trên. Trong lúc chơi:

- Model AI rời card đồ hoạ qua API của chính Ollama; Ollama vẫn chạy. Sếp hỏi riêng thì model nạp lại để trả lời, rồi lại rời card trong một phút.
- **Nghe:** Whisper cũng rời card, Zipformer trên CPU nghe thay. Nó hiểu lệnh tiếng Việt thường, nhưng hay sai tên tiếng Anh ("Spotify", "Chrome").
- Quả cầu, viền sáng và hình vẽ ẩn hết. Không tiếng, trừ lời nhắc sếp đặt, giờ học và báo động. Câu hỏi về màn hình, cửa sổ, app đang mở bị từ chối.

Game đóng được một phút thì mọi thứ tự về như cũ, và Windows hiện một thông báo: lời nhắc và tin đã lỡ, cùng việc tiếp theo.

**Mở lại Ollama:** nói hoặc gõ "mở lại AI riêng" ("mở lại Ollama" cũng được), hoặc nút "Mở lại" ở Hệ thống. pc-agent mở nó bằng lối tắt trong Start menu và ép nó
chỉ nghe ở `127.0.0.1`. VEGAS không bao giờ tự mở. Lúc bộ cài `OllamaSetup` đang chạy thì nó báo "đang tự cập nhật" và không mở thêm lần nữa.

**Vừa đọc vừa chiếu (brief 0050):** câu trả lời có thẻ (tìm trên mạng, mở nhạc) thì các thẻ hiện ngay trên chương trình sếp đang dùng,
cạnh quả cầu, không khung, không nền, không lấy bàn phím (`cards.py`). Bấm ra ngoài thẻ thì chương trình bên dưới nhận. Thẻ phóng to
đúng lúc câu của nó được đọc; đọc xong thẻ ở lại 8 giây, lâu hơn nếu chuột còn ở trên. `Esc`, `Ctrl+Alt+N`, "Hey VEGAS" hoặc nút Dừng dừng cả tiếng lẫn
hình, và bài nhạc chưa mở thì không mở nữa. `Esc` chỉ bị giữ trong lúc chiếu. Đang chơi game, có chương trình toàn màn hình hoặc đã khoá
máy thì chỉ có tiếng. `SHOW=0` tắt hẳn phần hình.

**Bảng nổi (brief 0053):** bộ não gửi `vega/system/pc_panel` thì bảng (hôm nay, thời tiết, lời nhắc, đồng hồ đo, danh sách) bay ra từ
quả cầu, trong cùng cửa sổ trong suốt đó (`panel.py` kiểm, `cards.py` hiện). Bấm ×, `Esc` hay nói "tắt bảng" là mất, không thì nó tự
đi sau 10 đến 15 giây kể từ lúc VEGAS đọc xong; lời nhắc đứng 1 phút, tính từ lúc sếp có mặt ở máy. Thẻ của một câu trả lời thắng bảng.
Sắp đi thì viền sáng cháy dần. Bấm vào bảng là giữ lại, bấm lần nữa là thả. "Hiện lại bảng" mở lại bảng vừa rồi trong 10 phút.
Vòng hẹn giờ đứng cạnh quả cầu tới khi hết, đi theo quả cầu khi sếp kéo, tránh ra lúc chơi game rồi quay lại. Nút của bảng nói hộ sếp: "Nhắc lại
lời nhắc 3 sau 10 phút", "Xong lời nhắc 3", "Hủy hẹn giờ 9". Lời nhắc đã hiện thành bảng thì không hiện thông báo Windows nữa; bảng phải nhường chỗ
trước khi sếp xem xong thì thông báo hiện thay, ghi "chưa xem". Bảng có dữ liệu của sếp không lọt vào ảnh chụp và chia sẻ màn hình.

**Thẻ nhạc:** đổi bài thì hiện 6 giây (`music.py` đọc từ Windows: Spotify, YouTube trong trình duyệt…), hoặc khi sếp nói "mở thẻ nhạc", "đang phát
bài gì". Tên bài không ghi log, không gửi lên Pi. Cần thêm một gói, chưa cài thì chỉ là không có thẻ (`requirements.txt`).

**Cửa sổ VEGAS (brief 0048):** `Ctrl+Alt+V` mở cửa sổ gọn sát khay, bấm lần nữa thì đầy đủ, lần nữa thì ẩn; `Esc` đi ngược lại (đầy đủ → gọn
→ ẩn). Nút X chỉ ẩn nó; muốn tắt hẳn thì chọn Thoát ở menu. Cài đặt mở trong chính cửa sổ này; "Về VEGAS" hoặc nút X đưa nó về app. Nó nhớ chỗ và cỡ của từng kiểu. `Ctrl+Alt+N` để nói ngay không cần gọi "Hey VEGAS"; đang nghe
hay đang đọc thì phím đó là Dừng. Pi mất liên lạc thì cửa sổ hiện đồng hồ và tự thử lại mỗi 10 giây. Cửa sổ là một tiến trình riêng (`appwindow.py`), hỏng thì
mic và giọng vẫn chạy; lỗi của nó ghi ở `.webview\app.log`. Nền sáng hay tối theo Windows.

Mọi thứ đều là của Pi: câu gõ đi đường của giọng nói (MQTT lên bộ não), cửa sổ là trang Pi phục vụ, nên cài đặt đổi ở đây là đổi trên
Pi. Địa chỉ lấy từ `MQTT_URL` (`wss://<pi>/mqtt` → `https://<pi>/`); với `mqtt://` (chạy cục bộ) thì không có quả cầu. Cửa sổ dùng
WebView2 có sẵn trong Windows 11; cookie và vị trí quả cầu nằm trong `pc-agent\.webview`. Icon ở khay thường bị Windows 11 giấu sau mũi
tên ^, kéo nó ra ngoài nếu muốn luôn thấy. Icon là logo VEGAS (`packages/brand`): bản xanh đậm khi
thanh taskbar sáng, đọc theme lúc agent khởi động.

**Viền sáng:** khi bạn nói với VEGAS (sau "Hey Vegas") và khi VEGAS đọc câu trả lời, một viền xanh lượn sóng sáng lên quanh màn hình đang
dùng, phồng theo giọng nói, rồi mờ dần khi xong. Viền không nhận chuột, không lấy focus. Xem thử: `pc-agent\.venv\Scripts\python
pc-agent\glow.py` (8 giây).

**Khoá, ngủ, tắt PC (M14, brief 0020):** "khoá máy tính", "tắt máy tính"… hiện thẻ Confirm trên màn; bấm Confirm (hoặc nói "có") thì bộ
não gửi lệnh lên `vega/system/pc_power` và agent chạy nó (`power.py`). Agent bỏ lệnh retained, lệnh cũ hơn 30 giây, và chỉ chạy trên
Windows. Tắt máy chờ 60 giây: gõ `shutdown /a` để huỷ. Cần khởi động lại agent sau khi cập nhật, và ACL mới trên Pi (`topic read
vega/system/pc_power` cho user `agent`).

**Mở app, trang web, phím media (brief 0031):** "mở spotify", "mở youtube", "bài tiếp" → bộ não gửi `vega/system/pc_open`, agent
chạy nó (`opener.py`). App chỉ là tên trong bảng `APPS` của `opener.py` (giống `PC_APPS` của contract), không bao giờ là đường dẫn
từ tin nhắn; trang chỉ `https://`. Đổi đường dẫn một app bằng `PC_APP_<TÊN>` trong `.env`, ví dụ
`PC_APP_ZALO=C:\Users\bạn\AppData\Local\Programs\Zalo\Zalo.exe` (mặc định dùng URI `zalo:`, tuỳ bản Zalo có đăng ký hay không). Chương trình Windows (PowerShell, explorer, notepad…)
chạy bằng đường dẫn đầy đủ dưới `%SystemRoot%`; app chỉ có tên (`chrome.exe`, `wt.exe`…) được đổi ra đường dẫn đầy đủ từ một thư mục PATH
viết đầy đủ hoặc App Paths trước khi mở, không bao giờ tìm trong thư mục hiện tại.
Agent trả lời trên `vega/system/pc_open/result` (contract v17): mở được, app chưa cài (kiểm registry trước, nên Windows không bật
hộp lỗi hay Store), mở lỗi, lệnh cũ. Bộ não nói lại câu đó; không nghe gì sau 3 giây (`start` 5 giây, `file` 8 giây) thì nói "máy tính chưa trả lời". Chỉ agent
trên Windows trả lời (agent trên Pi 3 im lặng). Cần ACL mới trên Pi (`topic read vega/system/pc_open` và `topic write
vega/system/pc_open/result` cho user `agent`).

**Quản lý máy tính (contract v23):** bộ não hỏi trên `vega/system/pc_query` (`what`: `disks`, `apps`, `window`, `screen`,
`system`, `space`), agent trả lời trên `vega/system/pc_query/result` (`query.py`):

| `what` | Trả về |
|---|---|
| `disks` | Từng ổ (tối đa 26): ký tự, nhãn, loại (`fixed`, `removable`, `network`), tổng và còn trống (GB như Explorer), `health` từ `Get-PhysicalDisk` (`ok`, `warning`, `bad`, `unknown`). CD và ổ chưa sẵn sàng bị bỏ qua; ổ không trả lời trong 2 giây (ổ mạng mất kết nối) bị bỏ khỏi câu trả lời và không hỏi lại trong 5 phút. `health` (PowerShell, ~4 giây) được làm mới ngầm mỗi giờ, nên câu trả lời luôn nhanh; ngay sau khi agent khởi động có thể là `unknown` |
| `apps` | Tối đa 30 app **có cửa sổ trên màn**, tên thân thiện (FileDescription hoặc tên exe), RAM riêng của mọi process cùng app cộng lại, xếp giảm dần |
| `window` | App và tiêu đề của cửa sổ đang ở trước |
| `screen` | App, tiêu đề và chữ trên cửa sổ đang ở trước, đọc bằng OCR của Windows **ngay trên PC**, chỉ chụp chính cửa sổ đó (`PrintWindow`: thông báo hay cửa sổ nổi đè lên không bị chụp): ảnh chỉ nằm trong RAM, không ghi ra đĩa, không gửi đi; chỉ chữ được gửi |
| `look` (v26) | Như `screen`, cho câu hỏi về màn hình ("cái này là gì", brief 0046): từng dòng OCR kèm khung `[x, y, w, h]` (0–1000 theo cửa sổ, tối đa 150 dòng), vị trí con trỏ nếu nó nằm trên cửa sổ, và một ảnh JPEG ≤ 1280 px. Ảnh chỉ đi tới bộ não để gửi cho AI trên chính PC này (Ollama qua gate), không bao giờ lên cloud; `PC_SCREEN_PICTURE=off` giữ ảnh lại trên PC. Cửa sổ của pc-agent (ô hỏi, quả cầu) bị bỏ qua. Bộ não trả lời bằng `vega/system/pc_draw`: `overlay.py` khoanh vùng trên đúng cửa sổ đó bằng một lớp trong suốt, click xuyên qua, khoảng 6 giây rồi mờ đi |
| `system` | CPU %, RAM %, số giờ đã bật máy, pin % và cắm sạc (khi máy có pin) |
| `space` (v24) | Ổ cố định đầy nhất: tối đa 15 thư mục (hoặc file lớn ở gốc ổ như `hiberfil.sys`) chiếm chỗ nhiều nhất, GB: các thư mục cấp 1 của ổ, thư mục người dùng và các thư mục cấp 1 của nó, và các thư mục hay phình (`AppData\Local`, `Temp`, `Downloads`, `Packages`, `Windows\Temp`, `SoftwareDistribution`, `WinSxS`). Chỉ đọc. Không đi qua junction hay symlink, bỏ qua thư mục không có quyền, file OneDrive chỉ trên mây tính 0. Các thư mục được đo xen kẽ nhau; sau 5 giây trả phần đã đo với `partial:true` (số là mức tối thiểu), việc đo chạy tiếp ở nền tới 60 giây và được dùng lại 5 phút, nên hỏi lại sau ít phút sẽ đủ hơn. Thư mục lồng nhau được tính cả trong thư mục cha (`C:\Users` gồm cả `C:\Users\bạn`) |

`window`, `screen` và `look` trả `denied` khi màn đang khoá, khi app ở trước (tên, exe hoặc tiêu đề) có một chữ trong `PC_SCREEN_DENY` (mặc định các
trình quản lý mật khẩu: 1Password, Bitwarden, KeePass, LastPass…), hoặc khi `PC_SCREEN=off` trong `.env` (tiêu đề cửa sổ cũng có thể
lộ điều riêng tư). Cửa sổ ẩn danh hay khách của trình duyệt, trang ngân hàng và ví cũng `denied` (brief 0051); số thẻ, OTP, mật khẩu có ghi rõ thì
thay bằng "•••". Không có cửa sổ nào ở trước thì cả hai trả chuỗi rỗng. OCR đọc tiếng Việt khi máy
có gói OCR tiếng Việt, không thì đọc tiếng Anh (chữ Việt mất dấu). Cài gói (PowerShell **quản trị**):
`Add-WindowsCapability -Online -Name 'Language.OCR~~~vi-VN~0.0.1.0'`. Chữ từ PC (tiêu đề, chữ trên màn, nhãn ổ) là dữ liệu không tin
cậy với bộ não: agent bỏ ký tự điều khiển và cắt đúng giới hạn (60, 200, 3000 ký tự, đếm như zod). Log chỉ ghi loại câu hỏi, không
bao giờ ghi tiêu đề hay chữ trên màn. Như `pc_open`: bỏ câu hỏi retained, cũ hơn 30 giây, sai dạng (thừa khoá, `id` sai mẫu) và chỉ
agent trên Windows trả lời; câu hỏi không có `id` hợp lệ thì không làm gì. Mỗi câu hỏi chạy ở luồng riêng, không chặn MQTT, có hạn giờ
(`screen` 6 giây, loại khác 4 giây; bộ não chờ 8 và 5 giây): quá hạn thì trả `failed`. Cửa sổ thu nhỏ: chữ rỗng; cửa sổ treo: `failed`;
cửa sổ lớn hơn 4096 px được thu nhỏ trước khi OCR. Đo trên PC này: `window` và `apps` dưới 20 ms, `screen` 0,1–0,4 giây, `system`
0,5 giây (đo CPU trong 0,5 giây), `disks` dưới 20 ms (1,5 giây cho câu đầu tiên ngay khi agent vừa khởi động).

**Mở phần mềm bất kỳ (v23):** `vega/system/pc_open` nhận thêm `{"start": "<tên>"}` (chữ, số, cách, `._+&'-`, từ 2 tới 60 ký tự). Agent chỉ
tìm tên đó trong các shortcut `.lnk` của Start Menu (`%APPDATA%\Microsoft\Windows\Start Menu\Programs` và
`%ProgramData%\...\Programs`), không phân biệt hoa thường và dấu: khớp đúng cả tên trước; không có thì, với tên từ 3 chữ trở lên,
lấy tên bắt đầu bằng nó nếu chỉ đúng một tên như vậy (`vis` → Visual Studio Code; `power` khi có cả PowerPoint và PowerShell → không
đoán, trả `not_installed`; `s` không bao giờ mở Services). Thư mục công cụ hệ thống (Administrative Tools, Windows Tools, System
Tools…) không bao giờ được tìm. Không có `.lnk` nào đúng cả tên thì app Store (Notepad, Calculator, Photos… của Windows 11) trong
`Get-StartApps` (không hiện console; đọc một lần khi agent kết nối và làm mới ở nền khoảng 8 phút một lần, hạn 30 s vì PowerShell lúc mới đăng nhập có khi mất 8–15 s; lỗi thì giữ danh sách cũ: lệnh mở không bao giờ chờ PowerShell, trừ lần đầu khi chưa có danh sách, tối đa 4 s) được xét chung một luật với `.lnk`, chỉ nhận AppID đúng mẫu app đóng gói
(`Tên_mã13kýtự!App`), rồi mở bằng `explorer.exe shell:AppsFolder\<AppID>` (danh sách đối số, không qua shell). Chuỗi trong
tin nhắn không bao giờ được chạy như đường dẫn hay lệnh; shortcut gỡ cài đặt (tên có `Uninstall`, `Remove`, `Gỡ bỏ`, `Gỡ cài đặt`…) không bao giờ được chọn, cả shortcut trỏ tới chương trình đã bị xoá (agent đọc đích trong file `.lnk`, Windows sẽ không bật hộp
"Problem with Shortcut"); hai shortcut trùng tên thì chọn cái còn dùng được. Không thấy thì
trả `not_installed`.

**Mở tài liệu theo tên (v28):** `vega/system/pc_open` nhận thêm `{"file": "<tên>"}` (cùng mẫu chữ với `start`). Agent tìm trong Desktop,
Documents, Downloads (đúng chỗ cả khi OneDrive hay chủ đã dời chúng) và các thư mục trong `PC_FILE_DIRS` của `.env`, kể cả thư mục con,
rồi mở file **mới sửa nhất** có tên chứa các từ đó liền nhau, không phân biệt hoa thường và dấu: "báo cáo lab" thấy `BaoCaoLab2_An.pdf`
và `Báo cáo lab 1.docx`, "lab" không thấy `label.pdf`. Chỉ `pdf docx xlsx pptx txt md csv png jpg`; không bao giờ mở chương trình,
shortcut, trang html, file có macro, kể cả tên hai đuôi (`x.exe.pdf`). Không đi qua symlink hay junction, và đường dẫn thật được kiểm
lại trước khi mở. Một lệnh xem tối đa 50.000 file trong 3 giây; quá mức đó thì mở file mới nhất đã thấy và ghi log là chưa xem hết. Không
thấy: `not_found`. Tên file và đường dẫn không vào log, không gửi về bộ não. Mở bằng `os.startfile`, như bấm đúp, không qua shell.

Cần ACL mới trên Pi cho user `agent`: `topic read vega/system/pc_query` và `topic write vega/system/pc_query/result`; cài thư viện mới
(`pc-agent\.venv\Scripts\pip install -r pc-agent\requirements.txt`) và khởi động lại agent.

**Trạng thái agent (contract v24):** khi kết nối, agent trên Windows gửi `vega/system/pc_state` (retained)
`{"v":1,"online":true,"ts","agent","contract":24,"host"}`; Last Will là `{"v":1,"online":false}` (retained), nên bộ não biết ngay
khi agent bị tắt ngang hay mất mạng; dừng êm (Ctrl+C) thì agent tự gửi `online:false`. Agent trên Pi 3 không gửi gì ở đây.
ACL: `topic write vega/system/pc_state`. Thiếu dòng này, mosquitto từ chối kết nối có Last Will đó: agent thử lại không có Will
(giọng nói và lệnh vẫn chạy, nhưng không có `pc_state` nên bộ não coi PC là tắt); thêm ACL trước khi khởi động lại agent.

**Đóng app, âm lượng (contract v24, `control.py`):** `vega/system/pc_close` `{"v","ts","id","app"}` (tên như `start`, 2–60 ký tự)
đóng **êm** mọi cửa sổ trên màn của app có tên khớp trọn (bỏ dấu, hoa thường) với tên `apps` trả về (FileDescription) hoặc tên exe, hay là một khoá của `APPS` (`edge`, `word`, `vscode`, `terminal`, `settings`,
`calculator`… như bộ não gửi) thì khớp exe của khoá đó (`msedge`, `winword`, `code`, `WindowsTerminal`, `SystemSettings`, `CalculatorApp`…):
agent gửi `WM_CLOSE` như bấm nút X, nên tài liệu chưa lưu vẫn hỏi lưu; **không bao giờ** terminate hay kill process. Cửa sổ của
chương trình hệ thống (explorer, dwm, winlogon, csrss, lsass, services, svchost…) hay của chính agent, và cửa sổ console hay terminal (`ConsoleWindowClass`, Windows Terminal, cmd, PowerShell…: WM_CLOSE dừng ngay
mọi thứ chạy trong đó, không hỏi): trả `denied`, không đóng gì.
Không có cửa sổ nào khớp: `not_running`; app chạy quyền quản trị (Windows không cho gửi tin) hay quá 4 giây: `failed`. Trả lời
trên `vega/system/pc_close/result`. `vega/system/pc_volume` `{"v","ts","id","level":0–100}` hoặc `{"v","ts","id","mute":bool}`
đặt âm lượng master của loa mặc định qua Windows Core Audio (ctypes, không cần thư viện mới); trả lời trên
`vega/system/pc_volume/result` (`failed` nếu quá 2,5 giây, vì bộ não chỉ chờ 3 giây; `stale`, `invalid`). Cả hai bỏ lệnh retained, cũ hơn 30 giây, sai dạng, và chỉ agent trên
Windows trả lời. ACL: `topic read vega/system/pc_close`, `topic write vega/system/pc_close/result`, `topic read
vega/system/pc_volume`, `topic write vega/system/pc_volume/result`.

## Cài và chạy (Windows)

Cần: Python 3.10+ (`py -3`), PC đang bật Tailscale (bộ não, broker và Piper chạy trên Pi), và model "Hey Vegas" (mục dưới).

1. Trên Pi: `cd ~/vega && git pull && sudo ./infra/pi/setup.sh` (tạo user MQTT `agent`), rồi lấy mật khẩu:
   `sudo grep MQTT_AGENT_PASS ~/vega/infra/pi/.env`.
2. Trong `pc-agent\.env` (script dưới chép từ `.env.example` nếu chưa có): thay `<tailnet>` bằng tên Pi trong Tailscale, dán mật khẩu vào
   `MQTT_PASS=`. Mật khẩu này là bí mật: chỉ để trong `.env` (git bỏ qua file này).

```powershell
powershell -ExecutionPolicy Bypass -File pc-agent\install-windows.ps1
```

Script tạo `pc-agent\.venv`, cài thư viện, chép `.env.example` thành `.env`, rồi đăng ký task **VEGAS pc-agent** chạy ẩn mỗi lần
đăng nhập Windows và chạy luôn. Log: `pc-agent\agent.log`. Gỡ: thêm `-Uninstall`.
Mỗi lượt nói có một dòng `times`, chỉ có số: chờ hết câu, nghe ra chữ, bộ não, tiếng đầu tiên của giọng, và cả lượt.

Chạy tay (thấy log ngay, Ctrl+C để dừng). Dừng task trước để hai bản không cùng nghe mic:

```powershell
Stop-ScheduledTask -TaskName 'VEGAS pc-agent'
pc-agent\.venv\Scripts\python pc-agent\main.py
```

Lần chạy đầu tải model của openWakeWord (vài MB, từ GitHub của dự án) vào thư mục của thư viện.

## Cấu hình: `pc-agent\.env`

| Biến | Mặc định | |
|---|---|---|
| `WAKE_MODEL` | `hey_jarvis` | File của bạn (`.env.example`: `models/hey_vegas.onnx`) hoặc tên model có sẵn (`hey_jarvis`, `alexa`, `hey_mycroft`, `hey_rhasspy`) |
| `WAKE_THRESHOLD` | `0.5` | 0–1. Cao hơn: ít thức nhầm hơn nhưng phải nói rõ hơn |
| `FOLLOW_UP_S` | `6` | Số giây nói tiếp không cần gọi lại (đặt 30 để trò chuyện liên tục). Nói "tạm biệt", "bye" thì phải gọi lại |
| `BARGE_IN` | `1` | Nói "Hey VEGAS" lúc VEGAS đang đọc thì nó im và nghe. `0` để tắt. Log ghi điểm cao nhất của câu gọi trong lúc đọc |
| `BARGE_THRESHOLD` | `0` | Ngưỡng riêng cho lúc VEGAS đang đọc, nếu cao hơn `WAKE_THRESHOLD` (`0`: dùng `WAKE_THRESHOLD`) |
| `HOTKEY` | `ctrl+alt+m` | Phím đóng/mở mic, xin Windows như hai phím dưới (không móc bàn phím). Để trống để tắt |
| `APP_HOTKEY` | `ctrl+alt+v` | Phím mở cửa sổ VEGAS: gọn, đầy đủ, ẩn. Để trống để tắt |
| `SHOW` | `1` | Vừa đọc vừa chiếu các trang của câu tìm trên mạng, hoặc bìa bài nhạc, cạnh quả cầu. Esc để dừng. `0`: chỉ đọc |
| `PANELS` | `1` | Các bảng nổi cạnh quả cầu (brief 0053). `0`: không bảng nào, lời nhắc lại là thông báo Windows |
| `MUSIC_CARD` | `1` | Thẻ nhạc tự hiện khi đổi bài. `0`: chỉ hiện khi sếp hỏi |
| `TALK_HOTKEY` | `ctrl+alt+n` | Phím nói ngay, hoặc dừng. Để trống để tắt. App khác đã giữ phím thì `agent.log` ghi `no hotkey` |
| `MQTT_URL` | `mqtt://127.0.0.1:1883` | Broker. Với Pi qua Tailscale: `wss://vega.<tailnet>.ts.net/mqtt` |
| `MQTT_USER`, `MQTT_PASS` | trống | Với Pi: `agent` và `MQTT_AGENT_PASS` của Pi. User này chỉ gửi được lệnh và trạng thái mic |
| `VEGA_STT_URL` | `http://127.0.0.1:8091/voice/stt` | `/voice/stt` của bộ não: chỉ `bench_stt.py` dùng để so (agent không gửi giọng đi đâu) |
| `STT_SERVE` | trống | `IP-Tailscale-của-PC:8092`: PC nghe hộ bộ não (nút mic dashboard, tin thoại Telegram), không lên cloud (`docs/stt-local.md`). Không bao giờ `0.0.0.0` |
| `STT_SERVE_ALLOW` | trống | IP Tailscale của Pi 4 (nhiều IP cách nhau bằng dấu cách); máy khác bị từ chối |
| `STT_SERVE_TOKEN` | trống | Từ 16 ký tự, trùng `STT_API_KEY` trong `brain.env` của Pi. Thiếu thì không mở |
| `HF_HUB_OFFLINE` | `1` | Model giọng nói chỉ nạp từ đĩa, không hỏi huggingface.co. `0` để tải lần đầu (giọng VieNeu mới) |
| `VEGA_TTS_URL` | `http://127.0.0.1:5002/voice/tts` | `vega-voice`. Để trống: chỉ hiện chữ, không đọc |
| `VOICE_LOCAL` | trống | Giọng VieNeu-TTS đọc ngay trên PC (`pip install vieneu`), ví dụ `Hải Đăng`. Nói ngay sau ~0.2 s, đọc được câu lẫn Anh–Việt. Khi đang nạp (~7 s lúc khởi động) hoặc lỗi thì `vega-voice` đọc |
| `VOICE_ROBOT` | `0.6` | Màu robot của `VOICE_LOCAL` (vang kim loại + rè): 0 = giọng gốc, 1 = rất robot |
| `PC_SCREEN` | `on` | `off`: không bao giờ đọc màn hình hay tiêu đề cửa sổ (`pc_query` `screen` và `window` trả `denied`) |
| `PC_SCREEN_DENY` | các trình quản lý mật khẩu | Danh sách cách nhau bằng dấu phẩy; có chữ nào trong tên app, exe hoặc tiêu đề cửa sổ ở trước thì không đọc màn. Để trống: không chặn app nào |
| `PC_GAMES` | VALORANT, League of Legends, CS2, Dota 2, PUBG, GTA V, Roblox, Fortnite, Genshin | Tên chương trình của game (như trong Task Manager, mục Details), cách nhau bằng dấu phẩy. Đặt là thay cả danh sách |
| `PC_NOT_GAMES` | trống | Chương trình toàn màn hình, nặng card đồ hoạ nhưng không phải game; thêm vào danh sách có sẵn |
| `PC_SCREEN_PICTURE` | `on` | `off`: `look` chỉ gửi chữ và khung, không gửi ảnh cửa sổ (AI trả lời kém hơn với hình, game) |

`mic_check.py` hiện mức mic và điểm của từng model trong `models/` sau mỗi câu nói. `record_wake.py` thu giọng bạn ("Hey Vegas" và câu khác) vào `voice_clips/` để train lại model. Các file này là giọng của bạn: đừng commit.

## Huấn luyện "Hey Vegas"

Model đang dùng, bản v16 và số đo trước/sau: [`docs/wake-word.md`](../docs/wake-word.md). Dưới đây là cách làm model đầu tiên.

openWakeWord có notebook huấn luyện tự động chạy trên Google Colab (miễn phí). Dữ liệu là giọng tổng hợp, bạn **không cần ghi âm**.

1. Mở phần **Training New Models** trong README của [openWakeWord](https://github.com/dscripka/openWakeWord#training-new-models),
   bấm link notebook huấn luyện tự động để mở nó trên Colab.
2. Chọn **Runtime → Change runtime type → GPU** (nhanh hơn nhiều).
3. Ở ô cấu hình, đặt cụm từ là `hey vegas` (chữ thường, đọc kiểu tiếng Anh). Giữ các thông số khác như mặc định.
4. **Runtime → Run all**. Chờ khoảng 1 giờ.
5. Tải file `.onnx` mà notebook tạo ra, đổi tên thành `hey_vegas.onnx`, đặt vào `pc-agent\models\`.
6. Trong `pc-agent\.env`: `WAKE_MODEL=models/hey_vegas.onnx`, rồi chạy lại agent (hoặc khởi động lại task).
7. Thử: mở YouTube hoặc TV 1 giờ cạnh mic. Thức nhầm quá 1 lần thì tăng `WAKE_THRESHOLD` (0.6, 0.7…). Chữ "Vegas" hay có trên
   TV (Las Vegas), nên bước này quan trọng.

"VEGAS ơi" chưa chắc nhận đúng vì notebook dùng giọng tổng hợp tiếng Anh (brief 0009, câu hỏi mở 2).

## Nghe offline, giọng chủ, sự kiện âm thanh (M12, M13)

Brief: `docs/decisions/0023-m12-m13-voice-ear.md`, `docs/stt-local.md`. Mỗi phần tự bật khi có model trong `models\`. Mọi model chạy
trong RAM, không ghi âm thanh xuống đĩa. `install-windows.ps1` cài thư viện và tải hai model STT.

| Phần | Model (k2-fsa sherpa-onnx, GitHub Releases) | Đặt ở |
|---|---|---|
| STT chính (GPU) | Hugging Face `mobiuslabsgmbh/faster-whisper-large-v3-turbo` (1,6 GB; `pip install faster-whisper nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*"`) | `models\whisper\` |
| STT dự phòng (CPU) | `asr-models/sherpa-onnx-zipformer-vi-30M-int8-2026-02-09.tar.bz2` (25 MB) | giải nén thành `models\stt-vi\` |
| Nhận giọng chủ | `speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx` (26 MB) | `models\speaker.onnx` |
| Sự kiện âm thanh | `audio-tagging-models/sherpa-onnx-ced-tiny-audio-tagging-2024-04-19.tar.bz2` (27 MB, dùng `model.int8.onnx` 6 MB) | giải nén thành `models\ced-tiny\` |

Link đầy đủ: `https://github.com/k2-fsa/sherpa-onnx/releases/download/<tên ở cột giữa>`. Cài thư viện: `pc-agent\.venv\Scripts\pip install sherpa-onnx`.

- **STT:** Whisper large-v3-turbo trên GPU (lỗi 4,8 %, 0,55 s, thêm ~1 GB bộ nhớ GPU), Zipformer trên CPU khi Whisper lỗi (6,2 %,
  0,04 s). Không bao giờ gửi lên cloud; `agent.log` ghi engine nào đã nghe (không ghi chữ). Xoá `models\whisper` để chỉ dùng CPU. Đo tỉ lệ
  lỗi từ và độ trễ: thu câu lệnh thành `DIR\*.wav` (16 kHz mono) kèm `DIR\transcripts.tsv` (`tên.wav<Tab>câu đã nói`), rồi
  `pc-agent\.venv\Scripts\python pc-agent\bench_stt.py DIR` (nó hỏi cả Groq để so: chỉ dùng câu không riêng tư).
- **Giọng chủ:** nói "Hey VEGAS, thu giọng của tôi", hoặc bấm **Thu giọng** trong Cài đặt › Giọng nói. VEGAS hiện và đọc từng câu (8 câu), sếp đọc
  lại sau tiếng bíp; câu nhỏ quá hay ngắn quá thì VEGAS nói ngay. Cuối cùng sếp nói thử một câu bất kỳ: VEGAS nhận ra thì mới lưu, dùng luôn, không cần
  khởi động lại. Lần đầu nó tải `models\speaker.onnx` (28 MB, kiểm tra SHA-256). Xoá: "xoá giọng của tôi", hoặc nút **Xoá giọng**. Đã thu rồi thì
  chỉ giọng của sếp ra lệnh thu lại hay xoá được; nút trong Cài đặt thì luôn được. Bản thu chỉ ở trong RAM. Đang chơi game thì em không thu; game mở giữa chừng thì em dừng, không lưu gì.
  Không có agent (tai trên Pi 3) thì chạy `pc-agent\.venv\Scripts\python pc-agent\enrol.py`. Cả hai chấm
  giọng sếp với các giọng VieNeu-TTS có sẵn trên máy (hoặc `--others DIR`), chọn ngưỡng cao hơn mọi giọng khác ít nhất 0,02 (từ chối ít câu của sếp nhất trong số đó) và ghi `models\owner_voice.json`
  (vector giọng, không phải âm thanh). Từ đó mỗi lệnh mang `speaker`; giọng lạ chỉ hỏi được giờ, thời tiết, cảm biến (bộ não chặn phần
  còn lại). Xoá file để tắt.
- **Sự kiện âm thanh:** tắt mặc định. Bộ não bật khi bạn vắng nhà, hoặc khi bạn nói "bật nghe âm thanh" ("tắt nghe âm thanh" để tắt).
  Nghe báo khói hoặc báo cháy, chuông cửa, gõ cửa, kính vỡ, nước chảy hơn 1 phút, còi xe → màn Alert, điện thoại, log. Màn hình hiện
  `MIC: WAKE` / `MIC: EVENTS`.

## Test

```bash
python -m unittest discover pc-agent         # không cần mic hay model: âm thanh giả
PC_AGENT_PYTHON=pc-agent/.venv/Scripts/python npm test   # thêm test tích hợp: agent thật đọc fixtures/hey-jarvis-bat-den.wav
```

`fixtures/hey-jarvis-bat-den.wav` là Piper đọc "Hey Jarvis! … Bật đèn phòng khách." (16 kHz mono).
