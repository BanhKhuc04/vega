# Hướng thiết kế VEGAS

| | |
|---|---|
| **Trạng thái** | Chủ duyệt ngày 24/12/2026: hướng nhìn của app, quả cầu sóng mượt, và chỉ hiện quả cầu khi đăng nhập Windows |
| **Áp dụng cho** | App PC (có Cài đặt) và quả cầu. HUD cũ (`index.html`) không làm thêm |
| **Bản vẽ** | [`design/mockup.html`](design/mockup.html), mở bằng trình duyệt, quả cầu chạy thật, dữ liệu mẫu |
| **Giá trị trong code** | `packages/brand/tokens.json`. File đó có sau khi app PC giai đoạn 1 gộp; tài liệu này nói giá trị nên là gì và vì sao |

## Ý chính: trời đêm yên, một vầng sáng

Chỉ quả cầu phát sáng và chuyển động. Mọi thứ khác lặng xuống để chủ thấy ngay việc tiếp theo.

1. **Một việc đứng đầu.** Mỗi màn có đúng một chỗ to nhất, trả lời câu chủ đang cần.
2. **Mỗi điều hiện một lần.** Hạn nộp đã có trong danh sách hạn thì không hiện lại thành lời nhắc.
3. **Ổn thì im.** Không có dãy đèn "Pi, PC, AI" khi mọi thứ chạy tốt. Có chuyện mới hiện, kèm việc cần làm.
4. **Không biết thì nói không biết.** Không số mẫu, không đoán.

## Màu

| Token | Tối | Sáng | Dùng cho |
|---|---|---|---|
| `bg` | `#040914` | `#FFFFFF` | Nền |
| `panel` | `#0B1426` | `#F1F5FC` | Ô lệnh, dòng cần để ý |
| `raised` | `#13203A` | `#E3EBF8` | Nút phụ, bong bóng của chủ, mục đang chọn |
| `line` | `#1A2945` | `#D7E1F1` | Đường kẻ mảnh |
| `ink` | `#E6EEFC` | `#0B1433` | Chữ chính |
| `dim` | `#93A5C6` | `#4C5B7C` | Chữ phụ |
| `accent` | `#4FC3FF` | `#0B62A8` | Việc tiếp theo, nút chính, liên kết |
| `on-accent` | `#03101F` | `#FFFFFF` | Chữ trên nút chính |
| `teal` | `#40E8C8` | `#08695A` | Đang nghe |
| `violet` | `#B794FF` | `#6234C4` | Đang nghĩ, đang trả lời |
| `warn` | `#FFC266` | `#7E4B00` | Cần để ý |
| `bad` | `#FF5C77` | `#B3203A` | Khẩn, lỗi, camera đang mở |
| `grey` | `#8E9BB3` | `#55627A` | Tắt, đã qua |

Mọi màu chữ trên `bg`, `panel` và `raised` đạt ít nhất 5,1:1 (WCAG AA cần 4,5:1). Một màu chỉ mang một nghĩa. Nút Dừng là nút thường, không
đỏ. Các token khác giữ như trong `tokens.json`.

## Chữ

Segoe UI Variable cho mọi chữ, kể cả số (`font-variant-numeric: tabular-nums`). Không chữ mono, không viết hoa cả câu, không giãn chữ.

| Token | Cỡ | Dùng cho |
|---|---|---|
| `clock` | 48 | Đồng hồ |
| `head` | 34 | Câu lớn của màn, mỗi màn một câu |
| `title` | 20 | Trạng thái giọng, số tiền, hộp xác nhận |
| `body` | 15 | Nội dung; lời trong Trò chuyện 16 |
| `small` | 13 | Chữ phụ |
| `label` | 12 | Nhỏ nhất, chỉ cho nhãn |

Cách viết tiếng Việt: bảng ở mục 3.8 của [kế hoạch app](plan/2026-12-24-pc-app-rebuild.md). CI đọc mọi chữ trong mã và báo đỏ khi gặp "bạn",
viết hoa cả câu hoặc số kiểu Mỹ (`dashboard/tests/admin-text.test.ts`).

## Khoảng cách

Bậc 4, 8, 12, 16, 24, 32. Bo góc 8, 14, 20. Nhóm bằng khoảng trống và tiêu đề, không đóng khung từng nhóm. Nền `panel` chỉ dành cho thứ gõ
được hoặc cần để ý. Nút cao ít nhất 36 px trên PC, 44 px trên điện thoại.

