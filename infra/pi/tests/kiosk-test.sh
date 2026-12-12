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
# id -u <user> succeeds when $W/users/<user> exists; id -nG <user> prints its contents (the groups)
cat >"$W/bin/id" <<FAKE
#!/usr/bin/env bash
[ -f "$W/users/\${2:-}" ] || exit 1
[ "\$1" = -nG ] && cat "$W/users/\$2"
exit 0
FAKE
mkdir -p "$W/users"
echo pi >"$W/users/pi"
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

# finding 74: by default the kiosk runs as its own system user, created on the first run, never the sudo user
rm -f "$W/ran"
(
  unset KIOSK_USER
  # shellcheck disable=SC2034 # read by the eval'd default line
  SUDO_USER='admin'
  eval "$(grep -E '^KIOSK_USER=' "$ROOT/infra/pi/setup.sh")"
  [ "$KIOSK_USER" = vega-kiosk ] || fail "default KIOSK_USER is $KIOSK_USER"
  step_kiosk >/dev/null
)
grep -qx 'useradd --system --create-home --home-dir /var/lib/vega-kiosk --shell /usr/sbin/nologin vega-kiosk' "$W/ran" || fail "vega-kiosk not created: $(cat "$W/ran")"
grep -qx 'usermod -aG video,render,input,seat vega-kiosk' "$W/ran" || fail "vega-kiosk not given the screen groups"
! grep -q 'docker\|sudo' "$W/ran" || fail "the kiosk user got docker or sudo"
# a re-run: the user exists, so it is not created again
echo vega-kiosk >"$W/users/vega-kiosk"
rm -f "$W/ran"
KIOSK_USER=vega-kiosk step_kiosk >/dev/null
! grep -q useradd "$W/ran" || fail "vega-kiosk created twice"
# an admin account set by hand: warned
echo "admin adm sudo video" >"$W/users/admin"
out="$(KIOSK_USER='admin' step_kiosk)"
grep -q 'warning: KIOSK_USER=admin' <<<"$out" || fail "no warning for an admin KIOSK_USER"

echo "kiosk-test: ok"
