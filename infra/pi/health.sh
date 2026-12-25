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
  # v29 `version`: the commit label of our images; one without it (mosquitto, a build on the Pi) says its tag, which sed cuts
  # down to the number ("eclipse-mosquitto:2.1.4-alpine@…" is 2.1.4)
  # shellcheck disable=SC2086
  services="$(docker inspect --format '{"name":"{{index .Config.Labels "com.docker.compose.service"}}","state":"{{.State.Status}}","health":"{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}","restarts":{{.RestartCount}},"version":"{{with index .Config.Labels "org.opencontainers.image.revision"}}{{printf "%.7s" .}}{{else}}{{.Config.Image}}{{end}}","started":"{{.State.StartedAt}}"}' $ids | sed -E 's/"version":"[^":]*:([^"@-]{1,40})[^"]*"/"version":"\1"/' | paste -sd, -)"
fi
# a full SD card stops brain.db and the backups (brief 0042). The contract's health payload has no field for it, so the
# warning goes to the journal (and on to the Pi 3 log book) every minute while it lasts.
DISK_WARN_PCT="${DISK_WARN_PCT:-85}"
used="$(df -P / 2>/dev/null | awk 'NR == 2 { sub("%", "", $5); print $5 }' || true)"
case "$used" in
  '' | *[!0-9]*) echo "vega-health: could not read the disk use of /" >&2 ;;
  *) if [ "$used" -gt "$DISK_WARN_PCT" ]; then echo "vega-health: warning: / is ${used}% full (above ${DISK_WARN_PCT}%): docker system df, journalctl --disk-usage" >&2; fi ;;
esac
# stability review P1 #12: a brain that runs but is stuck (MQTT lost or its main loop stalled: its /health fails) is restarted
# once it has been unhealthy for 3 minutes, through ops.sh, so the admin page's checks and 60 s gap between restarts apply
# too. ops.sh logs the one line ("restarting vega-brain (vega-health-…)") to this unit's journal.
HEAL_AFTER_S="${HEAL_AFTER_S:-180}"
HEAL_DIR="${HEAL_DIR:-/run/vega-health}"
sick_since="$HEAL_DIR/vega-brain-unhealthy-since"
now="${NOW:-$(date +%s)}"
case "$services" in
  *'"name":"vega-brain","state":"running","health":"unhealthy"'*)
    mkdir -p "$HEAL_DIR"
    [ -f "$sick_since" ] || echo "$now" >"$sick_since"
    # a deploy (setup.sh holds its lock) makes the brain slow on purpose and restarts it itself: not counted as stuck
    lock="${VEGA_DEPLOY_LOCK:-/run/vega-setup.lock}"
    if [ -e "$lock" ] && ! flock -n "$lock" true 2>/dev/null; then
      echo "vega-health: vega-brain unhealthy during a deploy: not restarted" >&2
      echo "$now" >"$sick_since" # the 3 minutes start again once the deploy is over
    elif [ $((now - $(cat "$sick_since"))) -ge "$HEAL_AFTER_S" ]; then
      rm -f "$sick_since" # the next 3 minutes count from this restart
      order="{\"v\":1,\"ts\":\"$(date -u -d "@$now" +%Y-%m-%dT%H:%M:%SZ)\",\"id\":\"vega-health-$now\",\"action\":\"restart\",\"service\":\"vega-brain\"}"
      bash "${OPS_SH:-$HERE/ops.sh}" --handle "$order" || echo "vega-health: ops.sh could not restart vega-brain" >&2
    fi
    ;;
  *) rm -f "$sick_since" ;;
esac
msg="{\"v\":1,\"ts\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"services\":[${services}]}"
# mosquitto_pub runs in the mosquitto container: the password goes in on stdin to its options file there
# ($XDG_CONFIG_HOME/mosquitto_pub, as in infra/pi3/vega-watch.sh), never on a command line that `ps` shows
# shellcheck disable=SC2016 # expanded by the container's sh
PUB='XDG_CONFIG_HOME="$(mktemp -d)" && export XDG_CONFIG_HOME && trap "rm -rf \"$XDG_CONFIG_HOME\"" EXIT && cat >"$XDG_CONFIG_HOME/mosquitto_pub" && mosquitto_pub "$@"'
printf -- '-P %s\n' "$(sed -n 's/^MQTT_HEALTH_PASS=//p' "$ENV_FILE" | head -n1)" |
  "${COMPOSE[@]}" exec -T mosquitto sh -c "$PUB" sh -u health -r -t vega/system/health -m "$msg"

# Dead man's switch: with DEADMAN_URL set (.env), a bare GET each minute to a service outside the home, which messages the
# phone once the pings stop: power or internet gone, this Pi dead, the broker down (set -e: a failed publish above never gets
# here) or the brain down, since the brain sends every other alert. Nothing of the owner's is sent: no body, no names. The
# URL is a secret (whoever has it can hide an outage), so it goes to curl on stdin and never into a log.
url="$(sed -n 's/^DEADMAN_URL=//p' "$ENV_FILE" | head -n1)"
if [ -n "$url" ]; then
  if ! [[ "$url" =~ ^https://[A-Za-z0-9./_-]+$ ]]; then
    echo "vega-health: DEADMAN_URL in .env is not a plain https:// address: no ping sent" >&2
  elif [[ "$services" == *'"name":"vega-brain","state":"running"'* && "$services" != *'"name":"vega-brain","state":"running","health":"unhealthy"'* ]]; then
    printf 'url = "%s"\n' "$url" | curl -fsS -m 10 -A '' -o /dev/null -K - || echo "vega-health: the dead man's ping did not go out" >&2
  fi
fi
