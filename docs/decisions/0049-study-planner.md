# Decision Brief 0049: kế hoạch học (VEGAS xếp giờ làm cho từng hạn nộp)

| | |
|---|---|
| **Ngày** | 2026-12-24 |
| **Trạng thái** | Brief, chưa có code. Làm sau khi bản sửa câu nói ở `study.ts` (lộ trình 2.1) đã gộp |
| **Dựa trên** | 0047 (hạn nộp, thời khoá biểu, nhắc việc), lộ trình `docs/plan/2026-12-24-roadmap.md` mục 18 |
| **Nhóm** | Giọng nói + AI (code), sản phẩm (nghiệm thu) |

## 1. Vấn đề

VEGAS nhớ hạn nộp và nhắc 20 giờ hôm trước. Lúc đó thường đã muộn để bắt đầu làm. VEGAS đã biết cả giờ học lẫn hạn nộp, nên có
thể nói trước: "tối mai sếp rảnh, làm báo cáo lab lúc 19 giờ 30".

## 2. Cách làm

| # | Quyết định |
|---|---|
| K1 | **Không AI, chạy trên Pi**, trong `study.ts`, như 0047 D1. Không model nào thấy dữ liệu, không gì lên cloud. PC tắt vẫn chạy |
| K2 | **Ba câu.** "Lập kế hoạch học" → đề xuất. "Kế hoạch học của tôi", "kế hoạch học có gì" → đọc các buổi sắp tới. "Xoá kế hoạch học" → bỏ các buổi còn lại, giữ hạn. Phải đọc trước mẫu thời khoá biểu; "lịch học" vẫn là thời khoá biểu |
| K3 | **Hạn nào:** ba hạn gần nhất trong 14 ngày tới, gần trước. Hạn hôm nay không xếp nữa, chỉ được nhắc tên trong câu trả lời |
| K4 | **Mỗi hạn hai buổi, mỗi buổi 60 phút**, mỗi ngày một buổi cho cùng một hạn, tính từ hôm nay tới hôm trước ngày nộp. Nếu chỉ còn một ngày thì cả hai buổi vào ngày đó |
| K5 | **Giờ rảnh:** thử lần lượt 19:30, 20:45, 14:00, 15:15, 9:00. Bỏ giờ chạm vào một lớp (tính thêm 30 phút trước và sau lớp), giờ đã xếp, và giờ còn chưa tới 60 phút nữa. Nhiều nhất hai buổi một ngày. Không đủ chỗ thì nói rõ hạn nào mới xếp được mấy buổi |
| K6 | **Chủ đồng ý mới lưu:** dùng thẻ xác nhận đang có (nói "có", bấm Đồng ý, hoặc nút ở Telegram). Lệnh được giữ mang theo đúng các giờ đã đọc, không tính lại lúc xác nhận. Không trả lời hoặc nói "không" thì không lưu gì |
| K7 | **Mỗi buổi là một lời nhắc** qua đường nhắc việc sẵn có: "Đến giờ làm báo cáo lab, 60 phút. Hạn thứ sáu 25/12." Nhờ vậy nó tự hiện ở danh sách nhắc, màn Hôm nay của app và Telegram |
| K8 | **Lưu:** cột mới `plan` ở bảng `deadlines`, là danh sách id lời nhắc, tách khỏi `reminders` (hai lời nhắc của 0047 D4). "Đã nộp báo cáo lab" bỏ cả hai loại. Lập lại kế hoạch thì các buổi cũ của những hạn đó được thay, không cộng dồn |
| K9 | Sau khi ghi một hạn mới, câu trả lời thêm: "Nói lập kế hoạch học để em xếp giờ làm." |

Ví dụ câu đề xuất: "Báo cáo lab: tối nay 19:30, mai 19:30. Đồ án: thứ bảy 19:30, chủ nhật 19:30. Sếp đồng ý không?"

Câu khi thiếu dữ liệu:
- Chưa có hạn nào: "Em chưa có hạn nào trong 14 ngày tới, sếp ạ."
- Chưa có thời khoá biểu: vẫn đề xuất, kèm "Em chưa có thời khoá biểu nên có thể trùng giờ học."

## 3. File sửa