## Chuyển động

| Việc | Thời lượng |
|---|---|
| Vào "Đang nghe" | 120 ms |
| Đổi trạng thái khác | 280 ms |
| Về nghỉ | 600 ms |

Chỉ quả cầu chuyển động liên tục. Khi Windows tắt hiệu ứng, hoặc trình duyệt bật `prefers-reduced-motion`, quả cầu giữ hình và độ sáng nhưng đứng
yên.

## Quả cầu

![Tám trạng thái trên nền tối](design/orb-dark.png)
![Tám trạng thái trên nền sáng](design/orb-light.png)

Viền là nhiều dải sóng mảnh xoắn vào nhau, uốn thấy rõ ở mọi trạng thái có sóng, kể cả lúc nghe: không bao giờ thành hình tròn trơn (chủ, 26/12). Không răng cưa, không mảnh vụn. Trong app: `dashboard/src/desk/orb.tsx`; nổi ngoài màn hình: `pc-agent/orb.py`. Hai chỗ lấy màu và nhịp sóng từ `packages/brand/tokens.json`.

| Trạng thái | Hình | Chuyển động |
|---|---|---|
| Nghỉ | Vòng sóng, hơi nhỏ | Thở chậm 12 giây rồi đứng yên, không vẽ gì nữa |
| Sẵn sàng | Thêm cung ngoài | Cung rút dần theo thời gian còn lại |
| Đang nghe | Vòng sóng, gợn ở ngoài | Gợn theo âm lượng mic thật |
| Đang nghĩ | Thêm vệt sao chổi | Sao chổi chạy quanh |
| Đang trả lời | Sóng lớn, gợn ở ngoài | Theo giọng đọc thật |
| Mic tắt | Vòng mảnh, gạch chéo đỏ | Đứng yên |
| Giọng nói tắt | Vòng mảnh | Đứng yên |
| Có lỗi | Vòng mảnh, khấc đỏ | Đứng yên, kèm một câu nói phải làm gì |
| Có việc khẩn | Sóng đỏ lớn, vòng dày ở ngoài | Đứng yên tới khi chủ chạm hoặc qua 10 phút; chạm thì mở app |

- **Làm mờ bằng độ trong suốt, không nhân màu trắng với số nhỏ hơn 1.** Đó là lý do bản cũ bị xám: 54 % điểm sáng trên viền lúc nghỉ là màu xám.
- **Nền sáng có công thức riêng:** không đĩa kính tối, sóng xanh đậm, chữ VEGΛS màu mực.
- Đạt khi: lúc nghỉ không còn viền xám; ảnh đen trắng vẫn phân biệt được mọi trạng thái; CPU không cao hơn bản trước; chủ thấy đẹp trên máy thật.

## Một app, một cách làm

Mọi phần chủ thấy trên máy tính (bốn màn, cửa sổ gọn, hộp thoại, quả cầu và ô hỏi của nó, menu ở khay, thông báo Windows) theo cùng một cách:

- **Hộp hỏi có hay không** chỉ có một kiểu: `dashboard/src/desk/Question.tsx`. "Huỷ" đứng trước, là nút chính và được chọn sẵn; nút kia nói đúng việc sẽ làm ("Xoá giọng"), không phải "OK". Esc là Huỷ.
- **Nút:** nút chính tô xanh, mỗi chỗ một nút, là việc nên làm tiếp. Nút phụ của màn thì tô nhạt. Nút của một dòng trong danh sách ("Xong", "Bỏ", "Mở lại", "Đã biết") chỉ có viền.
- **Tên:** "mic", không "micro". Công tắc mic là "Nghe sếp nói" ở Cài đặt và menu. AI trên máy tính là "AI riêng"; tên kỹ thuật "Ollama" chỉ ở dòng chữ nhỏ. "Dừng" là ngừng việc đang chạy, "Đóng" là cất hộp, "Huỷ" là không làm.
- **Màu đỏ** chỉ cho việc khẩn, lỗi giọng nói và câu chưa gửi được. Một phần hỏng hoặc tắt thì màu cam, như dòng báo của nó ở các màn khác.
- Nền sáng hay tối theo Windows, ở mọi chỗ, kể cả ô hỏi và thẻ trả lời cạnh quả cầu.

## Hôm nay

![Hôm nay, nền tối](design/today-dark.png)
![Hôm nay, nền sáng](design/today-light.png)

