# "Hey VEGAS": model v16

Chạy trên PC, không gửi gì đi. Model học từ giọng chủ nên **không nằm trong repo** (`pc-agent/models/*.onnx` bị gitignore). File: `E:\Home Lab\vega-ai-bench\wake\hey_vegas_v16.onnx`, 3,4 MB, 0,44 ms cho mỗi 80 ms tiếng.

## Vì sao v15 hụt

Trên 60 mẫu luyện của chủ, v15 ở ngưỡng 0,9: tiếng sạch 88 %, thêm tiếng ồn 73 %, thêm vang 78 %. Một giọng TV nhỏ hơn giọng chủ 12 dB làm còn 12 %. To hay nhỏ gần như không đổi gì, hạ ngưỡng cũng không cứu được. v15 chưa từng học tiếng gọi lẫn với giọng người khác.

## v16

- Vẫn là openWakeWord (cùng phần nghe, cùng cách nạp), chỉ thay phần chấm điểm: 10 mạng nhỏ giữ thứ tự thời gian, cộng nửa điểm của v15.
- Học từ 60 mẫu của chủ (chỉ đọc vào RAM), 320 câu gọi giọng VieNeu, 13 giờ tiếng không phải tên gọi: tiếng Việt, tiếng Anh, tên gần giống, ồn, nhạc. Tất cả trộn vang, xa, quạt, TV.
- Mỗi mẫu của chủ được chấm mù bởi những mạng chưa từng học nó.

## Trước và sau

`lab.py`, 10 mẫu để riêng, mở đúng một lần sau khi đã chốt model và ngưỡng 0,9:

| | v15 | v16 |
|---|---|---|
| Gần | 8/10 | 10/10 |
| Trong phòng | 8/10 | 10/10 |
| Xa | 8/10 | 10/10 |
| Quạt | 4/10 | 9/10 |
| Có TV | 0/10 | **4/10** |
| Gọi nhầm (36 câu × 5 phòng) | 10 | 0 |

30 trong 36 câu gọi nhầm nằm trong mẫu luyện của v16, nên số 0 đó đẹp hơn thật. Chấm mù trên 60 mẫu luyện cho số thận trọng hơn: gần 92 %, trong phòng 92 %, xa 87 %, quạt 88 %, TV 83 %.

**Gọi nhầm mỗi giờ** trên 10,7 giờ tiếng thật (file kiểm của openWakeWord, CC BY-NC-SA 4.0, chỉ để đo, không học): v15 ở 0,9 là 0,84. v16 ở 0,9 là 0,5, nhưng mốc 0,9 được đặt bằng chính file này. Đặt mốc bằng nửa đầu rồi đếm ở nửa sau thì ra 1,1. File này không phải tiếng phòng khách Việt Nam.

## Vì sao TV mới 4/10

`lab.py` cho 0,6 giây tiếng phòng trước chữ "Hey", ngay sau khi xoá bộ nhớ của model, còn model nhìn lại gần 2 giây. TV trong bài đo vì thế như vừa bật lên. Trên mẫu luyện, chấm mù, cùng tiếng TV đó: 0,6 giây được 65 %, 2,6 giây được 87 % (v15: 0 % và 5 %). Mẫu để riêng chưa được chấm lại theo cách này.

## Dùng thử và quay lại

Chép file vào `pc-agent\models\`, đặt `WAKE_MODEL=models/hey_vegas_v16.onnx` và giữ `WAKE_THRESHOLD=0.9` trong `pc-agent\.env`, rồi chạy lại agent. Quay lại: đổi về `hey_vegas_v15.onnx`. Gọi nhầm nhiều thì tăng lên 0,95.

Script đã dùng: `E:\Home Lab\vega-ai-bench\wake\scripts\`.
