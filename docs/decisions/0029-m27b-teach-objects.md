# Decision Brief 0029: M27(b), dạy VEGAS nhận đồ của nhà bằng cách so ảnh mẫu

| | |
|---|---|
| **Ngày** | 2026-12-07 |
| **Trạng thái** | Đã duyệt (2026-12-07). T1 xong phần trên PC: ba file ONNX và số tốc độ (mục 3). Còn đo trên Pi 4 và đo độ chính xác trên ảnh thật. T2, T3 xong trên PC (mục 4). Model đăng ở release `embed-v1`, Dockerfile tải và kiểm SHA-256 lúc build. Còn T4 (Pi và ảnh thật) |
| **Dựa trên** | 0028 (M27, câu trả lời mục 7 ngày 2026-12-07: so ảnh mẫu bằng model ONNX trên Pi, ảnh dạy được gửi cloud), 0011 (L9 model cố định lúc build, L10 hai lõi), 0010 (M7, `LLM_VISION`), 0002 D8 (camera chỉ chạy khi có người xem hoặc hỏi) |
| **Sửa** | Không sửa quyết định cũ. `SIGHT_EVERY_S` vẫn tắt |
| **Nhánh** | `docs/brief-0029-m27b`, từ `main` sau khi `feat/m27-eyes` vào `main` |

## 1. Vấn đề

YOLOX trên Pi 4 chỉ biết 80 loại vật phổ thông (COCO). Nó thấy "Cốc" nhưng không biết đó là cốc của chủ nhà. Một số đồ hay thất
lạc, như chìa khoá hay ví, không có trong 80 loại nên YOLOX không thấy được.

Phần M27 đã xong có sẵn:

- Console (tab Memory, mục Teach objects) chụp ảnh "để dạy" và "để kiểm" theo tên vật, lưu ở `vision-set/<teach|test>/<tên>/`.
- `vision/eval.py` đo tỉ lệ tìm thấy và tỉ lệ nhận nhầm trên ảnh kiểm.
- Bảng `last_seen` và `home_state` ghi lại vật camera đã thấy.

Chỉ còn thiếu bước nhận ra đúng vật của nhà.

## 2. Cách làm

Chủ dự án đã chọn cách (2) ở mục 7 của 0028: **so ảnh mẫu**. Cách này không train lại YOLOX và không cần vẽ khung cho từng ảnh.

1. **Model nhúng ảnh** (image embedding): biến một vùng ảnh thành một dãy số (vector). Hai ảnh của cùng một vật cho hai vector
   gần nhau. Chạy bằng `onnxruntime` trên CPU, như YOLOX.
2. **Học (trên Pi, vài giây):** với mỗi ảnh "để dạy", YOLOX tìm khung của loại vật cha (ví dụ "Cốc"), cắt vùng đó ra rồi tính
   vector. Mỗi vật được dạy giữ 30–50 vector mẫu trong `vision-set/teach.npz`. Khi ảnh dạy thay đổi thì tính lại.
3. **Nhận (khi camera đang chạy):** YOLOX thấy "Cốc" → cắt khung → tính vector → so với các mẫu của những vật cùng loại cha. Nếu
   giống nhất và vượt ngưỡng thì đổi nhãn thành tên chủ dạy ("Cốc của tôi"), kèm độ giống. Không vượt ngưỡng thì giữ nhãn "Cốc".
4. **Vật YOLOX không biết** (chìa khoá, ví): khi dạy, chủ chọn loại cha là "Không có". Lúc nhận, VEGAS chia khung hình thành ô
   3×3, so từng ô với mẫu, mỗi giây một lần. Cách này yếu hơn và chậm hơn, nên có số đo riêng (mục 4).

Nhãn mới đi qua các đường đã có: màn Vision, `GET /seen`, bảng `last_seen`, `home_state`. Bộ não không phải sửa gì để trả lời
"lần cuối thấy cốc của tôi ở đâu".

### Dùng cloud (chủ dự án đã cho phép, 2026-12-07)

