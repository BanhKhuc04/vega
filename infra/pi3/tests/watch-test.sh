#!/usr/bin/env bash
# vega-watch.sh without a Pi (CI, brief 0014 DoD): mosquitto_sub, mosquitto_pub, tailscale and curl (Telegram) are fakes on PATH.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/bin" "$W/state" "$W/tmp"

cat >"$W/bin/mosquitto_sub" <<'EOF'
#!/usr/bin/env bash
# the MQTT password: in the options file mosquitto reads from $XDG_CONFIG_HOME, never on the command line (ps)
case " $* " in *s3cret-mqtt*) echo "$0 $*" >>"$FAKE/leak" ;; esac
grep -qx -- '-P s3cret-mqtt' "$XDG_CONFIG_HOME/$(basename "$0")" || echo "$0: no options file" >>"$FAKE/leak"
[ -f "$FAKE/hang" ] && exec sleep 30
[ -f "$FAKE/health" ] && cat "$FAKE/health" || exit 27
EOF
cat >"$W/bin/mosquitto_pub" <<'EOF'
#!/usr/bin/env bash
# the MQTT password: in the options file mosquitto reads from $XDG_CONFIG_HOME, never on the command line (ps)
case " $* " in *s3cret-mqtt*) echo "$0 $*" >>"$FAKE/leak" ;; esac
grep -qx -- '-P s3cret-mqtt' "$XDG_CONFIG_HOME/$(basename "$0")" || echo "$0: no options file" >>"$FAKE/leak"
[ -f "$FAKE/hang" ] && exec sleep 30
while [ $# -gt 0 ]; do [ "$1" = -m ] && echo "$2" >>"$FAKE/beats"; shift; done
EOF
cat >"$W/bin/tailscale" <<'EOF'
#!/usr/bin/env bash
[ -f "$FAKE/ping-ok" ]
EOF
cat >"$W/bin/curl" <<'EOF'
#!/usr/bin/env bash
cat >>"$FAKE/stdin" # the -K - config: the URL with the token
[ -f "$FAKE/tg-down" ] && exit 7
line=""
while [ $# -gt 0 ]; do
  case "$1" in -d | --data-urlencode) line="$line $2" ;; esac
  shift
done
printf '%s\n' "${line//$'\n'/ | }" >>"$FAKE/pushes"
EOF
cat >"$W/bin/vcgencmd" <<'EOF'
#!/usr/bin/env bash
echo "throttled=0x50000"
EOF
chmod +x "$W/bin/"*
echo 42937 >"$W/thermal"
printf 'MemTotal:         926000 kB\nMemFree:          400000 kB\nMemAvailable:     640000 kB\n' >"$W/meminfo"

T0=$(date -d '2026-11-22T10:00:00Z' +%s)
now=$T0
report() { printf '{"v":1,"ts":"%s","services":[]}' "$(date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ)" >"$W/health"; }
run() {
  FAKE="$W" TMPDIR="$W/tmp" PATH="$W/bin:$PATH" PI4_HOST=vega MQTT_PASS=s3cret-mqtt TELEGRAM_BOT_TOKEN=123:tok_test TELEGRAM_CHAT_ID=4242 STATE_DIR="$W/state" NOW="$now" MQTT_TIMEOUT_S=3 THERMAL_FILE="$W/thermal" MEMINFO_FILE="$W/meminfo" \
    bash "$ROOT/infra/pi3/vega-watch.sh" >/dev/null 2>&1
  now=$((now + 60))
}
pushes() { [ -f "$W/pushes" ] && wc -l <"$W/pushes" | tr -d ' ' || echo 0; }
fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# fresh report: no push, one heartbeat with this minute's time
report "$now"
run
[ "$(pushes)" = 0 ] || fail "pushed while the Pi 4 is fine"
grep -q '"ts":"2026-11-22T10:00:00Z"' "$W/beats" || fail "no heartbeat"
# this Pi's own health (v20): 0x50000 = 327680, 42.937 °C, (926000 - 640000) / 926000 = 30 %
grep -q '"throttled":327680,"temp_c":42.9,"mem_pct":30}' "$W/beats" || fail "no own health in the heartbeat: $(head -n1 "$W/beats")"

# report stops: 1-2 misses then back = nothing; a report 2 minutes old is still fine
run
run
report "$now"
run
[ "$(pushes)" = 0 ] || fail "pushed after only 2 misses"

# 3 misses in a row, Pi 4 not answering: exactly one message with sound, to the owner's chat, saying it does not answer
for _ in 1 2 3 4 5 6; do run; done
[ "$(pushes)" = 1 ] || fail "expected one push for the outage, got $(pushes)"
grep -q 'disable_notification=false' "$W/pushes" || fail "outage is silent"
grep -q 'chat_id=4242' "$W/pushes" || fail "not sent to the owner's chat"
grep -q 'url = "https://api.telegram.org/bot123:tok_test/sendMessage"' "$W/stdin" || fail "wrong Telegram URL"
grep -q 'không trả lời' "$W/pushes" || fail "wrong cause"

# back: exactly one more push
report "$now"
run
run
[ "$(pushes)" = 2 ] || fail "expected one 'back' push, got $(($(pushes) - 1))"
tail -n1 "$W/pushes" | grep -q 'trở lại' || fail "no 'back' message"
tail -n1 "$W/pushes" | grep -q 'disable_notification=true' || fail "'back' message rings"

# flapping (down 3+ min, up 1 min, as an undervolted Pi does): no new push until it has been back 15 min
before=$(pushes)
for _ in 1 2 3; do
  rm -f "$W/health"
  for _ in 1 2 3; do run; done
  report "$now"
  run
done
[ "$(pushes)" = "$before" ] || fail "a flapping Pi 4 pushed $(($(pushes) - before)) more times within 15 min of 'back'"
# down for good: once 15 min have passed since 'back', the outage is pushed (and then its 'back' too)
rm -f "$W/health"
for _ in 1 2 3 4 5 6 7 8 9 10; do run; done
[ "$(pushes)" = $((before + 1)) ] || fail "a Pi 4 still down 15 min after 'back': expected one push, got $(($(pushes) - before))"
report "$now"
run
[ "$(pushes)" = $((before + 2)) ] || fail "no 'back' after the late outage push"
now=$((now + 15 * 60))

# MQTT stops but the Pi answers ping: the other cause; the broker being gone entirely counts as a miss too
rm -f "$W/health"
touch "$W/ping-ok"
for _ in 1 2 3; do run; done
tail -n1 "$W/pushes" | grep -q 'còn trả lời mạng' || fail "wrong cause when the Pi answers ping"

# Telegram unreachable while the Pi 4 comes back: the 'back' push is retried next minute
report "$now"
touch "$W/tg-down"
run
rm -f "$W/tg-down"
before=$(pushes)
report "$now"
run
[ "$(pushes)" = $((before + 1)) ] || fail "'back' push not retried after Telegram was down"

# Pi 4 powered off: MQTT hangs instead of failing; each run must still end quickly and count a miss
touch "$W/hang"
before=$(cat "$W/state/fails")
start=$(date +%s)
run
[ $(($(date +%s) - start)) -lt 15 ] || fail "a hanging MQTT call held the run"
[ "$(cat "$W/state/fails")" = $((before + 1)) ] || fail "a hanging MQTT call did not count as a miss"
rm -f "$W/hang"

# the brain crash-loops (a corrupt brain.db) while health.sh keeps reporting fresh: the brain cannot alert, so this does
brain() { printf '{"v":1,"ts":"%s","services":[{"name":"vega-brain","state":"%s","health":"%s","restarts":%d},{"name":"mosquitto","state":"running","health":"none","restarts":0}]}' "$(date -u -d "@$now" +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2" "$3" >"$W/health"; }
before=$(pushes)
brain running none 0
run
brain restarting none 3 # one bad minute (a restart, a redeploy) is not an outage
run
brain running none 3
run
[ "$(pushes)" = "$before" ] || fail "pushed for one bad minute of the brain"
for i in 2 3 4 5 6 7 8 9 10; do
  brain restarting none $((i * 3))
  run
done
[ "$(pushes)" = $((before + 1)) ] || fail "vega-brain restarting for 9 minutes: expected one push, got $(($(pushes) - before))"
tail -n1 "$W/pushes" | grep -q 'bộ não không chạy' || fail "wrong brain message: $(tail -n1 "$W/pushes")"
tail -n1 "$W/pushes" | grep -q 'disable_notification=false' || fail "brain down is silent"
# up again but between restarts ("running" with a higher count) is still a crash loop: no 'back'
brain running none 33
run
[ "$(pushes)" = $((before + 1)) ] || fail "'back' while the brain was still restarting"
brain running none 33
run
[ "$(pushes)" = $((before + 2)) ] || fail "no 'back' push when the brain runs again"
tail -n1 "$W/pushes" | grep -q 'bộ não chạy lại' || fail "no 'brain back' message"
tail -n1 "$W/pushes" | grep -q 'disable_notification=true' || fail "'brain back' rings"
# unhealthy counts too; a redeploy (a new container, restarts back to 0) does not
before=$(pushes)
brain running none 0
run
[ "$(pushes)" = "$before" ] || fail "a redeploy (restarts back to 0) counted as a restart"
brain running unhealthy 0
run
run
[ "$(pushes)" = $((before + 1)) ] || fail "an unhealthy brain for 2 minutes: no push"

# the token never ends up in a message nor on curl's command line (only in its stdin config)
if grep -q tok_test "$W/pushes"; then fail "token on the command line or in a message"; fi

[ ! -f "$W/leak" ] || fail "MQTT password: $(cat "$W/leak")"
[ -z "$(ls -A "$W/tmp")" ] || fail "the options file was left behind: $(ls -A "$W/tmp")"

echo "vega-watch: ok"
