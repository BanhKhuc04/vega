#!/usr/bin/env bash
# vega-watch.sh and vega-ble.sh against a real mosquitto broker that requires a password (CI): proves the real
# mosquitto_sub / mosquitto_pub take the password from their options file ($XDG_CONFIG_HOME), since no -P is on the command
# line any more. The other Pi 3 tests use fakes. Needs mosquitto and mosquitto-clients; skipped without them.
set -euo pipefail

for c in mosquitto mosquitto_passwd mosquitto_pub mosquitto_sub; do
  command -v "$c" >/dev/null || { echo "mqtt-real: SKIP ($c not installed)"; exit 0; }
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
PORT="${PORT:-18830}"
trap 'kill "$(cat "$W/pid" 2>/dev/null)" 2>/dev/null || true; rm -rf "$W"' EXIT
mkdir -p "$W/bin" "$W/watch" "$W/ble" "$W/tmp"
fail() {
  echo "FAIL: $*" >&2
  exit 1
}

PASS_WATCH=watch-$(openssl rand -hex 12)
PASS_BLE=ble-$(openssl rand -hex 12)
PASS_HEALTH=health-$(openssl rand -hex 12)
mosquitto_passwd -b -c "$W/passwd" watch "$PASS_WATCH"
mosquitto_passwd -b "$W/passwd" ble "$PASS_BLE"
mosquitto_passwd -b "$W/passwd" health "$PASS_HEALTH"
chmod 600 "$W/passwd"
cat >"$W/mosquitto.conf" <<EOF
listener $PORT 127.0.0.1
allow_anonymous false
password_file $W/passwd
persistence false
EOF
# a copy, so a distribution's AppArmor profile for /usr/sbin/mosquitto does not forbid the temp dir
cp "$(command -v mosquitto)" "$W/mosquitto"
"$W/mosquitto" -c "$W/mosquitto.conf" >"$W/broker.log" 2>&1 &
echo $! >"$W/pid"
up=0
for _ in $(seq 50); do
  if mosquitto_pub -h 127.0.0.1 -p "$PORT" -u health -P "$PASS_HEALTH" -t ready -m x 2>/dev/null; then up=1; break; fi
  sleep 0.1
done
[ "$up" = 1 ] || fail "the broker does not take the right password on the command line: $(cat "$W/broker.log")"

# retained: the newest message on a topic, or nothing
latest() { mosquitto_sub -h 127.0.0.1 -p "$PORT" -u health -P "$PASS_HEALTH" -t "$1" -C 1 -W 2 2>/dev/null || true; }

# the broker refuses a client without the right password (so a pass below means the options file was used)
if mosquitto_pub -h 127.0.0.1 -p "$PORT" -u ble -P wrong -t probe -m x 2>/dev/null; then fail "broker took a wrong password"; fi
if mosquitto_pub -h 127.0.0.1 -p "$PORT" -u ble -t probe -m x 2>/dev/null; then fail "broker took no password"; fi

# the mechanism itself, errors shown: the password only in $XDG_CONFIG_HOME/mosquitto_pub and _sub
mkdir -m 700 "$W/opt"
printf -- '-P %s\n' "$PASS_BLE" >"$W/opt/mosquitto_pub"
XDG_CONFIG_HOME="$W/opt" mosquitto_pub -h 127.0.0.1 -p "$PORT" -u ble -r -t probe -m via-file >"$W/opt.log" 2>&1 ||
  fail "mosquitto_pub did not use its options file: $(cat "$W/opt.log") | $(mosquitto_pub --help 2>&1 | head -n1)"
[ "$(latest probe)" = via-file ] || fail "options-file publish not seen"
printf -- '-P %s\n' "$PASS_HEALTH" >"$W/opt/mosquitto_sub"
[ "$(XDG_CONFIG_HOME="$W/opt" mosquitto_sub -h 127.0.0.1 -p "$PORT" -u health -t probe -C 1 -W 2 2>&1)" = via-file ] ||
  fail "mosquitto_sub did not use its options file"

# --- vega-ble.sh: fake l2ping (the phone answers), real mosquitto_pub ---
printf '#!/usr/bin/env bash\nexit 0\n' >"$W/bin/l2ping"
chmod +x "$W/bin/l2ping"
NOW=$(date -d '2026-12-01T08:00:00Z' +%s)
PATH="$W/bin:$PATH" TMPDIR="$W/tmp" PI4_HOST=127.0.0.1 MQTT_PORT="$PORT" MQTT_PASS="$PASS_BLE" BLE_ADDR=A1:B2:C3:D4:E5:F6 STATE_DIR="$W/ble" NOW="$NOW" \
  bash "$ROOT/infra/pi3/vega-ble.sh" >"$W/ble.log" 2>&1 || fail "vega-ble.sh: $(cat "$W/ble.log")"
got="$(latest vega/home/ble/state)"
[ "$got" = '{"v":1,"ts":"2026-12-01T08:00:00Z","presence":true}' ] || fail "vega-ble.sh published nothing with the real client: '$got' $(cat "$W/ble.log")"
# a wrong password publishes nothing (the retained message keeps its time)
PATH="$W/bin:$PATH" TMPDIR="$W/tmp" PI4_HOST=127.0.0.1 MQTT_PORT="$PORT" MQTT_PASS=wrong BLE_ADDR=A1:B2:C3:D4:E5:F6 STATE_DIR="$W/ble" NOW=$((NOW + 30)) \
  bash "$ROOT/infra/pi3/vega-ble.sh" >/dev/null 2>&1 || true
[ "$(latest vega/home/ble/state)" = "$got" ] || fail "vega-ble.sh published with a wrong password"

# --- vega-watch.sh: the Pi 4's fresh health report, read and answered with the real clients ---
NOW=$(date +%s)
mosquitto_pub -h 127.0.0.1 -p "$PORT" -u health -P "$PASS_HEALTH" -r -t vega/system/health -m "{\"v\":1,\"ts\":\"$(date -u -d "@$NOW" +%Y-%m-%dT%H:%M:%SZ)\",\"services\":[]}"
printf '#!/usr/bin/env bash\nexit 1\n' >"$W/bin/curl" # Telegram must not be needed
chmod +x "$W/bin/curl"
PATH="$W/bin:$PATH" TMPDIR="$W/tmp" PI4_HOST=127.0.0.1 MQTT_PORT="$PORT" MQTT_PASS="$PASS_WATCH" TELEGRAM_BOT_TOKEN=1:x TELEGRAM_CHAT_ID=1 STATE_DIR="$W/watch" NOW="$NOW" \
  bash "$ROOT/infra/pi3/vega-watch.sh" >"$W/watch.log" 2>&1 || fail "vega-watch.sh: $(cat "$W/watch.log")"
[ "$(cat "$W/watch/fails")" = 0 ] || fail "vega-watch.sh could not read the health report with the real client: $(cat "$W/watch.log")"
latest vega/system/watch | grep -q "\"ts\":\"$(date -u -d "@$NOW" +%Y-%m-%dT%H:%M:%SZ)\"" || fail "vega-watch.sh published no heartbeat with the real client"

[ -z "$(ls -A "$W/tmp")" ] || fail "an options file was left behind"
echo "mqtt-real: ok ($(mosquitto_sub --help 2>&1 | head -n1))"
