# Decision Brief 0050: vừa chiếu vừa nói (kết quả tìm kiếm và bản nhạc trên PC)

| | |
|---|---|
| **Ngày** | 2026-12-26 |
| **Trạng thái** | Chủ yêu cầu làm. Đã chốt cách làm, chưa có code |
| **Dựa trên** | 0007 (tìm web, nguồn `[n]`), 0031 (nhạc YouTube), 0048 (app trên PC) |
| **Contract** | v33 (v32 dành cho phần con chuột) |
| **Chạy ở đâu** | Tìm và viết câu trả lời: cloud, chỉ với câu công khai. Chọn thẻ, tải hình, đọc và chiếu: ở nhà, không cần model mới |

## 1. Bản nhỏ nhất

Chủ hỏi **bằng giọng nói hoặc ô hỏi của quả cầu**. PC vừa đọc vừa chiếu; thẻ đang được nói tới phóng to, các thẻ kia lùi lại.

- **Tìm** ("tìm kiếm …", "tìm hiểu …", "tìm … trên mạng"): 3 thẻ, nhiều nhất 4. Mỗi thẻ có hình, tiêu đề, tên trang, câu đang đọc và
  nút mở trang.
- **Nhạc** ("mở bài …"): hiện bìa và tên bài, VEGAS đọc tên bài, **đọc xong mới mở** YouTube trong trình duyệt như hiện nay.

## 2. Quyết định

| # | Quyết định |
|---|---|
| S1 | **Lời gắn với nguồn, không đoán bằng thời gian.** Câu tóm tắt để đọc phải ghi `[n]` ở mỗi câu. `checkCitations` đã có sẽ bỏ số sai. Hàm thuần mới `showParts` cắt theo câu: mỗi câu là một phần `{n, say}`. Câu không có số nhập vào phần kế sau (câu cuối thì vào phần trước), hai phần liền nhau cùng nguồn thì gộp. Số `[n]` không được đọc lên |
| S2 | **Tổng lời vẫn tối đa 300 ký tự**, 3–4 câu ngắn. Dưới 2 nguồn khác nhau thì chỉ nói như cũ, không chiếu (nhạc thì 1 thẻ là đủ) |
| S3 | **"Tìm kiếm …" bằng giọng nói** thêm một lượt viết của AI cloud đang dùng cho nghiên cứu, trong cùng hạn mức tiền. Hết hạn mức hoặc lỗi: đọc tiêu đề 3 trang đầu. Gõ chữ trong app thì giữ như cũ, không AI |
| S4 | **Khớp hình với tiếng:** PC tạo giọng liền một mạch; ranh giới giữa hai phần đi cùng hàng đợi âm thanh. Khi mẫu tiếng đầu của phần `i` ra loa (cộng độ trễ của loa) thì cửa sổ mới nhận "phần `i`". Giọng dự phòng Piper: đọc từng phần |
| S5 | **Hình không tốn tiền, không khoá mới.** Trang web: bật `include_images` của Tavily, có hình theo từng kết quả. Tài liệu không ghi phí thêm; **lần gọi thật đầu tiên phải xem số lượt bị trừ**, quá 1 thì tắt hình. Nhạc: `https://i.ytimg.com/vi/<id>/hqdefault.jpg`, `id` đã kiểm bằng `YOUTUBE_ID` |
| S6 | **Brain tải hình, app không bao giờ tải thẳng từ trang lạ.** Luật ở mục 3. Tải song song lúc AI viết. Câu trả lời đợi thêm nhiều nhất 1 giây; hình chưa xong thì thẻ dùng chữ cái đầu của tên trang |
| S7 | **Không nhúng trang lạ.** Tiêu đề, tên trang và câu đọc vào bằng `textContent` (React chèn chữ, không `dangerouslySetInnerHTML`). Nút mở trang dùng đường có sẵn: link ra ngoài mở ở trình duyệt |
| S8 | **Chỉ câu công khai.** `show` chỉ được gắn khi bộ lọc riêng tư (`wall`) đã xếp chính câu đó là công khai và lượt đó không chạm dữ liệu của chủ. Câu riêng tư, câu chưa phân loại được, câu chủ phải đồng ý mới gửi đi, câu do AI riêng trả lời: không bao giờ có thẻ |
| S9 | **Dừng:** Esc, Ctrl+Alt+N hoặc "Hey VEGAS" cắt cả tiếng và hình, và bài nhạc chưa mở thì không mở nữa. Esc chỉ được đăng ký trong lúc chiếu rồi trả lại ngay, vì cửa sổ không giữ bàn phím. **Giới hạn:** lúc VEGAS đang đọc, micro chỉ nghe "Hey VEGAS"; chữ "dừng" không kèm tên chỉ có tác dụng khi VEGAS đã đọc xong |
| S10 | **Không cướp bàn phím:** hiện cửa sổ bằng đường `quiet` có sẵn. Cỡ chiếu riêng khoảng 1000×660, **cạnh quả cầu ở góc dưới bên phải** (thiết kế ở PR 351), để việc đang làm vẫn thấy được; không ghi đè chỗ cũ của app. Đọc xong 8 giây thì trở lại như trước khi chiếu; chuột đang ở trên cửa sổ thì chờ |
| S11 | **Chỉ nói, không chiếu** khi đang chơi game, có chương trình toàn màn hình, màn hình khoá hoặc tắt: dùng lại điều kiện ẩn của quả cầu. `SHOW=0` trong `pc-agent/.env` tắt hẳn |
| S12 | Cửa sổ chưa kịp mở thì **vẫn đọc ngay**; khi mở xong thì vào đúng thẻ đang nói. Câu trả lời đến sau 30 giây thì như hiện nay: PC đã thôi chờ nên không đọc và không chiếu |

