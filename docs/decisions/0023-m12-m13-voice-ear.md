# Decision Brief 0023: M12 giọng nói 24/7 (STT offline, nhận giọng chủ) và M13 nghe sự kiện âm thanh, trong `pc-agent`

| | |
|---|---|
| **Ngày** | 2026-11-28 |
| **Trạng thái** | Đã merge (PR #34, 2026-12-04), chưa chạy trên phần cứng thật. Trước đó: Bản nháp. Chủ dự án yêu cầu làm cả lộ trình ngay (2026-11-28). Code xong và có test bằng model giả; **chưa tải model, chưa đo** (mục 6) |
| **Dựa trên** | 0012 (M12, M13, R5 ngân sách CPU, R6 đo trước trên máy thật, R7 riêng tư, rủi ro 1, 3, 4), 0014 (P10 tai vệ tinh), 0016 (P3.4: Pi 3 là tai, STT ở Pi 4), 0009 (`pc-agent`), 0013 (`vega/system/presence`), 0014 P8 (ntfy) |
| **Sửa** | 0012 M12: STT offline chạy **trong `pc-agent`** (PC hôm nay); trên Pi 3 vệ tinh không có model STT nên vẫn gửi `/voice/stt` của Pi 4. 0012 M13: bộ não giữ công tắc nghe sự kiện (`vega/system/ear`), tự bật khi vắng nhà (phần "vắng nhà thì bật M13" của M16 nằm ở đây) |
| **Nhánh** | `feat/m12-m13-voice`, từ `main` |

## 1. Vấn đề

- STT luôn cần internet (Groq qua bộ não). Mất mạng thì "Hey Vegas, bật đèn" không làm được gì.
- Ai trong phòng nói "Hey Vegas …" cũng điều khiển được thiết bị: `pc-agent` chưa biết ai đang nói (`docs/security.md` mục 8).
- Mic chỉ nghe wake word. Chuông cửa, báo khói, kính vỡ khi chủ vắng nhà thì VEGAS không biết.

Cả hai Pi hiện không vào được, nên mốc này làm và đo trên PC, viết để chạy được trên Pi 3 (P3.4) sau.

## 2. Model chọn (k2-fsa sherpa-onnx, chưa tải)

| Việc | Model | Cỡ | Vì sao |
|---|---|---|---|
| STT tiếng Việt | `sherpa-onnx-zipformer-vi-30M-int8-2026-02-09` | 25 MB (nén) | Bản 30M mới hơn và nhỏ hơn một nửa bản `zipformer-vi-int8-2025-04-20` (57 MB) mà 0012 nhắc. Sẽ so cả hai trên cùng bộ câu rồi chốt |
| Nhận giọng | `3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx` (CAM++) | 26 MB | Bản CAM++ "common" học cả tiếng Trung và tiếng Anh, nhẹ hơn ERes2Net (37–210 MB) |
| Sự kiện âm thanh | `sherpa-onnx-ced-tiny-audio-tagging-2024-04-19`, file `model.int8.onnx` | 27 MB nén, 6 MB dùng | Đúng như 0012 |
| Thư viện | `sherpa-onnx` (pip) | | Một thư viện cho cả ba, chạy được trên Pi |

Nguồn: `https://github.com/k2-fsa/sherpa-onnx/releases/download/{asr-models,speaker-recongition-models,audio-tagging-models}/…`
(cỡ lấy từ GitHub Releases ngày 2026-11-28).

## 3. Quyết định

| # | Quyết định |
|---|---|
| E1 | **STT trên máy trước, Groq làm dự phòng.** VAD cắt xong câu thì Zipformer-vi (offline transducer, greedy) nhận dạng trong RAM. Gửi `/voice/stt` của bộ não khi: không có model, câu dài hơn **6 giây** (`LONG_S`), chữ rỗng, hoặc độ tin cậy (trung bình xác suất token) dưới **0,6** (`MIN_CONF`, sẽ chỉnh theo số đo). Bộ não không trả lời (mất mạng, hết ngân sách) thì giữ chữ nhận dạng trên máy. Câu chắc chắn thì âm thanh không rời máy |
| E2 | **Đăng ký giọng chủ bằng `enrol.py`:** khoảng 10 câu đọc vào chính mic agent dùng, chỉ giữ trong RAM (hoặc file WAV chủ chọn). Vector giọng = trung bình các embedding đã chuẩn hoá. **Ngưỡng lấy từ dữ liệu:** điểm của từng câu chủ so với vector của các câu còn lại (leave-one-out), điểm của giọng khác (mặc định các giọng VieNeu-TTS có sẵn trên PC, tạo trong RAM; hoặc `--others`), chọn ngưỡng ít lỗi nhất, hoà thì lấy ngưỡng cao hơn. Ghi `models/owner_voice.json` (vector, ngưỡng, các điểm), git bỏ qua |
| E3 | **Agent gắn nhãn, bộ não cưỡng chế.** Đã đăng ký giọng thì mỗi lệnh có `speaker: "owner" \| "unknown"` (kiểm tra lỗi thì `unknown`). Bộ não: giọng lạ chỉ chạy `get_sensor`, `weather` (giờ thì AI đọc từ đồng hồ); bộ định tuyến cục bộ vẫn chạy để "phòng mấy độ" không tốn AI; AI chỉ được đưa hai tool đó; tool khác bị từ chối ở `execAny` và ghi `[security]`; không xác nhận "có", không trí nhớ, không hội thoại cũ; log `origin: guest`. Không có `speaker` = chủ, như cũ |
| E4 | **Nghe sự kiện bằng CED-tiny:** cửa sổ 2 giây, mỗi 0,96 giây một lần, trong luồng riêng; luồng còn bận thì bỏ cửa sổ đó, không xếp hàng, để wake word không bao giờ phải chờ (R5). Chỉ theo dõi 10 nhãn AudioSet gộp thành 6 sự kiện. Một sự kiện tính khi điểm ≥ **0,3** (`MIN_SCORE`, sẽ chỉnh) liên tiếp: báo khói 3 cửa sổ, chuông cửa, gõ cửa, kính vỡ, còi xe 2 (cửa sổ chồng nhau nên tiếng ngắn nằm trong 2), nước chảy 60 (1 phút). Cùng một sự kiện cách nhau tối thiểu 2 phút |
| E5 | **Tắt mặc định, bộ não giữ công tắc:** `vega/system/ear` (retained). Vắng nhà thì bật, về nhà thì tắt (chỉ khi đổi). "Bật / tắt nghe âm thanh" của chủ giữ tới lần đổi kế tiếp. Bộ não khởi động lại thì theo lại có mặt/vắng nhà. Phím tắt đóng mic thì sự kiện cũng dừng |
| E6 | **Sự kiện → bộ não:** `vega/system/sound` `{event, score}` → cảnh `alert` (`ttl` 600, đọc to), đẩy ntfy qua `notify` có sẵn, log `[ear]`. Báo khói và kính vỡ là `urgent` (đẩy cả khi chủ ở nhà: có thể đang ngủ); còn lại chỉ đẩy khi vắng nhà |
| E7 | **R7:** âm thanh chỉ ở RAM (câu lệnh tối đa 10 giây như cũ, vòng đệm sự kiện 2 giây, xoá khi tắt). Chỉ chữ và tên sự kiện rời máy. Màn hiện `MIC: WAKE`, `MIC: EVENTS`, `MIC OFF`, `NO MIC` (trường `events` mới trong `core/state`) |
| E8 | **Hợp đồng revision 10** (cộng thêm, `docs/contract.md`). ACL user `agent` thêm ghi `vega/system/sound`, đọc `vega/system/ear` |

## 4. Scope

- `pc-agent/ear.py` (mới): chính sách STT, vector giọng và ngưỡng, gộp sự kiện, bộ nghe; bộ nạp model sherpa-onnx (thiếu model thì `None`).
- `pc-agent/enrol.py`, `pc-agent/bench_stt.py` (mới): đăng ký giọng; đo tỉ lệ lỗi từ (WER) và độ trễ, máy và Groq.
- `pc-agent/agent.py`, `main.py`: truyền âm thanh cho STT và kiểm tra giọng, gắn `speaker`, nghe `vega/system/ear`, gửi `vega/system/sound`.
- `packages/contract`, `brain/src/{agent,ear,bus,service,phone}.ts`, `dashboard` (chip mic), `infra/pi/mosquitto/acl`, tài liệu.
- Test: `pc-agent/test_ear.py`, `test_agent.py` (model giả); `brain/tests/ear.test.ts`, `service.test.ts` (luật giọng, sự kiện → Alert).

**Ngoài phạm vi:** STT offline chạy trên Pi 4 (chờ đo R6, có thể là một endpoint của bộ não sau); lùi về Confirm/Cancel khi giọng
chủ hay bị từ chối (rủi ro 3 của 0012: chỉ làm nếu dữ liệu thật cho thấy cần); Piper đọc từng câu; nhiều người dùng; luật tự động khác.

## 5. Xong khi

- [x] lint, check, test xanh; test với model giả cho khung cửa sổ, ngưỡng, gộp sự kiện, chính sách STT; vitest cho luật giọng và
  sự kiện → Alert.
- [ ] Đo trên PC (i7-12700H): độ trễ và WER của Zipformer-vi so với Groq, CPU của CED-tiny. **Chưa làm: chờ chủ đồng ý tải model.**
- [ ] Chủ thu khoảng 50 câu lệnh bằng giọng mình (WER) và đăng ký giọng; phát giọng VieNeu hoặc Piper qua loa thì lệnh vật lý bị từ chối.
- [ ] Trên Pi (P3.4, R6): chỉ tiêu của 0012 M12, M13 (dưới 2,5 giây từ lúc nói xong tới hành động, wake word + VAD dưới 15% một lõi,
  Alert trong 5 giây, không quá 1 báo nhầm mỗi ngày trong một tuần).

## 6. Số đo

| | PC (i7-12700H, 32 GB) | Pi 3 / Pi 4 |
|---|---|---|
| STT Zipformer-vi: độ trễ câu 3 giây, WER trên 48 câu bench (giọng VieNeu) | chờ tải model | chờ (R6) |
| STT Groq: cùng bộ câu | chờ | không áp dụng |
| WER trên ~50 câu giọng chủ | chờ chủ thu | chờ |
| Nhận giọng: điểm chủ / giọng khác, ngưỡng, độ trễ | chờ tải model và đăng ký | chờ |
| CED-tiny: ms mỗi cửa sổ 2 giây, % CPU | chờ tải model | chờ |

## 7. Rủi ro

1. **Zipformer-vi không có `ys_log_probs`** ở bản sherpa-onnx đang dùng: khi đó độ tin cậy luôn là 1 và chỉ độ dài quyết định gửi Groq
   hay không. Kiểm khi tải model.
2. **Câu lệnh ngắn (dưới 1 giây) cho embedding giọng yếu**, mic rẻ, phòng vang: chủ bị từ chối. Ngưỡng lấy từ dữ liệu thật; nếu vẫn sai
   nhiều thì làm phương án lùi Confirm/Cancel (rủi ro 3 của 0012).
3. **`speaker` là lời khai của agent**: ai ghi được `vega/system/command` là khai được `owner`. Nó chỉ hạ quyền, không thay xác nhận cho
   thiết bị rủi ro cao.
4. **CED-tiny báo nhầm** (TV, nhạc): nhiều cửa sổ liên tiếp, danh sách ngắn, chỉ bật khi vắng nhà; chỉnh `MIN_SCORE` theo tuần chạy thử.
5. **Nhãn AudioSet** viết đúng theo `class_labels_indices.csv` chuẩn; kiểm lại với file trong model khi tải.

## 8. Việc chủ dự án cần làm

1. Đồng ý tải ba model ở mục 2 (tổng khoảng 80 MB nén) và `pip install sherpa-onnx` vào `pc-agent\.venv`.
2. Thu khoảng 50 câu lệnh bằng giọng mình qua mic sẽ dùng (WAV 16 kHz mono + `transcripts.tsv`, xem `pc-agent/README.md`), để đo WER.
3. Chạy `enrol.py` một lần với mic thật.
4. Khi Pi 3 có mic (P3.4): đăng ký giọng lại bằng mic của Pi, chạy một tuần với sự kiện âm thanh bật.
