#!/usr/bin/env bash
# Is the owner's iPhone home? (brief 0024 B1-B3) Run every 30 s by the vega-ble timer that infra/pi3/setup.sh --zigbee installs.
# Pages the phone's Bluetooth Classic address with l2ping: that address is fixed, unlike the BLE one an iPhone changes about
# every 15 minutes, and a phone paired with this Pi once answers it with the screen off. Publishes the retained
# vega/home/ble/state: presence true on the first answer, false after MISSES scans in a row without one (the brain's M16
# rule adds its 10 minutes on top). Settings come from /etc/vega-ble.env (setup.sh writes it).
set -uo pipefail

: "${PI4_HOST:?}" "${MQTT_PASS:?}" "${BLE_ADDR:?}"
MQTT_PORT="${MQTT_PORT:-1883}"
MQTT_USER="${MQTT_USER:-ble}"
STATE_DIR="${STATE_DIR:-/run/vega-ble}"
MISSES="${MISSES:-3}"
# a powered-off Pi 4 leaves the MQTT connect hanging for minutes: cap every call (as vega-watch.sh does)
MQTT_TIMEOUT_S="${MQTT_TIMEOUT_S:-10}"
NOW="${NOW:-$(date +%s)}"

mkdir -p "$STATE_DIR"
# no count yet (just booted): away until the phone answers
before="$(cat "$STATE_DIR/misses" 2>/dev/null || echo "$MISSES")"
if l2ping -c 1 -t 5 "$BLE_ADDR" >/dev/null 2>&1; then misses=0; else misses=$((before + 1)); fi
echo "$misses" >"$STATE_DIR/misses"
presence=true was=true
[ "$misses" -lt "$MISSES" ] || presence=false
[ "$before" -lt "$MISSES" ] || was=false
[ "$presence" = "$was" ] || echo "presence $presence"

# the password goes through mosquitto_pub's options file, never its command line (see vega-watch.sh)
XDG_CONFIG_HOME="$(mktemp -d)"
export XDG_CONFIG_HOME
trap 'rm -rf "$XDG_CONFIG_HOME"' EXIT
printf -- '-P %s\n' "$MQTT_PASS" >"$XDG_CONFIG_HOME/mosquitto_pub"
mqtt=(-h "$PI4_HOST" -p "$MQTT_PORT" -u "$MQTT_USER" -r)
ts="$(date -u -d "@$NOW" +%Y-%m-%dT%H:%M:%SZ)"
# every scan, so a stale ts tells the brain that this scanner is down (unknown, not away)
if timeout "$MQTT_TIMEOUT_S" mosquitto_pub "${mqtt[@]}" -t vega/home/ble/state -m "{\"v\":1,\"ts\":\"$ts\",\"presence\":$presence}" 2>/dev/null; then
  timeout "$MQTT_TIMEOUT_S" mosquitto_pub "${mqtt[@]}" -t vega/home/ble/meta -m '{"v":1,"kind":"pi","room_name":"Home","name":"iPhone (Bluetooth)"}' 2>/dev/null || true
else
  echo "could not publish to the Pi 4's MQTT: will try again in 30 s" >&2
fi
exit 0
