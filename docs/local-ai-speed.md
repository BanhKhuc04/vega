# How fast the PC's AI answers (2026-12-24)

Private questions go to `qwen3.5:4b` in Ollama on the PC (RTX 3050 Laptop, 4 GB, shared with the desktop, games and
Whisper). Two real ones took 17.5 s (1 AI call) and 21.4 s (2 calls). This is where the time went, what changed, and what this
GPU can do. Measured with made-up questions, the simulated home and every tool on (4,320 prompt tokens; the real ones that
evening: 4,268), Ollama 0.40.25, `num_ctx` 8192, thinking off.

## Where the time went

| Part | Cold | Warm | Why |
|---|---|---|---|
| Load the model | 8.3 s | 0 | about 3 s of it is Ollama working out how many layers fit |
| Read the prompt | 4.7 s | 0.75 s | the tools and system prompt are ~4,200 of ~4,300 tokens; the same start is read once, then reused |
| Write the answer | 4.3–5 s (53 tokens) | same, 10.5–12.6 tokens/s | only 1.87 of 3.89 GB on the GPU: 15–16 of 33 layers |

- **The warm-up warmed half of it.** The brain said "ok" to the model when the PC came on: that loads it, but the first real
  question still read 4,300 tokens. The 17.5 s question came 13 minutes after such a warm-up.
- **The vision part takes the text part's room.** Ollama keeps ~0.9 GB of the GPU for the picture encoder, on top of a 1 GB
  margin, for every question, and VEGAS sends a picture only rarely.
- **Whisper is not the cause.** It has ~1 GB reserved, but Windows moves an idle program's GPU memory out when another needs
  it: 3 MB of it was on the GPU while the model was loaded. Nothing to change in `ear.py`.

## What changed in the brain

1. The warm-up sends the real start of a private turn: every tool and the system prompt, one token out.
2. It also runs when the PC's microphone starts listening (`core/state` = `listening`), unless the model was used in the last
   4 minutes: the model loads while the owner is still talking.
3. `LLM_OLLAMA_VISION_MODEL`: photos go to that model, so `LLM_OLLAMA_MODEL` can be a text-only copy (below).
4. A prompt over 90 % of `num_ctx` is a line in the log (review r2, R3): past 100 % Ollama drops the oldest text silently.

## The text-only copy

The same weights without the picture encoder; it shares the file on disk, so it takes no space. In PowerShell on the PC:

```powershell
$m = Join-Path $env:TEMP 'Modelfile.text'
(ollama show qwen3.5:4b --modelfile) -notmatch 'sha256-e56a899b' | Set-Content -Encoding ascii $m
ollama create qwen3.5-text:4b -f $m
```
