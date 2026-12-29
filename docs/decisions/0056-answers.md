# 0056: Câu trả lời của bộ não

Trạng thái: đã làm trong mã (2026-12-29), chờ chủ đồng ý gộp. Phần "bộ não" của mục tiêu 9 điểm (0055).

## Đổi gì
- **Việc không làm được thì nói ngay**, không AI: chuyển tiền, thanh toán, xem số dư, in, đăng bài. "Vừa chuyển khoản 2 triệu" vẫn là ghi chi tiêu (`CANNOT`, `talk.ts`).
- **Đồ nhà không có thì nói không có** ("bật tivi"), không lấy đồ khác thay (`missingThing`, `local.ts`). AI cũng không được bật thứ mà câu nói gọi bằng tên khác (`notNamed`).
- **Chỉ hỏi máy tính khi câu nói có thể về máy tính** (`mayBePc`). Trước đây mỗi lần hỏi thừa mất tới 8 giây.
- **Kiến thức chung** ("bao xa", "cao bao nhiêu", "ai phát minh") đi đường công khai với lời nhắc riêng, ngắn. Tường thứ hai (`wall.ts`) vẫn hỏi model PC từng câu trước khi cho đi.
- **Ngày của chủ:** hỏi tiếp "chiều thì sao", "tôi phải dậy mấy giờ" trả lời thẳng từ thời khoá biểu. Câu riêng tư khác về ngày của chủ: model PC được đọc lớp hôm nay, mai và hạn nộp gần (`dayNote`). **Chỉ model PC**: cloud không bao giờ nhận, kể cả khi PC tắt.
- **Tên phòng và thiết bị bằng tiếng Việt** trong câu tiếng Việt (`label(d, 'vi')`). Id và topic MQTT giữ nguyên.
- **Lời bài hát** nghe lọt vào mic: đáp vài chữ, không có tool.
- Không ghi lúc chủ về nhà, đi ngủ, hay phòng nào không có cảm biến người: nói không biết.

### Khi laptop tắt (nhánh `claude/pc-off-phrases`)
- **Giờ và ngày nói kiểu gì cũng đọc được** (`remind.ts`): "tối nay 9 giờ nhắc tôi…", "6 rưỡi", "4 giờ kém 15", "nửa tiếng nữa báo tôi", "thứ sáu", "ngày 5 tháng 1", "gọi tôi dậy".
- **Ngày không kèm giờ** thì lấy 8 giờ (trưa 12, chiều 15, tối 20), "lát nữa" là 30 phút. Câu trả lời luôn nói giờ đã đặt để sếp dời.
- **Có "nhắc tôi" và có giờ** thì là lời nhắc đúng giờ đó, không phải hạn nộp ("trước 8 giờ" vẫn là hạn).
- **Huỷ, dời lời nhắc bằng lời** ("dời lời nhắc gọi mẹ sang 10 giờ"). Khớp nhiều cái thì đọc danh sách, không đoán.
- **Hỏi trạng thái** (đèn, ổ cắm, máy tính, Pi, có ai ở nhà, có mưa không) trả lời từ những gì nhà đã báo.
- Âm lịch ("mùng 5"), nhắc theo nơi ("khi về nhà") chưa làm: câu sau nói thẳng là chưa làm được.

## Đo thế nào
`VEGA_TALKS=http://127.0.0.1:11434/v1 VEGA_CASES=cases-daily npx vitest run brain/tests/talks.test.ts` (cũng `cases-held`, `cases-nine`). `cases-nine` là 50 câu viết để sửa theo; `cases-held` chỉ để chấm.
Điểm máy chấm **dễ hơn người**: một câu bịa trơn tru vẫn có thể được "đạt". Đọc lại bản ghi trước khi tin con số.

## Chưa làm
- Model 4B vẫn bịa chuyện vui, tên phim và vài sự thật nhỏ. Trong bộ chấm, "cloud" cũng chính là model này.
- Giờ dậy lấy giờ lớp đầu trừ 75 phút, chung cho mọi lớp (`WAKE_BEFORE_MIN`).
- Câu lời bài hát không có từ nào quen ("tắt nắng đi…") vẫn bị hiểu là lệnh.
