#!/usr/bin/env bash
# The Pi 3 log book's rsyslog config, taken from infra/pi3/setup.sh, run by a real rsyslogd (CI): rsyslog accepts it, UDP is
# filed by the sender's address whatever hostname it claims, UDP from another address is dropped, UDP is rate-limited and
# TCP keeps one file per (cleaned) hostname. Paths and ports are moved into a temp dir; skipped without rsyslogd.
set -euo pipefail

command -v rsyslogd >/dev/null || { echo "rsyslog-real: SKIP (rsyslogd not installed)"; exit 0; }
command -v python3 >/dev/null || { echo "rsyslog-real: SKIP (python3 not installed)"; exit 0; }

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
PORT="${PORT:-15514}"
trap 'kill "$(cat "$W/pid" 2>/dev/null)" 2>/dev/null || true; rm -rf "$W"' EXIT
mkdir -p "$W/work"
fail() {
  echo "FAIL: $*" >&2
  [ -f "$W/rsyslog.log" ] && cat "$W/rsyslog.log" >&2
  exit 1
}

# the heredoc of the "Log book" step, expanded as setup.sh expands it (the router is the default gateway: here 127.0.0.1)
body="$(awk '/say "Log book/{f=1} f&&/cat >"\$tmp" <<EOF/{p=1;next} p&&/^EOF$/{exit} p' "$ROOT/infra/pi3/setup.sh")"
[ -n "$body" ] || fail "no rsyslog config found in setup.sh"
# shellcheck disable=SC2034 # both used by the expanded heredoc
gw=127.0.0.1 lan=127.0.0.0/8
eval "cat <<EOF
$body
EOF" | sed -e "s|/var/log/remote|$W/remote|g" -e "s|/var/lib/rsyslog|$W/work|g" -e "s|port=\"514\"|port=\"$PORT\"|g" >"$W/rsyslog.conf"
grep -q 'RateLimit.Interval' "$W/rsyslog.conf" || fail "unexpected config: $(cat "$W/rsyslog.conf")"

# a copy, so a distribution's AppArmor profile for /usr/sbin/rsyslogd does not forbid the temp dir
cp "$(command -v rsyslogd)" "$W/rsyslogd"
"$W/rsyslogd" -N1 -f "$W/rsyslog.conf" >"$W/rsyslog.log" 2>&1 || fail "rsyslogd -N1 refused the config"
"$W/rsyslogd" -n -f "$W/rsyslog.conf" -i "$W/pid" >>"$W/rsyslog.log" 2>&1 &
for _ in $(seq 50); do
  [ -f "$W/pid" ] && (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break
  sleep 0.1
done

send() { # send <proto> <source address> <count> <hostname> <text>
  python3 - "$@" "$PORT" <<'PY'
import socket, sys, time
proto, src, n, host, text, port = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4], sys.argv[5], int(sys.argv[6])
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM if proto == "udp" else socket.SOCK_STREAM)
s.bind((src, 0))
if proto == "tcp":
    s.connect(("127.0.0.1", port))
for i in range(n):
    line = f"<13>Dec 10 10:00:00 {host} test: {text} {i}\n".encode()
    if proto == "udp":
        s.sendto(line, ("127.0.0.1", port))
    else:
        s.sendall(line)
s.close()
time.sleep(0.2)
PY
}

send udp 127.0.0.1 1 evil-one hello
send udp 127.0.0.1 1 evil-two hello
send udp 127.0.0.1 1 ../../etc hello
send udp 127.0.0.2 1 stranger nope # not the router: dropped
send tcp 127.0.0.1 1 vega-pi4 fromtcp
send tcp 127.0.0.1 1 ../../../tmp/x sneaky
sleep 2

find "$W/remote" -mindepth 1 -printf '%f\n' >"$W/files"
[ -f "$W/remote/router-127.0.0.1.log" ] || fail "no router-127.0.0.1.log: $(cat "$W/files")"
[ "$(grep -c 'hello' "$W/remote/router-127.0.0.1.log")" = 3 ] || fail "UDP lines missing from router-127.0.0.1.log"
if grep -q 'evil\|etc\.log\|127\.0\.0\.2\|stranger' "$W/files"; then fail "a claimed hostname or another sender got a file: $(cat "$W/files")"; fi
if grep -rq nope "$W/remote"; then fail "UDP from an address that is not the router was kept"; fi
[ -f "$W/remote/vega-pi4.log" ] || fail "TCP is not filed by hostname: $(cat "$W/files")"
grep -rq sneaky "$W/remote" || fail "TCP line with a path hostname was lost"
[ -z "$(find "$W" -name '*.log' -newer "$W/rsyslog.conf" -not -path "$W/remote/*" -not -name rsyslog.log)" ] || fail "a log file was written outside the log book's folder"

# a flood: at most RateLimit.Burst (200) lines in the 10 s window, not 2000
send udp 127.0.0.1 2000 router flood
sleep 2
n="$(grep -c 'flood' "$W/remote/router-127.0.0.1.log" || true)"
[ "$n" -le 200 ] && [ "$n" -gt 0 ] || fail "rate limit: $n of 2000 flood lines kept"

echo "rsyslog-real: ok ($(find "$W/remote" -mindepth 1 -printf '%f '), flood kept $n of 2000; $("$W/rsyslogd" -v | head -n1))"