Có hai chỗ dùng, cả hai chỉ xảy ra khi chủ thao tác, camera không gửi ảnh lên cloud liên tục:

- **Lọc ảnh dạy:** sau khi chụp, `LLM_VISION` kiểm mỗi ảnh có đúng vật và đủ rõ không. Ảnh hỏng được đánh dấu trong Console để chủ
  xoá. Khoảng 50 ảnh mỗi vật, chi phí dưới $0,05 mỗi vật với model rẻ. Tính vào `BUDGET_USD_DAY` ($0,50).
- **Ý kiến thứ hai:** khi chủ hỏi ("đây có phải cốc của tôi không") và độ giống nằm sát ngưỡng, bộ não gửi ảnh chụp và một ảnh mẫu
  cho model cloud quyết. Đây là đường M7 đã có, thêm ảnh mẫu.

## 3. Chọn model nhúng ảnh

Chưa có số đo nào trên Pi. Bước đầu tiên là đo hai ứng viên rồi chọn theo số liệu, không đoán.

| Ứng viên | Giấy phép | Ưu | Nhược |
|---|---|---|---|
| **DINOv2 ViT-S/14** (Meta), lượng tử hoá int8 | Apache-2.0 | Mạnh khi nhận đúng một vật cụ thể (instance), không cần train | Nặng hơn, có thể vài trăm ms mỗi vùng ảnh trên Pi 4 |
| **MobileNetV3-Large** (torchvision, lớp đặc trưng) | BSD-3 | Nhẹ, nhanh | Học để phân loại chung, có thể lẫn hai cái cốc khác nhau |

Theo L9: file ONNX được xuất một lần trên PC, đăng thành tệp đính kèm release của repo, Dockerfile tải theo URL có phiên bản và kiểm
SHA-256. Lúc chạy không tải gì. PC chỉ cần PyTorch cho bước xuất file này, không train.

### Kết quả T1 trên PC (2026-12-07)

`vision/export_embed.py` xuất ba file. File ONNX cho cùng vector với PyTorch: cosine 1,0 với fp32, 0,983 với int8. Đo bằng
`vision/bench_embed.py`, 50 lần, 2 luồng (L10), trên i7-12700H, ảnh `brain/fixtures/desk.jpg`:

| File | MB | ms mỗi vùng ảnh | p90 ms | RAM thêm MB | Độ dài vector | SHA-256 |
|---|---|---|---|---|---|---|
| `mobilenetv3_large.onnx` | 11,3 | 3,1 | 3,5 | 28 | 960 | `e8f700c9…843c9` |
| `dinov2_vits14.onnx` | 84,2 | 69,3 | 71,1 | 108 | 384 | `c2c055de…bcb2` |
| `dinov2_vits14_int8.onnx` | 22,9 | 37,6 | 38,4 | 50 | 384 | `f92296f9…62803` |

Còn thiếu hai số để chọn model:

1. **Tốc độ trên Pi 4.** Cortex-A72 chậm hơn i7-12700H nhiều lần, chưa đo nên không đoán hệ số.
2. **Độ chính xác.** Chưa có ảnh dạy/kiểm thật. Bản int8 lệch fp32 một chút (cosine 0,983), cần xem có làm giảm tỉ lệ tìm thấy không.

Tạm chọn: **`dinov2_vits14_int8`**. Bản này nhỏ hơn và nhanh gần gấp đôi bản fp32, và DINOv2 được thiết kế để nhận đúng từng vật.
MobileNetV3 là phương án dự phòng nếu Pi quá chậm. Lệnh đo lại khi Pi về và có ảnh:

```
python vision/bench_embed.py models/*.onnx --set <vision-set copied from the Pi>
```

## 4. Mốc con

