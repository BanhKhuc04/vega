#!/usr/bin/env bash
# VEGA on a Raspberry Pi 3 or 4 (Raspberry Pi OS Lite, 64-bit). Safe to run again: every step checks first.
#
#   sudo ./infra/pi/setup.sh               # Docker, zram, secrets, stack, Chromium kiosk
#   sudo ./infra/pi/setup.sh --no-kiosk    # everything except the kiosk
#   sudo ./infra/pi/setup.sh --mini-screen # the 2.8" SPI screen and the knob, drawn by vega-mini (docs/mini-screen.md)
#   sudo ./infra/pi/setup.sh --hdmi        # back from the mini screen to HDMI (a plain re-run keeps the screen in use)
#   ./infra/pi/setup.sh --dry-run          # print what would be done, change nothing
#   sudo ./infra/pi/setup.sh --restore vega-YYYYMMDD-HHMMSS.tar.gz.age   # rebuild from a backup (M8, docs/pi-setup.md)
#   sudo ./infra/pi/setup.sh --rollback    # back to the images that ran before the last deploy, no build (docs/pi-setup.md)
#   sudo ./infra/pi/setup.sh --build       # build the images on this Pi instead of pulling CI's: nothing else builds a clean checkout
#
# Written and syntax-checked off the Pi; the first real run is the owner's (see docs/pi-setup.md).
set -euo pipefail

DRY=0
KIOSK=1
MINI=0
HDMI=0
RESTORE=""
ROLLBACK=0
BUILD=0
want_restore=0
for arg in "$@"; do
  if [ "$want_restore" = 1 ]; then
    RESTORE="$arg"
    want_restore=0
    continue
  fi
  case "$arg" in
    --dry-run) DRY=1 ;;
    --no-kiosk) KIOSK=0 ;;
    --mini-screen) MINI=1 ;;
    --hdmi) HDMI=1 ;;
    --restore) want_restore=1 ;;
    --rollback) ROLLBACK=1 ;;
    --build) BUILD=1 ;;
    -h | --help)
      sed -n '2,13p' "$0"
      exit 0
      ;;
    *)
      echo "unknown option: $arg" >&2
      exit 2
      ;;
  esac
done
if [ "$want_restore" = 1 ] || { [ -n "$RESTORE" ] && [ ! -f "$RESTORE" ]; }; then
  echo "--restore needs an existing backup file (vega-*.tar.gz.age)" >&2
  exit 2
fi
if [ -n "$RESTORE" ]; then RESTORE="$(cd "$(dirname "$RESTORE")" && pwd)/$(basename "$RESTORE")"; fi

if [ "$MINI" = 1 ] && [ "$HDMI" = 1 ]; then
  echo "--mini-screen and --hdmi: pick one" >&2
  exit 2
fi
KIOSK_UNIT=/etc/systemd/system/vega-kiosk.service
MINI_UNIT=/etc/systemd/system/vega-mini.service
# The plain re-run the docs ask for after `git pull` keeps the screen in use (finding 73): without this it would turn the
# mini screen off and start the HDMI kiosk. --hdmi switches back on purpose. A box from before vega-mini ran the mini page
# in the kiosk (vega-kiosk-mini): it counts as a mini screen too.
KEPT=0 # the mini screen was already set up: its driver is loaded, so vega-mini may start and no reboot is needed
keep_screen() {
  if [ "$KIOSK" = 1 ] && [ "$MINI" = 0 ] && [ "$HDMI" = 0 ] && { [ -f "$MINI_UNIT" ] || grep -qs vega-kiosk-mini "$KIOSK_UNIT"; }; then
    MINI=1
    KEPT=1
    echo "   the mini screen is in use: keeping it (--hdmi to switch back to HDMI)"
  fi
}
keep_screen

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$HERE/.env"
COMPOSE=(docker compose -f "$HERE/docker-compose.yml" --env-file "$ENV_FILE")
KIOSK_URL="${KIOSK_URL:-http://localhost:8080/?quality=css&player=1}" # player: music plays here by itself (brief 0031)
# the kiosk's Chromium loads third-party pages (YouTube embeds, map tiles): its own system user, no sudo, no docker group
# (finding 74). Never the admin who ran sudo: on Raspberry Pi OS that user has passwordless sudo, one step from root.
# vega-mini runs as the same user: it needs the same screen and input groups and nothing more.
KIOSK_USER="${KIOSK_USER:-vega-kiosk}"