| File | Việc |
|---|---|
| `brain/src/study.ts` | Mẫu câu K2; hàm thuần `planSessions(deadlines, classes, now)` cho K3–K5; các nhánh đề xuất, lưu, đọc, xoá trong `Study.run`; `deadline_done` bỏ cả `plan` |
| `brain/src/store.ts` | Cột `plan` (thêm cho cơ sở dữ liệu đang có, giá trị mặc định là danh sách trống), đọc và ghi cột đó |
| `brain/src/agent.ts` | Ba chỗ nhỏ: giữ lệnh lưu kế hoạch tới khi chủ xác nhận; `describe` đọc các buổi; log không in tên hạn khi lệnh đang chờ xác nhận |
| `brain/tests/study.test.ts` | Test ở mục 4 |
| `docs/acceptance.md` | Chép bảng ở mục 5 |

Không đổi contract, ACL hay giao diện. Hai giới hạn có sẵn cần để ý: câu xác nhận bị cắt ở 200 ký tự (sáu buổi phải vừa, nên cắt
ngắn tên hạn), và thẻ chỉ chờ `CONFIRM_TTL_S` (mặc định 30 giây). Dòng nhỏ trên thẻ đang ghi "high risk" cho mọi lệnh; với kế hoạch
học thì không ghi chữ đó.

`agent.ts` và `study.ts` đang có phiên khác sửa: hỏi nhóm kỹ thuật thứ tự trước khi bắt đầu.

## 4. Test

- `planSessions`: lớp tối thứ ba 18:00–20:30 thì buổi thứ ba không rơi vào 19:30 hay 20:45; hai hạn không trùng giờ; không quá hai buổi
  một ngày; hạn ngày mai có hai buổi hôm nay khi còn đủ giờ; 21:00 mà hạn là ngày mai thì nói không còn chỗ; không buổi nào vào hoặc
  sau ngày nộp.
- "Có" lưu đúng các giờ đã đọc; "không" và hết giờ chờ thì không có lời nhắc nào.
- "Đã nộp" bỏ hết lời nhắc của hạn; lập lại hai lần không nhân đôi.
- "Lịch học", "thời khoá biểu", "mai học gì" vẫn như cũ.
- Cơ sở dữ liệu cũ không có cột `plan` mở được và giữ nguyên các hạn.

## 5. Nghiệm thu trên máy thật

| Đạt | Việc | Mong đợi | Ghi vào |
|---|---|---|---|
| [ ] | Có thời khoá biểu thật và hai hạn; nói "lập kế hoạch học", rồi "có" | Hạn gần được xếp trước, không buổi nào trùng lớp; sau "có", danh sách nhắc có đúng các giờ đã đọc; không chip LLM | 0049 K3–K7 |
| [ ] | Nói "lập kế hoạch học", rồi "không"; làm lại và để hết giờ chờ | Không có lời nhắc nào được thêm | 0049 K6 |
| [ ] | Nhắn Telegram "lập kế hoạch học", bấm nút đồng ý | Lưu như khi nói | 0049 K6 |
| [ ] | Tới giờ một buổi | Lời nhắc tới đúng giờ trên màn, loa và Telegram | 0049 K7 |
| [ ] | "Đã nộp báo cáo lab" | Các buổi còn lại của hạn đó biến mất khỏi danh sách nhắc | 0049 K8 |
| [ ] | Dùng một tuần | Chủ đồng ý ít nhất một kế hoạch và làm theo ít nhất nửa số buổi (hỏi chủ). Không đạt thì đổi hoặc bỏ, không thêm tính năng lên trên | 0049 |

## 6. Không làm ở bản này

- Tự hỏi mỗi tuần hay mỗi sáng: chờ xem chủ có dùng không.
- Đọc Google Calendar: buổi học có thể trùng một cuộc hẹn. Đây là thiếu sót đáng thêm trước nhất.
- Chủ tự chọn số buổi, độ dài hay khung giờ; dời một buổi bằng lời. Giờ cố định ở K4 và K5 là chỗ sửa đầu tiên nếu không hợp.
- Tự dời khi thời khoá biểu đổi: nói "lập kế hoạch học" lại.
- Tự bắt đầu Tập trung khi tới giờ: hợp với giai đoạn 2 của app PC.
