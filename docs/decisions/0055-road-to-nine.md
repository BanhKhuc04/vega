# 0055: Từ 6 lên 9 điểm

Trạng thái: **nháp để các nhóm phản biện** (2026-12-29). Chưa có gì trong đây được chủ duyệt, trừ mục tiêu.

## Chủ muốn gì (gọi điện, 2026-12-29)
- Chủ tự chấm VEGAS 6/10; muốn ít nhất 9, tốt nhất 9,5. Chấm điểm phải kỹ: nghe, đọc, nói, hiểu, ngữ cảnh.
- **Khi laptop tắt, chủ dùng điện thoại và hai con Pi phải tự gánh.** Tối ưu cho Pi 4 và cả Pi 3 (Pi 3 đang quá ít việc; Zigbee chủ không cần).
- Thử nghiệm trong môi trường riêng, không phát tiếng, không đụng máy đang dùng.
- Trợ lý cá nhân mượt, tỉ mỉ; giao diện mọi màn phải đẹp và sang.
- Về sau, **chưa làm**: AI trong mũ bảo hiểm nối về Pi ở nhà, đọc biển số, chỉ đường. Thiết kế bây giờ đừng chặn đường đó.

## Đang có gì (đo 2026-12-29)
- Pi 4 Rev 1.5, **4 GB RAM, còn trống 3,1 GB**, tải 0,8, 43 °C, thẻ còn 5 GB. Pi 3: canh Pi 4; có lúc thiếu điện.
- Laptop: RTX 3050 4 GB, i7-12700H, **32 GB RAM** (trống ~12 GB), ổ E trống 218 GB. `qwen3.5:4b` Q4 (3,3 GB), đã là bản nén; ~14/33 lớp trên card.
- Laptop tắt: câu riêng tư chỉ có luật cứng trong `brain/src/local.ts`; còn lại VEGAS nói máy tính đang tắt. Nghe ở điện thoại cũng cần laptop.

## Phòng thử kín
`pc-agent/lab.py`: giọng tổng hợp (không phải giọng VEGAS) + "Hey VEGAS" thật của chủ → vang, xa, quạt, TV → tai thật của VEGAS, trong bộ nhớ.
Câu nghe được ghi ra `%TEMP%/vega-lab/heard-*.jsonl` để hỏi tiếp bộ não (`brain/tests/talks.test.ts`).

Giọng tổng hợp và tiếng phòng giả lập: dùng để so trước với sau, **không thay được bài thử bằng giọng thật của chủ**.

"Hey VEGAS" ở ngưỡng đang dùng (10 mẫu để riêng, giọng chủ): gần 8/10, trong phòng 8/10, xa 8/10, **quạt 4/10, có TV 0/10**; gọi nhầm tới 3/36.
Hạ ngưỡng không cứu được ở phòng yên: cùng một số mẫu nghe được từ 0,9 xuống 0,3 (quạt và TV chưa đo ở ngưỡng thấp).

Nghe cả câu (117 câu, mã cũ): đúng từng chữ gần 78 %, trong phòng 79 %, xa 60 %, quạt 59 %.
Có TV: VEGAS coi lời TV là lời chủ nên giữ câu mở, có khi tới 20 s. Đã sửa (`STILL_TALKS`, `pc-agent/agent.py`): **đúng từng chữ 9 % → 52 %** trên cùng 23 câu.
162 lượt thử ở ba phòng không TV (trong phòng, xa, quạt) không câu nào bị cắt ngang, và câu kết thúc sớm hơn 0,1–0,2 s. TV to gần bằng tiếng người thì vẫn lẫn.

Bộ não (115 câu trả lời, `qwen3.5:4b`): đạt mọi mặt **81 %** khi gõ chữ, **72 %** khi hỏi bằng câu phòng thử nghe được (mã nghe cũ; phòng thử lúc đó tắt TV sớm). Trung vị 3,8 s, chậm nhất 15,7 s.

