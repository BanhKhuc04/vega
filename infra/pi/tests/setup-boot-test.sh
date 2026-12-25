#!/usr/bin/env bash
# setup.sh's boot-time settings without a Pi (stability review P2 #14, #15), each step eval'd alone with fakes on PATH:
# the memory cgroup goes on the kernel command line only once vega-voice's limit is raised, once, with a reboot note;
# the root ext4 is set to remount read-only on errors through tune2fs, idempotently, and ROOT_FS_ERRORS=continue undoes it.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/bin" "$W/pi"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}
eval "$(sed -n '/^env_get() {/p; /^run() {/,/^}/p; /^step_memory_cgroup() {/,/^}/p; /^limits_missing() {/,/^}/p; /^step_root_errors() {/,/^}/p' "$ROOT/infra/pi/setup.sh")"
say() { :; }
# shellcheck disable=SC2034 # read by the eval'd steps
DRY=0

# --- memory cgroup -------------------------------------------------------------------------------------------------------
# shellcheck disable=SC2034 # read by the eval'd step
CMDLINE="$W/cmdline.txt"
# shellcheck disable=SC2034 # read by the eval'd step
CGROUP_CTL="$W/controllers"
echo 'cpuset cpu io pids' >"$CGROUP_CTL"
HERE="$W/pi"
compose() { printf 'services:\n  vega-brain:\n    mem_limit: %s\n  vega-voice:\n    image: vega-voice:local\n    mem_limit: %s\n  vega-vision:\n    mem_limit: 384m\n' "${2:-256m}" "$1" >"$HERE/docker-compose.yml"; }
printf 'console=tty1 root=PARTUUID=abc-02 rootfstype=ext4 fsck.repair=yes rootwait cgroup_disable=memory\n' >"$CMDLINE"
compose 512m
out="$(step_memory_cgroup 2>&1)"
! grep -q cgroup_enable "$CMDLINE" || fail "turned the cgroup on with vega-voice at 512m"
grep -q 'under the 768 MB' <<<"$out" || fail "no note about the limit: $out"
compose 768m 160m
out="$(step_memory_cgroup 2>&1)"
! grep -q cgroup_enable "$CMDLINE" || fail "turned the cgroup on with vega-brain at 160m"
grep -q "vega-brain's mem_limit is 160 MB, under the 256 MB" <<<"$out" || fail "no note about the brain's limit: $out"
compose 768m
out="$(step_memory_cgroup)"
[ "$(cat "$CMDLINE")" = 'console=tty1 root=PARTUUID=abc-02 rootfstype=ext4 fsck.repair=yes rootwait cgroup_disable=memory cgroup_enable=memory' ] ||
  fail "cmdline.txt not one line ending in cgroup_enable=memory: $(cat "$CMDLINE")"
grep -q 'NEEDS A REBOOT.*this script once more' <<<"$out" || fail "no reboot note: $out"
[ -f "$CMDLINE.before-vega" ] || fail "no copy of the old cmdline.txt"
[ "$(wc -l <"$CMDLINE")" = 1 ] || fail "cmdline.txt is not one line"
out="$(step_memory_cgroup)"
[ "$(grep -o cgroup_enable=memory "$CMDLINE" | wc -l)" = 1 ] || fail "a re-run added the word again"
grep -q 'needs a reboot' <<<"$out" || fail "a re-run before the reboot does not say it is still needed: $out"
echo 'cpuset cpu io memory pids' >"$CGROUP_CTL"
out="$(step_memory_cgroup)"
grep -q '^   on: ' <<<"$out" || fail "after the reboot it is not reported on: $out"
grep -qx '^step_memory_cgroup$' "$ROOT/infra/pi/setup.sh" || fail "setup.sh never calls step_memory_cgroup"
grep -qx '    mem_limit: 768m' <<<"$(sed -n '/^  vega-voice:/,/^  [a-z]/p' "$ROOT/infra/pi/docker-compose.yml")" || fail "the repo's vega-voice limit is not 768m"
grep -qx '    mem_limit: 256m' <<<"$(sed -n '/^  vega-brain:/,/^  [a-z]/p' "$ROOT/infra/pi/docker-compose.yml")" || fail "the repo's vega-brain limit is not 256m"

