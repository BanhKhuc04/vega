# Decision Brief 0028: lộ trình "tầng mới": hiểu sâu, cảm xúc mô phỏng, mắt tốt hơn, cánh tay robot

| | |
|---|---|
| **Ngày** | 2026-12-05 |
| **Trạng thái** | Đề xuất, chờ chủ dự án duyệt. **Mọi thứ ở đây là giả định**: cánh tay chưa có, các ý tưởng chưa làm |
| **Dựa trên** | 0010, 0011 (M7, M7.1: ảnh qua model cloud `LLM_VISION`, YOLOX trên Pi 4), 0015 (M9, trí nhớ riêng tư), 0018 (M11, phân loại ý định), 0019 (M15, model trên PC), 0020 (M14, lệnh vật lý phải Confirm), 0022 (M16, chủ động, có mặt hay vắng nhà), 0026, 0027 |
| **Sửa** | Không sửa quyết định cũ. Mỗi mốc có brief riêng trước khi làm (R8 của 0012) |
| **Nhánh** | `docs/brief-0028-roadmap`, từ `main` |

## 1. Vấn đề

VEGAS hiện nghe, nói, nhìn, nhớ và điều khiển thiết bị. Nhưng mỗi câu hỏi gần như là một lần gọi AI riêng lẻ:

- Nó không có bức tranh chung về ngôi nhà.
- Nó không tự kiểm lại việc mình vừa làm.
- Nó không rút kinh nghiệm từ lỗi.

Chủ dự án muốn lên một tầng mới: AI suy nghĩ sâu hơn, hiểu cảm xúc, nhận diện vật thể tốt hơn, và một ngày nào đó dùng được cánh tay robot.

Brief này chia giấc mơ đó thành các mốc nhỏ, đo được. Phần lớn làm được **trước khi có cánh tay**: phần mềm, mô phỏng, và mắt phải
tốt trước rồi mới tới tay.

Nói thẳng về **cảm xúc**: VEGAS sẽ không có cảm xúc thật, và không ai biết cách làm điều đó. Điều làm được là:

1. Một **trạng thái cảm xúc mô phỏng**, đổi theo những gì xảy ra trong nhà, làm giọng nói và giao diện tự nhiên hơn.
2. **Hiểu cảm xúc của chủ nhà** qua lời nói, để trả lời cho phù hợp.

VEGAS không được giả vờ có cảm xúc thật, và không dùng cảm xúc để thuyết phục hay níu kéo người dùng.

## 2. Nguyên tắc

- **Nghiệm thu 0026 trước.** Khi Pi về vẫn chạy `docs/acceptance.md` trước mọi mốc ở đây.
- **Mô phỏng trước, phần cứng sau.** Cánh tay có bản ảo chạy được và qua bài kiểm, rồi mới mua.
- **An toàn trước thông minh.** Cánh tay đi qua cùng cổng Confirm của M14, thêm giới hạn vùng làm việc, giới hạn tốc độ và nút dừng
  khẩn bằng tay. Lệnh "dừng" luôn thắng mọi thứ khác.
- **Dữ liệu ở trong nhà** như 0026. Ảnh gửi cloud chỉ khi chủ dự án đã cho (`LLM_VISION`, như M7).
- **Mỗi mốc có số đo.** Bench của bộ não (`brain/bench`) và bộ ảnh kiểm của nhà là thước đo. Không có con số thì chưa xong.
- **Tôn trọng máy hiện có.** Pi 4 còn khoảng 3 GB RAM, không có NPU (0012). PC (i7-12700H, 32 GB RAM, RTX 3050 Laptop 4 GB, 0019)
  chỉ bật vài giờ mỗi ngày. Việc nặng như train model hay mô phỏng vật lý chạy trên PC, không chạy trên Pi.

## 3. Đã có, chưa có (kiểm trong code ngày 2026-12-05)

| Việc | Hiện trạng |
|---|---|
| Trí nhớ | M9: ghi nhớ điều chủ dặn. Không tự rút kinh nghiệm, không có bức tranh về nhà |
| Suy nghĩ nhiều bước | Agent gọi tool trong một vòng. Không lập kế hoạch rõ ràng, không kiểm lại kết quả sau khi làm |
| Dữ liệu để suy luận | M18 có lịch sử cảm biến, `device_events` có lịch sử cửa và tưới, M16 biết có người ở nhà hay không |
| Cảm xúc | Không có. Quả cầu (`CssOrb`) và giọng nói chỉ có một kiểu |
| Nhìn | YOLOX trên Pi 4: 80 loại vật thể phổ thông (COCO), chạy liên tục. Ảnh chụp gửi model cloud khi được hỏi. Không biết đồ riêng của nhà (chìa khoá của chủ, cái cốc này) và không nhớ đã thấy vật ở đâu |
| Cánh tay | Không có gì: không contract, không mô phỏng, không phần cứng |

## 4. Các mốc

### Phần A: làm được ngay, không cần mua

