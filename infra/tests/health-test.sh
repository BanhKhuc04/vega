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
  *" inspect "*) echo '{"name":"mosquitto","state":"running","health":"healthy","restarts":0}' ;;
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

echo "health-test: ok"
