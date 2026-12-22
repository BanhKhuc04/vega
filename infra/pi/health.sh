#!/usr/bin/env bash
# Every container of the VEGA stack, published retained on vega/system/health once a minute (brief 0013 B5) by the
# vega-health systemd timer. The brain raises an Alert from it (down, unhealthy, restarting); it never gets the Docker socket.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${ENV_FILE:-$HERE/.env}"
COMPOSE=(docker compose -f "$HERE/docker-compose.yml" --env-file "$ENV_FILE")

ids="$("${COMPOSE[@]}" ps -aq)"
services=""
if [ -n "$ids" ]; then
  # docker's own templates build the JSON: no jq needed on the Pi
  # shellcheck disable=SC2086
  services="$(docker inspect --format '{"name":"{{index .Config.Labels "com.docker.compose.service"}}","state":"{{.State.Status}}","health":"{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}","restarts":{{.RestartCount}}}' $ids | paste -sd, -)"
fi
# a full SD card stops brain.db and the backups (brief 0042). The contract's health payload has no field for it, so the
# warning goes to the journal (and on to the Pi 3 log book) every minute while it lasts.
DISK_WARN_PCT="${DISK_WARN_PCT:-85}"
used="$(df -P / 2>/dev/null | awk 'NR == 2 { sub("%", "", $5); print $5 }' || true)"
case "$used" in
  '' | *[!0-9]*) echo "vega-health: could not read the disk use of /" >&2 ;;
  *) if [ "$used" -gt "$DISK_WARN_PCT" ]; then echo "vega-health: warning: / is ${used}% full (above ${DISK_WARN_PCT}%): docker system df, journalctl --disk-usage" >&2; fi ;;
esac
msg="{\"v\":1,\"ts\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"services\":[${services}]}"
# mosquitto_pub runs in the mosquitto container: the password goes in on stdin to its options file there
# ($XDG_CONFIG_HOME/mosquitto_pub, as in infra/pi3/vega-watch.sh), never on a command line that `ps` shows
# shellcheck disable=SC2016 # expanded by the container's sh
PUB='XDG_CONFIG_HOME="$(mktemp -d)" && export XDG_CONFIG_HOME && trap "rm -rf \"$XDG_CONFIG_HOME\"" EXIT && cat >"$XDG_CONFIG_HOME/mosquitto_pub" && mosquitto_pub "$@"'
printf -- '-P %s\n' "$(sed -n 's/^MQTT_HEALTH_PASS=//p' "$ENV_FILE" | head -n1)" |
  "${COMPOSE[@]}" exec -T mosquitto sh -c "$PUB" sh -u health -r -t vega/system/health -m "$msg"