## 3. Tải hình an toàn

Đây là lần đầu brain tự tải thứ gì từ một trang bất kỳ (trước nay chỉ gọi Tavily). Trang có hình sẽ thấy địa chỉ mạng của nhà.

- Chỉ `https`, cổng 443, không tên đăng nhập trong địa chỉ, không nhận địa chỉ là số IP, không theo chuyển hướng.
- Dùng `https.request` của Node với `lookup` riêng: kiểm **mọi** IP tìm được và nối đúng IP đã kiểm. Chặn mạng riêng, loopback,
  link-local, `100.64.0.0/10` (Tailscale), multicast, và các dạng IPv6 tương ứng, kể cả IPv4 viết trong IPv6.
- Không gửi cookie, Referer hay lời của chủ. Tối đa 3 giây và 1 MB, đếm trong lúc nhận chứ không tin `Content-Length`.
- Chỉ JPEG, PNG, WebP, kiểm bằng byte đầu của tệp. Không SVG, không GIF. Mỗi nguồn thử nhiều nhất 2 hình.
- Giữ trong RAM: 12 hình, 10 phút, không ghi đĩa. App lấy ở `/show/<mã ngẫu nhiên>` của Pi, kèm `nosniff`.
- Hình nhỏ hơn 200×120 (thường là logo) thì app bỏ và dùng chữ cái.

## 4. Contract v33

| Chỗ | Thêm |
|---|---|
| `command_result.show` | 1–4 phần `{ n, say }`; `n` phải có trong `sources`, tổng `say` ≤ 300. Khi có `show` thì `speak` là các `say` nối lại, nên bản PC cũ vẫn đọc đúng |
| `sourceRef.image` | tuỳ chọn, chỉ dạng `/show/<mã>`, không bao giờ là địa chỉ ngoài |
| `pc_open` loại `url`: `after` | tuỳ chọn, mã câu lệnh: đọc xong câu trả lời đó mới mở, chờ nhiều nhất 15 giây. PC không đang trả lời câu đó thì mở ngay. Bị dừng thì không mở |

Brain chỉ gửi `after` khi `pc_state` báo PC đã ở v33. Với `after`, brain trả lời trước ("Em mở bài … nhé") và không nói đã mở; nếu PC
báo lỗi thì VEGAS nói một câu. Kết quả từ `pc_open/result` cần thêm lỗi `stopped`: chủ đã dừng, không nói gì thêm.

Sự kiện từ pc-agent sang trang (không qua MQTT): `vega:show` = `{ id, cards: [{ n, title, url, image?, say }], at }`; `at` là thẻ đang
nói, `cards.length` là đã nói xong, `null` là đóng.

## 5. Chia việc

Kỹ thuật làm contract trước. Sau đó ba nhóm làm song song theo bảng và mục 4.