say() { printf '\n==> %s\n' "$*"; }
run() {
  if [ "$DRY" = 1 ]; then
    printf '   [dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

# write_if_changed <path> <mode> : content on stdin. Returns 0 if the file changed.
write_if_changed() {
  local path="$1" mode="$2" tmp
  tmp="$(mktemp)"
  cat >"$tmp"
  if [ -f "$path" ] && cmp -s "$tmp" "$path"; then
    rm -f "$tmp"
    return 1
  fi
  if [ "$DRY" = 1 ]; then
    printf '   [dry-run] would write %s\n' "$path"
    rm -f "$tmp"
    return 0
  fi
  install -m "$mode" "$tmp" "$path"
  rm -f "$tmp"
  return 0
}

need_root() {
  if [ "$DRY" = 0 ] && [ "$(id -u)" -ne 0 ]; then
    echo "run as root: sudo $0 $*" >&2
    exit 1
  fi
}

# Two deploys at once (a second ssh session, a re-run while the first still pulls) would pull, tag and recreate the same
# containers under each other, on a card that already stalls with one: one run at a time. The kernel drops the lock when
# the process ends, killed or not, so it never goes stale. /run, not /run/lock: that one is writable by every user.
DEPLOY_LOCK="${VEGA_DEPLOY_LOCK:-/run/vega-setup.lock}"
take_lock() {
  local pid
  [ "$DRY" = 0 ] || return 0
  exec 9<>"$DEPLOY_LOCK" # <> keeps the content: the holder's pid stays readable
  if ! flock -n 9; then
    pid="$(head -c 12 "$DEPLOY_LOCK" | tr -cd 0-9)"
    echo "another setup.sh is running (pid ${pid:-?}, started $(ps -o lstart= -p "${pid:-0}" 2>/dev/null || echo '?')):" >&2
    echo "wait for it to finish, then run this again" >&2
    exit 1
  fi
  printf '%s\n' "$$" >"$DEPLOY_LOCK"
}

random_hex() { openssl rand -hex 16; }
# the build cache's ceiling, here and in the weekly vega-prune timer
BUILDER_PRUNE="builder prune -f --keep-storage 1GB"
UNITS=/etc/systemd/system
RESTORED=""

env_get() { sed -n "s/^$1=//p" "$ENV_FILE" | head -n1; }
# the owner's checkout, read as root
repo_git() { git -c safe.directory='*' -C "$HERE/../.." "$@"; }
# where CI pushes the Pi's images (ci.yml, job images); a fork sets its own: sudo VEGA_REGISTRY=ghcr.io/<owner> ./setup.sh
REGISTRY="${VEGA_REGISTRY:-ghcr.io/banhkhuc04}"
PULL_WAIT="${VEGA_PULL_WAIT:-900}" # seconds to wait for CI to publish the images of a commit on main (it takes ~5-10 min)

step_packages() {
  say "Base packages"
  run apt-get update -y
  # age encrypts the backups, rclone copies one off the Pi (M8)
  run apt-get install -y ca-certificates curl openssl age rclone
}

# The ESP32 boards find this Pi as vega.local (brief 0042: MQTT_HOST in firmware/include/secrets.h), so a new router or a
# new DHCP address needs no reflash. avahi answers for <hostname>.local; Raspberry Pi OS ships it, a minimal image may not.
step_mdns() {
  say "mDNS: this Pi answers as $(hostname).local (the ESP32 boards' MQTT_HOST)"
  if dpkg -s avahi-daemon >/dev/null 2>&1; then
    echo "   avahi-daemon installed"
  else
    run apt-get install -y --no-install-recommends avahi-daemon
  fi
  run systemctl enable --now avahi-daemon
  if [ "$(hostname)" != vega ]; then
    echo "   the hostname is $(hostname), not vega: set MQTT_HOST \"$(hostname).local\" on the boards, or rename this Pi (raspi-config)"
  fi
}

step_docker() {
  say "Docker"
  if command -v docker >/dev/null 2>&1; then
    echo "   docker already installed: $(docker --version)"
  else
    run sh -c 'curl -fsSL https://get.docker.com | sh'
  fi
  if ! docker compose version >/dev/null 2>&1; then
    run apt-get install -y docker-compose-plugin
  fi
  run systemctl enable --now docker
}

# A Pi has no clock that runs while it is off: until NTP answers it boots with the time saved at shutdown, and containers
# started then log and schedule with it (brief 0042: logs 15 hours off for the first two minutes). dockerd waits for
# time-sync.target, which systemd-time-wait-sync holds until the kernel clock is synchronised. That wait is bounded: with
# no internet the stack must still start (the door, the plant and the mini screen work offline), so after 3 minutes the
# wait gives up and docker starts with the clock it has.
step_time_sync() {
  say "Clock: Docker starts after NTP has set the time (at most 3 min wait)"
  local changed=0
  # Debian ships it with systemd-timesyncd; a Pi on chrony or ntpd has neither: nothing would hold time-sync.target
  if ! systemctl cat systemd-time-wait-sync.service >/dev/null 2>&1; then
    echo "   systemd-time-wait-sync not found (no systemd-timesyncd): skipped, containers may start with the saved clock"
    return
  fi
  run install -d -m 0755 /etc/systemd/system/docker.service.d /etc/systemd/system/systemd-time-wait-sync.service.d
  if write_if_changed /etc/systemd/system/docker.service.d/vega-time-sync.conf 0644 <<'UNIT'; then changed=1; fi
# managed by VEGA infra/pi/setup.sh (brief 0042)
# ordered only: time-sync.target is pulled in by the service that syncs the clock (systemd.special(7))
[Unit]
After=time-sync.target
UNIT
  if write_if_changed /etc/systemd/system/systemd-time-wait-sync.service.d/vega-timeout.conf 0644 <<'UNIT'; then changed=1; fi
# managed by VEGA infra/pi/setup.sh (brief 0042): no internet must not hold Docker back for ever
[Service]
TimeoutStartSec=3min
UNIT
  if [ "$changed" = 1 ]; then run systemctl daemon-reload; fi
  # takes effect at the next boot: restarting docker now would only stop the stack for nothing
  run systemctl enable systemd-time-wait-sync.service
}

# A deploy froze the Pi (2026-12-24): its 2018 SD card writes ~2 MB/s, and while the images unpacked a write waited 4.7 s
# on average, the kernel said dockerd was blocked for 120-241 s, and the brain took 41-98 s to answer. Two settings that
# do take effect here (docs/pi-setup.md, "Thẻ SD chậm"):
# - one layer downloaded at a time instead of 3. containerd already unpacks the layers of an image one by one (dockerd
#   gives it no unpack limit, so it does not unpack in parallel), and pull_images pulls one image at a time.
#   dockerd reads the setting again on a reload (SIGHUP): no container restarts.
# - at most 16 MB of written data waiting in RAM instead of 20 % of it (hundreds of MB). Whoever writes faster than the
#   card (containerd unpacking) is made to wait, not the brain's next fsync queued behind all of that.
# Not here, because it has no effect or harms: IOWriteBandwidthMax on docker/containerd (cgroup v2 charges buffered writes
# to a service only with the memory controller, off on this kernel without cgroup_enable=memory), and IOSchedulingClass
# or Nice on containerd (its shims and every container inherit them: the brain would be the one slowed down).
DIRTY_CONF=/etc/sysctl.d/90-vega-dirty.conf
step_docker_io() {
  say "Docker: one layer download at a time, at most 16 MB of writes waiting in RAM (slow SD card)"
  local f=/etc/docker/daemon.json json
  # merged into whatever is there: the owner may have other settings in it
  if ! json="$(python3 - "$f" <<'PY'
import json, os, sys
path = sys.argv[1]
conf = json.load(open(path)) if os.path.isfile(path) and os.path.getsize(path) else {}
conf["max-concurrent-downloads"] = 1
print(json.dumps(conf, indent=2, sort_keys=True))
PY
  )"; then
    echo "   $f is not valid JSON: left as it is (dockerd would not start with it either)" >&2
  else
    run install -d -m 0755 /etc/docker
    if write_if_changed "$f" 0644 <<<"$json" && systemctl is-active --quiet docker; then run systemctl reload docker; fi
  fi
  if write_if_changed "$DIRTY_CONF" 0644 <<'CONF'; then run sysctl -q -p "$DIRTY_CONF"; fi
# managed by VEGA infra/pi/setup.sh: the SD card writes ~2 MB/s, so 16 MB is ~8 s of waiting at most (docs/pi-setup.md)
vm.dirty_background_bytes = 4194304
vm.dirty_bytes = 16777216
CONF
}

# The 14 GB SD card was 82 % full (brief 0042): the journal gets a ceiling, and a weekly timer (step_timers) removes
# dangling Docker images and old build cache. Volumes (brain.db, the MQTT store) are never touched.
# The journal is kept across reboots (stability review P0 #5: a 4-hour outage left no logs): Raspberry Pi OS keeps it in RAM
# (40-rpi-volatile-storage.conf), and a later file in the same folder wins: vega.conf sorts after it.
step_journald() {
  say "Journal: kept across reboots, at most 100 MB on disk"
  local changed=0
  run install -d -m 0755 /etc/systemd/journald.conf.d
  if write_if_changed /etc/systemd/journald.conf.d/vega.conf 0644 <<'CONF'; then changed=1; fi
# managed by VEGA infra/pi/setup.sh (brief 0042, stability review P0 #5)
[Journal]
Storage=persistent
SystemMaxUse=100M
CONF
  # a stopgap made by hand on the Pi (2026-12-24): one file only, this one
  if [ -f /etc/systemd/journald.conf.d/90-vega.conf ]; then
    run rm -f /etc/systemd/journald.conf.d/90-vega.conf
    changed=1
  fi
  if [ "$changed" = 1 ]; then
    run systemctl restart systemd-journald
    run journalctl --flush # what is in RAM now goes to /var/log/journal
  fi
}

