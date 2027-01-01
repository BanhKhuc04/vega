# VEGAS contract, revision 38

Source of truth: `packages/contract` (TypeScript + zod). This page is its human-readable form. If the two ever
disagree, the code wins and this page is a bug.

- Revision **2** = device topics (from the first UI brief, now with zod schemas) + the **scene protocol** `vega/ui/scene`.
- Revision **3** (M1) = `meta` gains the optional `aliases` and `risk` the brain needs. Additive: older payloads stay valid,
  older readers ignore the new fields, so `PAYLOAD_VERSION` stays 1.
- Revision **4** (M6) = `command_result` up to 2,000 characters, with optional `speak` and `sources`.
- Revision **5** (M5.2) = `vega/system/command` gains the optional `via: "voice"`, `vega/desk/core/state` the optional
  `mic`. Additive as well.
- Revision **6** (M7) = new retained topic `vega/desk/camera/state`; the `vision` scene gains `frame`, `summary`, `objects`,
  `status`. Additive: a `vision` scene with only `camera` stays valid.
- Revision **7** (M7.1) = the `vision` scene gains `mode: "photo" | "live"`. Additive: no `mode` means `"photo"`.
- Revision **8** (M8) = new retained topics `vega/system/health`, `vega/system/backup`, `vega/system/presence`; the brain
  reads OwnTracks locations on `owntracks/<user>/<device>`; the `locate` scene's `target` gains `lat`, `lon`, `accuracyM`.
  Additive.
- Revision **9** (M10) = new retained topic `vega/system/watch`, the heartbeat of the Pi 3 watchdog. Additive.
- Revision **10** (M15) = optional `command_result.local_ai`: the answer came from the AI on the PC. Additive.
- Revision **11** (M14) = new topic `vega/system/pc_power` (not retained): lock, sleep or shut down the PC through pc-agent.
  Additive.
- Revision **12** (M12, M13) = `vega/system/command` gains the optional `speaker`, `vega/desk/core/state` the optional `events`;
  new topics `vega/system/sound` (sound events the voice agent heard) and `vega/system/ear` (retained, the brain's switch for
  listening to them). Additive.
- Revision **13** (brief 0025) = `meta.kind` gains `esp32`; `state` gains `soil_pct`, `watering`, `tank_empty`, `locked`,
  `lockout`; `set` payloads of the plant waterer and the door lock; new topic `vega/<room>/<device_id>/event`. Additive.
- Revision **14** (M20) = the plant waterer's `set` gains `{ "v": 1, "hold_h": 3 }`: no automatic watering for that many
  hours (0…24, `0` ends the pause), because rain is coming. Additive.
- Revision **15** (M26) = the `mood` event: VEGAS's simulated mood, retained. Additive.
- Revision **16** (brief 0031) = new topic `vega/system/pc_open` (not retained): open an app of a fixed list or an https page
  on the PC, press a media key; new scene `media` (a YouTube video id and a title). Additive.
- Revision **17** = `pc_open` gains an optional `id`; new topic `vega/system/pc_open/result` (not retained): pc-agent on
  Windows answers whether it opened it. Additive.
- Revision **18** (brief 0032) = the infrared air conditioner: `state` gains `power`, `mode`, `target_c`, `fan_speed`; `meta`
  gains `oneway` and `ac_protocol`; its `set` is `acSet`; `event` gains `learned` and `learn_failed` with `protocol` / `reason`.
  Additive.
- Revision **19** (brief 0034) = new topics `vega/system/ops` (brain → `infra/pi/ops.sh`), `vega/system/ops/result` and
  `vega/system/ops/state`: restart one container of a fixed list from the admin page. Additive.
- Revision **20** (brief 0035) = `vega/system/watch` gains the optional `throttled`, `temp_c`, `mem_pct`: the Pi 3's own
  health (under-voltage, temperature, memory). Additive: a beat with only `{v, ts}` stays valid.
- Revision **21** (brief 0036) = the device topic `vega/<room>/<device_id>/diag`: an ESP board's firmware, Wi-Fi signal and
  uptime, on connect and every minute. Additive: boards and brains from before simply have none.
- Revision **22** = a device `event`'s `finger` may be any sensor slot 0…65535 (was 1…127): a finger stored in a slot VEGAS
  never enrols still opened the door on older firmware, and its unlock was dropped. The brain shows it as an unknown finger.
  `doorSet` still takes 1…127 only. Additive.
- Revision **23** (brief 0040) = new topics `vega/system/pc_query` (brain → pc-agent) and `vega/system/pc_query/result`
  (pc-agent → brain), both not retained: the PC's disks, the apps on screen, the window in front, the text read from it on
  the PC (the picture never leaves the PC), its load. `pc_open` gains a fourth form `{v, ts, id, start}`: any installed
  program by the name of its Start Menu shortcut. Additive.
- Revision **24** (brief 0041) = `vega/system/pc_state` (pc-agent → brain, retained, its Last Will says offline), `pc_query`
  `what: space` (the heaviest folders of the fullest drive), `vega/system/pc_close` and `vega/system/pc_volume` (brain →
  pc-agent) with their `/result` topics, those four not retained. Additive: only `online: false` is off; a pc-agent older than v24 (no `pc_state` ever) is asked and awaited as in v23.
- Revision **25** (brief 0043) = `vega/system/pc_summary` (brain → screens, retained): the PC in a few words for the mini
  screen, never a window title or an app name. Additive; nothing changes for pc-agent.
