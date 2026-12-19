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
# id -u <user> prints 1001 when $W/users/<user> exists; id -nG <user> prints its contents (the groups)
cat >"$W/bin/id" <<FAKE
#!/usr/bin/env bash
[ -f "$W/users/\${2:-}" ] || exit 1
[ "\$1" = -nG ] && cat "$W/users/\$2"
[ "\$1" = -u ] && echo 1001
exit 0
FAKE
# getent group <name> succeeds for the names in $W/groups
cat >"$W/bin/getent" <<FAKE
#!/usr/bin/env bash
grep -qx "\$2" "$W/groups"
FAKE
printf '%s\n' video render input audio seat >"$W/groups"
mkdir -p "$W/users"
echo pi >"$W/users/pi"
chmod +x "$W/bin/"*

# only the step under test, with the script's helpers replaced by recorders
eval "$(sed -n '/^kiosk_user() {/,/^}/p' "$ROOT/infra/pi/setup.sh")"
eval "$(sed -n '/^step_kiosk() {/,/^}/p' "$ROOT/infra/pi/setup.sh")"
say() { :; }
run() { echo "$*" >>"$W/ran"; }
write_if_changed() {
  cat >"$W/unit"
  return 1
}
# read by the eval'd step_kiosk
export MINI=0 KIOSK_URL=http://localhost:8080/ KIOSK_USER=pi KIOSK_UNIT=/etc/systemd/system/vega-kiosk.service MINI_UNIT="$W/vega-mini.service" KEPT=0 KIOSK=1 HDMI=0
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

# --hdmi on a box with the mini screen: vega-mini is stopped for good before the HDMI kiosk takes tty1
touch "$MINI_UNIT"
rm -f "$W/ran"
step_kiosk >/dev/null
grep -qx 'systemctl disable --now vega-mini.service' "$W/ran" || fail "--hdmi left vega-mini running: $(cat "$W/ran")"
grep -qx "rm -f $MINI_UNIT" "$W/ran" || fail "--hdmi left the vega-mini unit, so the next re-run goes back to the mini screen"
rm -f "$MINI_UNIT"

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
grep -qx 'usermod -aG video,render,input,audio,seat vega-kiosk' "$W/ran" || fail "vega-kiosk not given the screen groups: $(cat "$W/ran")"
! grep -q 'docker\|sudo' "$W/ran" || fail "the kiosk user got docker or sudo"
# a re-run: the user exists, so it is not created again
echo vega-kiosk >"$W/users/vega-kiosk"
rm -f "$W/ran"
KIOSK_USER=vega-kiosk step_kiosk >/dev/null
! grep -q useradd "$W/ran" || fail "vega-kiosk created twice"
grep -qx 'Environment=XDG_RUNTIME_DIR=/run/user/1001' "$W/unit" || fail "the runtime dir is not the kiosk user's: $(grep XDG "$W/unit")"
# a system without the "seat" group (seatd not set up yet): the other groups are still added
printf '%s\n' video render input _seatd >"$W/groups"
rm -f "$W/ran"
KIOSK_USER=vega-kiosk step_kiosk >/dev/null
grep -qx 'usermod -aG video,render,input,_seatd vega-kiosk' "$W/ran" || fail "a missing group dropped the others: $(cat "$W/ran")"
printf '%s\n' video render input audio seat >"$W/groups"
# an admin account set by hand: warned
echo "admin adm sudo video" >"$W/users/admin"
out="$(KIOSK_USER='admin' step_kiosk)"
grep -q 'warning: KIOSK_USER=admin' <<<"$out" || fail "no warning for an admin KIOSK_USER"

# finding 73: a plain re-run keeps the mini screen (vega-mini, or the browser kiosk of older boxes); --hdmi switches back
eval "$(sed -n '/^keep_screen() {/,/^}/p' "$ROOT/infra/pi/setup.sh")"
KIOSK_UNIT="$W/vega-kiosk.service"
touch "$MINI_UNIT"
MINI=0 HDMI=0
keep_screen >/dev/null
[ "$MINI" = 1 ] || fail "a plain re-run turned the mini screen off"
[ "$KEPT" = 1 ] || fail "a kept mini screen was not marked as kept (it would ask for a reboot)"
rm -f "$MINI_UNIT"
echo 'ExecStart=/usr/local/bin/vega-kiosk-mini /usr/bin/chromium' >"$KIOSK_UNIT"
MINI=0 HDMI=0
keep_screen >/dev/null
[ "$MINI" = 1 ] || fail "a plain re-run turned the old mini-screen kiosk back into the HDMI one"
KEPT=0
MINI=0 HDMI=1
keep_screen >/dev/null
[ "$MINI" = 0 ] || fail "--hdmi did not switch back"
MINI=0 HDMI=0 KIOSK=0
keep_screen >/dev/null
[ "$MINI" = 0 ] || fail "--no-kiosk still set up the mini screen"
KIOSK=1
echo 'ExecStart=/usr/bin/cage -s -- /usr/bin/chromium' >"$KIOSK_UNIT"
MINI=0 HDMI=0
keep_screen >/dev/null
[ "$MINI" = 0 ] || fail "an HDMI kiosk was moved to the mini screen"
rm -f "$KIOSK_UNIT"
keep_screen >/dev/null
[ "$MINI" = 0 ] || fail "a first install was put on the mini screen"

echo "kiosk-test: ok"