# Stability review P2 #14: Raspberry Pi OS boots with the memory cgroup off (cgroup_disable=memory), so no mem_limit in
# docker-compose.yml is applied and `docker stats` shows no RAM. It is turned on with cgroup_enable=memory, a later word on
# the kernel command line, at the next reboot. Limits first: vega-voice ran at 553 MB, so with its old 512m it would be
# OOM-killed again and again; this step refuses while its limit is under 768m, and vega-brain's under 256m (107 MB RSS
# before brain/src/disk.ts added a worker and an in-memory brain.db). No reboot here: the owner picks the moment.
CMDLINE="${CMDLINE:-}"
CGROUP_CTL="${CGROUP_CTL:-/sys/fs/cgroup/cgroup.controllers}" # the controllers the running kernel has
step_memory_cgroup() {
  say "Memory cgroup (container RAM limits)"
  local file="$CMDLINE" need svc min mb
  if [ -z "$file" ]; then file=/boot/firmware/cmdline.txt; [ -f "$file" ] || file=/boot/cmdline.txt; fi
  if [ ! -f "$file" ]; then
    echo "   no $file (not a Raspberry Pi?): skipped"
    return 0
  fi
  if grep -qw 'cgroup_enable=memory' "$file"; then
    if grep -qw memory "$CGROUP_CTL" 2>/dev/null; then
      echo "   on: the RAM limits of docker-compose.yml apply"
    else
      echo "   on from the next boot: needs a reboot (sudo reboot), then this script once more, before the RAM limits apply"
    fi
    return 0
  fi
  for need in vega-voice:768 vega-brain:256; do
    svc="${need%:*}" min="${need#*:}"
    mb="$(sed -n "/^  $svc:/,/^  [a-z]/p" "$HERE/docker-compose.yml" | sed -n 's/^ *mem_limit: *\([0-9]*\)m *$/\1/p')"
    if [ -z "$mb" ] || [ "$mb" -lt "$min" ]; then
      echo "   $svc's mem_limit is ${mb:-unknown} MB, under the $min MB it needs: left off (raise it first)" >&2
      return 0
    fi
  done
  [ -f "$file.before-vega" ] || run cp "$file" "$file.before-vega"
  # one line: the word goes at its end, after anything the firmware or the owner put there
  if [ "$DRY" = 1 ]; then
    echo "   [dry-run] would add cgroup_enable=memory to $file"
  else
    sed -i '1 s/[[:space:]]*$/ cgroup_enable=memory/' "$file"
  fi
  echo "   added cgroup_enable=memory to $file: NEEDS A REBOOT (sudo reboot), then this script once more: it recreates the containers with their RAM limits. Way back: remove that word."
}

# Stability review P2 #15: an error in the root ext4 file system remounts it read-only at once instead of writing on over
# damaged data (brain.db already copes with a disk it cannot write, and the health alert says so). It is the file system's
# own default (tune2fs -e), so it holds from now on, with no reboot and no fstab edit. Way back: ROOT_FS_ERRORS=continue in
# .env, then run setup.sh again.
step_root_errors() {
  say "Root file system: on an error, remount read-only"
  local want dev now
  want="$( [ -f "$ENV_FILE" ] && env_get ROOT_FS_ERRORS || true )"
  want="${want:-remount-ro}"
  case "$want" in
    remount-ro | continue) ;;
    *) echo "   ROOT_FS_ERRORS=$want in .env: only remount-ro or continue; left as it is" >&2; return 0 ;;
  esac
  dev="$(findmnt -no SOURCE / 2>/dev/null || true)"
  if [ "$(findmnt -no FSTYPE / 2>/dev/null || true)" != ext4 ] || [ ! -e "$dev" ]; then
    echo "   / is not on an ext4 device (${dev:-unknown}): skipped"
    return 0
  fi
  now="$(tune2fs -l "$dev" 2>/dev/null | sed -n 's/^Errors behavior: *//p')"
  case "$want:$now" in
    remount-ro:"Remount read-only" | continue:Continue) echo "   $dev already: $now" ;;
    *) run tune2fs -e "$want" "$dev" && echo "   $dev: errors=$want (was: ${now:-unknown})" ;;
  esac
  # a mount option wins over the file system's default
  if findmnt -no OPTIONS / | tr ',' '\n' | grep -q '^errors=' && ! findmnt -no OPTIONS / | tr ',' '\n' | grep -qx "errors=$want"; then
    echo "   warning: /etc/fstab mounts / with another errors= option, which wins over this one" >&2
  fi
}

step_zram() {
  say "zram swap (compressed swap in RAM)"
  # Raspberry Pi OS Trixie sets up zram itself (rpi-swap); zram-tools would then fail on the busy /dev/zram0
  if swapon --noheadings --show=NAME 2>/dev/null | grep -q zram || dpkg -s rpi-swap >/dev/null 2>&1; then
    echo "   provided by the OS, keeping it"
    if systemctl is-enabled zramswap >/dev/null 2>&1; then
      echo "   turning off the extra zramswap service an earlier run installed"
      run systemctl disable --now zramswap || true
      run systemctl reset-failed zramswap || true
    fi
    return
  fi
  run apt-get install -y zram-tools
  if write_if_changed /etc/default/zramswap 0644 <<'CONF'; then
# managed by VEGA infra/pi/setup.sh
ALGO=zstd
PERCENTAGE=50
CONF
    # swap helps a 1 GB Pi 3 but is not required: a failure here must not stop the install
    run systemctl restart zramswap || echo "   zram did not start, carrying on without it"
  fi
  run systemctl enable zramswap || true
}

step_env() {
  say "Secrets (.env, never committed)"
  if [ -f "$ENV_FILE" ]; then
    echo "   $ENV_FILE exists, keeping it"
    return
  fi
  if [ "$DRY" = 1 ]; then
    echo "   [dry-run] would create $ENV_FILE with random passwords"
    return
  fi
  local tmp
  tmp="$(mktemp)"
  while IFS= read -r line; do
    case "$line" in
      MQTT_*_PASS=change-me | CONSOLE_TOKEN=change-me) printf '%s=%s\n' "${line%%=*}" "$(random_hex)" ;;
      *) printf '%s\n' "$line" ;;
    esac
  done <"$HERE/.env.example" >"$tmp"
  install -m 600 "$tmp" "$ENV_FILE"
  rm -f "$tmp"
  echo "   created $ENV_FILE"
}

# A .env from before a milestone lacks its new settings: add them, with fresh random passwords and tokens.
step_env_upgrade() {
  say "New settings in .env"
  if [ "$DRY" = 1 ]; then
    echo "   [dry-run] would add the keys of .env.example missing from $ENV_FILE"
    return
  fi
  local line key added=0
  while IFS= read -r line; do
    case "$line" in '#'* | '') continue ;; esac
    key="${line%%=*}"
    if grep -q "^$key=" "$ENV_FILE"; then continue; fi
    case "$line" in
      MQTT_*_PASS=change-me | CONSOLE_TOKEN=change-me) printf '%s=%s\n' "$key" "$(random_hex)" >>"$ENV_FILE" ;;
      *) printf '%s\n' "$line" >>"$ENV_FILE" ;;
    esac
    echo "   added $key"
    added=1
  done <"$HERE/.env.example"
  if [ "$added" = 0 ]; then echo "   nothing new"; fi
}

# The backup key (M8): the public half stays in .env, the private half is shown once and kept only by the owner.
step_age_key() {
  say "Backup encryption key (age)"
  if [ "$DRY" = 1 ]; then
    echo "   [dry-run] would create an age key (if AGE_RECIPIENT is empty) and print its private half once"
    return
  fi
  if [ -n "$(env_get AGE_RECIPIENT)" ]; then
    echo "   AGE_RECIPIENT is set, keeping it"
    return
  fi
  local key pub
  key="$(mktemp -u)"
  age-keygen -o "$key" 2>/dev/null
  pub="$(sed -n 's/^# public key: //p' "$key")"
  sed -i "s|^AGE_RECIPIENT=.*|AGE_RECIPIENT=$pub|" "$ENV_FILE"
  echo
  echo "   ##########################################################################################"
  echo "   #  PRIVATE BACKUP KEY, shown only now. Save it in your password manager AND as a file on #"
  echo "   #  your PC (vega-backup-key.txt). Without it no backup can be read. It is not kept here. #"
  echo "   ##########################################################################################"
  sed 's/^/   /' "$key"
  echo
  shred -u "$key" 2>/dev/null || rm -f "$key"
}

