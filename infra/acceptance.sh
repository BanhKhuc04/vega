#!/usr/bin/env bash
# M17 (brief 0026): check on the real Pis what CI cannot. One line per check: PASS, FAIL or SKIP (not installed, or
# cannot tell). Exit code 1 when anything failed. docs/acceptance.md says what to do with each FAIL.
#   Pi 3:  sudo ~/vega/infra/acceptance.sh pi3   (sudo: the MQTT password of the watchdog is in a root-only file)
#   Pi 4:  sudo ~/vega/infra/acceptance.sh pi4   (sudo: setup.sh makes .env root-only, and docker needs it unless you are
#          in the docker group; without sudo every check that reads .env or calls docker fails)
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONF="${CONF:-/etc/vega-watch.env}"
ENV_FILE="${ENV_FILE:-$HERE/pi/.env}"
RAM_CAP_MB=600 # brief 0016 T4: everything the Pi 3 runs, together

# MQTT passwords never go on a command line (`ps` shows it): they go in the clients' options files
# ($XDG_CONFIG_HOME/mosquitto_sub, _pub), as in infra/pi3/vega-watch.sh
XDG_CONFIG_HOME="$(mktemp -d)"
export XDG_CONFIG_HOME
trap 'rm -rf "$XDG_CONFIG_HOME"' EXIT
# on the Pi 4 the client runs in the mosquitto container: the "-P <pass>" line comes in on stdin to an options file there
# shellcheck disable=SC2016 # expanded by the container's sh
PUB_IN_CONTAINER='XDG_CONFIG_HOME="$(mktemp -d)" && export XDG_CONFIG_HOME && trap "rm -rf \"$XDG_CONFIG_HOME\"" EXIT && cat >"$XDG_CONFIG_HOME/mosquitto_pub" && mosquitto_pub "$@"'

fails=0
pass() { echo "PASS  $*"; }
fail() { echo "FAIL  $*"; fails=$((fails + 1)); }
skip() { echo "SKIP  $*"; }

power() {
  local t
  t=$(vcgencmd get_throttled 2>/dev/null) || { skip "power: no vcgencmd"; return; }
  if [ "${t#*=}" = 0x0 ]; then pass "power: $t"; else fail "power: $t, 0x0 expected (P3.0: own 5V/2.5A supply)"; fi
}

# installed units must be running; a unit not installed yet is a milestone not done yet, not a failure
unit() {
  if ! systemctl cat "$1" >/dev/null 2>&1; then skip "$1: not installed"; return; fi
  if systemctl is-active --quiet "$1"; then pass "$1 running"; else fail "$1 installed but not running (journalctl -u $1)"; fi
}

pi3() {
  power
  if ip -4 -o addr show eth0 2>/dev/null | grep -q inet; then pass "wired network (eth0 has an address)"; else fail "no address on eth0 (P3.0: wired, not Wi-Fi)"; fi
  local u
  for u in vega-watch.timer uptime-kuma rsyslog AdGuardHome zigbee2mqtt vega-ble.timer vega-ear; do unit "$u"; done

  # RAM of the long-running services (timers only run for a moment), from systemd's memory accounting
  local total=0 m known=0
  for u in uptime-kuma rsyslog AdGuardHome zigbee2mqtt vega-ear; do
    m=$(systemctl show -p MemoryCurrent --value "$u" 2>/dev/null)
    case "$m" in '' | '[not set]' | 18446744073709551615) continue ;; esac
    total=$((total + m)) known=1
  done
  if [ "$known" = 0 ]; then
    skip "RAM: no memory accounting (cgroup_enable=memory in /boot/firmware/cmdline.txt)"
  elif [ $((total / 1048576)) -le "$RAM_CAP_MB" ]; then
    pass "RAM of the services: $((total / 1048576)) MB of $RAM_CAP_MB MB"
  else
    fail "RAM of the services: $((total / 1048576)) MB, over $RAM_CAP_MB MB (brief 0016 T4: drop one role)"
  fi

  if [ ! -r "$CONF" ]; then
    skip "MQTT to the Pi 4: $CONF not readable (run with sudo)"
  else
    local host pw
    host=$(sed -n 's/^PI4_HOST=//p' "$CONF" | head -n1)
    pw=$(sed -n 's/^MQTT_PASS=//p' "$CONF" | head -n1)
    printf -- '-P %s\n' "$pw" >"$XDG_CONFIG_HOME/mosquitto_sub"
    if mosquitto_sub -h "$host" -u watch -t vega/system/health -C 1 -W 10 >/dev/null 2>&1; then
      pass "MQTT to the Pi 4 ($host): health received"
    else
      fail "MQTT to the Pi 4 ($host): nothing within 10 s (Pi 4 down, wrong password, or ACL)"
    fi
  fi

  if ! systemctl cat AdGuardHome >/dev/null 2>&1; then
    skip "DNS: AdGuard Home not installed"
  elif ! command -v dig >/dev/null; then
    skip "DNS: no dig (apt install dnsutils)"
  elif [ -n "$(dig +short +time=3 +tries=1 @127.0.0.1 example.com 2>/dev/null)" ]; then
    pass "DNS: AdGuard Home answers"
  else
    fail "DNS: AdGuard Home does not answer on port 53"
  fi

  if ! systemctl cat uptime-kuma >/dev/null 2>&1; then
    skip "Uptime Kuma page: not installed"
  else
    local code
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:3001/ 2>/dev/null)
    case "$code" in 2?? | 3??) pass "Uptime Kuma page: HTTP $code" ;; *) fail "Uptime Kuma page: HTTP ${code:-none}" ;; esac
  fi
}

