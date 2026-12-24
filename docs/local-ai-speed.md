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

A voice turn, timed from the end of speech (3 s of speech, Whisper, then a 28-token answer), 14 layers on the GPU:

| | Runs | Whisper | Answer |
|---|---|---|---|
| Nothing loaded, load after the words are heard (before) | 2 | 0.78 / 0.69 s | 17.1 / 14.3 s |
| Nothing loaded, load at the wake word (now) | 2 | 0.55 / 0.54 s | 11.2 / 10.2 s |
| Loaded, first question after the old "ok" warm-up (before) | 1 | 0.67 s | 7.6 s, 4.9 s of it reading the prompt |
| Loaded, first question after the new warm-up (now) | 1 | 0.70 s | 4.2 s, 1.1 s of it reading the prompt |

Whisper alone takes 0.48-0.54 s, so a command that needs no AI is not slowed by loading at the wake word.

## Accuracy

`bench.ts --full-tools` on this branch, same model, one run, no errors:

| Set | Round 2 (`da35bbb`) | Now | p50, round 2 / now |
|---|---|---|---|
| Original 50 cases | 42/50 | 42/50 | 3.8 s / about 3.5 s |
| All 65 cases | - | 51/65 | - / about 3.5 s |
| M24 | 29/32 | 27/32 | 8.4 s / 2.7 s |
| M25, several turns | 14/20 | 13/20 | 7.2 s / 6.6 s |

This change touches neither the model, the system prompt nor the tools. Since round 2 `main` gave the AI two more tools
(`screen_ask`, `screen_read`) and reworded `pc_query`; whether that cost the 3 answers or it is chance was not tested. M25 still turns a light on when the condition is
not met ("nếu trên 30 độ thì bật đèn"): wrong actions, not only wrong words. The sets were run in parts, so p50 is the middle of
the parts' p50s.

## Tried and rejected

- **A text-only copy of the model** (no picture encoder, 24 layers on the GPU): typed questions are faster (one call 4.2-4.7 s
  against 6.0 s, two calls 7.2 s against 10.1-10.5 s), but with Whisper just used the card is overfull and reading the prompt
  falls from ~1,050 to ~80 tokens/s: over 60 s. With room left for Whisper (2,000 MiB) only 10-11 layers fit, no gain.
- **A smaller safety margin** (`LLAMA_ARG_FIT_TARGET=400`): overfull even without Whisper, 57 tokens/s.
- **The picture encoder on the CPU** (`LLAMA_ARG_MMPROJ_OFFLOAD=0`): Ollama keeps its room anyway, 11 layers.

## What this card can do

A warm short answer (one call, up to ~40 tokens) is under 6 s; at ~10 tokens/s a 128-token answer takes 12-14 s whatever the
prompt costs. A cold voice question is 10-11 s. Only a longer `OLLAMA_KEEP_ALIVE` on the PC (30 minutes today) avoids more
cold starts.