| Mã | Làm gì | Xong khi |
|---|---|---|
| **T1 · Đo** | `vision/bench_embed.py`: thời gian mỗi vùng ảnh, RAM, và độ chính xác trên ảnh dạy/kiểm của hai model. Chạy trên PC trước, trên Pi khi Pi về | Có bảng số cho cả hai model. Chọn một model, ghi vào brief này |
| **T2 · Học và nhận** | `vision/matcher.py` (học, so, ngưỡng), `POST /teach/reload` trong `vega-vision`, compose mount `vision-set/` chỉ đọc. Bộ não gọi reload sau khi lưu hoặc xoá ảnh. Test trên ảnh mẫu trong `brain/fixtures` | Test Python pass. Trên sim, ảnh cốc mẫu ra nhãn đã dạy |
| **T3 · Console** | Teach objects: chọn loại cha, xem số ảnh dạy và ảnh hỏng (lọc cloud), nút "Học lại", xoá một vật cùng mọi ảnh của nó | E2e Console pass, có ảnh chụp màn hình |
| **T4 · Đo thật** | `eval.py` chạy cả matcher. Chủ chụp ảnh 5 vật trong nhà | Theo 0028: mỗi vật tìm thấy ≥ 90 %, nhận nhầm ≤ 5 %. YOLOX cùng matcher dưới 1 giây mỗi khung trên Pi 4. `vega-vision` dùng thêm không quá 300 MB RAM |

T1–T3 làm được ngay trên PC và CI. T4 cần Pi và ảnh thật.

### Kết quả T2 (2026-12-07)

Đã làm: `vision/matcher.py`; `GET /teach` và `POST /teach/reload` trong `vega-vision`; compose mount volume của bộ não chỉ đọc ở
`/brain-data` (`VISION_SET`, `TEACH_THRESHOLD` mặc định 0,6); bộ não gọi reload sau mỗi ảnh "để dạy". Test: Python 22/22, JS 814/814.

Khác bản đề xuất:

- **Loại cha tự suy ra**, không chọn trong Console: loại mà YOLOX thấy trong ít nhất nửa số ảnh dạy. Không đủ thì là "không có", và
  vật đó được tìm theo ô 3×3.
- **Vector giữ trong bộ nhớ**, không ghi `teach.npz`: volume được mount chỉ đọc. Tính lại khi khởi động (12 ảnh: 1,5 giây trên PC).
- **Model trong image:** `dinov2_vits14_int8.onnx` đăng ở release `embed-v1` của repo (2026-12-07). Dockerfile tải và kiểm SHA-256 lúc
  build (L9). Image lớn thêm khoảng 23 MB. Thiếu file thì `vega-vision` ghi log và chạy như cũ.

Thử trên sim (PC, YOLOX-Nano và DINOv2 int8 thật, ảnh `desk.jpg`, 12 ảnh dạy mỗi vật cắt từ chính ảnh đó):

| Vật | Loại cha suy ra | Kết quả |
|---|---|---|
| Sổ tay | Không có (ô 3×3) | Đúng ô góc phải trên, độ giống 0,68. Các ô khác 0,31–0,46, nên ngưỡng 0,6 tách được. Có trong `/seen` |
| Cốc | **Bồn cầu** | YOLOX gọi cái cốc chụp gần là "Bồn cầu". Trong ảnh toàn cảnh YOLOX không thấy gì, nên cốc không được nhận |

Bài học cho T3: ảnh dạy phải chụp **ở khoảng cách camera thường thấy vật**, không chụp sát. Nếu không, YOLOX gọi vật bằng một loại khác
lúc dạy và lúc nhận. `desk.jpg` là ảnh vẽ, nên YOLOX không thấy vật nào trong đó. Số đo thật phải chờ T4.

Thời gian một khung trên PC: 353 ms khi có ô 3×3 (9 vùng ảnh). Trên Pi 4 chắc chắn chậm hơn nhiều. Đây là rủi ro 1, đo ở T4.

### Kết quả T3 (2026-12-07)

Console, tab Memory, mục Teach objects (ảnh: `docs/screenshots/m27b/teach-objects.png`):