env_get() { sed -n "s/^$1=//p" "$ENV_FILE" | head -n1; }

pi4() {
  power
  if [ ! -f "$ENV_FILE" ]; then fail "$ENV_FILE missing: run infra/pi/setup.sh first"; return; fi
  local compose=(docker compose -f "$HERE/pi/docker-compose.yml" --env-file "$ENV_FILE")
  local s line state health id restarts
  for s in mosquitto vega-ui vega-brain vega-voice vega-vision; do
    line=$("${compose[@]}" ps --all --format '{{.Service}} {{.State}} {{.Health}}' 2>/dev/null | awk -v s="$s" '$1 == s')
    if [ -z "$line" ]; then fail "$s: no container (sudo ./infra/pi/setup.sh)"; continue; fi
    read -r _ state health <<<"$line"
    if [ "$state" != running ]; then fail "$s: $state"; continue; fi
    if [ -n "${health:-}" ] && [ "$health" != healthy ]; then fail "$s: running but $health"; continue; fi
    id=$("${compose[@]}" ps -q "$s" 2>/dev/null)
    restarts=$(docker inspect -f '{{.RestartCount}}' "$id" 2>/dev/null || echo 0)
    if [ "${restarts:-0}" -gt 0 ]; then fail "$s: restarted $restarts times (docker compose logs $s)"; else pass "$s running${health:+, $health}"; fi
  done

  # every MQTT user in .env can log in (a publish to a topic the ACL refuses is dropped, but the login itself is checked)
  local u pw
  for u in brain ui plant door ac health phone watch agent zigbee ble; do
    pw=$(env_get "MQTT_$(printf '%s' "$u" | tr '[:lower:]' '[:upper:]')_PASS")
    if [ -z "$pw" ] || [ "$pw" = change-me ]; then skip "MQTT user $u: no password in .env"; continue; fi
    if printf -- '-P %s\n' "$pw" | "${compose[@]}" exec -T mosquitto sh -c "$PUB_IN_CONTAINER" sh -h localhost -u "$u" -t vega/acceptance -m ping >/dev/null 2>&1; then
      pass "MQTT user $u logs in"
    else
      fail "MQTT user $u cannot log in (re-run infra/pi/setup.sh, then restart mosquitto)"
    fi
  done

  local free
  free=$(df -Pm / | awk 'NR == 2 {print $4}')
  if [ "${free:-0}" -ge 1024 ]; then pass "disk: $free MB free"; else fail "disk: only ${free:-?} MB free"; fi
}

case "${1:-}" in
  pi3) pi3 ;;
  pi4) pi4 ;;
  *) echo "usage: $0 pi3|pi4" >&2; exit 2 ;;
esac
echo "---"
if [ "$fails" -gt 0 ]; then echo "$fails failed"; exit 1; fi
echo "all checks passed (SKIP = not installed yet or cannot tell)"
