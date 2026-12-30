#!/usr/bin/env bash
# setup.sh's network and robustness steps without a Pi (brief 0042): each step is eval'd alone, with apt, systemctl and
# friends as recorders. mDNS: avahi-daemon installed only when missing, always enabled, a hostname other than vega warned.
# Clock, journal, image prune and rollback: see below.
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
# shellcheck disable=SC2329 # called by the eval'd steps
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

# the journal: kept across reboots, capped at 100M, in vega.conf, which sorts after Raspberry Pi OS's
# 40-rpi-volatile-storage.conf (stability review P0 #5); a hand-made 90-vega.conf goes; journald restarted only on a change
rm -f "$W/ran"
echo '[Journal]' >"$W/root/journald.conf.d/90-vega.conf"
step_journald >/dev/null
grep -qx 'SystemMaxUse=100M' "$W/root/journald.conf.d/vega.conf" || fail "no journal ceiling"
grep -qx 'Storage=persistent' "$W/root/journald.conf.d/vega.conf" || fail "journal not kept across reboots"
[ "$(printf '%s\n' 40-rpi-volatile-storage.conf vega.conf | LC_ALL=C sort | tail -n1)" = vega.conf ] || fail "vega.conf does not sort last"
grep -qx "rm -f $W/root/journald.conf.d/90-vega.conf" "$W/ran" || fail "the stray 90-vega.conf is left: $(cat "$W/ran")"
grep -qx 'systemctl restart systemd-journald' "$W/ran" || fail "journald not restarted"
grep -qx 'journalctl --flush' "$W/ran" || fail "the journal in RAM not flushed to disk"
rm -f "$W/ran"
rm -f "$W/root/journald.conf.d/90-vega.conf" # run only records: the rm above did not happen
step_journald >/dev/null
! grep -q 'restart systemd-journald' "$W/ran" || fail "journald restarted on a re-run with nothing new"

# the weekly prune removes dangling images and build cache over 1 GB only: never -a, never volumes or `system prune`
eval "$(grep '^BUILDER_PRUNE=' "$ROOT/infra/pi/setup.sh")"
prune="$(sed -n '/vega-prune.service" 0644/,/^UNIT$/p' "$ROOT/infra/pi/setup.sh" | grep '^Exec' | sed "s|\$BUILDER_PRUNE|$BUILDER_PRUNE|")"
grep -qx 'ExecStart=/usr/bin/docker image prune -f' <<<"$prune" || fail "vega-prune does not run docker image prune -f: $prune"
grep -qx 'ExecStart=/usr/bin/docker builder prune -f --keep-storage 1GB' <<<"$prune" || fail "vega-prune does not cap the build cache: $prune"
# shellcheck disable=SC2016 # the literal line in setup.sh
grep -q 'run docker $BUILDER_PRUNE' "$ROOT/infra/pi/setup.sh" || fail "setup.sh's own prune does not cap the build cache"
! grep -Eq -- 'volume|system prune|( -a| --all)' <<<"$prune" || fail "vega-prune could remove more than dangling images"
grep -q 'enable --now .*vega-prune.timer' "$ROOT/infra/pi/setup.sh" || fail "vega-prune.timer never enabled"
for s in step_time_sync step_journald; do grep -qx "$s" "$ROOT/infra/pi/setup.sh" || fail "setup.sh never calls $s"; done

# rollback (stability review P1 #9): a deploy keeps the running images as :prev and their commit as VEGA_COMMIT_PREV; a
# re-run of the same commit keeps them; --rollback tags :prev back to :local and starts without building
cat >"$W/bin/compose-fake" <<FAKE
#!/usr/bin/env bash
case "\$*" in
  "ps -aq vega-brain") cat "$W/brain-id" 2>/dev/null ;;
  "ps -aq") [ -f "$W/brain-id" ] && echo "b1 m1" ;;
  "config --images") printf 'eclipse-mosquitto:2\nvega-brain:local\nvega-ui:local\n' ;;
  *) echo "compose \$* VEGA_COMMIT=\$VEGA_COMMIT" >>"$W/ran" ;;