## Thang 10 điểm (đề xuất)
| Phần | Điểm | Đạt trọn khi |
|---|---|---|
| Gọi tên | 1,5 | ≥ 95 % ở phòng yên, ≥ 85 % với quạt và TV; gọi nhầm ≤ 1 lần/giờ |
| Nghe đúng câu | 2 | sai chữ ≤ 5 % phòng yên, ≤ 12 % với quạt và TV |
| Làm đúng việc | 2 | ≥ 95 % câu lệnh, 0 lần làm sai việc nguy hiểm |
| Hiểu ngữ cảnh | 1,5 | ≥ 90 % câu hỏi nối tiếp |
| Không bịa | 1 | ≥ 98 % câu không biết thì nói không biết |
| Nhanh | 1 | trung vị ≤ 2 s với lệnh, ≤ 5 s với câu cần AI |
| Laptop tắt vẫn dùng được | 1 | ≥ 90 % lệnh và nhắc việc chạy chỉ với Pi, từ điện thoại |
Điểm từng phần tính theo tỉ lệ. Bộ câu chấm để riêng, không được sửa mã theo nó.

**Chấm tạm lần đầu: khoảng 6,8 trên 9 điểm đo được.** Gọi tên 0,8/1,5 · nghe 1,1/2 · đúng việc 1,7/2 · ngữ cảnh 1,3/1,5 · không bịa 1/1 · nhanh 0,9/1.
Phần "laptop tắt" (1 điểm) chưa đo. "Đúng việc" lấy từ lần đo 24/12 (41/50), các phần khác đo hôm nay; "nghe" lấy theo mã cũ. Đây là ước lượng của người làm, chưa phải chủ chấm.

### Chấm lại bằng một lệnh
`python tools/score.py` (trong checkout có `pc-agent/.venv`, lúc không ai dùng card): chạy phòng thử, bộ `cases-held` (gõ chữ rồi câu nghe được) và bench, ghi một dòng vào
`E:\Home Lab\score\trend.csv` (ngoài repo) và in 7 dòng gần nhất. Mọi thứ ở trên máy này: địa chỉ AI không phải loopback thì từ chối.
- Điểm = tỉ lệ đo được × điểm của phần, không cộng thêm vì gần mốc. Ngữ cảnh, không bịa, nhanh: trung bình của gõ chữ và câu nghe được; thiếu một trong hai là "chưa đo".
- Không bịa: chỉ tính câu VEGAS không thể biết hay không làm được. Nhanh: câu cần AI trong 5 s, câu không cần AI trong 2 s.
- Làm đúng việc: model tự chọn việc, không qua tầng lệnh không AI, nên khắt khe hơn ngoài đời.
- Phần thiếu thì để trống và trừ khỏi mẫu số. Laptop tắt, gọi nhầm mỗi giờ và giọng thật của chủ: chưa có cách đo.
- **Không so được với 6,8 ở trên**: luật của `cases-held` đã siết và cách tính đã khác. Dòng nào đổi luật, model hay số phần đo được thì bảng tự nói. Độ nhiễu giữa hai lần chạy cùng mã: chưa đo.

