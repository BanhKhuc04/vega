#!/usr/bin/env bash
# The Pi 4's log forwarding config, taken from infra/pi/setup.sh, run by a real rsyslogd on a real journal (CI): rsyslog
# accepts it; while the Pi 3 is away its memory stays small, it writes no queue to the disk and still stops quickly; once the
# Pi 3 is back the waiting lines arrive in order, also after a restart, which may lose only the lines held in RAM. Needs
# root and a running journald; skipped without them.
set -euo pipefail

for c in rsyslogd python3 logger journalctl; do command -v "$c" >/dev/null || { echo "log-forward: SKIP ($c not installed)"; exit 0; }; done
[ "$(id -u)" = 0 ] && [ -S /run/systemd/journal/socket ] || { echo "log-forward: SKIP (needs root and journald)"; exit 0; }

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
PORT="${PORT:-15515}"
LINES_SENT="${LINES_SENT:-6000}" # six times the cap; well under journald's own limit of 10000 lines per 30 s
MAX_KB="${MAX_KB:-20000}"
TAG="vega-forward-$$"
trap 'kill $(jobs -p) 2>/dev/null || true; rm -rf "$W"' EXIT
mkdir -p "$W/work"
fail() {
  echo "FAIL: $*" >&2
  tail -n 20 "$W/rsyslog.log" >&2 || true
  exit 1
}

body="$(awk '/^step_log_forward\(\)/{f=1} f&&/cat >"\$tmp" <<EOF/{p=1;next} p&&/^EOF$/{exit} p' "$ROOT/infra/pi/setup.sh")"
[ -n "$body" ] || fail "no rsyslog config found in setup.sh"
# shellcheck disable=SC2034 # used by the expanded heredoc
host=127.0.0.1
# the retry pause is cut to 1 s, so the test does not wait for it
eval "cat <<EOF
$body
EOF" | sed -e "s|/var/lib/rsyslog|$W/work|g" -e "s|port=\"514\"|port=\"$PORT\"|g" -e 's|resumeInterval="10"|resumeInterval="1"|' >"$W/rsyslog.conf"
grep -q "port=\"$PORT\"" "$W/rsyslog.conf" || fail "unexpected config: $(cat "$W/rsyslog.conf")"

# a copy, so a distribution's AppArmor profile for /usr/sbin/rsyslogd does not forbid the temp dir
cp "$(command -v rsyslogd)" "$W/rsyslogd"
"$W/rsyslogd" -N1 -f "$W/rsyslog.conf" >"$W/rsyslog.log" 2>&1 || fail "rsyslogd -N1 refused the config"
start() {
  "$W/rsyslogd" -n -f "$W/rsyslog.conf" -i "$W/pid" >>"$W/rsyslog.log" 2>&1 &
  rpid=$!
  sleep 2
}
start
rss() { awk '/^RssAnon/ { print $2 }' "/proc/$rpid/status"; }

# 1. the Pi 3 is away
seq -f 'line %g of a log that is about as long as the ones the containers on the Pi write every minute' "$LINES_SENT" | logger -t "$TAG"
sleep 12
kb="$(rss)"
[ "$kb" -lt "$MAX_KB" ] || fail "rsyslogd holds $kb kB while the Pi 3 is away (limit $MAX_KB)"
extra="$(find "$W/work" -type f ! -name 'imjournal.state*')"
[ -z "$extra" ] || fail "a queue was written to the disk: $extra"

# 2. a deploy restarts it meanwhile
kill -TERM "$rpid"
timeout 20 tail --pid="$rpid" -f /dev/null || fail "rsyslogd did not stop within 20 s while the Pi 3 is away"
start

# 3. the Pi 3 is back
python3 - "$PORT" "$W/got" <<'PY' &
import socket, sys
s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", int(sys.argv[1]))); s.listen()
with open(sys.argv[2], "wb", buffering=0) as f:
    while True:
        c, _ = s.accept()
        while d := c.recv(65536):
            f.write(d)
PY
got() { { grep -a "$TAG" "$W/got" 2>/dev/null || true; } | sed -E 's/.*line ([0-9]+) of a log.*/\1/'; }
for _ in $(seq 60); do
  [ "$(got | tail -n 1)" = "$LINES_SENT" ] && break
  sleep 1
done
got >"$W/numbers"
first="$(head -n 1 "$W/numbers")"
[ -n "$first" ] && [ "$first" -le 1001 ] || fail "the restart lost more than the 1000 lines held in RAM: first line to arrive is ${first:-none}"
seq "$first" "$LINES_SENT" | cmp -s - "$W/numbers" || fail "lines $first to $LINES_SENT did not all arrive once and in order ($(wc -l <"$W/numbers") came)"

echo "log-forward: ok ($LINES_SENT lines waited in the journal, rsyslogd held $kb kB, the restart lost $((first - 1)); $("$W/rsyslogd" -v | head -n1))"