| Cột hoặc nút | Lấy từ đâu |
|---|---|
| Seen as | Loại cha mà `vega-vision` suy ra (`GET /teach`). Chủ dự án chọn chỉ hiển thị, không cho chọn tay (2026-12-07). "none (whole frame)" là tìm theo ô 3×3 |
| Used | Số ảnh dạy mà matcher dùng được |
| Unclear | Ảnh mà `LLM_VISION` thấy thiếu vật, mờ hoặc tối (`<time>.unclear` cạnh ảnh, có lý do). Matcher bỏ qua các ảnh này. Chi phí ghi với task `teach-check`, không trừ vào số lần nhìn mỗi ngày của camera |
| Delete unclear | `POST /api/vision/delete {label, unclear: true}` |
| Delete | Xoá vật và mọi ảnh dạy, ảnh kiểm của nó (có hỏi lại) |
| Learn again | `POST /api/vision/reload` |

Sau mỗi ảnh dạy: kiểm bằng `LLM_VISION` (nếu có model và còn ngân sách), rồi `vega-vision` học lại. Console nhắc chụp ở khoảng cách
camera thường thấy vật (bài học của T2). E2e `dashboard/e2e/m27b.spec.ts` chạy bộ não thật với database trên đĩa và một `vega-vision` giả.

## 5. Không làm

| Việc | Lý do |
|---|---|
| Train lại YOLOX | Chủ dự án chọn cách so ảnh mẫu (0028 mục 7) |
| Nhận diện khuôn mặt, nhận người | Như 0026 mục 6 và 0028 mục 5: dữ liệu nhạy cảm. `matcher.learn()` không bao giờ lấy "Người" làm loại cha, không học cả khung hình từ ảnh có người, và `relabel()` không đổi tên khung "Người" (finding 90). Một ảnh cận mặt mà bộ dò không thấy gì thì chỉ bị chặn bởi bước kiểm ảnh dạy của model nhìn, khi đã cài `LLM_VISION` |
| Camera tự chụp định kỳ để tìm đồ | `SIGHT_EVERY_S` giữ tắt (0028 mục 7). VEGAS chỉ nhớ vật thấy lúc camera đang chạy |
| Phân biệt hai vật giống hệt nhau | Hai cái cốc cùng mẫu cho vector gần như nhau. Brief nói thẳng điều này, Console cũng ghi chú |

## 6. Rủi ro

1. **Pi 4 chậm:** DINOv2 có thể vượt 1 giây mỗi khung khi có nhiều vùng ảnh. Cách giảm: chỉ so vùng của loại cha có vật đã dạy,
   tối đa 3 vùng mỗi khung, chạy matcher 1 lần mỗi giây thay vì 4 lần. Vẫn chậm thì dùng MobileNetV3.
2. **Chìa khoá và ví:** vật nhỏ trong ô 3×3 của khung 640×360 có thể quá ít điểm ảnh. Có thể không đạt 90 %. Nếu vậy, brief
   ghi số thật và chủ quyết định giữ hay bỏ những vật này.
3. **Ánh sáng:** ảnh dạy chụp ban ngày thì ban đêm nhận kém. Console nhắc chụp ở nhiều mức sáng. Ảnh kiểm cũng phải có ảnh tối.
4. **Riêng tư:** ảnh dạy giờ được gửi cloud để lọc. Chỉ ảnh trong `vision-set/teach/`, chỉ khi chủ bấm chụp, và log ghi số ảnh đã
   gửi. Ảnh kiểm không gửi lên cloud, để số đo ở T4 không phụ thuộc cloud.

## 7. Chủ dự án cần

1. Duyệt brief, hoặc bỏ phần nào (ví dụ bỏ vật không có loại cha, hoặc bỏ phần dùng cloud).
2. Chọn 5 vật để đo ở T4. Đề xuất: 3 vật YOLOX có loại cha (cốc, điện thoại, chai nước) và 2 vật không có (chìa khoá, ví).
3. Khi Pi về: chạy nghiệm thu (`docs/acceptance.md`) trước, rồi T1 trên Pi và T4.
