# Decision Brief 0050: VEGAS biết con chuột đang trỏ vào cái gì

| | |
|---|---|
| **Ngày** | 2026-12-26 |
| **Trạng thái** | Bước 1: bản thử `pc-agent/pointer.py` và số đo (mục 3). Chưa nối vào `look` hay bộ não. Contract vẫn v31 |
| **Dựa trên** | 0046 (`pc_query look`, `screen_ask`, `screen_read`, `pc_draw`), 0043 (dữ liệu của sếp chỉ AI trên PC xử lý) |
| **Sẽ sửa ở bước 2** | Contract v32: `look` thêm trường tuỳ chọn `under` |
| **Nhánh** | `claude/pointing` |

## 1. Vấn đề

Sếp trỏ vào một nút, một dòng, một ảnh rồi hỏi "cái này là gì", "dịch chỗ này", "đọc đoạn này". Hôm nay `look` chỉ đưa cho AI
dòng OCR gần con chuột nhất. OCR trên PC chỉ có tiếng Anh nên chữ Việt bị méo ("Đăng ký học" thành "Dång kV hoc"), nút chỉ có hình thì
không có chữ nào, và đọc nguyên văn một đoạn cũng phải qua AI (17–40 s theo 0046).

## 2. Quyết định

| # | Quyết định |
|---|---|
| P1 | **Hỏi Windows trước, OCR sau.** `pointer.under(x, y)` hỏi Windows UI Automation (thứ trình đọc màn hình dùng) phần tử dưới con chuột: loại, tên, đoạn chữ, khung. Gọi bằng `ctypes`, không thêm thư viện. Không có tên hay chữ thì dùng dòng OCR gần con chuột nhất, cách của 0046 |
| P2 | **Không có đường mới.** `under` là một trường của `look`, chạy trong cùng lần hỏi; `screen_ask`, `screen_read`, `pc_draw` giữ nguyên. Chỉ đọc khi sếp hỏi, không có vòng lặp theo dõi chuột |
| P3 | **Cửa sổ dưới con chuột** được đọc khi nó khác cửa sổ đang mở phía trước (hai cửa sổ cạnh nhau), trừ cửa sổ của VEGAS. Trỏ ra nền màn hình thì vẫn đọc cửa sổ phía trước |
| P4 | **Không đọc**: ô mật khẩu, cửa sổ riêng tư (InPrivate, Ẩn danh), trang ngân hàng và ví (theo địa chỉ trang và tiêu đề). `under` kiểm trước khi lấy tên hay chữ. Ở bước 2, gặp một trong ba thứ này thì cả `look` trả `denied`, không chụp ảnh, không OCR; `screen` và `window` cũng từ chối theo tiêu đề. Hôm nay (0046) cửa sổ riêng tư vẫn đọc được: bước 2 đóng chỗ đó |
| P5 | **"Đọc đoạn này"** mà `under.text` có chữ thì VEGAS đọc đúng chữ đó, không qua AI. "Dịch chỗ này", "tóm tắt cái này" gửi AI trên PC đúng đoạn chữ đó, không kèm ảnh |
| P6 | Chữ lấy được là nội dung ngoài: gói bằng `wrapExternal`, sau đó lượt hỏi bị khoá, không công cụ nào chạy (như 0046). Không lên cloud, không vào log |
| P7 | Đang chơi game thì `look` bị từ chối trước khi chạm vào cửa sổ nào (`query.handle`, đã có). `under` chỉ được gọi từ trong `look`, nên không bao giờ hỏi tới cửa sổ game |

## 3. Số đo

Ngày 2026-12-26, PC của sếp (Windows 11, 2560×1440, 100 %), VALORANT không chạy. Phần mềm thật, nội dung mẫu, hồ sơ trình duyệt tạm, mở
trên một desktop Windows ẩn nên không đụng tới việc sếp đang làm. Mỗi phần mềm 20 điểm chọn bằng mắt từ ảnh chụp, đáp án ghi trước. Điểm
được đưa thẳng vào hàm, chuột thật không di chuyển.

| Phần mềm | UI Automation đúng | Thêm OCR vùng nhỏ | ms, trung vị | ms, lâu nhất |
|---|---|---|---|---|
| Edge, trang web | 18/20 | 20/20 | 32 | 187 |
| File Explorer | 20/20 | 20/20 | 39 | 156 |
| App VEGAS (trang `/desk.html` trong cùng loại cửa sổ WebView2) | 19/20 | 19/20 | 63 | 227 |
| PDF trong Edge | 12/20 | 19/20 | 107 | 220 |
| VS Code | 6/20 | 19/20 | 187 | 312 |
| **Tổng** | **75/100** | **97/100** | | |