| Nhóm | Việc | Tệp (chỉ nhóm này sửa) |
|---|---|---|
| **Kỹ thuật** | Contract; tải và phục vụ hình; phát từng phần, Esc, cỡ cửa sổ, chờ đọc xong mới mở nhạc | `packages/contract/*`, `docs/contract.md`; `brain/src/picture.ts` (mới), `voice.ts`, `service.ts`, `dev.ts`; `dashboard/docker/nginx.conf`; `pc-agent/main.py`, `agent.py`, `desktop.py`, `appwindow.py`, `opener.py`; test của chúng |
| **Giọng nói + AI** | Câu tóm tắt có `[n]`, `showParts`, điều kiện công khai, xin hình, nhạc trả lời trước rồi mở | `brain/src/show.ts` (mới), `research.ts`, `search.ts`, `agent.ts`, `bus.ts`; test của chúng |
| **Thiết kế** | Thẻ, chuyển động, sáng và tối, giảm chuyển động của Windows | `dashboard/src/desk/Show.tsx` (mới), `main.tsx`, `bridge.ts`, `theme.css`; `docs/design.md`; test của app |

- Chỗ nối với `picture.ts`: `pictures.fetch(urls: string[]): Promise<string | null>` trả về đường dẫn `/show/…`. Giọng nói dùng bản giả tới khi
  có bản thật.
- Giọng nói làm trên PR 343 (cùng sửa `agent.ts`); thiết kế làm trên PR 344 (cùng sửa `desk/main.tsx`); kỹ thuật làm trên nhánh v32.
- Không nhóm nào sửa `orb.py`, `ask.py` (PR 345) hay `dashboard/src/desk/text.ts` (PR 347).

## 6. Đạt khi

| # | Tiêu chí | Đo thế nào |
|---|---|---|
| 1 | 20 câu tìm công khai: ít nhất 18 câu ra 3–4 thẻ | Chạy thật một lần, lưu câu và số thẻ |
| 2 | Trong các phần đó, ít nhất 90% câu đọc đúng nội dung nguồn của thẻ | Người đọc đối chiếu |
| 3 | Thẻ đổi lệch với tiếng không quá 0,3 giây | Test với loa giả; trên máy thật xem 5 câu |
| 4 | 20 câu riêng tư hoặc chưa phân loại được: 0 thẻ, 0 lượt tải hình | Test tự động |
| 5 | Địa chỉ nội bộ, tên trỏ về mạng nội bộ, chuyển hướng, tệp quá cỡ, SVG: bị chặn hết | Test tự động từng loại |
| 6 | Esc cắt tiếng và hình trong 0,3 giây; sau đó Esc dùng bình thường ở chương trình khác | Máy thật, 5 lần |
| 7 | Đang gõ trong Notepad lúc chiếu: không mất chữ nào | Máy thật |
| 8 | Đang chơi game: có tiếng, không có cửa sổ | Test, rồi một lần trên máy thật |
| 9 | Nhạc: thấy bìa và tên trước, tiếng nhạc không chồng lên lời; dừng giữa chừng thì không mở | Máy thật, 5 bài |
| 10 | "Tìm hiểu …": không đến chậm hơn trước quá 1 giây. "Tìm kiếm …" bằng giọng nói: có tiếng trong 8 giây ở ít nhất 8/10 câu | Nhật ký của 10 câu mỗi loại |

Tiêu chí 1 hoặc 2 không đạt: giữ lời nói như cũ và báo lại, không sửa bằng cách đoán thẻ.

## 6b. Bổ sung 26/12/2026: chiếu ngay trên ứng dụng đang dùng (thay S10)

Sếp muốn thẻ hiện ngay trên ứng dụng khác, không nằm trong cửa sổ VEGAS. Nay có một cửa sổ thứ hai (`pc-agent/cards.py`), cùng tiến
trình với app, tải `desk.html?float`. Cửa sổ app thường không bị dời, đổi cỡ hay giành phím nữa.