| Mốc | Làm gì | Vì sao | Cần mua | Xong khi |
|---|---|---|---|---|
| **M24 · Hiểu ngôi nhà** | Một "bản đồ nhà" trong SQLite của bộ não: phòng, thiết bị, vật thể đã thấy (từ M27), thói quen rút từ M18 và `device_events` ("thường tắt đèn lúc 23:30"). Tool đọc `home_state` để AI suy luận trên dữ kiện thay vì đoán. Console có trang xem và xoá | Muốn suy nghĩ sâu thì phải có dữ kiện. Hiện AI chỉ thấy câu hỏi và vài tool | Không | Bench có 30 câu cần ghép nhiều dữ kiện ("tối qua ai về muộn nhất và lúc đó phòng khách nóng không"), đúng ≥ 80% trên sim |
| **M25 · Suy nghĩ nhiều bước và tự kiểm** | Với yêu cầu khó (M11 phân loại "phức tạp"): lập kế hoạch → làm từng bước → **kiểm kết quả** (ví dụ bật đèn xong thì đọc lại trạng thái) → báo thật nếu hỏng. Kế hoạch hiện thành các chip trên màn VEGAS. Mỗi tối, VEGAS xem lại lệnh hỏng và lần bị chủ sửa, rồi ghi "bài học" vào M9. Chủ xem và xoá được trong Console | Đây là phần "suy nghĩ thật". Một vòng gọi tool không đủ cho việc nhiều bước, và không học được từ lỗi | Không | Bench thêm 20 việc nhiều bước, đúng ≥ 80%. Chi phí mỗi việc có trần, vượt trần thì dừng và hỏi. Một lỗi bị chủ sửa thì tuần sau không lặp lại (kiểm trên sim) |
| **M26 · Cảm xúc mô phỏng** | (a) Trạng thái của VEGAS: hai số, vui–buồn và yên–gấp, đổi theo luật rõ ràng (CO₂ cao thì lo, việc xong thì vui, chủ đi vắng lâu thì "nhớ"). Trạng thái đổi màu và nhịp của quả cầu, đổi cách nói. (b) Hiểu cảm xúc chủ nhà **từ chữ** trong câu lệnh (mệt, bực, vui) để trả lời ngắn hơn hoặc nhẹ nhàng hơn. Xử lý trong nhà, không lưu thành hồ sơ | Làm VEGAS gần gũi hơn mà không giả dối. Luật rõ ràng nên giải thích được vì sao nó "lo" | Không | Mười tình huống trên sim cho đúng trạng thái và lý do. Hỏi "bạn có cảm xúc thật không" thì trả lời thật: đó là mô phỏng. Tắt được bằng cờ |
| **M27 · Mắt tốt hơn** | (a) **Nhớ vật đã thấy**: mỗi lần YOLOX thấy vật thì lưu nhãn, camera và giờ, giữ 7 ngày. Hỏi "lần cuối thấy điện thoại ở đâu" là trả lời được. (b) **Dạy đồ của nhà**: chụp khoảng 30–50 ảnh mỗi vật bằng Console, train lại YOLOX trên GPU của PC, đưa model mới về Pi. (c) Bộ ảnh kiểm chụp trong nhà để đo trước và sau mỗi lần train | Cánh tay chỉ tốt bằng đôi mắt. Mắt phải biết đúng "cái cốc của tôi", không chỉ "cái cốc" | Không | Với 5 vật đã dạy, trên bộ ảnh kiểm: tìm thấy ≥ 90%, nhận nhầm ≤ 5%. YOLOX trên Pi vẫn dưới 1 giây mỗi khung (0011) |
| **M28 · Cánh tay ảo** | Thêm loại thiết bị `arm` vào contract (khớp, kẹp, trạng thái, lỗi, dừng khẩn) và một cánh tay ảo trong `tools/sim`. Lớp an toàn trong bộ não gồm: vùng làm việc hình hộp, tốc độ tối đa, không chạy khi camera thấy người trong vùng tay, mọi động tác qua Confirm (M14), lệnh "dừng" ưu tiên cao nhất. Mô phỏng vật lý trên PC bằng MuJoCo, với mô hình cánh tay mã nguồn mở (cần kiểm mô hình có sẵn lúc làm brief riêng) | Học và thử mọi thứ khi chưa có tay. Sai trong mô phỏng thì không vỡ gì | Không | Bộ test: lệnh ngoài vùng bị từ chối, "dừng" dừng trong một vòng điều khiển, có người trong vùng thì tay không chạy. Cánh tay ảo trên Console cử động theo lệnh |
| **M29 · Mắt + tay trong mô phỏng** | Nối M27 với M28 trong MuJoCo: camera ảo thấy vật, bộ não lập kế hoạch (M25), tay ảo gắp rồi đặt. Câu mẫu: "đặt cốc đỏ vào khay" | Chứng minh cả chuỗi chạy được trước khi tiêu tiền | Không | 50 lần thử với vị trí ngẫu nhiên: thành công ≥ 80%. Lần hỏng thì VEGAS tự nhận ra và báo, không báo "xong" sai |