esac
FAKE
cat >"$W/bin/docker" <<FAKE
#!/usr/bin/env bash
case "\$1 \$2" in
  "inspect --format") case "\$3" in *Config.Env*) echo "PATH=/bin"; echo "VEGA_COMMIT=\$(cat "$W/commit")" ;; *State*) printf 'eclipse-mosquitto:2 running unhealthy\nvega-brain:local %s\n' "\$(cat "$W/state")" ;; *) printf 'vega-brain:local sha256:new\neclipse-mosquitto:2 sha256:mq\nvega-vision:local sha256:gone\n' ;; esac ;;
  "image inspect") grep -qx "\$3" "$W/images" ;;
  tag*) echo "docker \$*" >>"$W/ran"; echo "\$3" >>"$W/images" ;;
esac
FAKE
chmod +x "$W/bin/"*
eval "$(sed -n '/^env_get() {/p; /^running_commit() {/,/^}/p; /^keep_images() {/,/^}/p; /^not_well() {/,/^}/p; /^step_well() {/,/^}/p; /^save_prev() {/,/^}/p; /^step_rollback() {/,/^}/p' "$ROOT/infra/pi/setup.sh")"
# shellcheck disable=SC2329 # called by the eval'd steps
run() { "$@"; } # the fakes record what ran
# shellcheck disable=SC2034 # read by the eval'd functions
COMPOSE=(compose-fake)
ENV_FILE="$W/env"
printf 'MQTT_UI_PASS=x\n' >"$ENV_FILE"
echo sha256:new >"$W/images" # sha256:gone is not there: its container outlived it
rm -f "$W/ran"
echo b1 >"$W/brain-id"
echo aaa111 >"$W/commit"
echo running healthy >"$W/state"
# shellcheck disable=SC2034 # read by the eval'd save_prev
VEGA_COMMIT=bbb222
save_prev >/dev/null
[ "$(cat "$W/ran")" = "docker tag sha256:new vega-brain:prev" ] || fail "running images not kept as :prev (ours only): $(cat "$W/ran")"
# (the line above also proves a running container whose image is gone is skipped, not a failed deploy)
grep -qx 'VEGA_COMMIT_PREV=aaa111' "$ENV_FILE" || fail "VEGA_COMMIT_PREV not recorded: $(cat "$ENV_FILE")"
echo bbb222 >"$W/commit"
rm -f "$W/ran"
out="$(save_prev)"
[ ! -f "$W/ran" ] || fail "a re-run of the same commit overwrote :prev: $(cat "$W/ran")"
grep -qx 'VEGA_COMMIT_PREV=aaa111' "$ENV_FILE" || fail "a re-run changed VEGA_COMMIT_PREV"
# a version that is not well (stopped, crash looping, unhealthy, not up yet) never takes the place of the one that was
for state in "exited none" "restarting unhealthy" "running unhealthy" "running starting"; do
  echo "$state" >"$W/state"
  VEGA_COMMIT=ccc333 save_prev >"$W/out"
  [ ! -f "$W/ran" ] || fail "a version that is '$state' replaced :prev: $(cat "$W/ran")"
  grep -q "not well: vega-brain ($state).*goes to aaa111" "$W/out" || fail "no word on what is not well: $(cat "$W/out")"
