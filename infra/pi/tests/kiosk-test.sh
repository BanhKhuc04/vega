#!/usr/bin/env bash
# setup.sh step_kiosk without a Pi: a running kiosk is restarted so it loads the new dashboard; a stopped one is left for the reboot.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/bin"

# systemctl is-active reads $W/active; apt-cache finds the chromium package
cat >"$W/bin/systemctl" <<EOF
#!/usr/bin/env bash
[ "\$1" = is-active ] && [ -f "$W/active" ]
EOF
printf '#!/usr/bin/env bash\n' >"$W/bin/apt-cache"
chmod +x "$W/bin/"*

# only the step under test, with the script's helpers replaced by recorders
eval "$(sed -n '/^step_kiosk() {/,/^}/p' "$ROOT/infra/pi/setup.sh")"
say() { :; }
run() { echo "$*" >>"$W/ran"; }
write_if_changed() {
  cat >/dev/null
  return 1
}
# read by the eval'd step_kiosk
export MINI=0 KIOSK_URL=http://localhost:8080/ KIOSK_USER=pi
PATH="$W/bin:$PATH"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

touch "$W/active"
step_kiosk >/dev/null
grep -qx 'systemctl restart vega-kiosk.service' "$W/ran" || fail "a running kiosk was not restarted: $(cat "$W/ran")"

rm -f "$W/active" "$W/ran"
out="$(step_kiosk)"
! grep -q 'restart vega-kiosk' "$W/ran" || fail "a stopped kiosk was restarted"
grep -q 'sudo reboot' <<<"$out" || fail "no reboot hint for a stopped kiosk"

# --mini-screen: the SPI driver loads only after a reboot, so a running HDMI kiosk is left alone
touch "$W/active"
rm -f "$W/ran"
out="$(MINI=1 step_kiosk)"
! grep -q 'restart vega-kiosk' "$W/ran" || fail "the mini-screen kiosk was restarted before the reboot"
grep -q 'sudo reboot' <<<"$out" || fail "no reboot hint with --mini-screen"

echo "kiosk-test: ok"