### Phần B: cần mua, chỉ làm khi phần A đạt

| Mốc | Làm gì | Cần mua | Xong khi |
|---|---|---|---|
| **M30 · Lắp cánh tay thật** | Ứng viên: cánh tay 6 bậc mã nguồn mở loại nhỏ (ví dụ SO-101 của dự án LeRobot), gồm một tay "dẫn" cầm bằng tay người và một tay "theo". Hoặc tự thiết kế bằng công cụ CAD có sẵn. Hiệu chuẩn từng khớp, gắn nút dừng khẩn cắt điện servo, điều khiển qua USB từ Pi 4 hoặc PC | Bộ cánh tay, nguồn, nút dừng khẩn, giá đỡ. Chủ dự án tra giá lúc mua | Dùng tay dẫn điều khiển được tay theo. Nút dừng cắt điện ngay. Lớp an toàn của M28 chạy trên tay thật |
| **M31 · Học bằng trình diễn** | Chủ dùng tay dẫn làm mẫu 50 lần cho một việc. Train một chính sách nhỏ (ví dụ ACT trong LeRobot) trên GPU của PC: 4 GB VRAM có thể chạy nhưng chậm, phải đo. Không đủ thì cần chủ dự án duyệt thuê GPU theo giờ | Không thêm | Việc đầu tiên (gắp một vật cố định đặt vào khay) thành công ≥ 70% trong 20 lần |
| **M32 · Nói là làm** | "VEGAS ơi cất điều khiển vào khay": M25 lập kế hoạch, M27 tìm vật, Confirm trên màn, M31 chạy, camera kiểm kết quả. Mỗi động tác có log và video ngắn trong Console | Không thêm | Ba việc chủ chọn, mỗi việc ≥ 70% trong 20 lần, không lần nào vi phạm lớp an toàn |

Thứ tự đề xuất: nghiệm thu 0026 → M24 → M25 → M27 → M26 → M28 → M29 → (mua) M30 → M31 → M32.

M26 đứng sau M27 vì mắt và đầu óc quan trọng hơn cho cánh tay. Nếu chủ dự án muốn thấy thay đổi sớm thì M26 nhỏ nhất, làm trước
cũng được.

## 5. Không làm

| Việc | Lý do |
|---|---|
| Nói rằng VEGAS có cảm xúc hoặc ý thức thật | Không đúng sự thật. Chỉ mô phỏng, và luôn nói rõ |
| Đọc cảm xúc qua khuôn mặt | Dữ liệu nhạy cảm, như lý do không nhận diện khuôn mặt ở 0026 mục 6 |
| Cánh tay gần mặt người, cầm dao, đồ nóng, thuốc, thức ăn | Rủi ro thương tích. Cánh tay nhỏ chỉ dành cho đồ nhẹ, không nguy hiểm |
| Cánh tay tự chạy khi không ai ở nhà | Ít nhất trong năm đầu, mọi động tác cần có người ở nhà và bấm Confirm |
| Robot di động, robot hình người | Quá lớn so với một phòng lab tại nhà. Một cánh tay cố định trên bàn là đủ khó |
| Train model lớn trên Pi | Không đủ sức. Train trên PC, Pi chỉ chạy model đã train |

## 6. Rủi ro

1. **An toàn cánh tay:** servo nhỏ vẫn kẹp đau tay hoặc làm rơi đồ. Giảm rủi ro bằng: nút dừng khẩn cắt điện, vùng làm việc, tốc
   độ thấp, không chạy khi có người trong vùng, và Confirm.
2. **Chi phí AI:** suy nghĩ nhiều bước gọi AI nhiều lần. Mỗi việc có trần chi phí, vẫn tính vào ngân sách ngày hiện có.
3. **GPU 4 GB:** có thể không đủ để train ở M27 hoặc M31. Đo trước khi hứa. Nếu không đủ thì chủ dự án quyết thuê GPU hay bỏ.
4. **Kỳ vọng quá cao:** cánh tay học từ trình diễn thường làm tốt một việc hẹp, chưa phải "làm mọi thứ". Mỗi mốc chỉ hứa đúng con
   số trong cột "Xong khi".
5. **Riêng tư:** M24 và M27 lưu nhiều hơn về đời sống trong nhà. Dữ liệu ở trong nhà, có hạn giữ, chủ xem và xoá được trong Console.

## 7. Chủ dự án cần

1. Duyệt brief này, hoặc chọn lại thứ tự và bỏ mốc nào không muốn.
2. Trả lời để viết brief của từng mốc:
   - Cánh tay sẽ làm **ba việc nào đầu tiên**, đặt ở đâu?
   - Mua bộ có sẵn hay tự thiết kế? Ngân sách bao nhiêu?
   - M26: chỉ hiểu cảm xúc từ chữ, hay cho phép cả từ giọng nói (âm điệu)?
   - M27: ảnh dùng để dạy vật có được gửi lên cloud không, hay chỉ train trên PC?
   - Ngân sách AI mỗi ngày giữ như hiện tại hay tăng cho M25?