- Đầu màn: quả cầu, câu lớn về việc tiếp theo (còn bao lâu, môn gì, phòng nào), đồng hồ, ngày âm lịch và trời lúc này bên phải. Hết việc thì câu lớn nói là hết việc.
- Dưới: dòng thời gian cả ngày (việc đã qua mờ đi, vạch "Bây giờ", việc kế tiếp màu nhấn), hạn nộp với số ngày còn lại, chi tiêu tháng: mỗi loại một màu, có tên và số tiền.
- Hạn nộp và việc cần làm có ô tròn ở đầu hàng, vùng bấm 36 px (44 px trên điện thoại). Bấm thì ô đầy, hàng gạch đi, bấm lại trong 5 giây là hoàn tác.
- Dưới cùng là lịch học tuần này: bảy cột theo giờ, hôm nay có viền. Hết lớp của tuần thì hiện tuần sau; không có lớp thì không có lưới. Chữ không vừa ô thì bỏ cả dòng, không cắt ngang.
- Có gì hỏng, hoặc Pi hay máy tính mất liên lạc: một dòng ở mọi màn theo [mức của nó](#ba-mức-cảnh-báo), có liên kết "Xem Hệ thống". Mức Thông tin chỉ có dòng ở Hôm nay, và nằm trong Hệ thống.
- Mất liên lạc với Pi 4: quả cầu chuyển xám và ghi vậy, ở mọi màn.
- Nút nhanh nằm ngay trên ô lệnh.
- Đạt khi: ở 1280×800, việc kế tiếp là câu chữ lớn nhất (chỉ đồng hồ to hơn), mỗi việc hiện một lần (trừ lớp trong lưới tuần), phần trong ngày hiện đủ không cần cuộn, ở cả hai nền.

## Trò chuyện

![Trò chuyện, nền tối, đang nghe](design/chat-dark.png)
![Trò chuyện, nền sáng, đang trả lời](design/chat-light.png)

![Câu trả lời mang hình của nó](design/2027-01-01/chat-shapes.png)

- Lời VEGAS là chữ trên nền, lời chủ là bong bóng. Câu trả lời mang hình của nó (`shape.ts`): lịch học mỗi ngày một thẻ, danh sách và hạn nộp thành hàng, chi tiêu thành thanh, `[1]` bấm mở đúng trang. Không rõ hình thì vẫn là chữ.
- Câu mới trượt lên 8 px. Mép trên và mép dưới mờ dần 24 px, không cắt ngang chữ.
- Dưới câu trả lời chỉ ghi nơi chạy khi có AI viết. Không ghi mili giây.
- Một lượt riêng tư là một dòng ở giữa có hình khoá, không phải hai bong bóng rỗng.
- Quả cầu lớn bên phải, không đóng khung, dưới nó là trạng thái và câu của lượt này.
- Khi chủ đang nói, quả cầu gợn theo mic, chưa hiện chữ: bộ nghe chỉ nhận cả đoạn đã nói xong. Nói xong, cả câu nghe được hiện dưới quả cầu để
  chủ thấy ngay nếu em nghe nhầm và bấm Dừng.
- Câu nghe được chỉ hiện trên màn của chủ, không ghi vào log.
- Dưới câu nói gần nhất có nút "Sửa": đưa câu đó xuống ô lệnh để chủ chữa rồi tự gửi. Không có ở câu riêng tư; ô lệnh đang có chữ thì nút mờ đi.
- Chờ AI thì không hiện phần trăm hay đếm ngược, vì không đoán được bao lâu.

## Vừa chiếu vừa nói

Khi chủ hỏi bằng giọng nói một điều phải tìm trên mạng, hoặc nhờ mở nhạc ([bản vẽ chạy được](design/live.html), hướng A; việc của từng phần ở brief 0050). Code: `dashboard/src/desk/Show.tsx`; chỗ đứng của mọi thứ là hàm `arrange`.

![Thẻ nổi trên một phần mềm nền sáng](design/show-over-light.png)
![Thẻ nổi trên hình rối, đọc xong](design/show-over-busy.png)

- **Nổi thẳng trên phần mềm đang dùng**, không có cửa sổ bao quanh: `/desk.html?float` là trang trong suốt, chỉ có thẻ, không nối Pi. Thẻ bay ra từ quả cầu nổi thật và xong thì bay về đó. App đang mở toàn màn thì chiếu ngay trong app, với quả cầu của app.
- Câu đang đọc và nút Dừng nằm cạnh quả cầu, ngang tầm nó. Thẻ đang được đọc đứng lớn ở trên câu đó (ở dưới nếu quả cầu nằm cao), có viền sáng. Các thẻ chờ thu nhỏ, dịu đi, xếp phía trên hoặc dưới quả cầu, thẻ kế tiếp ở trên cùng.
- Kéo quả cầu tới góc nào cũng được: thẻ đứng về phía còn trống. Không gì che quả cầu, không gì ra ngoài màn hình.
- Phía sau có thể là bất cứ gì, nên mọi mặt thẻ đều **đặc**, có viền và bóng. Không dựa vào làm mờ nền: trang không thấy được nền.
- Hình theo tiếng: vỏ app báo đang đọc thẻ nào, trang không tự đoán giờ. Nút Dừng luôn thấy được. Esc cũng dừng.
- Đọc xong thì các thẻ đứng cạnh nhau để chủ bấm mở. Một bài nhạc chỉ có một thẻ nên đứng yên.
- Trang không có hình (hoặc hình nhỏ hơn 200×120, tức là logo) thì thẻ thấp, chữ là chính, chỉ có một ô nhỏ mang chữ cái đầu của tên trang. Hình chỉ lấy từ `/show/` của Pi, chữ vào dạng chữ, chỉ mở trang `https`.
- Bốn hiệu ứng, cùng một chất với quả cầu: nhiều nét sóng mảnh xếp cạnh nhau (`dashboard/src/desk/light.tsx`).
  - **Ra** (0,52 giây): thẻ bật khỏi quả cầu theo đường cong, nghiêng rồi mở phẳng, kéo theo một dải sóng; một vệt sáng lướt qua thẻ lớn một lần.
  - **Đổi thẻ** (0,36 giây): thẻ kế tiếp bay ra trước và lớn lên, thẻ cũ thu nhỏ về chỗ chờ. Bắt đầu đúng lúc câu mới bắt đầu.
  - **Đang đọc**: sóng quanh thẻ sáng theo độ lớn của giọng (`vega:level`). Sóng chỉ vẽ một lần; sau đó chỉ độ sáng và cỡ đổi. Dùng màu của bản tối ở cả hai giao diện, vì phía sau có thể sáng hoặc tối.
  - **Về**: đọc xong thì các thẻ bị hút về quả cầu (dưới 0,4 giây). Dừng giữa chừng thì sạch màn hình trong 0,2 giây.
- Câu đang đọc hiện ngay từ từ đầu tiên, không đợi thẻ đáp xuống.
- Chỉ `transform` và `opacity` chuyển động, không làm mờ nhoè; đứng yên thì không vẽ gì. Khi Windows tắt hiệu ứng: chỉ có thẻ đang đọc, đổi tại chỗ bằng mờ dần, không sóng, không vệt sáng.
- Vỏ app gửi `orb: { x, y, r }` (tâm và bán kính vòng của quả cầu, pixel CSS của trang) trong `vega:show`, và nhận lại `vegaDesk.solid([[x, y, rộng, cao], …])`: những chỗ chuột thuộc về thẻ. Chỗ khác thì cú bấm đi xuyên qua.
- Viền sáng mảnh này chỉ có một nghĩa ở mọi chỗ: "em đang nói tới cái này". Chỉ chuột vào thứ gì rồi hỏi cũng dùng đúng viền đó.

## Bảng nổi

Ngày, thời tiết, hẹn giờ, lời nhắc, số đo máy và nhà, nhạc, danh sách, lịch tuần, hạn nộp, chi tiêu, câu trả lời dạng danh sách và một con số, hiện thẳng trên phần mềm đang dùng (brief 0053). Code: `dashboard/src/desk/Panels.tsx`, trời ở `sky.tsx`, vòng và vạch sóng ở `ring.tsx`, hình dáng ở `panels.css`.

![Bảng trên phần mềm nền tối](design/panels-dark.png)
![Bảng trên phần mềm nền sáng](design/panels-light.png)
![Lịch tuần, hạn nộp, chi tiêu, danh sách, một con số](design/2027-01-01/panels-more.png)

- Cùng cửa sổ, cùng đường bay, cùng ánh sáng với thẻ của phần chiếu ở trên: bảng bật khỏi quả cầu với đủ nội dung trên nó, quả cầu toả hai vòng sóng lúc đó. Đường về ngắn hơn (280 ms), chui sau các hẹn giờ, nhỏ dần vào giữa quả cầu, và vòng sóng khép lại. Đáy bảng ngang đáy quả cầu, ở phía còn trống.
- **Một bảng lớn mỗi lúc.** Bảng này sang bảng khác thì đổi hình tại chỗ, không bay về rồi bay ra: chữ cũ đi trước, nền cũ đi sau, nên không lúc nào hai lớp chữ đè nhau hay nhìn xuyên xuống dưới. Cùng loại và cùng các mục (số đo, thời tiết, bài mới) thì bảng đứng yên, chỉ phần đổi mới động. Thẻ trả lời ra thì bảng về hẳn, còn hẹn giờ lánh vào quả cầu rồi tự ra lại.
- **Ngày**: đường nối tự vẽ từ trên xuống, vạch "Bây giờ" đứng giữa việc đã qua và việc sắp tới, việc kế tiếp nói "còn 45 phút". Bảng của ngày khác không có vạch này.
- **Hẹn giờ** là vòng sóng nhỏ, xếp cột trên (hoặc dưới) quả cầu, tối đa ba, cỡ không đổi khi bớt một cái: cái còn lại trượt vào chỗ. Phần sáng là thời gian còn lại; giữa hai giây sóng đứng yên. Mười giây cuối vòng đầy lại, đổi tím và đập từng giây; hết giờ thì đổi vàng, toả sóng sáu giây rồi về, dù bộ não đã gỡ nó khỏi danh sách.
- **Trời** theo mã WMO: quang, ít mây, nhiều mây, sương, mưa phùn, mưa, tuyết, dông; từ 18 giờ tới 6 giờ là trăng sao. Mây có hai lớp nhanh chậm khác nhau, sáng ở phía mặt trời. Tia chớp làm sáng mây và mép bảng; mưa có vài giọt chảy trên kính. Mỗi lớp chỉ vẽ một lần, sau đó chỉ `transform` và `opacity` đổi. Chữ trên trời luôn trắng, trên một lớp tối đủ đọc cả khi trời sáng nhất.
- **Số đo**: số và vòng cùng chạy lên trong 600 ms, một lần. Nhiệt độ của trời không có vòng nên chỉ chạy từ thấp hơn 2 độ, để không lúc nào nói sai hẳn. Vòng đầy tới phần trăm; không có phần trăm thì vòng tròn đủ. Vàng và đỏ luôn đi kèm chữ "Nên để ý", "Quá mức".
- **Lời nhắc** có hai nút, bấm được ngay từ khung hình đầu. "Xong" vẽ dấu tích rồi về (0,5 giây); "Nhắc lại sau 10 phút" trả lời "Em nhắc lại lúc 13:25" rồi về (1,5 giây). Vỏ app phải để cửa sổ thêm từng ấy cộng đường về. Các bảng khác có nút × khi chuột ở trên. Nút dừng của hẹn giờ cũng vậy, và gửi kèm số của hẹn giờ đó: `vegaDesk.panel('timer_stop', id)`.
- **Nhạc**: phần đã nghe là sóng, phần còn lại là vạch mảnh; tạm dừng thì sóng nằm xuống từ từ. Bài mới đẩy bìa và tên bài cũ đi theo hướng vừa bấm. Bìa chỉ nhận `data:image/jpeg` hoặc `png`; nền bảng lấy vài điểm màu của bìa.
- **Lịch tuần** là đúng lưới của Hôm nay. **Hạn nộp**: số ngày còn lại nằm trong vòng, vòng đầy là 14 ngày, từ 2 ngày trở xuống thì vàng. **Chi tiêu**: vòng chia theo loại, màu nào cũng có tên và số tiền bên cạnh.
- **Danh sách** của một câu trả lời chỉ thành bảng khi có từ ba mục. **Một con số** chỉ hiện khi cả câu trả lời là một số hoặc một ngày (phép tính, đổi tiền, đếm ngày), chữ to nhất mà vẫn vừa một dòng.
- **Ảnh không bao giờ vẽ to hơn cỡ thật**, vì vậy không mờ. Bìa giữ đúng tỉ lệ của nó (video thì ngang, tối đa 224×144); ảnh trang web nhỏ hơn thẻ thì đứng giữa nền.
- **Báo trước khi đi**: vỏ app gửi `vega:leaving` = `{ ms, kept? }` lúc bắt đầu đếm. Trong 5 giây cuối viền sáng của bảng cháy dần như dây cháy chậm, từ phía xa về điểm cạnh quả cầu; hai đầu gặp nhau thì bảng về. `ms: null` (chuột ở trên, VEGAS nói tiếp, đã giữ) thì viền sáng lại trong 0,3 giây. Không số, không thanh.
- **Giữ lại**: bấm vào bảng (không phải nút) hoặc nút ghim gửi `vegaDesk.panel('keep')`, bấm lần nữa thì thôi. Ghim chỉ đổi khi vỏ app trả lời `kept`, và chỉ có khi vỏ app biết đếm. Đang giữ thì ghim đứng thẳng, sáng màu, luôn thấy; chưa giữ thì nghiêng và chỉ hiện khi chuột ở trên.
- **Tránh chỗ đang làm**: `vega:panel` có thể kèm `avoid: [x, y, rộng, cao]` (con trỏ chữ hoặc chuột). Bảng đứng trên, dưới, hoặc xa quả cầu hơn; không còn chỗ nào thì đứng chỗ thường. Chỉ tính lúc bảng ra, sau đó không dời.
- **Đang nói tới đâu sáng tới đó**: `vega:panel-lit` = `{ id, lit }`, `lit` là số thứ tự mục, `"weather"`, `"rain"`, hoặc `null`. Mục đó có nền sáng, phần còn lại lùi về nhưng vẫn đọc được.
- **Nhịp vẽ**: mọi thứ vẽ lại nhiều lần dùng chung một nhịp 30 lần mỗi giây (`onBeat` trong `light.tsx`), không theo tần số màn hình. Máy không có card đồ hoạ (máy ảo, CI) thì còn 5 lần mỗi giây và không có vệt bay, như quả cầu: vẽ dồn lại thì trang đứng. Sóng nhạc, vòng số đo và dải trời của bảng ngày còn một nửa sau vài giây. Sóng quanh bảng lặng đi sau 6 giây không có giọng nói, như quả cầu.
- Mọi chữ vào dạng chữ. Chữ dài thì cắt bằng dấu ba chấm, không làm vỡ bảng. Ngày trống có câu riêng.
- Tắt hiệu ứng trong Windows: bảng hiện mờ dần tại chỗ, không sóng, trời đứng yên. Viền không cháy mà mờ dần. Không có gì trên màn hình thì không vẽ gì.

## Trò chuyện nổi, và thứ đang trỏ

Code: `dashboard/src/desk/Talk.tsx`. Ngoài app (cạnh quả cầu nổi, trên cửa sổ khác) thì pc-agent vẽ theo cùng các quy tắc này.

- Đang nói chuyện mà app mở ở màn khác Trò chuyện: quả cầu nhỏ ở góc dưới bên phải, thẻ của lượt này bên trái nó, trên ô lệnh. Hôm nay đã có quả cầu lớn nên chỉ có thẻ. Cửa sổ gọn và màn Trò chuyện đã hiện lượt nói nên không có thẻ này.
- Trong thẻ: câu của chủ (mờ, một dòng), rồi câu trả lời, tối đa sáu dòng. Dài hơn thì có "Đọc cả câu" mở Trò chuyện. Lúc đang nghe thì chưa hiện chữ của lượt trước.
- Nút Dừng luôn có. Hết trò chuyện thì thẻ tự đi; câu trả lời gần nhất còn trên ô lệnh như trước.
- Hỏi về thứ con chuột đang trỏ: viền sáng ôm đúng thứ đó, thẻ đứng ở phía còn trống cạnh nó và không che nó. Thứ đó to gần hết màn thì thẻ về góc. Viền đi theo khi cuộn, mất khi đổi màn hay đổi cỡ cửa sổ.
- Tắt viền: Esc hoặc nút trên thẻ ("Dừng" lúc đang nói, sau đó là "Bỏ viền"). Esc này không ẩn cửa sổ.
- Vỏ app báo thứ đang trỏ bằng `vega:point` = `{ box: [x, y, rộng, cao] }`, tính bằng pixel CSS của trang, hoặc `null` khi thôi. Trang không tự đoán.

## Hệ thống

- Câu lớn nói chung cả hệ: phần nào hỏng hoặc tắt, còn mấy phần chưa rõ. Chỉ nói "tốt" khi biết rõ mọi phần.
![Hệ thống](design/2027-01-01/system.png)

- Dưới câu lớn là các vòng số: nhiệt độ, RAM, ổ đĩa của Pi 4, ổ của máy tính. Vàng khi nên xem, đỏ khi quá cao; không biết thì không vẽ.
- **24 giờ qua**: nhiệt độ và RAM của Pi 4, mỗi thứ một đường trên thang cố định, nên ngày yên trông yên. Vạch đứt là mức nên xem. Pi tắt lúc nào thì đường đứt lúc đó, không nối qua. Rê chuột, hoặc phím mũi tên, đọc từng mốc 5 phút.
- Các phần gom bốn nhóm. Nhóm đang tốt thu còn một dòng; nhóm có chuyện tự mở và đứng đầu.
- Mỗi phần gọi theo việc nó làm ("Nghe sếp nói"); tên kỹ thuật, máy, bản và thời gian ở dòng chữ nhỏ.
- Trạng thái luôn có chữ, màu chỉ đi kèm: Đang chạy tốt, Nên xem, Hỏng hoặc tắt, Chưa rõ (kèm lý do), Sếp đang tắt (mic, không phải lỗi).
- Bộ não không trả lời thì màn nói vậy và không hiện số liệu cũ. Không có nút khởi động lại; "Chi tiết kỹ thuật" mở Cài đặt › Máy và dịch vụ.

## Cài đặt

![Lịch học và chi tiêu](design/2027-01-01/study.png)

- Là một màn của app: thanh trái và ô lệnh đứng yên khi mở. Danh sách mục nằm trong màn; màn hẹp thì danh sách là một ô chọn ở trên.
- Trang đầu là thứ chủ hay đổi: giọng nói và mic, thông báo, riêng tư, AI. Thứ kỹ thuật, kể cả "Cảnh và luật" (file cấu hình), nằm dưới nhóm "Chi tiết kỹ thuật", gập lại tới khi bấm. "Cảnh và luật" hiện mỗi cảnh làm gì trước; file nằm sau nút "Sửa bằng chữ". "Cây và cửa" chỉ có trong danh sách khi nhà có máy tưới cây hoặc khoá cửa.
- Một tên cho một thứ. Việc, hạn, lịch học đã có ở Hôm nay, tình trạng các phần đã có ở Hệ thống: Cài đặt không có bản riêng. "Lịch học và chi tiêu" dùng đúng lưới tuần và thanh chi tiêu của Hôm nay, kèm bảng đủ mọi lớp và khoản.
- Thành phần (Astryx) lấy màu, cỡ chữ, góc bo từ `packages/brand/tokens.css` qua `dashboard/src/admin/admin.css`. File đó không có mã màu riêng (có test).
- Mỗi thứ là một dòng: tên, một câu nói nó làm gì, nút hoặc trạng thái ở bên phải. Tên khoá trong `brain.env` chỉ ở dòng chữ nhỏ, và chỉ trong "Chi tiết kỹ thuật". Thứ chưa dùng được thì không có công tắc.
- Bảng: chữ dài xuống dòng, không bị cắt. Trên điện thoại chỉ còn cột chính, phần còn lại nằm trong chi tiết. Bảng trống là một câu, không phải khung rỗng. Nút của dòng chỉ có viền, nằm sát mép phải, ngang giữa dòng. Từ 8 dòng mới có ô tìm.
- Mic là một công tắc chung cho app, quả cầu, khay và Cài đặt. Cài đặt đổi ở máy khác thì hiện ra trong 10 giây.
- Địa chỉ cũ `/admin` và `/console` tự chuyển tới đúng mục.

## Điện thoại

![Hôm nay và Trò chuyện trên điện thoại](design/phone.png)

- Bốn màn là thanh ở đáy, vừa tầm ngón cái; ô lệnh ngay trên thanh. Nút nhanh là một hàng trượt ngang.
- Hôm nay mở đầu bằng quả cầu, ngày ở cạnh nó. Không có đồng hồ: máy đã có sẵn. Quả cầu ở đây chỉ nghỉ hoặc nghĩ (đang chờ câu trả lời), vì trang trên điện thoại chưa có mic.
- Trò chuyện chưa có câu nào thì quả cầu đứng giữa màn với một câu mời; có câu rồi thì nó nằm nhỏ ở đầu màn, luôn thấy.
- Lịch tuần là từng ngày xếp dọc, bỏ ngày đã qua và ngày không có lớp.
- Câu cần xác nhận trượt lên từ đáy, nút cao 52 px.

## Ánh sáng quanh màn hình và chữ theo lời

![Đang nghe, đang nghĩ, đang nói](design/2027-01-01/talking.png)

- Ánh sáng từ góc quả cầu toả ra hai phía, chạy quanh màn. Giọng sếp và giọng VEGAS cũng chạy theo đường đó: nói to thì sáng sâu vào hơn. Đang nghĩ thì có hai đốm sáng chạy vòng.
- Ánh sáng **tan hết về 0** ở mép trong, không có vạch, không có góc nhọn. Bản cũ bị cắt khi còn 13 %, nên thành một đường kẻ.
- Màu chảy từ từ theo trạng thái, lấy từ màu sóng của quả cầu. Đổi trạng thái thì màu hoà sang nhau.
- Khi nói, chữ bật lên từng từ cạnh quả cầu, tối đa hai dòng, không khung, không che chuột. Chữ đúng như câu viết (ABC301), còn giọng đọc từng chữ cái.
- Giọng đọc (`voice/spoken.py`) nói như người: "4 giờ 45 chiều", "ngày mùng 5 tháng 1", "đê bê, năm một hai", mỗi lớp mỗi hạn một câu, sau mỗi câu nghỉ thật.
- Đã có bảng, thẻ hoặc ô trả lời thì không hiện thêm chữ này.
- Windows tắt hiệu ứng thì ánh sáng đứng yên, chữ hiện tại chỗ.

## Màn mini

![Màn mini](design/2026-12-29/mini-after.png)

- Nền đen, ô kính mờ, thẻ lớn trắng. Màu chỉ có ở quả cầu và ở cảnh báo.
- VEGAS đang làm gì thì là vòng sóng của quả cầu, đúng màu trạng thái, biểu tượng ở giữa; sóng chảy khi nghe hoặc nghĩ. Không còn hình tròn trơn.
- Không ai dùng một phút thì tự chuyển: đồng hồ 14 giây, rồi thời tiết ngoài trời, trong phòng, việc sắp tới, mỗi thứ 7 giây. Một vệt sáng lượn sóng quét mặt mới vào. Không biết hoặc số đã cũ thì bỏ qua mặt đó.

![Màn mini lúc nghỉ](design/2027-01-01/mini-idle.png)

- Hàng cuối luôn đầy chiều ngang. Mất kết nối thì ô VEGAS ghi "Chưa nối". Chưa có số đo thì ghi "—".
- Hai bản cùng hình: `infra/pi/mini-screen/vega_mini.py` (màn thật) và `dashboard/mini.html`.

## Ba mức cảnh báo

![Màn chính: việc cũ, cần chú ý, khẩn, thông tin](design/levels-main.png)

| Mức | Khi nào | Màn chính | App | Quả cầu nổi | Điện thoại |
|---|---|---|---|---|---|
| Thông tin | Lời nhắc, giờ học, gợi ý; hoặc việc đã biết quá một ngày | Xanh. Việc cũ chỉ là một dòng ở đầu màn, không có thẻ | Dòng chữ mờ | Như thường | Im lặng |
| Cần chú ý | Việc mới, chờ được: Pi 3 im lặng, dịch vụ ngừng chạy, sao lưu lỗi, thiết bị mất kết nối | Vàng, không kêu | Dòng màu cam | Như thường | Im lặng |
| Khẩn | Phải làm ngay: báo khói, kính vỡ, cửa mở khi không ai ở nhà, Pi quá nóng, dữ liệu đang mất | Đỏ cả màn, có tiếng báo | Dòng viền đỏ | Đỏ, "Có việc khẩn" | Reo |

- Chỉ mức Khẩn được đỏ cả màn hoặc kêu. Khẩn không chờ hết giờ tập trung.
- Việc còn đó quá một ngày thì hạ một mức và ghi "đã 11 ngày". Riêng Pi 3 ghi ngày thấy lần cuối, vì Pi 4 có thể cũng tắt trong quãng đó. Việc mới luôn nổi hơn việc cũ.
- Mỗi cảnh báo nói chuyện gì và phải làm gì, bằng tiếng Việt. Mức luôn có chữ và hình riêng, không chỉ màu.
- Bộ não quyết định mức (`level`, contract v30); các màn chỉ vẽ theo.

## Khi đăng nhập Windows

Chỉ hiện quả cầu. App mở bằng `Ctrl+Alt+V`.

## Chưa được duyệt

Luôn hiện VEGAS đang làm gì, và tự động chặn chữ sai kiểu là đề xuất riêng trong [lộ trình chung, PR 273](https://github.com/BanhKhuc04/vega/pull/273), không thuộc tài liệu này.
