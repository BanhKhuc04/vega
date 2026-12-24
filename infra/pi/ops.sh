#!/usr/bin/env bash
# Restarts one container of the VEGA stack when the admin page asks (brief 0034 O1–O4), so the brain never gets the Docker socket.
# Run by the vega-ops systemd service as root (it needs docker), like health.sh. It listens on vega/system/ops as the MQTT user
# `ops` (read only there; ACL) and understands exactly one message, built by the brain:
#   {"v":1,"ts":"<ISO time>","id":"<id>","action":"restart","service":"<name>"}
# Anything else is dropped and logged. The name must be in SERVICES below and is never put into a command from the message;
# a message older than 30 s or a container restarted less than 60 s ago is refused. Answers on vega/system/ops/result; says it is
# there (retained) on vega/system/ops/state, and the broker says it is gone (Last Will) when it stops.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${ENV_FILE:-$HERE/.env}"
SERVICES=(vega-brain vega-voice vega-vision vega-ui mosquitto)
MAX_AGE_S=30
GAP_S=60
STATE_DIR="${STATE_DIR:-/run/vega-ops}"
mkdir -p "$STATE_DIR"

now_s() { echo "${NOW:-$(date +%s)}"; }
iso() { date -u -d "@$(now_s)" +%Y-%m-%dT%H:%M:%SZ; }
log() { echo "vega-ops: $*" >&2; }

if [ -n "${OPS_TEST:-}" ]; then
  # tests: plain commands from PATH (fakes), no docker
  COMPOSE=(docker-compose-fake)
  MQ=()
else
  COMPOSE=(docker compose -f "$HERE/docker-compose.yml" --env-file "$ENV_FILE")
  # the MQTT clients live in the mosquitto container
  MQ=("${COMPOSE[@]}" exec -T mosquitto)
fi
PASS="${MQTT_OPS_PASS:-$(sed -n 's/^MQTT_OPS_PASS=//p' "$ENV_FILE" 2>/dev/null | head -n1)}"
LIST="$(printf '"%s",' "${SERVICES[@]}")"
STATE_ON="{\"v\":1,\"online\":true,\"services\":[${LIST%,}]}"
STATE_OFF='{"v":1,"online":false}'

# mq <client> <args>: the "-P <pass>" line goes in on stdin to the client's options file ($XDG_CONFIG_HOME/<client>) where it
# runs (the mosquitto container; here in tests), never on a command line that `ps` shows (as in infra/pi3/vega-watch.sh)
# shellcheck disable=SC2016 # expanded by that sh
WITH_PASS='p="$1"; shift; XDG_CONFIG_HOME="$(mktemp -d)" && export XDG_CONFIG_HOME && trap "rm -rf \"$XDG_CONFIG_HOME\"" EXIT && cat >"$XDG_CONFIG_HOME/$p" && "$p" "$@"'
mq() { printf -- '-P %s\n' "$PASS" | "${MQ[@]}" sh -c "$WITH_PASS" sh "$@"; }
pub() { mq mosquitto_pub -u ops "$@"; }
answer() { # id ok [error]
  local body
  body="{\"v\":1,\"ts\":\"$(iso)\",\"id\":\"$1\",\"ok\":$2"
  [ -n "${3:-}" ] && body="$body,\"error\":\"$3\""
  pub -t vega/system/ops/result -m "$body}" || log "could not answer $1"
}

# One message: the strict shape, a known name, fresh, not too soon; then `docker compose restart` with the name from SERVICES.
handle() {
  local line="$1" re='^\{"v":1,"ts":"([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?Z)","id":"([A-Za-z0-9_.-]{1,64})","action":"restart","service":"([a-z0-9-]{1,20})"\}$'
  if ! [[ "$line" =~ $re ]]; then
    log "dropped a message that is not a restart order (${#line} bytes)"
    return 0
  fi
  local ts="${BASH_REMATCH[1]}" id="${BASH_REMATCH[3]}" want="${BASH_REMATCH[4]}" name="" s sent age last
  for s in "${SERVICES[@]}"; do [ "$s" = "$want" ] && name="$s"; done
  if [ -z "$name" ]; then
    log "refused $id: $want is not in the list"
    answer "$id" false unknown_service
    return 0
  fi
  sent="$(date -u -d "$ts" +%s 2>/dev/null || echo 0)"
  age=$(($(now_s) - sent))
  if [ "$age" -gt "$MAX_AGE_S" ] || [ "$age" -lt -"$MAX_AGE_S" ]; then
    log "refused $id: sent ${age}s ago"
    answer "$id" false stale
    return 0
  fi
  last="$(cat "$STATE_DIR/$name" 2>/dev/null || echo 0)"
  if [ $(($(now_s) - last)) -lt "$GAP_S" ]; then
    log "refused $id: $name restarted less than ${GAP_S}s ago"
    answer "$id" false too_soon
    return 0
  fi
  now_s >"$STATE_DIR/$name"
  log "restarting $name ($id)"
  if "${COMPOSE[@]}" restart "$name" >&2; then answer "$id" true; else answer "$id" false failed; fi
}

if [ "${1:-}" = "--handle" ]; then # one message from the command line: tests, and health.sh's self-heal (answered on the broker)
  handle "$2"
  exit 0
fi

pub -r -t vega/system/ops/state -m "$STATE_ON"
# -R: no retained or stale messages, so an old order never runs after a reconnect
mq mosquitto_sub -u ops -t vega/system/ops -R \
  --will-topic vega/system/ops/state --will-payload "$STATE_OFF" --will-retain |
  while IFS= read -r line; do handle "$line"; done
# the subscriber ended (broker restarted): say so; systemd starts this script again
pub -r -t vega/system/ops/state -m "$STATE_OFF" || true
exit 1
