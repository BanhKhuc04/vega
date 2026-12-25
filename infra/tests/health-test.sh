#!/usr/bin/env bash
# infra/pi/health.sh without a Pi: docker and mosquitto_pub are fakes on PATH. The MQTT password must reach mosquitto_pub
# through its options file ($XDG_CONFIG_HOME/mosquitto_pub), never a command line (ps shows those).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/bin"

# docker: one container; `exec -T mosquitto CMD...` runs CMD here, as the container would
cat >"$W/bin/docker" <<'EOF'
#!/usr/bin/env bash
case " $* " in *s3cret*) echo "docker $*" >>"$FAKE/leak" ;; esac
case " $* " in
  *" ps -aq "*) echo cid ;;
  *" inspect "*)
    echo '{"name":"mosquitto","state":"running","health":"healthy","restarts":0,"version":"eclipse-mosquitto:2.1.4-alpine@sha256:fa12","started":"2026-12-25T05:58:34.400260176Z"}'
    echo "{\"name\":\"vega-brain\",\"state\":\"running\",\"health\":\"$(cat "$FAKE/brain" 2>/dev/null || echo healthy)\",\"restarts\":0,\"version\":\"c0cce69\"}"
    ;;
  *" exec "*)
    while [ "$1" != mosquitto ]; do shift; done
    shift
    exec "$@"
    ;;
esac
EOF
cat >"$W/bin/mosquitto_pub" <<'EOF'
#!/usr/bin/env bash
case " $* " in *s3cret*) echo "$0 $*" >>"$FAKE/leak" ;; esac
grep -qx -- '-P s3cret-health' "$XDG_CONFIG_HOME/mosquitto_pub" || echo "$0: no options file" >>"$FAKE/leak"
echo "$*" >"$FAKE/published"
EOF
# df: the disk use of / is $W/pct (brief 0042)
cat >"$W/bin/df" <<'EOF'
#!/usr/bin/env bash
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/mmcblk0p2 14000000 12600000 1400000 %s /\n' "$(cat "$FAKE/pct")"
EOF
chmod +x "$W/bin/df"
echo 50% >"$W/pct"
chmod +x "$W/bin/"*
printf 'MQTT_HEALTH_PASS=s3cret-health\n' >"$W/env"

FAKE="$W" PATH="$W/bin:$PATH" ENV_FILE="$W/env" bash "$ROOT/infra/pi/health.sh"
if [ -s "$W/leak" ]; then echo "the MQTT password on a command line, or no options file:"; cat "$W/leak"; exit 1; fi
grep -q -- '-u health -r -t vega/system/health -m {"v":1,.*"services":\[{"name":"mosquitto","state":"running"' "$W/published" || { echo "unexpected publish:"; cat "$W/published"; exit 1; }

# v29: the commit of our images as it is, only the tag's number of others: no registry, no digest
grep -q '"version":"2.1.4","started":"2026-12-25T05:58:34.400260176Z"}' "$W/published" || { echo "mosquitto's version:"; cat "$W/published"; exit 1; }
grep -q '"version":"c0cce69"}\]}' "$W/published" || { echo "the brain's version:"; cat "$W/published"; exit 1; }

# brief 0042: a full disk is warned in the journal (stderr), the publish still goes out; below the line, no warning
echo 90% >"$W/pct"
rm -f "$W/published"
FAKE="$W" PATH="$W/bin:$PATH" ENV_FILE="$W/env" bash "$ROOT/infra/pi/health.sh" 2>"$W/err"
grep -q 'warning: / is 90% full (above 85%)' "$W/err" || { echo "no disk warning at 90%:"; cat "$W/err"; exit 1; }
[ -s "$W/published" ] || { echo "a full disk stopped the health publish"; exit 1; }
echo 82% >"$W/pct"
FAKE="$W" PATH="$W/bin:$PATH" ENV_FILE="$W/env" bash "$ROOT/infra/pi/health.sh" 2>"$W/err"
[ ! -s "$W/err" ] || { echo "warned below the line:"; cat "$W/err"; exit 1; }
FAKE="$W" PATH="$W/bin:$PATH" ENV_FILE="$W/env" DISK_WARN_PCT=80 bash "$ROOT/infra/pi/health.sh" 2>"$W/err"
grep -q '82% full (above 80%)' "$W/err" || { echo "DISK_WARN_PCT ignored:"; cat "$W/err"; exit 1; }

# the brain's healthcheck asks /health (503 when MQTT is lost or the loop stalls), not a route that answers regardless:
# else the self-heal below never sees a stuck brain
grep -q "fetch('http://127.0.0.1:8091/health')" <<<"$(sed -n '/^  vega-brain:/,/^  [a-z]/p' "$ROOT/infra/pi/docker-compose.yml")" ||
  { echo "vega-brain's healthcheck does not ask /health"; exit 1; }

