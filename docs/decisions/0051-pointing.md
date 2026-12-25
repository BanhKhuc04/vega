# Decision Brief 0051: VEGAS biết con chuột đang trỏ vào cái gì

| | |
|---|---|
| **Ngày** | 2026-12-26 |
| **Trạng thái** | Code và test trên nhánh, đã đo trên PC của sếp (mục 3), chưa chạy qua Pi |
| **Dựa trên** | 0046 (`pc_query look`, `screen_ask`, `screen_read`, `pc_draw`), 0043 (dữ liệu của sếp chỉ AI trên PC xử lý) |
| **Sửa** | Contract v32: `look` thêm trường tuỳ chọn `under` |
| **Nhánh** | `claude/pointing` |

## 1. Vấn đề

Sếp trỏ vào một nút, một dòng, một ảnh rồi hỏi "cái này là gì", "dịch chỗ này", "đọc đoạn này". Hôm nay `look` chỉ đưa cho AI
dòng OCR gần con chuột nhất. OCR trên PC chỉ có tiếng Anh nên chữ Việt bị méo ("Đăng ký học" thành "Dång kV hoc"), nút chỉ có hình thì
không có chữ nào, và đọc nguyên văn một đoạn cũng phải qua AI (17–40 s theo 0046).

## 2. Quyết định

| # | Quyết định |
|---|---|
| P1 | **Hỏi Windows trước, OCR sau.** `pointer.under(x, y, cửa sổ)` hỏi Windows UI Automation (thứ trình đọc màn hình dùng) phần tử dưới con chuột: loại, tên, đoạn chữ, khung. Gọi bằng `ctypes`, không thêm thư viện. Khi Windows chỉ trả về "cả trang" (PDF, trang lồng trong trang) thì tự đi xuống cây phần tử tới thứ nhỏ nhất dưới con chuột. Không có tên hay chữ thì AI dựa vào dòng OCR gần con chuột nhất, như 0046 |
| P2 | **Không có đường mới.** `under` là một trường của `look`, chạy trong cùng lần hỏi; `screen_ask`, `screen_read`, `pc_draw` giữ nguyên. Chỉ đọc khi sếp hỏi, không có vòng lặp theo dõi chuột |
| P3 | **Cửa sổ dưới con chuột** được đọc khi nó khác cửa sổ phía trước (hai cửa sổ cạnh nhau), trừ cửa sổ của VEGAS và các lớp phủ mà cú bấm đi xuyên qua. Trỏ ra nền màn hình thì vẫn đọc cửa sổ phía trước |
| P4 | **Không đọc**: ô mật khẩu, cửa sổ riêng tư (InPrivate, Ẩn danh), trang ngân hàng và ví. Tiêu đề và dấu của trình duyệt được kiểm trước, rồi địa chỉ trang trong trình duyệt (dù chuột ở đâu trong cửa sổ), rồi ô mật khẩu; cả ba trước khi chụp ảnh hay OCR, và đều trả `denied`. Áp cho cả `screen`; `window` kiểm tiêu đề và dấu. Trước đây (0046) cửa sổ riêng tư vẫn đọc được: đã đóng. Trình duyệt trả lời quá 1,5 s thì cả lần hỏi báo lỗi, không đọc bừa |
| P4a | **Dấu của cửa sổ ẩn danh.** Tiêu đề cửa sổ Chrome giống hệt nhau ở chế độ thường, ẩn danh và khách. Tên mà Chrome nói với trình đọc màn hình (`BrowserRootView`) thì có thêm "(Ẩn danh)" hay "(Khách)" ở cuối: so hai tên, nên không phụ thuộc ngôn ngữ. Trình duyệt nhân Chromium không cho tên đó thì từ chối |
| P4b | **Chữ sếp không thấy thì không tin.** Trang có thể nói với trình đọc màn hình lời khác với lời đang hiện (chữ trắng 1px, nút "Xoá" tự xưng "An toàn"). Chữ Windows cho phải khớp với chữ OCR đọc được ở đó; không khớp thì bỏ `under`, AI dựa vào dòng OCR và ảnh |
| P4c | **Mã và số thẻ ở lại PC.** Số thẻ (đúng Luhn), OTP, CVV, số tài khoản, "mật khẩu: …" bị thay bằng "•••" trong mọi dòng của `look` và `screen`; có một dòng như vậy thì không gửi ảnh. Ô nhập một dòng chỉ gửi tên, không gửi nội dung; ô có tên kiểu mật khẩu, OTP, số thẻ thì `denied`. Không dùng nguyên `levelOf`: nó coi "pin điện thoại" và mọi số dài là bí mật, sếp sẽ không hỏi được bài đọc nào có các từ đó |
| P5 | **Hỏi về chính đoạn chữ** ("dịch chỗ này", "đọc đoạn này", "tóm tắt chỗ này") khi Windows cho từ 25 ký tự: AI trên PC chỉ nhận đoạn đó, không ảnh, không dòng nào khác. Tiếng đích của bản dịch do code chọn: tiếng sếp nói, không nói thì sang tiếng Việt, chữ đã là tiếng Việt thì sang tiếng Anh |
| P6 | Chữ lấy được là nội dung ngoài: gói bằng `wrapExternal`, sau đó lượt hỏi bị khoá, không công cụ nào chạy (như 0046). Không lên cloud, không vào log |
| P7 | Đang chơi game thì `look` bị từ chối trước khi chạm vào cửa sổ nào (`query.handle`, đã có). `under` chỉ được gọi từ trong `look`, nên không bao giờ hỏi tới cửa sổ game |