# --restore, part 1: the old Pi's secrets (passwords, AI keys, Google token, backup key) before anything reads .env
step_restore_files() {
  say "Restore: decrypting $RESTORE"
  if [ "$DRY" = 1 ]; then
    echo "   [dry-run] would decrypt it and put back .env, brain.env, mosquitto/passwd"
    return
  fi
  local keyfile="${AGE_KEY:-}" f
  if [ -z "$keyfile" ]; then read -r -p "   Path of the private backup key file (vega-backup-key.txt): " keyfile; fi
  if [ ! -f "$keyfile" ]; then
    echo "   key file not found: $keyfile" >&2
    exit 1
  fi
  RESTORED="$(mktemp -d)"
  chmod 700 "$RESTORED"
  trap 'rm -rf "$RESTORED"' EXIT
  age -d -i "$keyfile" "$RESTORE" | tar -xzf - -C "$RESTORED"
  for f in .env brain.env mosquitto/passwd; do
    [ -f "$RESTORED/infra/$f" ] || continue
    if [ -f "$HERE/$f" ]; then cp "$HERE/$f" "$HERE/$f.before-restore"; fi
    install -m 600 "$RESTORED/infra/$f" "$HERE/$f"
    echo "   restored $f"
  done
  # rclone's config holds the Drive token: without it the rebuilt Pi stops copying backups off the Pi
  if [ -f "$RESTORED/infra/rclone.conf" ]; then
    local rconf="${RCLONE_CONFIG:-$(rclone config file 2>/dev/null | tail -n1)}"
    if [ -f "$rconf" ]; then cp "$rconf" "$rconf.before-restore"; fi
    install -d -m 700 "$(dirname "$rconf")"
    install -m 600 "$RESTORED/infra/rclone.conf" "$rconf"
    echo "   restored rclone.conf"
  fi
  # the new install may get another Tailscale address: find it again
  sed -i 's/^TAILSCALE_IP=.*/TAILSCALE_IP=/' "$ENV_FILE"
}

# --restore, part 2: brain.db (reminders, command log, cost ledger) into the brain's volume before the brain starts
step_restore_db() {
  if [ -z "$RESTORE" ]; then return 0; fi
  say "Restore: the brain's database"
  if [ "$DRY" = 1 ]; then
    echo "   [dry-run] would copy brain.db (and google-token.json) into the vega-brain volume"
    return
  fi
  local f
  pull_images vega-brain
  if [ "${#TO_BUILD[@]}" -gt 0 ]; then "${COMPOSE[@]}" build vega-brain; fi
  "${COMPOSE[@]}" create vega-brain
  if [ -f "$RESTORED/brain.db" ]; then
    # a second --restore finds the brain running from the first: copied under it, its old -wal would be read over the
    # restored file (SQLite does not check that a WAL belongs to it). Stop it, and keep the current db WITH its -wal and
    # -shm under one new name per run (<db>-wal keeps SQLite's pairing; an unclean stop has committed rows only there).
    # A move that fails stops here, before anything is copied over the live db.
    "${COMPOSE[@]}" stop vega-brain
    # shellcheck disable=SC2016 # $t and $x belong to the container's sh
    "${COMPOSE[@]}" run --rm --no-deps --entrypoint sh vega-brain -c \
      'set -e; cd /data; t=$(date +%Y%m%d-%H%M%S); if [ -f brain.db ]; then mv brain.db brain.db.before-restore-$t; for x in wal shm; do if [ -f brain.db-$x ]; then mv brain.db-$x brain.db.before-restore-$t-$x; fi; done; else rm -f brain.db-wal brain.db-shm; fi; for c in brain.db.corrupt-*; do if [ -e "$c" ]; then mv "$c" "brain.db.before-restore-$t-${c#brain.db.}"; fi; done' ||
      {
        echo "   could not set the current brain.db aside: nothing restored, the brain's db is untouched" >&2
        exit 1
      }
  fi
  for f in brain.db google-token.json; do
    [ -f "$RESTORED/$f" ] || continue
    chown 1000:1000 "$RESTORED/$f" # the brain runs as node (uid 1000)
    chmod 600 "$RESTORED/$f"
    "${COMPOSE[@]}" cp "$RESTORED/$f" "vega-brain:/data/$f"
    echo "   restored $f"
  done
}