# stability review P1 #12: vega-brain unhealthy for 3 minutes is restarted through ops.sh (a fake here), once; healthy
# again resets the count
cat >"$W/bin/ops-fake" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$FAKE/ops"
EOF
chmod +x "$W/bin/ops-fake"
heal() { FAKE="$W" PATH="$W/bin:$PATH" ENV_FILE="$W/env" HEAL_DIR="$W/heal" OPS_SH="$W/bin/ops-fake" VEGA_DEPLOY_LOCK="$W/deploy.lock" NOW="$1" bash "$ROOT/infra/pi/health.sh" 2>/dev/null; }
T=$(date -u -d 2026-12-24T09:00:00Z +%s)
echo unhealthy >"$W/brain"
heal "$T"
heal $((T + 120))
[ ! -f "$W/ops" ] || { echo "restarted before 3 minutes:"; cat "$W/ops"; exit 1; }
heal $((T + 180))
grep -qx -- "--handle {\"v\":1,\"ts\":\"2026-12-24T09:03:00Z\",\"id\":\"vega-health-$((T + 180))\",\"action\":\"restart\",\"service\":\"vega-brain\"}" "$W/ops" ||
  { echo "no ops.sh restart order after 3 minutes:"; cat "$W/ops" 2>/dev/null; exit 1; }
heal $((T + 240))
[ "$(wc -l <"$W/ops")" = 1 ] || { echo "restarted again within 3 minutes of the last restart"; exit 1; }
echo healthy >"$W/brain"
heal $((T + 300))
echo unhealthy >"$W/brain"
heal $((T + 360))
heal $((T + 480))
[ "$(wc -l <"$W/ops")" = 1 ] || { echo "a healthy minute did not reset the count"; exit 1; }
heal $((T + 540))
[ "$(wc -l <"$W/ops")" = 2 ] || { echo "no second restart after 3 more unhealthy minutes"; exit 1; }

# a deploy holds setup.sh's lock: the brain it slows down is not restarted, and the 3 minutes count from the deploy's end
if command -v flock >/dev/null; then
  : >"$W/ops"
  flock -o "$W/deploy.lock" sleep 30 & # -o: the lock stays with flock, so killing it frees the lock
  holder=$!
  sleep 0.5
  heal $((T + 600))
  heal $((T + 900))
  [ ! -s "$W/ops" ] || { echo "restarted the brain during a deploy:"; cat "$W/ops"; exit 1; }
  kill "$holder"
  wait "$holder" 2>/dev/null || true
  heal $((T + 1000))
  [ ! -s "$W/ops" ] || { echo "restarted at once after the deploy, without 3 unhealthy minutes"; exit 1; }
  heal $((T + 1080))
  [ "$(wc -l <"$W/ops")" = 1 ] || { echo "no restart 3 minutes after the deploy ended"; exit 1; }
fi

# dead man's switch: one bare GET a minute while the brain runs and the report went out; the address never on a command line
# or in a log
cat >"$W/bin/curl" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$FAKE/curl-args"
cat >>"$FAKE/curl-stdin"
exit "$(cat "$FAKE/curl-exit" 2>/dev/null || echo 0)"
EOF
chmod +x "$W/bin/curl"
run() { FAKE="$W" PATH="$W/bin:$PATH" ENV_FILE="$W/env" HEAL_DIR="$W/heal" OPS_SH="$W/bin/ops-fake" bash "$ROOT/infra/pi/health.sh" 2>"$W/err"; }
no_ping() { [ ! -e "$W/curl-args" ] || { echo "pinged although $1"; exit 1; }; }
echo healthy >"$W/brain"
run
no_ping "DEADMAN_URL is not set"
printf 'MQTT_HEALTH_PASS=s3cret-health\nDEADMAN_URL=https://ping.example/s3cret-id\n' >"$W/env"
run
[ "$(cat "$W/curl-stdin")" = 'url = "https://ping.example/s3cret-id"' ] || { echo "not exactly one ping of the address:"; cat "$W/curl-stdin"; exit 1; }
if grep -E 's3cret|-d|--data|-T' "$W/curl-args"; then echo "the ping shows its address or carries data"; exit 1; fi
echo 7 >"$W/curl-exit"
run || { echo "a failed ping failed the health report"; exit 1; }
grep -q 'ping did not go out' "$W/err" || { echo "a failed ping is not in the journal"; exit 1; }
if grep -q s3cret "$W/err"; then echo "the ping address is in the journal"; exit 1; fi
rm -f "$W"/curl-*
echo unhealthy >"$W/brain"
run
no_ping "the brain is unhealthy"
echo healthy >"$W/brain"
mv "$W/bin/mosquitto_pub" "$W/bin/mosquitto_pub.ok"
printf '#!/bin/sh\ncat >/dev/null\nexit 1\n' >"$W/bin/mosquitto_pub"
chmod +x "$W/bin/mosquitto_pub"
if run; then echo "a failed publish passed"; exit 1; fi
no_ping "the report could not be published"
mv "$W/bin/mosquitto_pub.ok" "$W/bin/mosquitto_pub"
printf 'MQTT_HEALTH_PASS=s3cret-health\nDEADMAN_URL=http://ping.example/s3cret-id\n' >"$W/env"
run
no_ping "the address is not https"
grep -q 'not a plain https' "$W/err" || { echo "no note for a bad address"; exit 1; }

echo "health-test: ok"