done
grep -qx 'VEGA_COMMIT_PREV=aaa111' "$ENV_FILE" || fail "a broken version was recorded as the previous one"
# setup.sh says "Done" only of a stack that runs well
# shellcheck disable=SC2034 # read by the eval'd step_well
DRY=0
# shellcheck disable=SC2329 # called by the eval'd step_well
sleep() { :; }
(step_well >/dev/null 2>"$W/out") && fail "a brain that never got healthy ended as a good deploy"
grep -q 'NOT WELL: vega-brain (running starting)' "$W/out" || fail "it does not say what is not well: $(cat "$W/out")"
grep -q -- '--rollback' "$W/out" || fail "it does not say the way back: $(cat "$W/out")"
echo running healthy >"$W/state"
(step_well >/dev/null 2>&1) || fail "a healthy stack was called not well"
unset -f sleep
grep -qx 'step_well' "$ROOT/infra/pi/setup.sh" || fail "setup.sh never calls step_well"
out="$(step_rollback)"
grep -qx 'docker tag sha256:new vega-brain:next' "$W/ran" || fail "rollback did not keep what it left as :next: $(cat "$W/ran")"
grep -qx 'VEGA_COMMIT_NEXT=bbb222' "$ENV_FILE" || fail "VEGA_COMMIT_NEXT not recorded: $(cat "$ENV_FILE")"
grep -qx 'docker tag vega-brain:prev vega-brain:local' "$W/ran" || fail "rollback did not retag :prev: $(cat "$W/ran")"
! grep -q 'mosquitto\|vega-ui:prev' "$W/ran" || fail "rollback touched an image without :prev"
grep -qx 'compose up -d --no-build VEGA_COMMIT=aaa111' "$W/ran" || fail "rollback did not start the old images without a build: $(cat "$W/ran")"
grep -q 'no vega-ui:prev' <<<"$out" || fail "no note for an image without :prev"
echo aaa111 >"$W/commit" # rolled back: a second --rollback must not call the old images the next ones
rm -f "$W/ran"
step_rollback >/dev/null
! grep -q ':next' "$W/ran" || fail "a second rollback overwrote :next: $(cat "$W/ran")"
: >"$W/images"
(step_rollback >/dev/null 2>&1) && fail "rollback with no :prev images went ahead"
rm -f "$W/brain-id" "$W/ran"
save_prev >/dev/null
[ ! -f "$W/ran" ] || fail "nothing running, yet something was tagged"
grep -qx '  step_rollback' "$ROOT/infra/pi/setup.sh" || fail "setup.sh never calls step_rollback"
order="$(sed -n '/^step_stack() {/,/^}/p' "$ROOT/infra/pi/setup.sh" | grep -oE '^  (pull_images|save_prev|run "\$\{COMPOSE\[@\]\}" up)' | tr -d ' ' | paste -sd' ')"
# shellcheck disable=SC2016 # the literal code
[ "$order" = 'pull_images save_prev run"${COMPOSE[@]}"up' ] || fail "save_prev must run after the images are there and before they start: $order"

# images from CI (stability review P1 #10): pulled by full commit sha and tagged :local; waited for only while a commit on
# origin/main is not published yet; built here with --build or local changes only: an image that cannot be pulled stops the deploy
# image inspect prints $W/img/<name with / and : as _>.<format: rev or content>, and fails for an image not there
mkdir -p "$W/img"
cat >"$W/bin/docker" <<FAKE
#!/usr/bin/env bash
case "\$1" in
  image)
    f="$W/img/\$(printf %s "\${@: -1}" | tr '/:' '__')"
    case "\$4" in *revision*) f="\$f.rev" ;; *) f="\$f.content" ;; esac
    cat "\$f" 2>/dev/null ;;
  pull)
    n=\$(cat "$W/pulls" 2>/dev/null || echo 0); echo \$((n + 1)) >"$W/pulls"
    if [ "\$n" -lt "\$(cat "$W/unpublished")" ]; then echo "\$(cat "$W/pull-error")" >&2; exit 1; fi
    echo "docker \$*" >>"$W/ran" ;;
  *) echo "docker \$*" >>"$W/ran" ;;
