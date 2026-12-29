# Decision Brief 0048: VEGAS thành ứng dụng trên PC, giai đoạn 1 (khung app, Hôm nay, Trò chuyện)

| | |
|---|---|
| **Ngày** | 2026-12-24 |
| **Trạng thái** | Trang, cửa sổ, phím tắt trên nhánh; đã thử với nhà giả lập. Contract không đổi. Chưa thử với Pi thật |
| **Dựa trên** | `docs/plan/2026-12-24-pc-app-rebuild.md` GĐ 1, `docs/review/2026-12-24-ui-motion-review.md` mục 6 việc 14, 15, 16, 18, brief 0047 |
| **Nhánh** | `claude/pc-app-phase1-66d4ad` |

## 1. Vấn đề

Giao diện web không còn hợp: chữ nhỏ, chuyển động không dừng, và phải mở trình duyệt. Chủ muốn mọi thứ nằm trong một app trên PC. Giai đoạn
này là khung app và hai màn dùng hằng ngày.

## 2. Cách làm

| # | Quyết định |
|---|---|
| D1 | **Một nguồn giao diện**: `dashboard/desk.html` + `dashboard/src/desk/` (React), Pi phục vụ như các trang khác, nginx không đổi. Mở bằng trình duyệt hay điện thoại vẫn chạy, chỉ thiếu phần giọng và cửa sổ. HUD, trang quản trị, màn mini giữ nguyên |
| D2 | **Cửa sổ là tiến trình riêng** (`pc-agent/appwindow.py`, pywebview + WebView2), nói chuyện với agent bằng JSON từng dòng qua stdin/stdout. Khác kế hoạch §2.3 ("một tiến trình"): WebView2 treo hay sập thì mic và giọng không dừng theo, và pywebview đòi luồng chính mà vòng mic đang giữ. Chỉ khởi động ở lần mở đầu, sau đó ẩn chứ không tắt nên mở lại tức thì. Agent mất thì cửa sổ tự thoát |
| D3 | **Cầu nối** `window.vegaDesk` (bản 1): `voice, stop, talk, mic, back, full, notify, settings` và hai sự kiện `vega:voice`, `vega:level`. Trạng thái lấy từ chính quả cầu nổi nên hai bên không lệch. Cửa sổ chỉ mở đúng địa chỉ của Pi: link ra ngoài mở bằng trình duyệt thường, không trang nào khác thấy cầu nối |
| D4 | **Pi không trả lời**: `offline.html` (đồng hồ, "Pi 4 mất liên lạc…"), thử lại mỗi 10 giây rồi tự vào. Pi chưa cập nhật thì nói thật là chưa có màn này |
| D5 | **Phím toàn cục** bằng `RegisterHotKey`: `Ctrl+Alt+V` (gọn → đầy đủ → ẩn) và `Ctrl+Alt+N` (nói, hoặc dừng). Kế hoạch chọn `Ctrl+Alt+Space`, nhưng trên PC này một app khác đã giữ. Đổi bằng `APP_HOTKEY`, `TALK_HOTKEY` |
| D6 | **Xác nhận khi cửa sổ ẩn**: cửa sổ gọn tự hiện lên, không cướp bàn phím, thay cho thông báo Windows hai nút của kế hoạch. Thông báo có nút cần đăng ký app với Windows (thêm thư viện); cửa sổ gọn làm được cùng việc với code sẵn có |
| D7 | **Token thiết kế** `packages/brand/tokens.json` → `tokens.css` và `pc-agent/tokens.py`: màu tối và sáng, cỡ chữ, khoảng cách, nhịp, bảng trạng thái giọng. Quả cầu nổi vẽ từ cùng bảng đó, hình không đổi một điểm ảnh. Chữ Segoe UI Variable, viết hoa đầu câu, nhỏ nhất 12 px. Nền sáng hay tối theo Windows |
| D8 | **Không số mẫu**: thiếu dữ liệu thì "—" kèm lý do. Không có broker thì trang trống, không chạy bản mô phỏng như HUD |
| D9 | Lệnh gửi từ app mang mã `APP-…` (HUD là `UI-…`), để đếm được chủ dùng app bao nhiêu |
| D10 | **Bố cục theo [docs/design.md](../design.md)** (chủ duyệt 24/12): câu lớn về việc tiếp theo, một dòng thời gian cho cả ngày, không đóng khung, không dãy đèn trạng thái. Thẻ Máy tính và Nhà rời khỏi Hôm nay: ổ đĩa đầy từ 90% thành một dòng cần để ý, máy tính hay Pi mất nối thành một dòng ở đầu màn; hai nút âm lượng còn trong Ctrl+K |