# Nightly backup at 03:30 and the health report every minute (M8); the ops helper that restarts a container (brief 0034 O1)
step_timers() {
  say "Timers: backup every night at 03:30, health report every minute, dangling images and build cache weekly; ops helper"
  local changed=0
  if write_if_changed "$UNITS/vega-backup.service" 0644 <<UNIT; then changed=1; fi
# managed by VEGA infra/pi/setup.sh
[Unit]
Description=VEGA backup (infra/pi/backup.sh)
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=/bin/bash $HERE/backup.sh
UNIT
  if write_if_changed "$UNITS/vega-backup.timer" 0644 <<'UNIT'; then changed=1; fi
# managed by VEGA infra/pi/setup.sh
[Unit]
Description=VEGA backup every night

[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true
RandomizedDelaySec=5min

[Install]
WantedBy=timers.target
UNIT
  if write_if_changed "$UNITS/vega-health.service" 0644 <<UNIT; then changed=1; fi
# managed by VEGA infra/pi/setup.sh
[Unit]
Description=VEGA health report (infra/pi/health.sh)
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=/bin/bash $HERE/health.sh
UNIT
  if write_if_changed "$UNITS/vega-health.timer" 0644 <<'UNIT'; then changed=1; fi
# managed by VEGA infra/pi/setup.sh
[Unit]
Description=VEGA health report every minute

[Timer]
OnBootSec=2min
OnUnitActiveSec=1min
AccuracySec=5s

[Install]
WantedBy=timers.target
UNIT
  # dangling images only (what a rebuild leaves untagged): never -a, never volumes (brief 0042); build cache down to 1 GB
  # (stability review P0 #4: it had grown to 3 GB of the 16 GB card)
  if write_if_changed "$UNITS/vega-prune.service" 0644 <<UNIT; then changed=1; fi
# managed by VEGA infra/pi/setup.sh
[Unit]
Description=VEGA: remove dangling Docker images and build cache over 1 GB (never volumes)
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=/usr/bin/docker image prune -f
ExecStart=/usr/bin/docker $BUILDER_PRUNE
UNIT
  if write_if_changed "$UNITS/vega-prune.timer" 0644 <<'UNIT'; then changed=1; fi
# managed by VEGA infra/pi/setup.sh
[Unit]
Description=VEGA: remove dangling Docker images and old build cache every week

[Timer]
OnCalendar=Sun *-*-* 04:30:00
Persistent=true
RandomizedDelaySec=10min

[Install]
WantedBy=timers.target
UNIT
  if write_if_changed "$UNITS/vega-ops.service" 0644 <<UNIT; then changed=1; fi
# managed by VEGA infra/pi/setup.sh
[Unit]
Description=VEGA ops helper: restarts one container of a fixed list when the admin page asks (infra/pi/ops.sh)
After=docker.service
Requires=docker.service

[Service]
ExecStart=/bin/bash $HERE/ops.sh
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
UNIT
  if [ "$changed" = 1 ]; then run systemctl daemon-reload; fi
  run systemctl enable --now vega-backup.timer vega-health.timer vega-prune.timer
  # a new ops.sh or unit takes effect now
  run systemctl enable vega-ops.service
  run systemctl restart vega-ops.service
}

step_tailscale_ip() {
  say "Tailscale address (dashboard and MQTT WebSocket listen on localhost + Tailscale only)"
  if [ "$DRY" = 1 ]; then
    echo "   [dry-run] would set TAILSCALE_IP in $ENV_FILE from 'tailscale ip -4'"
    return
  fi
  grep -q '^TAILSCALE_IP=' "$ENV_FILE" || printf 'TAILSCALE_IP=\n' >>"$ENV_FILE"
  if [ -n "$(env_get TAILSCALE_IP)" ]; then
    echo "   TAILSCALE_IP=$(env_get TAILSCALE_IP), keeping it"
    return
  fi
  local ip=""
  if command -v tailscale >/dev/null 2>&1; then ip="$(tailscale ip -4 2>/dev/null | head -n1 || true)"; fi
  if [ -n "$ip" ]; then
    sed -i "s/^TAILSCALE_IP=.*/TAILSCALE_IP=$ip/" "$ENV_FILE"
    echo "   TAILSCALE_IP=$ip"
  else
    echo "   Tailscale not found: dashboard and WebSocket reachable from this Pi only (install Tailscale, then run again)"
  fi
}

step_tailscale_serve() {
  say "HTTPS inside the tailnet (tailscale serve): browsers only allow the microphone on HTTPS"
  local port
  port="$( [ -f "$ENV_FILE" ] && env_get UI_PORT || true )"
  port="${port:-8080}"
  if ! command -v tailscale >/dev/null 2>&1 || ! tailscale status >/dev/null 2>&1; then
    echo "   Tailscale not installed or not logged in: skipped (the dashboard stays http, the mic works on localhost only)"
    return
  fi
  if tailscale serve status 2>/dev/null | grep -q "127.0.0.1:$port"; then
    echo "   already serving:"
    tailscale serve status 2>/dev/null | sed 's/^/   /'
    return
  fi
  # tailnet only (serve, not funnel): nothing is opened to the internet
  if run tailscale serve --bg "http://127.0.0.1:$port"; then
    [ "$DRY" = 1 ] || tailscale serve status 2>/dev/null | sed 's/^/   /'
  else
    echo "   tailscale serve failed: turn on MagicDNS and HTTPS Certificates in the Tailscale admin console (DNS page), then run again"
  fi
}

# The Pi 3 log book (brief 0017 O9): the whole journal, containers included (docker-compose.yml logs there), copied to
# LOG_HOST over TCP so the last minutes before a crash survive this Pi. Forward only: the journal keeps the local copy.
step_log_forward() {
  say "Logs to the Pi 3 log book (LOG_HOST in .env)"
  local host tmp
  host="$( [ -f "$ENV_FILE" ] && env_get LOG_HOST || true )"
  if [ -z "$host" ]; then
    echo "   LOG_HOST is empty: logs stay on this Pi only"
    return
  fi
  run apt-get install -y --no-install-recommends rsyslog
  # Debian trixie's rsyslog package does not create it, and rsyslogd -N1 refuses the config without it
  run install -d -m 0700 /var/lib/rsyslog
  tmp="$(mktemp)"
  cat >"$tmp" <<EOF
# managed by VEGA infra/pi/setup.sh (brief 0017 O9): forwards the journal to the Pi 3, writes nothing here
global(workDirectory="/var/lib/rsyslog")
module(load="imjournal" StateFile="imjournal.state" IgnorePreviousMessages="on")
# While the Pi 3 is away the lines wait in the journal, not in RAM: at most 1000 are held here, then rsyslog stops reading
# (timeoutEnqueue, 23 days) and later goes on where it stopped. The journal drops its own oldest lines at its size limit.
main_queue(queue.type="LinkedList" queue.size="1000" queue.timeoutEnqueue="2000000000")
action(type="omfwd" target="$host" port="514" protocol="tcp" template="RSYSLOG_ForwardFormat"
       action.resumeRetryCount="-1" action.resumeInterval="10")
EOF
  if [ "$DRY" = 1 ] || rsyslogd -N1 -f "$tmp" >/dev/null 2>&1; then
    if write_if_changed /etc/rsyslog.conf 0644 <"$tmp"; then run systemctl restart rsyslog; fi
  else
    echo "   rsyslog refused the new config, keeping the old one:" >&2
    rsyslogd -N1 -f "$tmp" >&2 || true
  fi
  rm -f "$tmp"
  run systemctl enable --now rsyslog
  echo "   forwarding to $host:514 (TCP)"
}

step_brain_env() {
  say "Brain settings (brain.env: AI providers, budget; never committed)"
  if [ -f "$HERE/brain.env" ]; then
    echo "   $HERE/brain.env exists, keeping it"
  else
    run install -m 600 "$HERE/brain.env.example" "$HERE/brain.env"
  fi
}

step_mosquitto_users() {
  say "Mosquitto users"
  if [ "$DRY" = 1 ]; then
    echo "   [dry-run] would (re)build mosquitto/passwd for users brain, ui, plant, door, ac, health, phone, watch, agent, zigbee, ble, ops from .env"
    return
  fi
  local pw="$HERE/mosquitto/passwd" user key
  # built aside and swapped in whole: a run that stops halfway (full disk, docker restarting, Ctrl-C) must not leave the
  # live file with only the first users, which locks the rest out at the next mosquitto start
  # the passwords go in through a 0600 file that mosquitto_passwd -U hashes in place, never on its command line (-b), which
  # ps shows to every local user (finding 73b); printf is a builtin, so they are on no command line here either
  # -U reads "user:password" lines: a ':' in a password would cut it short, and the client could no longer sign in. And
  # docker compose reads the same .env with dotenv rules ($ interpolated, quotes removed, " #" a comment), as do the Pi 3's
  # EnvironmentFiles and the healthcheck's -P options file (split on spaces): only characters every reader keeps (finding 88)
  for user in brain ui plant door ac health phone watch agent zigbee ble ops; do
    key="MQTT_$(printf '%s' "$user" | tr '[:lower:]' '[:upper:]')_PASS"
    case "$(env_get "$key")" in
      # / = @ ! % are safe in compose's dotenv, systemd's EnvironmentFile and -U's lines: base64-style passwords keep working
      "" | *[!A-Za-z0-9._~+/=@!%-]*) echo "   $key in .env must be set, with only letters, digits and . _ ~ + / = @ ! % - (no \$, quotes, spaces, # or ':')" >&2; return 1 ;;
    esac
  done
  trap 'rm -f "$pw.new"' INT TERM
  (
    umask 077
    for user in brain ui plant door ac health phone watch agent zigbee ble ops; do
      key="MQTT_$(printf '%s' "$user" | tr '[:lower:]' '[:upper:]')_PASS"
      printf '%s:%s\n' "$user" "$(env_get "$key")"
    done >"$pw.new"
  )
  if ! docker run --rm -v "$HERE/mosquitto:/work" eclipse-mosquitto:2 mosquitto_passwd -U /work/passwd.new; then
    rm -f "$pw.new" # the plain passwords: never left on disk
    trap - INT TERM
    return 1
  fi
  # the container runs mosquitto as uid 1883; step_stack restarts it, so it reads the new file
  chown 1883:1883 "$pw.new" "$HERE/mosquitto/acl" 2>/dev/null || true
  chmod 640 "$pw.new"
  mv -f "$pw.new" "$pw"
  trap - INT TERM
}

# The commit the brain was started from (its VEGA_COMMIT), stopped or not; empty when there is none or it was started by hand.
running_commit() {
  local id
  id="$("${COMPOSE[@]}" ps -aq vega-brain 2>/dev/null | head -n1 || true)"
  [ -n "$id" ] || return 0
  docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$id" 2>/dev/null | sed -n 's/^VEGA_COMMIT=//p' | head -n1
}

# keep_images <prev|next> <commit>: the images our containers were made from get that tag, and .env their commit
keep_images() {
  local key="VEGA_COMMIT_${1^^}" ids name id n=0
  ids="$("${COMPOSE[@]}" ps -aq 2>/dev/null || true)"
  # shellcheck disable=SC2086 # one id per word
  while read -r name id; do
    case "$name" in *:local) ;; *) continue ;; esac # our own builds only, never eclipse-mosquitto:2
    # a container can outlive its image (rebuilt and pruned under it): nothing to keep, and docker tag would abort the deploy
    docker image inspect "$id" >/dev/null 2>&1 || { echo "   ${name%:local}: its running image is gone, no :$1"; continue; }
    run docker tag "$id" "${name%:local}:$1"
    n=$((n + 1))
  done < <(docker inspect --format '{{.Config.Image}} {{.Image}}' $ids)
  [ "$n" -gt 0 ] || return 0
  if [ "$DRY" = 0 ]; then
    grep -q "^$key=" "$ENV_FILE" || printf '%s=\n' "$key" >>"$ENV_FILE"
    sed -i "s/^$key=.*/$key=$2/" "$ENV_FILE"
  fi
  echo "   kept $n images as :$1 (commit $2)"
}

