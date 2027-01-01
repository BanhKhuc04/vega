/**
 * Revision of the contract as a whole (docs/contract.md). v2 = device topics + scene protocol; v3 = `meta.aliases` /
 * `meta.risk` (M1 brain); v4 = `command_result` up to 2000 characters with `speak` and `sources` (M6 research);
 * v5 = `command.via` and `core/state.mic` (M5.2 voice agent); v6 = `camera/state` and the photo in the `vision` scene (M7);
 * v7 = `vision.mode` (M7.1 live video); v8 = `system/health`, `system/backup`, `system/presence`, OwnTracks locations and a
 * real position in the `locate` scene (M8); v9 = `system/watch`, the Pi 3 watchdog's heartbeat (M10); v10 =
 * `command_result.local_ai` (M15 AI on the PC); v11 = `system/pc_power`,
 * lock / sleep / shut down the PC through pc-agent (M14); v12 = `command.speaker`,
 * `system/sound`, `system/ear` and `core/state.events` (M12, M13 voice agent); v13 = kind `esp32`,
 * the plant waterer's and door lock's state fields, their `set` payloads and the device `event` topic (brief 0025);
 * v14 = the plant waterer's `hold_h`: no automatic watering for that many hours (M20, rain is coming);
 * v15 = the `mood` event: VEGAS's simulated mood, retained (M26); v16 = `system/pc_open` (open an app or page on the PC,
 * media keys) and the `media` scene (a YouTube video on the screen), brief 0031; v17 = `pc_open.id` and
 * `system/pc_open/result`: pc-agent says whether it opened it; v18 = the infrared air conditioner (brief 0032): state
 * `power`, `mode`, `target_c`, `fan_speed`, meta `oneway`, `ac_protocol`, `acSet`, events `learned` and `learn_failed`; v19 = `system/ops`, `system/ops/result`, `system/ops/state`: restart a container from
 * the admin page through infra/pi/ops.sh (brief 0034); v20 = `system/watch` gains `throttled`, `temp_c`, `mem_pct`: the
 * Pi 3's own health (brief 0035); v21 = the device `diag` topic: an ESP board's firmware, Wi-Fi signal and uptime
 * (brief 0036); v22 = a device `event`'s `finger` may be any sensor slot 0…65535, so an unlock by a finger VEGAS did
 * not enrol is kept, not dropped (finding 43); v23 = `system/pc_query` and `system/pc_query/result` (disks, apps, the
 * window in front, its text read on the PC, load) and `pc_open.start`: any installed program by its Start Menu name; v24 =
 * `system/pc_state` (retained, pc-agent's version and Last Will), `pc_query` `space` (heaviest folders), `system/pc_close` and
 * `system/pc_volume` with their `/result` topics (brief 0041); v25 = `system/pc_summary` (retained, the brain's short word on
 * the PC for the screens, brief 0043); v26 = `pc_query` `look` (the window in front: OCR lines with their boxes, the mouse, a
 * picture for the PC's own model) and `system/pc_draw` (shapes drawn over that window), brief 0046; v27 = the `health` event (retained): the Pi's open health problems, for the
 * mini screen's red chip (stability review P0 #3); v28 = `pc_open` `file` (a document of the owner's folders on the PC, by its
 * name) and its error `not_found`; v29 = `system/health` services gain `version` and `started`, for the list of every part of
 * VEGAS (`parts` in `GET /api/system`); v30 = `level` of an `alert` scene is how urgent it is, and `announce` may carry it;
 * v31 = `system/pc_state` may carry `game: true` while the owner plays on the PC and `ollamaUpdating: true` while Ollama's own
 * installer runs, and `pc_open/result` its error `updating`; v32 = `pc_query` `look` gains `under`: what the mouse points at,
 * as Windows names it, and private windows, banks and password boxes are `denied` (brief 0051); v33 = `command_result.show`
 * (an answer in parts, each with its source's card), `sources[].image` (served by the Pi at `/show/`), `pc_open` `url` with
 * `after` (open it once that answer is read) and the `pc_open/result` error `stopped` (brief 0050); v34 = `system/pc_panel` (panels shown over
 * the programs on the PC) and the `pc_draw` shapes `spot` and `text` (brief 0053);
 * v35 = `pc_open` `key` `stop`: the music on the PC stops, whoever started it; v36 = `system/command` `follow` (a sentence
 * without the wake word) and `command_result` `ignored` (it was said to someone else: nothing is read or shown), and `system/command`
 * `replaces` (the owner went on before the answer: the command before is dropped);
 * v37 = the `weather` event: the weather outside, for the mini screen's idle faces; v38 = `system/pc_panel` gains the panels
 * `week`, `due`, `spend`, `rows` and `fact`.
 */
export const CONTRACT_VERSION = 38;
/** Value of the `"v"` field every JSON payload carries. Messages with another value are ignored. */
export const PAYLOAD_VERSION = 1;