**AI và riêng tư:** trang không gọi AI. Câu gõ đi đúng đường của ô chat hiện có (`vega/system/command`), nên định tuyến của bộ não và gate áp dụng như
cũ. Lớp, hạn, chi tiêu đọc từ `GET /api/study` trên Pi, không qua AI nào. Dưới câu trả lời chỉ có nhãn khi có AI viết: ngay trên
máy của sếp hay trên cloud, theo nhật ký của bộ não.

## 3. Câu hỏi của kế hoạch §9 đã lấy theo mặc định

Dùng đề xuất của kế hoạch; đổi được:

- **Q2** vỏ app: pywebview. Trang không biết vỏ là gì ngoài `window.vegaDesk`; đổi vỏ là viết lại `appwindow.py`.
- **Q7** lúc đăng nhập Windows: chỉ quả cầu; app mở bằng `Ctrl+Alt+V` hoặc menu "Mở VEGAS" (chủ đồng ý 24/12, lộ trình ở PR 273). Đổi: gọi `app.open("show")` trong `desktop.start`.

## 4. Để lại cho giai đoạn sau

CPU, RAM và app dùng nhiều nhất của máy tính; số đo trong nhà; thanh kéo âm lượng (đang là hai lệnh trong Ctrl+K); danh sách trong câu trả lời thành bảng gọn (cần bộ não gửi dạng dữ liệu, contract mới); thẻ Bản tin; thẻ tìm hiểu và bản đồ trong chat; nút tắt đọc to; giữ
phím để nói; giờ còn lại của phiên Tập trung (cần contract mới, GĐ 2). Menu "Cài đặt" vẫn mở trang quản trị.

**Đã thêm sau giai đoạn 1: lời nhắc trên PC** (`pc-agent/remind.py`). Bộ não đọc lời nhắc, hạn nộp hay lớp sắp tới (`vega/system/events/announce`,
contract không đổi) thì PC hiện một thông báo Windows không tiếng, kể cả khi cửa sổ app đóng; bấm vào mở app ở Hôm nay. Có app toàn màn hình thì chờ tối đa
10 phút. Bộ não vẫn quyết định lúc nào nhắc, nên Tập trung giữ lời nhắc như cũ và vẫn báo lớp. Dữ liệu chỉ đi từ Pi tới PC, không qua AI, không vào log. Cần
triển khai Pi trước, vì `mosquitto/acl` phải cho pc-agent đọc tin này.

**Từ 2026-12-29, lời nhắc đọc thành tiếng:** lời nhắc hoặc lớp vừa tới giờ thì VEGAS đọc luôn trên PC (`agent.py` `say()`), chỉ khi không ai đang nói với
VEGAS. Lời nhắc bị lỡ, hoặc đã chờ sau app toàn màn hình, vẫn chỉ hiện chữ. Giọng đọc chạy trên PC, không lên cloud.

## 5. Đã thử

Với bộ não thật chạy cùng nhà giả lập, cửa sổ thật trên Windows 11 (2560×1440):

| Việc | Kết quả |
|---|---|
| Phím thật: mở, đầy đủ, ẩn, mở lại; thu nhỏ rồi gọi lại; Esc | Đúng thứ tự, đúng cỡ và chỗ cũ; ẩn xong bàn phím về lại app trước đó. Lần mở đầu khoảng 2 giây (lúc máy bận tới 8 giây), các lần sau tức thì |
| Pi tắt rồi bật; Pi tắt khi trang đang mở | Màn chờ, tự vào sau 10,2 giây; tải lại khi Pi tắt thì về màn chờ |
| Câu qua đường giọng nói và câu gõ | Cùng một dòng chat |
| Trạng thái giọng | Đang nghĩ → Đang trả lời → Nghỉ; Đang nghe; Sẵn sàng đếm ngược (đặt tay vì câu gõ không mở nghe tiếp) |
| `Ctrl+Alt+N` lúc đang đọc | Im và về Nghỉ trong 0,7 giây |

Chưa thử: gọi "Hey VEGAS" bằng giọng thật với app mới, Pi thật, điện thoại thật.