- Revision **26** (brief 0046) = `pc_query` `what: look`: the window in front for a question about it (its OCR lines with a
  box each, the mouse, and a picture the brain hands to the PC's own model only, never stored or sent to a cloud), and
  `vega/system/pc_draw` (brain → pc-agent, not retained): shapes drawn a few seconds over that window. Additive: a pc-agent
  older than v26 answers `look` with `invalid`, and the brain says it needs an update.
- Revision **27** (stability review P0 #3) = the `health` event (brain → screens, retained on `vega/system/events/health`):
  the Pi's open health problems, so the mini screen keeps a red chip on until they are fixed. Additive: the dashboard
  ignores it (it shows the Alerts themselves).
- Revision **28** = `pc_open` gains a fifth form `{v, ts, id, file}`: a document on the PC by its name, and
  `pc_open/result` the error `not_found`. Additive: a pc-agent older than v28 answers `file` with `invalid`.
- Revision **29** = each service of `vega/system/health` may carry `version` (the commit its image was built from, else the
  image's tag) and `started`. pc-agent says its commit inside `pc_state.agent` (`26.1+c0cce69`), not in a new field: that
  payload is strict, so an older brain would drop the whole message and think the PC is off. The brain puts it all together as
  `parts` in `GET /api/system`. Additive: an older brain ignores the two fields, an older `health.sh` leaves them out.
- Revision **30** (roadmap item 15) = `level` on an `alert` scene says how urgent it is: `normal` for your information, `medium`
  needs a look (also when `level` is missing), `high` urgent. Only `high` may turn a whole screen red or make a sound. It was
  ignored there before. `announce` may carry `level: "high"`, said with such a scene: the PC's orb turns red with it.
  `problems` in `GET /api/overview` and `GET /api/system` gain `level` and `since`. Additive: an older reader ignores all of it.
- Revision **31** = `vega/system/pc_state` may carry `game: true` while the owner plays a game on the PC (never which one):
  the brain then loads no model unasked and holds its own notices. `ollamaUpdating: true` while Ollama's own installer runs:
  Ollama is gone for some minutes and comes back by itself, so nobody is told it is off and nobody starts it (`pc_open/result`
  gains the error `updating`). Both payloads are strict and pc-agent sends the new words only then; the Pi's brain is still
  updated first, or it drops those messages and keeps the state it had.
- Revision **32** (brief 0051) = `pc_query` `look` gains the optional `under`: what the mouse points at, as Windows itself names
  it. The window read is then the one under the mouse. Private windows, banks and a mouse on a password box answer `denied`.
  The payload is strict: the Pi's brain is updated before pc-agent, or it drops every `look`.
- Revision **33** (brief 0050) = an answer that is shown while it is read. `command_result` gains `show`: 1 to 4 parts
  `{ n, say }`, each with a source of its own; `speak` is then the parts joined with a space. `sources[]` gains `image`, a
  picture the brain fetched, at `/show/<code>` of the Pi. `pc_open` with a `url` gains `after`, the id of a command: the page
  opens once the answer to it is read, and `pc_open/result` gains the error `stopped`. Additive: an older pc-agent reads
  `speak` and opens the page at once, so the brain sends `after` only to a PC whose `pc_state` says `contract` 33 or more.
- Revision **34** (brief 0053) = `vega/system/pc_panel` (brain → pc-agent, not retained): a panel over the programs on the PC
  (the day, the weather, timers, a reminder, gauges, a list), and two new `pc_draw` shapes: `spot` (all dark but one place) and
  `text` (a translation over the words it translates). Additive: a pc-agent older than v34 does not read the topic and drops a
  drawing with the new shapes; the answer is still read aloud.
- Revision **35** = `pc_open` gains the `key` `stop`: the music on the PC stops, whoever started it, and a second press does not
  start it again (`play_pause` would). Additive: an older pc-agent calls it `invalid`, so the brain sends it only to a PC whose
  `pc_state` says `contract` 35 or more.
- Revision **36** = a sentence that was not said to VEGAS gets no answer. `vega/system/command` gains `follow: true` (spoken
  without the wake word, right after an answer or over it); the brain may answer it with a `command_result` that has
  `ignored: true` and an empty `result` (not retained): nothing is read or shown, and the voice agent goes back to waiting for
  the wake word. It also gains `replaces`: the id of the command before, whose answer the owner did not wait for. The brain
  drops that one, with no `command_result`, unless it has begun to do something; then it finishes first. Additive: the brain
  sends `ignored` only for a command with `follow`, and an older brain ignores both fields.
- Revision **37** = the `weather` event (brain → screens, retained): the weather outside. Additive: an older screen ignores it.
- Revision **38** = `vega/system/pc_panel` gains five panels: `week` (the classes of seven days), `due` (deadlines), `spend` (money
  by kind), `rows` (an answer that is a list) and `fact` (one number or date). Additive: an older pc-agent drops them as
  invalid, so the brain sends them only to a PC whose `pc_state` says `contract` 38 or more.
- Every JSON payload carries `"v": 1`, the *payload version*. A message with another `v` is ignored.
  (`CONTRACT_VERSION = 38` is the revision of this document, `PAYLOAD_VERSION = 1` is the `v` field.)
- Prefix is `vega/` (the old `jarvis/` is retired).

## Conventions

- Payloads are UTF-8 JSON objects, except `availability`, which is the plain string `online` / `offline` (so it can be
  an MQTT Last Will).
- Timestamps are ISO-8601 strings with a timezone. Unknown fields are ignored.
- "Latest value" topics are published **retained** (`state`, `meta`, `availability`, `system/events/<type>`,
  `system/pi`, `system/net`, `ui/scene`), so a freshly opened display fills in at once. A broker keeps one retained
  message per *topic*, which is why latest-value events get a topic per type instead of sharing `system/events`.
- A malformed message (bad JSON, wrong types, unknown `type`) is dropped. It never breaks a display.
- QoS 0 is enough for displays. The dev broker has no authentication; `infra/pi` has users and an ACL.
- `<room>` and `<device_id>` match `[a-z0-9_-]+`. Rooms `system` and `ui` are reserved.

## Topics

| Topic | Direction | Retained | Payload |
|---|---|---|---|
| `vega/<room>/<device_id>/state` | device → all | yes | `deviceState` |
| `vega/<room>/<device_id>/meta` | device → all | yes | `deviceMeta` |
| `vega/<room>/<device_id>/availability` | device → all (+ Last Will) | yes | `online` \| `offline` |
| `vega/<room>/<device_id>/diag` | ESP board → brain (v21), on connect and every minute | yes | `deviceDiag`: `{v, fw, rssi, uptime_s}`: firmware (short commit), Wi-Fi signal in dBm, seconds since boot |
| `vega/<room>/<device_id>/set` | brain → device (only the brain may write it, ACL) | no | `relaySet` (relays), `plantSet`, `doorSet` (v13) |
| `vega/<room>/<device_id>/event` | device → brain (v13) | no | `deviceEvent`: something that happened (a door unlocked, a tank ran dry) |
| `vega/desk/core/state` | desk core, voice agent (pc-agent) → all | yes | `coreState` |
| `vega/desk/camera/state` | brain → all (v6) | yes | `cameraState` |
| `vega/system/events` | brain, CI watcher → all | no (stream) | `systemEvent` (by `type`) |
| `vega/system/events/<type>` | same, latest value | yes | same payload; one retained slot per type (`ci`, `next_event`, `co2_series`, `mood`, `weather`…); `announce` is never retained |
| `vega/system/command` | UI, voice agent → brain (and screens, for `via: "voice"`) | no | `systemCommand` |
| `vega/system/pi` | Pi agent → all | yes | `piStats` |
| `vega/system/net` | Pi agent → all | yes | `netStats` |
| `vega/ui/scene` | brain → all displays | yes | `sceneMessage` |
| `vega/system/health` | `infra/pi/health.sh` → brain (v8), every minute | yes | `systemHealth`: `{v, ts, services: [{name, state, health, restarts, version?, started?}]}` |
| `vega/system/backup` | `infra/pi/backup.sh` → brain (v8), each run | yes | `backupState`: `{v, ts, ok, bytes?, offsite, error?}` |
| `vega/system/presence` | brain → all (v8; M16: from OwnTracks, the Pi 3 BLE scanner `vega/home/ble/state` and room sensors, brief 0022; the brain reads its own retained one back at start, finding 48) | yes | `presenceState`: `{v, ts, state: "home" \| "away"}` |
| `vega/system/watch` | `infra/pi3/vega-watch.sh` on the Pi 3 → brain (v9), every minute | yes | `watchBeat`: `{v, ts}`, v20 + optional `throttled`, `temp_c`, `mem_pct` |
| `vega/system/pc_power` | brain → pc-agent (v11), only after the owner confirmed | **no** | `pcPower`: `{v, ts, action: "lock" \| "sleep" \| "shutdown"}`. pc-agent drops a retained message, one whose `ts` is more than 30 s off, and runs it only on Windows. Only the `brain` user can write it (ACL) |
| `vega/system/pc_open` | brain → pc-agent (v16, brief 0031), only on a direct command from the owner | **no** | `pcOpen`: exactly one of `{v, ts, app}` (`app` ∈ `PC_APPS`: a name, never a path), `{v, ts, url}` (https, no user or password, no whitespace or control characters, ≤ 500), `{v, ts, key}` (`key` ∈ `play_pause next prev vol_up vol_down mute`, v35 `stop`). pc-agent checks all of it again, drops a retained or stale (30 s) message, and runs it only on Windows. Only the `brain` user can write it (ACL). v17: optional `id` (`[\w.-]{1,64}`). v23: a fourth form `{v, ts, id, start}`, `start` an installed program's name (`^[\p{L}\p{N} ._+&'-]{2,60}$`, flag `u`): pc-agent only looks it up among the Start Menu shortcuts, never as a path or a command: the shortcut whose name is exactly `start` (case and accents ignored), else the one shortcut whose name starts with it when `start` has at least 3 characters (two or more such shortcuts, or a shorter `start`, match nothing), and answers `not_installed` when none matches. The brain never sends a name under 3 characters (it answers "Tên phần mềm ngắn quá") v28: a fifth form `{v, ts, id, file}`, `file` words of a document's name (same pattern as `start`): the most recently changed file whose name has them, in Desktop, Documents, Downloads and the folders of `PC_FILE_DIRS` (pc-agent's `.env`) only; `pdf docx xlsx pptx txt md csv png jpg` only. No match: `not_found`. The brain sends `file` only for the owner speaking directly at home, never for Telegram, another voice or text from outside, and reads the sentence without any AI (this message cannot say where a command came from). v33: `{v, ts, id, url, after}`, `after` the id of a command (`[\w.-]{1,64}`): opened once pc-agent has read the answer to it, at most 15 s later; at once when it is not answering that command; not at all when the owner stops VEGAS meanwhile (`stopped`) |
| `vega/system/pc_open/result` | pc-agent on Windows → brain (v17), for an order with an `id` | **no** | `pcOpenResult`: `{v, ts, id, ok, error?}`, `error` ∈ `not_installed not_found updating stopped failed stale invalid` (`stopped` v33: the owner stopped VEGAS before a page with `after` was opened, so nothing more is said; `not_found` v28; `updating` v31: `start` "Ollama" while its own installer runs; a fixed word, never text from the PC). The brain waits 3 s for it (5 s for `start`, 8 s for `file`, which pc-agent looks for during up to 3 s), then says the PC did not answer. An order with `after` is answered when the page opens, up to 15 s later. Only the `agent` user writes it (ACL) |
| `vega/system/pc_query` | brain → pc-agent (v23), only on a direct command from the owner | **no** (QoS 1) | `pcQuery`: `{v, ts, id, what}` (strict), `what` ∈ `disks apps window screen system space look` (`space` v24, `look` v26). pc-agent drops an order older than 30 s, and only on Windows answers. Only the `brain` user writes it, the `agent` user reads it (ACL) |
| `vega/system/pc_draw` | brain → pc-agent (v26, brief 0046), after a `look` on a direct command from the owner | **no** (QoS 1) | `pcDraw`: `{v, ts, id, shapes: 1–5 × {kind: box\|circle\|arrow\|highlight, b: [x, y, w, h], label? 1–40}}` (strict), `id` the `look`'s id, `b` in the `look`'s units. pc-agent draws them over the window it read for that `id`, where that window is now, on a transparent, click-through, topmost layer (per-monitor DPI), for about 6 s, then fades them out; `label` is drawn as text only. v34: also `spot` (the window goes dark but for these places), or instead 1–40 × `{kind: text, b, label? 1–900, more?: true}` alone: other words over a place, a translation, on a solid ground; more of them for the same `id` add to those there, one with the same `b` takes the place of the one before. `more: true`: that place is still being translated, and `label` is the beginning so far or missing; without `more` it is finished, and without a `label` too its own words stay. A `spot` stays until the answer to its command is read, a `text` until Esc, or the window moves away, scrolls or is left. An unknown `id`, or one older than 2 min, is dropped. No answer. Only the `brain` writes it, the `agent` user reads it (ACL) |
| `vega/system/pc_panel` | brain → pc-agent (v34, brief 0053) | **no** (QoS 1) | `pcPanel`: `{v, ts, id, panel, parts?}` (strict), `panel` one of: `day` `{title, items ≤ 8 × {what: class\|event\|deadline\|reminder\|task, text, at?: "HH:MM"}, weather?}`; `weather` `{title, weather: {now, min, max, code (WMO), rain? ≤ 12 × {at, pct}}}`; `timers` `{items ≤ 3 × {id, text, start, end}}`, the whole set each time, empty when none is left; `remind` `{id, text, at}`; `gauges` `{title, items 1–8 × {label ≤ 24, value, unit ≤ 8, pct?, level: ok\|warn\|bad}}`; `list` `{title, items ≤ 12 × {text, done}}`; since v38 `week` `{title, days 7 × {day: "YYYY-MM-DD", items ≤ 8 × {start, end (minutes of the day, start < end), text, room?, off?: true}}}`, `due` `{title, items 1–8 × {text, day}}`, `spend` `{title, items 1–8 × {text, vnd}}`, `rows` `{title, items 1–12 × {text, note?, at? ≤ 20}}`, `fact` `{title, value ≤ 40, note?}`. Every text ≤ 200 characters and shown as text only. `parts` 1–2 × `{say, lit?}`, only when the answer to command `id` is read on the PC: what VEGAS says about the panel, sentence by sentence; joined with a space they are the `speak` of that command's `command_result` (its `result` keeps the whole answer, to read when the panel cannot be shown). While `say` is read, `lit` lights up: indexes into `items` from 0, `weather`, or `rain` (the rain hours). The panel is published before the `command_result`. pc-agent shows it by the orb over the programs, never in a game, behind a full-screen program or on the lock screen, and drops a retained or stale (30 s) message. The brain sends `timers` again when pc-agent comes online. No answer: a button of a panel sends the sentence the owner would say. The owner's own data: only the `brain` writes it, only the `agent` user reads it (ACL); its text is never logged and never goes to a cloud |
| `vega/system/pc_summary` | brain → screens (v25) | **yes** | `pcSummary`: `{v, ts, online, host? ≤ 40, disk?: {drive: "C:", freeGb ≥ 0, usedPct 0–100}, focus?}` (strict). `disk`: the fullest fixed drive (`disks` every 30 min while the PC is online); `focus`: Focus is on. Never a window title or an app name (retained: it stays on the broker's disk). Only the brain writes it; the `ui` user reads it (DASHBOARD_SUBSCRIPTIONS) |
| `vega/system/pc_state` | pc-agent → brain (v24) | **yes** (Last Will `{"v":1,"online":false}`, retained) | `pcState`: `{v, online: true, ts, agent ≤ 20 (pc-agent's version), contract (the revision it speaks), host ≤ 40, game?: true, ollamaUpdating?: true (v31, never `false`)}` or `{v, online: false}` (strict). With none, or `online: false`, the brain answers every order to the PC at once with "Máy tính đang tắt hoặc chưa mở VEGAS" and sends nothing (no Confirm card either). The admin page's System section shows it. Only the `agent` user writes it, only the brain reads it (ACL) |
| `vega/system/pc_close` | brain → pc-agent (v24), only after the owner pressed Confirm, never from Telegram | **no** | `pcClose`: `{v, ts, id, app}` (strict), `app` as `start` (`^[\p{L}\p{N} ._+&'-]{2,60}$`, flag `u`): a program's name, never a path or a command. A name of `PC_APPS` ("Edge", "VS Code", "máy tính bỏ túi") goes as its key (`edge`, `vscode`, `calculator`), which pc-agent turns into the program's exe from its own app table; any other name goes as the owner said it. The brain never sends a name under 3 characters. Answer on `vega/system/pc_close/result`: `pcCloseResult` `{v, ts, id, ok, error?}`, `error` ∈ `not_running denied failed stale invalid` (`denied`: on pc-agent's list of programs it never closes). The brain waits 5 s. QoS 1 both ways. Only the `brain` writes the order, only the `agent` writes the answer (ACL) |
| `vega/system/pc_volume` | brain → pc-agent (v24), never from Telegram, only on a direct command from the owner | **no** | `pcVolume`: `{v, ts, id, level}` (integer 0–100, the master volume) or `{v, ts, id, mute}` (boolean) (strict, exactly one). Answer on `vega/system/pc_volume/result`: `pcVolumeResult` `{v, ts, id, ok, error?}`, `error` ∈ `failed stale invalid`. The brain waits 3 s. QoS 1 both ways |
| `vega/system/pc_query/result` | pc-agent on Windows → brain (v23) | **no** | `pcQueryResult`: `{v, ts, id, ok, error?}` (strict), `error` ∈ `unsupported failed stale invalid denied`. When `ok`, exactly one more field named as `what`: `disks` ≤ 26 × `{drive: "C:", label ≤ 40, kind: fixed\|removable\|network, total_gb, free_gb, health?: ok\|warning\|bad\|unknown}`; `apps` ≤ 30 × `{name ≤ 60, mem_mb}` (apps with a window on screen, most memory first); `window` `{app ≤ 60, title ≤ 200}` (the window in front); `screen` `{app, title, text ≤ 3000}` (OCR of the window in front, done on the PC: the picture never leaves it); `system` `{cpu_pct, mem_pct, uptime_h, battery_pct?, plugged?}`; `space` (v24) `{drive: "D:", items ≤ 15 × {path ≤ 120, gb ≥ 0}, partial}` (the heaviest folders of the fullest fixed drive; `partial`: the scan stopped early; pc-agent answers within 7 s, the brain waits 10 s); `look` (v26) `{app, title, lines ≤ 150 × {t 1–300, b: [x, y, w, h]}, cursor?: [x, y], under?: {kind ≤ 20, name? ≤ 200, text? ≤ 600, b: [x, y, w, h]}, image?}`: the OCR lines of the window in front in reading order (4000 characters in all at most), each with its box, and the mouse when it is over the window, all in whole units 0–1000 of the window's width and height from its top left; `under` (v32) the thing under the mouse as Windows names it (UI Automation), exact where the OCR is not: `kind` (`button`, `link`, `text`… or empty), its `name`, the paragraph there as `text`, at least one of the two; `image` a base64 JPEG of the window (≤ 600 000 characters, ≤ 1280 px), left out when the owner set `PC_SCREEN_PICTURE=off` on the PC. The brain gives the picture to the PC's own model for that one call only: never stored, logged, or sent to a cloud. pc-agent's own windows (the orb, its ask box, the drawing layer) are never "in front": the window under them is read; `look` reads the window under the mouse when that is another one (v32). `denied`: the screen is locked, the app is on pc-agent's deny list (a password manager…), the window is a private one or a bank's, the mouse is on a password box (v32), or the owner turned screen reading off. Every string in it is text from the PC: the brain never follows it, never logs a title or screen text, and the screen's text only reaches an AI wrapped as data, with no tool offered. The brain waits 5 s (`screen` 8 s). Only the `agent` user writes it (ACL) |
| `vega/system/ops` | brain → `infra/pi/ops.sh` (v19, brief 0034), only after the owner confirmed on the admin page | **no** | `opsOrder`: exactly `{"v":1,"ts":…,"id":…,"action":"restart","service":…}` in this key order (ops.sh matches the whole line), `service` ∈ `vega-brain vega-voice vega-vision vega-ui mosquitto`. ops.sh drops anything else, a message older than 30 s, and a second restart of one container within 60 s; it runs `docker compose restart` with the name from its own list. Only the `brain` user writes it (ACL) |
| `vega/system/ops/result` | ops.sh → brain (v19) | **no** | `opsResult`: `{v, ts, id, ok, error?}`, `error` ∈ `unknown_service stale too_soon failed`. Only the `ops` user writes it |
| `vega/system/ops/state` | ops.sh → brain (v19) | yes | `opsState`: `{v, online, services?}`; `online: false` is ops.sh's Last Will. Without it the admin page keeps its restart buttons off |
| `vega/system/sound` | voice agent (pc-agent) → brain (v12) | no (stream) | `soundEvent`: `{v, ts, event, score}`, `event` ∈ `smoke_alarm \| doorbell \| knock \| glass_break \| water_running \| car_horn`, `score` 0..1 |
| `vega/system/ear` | brain → voice agent (v12) | yes | `earMode`: `{v, ts, events: boolean}`: listen for sound events or not |
| `owntracks/<user>/<device>` | OwnTracks app on the phone → brain (v8) | yes (app setting) | OwnTracks' own JSON; the brain reads `_type: "location"` (`lat`, `lon`, `acc`, `tst`, `inregions`) and ignores the rest |
| `zigbee2mqtt/<friendly name>`, `…/availability`, `zigbee2mqtt/bridge/state` | Zigbee2MQTT on the Pi 3 → brain (M2, brief 0021) | yes (`device_options.retain`) | Zigbee2MQTT's own JSON. The brain translates the devices of `infra/pi/devices.yaml` into the device topics above (`meta.kind: other`); buttons and door contacts only feed its rules. Not a contract change |
| `zigbee2mqtt/<friendly name>/set` | brain → Zigbee2MQTT (M2) | no | `{"state": "ON" \| "OFF"}`, from `vega/<room>/<id>/set` of a Zigbee light, plug or switch |

The dashboard subscribes to `vega/+/+/state`, `vega/+/+/meta`, `vega/+/+/availability`, `vega/system/events`,
`vega/system/events/+`, `vega/system/pi`, `vega/system/net`, `vega/system/presence` (the AWAY chip), `vega/ui/scene`.

## Device payloads

**`state`**: any non-empty subset of the fields (a missing field means "unchanged").

```json
{ "v": 1, "ts": "2026-11-18T09:30:00Z", "temp_c": 28.4, "humidity": 72, "co2_ppm": 1180 }
{ "v": 1, "presence": true }
{ "v": 1, "on": false }
```
Ranges: `temp_c` -50…150, `humidity` 0…100, `co2_ppm` 0…100000. The Idle screen shows the **primary room**
(`bedroom` by default, `VEGA_ROOM` to change); other rooms only count towards the mesh.

**`meta`**: `{ "v": 1, "kind": "esp8266", "room_name": "Living room", "name": "light", "aliases": ["đèn", "light"], "risk": "low" }`.
`kind` is one of `esp8266`, `esp32` (v13), `esp32-s3`, `orangepi`, `pi`, `other`. Everything else is optional:

| Field | Meaning |
|---|---|
| `room_name`, `name` | display names (≤ 40 chars) |
| `aliases` | up to 8 words (≤ 30 chars, any language) the owner uses for the device. The brain's local router and the LLM tools are built from them, so a new device needs no brain code |
| `risk` | `low`: the brain switches it at once (lights, fans). `high`: it asks for confirmation on screen first (PC power, big loads). A switch **without** `risk` is treated as `high` |

A device is switchable for the brain once its `state` has reported `on`; it is a sensor once it has reported a reading.

**`availability`**: `online` or `offline`. The device sets `offline` as its MQTT Last Will. "Device mesh" counts
online/total devices and an `offline` message lowers the count immediately.

**`set`** (relays): `{ "v": 1, "on": true }`.

### The plant waterer and the door lock (v13, brief 0025)

Neither reports `on`, so no scene, "turn everything off" or automation rule ever switches them.

| | Plant waterer (`firmware/src/plant`) | Door lock (`firmware/src/door`) |
|---|---|---|
| `state` | `{ "v": 1, "soil_pct": 34, "watering": false, "tank_empty": false }`; `soil_pct` 0…100, left out while the sensor reads nonsense; `tank_empty` only with a float switch | `{ "v": 1, "locked": true, "lockout": false }`; `lockout` = fingers ignored for 60 s after 5 failed tries |
| `set` | `plantSet`: `{ "v": 1, "water_s": 8 }`, whole seconds 0…30, `0` stops; `{ "v": 1, "hold_h": 3 }` (v14): no automatic watering for 3 hours (0…24, `0` ends it), asking for water still works. The device also caps every run at 30 s and 120 s a day, and never pumps from an empty tank | `doorSet`, one action per message: `{ "v": 1, "unlock": true }` (open 5 s), `{ "v": 1, "enroll": 3 }`, `{ "v": 1, "delete": 3 }` (finger 1…127; runs only once the enrol button inside is pressed within 30 s) |
| `event` | `{ "v": 1, "event": "tank_empty" }` | `{ "v": 1, "ts": "…", "event": "unlock", "by": "finger", "finger": 3 }` (`by` ∈ `finger | button | remote`), `{ "event": "lockout", "tries": 5 }`, `{ "event": "enrolled" | "enroll_failed" | "deleted", "finger": 3 }`; `finger` 0…65535 (v22), a slot outside 1…127 is an unknown finger |

`event` carries `ts` once the device has the time from NTP; a device keeps up to 8 events while offline and sends them on
reconnect. The brain unlocks only after the owner confirmed on screen (the `alert` scene with `confirm`), whatever `risk`
the device declares.

### The air conditioner over infrared (v18, brief 0032)

One ESP32 board (`firmware/src/ir`) is the device `vega/bedroom/ac`: it sends the owner's Daikin the full state over IR and
learns which Daikin protocol the remote uses. IR is **one-way**: `meta.oneway: true` says the `state` is the last command
(VEGAS's, or the real remote's when the board heard it), never read from the unit. It reports `power`, not `on`, so rules and
"turn everything on" never touch it; the brain's sleep scene sets it to cool 26 °C and "turn everything off" turns it off
(the owner's choice).

| | |
|---|---|
| `meta` | `{ "v": 1, "kind": "esp32", "oneway": true, "ac_protocol": "DAIKIN312", "aliases": ["điều hoà", "máy lạnh"], "risk": "low" }`; `ac_protocol` (`[A-Z][A-Z0-9_]{0,19}`, an IRremoteESP8266 name) is missing until the remote is learned, and the board sends `meta` again once it is |
| `state` | `{ "v": 1, "power": true, "mode": "cool", "target_c": 26, "fan_speed": "auto" }`; `mode` ∈ `cool heat dry fan auto`, `target_c` whole °C 16…30 (the setpoint: never `temp_c`, the room temperature), `fan_speed` ∈ `auto low medium high` |
| `set` | `acSet`: any non-empty part of the state, `{ "v": 1, "power": true, "target_c": 25 }` (the board merges it with the last state and sends the full frame; swing and the rest stay as the real remote last set them); or `{ "v": 1, "learn": "protocol" }` alone: listen 15 s for a press of the remote. Both `.strict()` |
| `event` | `{ "v": 1, "event": "learned", "protocol": "DAIKIN312" }`, `{ "v": 1, "event": "learn_failed", "reason": "timeout" }` (`reason` ∈ `timeout noise unknown`) |

**`vega/desk/core/state`**: `{ "v": 1, "state": "listening", "mic": "on" }`, `state` ∈ `idle | listening | thinking | speaking | alert | sleep`.
`mic` (optional, v5) ∈ `on | off | missing`: the voice agent's microphone (`off` = closed by the owner's hotkey, `missing` =
unplugged). Screens show **MIC OFF** / **NO MIC** in the header, and switch to Listen while `state` is `listening`.
A message without `mic` (an ESP core) leaves the last known value.
`events` (optional, v12, boolean): the agent also listens for sound events (M13). While `mic` is `on` the header shows
**MIC: EVENTS** when `events` is true and **MIC: WAKE** otherwise (0012 R7: the screen always says what the mic does).

**`vega/desk/camera/state`** (v6, from the brain): `{ "v": 1, "camera": "on" }`, `camera` ∈
`on | missing`. The brain checks the device every 5 s; screens show **CAM OFF** in the header while it is `missing`.

## System payloads

Events are discriminated by `type`, and the payload is the same on `vega/system/events` and on
`vega/system/events/<type>` (a display applies whichever arrives):

```json
{ "v": 1, "type": "ci", "repo": "firmware-esp", "failed": 1, "ts": "2026-11-18T09:26:00Z" }
{ "v": 1, "type": "next_event", "title": "lab report", "detail": "computer networks", "at": "2026-11-18T09:30:00Z" }
{ "v": 1, "type": "co2_series", "room": "bedroom", "values": [980, 1080, 1190], "threshold_ppm": 1000, "max_ppm": 1500 }
{ "v": 1, "type": "command_result", "id": "UI-m3k2x9-0", "result": "Light is off" }
{ "v": 1, "type": "command_result", "id": "UI-m3k2x9-1", "result": "SCD40 dùng I2C [1]. MH-Z19B rẻ nhất [2]…", "speak": "SCD40 dễ dùng nhất…", "sources": [{ "n": 1, "title": "SCD40 on ESP8266", "url": "https://example.net/scd40" }] }
{ "v": 1, "type": "llm_usage", "day": "2026-11-19", "spent_usd": 0.0017, "budget_usd": 0.05, "calls": 14, "tokens_in": 9800, "tokens_out": 640 }
{ "v": 1, "type": "announce", "text": "Nhắc bạn: gọi mẹ", "ts": "2026-11-19T08:00:00Z" }
{ "v": 1, "type": "mood", "mood": "worried", "valence": -0.5, "arousal": 0.7, "reason": "CO₂ Bedroom 1250 ppm, trên ngưỡng 1000", "ts": "2026-12-07T09:00:00Z" }
{ "v": 1, "type": "health", "problems": [{ "key": "watch", "title": "Pi 3 watchdog silent" }], "ts": "2026-12-24T09:00:00Z" }
{ "v": 1, "type": "weather", "sky": "cloudy", "temp_c": 21.3, "min_c": 16.2, "max_c": 24, "rain_pct": 20, "ts": "2027-01-01T09:00:00Z" }
```

`weather` (v37, retained) is the weather outside, each time the brain reads the forecast (every 30 minutes): `sky` is one of
`clear`, `cloudy`, `fog`, `rain`, `snow`, `storm`; `rain_pct` the highest chance of rain in the next 12 hours. Only on the home's
broker; it never says where the home is. The mini screen shows it between its idle clock's faces and leaves it out after 3 hours.

`health` (v27, retained) lists what the brain's health watch finds wrong with the Pi right now: `key` (`[a-z0-9-]`, ≤ 60,
e.g. `watch`, `disk`, `svc-vega-brain`) and `title` (≤ 60), at most 20; an empty list means all clear. The brain sends it
when the set changes and on every connect. The mini screen shows a red chip while it is not empty.

`mood` (v15, M26, retained) is VEGAS's simulated mood, from plain rules and not a feeling: `mood` is one of `calm`, `happy`,
`worried`, `missing`; `valence` -1 (sad) .. 1 (glad), `arousal` 0 (calm) .. 1 (urgent); `reason` (≤ 120) says which rule. The
brain sends it when the mood or its reason changes; screens tint the Idle orb and set its rhythm from it. With `MOOD=off` the
brain sends one `calm` with reason `MOOD=off` on connect and nothing after.

`announce` (M4, not retained) is something the brain says on its own: a reminder, the morning briefing, "Focus done". Every
open screen adds it to the chat and reads it aloud. Answers to a command still come as `command_result`, read only by the
screen that sent the command.

`command_result` (contract v4, M6): `result` up to 2000 characters. Optional `speak` (≤ 300) is read aloud instead of `result`
(a research summary without its citations). Optional `sources` (≤ 8, `{ n, title, url }`, `url` https only) are the pages the
answer cites as `[n]`; the chat shows them as links that open in a new tab. Optional `local_ai: true` (v10, M15): the answer
was written by the AI on the owner's PC (Ollama), not a cloud provider; the header shows a `LOCAL AI` chip until the next answer
without it.

`show` (v33, brief 0050) is for an answer the PC shows while it reads it, and only for a public question: 1 to 4 parts
`{ n, say }`. Each `n` is in `sources` and in one part only; `speak` must be there and be exactly the `say`s joined with a
space (so ≤ 300 in all), or the whole message is invalid. A source's `image` is `/show/<code>` on the Pi, never an address
outside; the Pi forgets it after 10 minutes.

```json
{ "v": 1, "type": "command_result", "id": "VOICE-0a1b2c3d4e", "result": "SCD40 đo CO₂ thật [1]. MH-Z19B rẻ hơn [2].", "speak": "SCD40 đo CO₂ thật. MH-Z19B rẻ hơn.", "sources": [{ "n": 1, "title": "SCD40", "url": "https://example.net/scd40", "image": "/show/Zk3v0c9QeT1a" }, { "n": 2, "title": "MH-Z19B", "url": "https://example.org/mhz19b" }], "show": [{ "n": 1, "say": "SCD40 đo CO₂ thật." }, { "n": 2, "say": "MH-Z19B rẻ hơn." }] }
```

`llm_usage` (retained, published by the brain when it connects and after every LLM call) is today's total from its cost
ledger; `day` is the brain's local day. The Idle screen shows it as "AI budget · today" (used, left, calls); a `day` that
is not today counts as nothing spent yet.

`vega/system/command` (published by the dashboard's command bar when connected):
`{ "v": 1, "id": "UI-m3k2x9-0", "text": "turn off the light", "ts": "2026-11-18T09:30:00Z" }`. Not retained. The brain
ignores a retained command, or one whose `ts` is more than 30 s away from its clock (see `docs/security.md`).

The voice agent (`pc-agent`, M5.2) sends what it heard the same way, with `"via": "voice"` and an id `VOICE-…`. The brain
treats it like a typed command. Screens subscribe to this topic only for those: they show the question and the answer in
the chat but do not read it aloud, because the agent reads it on its own speaker.

`speaker` (optional, v12, M12) ∈ `owner | unknown`: the agent's check of the voice against the enrolled owner. Present only
when a voiceprint is enrolled. The brain enforces it: an `unknown` voice may only read sensors and the weather (and ask the
time); no device, scene, confirmation, reminder, memory or private data (`docs/security.md`, section 8).

**Sound events (M13).** The brain publishes `vega/system/ear` (retained): `events: true` while `vega/system/presence` is
`away`, `false` at `home`, and on the owner's "bật / tắt nghe âm thanh" until the next home/away change. The agent listens
only while it is true, and sends `vega/system/sound` when a sound lasts long enough (several windows in a row). The brain
shows the `alert` scene (`title: "sound event"`, `ttl` 600, read aloud), pushes it to the phone (smoke alarm and glass
breaking even when the owner is home) and logs it.

`vega/system/pi`: `{ "v": 1, "cpu_pct": 23, "temp_c": 52, "mem_pct": 41, "uptime_s": 518400 }` (all optional).
`vega/system/net`: `{ "v": 1, "latency_ms": 38 }`.

### What the Idle screen shows, and where it comes from

| Idle / header / callout | Source |
|---|---|
| Room name, temperature, humidity, CO₂, sparkline | `state` of the primary room (+ `meta.room_name`); sparkline = last 24 CO₂ readings (seeded by `co2_series`) |
| Presence | `state.presence` of the primary room |
| Device mesh x/y, kinds | `availability` + `meta.kind` of every device |
| CI/CD | latest `ci` event |
| Up next | latest `next_event` (the next calendar event or class, whichever is sooner) |
| `PI · 52°C`, `CORE TEMP` | `vega/system/pi.temp_c` |
| `LATENCY` | `vega/system/net.latency_ms` |

Anything not received yet shows the template's sample value with a `sample data` tag.

## The scene protocol: `vega/ui/scene`

The brain is the only one that decides what the screens show. Every display (the Pi kiosk, tabs on the PC) renders the
same scene.

```json
{
  "v": 1,
  "scene": "research",
  "level": "normal",
  "status": "Researching · step 4/5",
  "ttl": 600,
  "ts": "2026-11-18T09:30:00Z",
  "id": "research-0207",
  "data": { "title": "Research: standing desk height", "step": { "current": 4, "total": 5, "label": "comparing sources" } }
}
```

| Field | Meaning |
|---|---|
| `scene` | one of `idle listen think research locate vision briefing focus alert success sleep media` |
| `level` | `normal` \| `medium` \| `high`. On `alert` (v30): how urgent, for your information (blue), needs a look (amber, also when missing) or urgent (red, the only one with a sound). On the other scenes a priority colour; ignored by `success` |
| `status` | text for the header status line (default: the template's text for the scene) |
| `orb` | reserved; accepted, the orb currently follows `scene` |
| `ttl` | seconds the scene stays up; then the display returns to `idle`. Counted from `ts` (so a retained copy delivered late is not shown again after it expired), or from arrival if `ts` is missing. No `ttl`: stays until replaced |
| `id` | optional label for logs |
| `data` | scene data, see below. **Every field is optional**; a missing field shows the template's own text |

Rules a display follows (`dashboard/src/scene`):

1. Valid payload → fill `data` into the template, switch scene (the template's own animations: `countUp`, `scramble`, `typeText`, `zap`, `revealPanels`), apply `level`.
2. Invalid payload (bad JSON, wrong schema) → ignored, one `console.warn` per run of invalid messages, nothing else happens.
3. Identical message delivered again (retained message after a reconnect) → ignored; an expired one → ignored.
4. `ttl` runs out → `idle` (unless the viewer already moved elsewhere by hand).
5. The dock, number keys and `#hash` keep working for manual viewing.
6. Text from the network is only ever inserted as text, never as HTML.

### `data` per scene

| Scene | Fields |
|---|---|
| `idle` | `caption` |
| `listen` | `transcript`, `hint` |
| `think` | `chips[{label, state: done\|run\|wait}]` (1–6), `plan` |
| `research` | `title`, `step{current,total,label}`, `stat{sources,text,ref,progress 0..1}`, `chart{title,values[],thresholdPpm,maxPpm,summary,footnote}`, `steps[{label,state}]`, `source{title,caption}`, `compare{title,columns[],rows[{label,cells[{text,tone: ok\|warn\|plain}]}]}`, `note{text,refs}`, `log[{tag,msg}]` |
| `locate` | `title`, `status`, `target{name,distanceKm,detail,coord}`, `route{title,steps[]}` |
| `vision` | `camera`, and from M7 (v6): `frame` (only the path `/vision/frame/<id>`: the photo just taken, served from the brain's memory for 2 minutes), `summary` (≤ 300), `objects[{label ≤ 40, box [x,y,w,h] as fractions 0..1, conf 0..1}]` (≤ 20), `status` ∈ `ok \| unplugged \| offline \| off`; from M7.1 (v7): `mode` ∈ `photo \| live` (`live`: the screen shows vega-vision's live video from `/vision/live` and its YOLO boxes from `/vision/live/objects`, not over MQTT). Without `frame`, `status` and `mode` the screen shows the template's painted desk |
| `briefing` | `kicker`, `title`, `summary`, `agenda[{time,title,hot}]`, `inbox[{from,subject}]`, `room`, `builds{passing,failing,repo}` |
| `focus` | `kicker`, `minutes` (1–180), `hint` |
| `alert` | `title`, `ref`, `error`, `note`, `confirm` (boolean: the brain waits for the owner, the card shows Confirm / Cancel, which send `yes` / `no`), `explain` (boolean: the card shows Explain, which sends "sao fail"), `url` (https only: the card shows Open, which opens it in a new tab), `snooze` (boolean: a reminder; the card shows Snooze 10 min, which sends `snooze`) |
| `success` | `title`, `ref`, `checks[]` |
| `sleep` | `title`, `lightsOffSeconds`, `alarm`, `dnd` |
| `media` | v16: `video` (a YouTube video id, `^[\w-]{11}$`, never an address), `title` (≤ 120). The screen plays it from `youtube-nocookie.com/embed/<id>` in a dock that stays up while other scenes come and go; a `media` scene without `video` stops it on every screen. Only a screen opened with `?player` (the Pi kiosk) plays by itself, the others show a play button |

One example per scene lives in `tools/sim/examples/*.json` (validated by tests). Send one with
`npm run scene -- research tools/sim/examples/research.json`.

The map (`locate`) and the datasheet drawing (`research` → source) are still the template's simulated pictures (M8).
The camera feed (`vision`) shows a real photo when the scene carries `frame` (M7); the painted desk otherwise.

## Bộ não (M1): bộ não dùng hợp đồng này thế nào

`brain/` chỉ parse và tạo payload bằng `packages/contract`. Mọi thứ nó gửi đều được kiểm schema trước khi publish.

| Bộ não nghe | Bộ não gửi |
|---|---|
| `vega/+/+/meta`, `vega/+/+/state`, `vega/+/+/availability` (dựng sổ thiết bị) | `vega/<room>/<id>/set` (relay; tưới cây, mở cửa sau khi xác nhận, đăng ký vân tay: v13) |
| `vega/+/+/event` (v13: cửa mở bằng vân tay, khóa tạm, bình nước cạn → đọc to, cảnh `alert`, điện thoại khi vắng nhà) | |
| `vega/+/+/diag` (v21: firmware, sóng Wi-Fi, thời gian chạy của board ESP → bảng Board ESP trên trang quản trị) | |
| `vega/system/command` (lệnh của chủ nhân) | `vega/ui/scene` (retained): cảnh `think` cho từng bước, rồi câu trả lời |
| | `vega/system/events/command_result` (retained): câu trả lời đầy đủ, cùng `id` với lệnh |
| | `vega/system/events/llm_usage` (retained): tổng chi phí AI hôm nay, sau mỗi lượt gọi |
| `vega/system/pi` (cho `/status`) | `vega/system/events/ci` (retained, M3): trạng thái CI thật từ GitHub, mỗi 60 giây |
| | `vega/system/pi` (retained, khi `PI_STATS=1`): nhiệt độ, CPU, RAM, uptime của Pi, mỗi 30 giây |
| | `vega/system/events/next_event` (retained, M4): lịch Google sắp tới, thay số giả của sim |
| | `vega/system/events/announce` (M4): lời nhắc, Briefing, "Focus done"; pc-agent hiện các lời nhắc thành thông báo Windows |
| | `vega/system/events/mood` (retained, M26): cảm xúc mô phỏng của VEGAS, màn hình đổi màu và nhịp quả cầu Idle |
| `vega/system/sound` (M13): sự kiện âm thanh agent nghe được → cảnh `alert`, điện thoại, log | `vega/system/ear` (retained, M13): bật hay tắt nghe sự kiện âm thanh |
| `vega/system/pc_open/result`, `vega/system/pc_query/result`, `vega/system/pc_close/result`, `vega/system/pc_volume/result` (v17, v23, v24): pc-agent trả lời, khớp theo `id` | `vega/system/pc_open`, `vega/system/pc_query`, `vega/system/pc_close`, `vega/system/pc_volume` (v16, v23, v24): mở app hay trang, hỏi ổ cứng, app, cửa sổ, màn hình, tình trạng máy, thư mục nặng; đóng app (sau Confirm), âm lượng |
| `vega/system/pc_state` (retained, v24): pc-agent có chạy không, phiên bản, contract, host; v31: đang có game, Ollama đang tự cập nhật | |

Một lệnh đi qua màn hình như sau:

1. `think` (`ttl` 30 s) với các chip lấy từ việc đang chạy: `Parse intent`, rồi `Local match` hoặc `LLM <model>`, rồi mỗi tool
   một chip (`get_sensor temp bedroom`, `set_device livingroom/light`…). Vượt trần chi phí ngày thì có chip `BUDGET` (một lần mỗi ngày).
2. Câu trả lời hiện ở `idle.caption` (≤ 80 ký tự, câu đầy đủ ở `command_result`). Riêng cảnh `sleep`/`focus` thì chính cảnh đó
   là câu trả lời, và hành động cần xác nhận thì hiện cảnh `alert` "confirm action" có `confirm: true` (`ttl` 30 s): chủ nhân bấm
   Confirm hoặc gõ `yes`.
3. Dashboard ghép `command_result` với lệnh nó vừa gửi (cùng `id`) để hiện câu trả lời đầy đủ trong khung trò chuyện và đọc to;
   kết quả của lệnh gửi từ màn khác thì không đọc.

Không có template mới: bộ não chỉ dùng các trường đã có ở trên.

## Versioning

A breaking change bumps `PAYLOAD_VERSION` and the revision of this document. Displays ignore messages whose `v`
they do not know.