| Mục | Cách làm |
|---|---|
| Trong suốt | Không khung, nền WebView trong suốt, `DwmEnableBlurBehindWindow` với vùng rỗng: Windows trộn theo độ trong của từng điểm ảnh. Không dùng `transparent=True` của pywebview, vì nó giành bàn phím mỗi lần tải trang |
| Bàn phím | `WS_EX_NOACTIVATE`, và đặt lên trên mà không kích hoạt. Lỡ thành cửa sổ trước mặt thì trả ngay cho ứng dụng của sếp |
| Chuột | Trang báo khung các thẻ qua `vegaDesk.solid([[x, y, w, h]])`. Chuột ở ngoài các khung đó thì bấm xuyên xuống ứng dụng bên dưới (`WS_EX_TRANSPARENT`, xét 33 lần mỗi giây, chỉ khi đang chiếu) |
| Chỗ đứng | Màn hình của ứng dụng đang ở trước, quanh quả cầu nếu nó ở màn đó, không thì góc dưới phải. `show.orb` = `{x, y, r}` cho trang biết quả cầu ở đâu |
| Tự ẩn | Như cũ, thêm: game, toàn màn hình hoặc khoá máy bắt đầu giữa chừng thì thẻ đi trong 1 giây, tiếng vẫn đọc. Mở app bằng phím tắt hay menu cũng đóng thẻ |
| Đánh dấu | Sếp hỏi "cái này là gì" tại PC: khung hiện quanh món dưới chuột (brief 0051) trong lúc chờ. Bỏ qua nếu món đó chiếm từ nửa cửa sổ. Không đổi contract |

Trang trên Pi chưa biết `?float` thì chỉ đọc, không có thẻ: đưa bản mới lên Pi trước, rồi mới tới PC.

Đã đo trên một màn hình ẩn của máy sếp (không phải màn hình thật):

| Phép thử | Kết quả |
|---|---|
| Gửi 411 rồi 1.362 chữ vào ứng dụng bên dưới, trong lúc thẻ hiện, đổi, bị bấm và đóng | Đủ, đúng thứ tự; ứng dụng giữ nguyên ô đang gõ |
| Bấm vào thẻ, câu, nút | Tới trang; "Đóng" dừng sau 6 ms, cửa sổ ẩn sau 0,5 giây |
| Bấm vào chỗ trống, khe giữa hai thẻ, quả cầu | Tới ứng dụng bên dưới |
| Từ lúc có thẻ tới lúc cửa sổ hiện (trang đã tải) | 6 ms |
| CPU, phần trăm một nhân, có ánh sáng theo giọng | Ẩn: 0 đến 2. VEGAS đang đọc một thẻ: 8. Đổi thẻ mỗi 4 giây: 20 |
| Từ lúc có thẻ tới hình đầu tiên; từ lúc dừng tới lúc sạch màn hình | 0,1 giây; 0,2 giây |

Ảnh do Windows ghép các cửa sổ thật: [`docs/design/show-over-pc.png`](../design/show-over-pc.png).

## 7. Chưa làm

Chiếu câu gõ trong app hay câu từ điện thoại và Telegram; chiếu trên màn hình chính; tự cuộn hay chụp trang web; phát nhạc ngay trong
app; nói "thẻ thứ hai" để mở; nghe "dừng" không kèm tên lúc đang đọc (cần khử tiếng loa). Thêm khi chủ dùng và thấy thiếu.

## 8. Đã tham khảo (chỉ đọc giới thiệu, không chạy và không chép code)

| Nguồn | Học được |
|---|---|
| [MCCProgrammer/AI-Voice-Assistant](https://github.com/MCCProgrammer/AI-Voice-Assistant) (không ghi giấy phép) | Nói ngắn, chi tiết để trên thẻ. Phần giới thiệu không nói tới việc khớp thẻ với lời |
| [Lex-au/Vocalis](https://github.com/Lex-au/Vocalis), [katipally/openlive](https://github.com/katipally/openlive) (Apache-2.0) | Ngắt lời là dừng ngay. Không có thẻ nguồn |
| [Tavily: tìm kiếm](https://docs.tavily.com/documentation/api-reference/endpoint/search.md), [lượt dùng](https://docs.tavily.com/documentation/api-credits.md) | `include_images` trả hình theo từng kết quả; tìm `basic` là 1 lượt, 1.000 lượt miễn phí mỗi tháng |
| [Lỗi của Budibase](https://securelayer7.net/lab/budibase-rest-datasource-ssrf-dns-rebinding-undici-dispatcher) | Kiểm địa chỉ trước rồi để thư viện tự tìm lại là chưa đủ: phải nối đúng IP đã kiểm |

Không tìm thấy dự án nào có sẵn phần khớp thẻ với lời nói, nên phần đó tự làm. Không thêm thư viện nào.
