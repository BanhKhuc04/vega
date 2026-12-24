# Speech to text on the PC, never the cloud (2026-12-24)

The owner's rule (CLAUDE.md, docs/security.md §10f): whatever touches the owner's data stays on the owner's machines. Every
sentence said to VEGAS is the owner's data, yet until now pc-agent sent it to Groq (`whisper-large-v3-turbo`) through the
brain's `/voice/stt`. This brief moves speech to text onto the PC and closes the cloud paths.

## Where speech became text (before)

| Path | Engine | Cloud? |
|---|---|---|
| pc-agent "Hey VEGAS" (`main.py` → `ear.transcribe`) | Zipformer when `models\stt-vi` existed (it did not on the PC), else the brain's `/voice/stt` → Groq | yes, every command |
| Dashboard push-to-talk (`dashboard/src/ui/ptt.ts`) | brain `/voice/stt` → Groq | yes |
| Telegram voice notes (`brain/src/telegram.ts`) | brain `speechToText` → Groq | yes |
| Dashboard without brain STT (`dashboard/src/ui/speech.ts`) | the browser's `SpeechRecognition` (Chrome: Google) | yes, browser decides |
| Pi 3 satellite ear (`infra/pi3/setup.sh --ear`, not yet accepted) | pc-agent → Pi 4 `/voice/stt` → Groq | yes |
| Pi `voice/` container | speech to text: none (text to speech only) | – |

## Benchmark

36 clips, 18 everyday commands (time, lights, fan, reminder, calendar, Spotify, volume, drive C, focus, weather, Chrome,
CO2, mail, AC, screen, shut down, PC time), each said by two of VieNeu-TTS's 25 preset voices (northern, central, southern
accents), made on the PC, padded as the agent cuts a command (0.3 s before, 0.7 s of silence after). WER after writing
numbers as words; latency per clip after a warm-up; VRAM is the GPU's memory in use, with `qwen3.5:4b` loaded in Ollama
(1.8 GB) and the desktop apps of the day. RTX 3050 Laptop, 4 GB. Script: `E:\Home Lab\stt-bench\bench.py` (models and
caches all on E).

| Engine | Where | WER | p50 | p95 | GPU memory | Notes |
|---|---|---|---|---|---|---|
| **faster-whisper large-v3-turbo**, int8_float16, beam 5 | GPU | **4.8 %** | **0.55 s** | 0.58 s | +0.7–1.4 GB, 3.3–3.7 of 4 GB in all | chosen |
| faster-whisper large-v3-turbo, same, no word hint | GPU | 10.5 % | 0.57 s | 0.76 s | same | the hint halves the errors |
| faster-whisper large-v3, int8_float16 | GPU | 3.8 % | 13.8 s | 29 s | fills the 4 GB, spills to RAM | does not fit beside Ollama |
| faster-whisper large-v3-turbo, int8 | CPU, 8 threads | 5.2 % | 6.5 s | 7.1 s | 0 | too slow |
| **Zipformer-vi 30M int8** (sherpa-onnx, 2026-02-09) | CPU | **6.2 %** | **0.04 s** | 0.05 s | 0 | fallback |
| Zipformer-vi int8 (2025-04-20) | CPU | 6.7 % | 0.04 s | 0.06 s | 0 | |
| Groq `whisper-large-v3-turbo` through the brain (baseline) | cloud | 5.7 % | 0.51 s | 1.27 s | 0 | 52 retries (`provider` errors) over 36 clips |
| PhoWhisper (vinai) | – | – | – | – | – | not run: gated on Hugging Face, needs the owner to accept VinAI's terms and a token |

Whisper's misses are the same on the PC and on Groq (same model): "ổ đĩa C" heard as "ổ đĩa xế", "trên màn hình" as "phía
màn hình". Zipformer misses the English words ("Spotify", "Chrome", "mail" → "mèo") and "CO2". Both get the short
commands right.

**Through the Intel array mic.** The 18 first clips played on the laptop's speaker (Realtek) and recorded by the Intel
Smart Sound array mic, the Windows default today:

| Engine | WER | Notes |
|---|---|---|
| Whisper large-v3-turbo, raw | 128 % | 11 of 18 became video outros: "Hãy subscribe cho kênh La La School…", "Cảm ơn bạn đã theo dõi" |
| Whisper, after `ear.clean` | 78 % | the made-up sentences are dropped (nothing is acted on), the rest stays |
| Zipformer-vi 30M | 49.5 % | wrong words rather than made-up sentences ("cô này rất là tử vong") |

