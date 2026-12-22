#!/usr/bin/env bash
# setup.sh's network and robustness steps without a Pi (brief 0042): each step is eval'd alone, with apt, systemctl and
# friends as recorders. mDNS: avahi-daemon installed only when missing, always enabled, a hostname other than vega warned.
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

echo "setup-net-test: ok"