esac
FAKE
chmod +x "$W/bin/docker"
eval "$(sed -n '/^TO_BUILD=()/p; /^REVISION=/p; /^image_content() {/,/^}/p; /^pull_images() {/,/^}/p' "$ROOT/infra/pi/setup.sh")"
# shellcheck disable=SC2329 # called by the eval'd pull_images
running_commit() { cat "$W/commit"; }
echo aaa111 >"$W/commit"
# shellcheck disable=SC2329
repo_git() {
  case "$*" in
    "rev-parse HEAD") echo 0123456789abcdef0123456789abcdef01234567 ;;
    status*) cat "$W/dirty" ;;
    merge-base*) [ -f "$W/onmain" ] ;;
  esac
}
# shellcheck disable=SC2329
sleep() { echo "sleep $*" >>"$W/ran"; }
# shellcheck disable=SC2034 # read by the eval'd pull_images
REGISTRY=ghcr.io/owner PULL_WAIT=900 BUILD=0 DRY=0
pull_case() { # <times unpublished> <error> : runs pull_images vega-brain vega-ui with fresh records
  echo "$1" >"$W/unpublished"
  echo "$2" >"$W/pull-error"
  rm -f "$W/ran" "$W/pulls"
  touch "$W/ran"
  pull_images "${@:3}" >"$W/out" 2>&1
}
stops() { # <why> <pull_case arguments> : the deploy ends there, nothing built or tagged
  if (pull_case "${@:2}"); then fail "$1: went on (${TO_BUILD[*]})"; fi
  ! grep -q "docker tag" "$W/ran" || fail "$1: tagged an image: $(cat "$W/ran")"
  grep -q 'nothing was built, and what runs (aaa111) keeps running' "$W/out" || fail "$1: no word on it: $(cat "$W/out")"
}
sha=0123456789abcdef0123456789abcdef01234567
: >"$W/dirty"
touch "$W/onmain"
pull_case 0 "" vega-brain vega-ui
grep -qx "docker pull -q ghcr.io/owner/vega-brain:$sha" "$W/ran" || fail "brain not pulled by its full sha: $(cat "$W/ran")"
grep -qx "docker tag ghcr.io/owner/vega-brain:$sha vega-brain:local" "$W/ran" || fail "pulled image not tagged :local"
grep -qx "docker rmi ghcr.io/owner/vega-brain:$sha" "$W/ran" || fail "registry name kept: the replaced image never gets pruned"
grep -qx "docker tag ghcr.io/owner/vega-ui:$sha vega-ui:local" "$W/ran" || fail "ui not pulled"
! grep -q mosquitto "$W/ran" || fail "pulled an image that is not ours"
[ "${#TO_BUILD[@]}" = 0 ] || fail "built although pulled: ${TO_BUILD[*]}"
# only the services asked for (--restore needs the brain alone)
pull_case 0 "" vega-brain
! grep -q vega-ui "$W/ran" || fail "pulled a service not asked for"
# a commit on main CI is still building: waited for, then pulled
pull_case 2 "Error response from daemon: manifest unknown" vega-brain
[ "$(grep -c '^sleep 30$' "$W/ran")" = 2 ] || fail "did not wait for CI: $(cat "$W/ran")"
grep -qx "docker tag ghcr.io/owner/vega-brain:$sha vega-brain:local" "$W/ran" || fail "not pulled after the wait"
# the Pi's docker 29 (containerd image store) words it differently
pull_case 2 "Error response from daemon: failed to resolve reference \"ghcr.io/owner/vega-brain:$sha\": ghcr.io/owner/vega-brain:$sha: not found" vega-brain
[ "$(grep -c '^sleep 30$' "$W/ran")" = 2 ] || fail "did not wait for CI on docker 29's 'not found': $(cat "$W/ran")"
# ... but not for ever
PULL_WAIT=0 stops "the wait ran out" 99 "Error response from daemon: manifest unknown" vega-brain
# no network (or denied): never four builds on the SD card by surprise, and no wait
stops "no network" 99 "dial tcp: lookup ghcr.io: no such host" vega-brain vega-ui
! grep -q sleep "$W/ran" || fail "waited without a network"
grep -q 'no such host' "$W/out" || fail "the pull error is not shown"
# ... but the images that are here do: a re-run of the commit that runs (its unchanged images carry an older label)
echo "${sha:0:12}" >"$W/commit"
echo old | tee "$W/img/vega-brain_local.rev" >"$W/img/vega-brain_local.content"
pull_case 99 "dial tcp: lookup ghcr.io: no such host" vega-brain
[ "${#TO_BUILD[@]}" = 0 ] || fail "built what already runs"
grep -q 'is what runs here: keeping its image' "$W/out" || fail "no word on the image kept: $(cat "$W/out")"
echo aaa111 >"$W/commit"
rm -f "$W/img/vega-brain_local."*
# ... and coming forward after --rollback: its :next images, no pull; not when they are another commit's
echo '[]' >"$W/img/vega-brain_next.rev"
cp "$W/img/vega-brain_next.rev" "$W/img/vega-brain_next.content"
echo "VEGA_COMMIT_NEXT=${sha:0:12}" >"$ENV_FILE"
pull_case 99 "dial tcp: lookup ghcr.io: no such host" vega-brain
[ "$(cat "$W/ran")" = "docker tag vega-brain:next vega-brain:local" ] || fail ":next not used: $(cat "$W/ran")"
echo "VEGA_COMMIT_NEXT=bbb222" >"$ENV_FILE"
stops ":next of another commit" 99 "dial tcp: lookup ghcr.io: no such host" vega-brain
rm -f "$W/img/vega-brain_next."*
# a commit that is not on main (a branch): CI never publishes it, so no wait
rm -f "$W/onmain"
stops "a branch commit" 99 "Error response from daemon: manifest unknown" vega-brain
! grep -q sleep "$W/ran" || fail "waited for a commit CI never builds"
touch "$W/onmain"
# local changes, --build: built here, nothing pulled
echo " M brain/src/x.ts" >"$W/dirty"
pull_case 0 "" vega-brain vega-ui
! grep -q pull "$W/ran" || fail "pulled CI's image over local changes"
[ "${TO_BUILD[*]}" = "vega-brain vega-ui" ] || fail "local changes not built: ${TO_BUILD[*]}"
: >"$W/dirty"
BUILD=1 pull_case 0 "" vega-brain
! grep -q pull "$W/ran" || fail "--build pulled"
[ "${TO_BUILD[*]}" = vega-brain ] || fail "--build did not build"
# --dry-run changes nothing
DRY=1 pull_case 0 "" vega-brain
[ ! -s "$W/ran" ] || fail "dry run pulled or tagged: $(cat "$W/ran")"
# the slow SD card (2026-12-24): an image already at this commit is not pulled again; a pulled one with the same layers and
# run settings as the one here (only CI's commit label differs) is dropped, so compose keeps its container running
echo "$sha" >"$W/img/vega-brain_local.rev"
pull_case 0 "" vega-brain vega-ui
! grep -q "pull -q ghcr.io/owner/vega-brain" "$W/ran" || fail "pulled an image already at this commit"
grep -q "vega-brain: 0123456789ab is already here" "$W/out" || fail "no word on the image kept: $(cat "$W/out")"
grep -qx "docker tag ghcr.io/owner/vega-ui:$sha vega-ui:local" "$W/ran" || fail "the other image not pulled"
echo 0000000000000000000000000000000000000000 >"$W/img/vega-brain_local.rev"
echo '["sha256:a"] ["NODE_ENV=production"] null ["node","dist/main.js"]' >"$W/img/vega-brain_local.content"
cp "$W/img/vega-brain_local.content" "$W/img/ghcr.io_owner_vega-brain_$sha.content"
pull_case 0 "" vega-brain
grep -qx "docker pull -q ghcr.io/owner/vega-brain:$sha" "$W/ran" || fail "an image at another commit not pulled"
! grep -q "docker tag" "$W/ran" || fail "an unchanged image replaced the one here: its container would be recreated"
grep -qx "docker rmi ghcr.io/owner/vega-brain:$sha" "$W/ran" || fail "the unchanged pulled image kept its name"
grep -q "vega-brain: unchanged in 0123456789ab" "$W/out" || fail "no word on the unchanged image: $(cat "$W/out")"
echo '["sha256:a","sha256:b"] ["NODE_ENV=production"] null ["node","dist/main.js"]' >"$W/img/ghcr.io_owner_vega-brain_$sha.content"
pull_case 0 "" vega-brain
grep -qx "docker tag ghcr.io/owner/vega-brain:$sha vega-brain:local" "$W/ran" || fail "a changed image not tagged :local"
rm -f "$W/img/vega-brain_local."*
pull_case 0 "" vega-brain
grep -qx "docker tag ghcr.io/owner/vega-brain:$sha vega-brain:local" "$W/ran" || fail "first pull (no image here) not tagged"
# shellcheck disable=SC2016 # the literal code
grep -q 'image inspect --format "$REVISION" "$name"' "$ROOT/infra/pi/setup.sh" || fail "pull_images no longer checks the commit label"
# shellcheck disable=SC2016 # the literal workflow line
grep -q 'org.opencontainers.image.revision=${{ github.sha }}' "$ROOT/.github/workflows/ci.yml" || fail "CI no longer labels the images with their commit: pull_images reads that label"
# shellcheck disable=SC2016 # the literal lines in setup.sh
grep -qx '  if \[ "${#TO_BUILD\[@\]}" -gt 0 \]; then run "${COMPOSE\[@\]}" build "${TO_BUILD\[@\]}"; fi' "$ROOT/infra/pi/setup.sh" || fail "step_stack does not build --build or local changes"
# shellcheck disable=SC2016
grep -qx '  run "${COMPOSE\[@\]}" up -d --no-build "${fresh\[@\]}"' "$ROOT/infra/pi/setup.sh" || fail "step_stack still builds everything"
grep -qx '  pull_images vega-brain' "$ROOT/infra/pi/setup.sh" || fail "--restore builds the brain instead of pulling it"