That path is the array's worst case: its echo canceller works against the PC's own speaker, which is exactly what was
played, so these numbers say little about a voice in the room. What they do show is that Whisper invents whole sentences
on mangled audio, as Groq did (the brain already drops them, `cleanTranscript`); pc-agent now drops them the same way.

**Limits:** synthetic voices, not the owner's; the room's own noise was not added (the array's noise suppression returned
digital silence for the room). To bench real speech: record commands into `DIR\*.wav` with `DIR\transcripts.tsv`, then
`pc-agent\.venv\Scripts\python pc-agent\bench_stt.py DIR` (it also asks Groq, so use sentences with nothing private).

## What pc-agent does now

- `ear.transcribe(audio, engines)` tries, in order, **Whisper large-v3-turbo on the GPU** (`models\whisper`, loaded and
  warmed at start) and **Zipformer-vi on the CPU** (`models\stt-vi`). The first that answers wins; `agent.log` says which:
  `[ear] whisper speech to text (on this PC) 0.52 s: 12 chars` (never the words).
- **No cloud fallback.** Every engine failing → VEGAS says "Em chưa nghe được, sếp nói lại giúp em nhé." No engine
  installed → "Máy này chưa cài bộ nghe giọng nói nên em chưa nghe được sếp." Nothing is sent anywhere.
- What Whisper makes up never becomes a command: segments it marks as non-speech and unsure (`no_speech_prob > 0.6` and
  `avg_logprob < -1`) are dropped, then `ear.clean` drops video outros, a word repeated four times and the prompt read
  back, with the same list as the brain's `cleanTranscript` (one phrase heard today added to both).
- The word hint is the brain's `STT_PROMPT`, copied in `ear.PROMPT`.
- Install (`install-windows.ps1` does it): `faster-whisper`, `nvidia-cublas-cu12`, `nvidia-cudnn-cu12==9.*`, `sherpa-onnx`
  in `.venv` (~1.3 GB, E:), the models in `pc-agent\models\` (1.6 GB + 33 MB). Removing `models\whisper` leaves Zipformer only
  (no GPU memory used).

## The brain

`config.ts` turns speech to text off unless `STT_BASE_URL` is on the owner's machines (`isHomeUrl` in `cloud-gate.ts`:
localhost or Tailscale 100.64.0.0/10), with a warning at start. So Groq, OpenAI or any cloud service is refused.

### The dashboard's mic and Telegram voice notes, heard on the PC (2026-12-25)

pc-agent answers the brain's speech to text itself (`pc-agent/stt_server.py`): `POST /v1/audio/transcriptions` on the PC's
Tailscale address, the same OpenAI-compatible call the brain already makes (`voice.ts transcribe`), so the brain needs no new
code, only its settings:

| Pi `brain.env` | PC `pc-agent/.env` |
|---|---|
| `STT_BASE_URL=http://<PC tailscale IP>:8092/v1` | `STT_SERVE=<PC tailscale IP>:8092` |
| `STT_API_KEY=<token>` | `STT_SERVE_TOKEN=<the same token>` (16+ characters, e.g. `python -c "import secrets; print(secrets.token_urlsafe(32))"`) |
| `STT_PROVIDER=pc`, `STT_MODEL=whisper-large-v3-turbo`, `STT_USD_PER_HOUR=0` | `STT_SERVE_ALLOW=<Pi tailscale IP>` |

**Why this path, not MQTT.** The brain already has the client, its caps (1 MiB, `STT_MAX_MIN_DAY`, the daily budget) and its
home-only guard; an HTTP endpoint reuses all of it and changes no message, so the contract stays as it is. Over MQTT the
audio (up to 1 MiB) would need new topics, an ACL for them, request ids and timeouts: more code for the same result. As for
Ollama (`infra/pc/ollama_gate.py`), only the listed Tailscale peers get in, each with the token (checked in constant time).
The endpoint runs inside pc-agent, not as its own service, so Whisper sits in GPU memory once (`ear.HEARING` takes turns
between the wake word's command and the brain's).

