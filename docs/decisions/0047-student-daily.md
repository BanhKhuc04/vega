# Decision Brief 0047: việc hằng ngày của sinh viên (hạn nộp, thời khoá biểu, chi tiêu)

| | |
|---|---|
| **Ngày** | 2026-12-24 |
| **Trạng thái** | Bộ não, trang quản trị, bench trên nhánh; contract không đổi (không có tin MQTT mới) |
| **Dựa trên** | Đánh giá chuyên gia vòng 1 §10 (#1, #2, #3), vòng 2 R9; 0006 (nhắc việc, bản tin sáng), 0033 (Telegram), 0034 (trang quản trị) |
| **Nhánh** | `claude/student-daily-54a2d1` |

## 1. Vấn đề

Chủ là sinh viên và gần như không dùng VEGAS hằng ngày (R9: +8 lệnh một buổi sáng). Hai vòng đánh giá đều nói lý do mở VEGAS
mỗi ngày là ba việc: hạn nộp, thời khoá biểu, sổ chi tiêu. Bản này là bản nhỏ nhất dùng được của cả ba.

## 2. Cách làm

| # | Quyết định |
|---|---|
| D1 | **Không AI, chạy trên Pi.** `brain/src/study.ts` hiểu các mẫu câu thường gặp bằng regex và trả lời ngay bằng câu tự dựng; dữ liệu ở SQLite của bộ não (bảng `deadlines`, `classes`, `spends`). Không có tool cho AI ở bản này: câu không khớp mẫu đi đường cũ (AI trên PC qua gate, PC tắt thì "Máy tính đang tắt…"), AI không đọc được ba bảng này, nên dữ liệu không bao giờ tới cloud |
| D2 | Một lệnh gọi nội bộ `study` (như `list_add`), hiểu **trước** danh sách và router thiết bị, chỉ cho lệnh trực tiếp của chủ (`trusted`). Thuộc `NO_HISTORY`: câu trả lời không vào lịch sử hội thoại. Không bị chặn từ Telegram, giống danh sách (`REMOTE_DENY` không có `list_add`): "ăn trưa 35k" gõ từ điện thoại là cách dùng chính. Telegram vẫn chỉ nhận lời nhắc như mọi lời nhắc |
| D3 | **Ngày tiếng Việt** (`parseDay`): hôm nay, mai, ngày kia/mốt, thứ hai…chủ nhật (cả "thứ 2", "T3", "CN"; hôm nay đúng thứ đó thì là hôm nay), "thứ sáu tuần sau", "tuần sau" (7 ngày nữa), dd/mm, dd/mm/yyyy, "ngày 15" (tháng này, đã qua thì tháng sau), "15 tháng 1". Ngày đã qua trong năm thì sang năm sau |
| D4 | **Hạn nộp**: câu có ngày và một trong "hạn", "deadline", "nộp", "thi", "kiểm tra" mà không phải câu hỏi → lưu ("thứ sáu nộp báo cáo lab", "hạn đồ án 15/1", "thi giải tích thứ 5"). Hai lời nhắc dùng đường nhắc việc sẵn có (`reminders`, `notify`, điện thoại, Telegram): 20:00 hôm trước và 07:00 hôm đó, chỉ những mốc còn ở tương lai. "Tuần này có hạn gì", "mai có thi không", "hạn sắp tới" liệt kê (mặc định 30 ngày tới). "Đã nộp báo cáo lab", "xoá hạn 3" xoá hạn và huỷ hai lời nhắc |
| D5 | **Thời khoá biểu**: "thứ 3 tiết 1-3 Giải tích phòng D9", "T5 13h-15h Vật lý D3-201"; dán nhiều dòng thì mỗi dòng một lớp (từ 2026-12-25: cách nhau bằng xuống dòng hoặc `;`, các phần cách nhau bằng dấu cách, tab hoặc dấu phẩy; VEGAS đọc lại danh sách và nguyên văn các dòng không hiểu, chỉ lưu khi chủ đồng ý, lớp đã có thì không thêm lần nữa; thứ đứng riêng một dòng ("Thứ 2", "T2:", "CN") là thứ của các dòng dưới nó không tự nói thứ, đến khi gặp dòng nói ngày khác; sau dòng về thi hay hạn nộp thì không; dán dài hơn 500 ký tự thì dùng ô ở Hôm nay của app PC, `POST /api/study/classes`). Cùng thứ, cùng giờ bắt đầu thì lớp mới thay lớp cũ. Hỏi "mai học gì", "hôm nay học gì", "thứ 5 học gì", "giờ này học gì" (đang học, không thì lớp tiếp theo hôm nay), "thời khoá biểu" (cả tuần). "Xoá thời khoá biểu" (sang học kỳ mới), "xoá môn Giải tích". Đổi riêng một ngày (từ 2026-12-25, bảng `class_changes`): "mai nghỉ Giải tích", "thứ năm này Vật lý đổi sang phòng D5", "thứ sáu này Giải tích dời sang 14 giờ", và "mai vẫn học Giải tích" để bỏ; mọi chỗ đọc lịch theo ngày đều theo, tuần sau tự như cũ, ngày đã qua thì tự xoá. Ngày đó không có lớp hoặc có hai lớp của môn đó thì VEGAS nói ra và không đổi gì. Nghỉ cả ngày hay nhiều ngày (bảng `days_off`): "thứ sáu này trường cho nghỉ" ghi ngay, "nghỉ Tết từ 1/2 đến 14/2" (tối đa 120 ngày) chờ chủ đồng ý, kèm số buổi học được nghỉ; lớp thêm sau vào những ngày đó cũng nghỉ. Bỏ: "mai vẫn đi học", "từ 10/2 đi học lại", "bỏ lịch nghỉ Tết" |
| D6 | **Tiết → giờ** (cần cho "giờ này học gì" và bản tin): tiết 1–6 bắt đầu 07:00, 7–12 bắt đầu 12:30, 13–15 bắt đầu 18:00, mỗi tiết 50 phút liền nhau. Mỗi trường một khác: chủ nói giờ thật ("7h-9h30") thì dùng giờ đó |
| D7 | **Chi tiêu**: câu có số tiền với đơn vị (k, nghìn/ngàn, tr/triệu/củ, đ/đồng/vnd; "2tr5", "1 triệu 2", "35.000đ") và không phải câu hỏi, không có "đổi" (đổi tiền là việc của `convert`) → lưu kèm loại theo từ khoá: ăn uống, đi lại, học tập, nhà ở, giải trí, mua sắm, khác. Chỉ VND. "Tuần này tiêu bao nhiêu", "tháng này ăn uống hết bao nhiêu", "hôm qua chi bao nhiêu" (hôm nay, hôm qua, tuần này/trước, tháng này/trước; mặc định tháng này) → tổng và ba loại lớn nhất. "Xoá khoản vừa rồi" xoá khoản ghi cuối |
| D8 | **Bản tin sáng** có thêm các lớp hôm nay và các hạn trong 3 ngày tới, khi có. Từ 2026-12-25 thứ tự là lớp, thời tiết, hạn, lịch, việc cần làm, mail, CI; câu nào không vừa 300 ký tự thì bỏ cả câu. Lời chào đầu tiên trước 11:00 ("chào buổi sáng", "tôi dậy rồi") đọc lớp đầu tiên, mưa, hạn gần nhất; bản tin tự động hôm đó khi ấy chỉ hiện, không đọc |
| D9 | **Trang quản trị**: mục mới "Học & chi tiêu", ba bảng chỉ đọc (hạn sắp tới, thời khoá biểu, 50 khoản chi gần nhất kèm tổng tháng), một ô gửi câu như khi nói. React chèn chữ bằng text, không HTML. `GET /api/study` chỉ là API của trang quản trị (như `/api/lists`), không phải contract MQTT |
| D10 | **Buổi học** (2026-12-25, `brain/src/sessions.ts`): "học Giải tích 45 phút", "tập trung học Vật lý 1 tiếng rưỡi" là chế độ tập trung có tên môn; "học xong rồi", "dừng tập trung" hay hết giờ thì kết thúc. Chỉ ghi số phút học thật; dưới 5 phút thì bỏ. Giờ bắt đầu và kết thúc nằm trong SQLite nên khởi động lại không mất buổi; buổi hết giờ lúc bộ não tắt được tính tới đúng giờ kết thúc. "Tuần này học được bao nhiêu" (hôm nay, hôm qua, tuần/tháng này, tuần/tháng trước, có thể kèm tên môn) → tổng và từng môn. **Tối Chủ nhật 20:00** một tin: giờ học từng môn, hạn đã xong, hạn tuần sau, rồi các dòng về nhà (service đỏ, tưới, cửa, gợi ý) nếu còn chỗ trong 300 ký tự. "Xoá hạn …" không tính là xong, "đã nộp", "xong hạn" thì có |
| D11 | **Hỏi về một môn** (2026-12-25): "mai có Cơ học không", "tuần sau có Giải tích không" → "Có, 7:00 Giải tích, phòng D9." hoặc "Không, mai sếp không có Giải tích; buổi tới là thứ năm 9:00."; "hôm nào có Giải tích", "bao giờ học Vật lý" → buổi tới. Chỉ nhận môn có trong thời khoá biểu (hoặc một phần rõ của tên); ngày nghỉ, lớp nghỉ, lớp dời giờ hay đổi phòng đều được tính |
| D12 | **Bảng chép từ trang của trường** (2026-12-25, `brain/src/timetable.ts`): dán nguyên bảng (các ô cách nhau bằng tab) thì VEGAS đọc theo tên cột. Có cột giờ thì lấy giờ đó, không thì tính từ tiết (D6) và nói rõ. Cột tuần ("1-8,10-16", "--\|42\|43\|", "12345678--"), hoặc ngày bắt đầu và kết thúc, cho biết lớp học tuần nào; mỗi lớp lưu các thứ Hai của tuần có học (`classes.weeks`, trống là mọi tuần), và mọi câu trả lời, lời nhắc, tin nhắn, kế hoạch học đi qua `classesOn` nên đều theo đó. Bảng ghi số tuần mà trang không ghi ngày thì VEGAS hỏi ngày của tuần đầu, chưa có thì không lưu. Dòng không hiểu chắc chắn (giờ lạ, thiếu ô, "cách tuần" không có ngày) thì đưa lại nguyên văn. Hai lớp cùng giờ khác tuần thì giữ cả hai; lớp cũ chỉ bị thay sau khi chủ đã thấy tên nó. Chưa đọc: bảng mỗi thứ một cột, ô nhiều dòng (KMA). Không AI. `/api/study` không thuộc contract MQTT (D9) nên không tăng phiên bản |
| D13 | **Mỗi tối hỏi một câu** (2026-12-26, **dừng**: bộ hiểu câu trả lời không đạt, mục 2.1; code chỉ ở nhánh `claude/evening-question`, chưa nối vào đâu): "Mai thứ hai sếp có lớp nào không?" Cách chấm, viết trước khi có code, ở mục 2.1 |

### 2.1 Cách chấm bộ hiểu câu trả lời của D13 (viết ngày 2026-12-26, trước khi có code)

Bộ đọc nhận câu nói và ngày được hỏi (ngày mai), trả về một trong bốn thứ: **các lớp**, **không có lớp**, **đừng hỏi nữa**, hoặc **không phải câu trả lời**.

- **40 câu, sinh sau khi đã khoá code bằng một commit:** 20 câu trả lời và 20 câu thường. AI trên PC (`qwen3.5:4b`) viết, không phải người viết code. Nửa số câu mỗi loại được đọc bằng giọng máy rồi cho Whisper
  trên PC nghe lại, và chấm đúng chữ Whisper ghi, kể cả sai dấu. Không câu nào được sửa cho dễ hơn.
- **Đáp án gán trước khi chạy bộ đọc.** Chỉ được bỏ một câu trước khi chạy, với lý do ghi lại: câu trùng, câu không ai nói, câu không đúng loại đã đặt.
- **Đúng với câu có lớp:** đủ số lớp; mỗi lớp đúng thứ, giờ bắt đầu, giờ kết thúc (câu không nói thì phải trả về "chưa biết", không được đoán), phòng, và tên môn. Tên môn so bằng chữ không dấu.
  Câu Whisper nghe sai tên môn hay phòng thì đáp án là chữ Whisper ghi, vì sếp còn xem lại trên thẻ; câu nghe sai giờ thì đáp án cũng là giờ Whisper ghi. Câu mà chữ ghi được không còn đủ ý thì đáp án là "không phải câu trả lời".
- **"có" và "không" nói trơ một mình** là "không phải câu trả lời": không bao giờ là một xác nhận ẩn.
- **Câu thường** là lệnh, câu hỏi, lời nhắc, cuộc hẹn, hạn nộp hay chuyện trò, kể cả câu có "mai", có giờ hoặc có chữ "học". Bất kỳ kết quả nào khác "không phải câu trả lời" là nhận nhầm. Câu nói lịch tuần có tên thứ
  ("thứ ba tiết 1-3 …") cũng là câu thường ở đây, vì D5 đã đọc.
- **Ghi thêm trước khi chạy:** loạt câu đầu bỏ cả phần trả lời vì AI hiểu ngược vai (gọi trợ lý là "sếp"); sinh lại bằng dữ kiện bốc ngẫu nhiên (môn, giờ, tiết, phòng), AI chỉ đặt thành câu. Bốn câu bỏ và sinh lại: hai câu nói hai giờ
  khác nhau hoặc sai giờ, hai câu "thôi hỏi" không hề bảo ngừng hỏi. Ba câu Whisper nghe hỏng hẳn (ví dụ "giải thích 28h30") có đáp án "không phải câu trả lời". Câu và đáp án: `brain/bench/cases-evening.jsonl`.
- **Đạt:** đúng từ 18 trên 20 câu trả lời **và** 0 trên 20 câu thường bị nhận nhầm, tính ở lần chạy đầu tiên. Không đạt thì dừng và báo, không sửa rồi chấm lại bằng chính các câu đó.

**Kết quả (2026-12-26, bộ đọc ở commit `dee8c3e`, chạy một lần): không đạt.** Đúng 6 trên 20 câu trả lời; 0 trên 20 câu thường bị nhận nhầm. Đọc từ chữ gốc đúng 2 trên 10, từ chữ Whisper ghi đúng 4 trên 10 (3 trong 4 câu đó đáp án là "không phải câu trả lời").
Mười hai câu bị bỏ qua, chủ yếu vì có từ đệm hoặc nói thêm một ý ("Thế à em ơi thì mai anh cũng không học đâu!", "Có mà anh có một buổi lớp môn …") và vì "tám rưỡi", "bảy rưỡi". Hai câu bị đọc sai: "tiết nhất đến tiết năm" thành tiết 5, và chữ
Whisper nghe thừa dính vào tên môn. Câu do AI viết dài và gượng hơn người thật nói, nên điểm với chủ có thể cao hơn, nhưng vài câu ngắn, tự nhiên cũng hỏng. Mẫu câu cố định không theo kịp kiểu nói tự do.

## 3. Chia việc giữa các AI

Cả ba tính năng **không gọi AI nào**: đọc câu, lưu, cộng, trả lời đều trên Pi. Câu nói khác mẫu đi đường riêng tư sẵn có (AI
trên PC qua `cloud-gate.ts`), và AI đó không có tool đọc hay ghi ba bảng này ở bản này.

## 4. Giới hạn đã biết

- Một buổi học dài nhất 180 phút (giới hạn của chế độ tập trung), không tạm dừng được; không sửa hay xoá được buổi đã ghi. Tin Chủ nhật gửi lúc
  đang học thì chưa tính buổi đó.
- Bảng tiết → giờ cố định (D6); trường khác giờ thì nói giờ thật. Nâng cấp: một cài đặt khi chủ cần.
- Hạn chỉ có ngày, không có giờ ("23h59" bị bỏ qua); lời nhắc theo D4. Từ 2026-12-25, 20:00 có một tin về ngày mai (hạn 3 ngày tới, lớp
  ngày mai, buổi học còn lại tối nay) thay cho lời nhắc 20:00 của các hạn nó đã nêu; không có gì thì im; "tắt tin nhắn tối" thì trở lại
  lời nhắc riêng. Mai có lớp mà lúc đó khả năng mưa từ 50% thì tin thêm "Mai 7:00 khả năng mưa 70%, sếp mang áo mưa nhé." (dự báo cũ hơn 3 giờ thì
  bỏ qua; chỉ toạ độ ra khỏi nhà, thời khoá biểu thì không).
- Không sửa một hạn hay một lớp cho cả kỳ: xoá rồi nói lại. Đổi riêng một ngày chỉ trong ngày đó, không dời một lớp sang ngày khác. Không có trần chi tiêu tháng, không nhập TKB từ ảnh hay Excel.
- Câu tự do ("tuần này em có phải nộp gì không nhỉ") có thể không khớp mẫu và đi AI trên PC, AI đó không thấy dữ liệu.
