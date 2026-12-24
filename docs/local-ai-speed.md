# How fast the PC's AI answers (2026-12-24)

Private questions go to `qwen3.5:4b` in Ollama on the PC (RTX 3050 Laptop, 4 GB, shared with the desktop and Whisper). Two real
ones took 17.5 s (1 AI call) and 21.4 s (2 calls). Measured with made-up questions, the simulated home and every tool on
(4,320 prompt tokens; the real ones: 4,268), Ollama 0.40.25, `num_ctx` 8192, thinking off.

## Where the time went

| Part | Cold | Warm | Why |
|---|---|---|---|
| Load the model | 8.3 s | 0 | about 3 s of it is Ollama working out how many layers fit |
| Read the prompt | 4.7 s | 0.75 s | the tools and system prompt are ~4,200 of the tokens; the same start is read once, then reused |
| Write the answer | 10.5-12.6 tokens/s | same | 1.87 of 3.89 GB is on the GPU: 14-15 of 33 layers |

The warm-up sent only "ok" when the PC came on: the model was loaded, but the first real question still read 4,300 tokens.

## What changed in the brain

1. The warm-up sends the real start of a private turn: every tool and the system prompt, one token out.
2. It also runs when the PC's microphone starts listening (`core/state` = `listening`), unless the model was used in the last
   4 minutes: the model loads while the owner is still talking.
3. A prompt over 90 % of `num_ctx` is a line in the log (review r2, R3).

A voice turn, timed from the end of speech (3 s of speech, Whisper, then a 28-token answer), one run each:

| | Whisper | Answer |
|---|---|---|
| Nothing loaded, load after the words are heard (before) | 0.78 s | 17.1 s |
| Nothing loaded, load at the wake word (now) | 0.55 s | 11.2 s |

Whisper alone takes 0.50-0.54 s, so a command that needs no AI is not slowed by loading at the wake word.

## Tried and rejected

- **A text-only copy of the model** (no picture encoder, 24 layers on the GPU): typed questions are faster (one call 4.2-4.7 s
  against 6.0 s, two calls 7.2 s against 10.1-10.5 s), but with Whisper just used the card is overfull and reading the prompt
  falls from ~1,050 to ~80 tokens/s: over 60 s. With room left for Whisper (2,000 MiB) only 10-11 layers fit, no gain.
- **A smaller safety margin** (`LLAMA_ARG_FIT_TARGET=400`): overfull even without Whisper, 57 tokens/s.
- **The picture encoder on the CPU** (`LLAMA_ARG_MMPROJ_OFFLOAD=0`): Ollama keeps its room anyway, 11 layers.

## What this card can do

A warm short answer (one call, up to ~40 tokens) is under 6 s; at ~10 tokens/s a 128-token answer takes 12-14 s whatever the
prompt costs. A cold voice question is about 11 s. Only a longer `OLLAMA_KEEP_ALIVE` on the PC (30 minutes today) avoids more
cold starts.