**Limits.** Body up to 2 MiB (the brain sends 1 MiB of audio at most), refused by its `Content-Length` before reading; audio up
to 65 s once decoded (Telegram notes: 60 s, the dashboard: 15 s); 30 s socket timeout. No chunked bodies. Any format the
browser or Telegram records (WebM or OGG Opus, m4a, wav) is decoded by PyAV, which faster-whisper already installs. The words
are only in the reply; `agent.log` gets `[stt-server] 5.3 s of audio from 100.x: 26 chars`. Never bound to every address.

**PC off.** The brain's call fails (`offline`), nothing goes to a cloud, and the owner is told why: the dashboard says "Máy tính
đang tắt hoặc mất mạng nên em chưa nghe được sếp. Em không gửi giọng sếp lên cloud, sếp gõ chữ giúp em nhé.", Telegram the
same for a voice note. A PC that is on but cannot hear (no engine, every engine failed) answers 503: "the PC could not hear".

**The browser's recognition is gone.** Without the brain's speech to text the dashboard used Chrome's `SpeechRecognition`,
which sends the voice to Google. It now says voice input is off instead (`boot.ts`, `speech.ts`).

**Text from a voice note** goes through the same `runCommand(text, remote=true)` as a typed Telegram message, so REMOTE_DENY
and the private-answer rules apply to it unchanged (`service.ts`).

**Tried live** (2026-12-25, a test copy on port 8093 with Zipformer, the live agent left alone): from inside the brain's
container on the Pi, an OGG Opus and a WebM Opus clip came back in 0.2–0.3 s; a wrong token got 401, the PC itself (not an
allowed peer) 403.

### Nothing leaves at start

pc-agent sets `HF_HUB_OFFLINE=1` before anything imports `huggingface_hub`, so VieNeu-TTS and Whisper load from disk and never
ask huggingface.co (the HEAD requests and the "unauthenticated requests to the HF Hub" warning in `agent.log`). Checked with
every outgoing connection and DNS lookup blocked: offline, VieNeu spoke and Whisper heard with nothing attempted; with the flag
off, VieNeu tried huggingface.co 22 times. `HF_HUB_OFFLINE=0` in `.env` lets a first download through (a new VieNeu voice).

## Voice flow

- 16 of 52 wake words in today's `agent.log` (31 %) were followed by no speech within 3 s. The audio is not kept, so the
  cause cannot be checked after the fact. `no_speech_s` (`agent.py`) is now 4 s, and the log line carries the best VAD score heard:
  near 0 = nobody spoke (a false wake or a pause), just under 0.5 = a quiet voice the mic or the threshold missed.

## Text to speech: what goes to the cloud (not changed here)

| Voice | Where | Used for |
|---|---|---|
| VieNeu-TTS "Hải Đăng" (`VOICE_LOCAL`) | PC, CPU | pc-agent answers once loaded (~7–9 s after start) |
| Azure `vi-VN-HoaiMyNeural` (brain `tts.ts`, `AZURE_SPEECH_KEY`) | cloud | dashboard and pc-agent fallback, unless the text looks private |
| edge-tts `vi-VN-HoaiMyNeural` (`voice/server.py`, `VOICE_ENGINE=edge`) | cloud | when the brain has no Azure, unless `&local=1` |
| Piper `vi` (`voice/server.py`) | Pi | private text (`🔒`, `sensitive()`, PC answers, private memory), edge-tts down |

So an everyday private answer ("phòng ngủ 27 độ", a calendar line) goes to Microsoft whenever VieNeu is not the one
reading: during its load, after it fails, and always on the dashboard. **Smallest fix (proposal):** make private the
default, as for the chat models: the brain already knows each answer's kind (`DataKind` of the turn, `cloud-gate.ts`);
publish it with the result and let `tts.ts` call Azure/edge only for `'public'` answers (web search, news), Piper for the
rest. pc-agent then needs nothing: it keeps VieNeu first and the brain's `/voice/tts` second.

## Follow-ups

- VieNeu's Hugging Face cache sits on drive C (`%USERPROFILE%\.cache\huggingface`, the default): moving it to E needs
  `HF_HOME` set for the agent and the folder moved, while the agent is stopped.
- The Pi 3 ear needs `sherpa-onnx` and `models/stt-vi` in `infra/pi3/setup.sh --ear` (untested on a Pi 3).
- PhoWhisper: once the owner accepts the terms on Hugging Face, convert with `ct2-transformers-converter` and rerun the bench.
- Private answers read only by local voices (above).