# the slow SD card: daemon.json gets one download at a time, merged into what is there; docker reloaded (never restarted:
# that stops the stack) only when it changed; the dirty-page ceiling written and applied once
eval "$(sed -n '/^DIRTY_CONF=/p; /^step_docker_io() {/,/^}/p' "$ROOT/infra/pi/setup.sh" | sed "s|/etc/|$W/etc/|g")"
mkdir -p "$W/etc/docker" "$W/etc/sysctl.d"
cat >"$W/bin/systemctl" <<'FAKE'
#!/usr/bin/env bash
[ "$1" = is-active ]
FAKE
chmod +x "$W/bin/systemctl"
# shellcheck disable=SC2329 # called by the eval'd step
run() { echo "$*" >>"$W/ran"; }
json_is() { python3 -c 'import json, sys; sys.exit(json.load(open(sys.argv[1])) != json.loads(sys.argv[2]))' "$W/etc/docker/daemon.json" "$1"; }
# shellcheck disable=SC2034 # read by the eval'd steps
DRY=0
rm -f "$W/ran"
step_docker_io >/dev/null
json_is '{"max-concurrent-downloads": 1}' || fail "daemon.json: $(cat "$W/etc/docker/daemon.json")"
grep -qx 'systemctl reload docker' "$W/ran" || fail "docker not reloaded: $(cat "$W/ran")"
! grep -q 'restart' "$W/ran" || fail "docker restarted: every container would stop"
grep -qx "sysctl -q -p $W/etc/sysctl.d/90-vega-dirty.conf" "$W/ran" || fail "dirty-page ceiling not applied"
grep -qx 'vm.dirty_bytes = 16777216' "$W/etc/sysctl.d/90-vega-dirty.conf" || fail "no dirty-page ceiling"
grep -qx 'vm.dirty_background_bytes = 4194304' "$W/etc/sysctl.d/90-vega-dirty.conf" || fail "no background write-back threshold"
rm -f "$W/ran"
step_docker_io >/dev/null
! grep -q 'reload\|sysctl' "$W/ran" || fail "a re-run reloaded docker or sysctl again: $(cat "$W/ran")"
printf '{"log-level": "warn", "max-concurrent-downloads": 3}\n' >"$W/etc/docker/daemon.json"
step_docker_io >/dev/null
json_is '{"log-level": "warn", "max-concurrent-downloads": 1}' || fail "the owner's settings lost: $(cat "$W/etc/docker/daemon.json")"
printf '{oops\n' >"$W/etc/docker/daemon.json"
rm -f "$W/ran"
out="$(step_docker_io 2>&1)"
[ "$(cat "$W/etc/docker/daemon.json")" = '{oops' ] || fail "a broken daemon.json was overwritten"
grep -q 'not valid JSON' <<<"$out" || fail "no word on the broken daemon.json: $out"
! grep -q reload "$W/ran" 2>/dev/null || fail "docker reloaded with a broken daemon.json"
grep -qx 'step_docker_io' "$ROOT/infra/pi/setup.sh" || fail "setup.sh never calls step_docker_io"