# Stability review P1 #9: before a deploy replaces them, the images the stack runs now are tagged :prev (vega-brain:local ->
# vega-brain:prev) and their commit kept as VEGA_COMMIT_PREV in .env, so --rollback brings them back in a minute. Only a stack
# that is well is kept: after a broken deploy (a container down, unhealthy, or not yet healthy) :prev stays the version
# before it, however often setup.sh runs. A re-run of the same commit keeps the :prev it has too.
# our containers that are not running well, " vega-brain (running unhealthy)" each; nothing when all are
not_well() {
  local ids name state
  ids="$("${COMPOSE[@]}" ps -aq 2>/dev/null || true)"
  [ -n "$ids" ] || { echo " (no containers)"; return 0; }
  # shellcheck disable=SC2086 # one id per word
  while read -r name state; do
    case "$name $state" in *:local\ running\ healthy | *:local\ running\ none) ;; *:local\ *) printf ' %s (%s)' "${name%:local}" "$state" ;; esac
  done < <(docker inspect --format '{{.Config.Image}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' $ids)
}

# "Done" is only said of a stack that runs: a brain that keeps crashing used to end the same way as a good deploy
step_well() {
  [ "$DRY" = 0 ] || return 0
  local sick
  say "Waiting until every container is healthy (about a minute, 5 at most)"
  for _ in $(seq 60); do
    sick="$(not_well)"
    [ -n "$sick" ] || return 0
    sleep 5
  done
  echo "NOT WELL:$sick" >&2
  echo "Look: docker logs --tail 50 vega-brain. Back to the version before: sudo $0 --rollback" >&2
  exit 1
}

save_prev() {
  local was ids sick=""
  was="$(running_commit)"
  if [ -n "$was" ] && [ "$was" = "$VEGA_COMMIT" ]; then
    echo "   $was is already running: keeping the :prev images of the deploy before it"
    return 0
  fi
  ids="$("${COMPOSE[@]}" ps -aq 2>/dev/null || true)"
  [ -n "$ids" ] || return 0
  [ -n "$was" ] || sick=" (no brain with a known commit)"
  sick+="$(not_well)"
  if [ -n "$sick" ]; then
    was="$(env_get VEGA_COMMIT_PREV)"
    echo "   what runs now is not well:$sick. Not kept as :prev: --rollback goes to ${was:-nothing yet} as before"
    return 0
  fi
  keep_images prev "$was"
}

# --rollback: the :prev images become :local again and the stack restarts on them, no build, no network. The images it leaves
# are kept as :next, so that a plain setup.sh on the same checkout comes forward again without a network either.
step_rollback() {
  say "Rollback: back to the images that ran before the last deploy"
  local name was n=0
  for name in $("${COMPOSE[@]}" config --images); do
    case "$name" in *:local) ;; *) continue ;; esac
    if docker image inspect "${name%:local}:prev" >/dev/null 2>&1; then
      run docker tag "${name%:local}:prev" "$name"
      n=$((n + 1))
    else
      echo "   no ${name%:local}:prev: $name stays as it is"
    fi
  done
  if [ "$n" = 0 ]; then
    echo "   no :prev images (setup.sh keeps them from its second deploy on): nothing to roll back" >&2
    exit 1
  fi
  VEGA_COMMIT="$(env_get VEGA_COMMIT_PREV)"
  export VEGA_COMMIT
  was="$(running_commit)"
  if [ -n "$was" ] && [ "$was" != "$VEGA_COMMIT" ]; then keep_images next "$was"; fi # a second --rollback has nothing to add
  run "${COMPOSE[@]}" up -d --no-build
  # a running kiosk keeps the page it loaded: show the old dashboard too
  if systemctl is-active --quiet vega-kiosk.service; then run systemctl restart vega-kiosk.service; fi
  echo "   running ${VEGA_COMMIT:-the previous images} again. The checkout is unchanged: to keep this version, git checkout ${VEGA_COMMIT:-<commit>}; to come forward again, sudo $0"
}

# Stability review P1 #10: CI builds the four images for arm64 and pushes them as $REGISTRY/vega-<svc>:<full commit sha>.
# Each is pulled and tagged :local (the registry name removed), so compose, save_prev and --rollback see the same names as
# a local build, and the image it replaces becomes dangling for the prune. A commit on origin/main is waited for (CI still
# building); any other is not. An image that cannot be pulled stops the deploy with the stack still running: four images
# built on the SD card take 10-20 minutes, so that happens only when asked for (--build) or for local changes (TO_BUILD).
# Most commits change one image or none, yet CI pushes all four, each with the commit in a label: the image ids always
# differ, and compose would recreate every container (voice and vision reload their models from the slow card). An image
# whose label already names this commit is not pulled again; a pulled one whose layers and run settings match the one here
# is dropped, and the container keeps running on the image it has.
# pull_images [service...]: all of ours by default
TO_BUILD=()
REVISION='{{index .Config.Labels "org.opencontainers.image.revision"}}'
# what a container runs from an image: its layers and run settings, not its labels or build time
image_content() {
  docker image inspect --format '{{json .RootFS.Layers}} {{json .Config.Env}} {{json .Config.Entrypoint}} {{json .Config.Cmd}} {{json .Config.WorkingDir}} {{json .Config.User}} {{json .Config.ExposedPorts}} {{json .Config.Volumes}} {{json .Config.Healthcheck}} {{json .Config.StopSignal}}' "$1"
}
pull_images() {
  local name svc ref sha next ran why="" onmain=0 out had deadline=$((SECONDS + PULL_WAIT))
  TO_BUILD=()
  sha="$(repo_git rev-parse HEAD 2>/dev/null || true)"
  if [ "$BUILD" = 1 ]; then
    why="--build"
  elif [ -z "$sha" ]; then
    why="no git checkout"
  elif [ -n "$(repo_git status --porcelain --untracked-files=no -- ':!infra' ':!docs' 2>/dev/null)" ]; then
    why="local changes in the checkout" # CI's image would not have them (untracked files: a backup copied here is not code)
  fi
  if [ -z "$why" ] && repo_git merge-base --is-ancestor HEAD origin/main 2>/dev/null; then onmain=1; fi
  for name in $("${COMPOSE[@]}" config --images); do
    case "$name" in *:local) ;; *) continue ;; esac
    svc="${name%:local}"
    if [ "$#" -gt 0 ] && [[ " $* " != *" $svc "* ]]; then continue; fi
    if [ -n "$why" ]; then
      TO_BUILD+=("$svc")
      continue
    fi
    ref="$REGISTRY/$svc:$sha"
    next="$(env_get VEGA_COMMIT_NEXT 2>/dev/null || true)" # no .env yet on a dry run
    if [ -n "$next" ] && [[ "$sha" == "$next"* ]] && docker image inspect "$svc:next" >/dev/null 2>&1; then
      run docker tag "$svc:next" "$name"
      echo "   $svc: ${sha:0:12} was kept by --rollback, not pulled"
      continue
    fi
    if [ "$(docker image inspect --format "$REVISION" "$name" 2>/dev/null)" = "$sha" ]; then
      echo "   $svc: ${sha:0:12} is already here, not pulled"
      continue
    fi
    if [ "$DRY" = 1 ]; then
      echo "   [dry-run] would pull $ref and tag it $name"
      continue
    fi
    while ! out="$(docker pull -q "$ref" 2>&1)"; do
      # not pushed (yet): CI is building it, or never will (a branch); anything else (no network, denied) is not waited for
      # docker with the containerd image store says "<ref>: not found", the older one "manifest unknown"
      if [[ "$out" == *"manifest unknown"* || "$out" == *"$ref: not found"* ]] && [ "$onmain" = 1 ] && [ "$SECONDS" -lt "$deadline" ]; then
        echo "   $svc: CI has not published ${sha:0:12} yet, trying again in 30 s"
        sleep 30
        continue
      fi
      echo "   $svc: no image to pull (${out##*$'\n'})"
      ran="$(running_commit)"
      if [ -n "$ran" ] && [[ "$sha" == "$ran"* ]] && docker image inspect "$name" >/dev/null 2>&1; then
        echo "   $svc: ${sha:0:12} is what runs here: keeping its image"
        continue 2
      fi
      echo "   stopped: nothing was built, and what runs (${ran:-nothing}) keeps running. Run this again when the network or CI" >&2
      echo "   is back, or add --build to build the images on this Pi (10-20 minutes)" >&2
      exit 1
    done
    had="$(image_content "$name" 2>/dev/null || true)"
    if [ -n "$had" ] && [ "$had" = "$(image_content "$ref")" ]; then
      docker rmi "$ref" >/dev/null || true # its layers are the ones :local has: nothing is deleted from the card
      echo "   $svc: unchanged in ${sha:0:12}, its container keeps running"
      continue
    fi
    docker tag "$ref" "$name"
    docker rmi "$ref" >/dev/null || true # only the name: the image stays as :local
    echo "   $svc: pulled ${sha:0:12}"
  done
  if [ -n "$why" ] && [ "${#TO_BUILD[@]}" -gt 0 ]; then echo "   building here ($why)"; fi
  return 0
}