Đã xem: rjdotdev/rakazo PR 61 (Apache-2.0) cho ý đi xuống cây phần tử và bỏ qua lớp phủ; Abhishek764/opensky (MIT) đọc cả cửa sổ thành danh
sách nút, không cần cho việc này. Viết lại bằng code của mình, không chạy hay chép code của họ, không thêm thư viện nào.

## 3. Số đo

Ngày 2026-12-26, PC của sếp (Windows 11, 2560×1440, 100 %), VALORANT không chạy. Phần mềm thật, nội dung mẫu, hồ sơ trình duyệt tạm, mở
trên một desktop Windows ẩn nên không đụng tới việc sếp đang làm. Mỗi phần mềm 20 điểm chọn bằng mắt từ ảnh chụp, đáp án ghi trước. Điểm
được đưa thẳng vào hàm, chuột thật không di chuyển. Ngưỡng để làm tiếp: 16/20.

| Phần mềm | Windows cho đúng | Thêm dòng OCR gần nhất | ms, trung vị | ms, lâu nhất |
|---|---|---|---|---|
| File Explorer | 20/20 | 20/20 | 33 | 61 |
| App VEGAS (trang `/desk.html` trong cùng loại cửa sổ WebView2) | 19/20 | 19/20 | 49 | 139 |
| PDF trong Edge | 19/20 (12 trước khi đi xuống cây) | 19/20 | 35 | 195 |
| Edge, trang web | 18/20 | 20/20 | 25 | 209 |
| VS Code | **6/20** | 18/20 | 188 | 217 |
| **Tổng** | **82/100** | **96/100** | | |

- "Đúng" của Windows là có nguyên văn chữ mong đợi, đủ dấu. "Đúng" của OCR là đúng dòng, giống ít nhất 60 % chữ cái khi bỏ dấu: đủ để biết
  sếp trỏ vào đâu, **không** đủ để đọc nguyên văn tiếng Việt.
- **VS Code không đạt ngưỡng nếu chỉ dựa vào Windows**: phần soạn thảo không cho đọc chữ khi chế độ trình đọc màn hình của nó tắt (mặc
  định). Danh sách file, tab, nút thì đúng. Code trong đó vẫn trả lời được qua OCR và ảnh, như 0046.
- Hai điểm trượt còn lại: ô lệnh của app VEGAS trả về tên "Ô lệnh" thay vì dòng gợi ý; chữ vẽ trong hình của PDF chỉ trả về "Unlabeled graphic".

Cả lần `look` (Windows, ảnh, OCR) mất 157–754 ms. Chạy `query.look` thật trên các cửa sổ mẫu: ô mật khẩu, InPrivate, trang có địa chỉ ngân
hàng (chuột trên trang, trên thanh công cụ, ngoài cửa sổ) đều bị từ chối; ô nhập bên cạnh ô mật khẩu đọc được; hai cửa sổ cạnh nhau thì
đọc đúng cửa sổ dưới con chuột.

