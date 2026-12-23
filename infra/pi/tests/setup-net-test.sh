#!/usr/bin/env bash
# setup.sh's network and robustness steps without a Pi (brief 0042): each step is eval'd alone, with apt, systemctl and
# friends as recorders. mDNS: avahi-daemon installed only when missing, always enabled, a hostname other than vega warned.
# Clock, journal and image prune: see below.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/bin"

# dpkg -s <pkg> succeeds for the names in $W/installed; hostname prints $W/hostname
cat >"$W/bin/dpkg" <<FAKE
#!/usr/bin/env bash
grep -qx "\$2" "$W/installed"
FAKE
cat >"$W/bin/hostname" <<FAKE
#!/usr/bin/env bash
cat "$W/hostname"
FAKE
chmod +x "$W/bin/"*
PATH="$W/bin:$PATH"

eval "$(sed -n '/^step_mdns() {/,/^}/p' "$ROOT/infra/pi/setup.sh")"
say() { :; }
run() { echo "$*" >>"$W/ran"; }

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# Raspberry Pi OS: avahi already there, only enabled
echo avahi-daemon >"$W/installed"
echo vega >"$W/hostname"
out="$(step_mdns)"
! grep -q 'apt-get' "$W/ran" || fail "avahi installed again: $(cat "$W/ran")"
grep -qx 'systemctl enable --now avahi-daemon' "$W/ran" || fail "avahi not enabled: $(cat "$W/ran")"
! grep -q 'not vega' <<<"$out" || fail "warned about the hostname vega"

# a minimal image without avahi, and another hostname: installed, and the boards' MQTT_HOST named
: >"$W/installed"
echo raspberrypi >"$W/hostname"
rm -f "$W/ran"
out="$(step_mdns)"
grep -qx 'apt-get install -y --no-install-recommends avahi-daemon' "$W/ran" || fail "avahi not installed: $(cat "$W/ran")"
grep -q 'MQTT_HOST "raspberrypi.local"' <<<"$out" || fail "no hint for another hostname: $out"
grep -qx '^step_mdns$' "$ROOT/infra/pi/setup.sh" || fail "setup.sh never calls step_mdns"

# the clock: docker ordered after time-sync.target (not pulling it in), the wait bounded, time-wait-sync enabled; files
# written by write_if_changed land under $W/root so a second run sees them and changes nothing
cat >"$W/bin/systemctl" <<FAKE
#!/usr/bin/env bash
[ "\$1" = cat ] && [ -f "$W/has-wait-sync" ]
FAKE
chmod +x "$W/bin/systemctl"
eval "$(sed -n '/^write_if_changed() {/,/^}/p' "$ROOT/infra/pi/setup.sh")"
eval "$(sed -n '/^step_time_sync() {/,/^}/p; /^step_journald() {/,/^}/p' "$ROOT/infra/pi/setup.sh" | sed "s|/etc/systemd|$W/root|g")"
mkdir -p "$W/root/system/docker.service.d" "$W/root/system/systemd-time-wait-sync.service.d" "$W/root/journald.conf.d"
# shellcheck disable=SC2034 # read by the eval'd write_if_changed
DRY=0
touch "$W/has-wait-sync"
rm -f "$W/ran"
step_time_sync >/dev/null
grep -qx 'After=time-sync.target' "$W/root/system/docker.service.d/vega-time-sync.conf" || fail "docker not ordered after time-sync.target"
! grep -q '^Wants=time-sync' "$W/root/system/docker.service.d/vega-time-sync.conf" || fail "docker pulls in time-sync.target (a passive target)"
grep -qx 'TimeoutStartSec=3min' "$W/root/system/systemd-time-wait-sync.service.d/vega-timeout.conf" || fail "the wait for NTP is not bounded"
grep -qx 'systemctl enable systemd-time-wait-sync.service' "$W/ran" || fail "time-wait-sync not enabled: $(cat "$W/ran")"
grep -qx 'systemctl daemon-reload' "$W/ran" || fail "no daemon-reload after new units"
! grep -q 'restart docker' "$W/ran" || fail "docker restarted by setup (stops the stack for nothing)"
rm -f "$W/ran"
step_time_sync >/dev/null
! grep -q 'daemon-reload' "$W/ran" || fail "a re-run rewrote the clock units"
# a Pi without systemd-timesyncd: skipped, nothing written
rm -f "$W/has-wait-sync" "$W/ran" "$W/root/system/docker.service.d/vega-time-sync.conf"
out="$(step_time_sync)"
grep -q 'skipped' <<<"$out" || fail "no skip note without time-wait-sync"
[ ! -f "$W/root/system/docker.service.d/vega-time-sync.conf" ] || fail "ordered docker after a target nothing holds"

# the journal: capped at 100M, journald restarted only when the file changed
rm -f "$W/ran"
step_journald >/dev/null
grep -qx 'SystemMaxUse=100M' "$W/root/journald.conf.d/vega.conf" || fail "no journal ceiling"
grep -qx 'systemctl restart systemd-journald' "$W/ran" || fail "journald not restarted"
rm -f "$W/ran"
step_journald >/dev/null
! grep -q 'restart systemd-journald' "$W/ran" || fail "journald restarted on a re-run with nothing new"

# the weekly prune removes dangling images only: never -a, never volumes or `system prune`
prune="$(sed -n '/vega-prune.service" 0644/,/^UNIT$/p' "$ROOT/infra/pi/setup.sh" | grep '^Exec')"
grep -qx 'ExecStart=/usr/bin/docker image prune -f' <<<"$prune" || fail "vega-prune does not run docker image prune -f: $prune"
! grep -Eq -- 'volume|system prune|( -a| --all)' <<<"$prune" || fail "vega-prune could remove more than dangling images"
grep -q 'enable --now .*vega-prune.timer' "$ROOT/infra/pi/setup.sh" || fail "vega-prune.timer never enabled"
for s in step_time_sync step_journald; do grep -qx "$s" "$ROOT/infra/pi/setup.sh" || fail "setup.sh never calls $s"; done

echo "setup-net-test: ok"