## Hướng cho Pi 4 khi laptop tắt
Một người đã đo trên đúng Pi 4 4 GB, CPU, không mạng ([bài](https://homesteaderlabs.com/notes/a-harness-for-the-home/), tiếng Anh, giọng tổng hợp): nghe Moonshine Base 1,07 s → chọn nhóm việc
bằng EmbeddingGemma (đúng 93 %, 0,7 s) → FunctionGemma 270M tinh chỉnh gọi công cụ → KittenTTS. Trung vị **4,6 s**, cả bộ 1.567 MB, 71–75 °C không tản nhiệt.
Gọi đúng trọn vẹn chỉ 79 % (gốc 34 %); thêm dữ liệu không giúp (1.876 so với 3.737 câu). [Distil Labs](https://www.distillabs.ai/blog/making-functiongemma-work-multi-turn-tool-calling-at-270m-parameters/) tự công bố 96,7 % cho nhà thông minh (gốc 38,8 %).
Mã: `thefullnacho/hestia` nhánh `exp/small-router`, **AGPL-3.0: chỉ đọc**, chép vào thì mã của mình phải theo AGPL.

**Hai nhóm giọng nói và hạ tầng đã phản biện nhau, chốt (2026-12-29):**
1. Mở rộng luật và câu mẫu đang có (`local.ts`, `remind.ts`, `intent.ts`). Không chắc thì hỏi lại; khớp gần đúng không bao giờ tự bật, tắt, dời hay xoá.
2. Tai trên Pi 4 cho điện thoại, chỉ khi laptop không trả lời: container riêng không ra internet, trần 512 MB, model Zipformer-vi (CC BY-NC-ND 4.0 theo trang model, chỉ dùng phi thương mại, không phải Apache-2.0 như bản đầu ghi) 77 MB (đã có trên laptop).
3. Embedding chỉ khi (1) vẫn dưới 90 % trên bộ câu để riêng.
4. Chưa đặt model sinh chữ trên Pi 4: trong bài đo trên, trung bình 29,6 trên 235 câu ra lệnh sai mà sẽ chạy thật.

Hiện nay khi laptop tắt: làm đúng 29/60 câu (nhóm hạ tầng) và 21/37 câu (nhóm giọng nói). Chưa đo trên Pi 4: tốc độ, RAM, nhiệt của tai. Cần chủ cho phép thử.

## Hướng cho Pi 3 (đề nghị, chưa cài gì)
Có lúc thiếu điện từ lần bật gần nhất (`throttled=0x50000`): cần nguồn riêng 5,1 V 2,5 A trước khi cả nhà dựa vào nó.
1. Thử dò iPhone ở nhà bằng Bluetooth, 10 phút; không được thì bỏ.
2. DNS chặn quảng cáo (AdGuard Home), thử với một điện thoại trước. `infra/pi3/setup.sh` đang ghim v1.0.0 có lỗ hổng mức cao: phải lên v1.0.3 trước khi cài.
3. Loa đọc lời nhắc khi laptop tắt, cần loa có nguồn riêng.

## Model cho laptop
- "Nén 4 tỷ xuống 2 tỷ": `qwen3.5:2b` nhanh hơn nhưng yếu hơn. Bản 4b đang dùng vốn đã nén, nén tiếp thì ngu đi.
- `qwen3.5:9b` (~6,6 GB): hãng tự công bố gọi công cụ BFCL-V4 66,1 so với 50,3 của bản 4b (đọc qua kết quả tìm kiếm, chưa kiểm tại trang gốc). Một nửa nằm ở RAM.
- `Qwen3.6-35B-A3B` IQ3 (13,2 GB): phần lớn ở RAM. Có người đo ~20 chữ/s với card 12 GB; **chưa ai đo card 4 GB**; chỗ đáng lo là đọc câu dài. Qwen4 chỉ có bản 35B, ~33 GB: không vừa.
- **Tải model nào cũng cần chủ đồng ý trước** (tên, nguồn, dung lượng), để ở ổ E.

## Nguồn mới đáng thử
- [LiveKit WakeWord 2](https://livekit.com/blog/livekit-wakeword-2) (22/12/2026, Apache-2.0, 7 MB): bài đo của chính hãng, 24 giờ TV, nhạc, podcast: bắt được 89 % ở 0,5 lần gọi nhầm/giờ, openWakeWord 46 %. Chưa có số tiếng Việt. Cách huấn luyện trong tài liệu cần tài khoản của hãng và ~4 GB dữ liệu.
- [Smart Turn v3](https://huggingface.co/pipecat-ai/smart-turn-v3) (BSD-2, 8 MB): đoán đã nói xong chưa. Tiếng Việt yếu nhất bảng, 81 %. Để sau.
- [Khoj](https://github.com/khoj-ai/khoj): AGPL-3.0, chỉ còn bảo trì. Tham khảo ý tưởng, không chép mã.
