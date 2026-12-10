#!/usr/bin/env bash
# vega-ble.sh without a Pi or a phone (CI, brief 0024 B2): l2ping and mosquitto_pub are fakes on PATH.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/bin" "$W/state" "$W/tmp"

cat >"$W/bin/l2ping" <<'EOF'
#!/usr/bin/env bash
[ -f "$FAKE/home" ]
EOF
cat >"$W/bin/mosquitto_pub" <<'EOF'
#!/usr/bin/env bash
# the MQTT password: in the options file mosquitto reads from $XDG_CONFIG_HOME, never on the command line (ps)
case " $* " in *s3cret-mqtt*) echo "$0 $*" >>"$FAKE/leak" ;; esac
grep -qx -- '-P s3cret-mqtt' "$XDG_CONFIG_HOME/$(basename "$0")" || echo "$0: no options file" >>"$FAKE/leak"
[ -f "$FAKE/mqtt-down" ] && exit 5
args="$*"
while [ $# -gt 0 ]; do [ "$1" = -t ] && t="$2"; [ "$1" = -m ] && m="$2"; shift; done
case " $args " in *" -r "*) ;; *) t="NOT-RETAINED:$t" ;; esac
echo "$t $m" >>"$FAKE/pubs"
EOF
chmod +x "$W/bin/"*

now=$(date -d '2026-12-01T08:00:00Z' +%s)
run() {
  FAKE="$W" TMPDIR="$W/tmp" PATH="$W/bin:$PATH" PI4_HOST=vega MQTT_PASS=s3cret-mqtt BLE_ADDR=A1:B2:C3:D4:E5:F6 STATE_DIR="$W/state" NOW="$now" \
    bash "$ROOT/infra/pi3/vega-ble.sh" >/dev/null 2>&1
  now=$((now + 30))
}
last() { grep '^vega/home/ble/state ' "$W/pubs" | tail -n1; }
fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# just booted, phone not here: away from the first scan, never a "true" first
run
last | grep -q '"presence":false' || fail "away phone reported home after boot"
grep -q '^vega/home/ble/meta {"v":1,"kind":"pi"' "$W/pubs" || fail "no meta"
last | grep -q '{"v":1,"ts":"2026-12-01T08:00:00Z","presence":false}' || fail "wrong state payload: $(last)"

# phone answers: home at once
touch "$W/home"
run
last | grep -q '"presence":true' || fail "answering phone not home"

# 1-2 missed scans keep it home, the 3rd says away
rm -f "$W/home"
run
run
last | grep -q '"presence":true' || fail "away after only 2 misses"
run
last | grep -q '"presence":false' || fail "still home after 3 misses"

# broker down: no crash, misses still counted, and it publishes again once back
touch "$W/home" "$W/mqtt-down"
run
[ "$(cat "$W/state/misses")" = 0 ] || fail "scan not counted while MQTT was down"
rm -f "$W/mqtt-down"
run
last | grep -q '"presence":true' || fail "nothing published after MQTT came back"

# everything retained, and the password never in a message
if grep -q NOT-RETAINED "$W/pubs"; then fail "a message without -r"; fi
if grep -q s3cret-mqtt "$W/pubs"; then fail "password in a message"; fi

[ ! -f "$W/leak" ] || fail "MQTT password: $(cat "$W/leak")"
[ -z "$(ls -A "$W/tmp")" ] || fail "the options file was left behind: $(ls -A "$W/tmp")"

echo "vega-ble: ok"
