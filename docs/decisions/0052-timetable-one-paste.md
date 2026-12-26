# Decision Brief 0052: có thời khoá biểu mà chủ gần như không phải làm gì

| | |
|---|---|
| **Ngày** | 2026-12-26 |
| **Trạng thái** | Đề xuất, chưa có code. Cổng đạt ở mục 4, viết trước khi làm |
| **Thay cho** | Câu hỏi mỗi tối (0047 D13, nhánh `claude/evening-question`): bộ đọc câu trả lời chỉ đúng 6/20, đã dừng |
| **Dựa trên** | 0047 D5, D12 (dán bảng của trường), 0046 (nhìn màn hình) |
| **Chạy ở đâu** | Ở nhà, không AI, không gì lên cloud |

## 1. Vì sao 14 câu trượt

| Số câu | Nguyên nhân | Ví dụ |
|---|---|---|
| 10 | Có lời đệm hoặc thêm một ý quanh câu trả lời. Bộ đọc phải hiểu trọn câu nên bỏ cả câu | "Thế à em ơi thì mai anh cũng không học đâu!" |
| 3 | Thiếu từ: "rưỡi" không có chữ "giờ", "tiết nhất" | "lúc tám rưỡi" |
| 1 | Whisper nghe thừa một chữ, chữ đó dính vào tên môn | "may thứ 2" |

Nghe sai không phải lý do chính: đưa đúng chữ gốc cho bộ đọc thì chỉ thêm một câu đúng. Bỏ phần lời đệm
thì bảy câu ngắn tương ứng em thử đều đọc được, nhưng không thể bắt chủ nói theo mẫu.

## 2. So sánh

Hai cách A và B được thử nhanh ngày 2026-12-26 bằng dữ liệu bịa. Đây là số để chọn, không phải kết quả nghiệm thu.

| | **A. AI trên PC đọc câu trả lời thành thẻ** | **B. Đọc bảng trên màn hình** | **C. Chép trang của trường, dán một lần** |
|---|---|---|---|
| **Công của chủ** | Trả lời và bấm đồng ý mỗi tối, ít nhất một tuần | Mở trang, nói một câu, bấm đồng ý; một lần mỗi kỳ | Mở trang, Ctrl+A, Ctrl+C, mở app, Ctrl+V, bấm Lưu; một lần mỗi kỳ |
| **Lớp học theo tuần** | Không biết được từ câu trả lời, nên sẽ nhắc sai ở tuần nghỉ | Có, nếu đọc đúng cột tuần | Có |
| **Đã đo** | Đúng 12/20 câu trả lời; **2/20 câu thường bị nhận nhầm thành lớp**; tự bịa giờ tan ở 2 câu. Khoảng 3 giây một câu | Một bảng 7 dòng ở ba cỡ chữ: **số "1" đứng riêng luôn bị mất**, mà đó là tiết 1; "B2" thành "82"; tên môn sai dấu. Máy chỉ có bộ đọc chữ tiếng Anh | Chữ thật, không qua nhận dạng. Test đang có trên ba trang mẫu của một trường: **155/155 buổi đúng, 0 tuần sai** |
| **Phải viết** | Lời nhắc cho AI, thẻ, nối vào tin 20:00, khoảng 40 câu chấm mới | Ghép chữ thành bảng theo toạ độ, cài gói tiếng Việt, thẻ, contract | Vài chục dòng ở một màn hình; phần đọc bảng đã có |
| **Yếu nhất ở** | Độ đúng, và phải làm mỗi tối | Độ đúng của con số | Trang chỉ có ảnh, PDF, hoặc lịch dạng ô tuần không có cột "Thứ" |

## 3. Chọn C

Chủ chép một lần là có cả kỳ, và chữ chép là chữ thật nên không có gì để đoán. Phần đọc đã chạy; còn thiếu là bớt bước.

| # | Quyết định |
|---|---|
| T1 | **Đang ở Hôm nay thì Ctrl+V ở đâu cũng được.** Trang nhận sự kiện dán, đưa vào ô sẵn có và **đọc thử ngay**. Từ 7 thao tác (chép 2, mở app, bấm vào ô, dán, "Đọc thử", "Lưu") còn 5. Đang gõ ở ô khác thì dán vẫn là dán bình thường |
| T2 | Chỉ mở khi chữ dán có vẻ là thời khoá biểu: có tab hoặc từ 2 dòng trở lên. Đọc không ra lớp nào thì nói vậy và không lưu gì |
| T3 | **Vẫn phải bấm Lưu** sau khi thấy danh sách. Dòng không đọc được hiện nguyên văn. App không tự đọc bộ nhớ chép: trong đó có thể có mật khẩu |
| T4 | Khi chưa có lớp nào, Hôm nay chỉ một câu: "Sếp mở trang lịch học của trường, bấm Ctrl+A, Ctrl+C, rồi quay lại đây bấm Ctrl+V." Không nhắc bằng giọng nói, không hỏi mỗi tối |
| T5 | Trang không ghi ngày của tuần đầu thì VEGAS hỏi ngày, như D12. Đây là thao tác thứ 6 |
| T6 | Lịch của trường đã nằm trong Google Calendar thì VEGAS đã đọc nó cho bản tin và câu hỏi về lịch. "Mai học gì" thì chưa lấy từ đó; chỉ thêm nếu chủ dùng lịch này |

**Nhóm thiết kế** làm, chỉ sửa `dashboard/src/desk/screens/Today.tsx` và test của app. Không đổi brain, contract hay pc-agent.

## 4. Cổng đạt

| # | Tiêu chí | Đo |
|---|---|---|
| 1 | Ba trang mẫu **mới** (ít nhất hai trường khác, lấy từ nguồn công khai, chưa có trong test): từ 95% số buổi đúng, **0 buổi sai mà không báo** | Gán đáp án trước, chạy một lần |
| 2 | Từ lúc trang của trường đã mở: tối đa 5 thao tác (6 nếu phải chọn ngày), dưới 60 giây | Đếm và bấm giờ trên máy thật |
| 3 | 20 đoạn chép bình thường (thư, code, tin nhắn, bảng giá): 0 lớp được lưu. Dán ở ô khác không mở gì | Test tự động |
| 4 | Trang thật của chủ: mọi lớp khớp thứ, giờ, phòng và tuần | Chủ đối chiếu một lần |

- Tiêu chí 1 không đạt thì dừng và báo, không sửa bộ đọc rồi chấm lại bằng chính ba trang đó.
- Tiêu chí 4 hỏng vì trang chỉ có ảnh hay PDF: làm B, nhưng phải cài gói đọc chữ tiếng Việt và đo lại số "1" trước.
- Nên biết trước trang của trường chủ là dạng nào, vì C chỉ có ích khi trang đó chép được chữ.

## 5. Chưa làm

Đăng nhập trang của trường để tự lấy (phải giữ mật khẩu của chủ); đọc tệp PDF hay Excel; chụp bằng điện thoại; câu hỏi mỗi tối.
