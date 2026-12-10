#!/usr/bin/env bash
# infra/acceptance.sh without a Pi (CI, M17): vcgencmd, ip, systemctl, mosquitto_sub/_pub, dig, curl and docker are fakes on PATH.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/bin"

cat >"$W/bin/vcgencmd" <<'EOF'
#!/usr/bin/env bash
echo "throttled=$(cat "$FAKE/throttled")"
EOF
cat >"$W/bin/ip" <<'EOF'
#!/usr/bin/env bash
echo "2: eth0    inet 192.168.1.3/24 brd 192.168.1.255 scope global eth0"
EOF
# installed units are files in $FAKE/units: their content is "active" or anything else, plus a memory in MB
cat >"$W/bin/systemctl" <<'EOF'
#!/usr/bin/env bash
case "$1" in
  cat) [ -f "$FAKE/units/$2" ] ;;
  is-active) [ "$(head -n1 "$FAKE/units/$3")" = active ] ;;
  show) f="$FAKE/units/${!#}"; if [ -f "$f" ]; then echo $(( $(sed -n 2p "$f") * 1048576 )); else echo '[not set]'; fi ;;
esac
EOF
# MQTT passwords: in the options file mosquitto reads from $XDG_CONFIG_HOME, never on a command line (ps)
cat >"$W/bin/mosquitto_sub" <<'EOF'
#!/usr/bin/env bash
case " $* " in *s3cret*) echo "$0 $*" >>"$FAKE/leak" ;; esac
grep -qx -- '-P s3cret-watch' "$XDG_CONFIG_HOME/mosquitto_sub" || echo "$0: no options file" >>"$FAKE/leak"
[ ! -f "$FAKE/pi4-down" ]
EOF
# the Pi 4 one runs in the mosquitto container (the fake docker runs it here); USER logs in when not in $FAKE/badusers
cat >"$W/bin/mosquitto_pub" <<'EOF'
#!/usr/bin/env bash
case " $* " in *s3cret*) echo "$0 $*" >>"$FAKE/leak" ;; esac
while [ $# -gt 0 ]; do [ "$1" = -u ] && u="$2"; shift; done
grep -qx -- "-P s3cret-$u" "$XDG_CONFIG_HOME/mosquitto_pub" || { echo "$0 -u $u: no options file" >>"$FAKE/leak"; exit 1; }
! grep -qx "$u" "$FAKE/badusers"
EOF
cat >"$W/bin/dig" <<'EOF'
#!/usr/bin/env bash
echo 93.184.215.14
EOF
cat >"$W/bin/curl" <<'EOF'
#!/usr/bin/env bash
printf 302
EOF
# docker: `compose ps` lists $FAKE/ps, `exec -T mosquitto CMD...` runs CMD here, inspect = restarts
cat >"$W/bin/docker" <<'EOF'
#!/usr/bin/env bash
case " $* " in
  *" ps --all "*) cat "$FAKE/ps" ;;
  *" ps -q "*) echo cid ;;
  *" exec "*)
    case " $* " in *s3cret*) echo "docker $*" >>"$FAKE/leak" ;; esac
    while [ "$1" != mosquitto ]; do shift; done
    shift
    exec "$@"
    ;;
  *" inspect "*) echo 0 ;;
esac
EOF
chmod +x "$W/bin/"*

printf 'PI4_HOST=vega\nMQTT_PASS=s3cret-watch\n' >"$W/conf"
printf 'MQTT_BRAIN_PASS=s3cret-brain\nMQTT_UI_PASS=s3cret-ui\nMQTT_ZIGBEE_PASS=change-me\n' >"$W/env"
touch "$W/badusers"

run() { FAKE="$W" PATH="$W/bin:$PATH" CONF="$W/conf" ENV_FILE="$W/env" bash "$ROOT/infra/acceptance.sh" "$1" >"$W/out" 2>&1; }
expect() { grep -q "$1" "$W/out" || { echo "expected '$1' in:"; cat "$W/out"; exit 1; }; }
noleak() { if [ -s "$W/leak" ]; then echo "an MQTT password on a command line, or no options file:"; cat "$W/leak"; exit 1; fi; }

# a Pi 3 with only P3.1 installed, healthy
mkdir -p "$W/units"
echo 0x0 >"$W/throttled"
for u in vega-watch.timer uptime-kuma rsyslog; do printf 'active\n100\n' >"$W/units/$u"; done
run pi3 || { cat "$W/out"; exit 1; }
expect '^PASS  power: throttled=0x0'
expect '^PASS  vega-watch.timer running'
expect '^SKIP  zigbee2mqtt: not installed'
expect '^PASS  RAM of the services: 200 MB of 600 MB'
expect '^PASS  MQTT to the Pi 4 (vega)'
expect '^SKIP  DNS: AdGuard Home not installed'
expect '^PASS  Uptime Kuma page: HTTP 302'
noleak

# under-voltage, a stopped service, over the RAM cap, Pi 4 unreachable: each one fails, and the exit code says so
echo 0x50005 >"$W/throttled"
printf 'failed\n0\n' >"$W/units/rsyslog"
printf 'active\n600\n' >"$W/units/zigbee2mqtt"
touch "$W/pi4-down"
if run pi3; then echo "expected exit 1"; cat "$W/out"; exit 1; fi
expect '^FAIL  power: throttled=0x50005'
expect '^FAIL  rsyslog installed but not running'
expect '^FAIL  RAM of the services: 700 MB, over 600 MB'
expect '^FAIL  MQTT to the Pi 4'
expect '^4 failed'

# without sudo the watchdog's password cannot be read: skipped, not failed
rm "$W/pi4-down"
FAKE="$W" PATH="$W/bin:$PATH" CONF="$W/missing" bash "$ROOT/infra/acceptance.sh" pi3 >"$W/out" 2>&1 || true
expect '^SKIP  MQTT to the Pi 4: .* not readable (run with sudo)'

# a Pi 4: one container unhealthy, one MQTT user with a wrong password, one never set
echo 0x0 >"$W/throttled"
printf 'mosquitto running healthy\nvega-ui running \nvega-brain running healthy\nvega-voice running unhealthy\nvega-vision running healthy\n' >"$W/ps"
echo ui >"$W/badusers"
if run pi4; then echo "expected exit 1"; cat "$W/out"; exit 1; fi
expect '^PASS  vega-ui running$'
expect '^FAIL  vega-voice: running but unhealthy'
expect '^PASS  MQTT user brain logs in'
expect '^FAIL  MQTT user ui cannot log in'
expect '^SKIP  MQTT user zigbee: no password in .env'
expect '^2 failed'
noleak

echo "acceptance-test: ok"