- UI Automation "đúng" là có nguyên văn chữ mong đợi, đủ dấu. OCR "đúng" là đúng dòng, giống ít nhất 60 % chữ cái khi bỏ dấu: đủ để biết
  sếp trỏ vào đâu, **không** đủ để đọc nguyên văn tiếng Việt.
- OCR vùng 700×200 quanh con chuột: trung vị 65 ms (Edge 223 ms). `look` đã OCR cả cửa sổ (đo một lần trên app VEGAS: 458 ms), nên ở bước 2
  không cần cắt và OCR thêm lần nữa.
- Lần hỏi đầu sau khi mở trình duyệt lâu nhất: 447 ms, vì trình duyệt chỉ dựng cây phần tử khi có người hỏi. Không thấy gì thì hỏi lại một
  lần sau 120 ms; đó là phần lớn thời gian của VS Code và PDF.
- **VS Code**: phần soạn thảo không cho đọc chữ khi chế độ trình đọc màn hình của nó tắt (mặc định). Danh sách file, tab, nút thì đúng.
- **PDF**: đoạn văn và tiêu đề đúng; bảng, danh sách, chữ trên nút và hình thì phải nhờ OCR.
- **App VEGAS**, điểm trượt: ô lệnh trả về tên "Ô lệnh", không phải dòng gợi ý "Sếp cần gì?" ghi trong đáp án.
- Từ chối đúng: ô mật khẩu, cửa sổ InPrivate, trang có địa chỉ ngân hàng (tên miền giả trên máy). Ô nhập bên cạnh ô mật khẩu vẫn đọc được.

Chưa đo: Word (không mở để khỏi chạm tài khoản Office của sếp), Chrome, màn hình phóng 125–150 %, nhiều màn hình, và câu trả lời của AI.

## 4. Contract v32

Thêm vào `pcData.look`, tuỳ chọn, `strict`:

```ts
/** v32 (brief 0050): what Windows names under the mouse; absent when it names nothing. */
under: z.object({
  kind: z.string().max(20),            // "button", "link", "text", "image"…; "" when not known
  name: z.string().max(200),
  text: z.string().max(600).optional(), // the paragraph at the mouse, when it says more than the name
  b: screenBox,                         // 0–1000 of the window, as the lines
}).strict().optional(),
```

- `denied` của `pc_query` giữ nguyên chữ, thêm nghĩa: ô mật khẩu, cửa sổ riêng tư, ngân hàng.
- Không topic mới, không đổi ACL.
- Schema `strict`: bộ não trên Pi phải lên v32 **trước** pc-agent, nếu không mọi câu trả lời `look` bị bỏ.

## 5. Bước 2, khi sếp đồng ý

| Việc | File | Ai |
|---|---|---|
| Contract v32 | `packages/contract`, `docs/contract.md` | nhóm này |
| `look` gọi `pointer.under`, chọn cửa sổ (P3), từ chối (P4) | `pc-agent/query.py`, test | nhóm này |
| Lời nhắc AI nói rõ thứ dưới con chuột; câu "dịch chỗ này", "đọc chỗ này"; câu từ chối | `brain/src/pc.ts`, `brain/src/local.ts`, test | nhóm này |
| P5: đọc nguyên văn không qua AI, dịch không kèm ảnh | `brain/src/agent.ts` (`screenAsk`) | nhóm giọng nói đang giữ file, báo trung tâm trước |

## 6. Rủi ro và giới hạn

- Danh sách ngân hàng là danh sách tên, không đủ mọi ngân hàng. Sếp thêm được bằng `PC_SCREEN_DENY` (khớp cả tiêu đề cửa sổ). Tên miền có
  chữ "bank" mà không phải ngân hàng cũng bị từ chối: chọn sai về phía an toàn.
- Cửa sổ riêng tư nhận ra theo tiêu đề tiếng Anh và tiếng Việt. Đo thật mới có Edge; Chrome và Firefox chỉ có trong test chữ.
- Trình duyệt giữ cây phần tử sau lần hỏi đầu, tốn thêm chút CPU và RAM tới khi đóng. Chưa đo.
- Phần mềm vẽ chữ bằng hình (canvas, game trên web) chỉ có OCR.
