#!/usr/bin/env bash
# setup.sh step_mosquitto_users without a Pi: a run that fails halfway (full disk, docker restarting) leaves the old
# mosquitto/passwd whole; a run that finishes replaces it with every user.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/mosquitto" "$W/bin"
printf '%s:old\n' brain ui plant door ac >"$W/mosquitto/passwd" # the first run's file
: >"$W/mosquitto/acl"
for u in BRAIN UI PLANT DOOR AC HEALTH PHONE WATCH AGENT ZIGBEE BLE OPS; do echo "MQTT_${u}_PASS=x"; done >"$W/.env"

# docker run … mosquitto_passwd -b /work/<file> <user> <pass>: appends "<user>:new"; fails from call $FAIL_AT on
cat >"$W/bin/docker" <<'DOCKER'
#!/usr/bin/env bash
n=$(($(cat "$CALLS" 2>/dev/null || echo 0) + 1))
echo "$n" >"$CALLS"
if [ "$n" -ge "${FAIL_AT:-99}" ]; then
  echo "docker: no space left on device" >&2
  exit 125
fi
args=("$@")
file="${args[${#args[@]} - 3]}"
echo "${args[${#args[@]} - 2]}:new" >>"$DIR/${file#/work/}"
DOCKER
chmod +x "$W/bin/docker"

eval "$(sed -n '/^step_mosquitto_users() {/,/^}/p' "$ROOT/infra/pi/setup.sh")"
say() { :; }
env_get() { sed -n "s/^$1=//p" "$ENV_FILE" | head -n1; }
export PATH="$W/bin:$PATH" CALLS="$W/calls" DIR="$W/mosquitto" HERE="$W" ENV_FILE="$W/.env" DRY=0

fail() {
  echo "FAIL: $*" >&2
  exit 1
}
users() { cut -d: -f1 "$W/mosquitto/passwd" | paste -sd, -; }

set +e
(
  set -e
  FAIL_AT=4 step_mosquitto_users
) >/dev/null 2>&1
rc=$?
set -e
[ "$rc" != 0 ] || fail "the failing docker run did not stop the step"
[ "$(users)" = brain,ui,plant,door,ac ] || fail "after a failed run passwd holds: $(users)"
grep -q ':old$' "$W/mosquitto/passwd" || fail "the old passwd was replaced"

rm -f "$W/calls"
step_mosquitto_users >/dev/null
[ "$(users)" = brain,ui,plant,door,ac,health,phone,watch,agent,zigbee,ble,ops ] || fail "a full run wrote: $(users)"
if grep -q ':old$' "$W/mosquitto/passwd"; then fail "a full run kept old lines"; fi
[ ! -e "$W/mosquitto/passwd.new" ] || fail "passwd.new left behind"

echo "passwd-test: ok"