# two deploys never overlap: the second stops at once and names the first; the lock goes with its holder
grep -qx 'take_lock' "$ROOT/infra/pi/setup.sh" || fail "setup.sh never takes the deploy lock"
# shellcheck disable=SC2016 # the literal code
[ "$(grep -nx 'take_lock' "$ROOT/infra/pi/setup.sh" | cut -d: -f1)" -lt "$(grep -n '^if \[ "\$ROLLBACK" = 1 \]' "$ROOT/infra/pi/setup.sh" | cut -d: -f1)" ] ||
  fail "--rollback runs before the deploy lock"
if command -v flock >/dev/null; then
  eval "$(sed -n '/^take_lock() {/,/^}/p' "$ROOT/infra/pi/setup.sh")"
  DEPLOY_LOCK="$W/deploy.lock"
  (take_lock && exec sleep 20) &
  holder=$!
  for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$DEPLOY_LOCK" ] && break; command sleep 0.2; done # sleep is a fake above
  out="$( (take_lock) 2>&1)" && fail "a second deploy was let in"
  grep -q "another setup.sh is running (pid $$" <<<"$out" || fail "the message does not name the running deploy: $out"
  grep -q 'wait for it to finish' <<<"$out" || fail "the message does not say what to do: $out"
  (DRY=1 take_lock) || fail "a dry run waited for the lock"
  kill "$holder"
  wait "$holder" 2>/dev/null || true
  (take_lock) || fail "the lock outlived the deploy that held it"
else
  echo "setup-net-test: no flock here, the deploy lock is checked in CI"
fi

echo "setup-net-test: ok"