# containers created while the cgroup was off have no limit (Docker recorded 0): the next run recreates them, once
compose-fake() { [ ! -f "$W/none" ] && printf 'c1\nc2\n'; }
# shellcheck disable=SC2329 # called by the eval'd limits_missing
docker() { cat "$W/limits"; }
# shellcheck disable=SC2034 # read by the eval'd limits_missing
COMPOSE=(compose-fake)
printf '268435456\n0\n' >"$W/limits"
limits_missing || fail "a container without its limit was not noticed"
echo 'cpuset cpu io pids' >"$CGROUP_CTL"
! limits_missing || fail "would recreate the containers although the cgroup is still off"
echo 'cpuset cpu io memory pids' >"$CGROUP_CTL"
printf '268435456\n67108864\n' >"$W/limits"
! limits_missing || fail "would recreate containers that have their limits"
touch "$W/none"
! limits_missing || fail "nothing runs, yet something would be recreated"
unset -f docker
# a service without mem_limit would be recreated at every deploy
[ "$(sed -n '/^services:/,/^volumes:/p' "$ROOT/infra/pi/docker-compose.yml" | grep -cE '^  [a-z-]+:$')" = "$(grep -c '^    mem_limit: ' "$ROOT/infra/pi/docker-compose.yml")" ] ||
  fail "a service in docker-compose.yml has no mem_limit"

# --- root file system errors ---------------------------------------------------------------------------------------------
touch "$W/root-dev"
cat >"$W/bin/findmnt" <<FAKE
#!/usr/bin/env bash
case "\$*" in
  "-no SOURCE /") echo "$W/root-dev" ;;
  "-no FSTYPE /") cat "$W/fstype" ;;
  "-no OPTIONS /") cat "$W/options" ;;
esac
FAKE
cat >"$W/bin/tune2fs" <<FAKE
#!/usr/bin/env bash
if [ "\$1" = -l ]; then echo "Errors behavior:          \$(cat "$W/behavior")"; exit 0; fi
echo "tune2fs \$*" >>"$W/ran"
case "\$2" in remount-ro) echo "Remount read-only" ;; continue) echo Continue ;; esac >"$W/behavior"
FAKE
chmod +x "$W/bin/"*
PATH="$W/bin:$PATH"
ENV_FILE="$W/env"
echo ext4 >"$W/fstype"
echo rw,noatime >"$W/options"
echo Continue >"$W/behavior"
: >"$ENV_FILE"
step_root_errors >/dev/null
[ "$(cat "$W/ran")" = "tune2fs -e remount-ro $W/root-dev" ] || fail "root not set to remount-ro by default: $(cat "$W/ran" 2>/dev/null)"
rm -f "$W/ran"
step_root_errors >/dev/null
[ ! -f "$W/ran" ] || fail "a re-run called tune2fs again"
echo ROOT_FS_ERRORS=continue >"$ENV_FILE"
step_root_errors >/dev/null
[ "$(cat "$W/ran")" = "tune2fs -e continue $W/root-dev" ] || fail "ROOT_FS_ERRORS=continue did not go back"
rm -f "$W/ran"
echo ROOT_FS_ERRORS=panic >"$ENV_FILE"
out="$(step_root_errors 2>&1)"
[ ! -f "$W/ran" ] || fail "an unknown ROOT_FS_ERRORS reached tune2fs"
grep -q 'only remount-ro or continue' <<<"$out" || fail "no note for a bad value: $out"
: >"$ENV_FILE"
echo rw,errors=continue >"$W/options"
out="$(step_root_errors 2>&1)"
grep -q 'warning: /etc/fstab' <<<"$out" || fail "no warning when fstab overrides it: $out"
echo btrfs >"$W/fstype"
rm -f "$W/ran"
out="$(step_root_errors)"
[ ! -f "$W/ran" ] || fail "tune2fs ran on a file system that is not ext4"
grep -q skipped <<<"$out" || fail "no skip note for a file system that is not ext4"
grep -qx '^step_root_errors$' "$ROOT/infra/pi/setup.sh" || fail "setup.sh never calls step_root_errors"
grep -qx 'ROOT_FS_ERRORS=remount-ro' "$ROOT/infra/pi/.env.example" || fail ".env.example has no ROOT_FS_ERRORS"

echo "setup-boot-test: ok"
