#!/usr/bin/env bash
# setup.sh step_mosquitto_users without a Pi: a run that fails halfway (full disk, docker restarting) leaves the old
# mosquitto/passwd whole and no plain passwords on disk; a run that finishes replaces it with every user; no password is
# ever on docker's command line (finding 73b).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/mosquitto" "$W/bin"
printf '%s:old\n' brain ui plant door ac >"$W/mosquitto/passwd" # the first run's file
: >"$W/mosquitto/acl"
for u in BRAIN UI PLANT DOOR AC HEALTH PHONE WATCH AGENT ZIGBEE BLE OPS; do echo "MQTT_${u}_PASS=s3cret-$u"; done >"$W/.env"

# docker run … mosquitto_passwd -U /work/<file>: "user:pass" lines become "user:new" (hashed); fails when $FAIL is set;
# every command line is kept in $ARGV
cat >"$W/bin/docker" <<'DOCKER'
#!/usr/bin/env bash
echo "$*" >>"$ARGV"
if [ -n "${FAIL:-}" ]; then
  echo "docker: no space left on device" >&2
  exit 125
fi
args=("$@")
[ "${args[${#args[@]} - 2]}" = -U ] || exit 2
f="$DIR/${args[${#args[@]} - 1]#/work/}"
sed -i 's/:.*/:new/' "$f"
DOCKER
chmod +x "$W/bin/docker"

eval "$(sed -n '/^step_mosquitto_users() {/,/^}/p' "$ROOT/infra/pi/setup.sh")"
say() { :; }
env_get() { sed -n "s/^$1=//p" "$ENV_FILE" | head -n1; }
export PATH="$W/bin:$PATH" ARGV="$W/argv" DIR="$W/mosquitto" HERE="$W" ENV_FILE="$W/.env" DRY=0

fail() {
  echo "FAIL: $*" >&2
  exit 1
}
users() { cut -d: -f1 "$W/mosquitto/passwd" | paste -sd, -; }

set +e
(
  set -e
  FAIL=1 step_mosquitto_users
) >/dev/null 2>&1
rc=$?
set -e
[ "$rc" != 0 ] || fail "the failing docker run did not stop the step"
[ "$(users)" = brain,ui,plant,door,ac ] || fail "after a failed run passwd holds: $(users)"
grep -q ':old$' "$W/mosquitto/passwd" || fail "the old passwd was replaced"
[ ! -e "$W/mosquitto/passwd.new" ] || fail "a failed run left the plain passwords in passwd.new"

step_mosquitto_users >/dev/null
[ "$(users)" = brain,ui,plant,door,ac,health,phone,watch,agent,zigbee,ble,ops ] || fail "a full run wrote: $(users)"
if grep -q ':old$' "$W/mosquitto/passwd"; then fail "a full run kept old lines"; fi
[ ! -e "$W/mosquitto/passwd.new" ] || fail "passwd.new left behind"
if grep -q s3cret "$W/argv"; then fail "a password on docker's command line: $(grep s3cret "$W/argv" | head -n1)"; fi
if grep -q s3cret "$W/mosquitto/passwd"; then fail "a plain password in passwd"; fi

# a ':' cuts a password short in -U's "user:password" lines, and compose's dotenv reads $, quotes and " #" differently
# from mosquitto_passwd (finding 88): refused before anything is written
cp "$W/mosquitto/passwd" "$W/before"
# shellcheck disable=SC2016 # the $ is the point: a literal dollar in the password
for bad in 'a:b' 'ab$cdef12' '"quoted pass"' "'single'" 'x #y' 'with space' 'back\slash' 'semi;colon'; do
  sed -i '/^MQTT_UI_PASS=/d' "$W/.env"
  printf 'MQTT_UI_PASS=%s\n' "$bad" >>"$W/.env"
  : >"$W/argv"
  if step_mosquitto_users >/dev/null 2>&1; then fail "the password [$bad] was accepted"; fi
  cmp -s "$W/mosquitto/passwd" "$W/before" || fail "a refused run changed passwd ([$bad])"
  [ ! -e "$W/mosquitto/passwd.new" ] || fail "a refused run wrote passwd.new ([$bad])"
  [ ! -s "$W/argv" ] || fail "a refused run still ran docker ([$bad])"
done
# every character the rule allows still goes through
sed -i '/^MQTT_UI_PASS=/d' "$W/.env"
printf 'MQTT_UI_PASS=%s\n' 'Az09._~+-/=@!%' >>"$W/.env"
step_mosquitto_users >/dev/null 2>&1 || fail "a password of letters, digits and . _ ~ + - / = @ ! % was refused"

echo "passwd-test: ok"
