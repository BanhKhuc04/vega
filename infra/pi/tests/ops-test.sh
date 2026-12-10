#!/usr/bin/env bash
# ops.sh without a Pi (CI, brief 0034 T6): docker compose and mosquitto_pub are fakes on PATH; each case is one message.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/bin" "$W/state"

cat >"$W/bin/docker-compose-fake" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$FAKE/restarts"
[ ! -f "$FAKE/fail" ]
EOF
# the MQTT password: in the options file mosquitto reads from $XDG_CONFIG_HOME, never on a command line (ps)
cat >"$W/bin/mosquitto_pub" <<'EOF'
#!/usr/bin/env bash
case " $* " in *s3cret-ops*) echo "$0 $*" >>"$FAKE/leak" ;; esac
grep -qx -- '-P s3cret-ops' "$XDG_CONFIG_HOME/mosquitto_pub" || echo "$0: no options file" >>"$FAKE/leak"
while [ $# -gt 0 ]; do [ "$1" = -m ] && echo "$2" >>"$FAKE/answers"; shift; done
EOF
chmod +x "$W/bin/"*

NOW=$(date -d '2026-12-08T10:00:00Z' +%s)
send() {
  FAKE="$W" PATH="$W/bin:$PATH" OPS_TEST=1 NOW="$NOW" STATE_DIR="$W/state" MQTT_OPS_PASS=s3cret-ops ENV_FILE=/dev/null \
    bash "$ROOT/infra/pi/ops.sh" --handle "$1" 2>/dev/null
}
order() { printf '{"v":1,"ts":"%s","id":"%s","action":"restart","service":"%s"}' "${3:-2026-12-08T09:59:58.000Z}" "$1" "$2"; }
count() { [ -f "$W/$1" ] && wc -l <"$W/$1" | tr -d ' ' || echo 0; }
last() { tail -n1 "$W/answers"; }
fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# a good order: restarted, answered ok
send "$(order a1 vega-vision)"
[ "$(cat "$W/restarts")" = "restart vega-vision" ] || fail "did not restart vega-vision"
last | grep -q '"id":"a1","ok":true' || fail "no ok answer: $(last)"

# the same container again within 60 s: refused
send "$(order a2 vega-vision)"
[ "$(count restarts)" = 1 ] || fail "restarted twice within 60 s"
last | grep -q '"id":"a2","ok":false,"error":"too_soon"' || fail "too_soon not answered"

# a name not in the list, even one that looks harmless: refused, never run
send "$(order a3 vega-db)"
last | grep -q '"error":"unknown_service"' || fail "unknown name not refused"
[ "$(count restarts)" = 1 ] || fail "ran an unknown name"

# an old order (a replay): refused
send "$(order a4 vega-ui 2026-12-08T09:58:00Z)"
last | grep -q '"id":"a4","ok":false,"error":"stale"' || fail "stale order not refused"

# anything not exactly a restart order: dropped without an answer
answers=$(count answers)
# shellcheck disable=SC2016 # the literal $(id) is the point: an injection attempt that must be dropped
for bad in 'not json' '{"v":1,"ts":"2026-12-08T09:59:59Z","id":"x","action":"restart","service":"vega-ui; reboot"}' \
  '{"v":1,"ts":"2026-12-08T09:59:59Z","id":"x","action":"stop","service":"vega-ui"}' \
  '{"v":1,"ts":"2026-12-08T09:59:59Z","id":"x$(id)","action":"restart","service":"vega-ui"}' \
  '{"v":1,"ts":"2026-12-08T09:59:59Z","id":"x","action":"restart","service":"vega-ui","extra":1}'; do
  send "$bad"
done
[ "$(count answers)" = "$answers" ] || fail "answered a malformed message"
[ "$(count restarts)" = 1 ] || fail "ran a malformed message"

# a restart that fails: answered failed
touch "$W/fail"
send "$(order a5 mosquitto)"
last | grep -q '"id":"a5","ok":false,"error":"failed"' || fail "failure not answered"

if [ -s "$W/leak" ]; then fail "the MQTT password on a command line, or no options file: $(cat "$W/leak")"; fi
echo "ops.sh: all cases passed"