# Docker drops mem_limit from a container it creates while the kernel has no memory cgroup, and compose does not see it (its
# own config did not change): after the reboot that turned the cgroup on, memory.max was still "max" (2026-12-25).
limits_missing() {
  local ids
  grep -qw memory "$CGROUP_CTL" 2>/dev/null || return 1
  ids="$("${COMPOSE[@]}" ps -q 2>/dev/null || true)"
  [ -n "$ids" ] || return 1
  # shellcheck disable=SC2086 # one id per word
  grep -qx 0 <<<"$(docker inspect --format '{{.HostConfig.Memory}}' $ids 2>/dev/null)"
}

step_stack() {
  local fresh=() name
  say "Starting the stack (images from CI; a build here takes 10-20 minutes)"
  # the commit the brain runs, for the admin page's System section (brief 0041); root reads the owner's checkout
  VEGA_COMMIT="$(repo_git rev-parse --short=12 HEAD 2>/dev/null || true)"
  export VEGA_COMMIT
  pull_images
  if [ "${#TO_BUILD[@]}" -gt 0 ]; then run "${COMPOSE[@]}" build "${TO_BUILD[@]}"; fi
  save_prev # only now: a deploy that stopped above must not make what still runs its own way back
  if limits_missing; then
    echo "   containers without their RAM limit (created before the memory cgroup was on): recreating them all"
    fresh=(--force-recreate)
  fi
  run "${COMPOSE[@]}" up -d --no-build "${fresh[@]}"
  # mosquitto reads passwd and acl only when it starts: new users (M8: health, phone; M10: watch; agent; M2: zigbee; P3.3: ble; 0034: ops) need a restart
  run "${COMPOSE[@]}" restart mosquitto
  # the images --rollback set aside are in use again, or a newer version took their place
  for name in $("${COMPOSE[@]}" config --images); do
    if [[ "$name" == *:local ]] && docker image inspect "${name%:local}:next" >/dev/null 2>&1; then run docker rmi "${name%:local}:next" >/dev/null; fi
  done
  # each rebuild leaves the replaced image untagged, and build cache grows: the SD card fills over months (finding 75).
  # Only untagged images (never :prev, kept for --rollback) and the build cache over 1 GB, newest kept so the next build
  # stays fast (stability review P0 #4).
  run docker image prune -f >/dev/null || true
  # shellcheck disable=SC2086 # the flags split on purpose
  run docker $BUILDER_PRUNE >/dev/null || true
}

# the kiosk's (and vega-mini's) own system user, in the screen and input groups
kiosk_user() {
  # a re-run moves an existing kiosk to this user: its unit changes, so it is reloaded and restarted
  if ! id -u "$KIOSK_USER" >/dev/null 2>&1; then
    run useradd --system --create-home --home-dir "/var/lib/$KIOSK_USER" --shell /usr/sbin/nologin "$KIOSK_USER"
  fi
  if id -nG "$KIOSK_USER" 2>/dev/null | grep -qwE 'sudo|docker|adm'; then
    echo "   warning: KIOSK_USER=$KIOSK_USER is in sudo/docker/adm: the kiosk's browser could reach root. Unset KIOSK_USER for vega-kiosk."
  fi
  # only the groups this system has: one missing name (no "seat" before seatd made it) fails the whole usermod
  local g found=()
  for g in video render input audio seat _seatd; do
    if getent group "$g" >/dev/null; then found+=("$g"); fi
  done
  if [ "${#found[@]}" -gt 0 ]; then run usermod -aG "$(IFS=,; echo "${found[*]}")" "$KIOSK_USER" || true; fi
}

step_kiosk() {
  say "Chromium kiosk -> $KIOSK_URL"
  local chromium=chromium
  if ! apt-cache show chromium >/dev/null 2>&1 && apt-cache show chromium-browser >/dev/null 2>&1; then
    chromium='chromium-browser'
  fi
  run apt-get install -y --no-install-recommends cage "$chromium" seatd
  kiosk_user
  # --hdmi: the mini screen's program stops for good (it would hold the panel and fight the kiosk for tty1)
  if [ -f "$MINI_UNIT" ]; then
    run systemctl disable --now vega-mini.service || true
    run rm -f "$MINI_UNIT"
  fi
  # %U in a system unit is the manager's uid (0), not User='s: the runtime dir is written with the kiosk user's own uid
  local uid
  uid="$(id -u "$KIOSK_USER" 2>/dev/null || echo "%U")"
  local browser="/usr/bin/$chromium --kiosk --ozone-platform=wayland --noerrdialogs --disable-infobars --incognito --no-first-run --disable-session-crashed-bubble --disable-features=Translate --overscroll-history-navigation=0 --autoplay-policy=no-user-gesture-required"
  local start="/usr/bin/cage -s -- $browser"
  if write_if_changed "$KIOSK_UNIT" 0644 <<UNIT; then
# managed by VEGA infra/pi/setup.sh
[Unit]
Description=VEGA kiosk (Chromium in a Wayland kiosk compositor)
After=docker.service network-online.target systemd-user-sessions.service getty@tty1.service
Wants=network-online.target
# the login prompt holds tty1: without this the kiosk waits for the terminal until its start times out, again and again
Conflicts=getty@tty1.service

[Service]
User=$KIOSK_USER
PAMName=login
TTYPath=/dev/tty1
StandardInput=tty
StandardOutput=journal
Environment=XDG_RUNTIME_DIR=/run/user/$uid
ExecStartPre=/bin/sh -c 'until curl -fs ${KIOSK_URL%%\?*} >/dev/null; do sleep 2; done'
ExecStart=$start "$KIOSK_URL"
Restart=always
RestartSec=5

[Install]
WantedBy=graphical.target
UNIT
    run systemctl daemon-reload
  fi
  run systemctl enable vega-kiosk.service
  run systemctl set-default graphical.target
  # a running kiosk keeps the dashboard it loaded at boot, so after a rebuild of vega-ui it must restart to show the new one
  if systemctl is-active --quiet vega-kiosk.service; then
    run systemctl restart vega-kiosk.service
  else
    echo "   reboot to start the kiosk:  sudo reboot"
  fi
}

