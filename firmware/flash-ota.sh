#!/usr/bin/env bash
# M23 (brief 0026): flash the plant waterer, the door lock or the air conditioner bridge (brief 0032) over Wi-Fi from the PC, once the board runs a firmware with
# OTA_PASS set (the first time is over USB). Builds with your include/secrets.h: Wi-Fi and passwords are compiled in, so a
# .bin built by CI (example secrets) must never be flashed. The board refuses a wrong password, and does not answer while
# it is watering or the door is open (espota then times out: try again a minute later).
#   firmware/flash-ota.sh plant|door|ir [host]   host defaults to vega-<device id>.local; OTA_PASS=... overrides secrets.h
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

env="${1:-}"
case "$env" in plant | door | ir) ;; *) echo "usage: $0 plant|door|ir [host]" >&2; exit 2 ;; esac
id="$env"
[ "$env" = ir ] && id=ac # the board's hostname is vega-<device id>, and the bridge is the device bedroom/ac
host="${2:-vega-$id.local}"
[ -f include/secrets.h ] || { echo "include/secrets.h missing: copy include/secrets.example.h and fill it in" >&2; exit 1; }
pass="${OTA_PASS:-$(sed -n 's/^#define OTA_PASS "\(.*\)".*/\1/p' include/secrets.h)}"
[ -n "$pass" ] || { echo "OTA_PASS is empty in include/secrets.h: set one, then flash once over USB (pio run -e $env -t upload)" >&2; exit 1; }

pio run -e "$env"
espota="$(find "${PLATFORMIO_CORE_DIR:-$HOME/.platformio}/packages/framework-arduinoespressif32" -name espota.py 2>/dev/null | head -n1)"
[ -n "$espota" ] || { echo "espota.py not found: run 'pio run -e $env' once to download the ESP32 framework" >&2; exit 1; }
echo "flashing $env to $host:3232"
# shortcut: espota takes the password as an argument, so it shows in this PC's process list for a few seconds
"${PYTHON:-python3}" "$espota" -i "$host" -p 3232 -a "$pass" -f ".pio/build/$env/firmware.bin" -r