AI trên PC (`qwen3.5:4b`, đã nạp sẵn), gọi bằng đúng lời nhắc của bộ não, mỗi câu một lần:

| Câu hỏi | Thời gian | Kết quả |
|---|---|---|
| "dịch chỗ này", đoạn tiếng Việt | 5,3 s | Dịch sang tiếng Anh, đúng |
| "dịch chỗ này", đoạn tiếng Anh | 3,9 s | Dịch sang tiếng Việt, đúng |
| "dịch cái này sang tiếng Nhật" | 5,5 s | Ra tiếng Nhật, thiếu ý cuối câu ("thành thức ăn cho cây") |
| "đọc đoạn này" | 5,7 s | Nguyên văn |
| "tóm tắt chỗ này" | 9,1 s | Đúng chủ đề nhưng thêm ý không có trong đoạn |
| "cái này là gì", nút chỉ có hình mũi tên | 15,6 s (có ảnh) | Đúng tên nút; còn gọi sếp là "bạn" và đọc cả phần đánh dấu |
| Cách cũ (v31), "dịch chỗ này sang tiếng Anh" | 4,3 s | Không dịch, chỉ hứa sẽ dịch |

Chưa đo: Word (không mở để khỏi chạm tài khoản Office của sếp), Chrome, màn hình phóng 125–150 %, nhiều màn hình, và cả đường qua Pi.

## 4. Contract v32

`pcData.look.under`, tuỳ chọn: `{kind ≤ 20, name? ≤ 200, text? ≤ 600, b: [x, y, w, h]}`, có ít nhất `name` hoặc `text`; khung theo 0–1000 của
cửa sổ như các dòng OCR. `denied` thêm nghĩa: cửa sổ riêng tư, ngân hàng, ô mật khẩu. Không topic mới, không đổi ACL.

**Thứ tự triển khai:** schema `strict`, nên bộ não trên Pi lên v32 **trước** pc-agent, nếu không mọi câu trả lời `look` bị bỏ.

## 5. Còn lại

- **"Đọc đoạn này" không qua AI**: khi Windows đã cho nguyên văn thì đọc luôn, không chờ. Cần ba dòng trong `brain/src/agent.ts` (nhóm giọng
  nói đang giữ file); bản vá đã chạy test nằm trong thư mục ghi chú chung.
- Nghiệm thu trên máy thật: `docs/acceptance.md`, mục 9e.

## 6. Rủi ro và giới hạn

- Danh sách ngân hàng là danh sách tên, không đủ mọi ngân hàng. Sếp thêm được bằng `PC_SCREEN_DENY` (khớp cả tiêu đề cửa sổ). Tên miền có
  chữ "bank" mà không phải ngân hàng cũng bị từ chối: chọn sai về phía an toàn.
- Cửa sổ riêng tư và khách: chạy thật trên Chrome và Edge, giao diện tiếng Anh và tiếng Việt, cửa sổ thường và cửa sổ kiểu app. Máy không có
  Firefox và Cốc Cốc: Firefox chỉ có trong test chữ, Cốc Cốc nếu không cho dấu thì bị từ chối cả ở cửa sổ thường.
- Mật khẩu đang hiện chữ mà cạnh nó không có chữ "mật khẩu" trên cùng dòng thì OCR và ảnh vẫn thấy; ô không có tên thì Windows không cho biết
  đó là ô mật khẩu. Nó chỉ tới AI trên PC.
- Chữ ẩn ngắn (dưới khoảng 23 chữ cái) có thể lọt; đo trên 288 đoạn thật thì 2,4 % đoạn bình thường bị coi là ẩn và quay về OCR.
- Trình duyệt giữ cây phần tử sau lần hỏi đầu, tốn thêm chút CPU và RAM tới khi đóng. Chưa đo.
- Trình duyệt không cho biết địa chỉ trang thì chỉ còn kiểm tiêu đề.
- Phần mềm vẽ chữ bằng hình (canvas, game trên web) chỉ có OCR.