# The 2.8" SPI screen (an ST7789 sold as ILI9341) and the EC11 knob of the homeserver box (docs/mini-screen.md, files in
# mini-screen/). vega-mini draws it straight into the framebuffer: no browser, so no window-size limits or pointer.
# panel-mipi-dbi firmware (github.com/notro/panel-mipi-dbi): "MIPI DBI", 7 NULs, version 1, then per command
# its byte, its parameter count, its parameters (command 0x00 is a delay in ms). Input: mini-screen/vega-ili9341.txt
# shellcheck disable=SC2059 # the format strings build the firmware bytes on purpose
mipi_dbi_fw() {
  printf 'MIPI DBI\0\0\0\0\0\0\0\1'
  sed 's/#.*//' "$1" | while read -r cmd args; do
    [ -n "$cmd" ] || continue
    # shellcheck disable=SC2086 # split the parameters on purpose
    set -- $args
    printf "\\x${cmd#0x}\\x$(printf %02x $#)"
    for a; do printf "\\x${a#0x}"; done
  done
}

step_mini_screen() {
  say "Mini screen: 2.8\" SPI display + rotary knob"
  run apt-get install -y --no-install-recommends device-tree-compiler python3-gpiozero python3-lgpio python3-evdev \
    python3-pil python3-paho-mqtt python3-cairosvg fonts-manrope
  local boot=/boot/firmware
  [ -d "$boot" ] || boot=/boot
  run dtc -@ -q -I dts -O dtb -o "$boot/overlays/vega-ili9341.dtbo" "$HERE/mini-screen/vega-ili9341.dts"
  if [ "$DRY" = 1 ]; then
    echo "   [dry-run] would write /lib/firmware/vega-ili9341.bin from mini-screen/vega-ili9341.txt"
  else
    mipi_dbi_fw "$HERE/mini-screen/vega-ili9341.txt" >/lib/firmware/vega-ili9341.bin
  fi
  if ! grep -qx 'dtoverlay=vega-ili9341' "$boot/config.txt"; then
    if [ "$DRY" = 1 ]; then
      printf '   [dry-run] would add dtparam=spi=on and dtoverlay=vega-ili9341 to %s\n' "$boot/config.txt"
    else
      printf '\n# VEGA mini screen (infra/pi/setup.sh --mini-screen)\n[all]\ndtparam=spi=on\ndtoverlay=vega-ili9341\n' >>"$boot/config.txt"
    fi
  fi
  # the XPT2046 touch chip on the same module: SPI0 CE1, pen IRQ on GPIO23 (a box set up before touch gets the line too)
  local touch='dtoverlay=ads7846,cs=1,penirq=23,penirq_pull=2,speed=50000,xohms=150,pmax=255,xmin=200,xmax=3900,ymin=200,ymax=3900'
  if ! grep -q '^dtoverlay=ads7846' "$boot/config.txt"; then
    if [ "$DRY" = 1 ]; then
      printf '   [dry-run] would add %s to %s\n' "$touch" "$boot/config.txt"
    else
      printf '\n# VEGA mini screen touch (infra/pi/setup.sh --mini-screen)\n[all]\n%s\n' "$touch" >>"$boot/config.txt"
    fi
  fi
  # the browser kiosk of the mini screen before vega-mini: its launcher and touch matrix are not used any more
  run rm -f /usr/local/bin/vega-kiosk-mini /etc/udev/rules.d/99-vega-touch.rules
  run install -m 0755 "$HERE/mini-screen/knob.py" /usr/local/bin/vega-knob
  if write_if_changed /etc/systemd/system/vega-knob.service 0644 <<'UNIT'; then
# managed by VEGA infra/pi/setup.sh
[Unit]
Description=VEGA knob (rotary encoder -> keys for the mini screen)
After=multi-user.target

[Service]
ExecStartPre=/sbin/modprobe uinput
ExecStart=/usr/bin/python3 /usr/local/bin/vega-knob
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
    run systemctl daemon-reload
  fi
  run systemctl enable vega-knob.service

  kiosk_user
  run install -d -m 0755 /usr/local/lib/vega-mini
  run install -m 0644 "$HERE/mini-screen/vega_mini.py" "$HERE/mini-screen/mini_model.py" "$HERE/../../dashboard/src/mini/icons.ts" /usr/local/lib/vega-mini/
  # MQTT as the read-only dashboard user `ui` (it may also send typed commands), on 127.0.0.1 of this box: 1883 is not on the
  # LAN (PR #237), and MQTT_PORT is the port it listens on there
  run install -d -m 0755 /etc/vega
  if write_if_changed /etc/vega/mini.env 0640 <<ENV; then
# managed by VEGA infra/pi/setup.sh
VEGA_MQTT_PORT=$(env_get MQTT_PORT | grep . || echo 1883)
VEGA_MQTT_PASS=$(env_get MQTT_UI_PASS)
VEGA_ROOM=$(env_get VEGA_ROOM | grep . || echo bedroom)
ENV
    run chgrp "$KIOSK_USER" /etc/vega/mini.env
  fi
  # the text console draws on the same framebuffer (a blinking cursor in a corner): off while vega-mini runs.
  # $$ is a plain $ for systemd, which would read $c as one of its own variables
  fbcon() { echo "for c in /sys/class/vtconsole/vtcon*; do grep -q 'frame buffer' \$\$c/name && echo $1 >\$\$c/bind; done; true"; }
  if write_if_changed "$MINI_UNIT" 0644 <<UNIT; then
# managed by VEGA infra/pi/setup.sh
[Unit]
Description=VEGA mini screen (draws the 2.8" SPI panel, reads touch and the knob)
After=network-online.target docker.service
Wants=network-online.target
Conflicts=vega-kiosk.service

[Service]
User=$KIOSK_USER
EnvironmentFile=/etc/vega/mini.env
StateDirectory=vega-mini
ExecStartPre=+/bin/sh -c "$(fbcon 0)"
ExecStart=/usr/bin/python3 /usr/local/lib/vega-mini/vega_mini.py
ExecStopPost=+/bin/sh -c "$(fbcon 1)"
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
UNIT
    run systemctl daemon-reload
  fi
  run systemctl enable vega-mini.service
  if [ -f "$KIOSK_UNIT" ]; then run systemctl disable --now vega-kiosk.service || true; fi
  if [ "$KEPT" = 1 ] || grep -qs panel-mipi-dbi /sys/class/graphics/fb*/name; then
    run systemctl restart vega-mini.service # the panel is up: show the new program (and its new files) now
  else
    echo "   reboot to load the display overlay:  sudo reboot"
  fi
}

need_root "$@"
take_lock
if [ "$ROLLBACK" = 1 ]; then
  step_rollback
  exit 0
fi
step_packages
step_mdns
step_docker
step_time_sync
step_docker_io
step_journald
step_zram
if [ -n "$RESTORE" ]; then step_restore_files; fi
step_env
step_env_upgrade
step_memory_cgroup
step_root_errors
step_age_key
step_tailscale_ip
step_brain_env
step_mosquitto_users
step_restore_db
step_log_forward
step_stack
step_timers
step_tailscale_serve
if [ "$MINI" = 1 ]; then
  step_mini_screen
elif [ "$KIOSK" = 1 ]; then
  step_kiosk
fi
step_well
say "Done. Dashboard: http://$( [ -f "$ENV_FILE" ] && [ -n "$(env_get TAILSCALE_IP)" ] && env_get TAILSCALE_IP || echo localhost ):$( [ -f "$ENV_FILE" ] && env_get UI_PORT || echo 8080 )/"
