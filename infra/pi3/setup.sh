#!/usr/bin/env bash
# Sets up a Raspberry Pi 3 as VEGA's watchdog and phone-alert server (brief 0014). Safe to run again.
#
#   sudo ./infra/pi3/setup.sh
#   sudo ./infra/pi3/setup.sh --ops    # also the ops station (brief 0017): Uptime Kuma, Tailscale gateway, log book
#   sudo ./infra/pi3/setup.sh --dns    # AdGuard Home for the house (brief 0024 P3.2): only once the router has a fallback DNS
#   sudo ./infra/pi3/setup.sh --zigbee # Zigbee2MQTT and the iPhone presence scanner over Bluetooth (brief 0024 P3.3)
#   sudo ./infra/pi3/setup.sh --ear    # pc-agent, "Hey Vegas" on this Pi with a USB mic (brief 0024 P3.4)
#
# Before: Raspberry Pi OS Lite 64-bit, Tailscale installed and logged in (`sudo tailscale up --hostname=vega-watch`), and
# MQTT_WATCH_PASS from the Pi 4 (`grep MQTT_WATCH_PASS ~/vega/infra/pi/.env` there, after its setup.sh has run).
# It installs ntfy (official apt repository), lets only Tailscale reach it over HTTPS (tailscale serve), creates the ntfy
# accounts `vega` (write) and `phone` (read), and the vega-watch timer. At the end it prints the three lines for the Pi 4's
# brain.env and what to type in the ntfy app on the phone. docs/pi-setup.md, section "Pi 3".
set -euo pipefail

OPS=0 DNS=0 ZIGBEE=0 EAR=0
for arg in "$@"; do
  case "$arg" in
    --ops) OPS=1 ;;
    --dns) DNS=1 ;;
    --zigbee) ZIGBEE=1 ;;
    --ear) EAR=1 ;;
    -h | --help)
      sed -n '2,14p' "$0"
      exit 0
      ;;
    *)
      echo "unknown option: $arg (try --help)" >&2
      exit 1
      ;;
  esac
done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONF=/etc/vega-watch.env
NTFY_CONF=/etc/ntfy/server.yml
NTFY_PORT=2586
UNITS=/etc/systemd/system
KUMA_VERSION=2.5.12
KUMA_DIR=/opt/uptime-kuma
KUMA_DATA=/var/lib/uptime-kuma
KUMA_PORT=3001
KUMA_HTTPS=8443
AGH_VERSION=v1.0.0
AGH_SHA256=f5c331d29580726179d3119c0464ddacd6fdcd487a0a9e108532f58fdf772604 # AdGuardHome_linux_arm64.tar.gz of that release
AGH_DIR=/opt/AdGuardHome
AGH_DATA=/var/lib/adguardhome
AGH_PORT=3000
AGH_HTTPS=8444
# the last release that runs on the Node 20 in Debian trixie's apt (2.13+ needs Node 22)
Z2M_VERSION=2.12.1
Z2M_DIR=/opt/zigbee2mqtt
Z2M_DATA=/var/lib/zigbee2mqtt
Z2M_PORT=8080
Z2M_HTTPS=8445
BLE_SCRIPT=/usr/local/lib/vega/vega-ble.sh
EAR_DIR=/opt/vega-ear

if [ "$(id -u)" != 0 ]; then
  echo "run with sudo: sudo $0 $*" >&2
  exit 1
fi
say() { printf '\n==> %s\n' "$*"; }
# no pipe: under pipefail a missing file (first run) or a closed pipe would end the script
conf_get() { [ -f "$CONF" ] || return 0; sed -n "/^$1=/{s///p;q}" "$CONF"; }
# ntfy's CLI prints to stderr
has_user() { local u; u="$(ntfy user list 2>&1 || true)"; [[ $u == *"user $1 "* ]]; }
conf_set() {
  touch "$CONF"
  chmod 600 "$CONF"
  if grep -q "^$1=" "$CONF"; then sed -i "s|^$1=.*|$1=$2|" "$CONF"; else printf '%s=%s\n' "$1" "$2" >>"$CONF"; fi
}
# ask_secret <key> <prompt>: asked once, kept in $CONF (root only)
ask_secret() {
  [ -z "$(conf_get "$1")" ] || return 0
  local v
  read -r -s -p "   $2: " v
  echo
  [ -n "$v" ] || { echo "   empty: run again when you have it" >&2; exit 1; }
  conf_set "$1" "$v"
}
# yaml_quote <value>: a single-quoted YAML string (a hex password could otherwise read as a number)
yaml_quote() { printf "'%s'" "${1//\'/\'\'}"; }
# write_if_changed <path> <mode>: stdin to path; returns 1 when nothing changed
write_if_changed() {
  local tmp
  tmp="$(mktemp)"
  cat >"$tmp"
  if [ -f "$1" ] && cmp -s "$tmp" "$1"; then
    rm -f "$tmp"
    return 1
  fi
  install -D -m "$2" "$tmp" "$1"
  rm -f "$tmp"
}

say "Packages"
apt-get update -y
apt-get install -y ca-certificates curl openssl mosquitto-clients python3
if ! command -v ntfy >/dev/null; then
  # https://docs.ntfy.sh/install/ (Debian/Ubuntu repository)
  mkdir -p /etc/apt/keyrings
  curl -fsSL -o /etc/apt/keyrings/ntfy.gpg https://archive.ntfy.sh/apt/keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/ntfy.gpg] https://archive.ntfy.sh/apt stable main" >/etc/apt/sources.list.d/ntfy.list
  apt-get update -y
  apt-get install -y ntfy
fi

say "Logs in RAM (this Pi writes almost nothing: the SD card lasts)"
if write_if_changed /etc/systemd/journald.conf.d/vega.conf 0644 <<'EOF'; then systemctl restart systemd-journald; fi
[Journal]
Storage=volatile
RuntimeMaxUse=32M
EOF

say "Tailscale"
if ! command -v tailscale >/dev/null || ! tailscale status >/dev/null 2>&1; then
  echo "   Tailscale is not installed or not logged in: curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up --hostname=vega-watch" >&2
  exit 1
fi
NAME="$(tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')"
echo "   this Pi is https://$NAME"

say "Settings ($CONF)"
pi4="$(conf_get PI4_HOST)"
if [ -z "$pi4" ]; then
  read -r -p "   Tailscale name of the Pi 4 [vega]: " pi4
  conf_set PI4_HOST "${pi4:-vega}"
fi
ask_secret MQTT_PASS "MQTT_WATCH_PASS from the Pi 4's infra/pi/.env"
mosquitto_sub -h "$(conf_get PI4_HOST)" -u watch -P "$(conf_get MQTT_PASS)" -t vega/system/health -C 1 -W 10 >/dev/null ||
  echo "   WARNING: could not read vega/system/health from the Pi 4 (name, password, or its setup.sh not run since M10)" >&2
topic="$(conf_get NTFY_TOPIC)"
if [ -z "$topic" ]; then
  topic="vega-$(openssl rand -hex 8)"
  conf_set NTFY_TOPIC "$topic"
fi
conf_set NTFY_URL "http://127.0.0.1:$NTFY_PORT"

say "ntfy: Tailscale only, accounts required, instant iPhone pushes through ntfy.sh (it sees message ids, not the text)"
install -d -o ntfy -g ntfy /var/lib/ntfy /var/cache/ntfy
if write_if_changed "$NTFY_CONF" 0644 <<EOF; then systemctl restart ntfy; fi
# managed by VEGA infra/pi3/setup.sh
base-url: "https://$NAME"
listen-http: "127.0.0.1:$NTFY_PORT"
behind-proxy: true
auth-file: "/var/lib/ntfy/user.db"
auth-default-access: "deny-all"
cache-file: "/var/cache/ntfy/cache.db"
upstream-base-url: "https://ntfy.sh"
# M21: the door alarm carries a camera photo; kept on the Pi 3 for a day, never sent to ntfy.sh
attachment-cache-dir: "/var/cache/ntfy/attachments"
attachment-file-size-limit: "2M"
attachment-total-size-limit: "100M"
attachment-expiry-duration: "24h"
EOF
systemctl enable --now ntfy
sleep 2
if ! has_user vega; then
  # the brain and vega-watch only use a token: this password is never needed
  NTFY_PASSWORD="$(openssl rand -hex 24)" ntfy user add vega
fi
if ! has_user phone; then
  echo "   Choose the password the ntfy app on your phone will use (account 'phone'):"
  ntfy user add phone
fi
ntfy access vega "$topic" write-only >/dev/null
ntfy access phone "$topic" read-only >/dev/null
if [ -z "$(conf_get NTFY_TOKEN)" ]; then
  token="$(ntfy token add --label=vega vega 2>&1 | grep -o 'tk_[A-Za-z0-9]*' | head -n1 || true)"
  [ -n "$token" ] || { echo "   could not create an ntfy token: run 'sudo ntfy token add vega' and put it in $CONF as NTFY_TOKEN=" >&2; exit 1; }
  conf_set NTFY_TOKEN "$token"
fi
tailscale serve --bg "http://127.0.0.1:$NTFY_PORT" >/dev/null || echo "   tailscale serve failed: turn on HTTPS Certificates in the Tailscale admin console (DNS page), then run again" >&2

say "vega-watch every minute"
changed=0
if write_if_changed "$UNITS/vega-watch.service" 0644 <<EOF; then changed=1; fi
# managed by VEGA infra/pi3/setup.sh
[Unit]
Description=VEGA watchdog: is the Pi 4 alive? (infra/pi3/vega-watch.sh)
After=network-online.target tailscaled.service ntfy.service
Wants=network-online.target

[Service]
Type=oneshot
EnvironmentFile=$CONF
ExecStart=/bin/bash $HERE/vega-watch.sh
EOF
if write_if_changed "$UNITS/vega-watch.timer" 0644 <<'EOF'; then changed=1; fi
# managed by VEGA infra/pi3/setup.sh
[Unit]
Description=VEGA watchdog every minute

[Timer]
OnBootSec=1min
OnUnitActiveSec=1min
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF
if [ "$changed" = 1 ]; then systemctl daemon-reload; fi
systemctl enable --now vega-watch.timer

if [ "$OPS" = 1 ]; then
  say "Ops station packages (brief 0017)"
  apt-get install -y --no-install-recommends git nodejs npm iputils-ping rsyslog logrotate

  say "Uptime Kuma $KUMA_VERSION (no Docker: about 100-150 MB instead of 200+)"
  id -u kuma >/dev/null 2>&1 || useradd --system --home-dir "$KUMA_DATA" --create-home --shell /usr/sbin/nologin kuma
  if [ "$(cat "$KUMA_DIR/.vega-version" 2>/dev/null || true)" != "$KUMA_VERSION" ]; then
    systemctl stop uptime-kuma 2>/dev/null || true
    # code only: the monitors and their history live in $KUMA_DATA and survive this
    rm -rf "$KUMA_DIR"
    git clone -q --depth 1 --branch "$KUMA_VERSION" https://github.com/louislam/uptime-kuma.git "$KUMA_DIR"
    chown -R kuma:kuma "$KUMA_DIR"
    echo "   npm install: 5-15 minutes on a Pi 3"
    (cd "$KUMA_DIR" && runuser -u kuma -- env HOME="$KUMA_DATA" npm ci --omit dev --no-audit --no-fund &&
      runuser -u kuma -- env HOME="$KUMA_DATA" npm run download-dist)
    rm -rf "$KUMA_DATA/.npm"
    echo "$KUMA_VERSION" >"$KUMA_DIR/.vega-version"
  fi
  if write_if_changed "$UNITS/uptime-kuma.service" 0644 <<EOF; then systemctl daemon-reload; systemctl restart uptime-kuma 2>/dev/null || true; fi
# managed by VEGA infra/pi3/setup.sh (brief 0017)
[Unit]
Description=Uptime Kuma: which part of the house is down
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
User=kuma
Group=kuma
WorkingDirectory=$KUMA_DIR
Environment=NODE_ENV=production UPTIME_KUMA_HOST=127.0.0.1 UPTIME_KUMA_PORT=$KUMA_PORT DATA_DIR=$KUMA_DATA/ NODE_OPTIONS=--max-old-space-size=128
ExecStart=/usr/bin/node server/server.js
Restart=on-failure
RestartSec=10
# the Pi 3 RAM budget (brief 0016 T4): the watchdog and ntfy must keep running whatever Kuma does
MemoryHigh=200M
MemoryMax=300M

[Install]
WantedBy=multi-user.target
EOF
  systemctl enable --now uptime-kuma
  tailscale serve --bg --https="$KUMA_HTTPS" "http://127.0.0.1:$KUMA_PORT" >/dev/null || echo "   tailscale serve for Uptime Kuma failed" >&2
  if ! has_user kuma; then NTFY_PASSWORD="$(openssl rand -hex 24)" ntfy user add kuma; fi
  ntfy access kuma "$topic" write-only >/dev/null
  if [ -z "$(conf_get KUMA_NTFY_TOKEN)" ]; then
    token="$(ntfy token add --label=kuma kuma 2>&1 | grep -o 'tk_[A-Za-z0-9]*' | head -n1 || true)"
    [ -n "$token" ] && conf_set KUMA_NTFY_TOKEN "$token"
  fi

  say "Tailscale gateway: the home LAN from anywhere (subnet router) and an exit node"
  dev="$(ip -4 route show default | awk '{print $5; exit}')"
  lan="$(python3 -c 'import ipaddress,sys; print(ipaddress.ip_interface(sys.argv[1]).network)' "$(ip -4 -o addr show dev "$dev" | awk '{print $4; exit}')")"
  if write_if_changed /etc/sysctl.d/99-vega-tailscale.conf 0644 <<'EOF'; then systemctl restart systemd-sysctl; fi
# managed by VEGA infra/pi3/setup.sh: Tailscale subnet router and exit node (brief 0017 O7)
net.ipv4.ip_forward = 1
net.ipv6.conf.all.forwarding = 1
EOF
  tailscale set --advertise-routes="$lan" --advertise-exit-node
  echo "   advertising $lan and an exit node: approve both in the Tailscale admin console (Machines > vega-watch > Edit route settings)"

  say "Log book: the Pi 4 (Tailscale, TCP) and the router (LAN, UDP) into /var/log/remote"
  # replaces Debian's rsyslog.conf: this Pi's own logs stay in the RAM journal, so nothing local is written to the SD card
  tmp="$(mktemp)"
  cat >"$tmp" <<EOF
# managed by VEGA infra/pi3/setup.sh (brief 0017 O8): receives other machines' logs, writes nothing of this Pi's own
global(workDirectory="/var/lib/rsyslog")
module(load="imtcp" MaxSessions="20")
module(load="imudp")
\$AllowedSender TCP, 127.0.0.1, 100.64.0.0/10
\$AllowedSender UDP, 127.0.0.1, $lan
input(type="imtcp" port="514" ruleset="remote")
input(type="imudp" port="514" ruleset="remote")
# the sender names the file: secpath-replace keeps a forged hostname inside /var/log/remote
template(name="vegaRemoteFile" type="string" string="/var/log/remote/%HOSTNAME:::secpath-replace%.log")
ruleset(name="remote") {
  action(type="omfile" dynaFile="vegaRemoteFile" dynaFileCacheSize="10" dirCreateMode="0700" fileCreateMode="0600")
}
EOF
  if rsyslogd -N1 -f "$tmp" >/dev/null 2>&1; then
    if write_if_changed /etc/rsyslog.conf 0644 <"$tmp"; then systemctl restart rsyslog; fi
  else
    echo "   rsyslog refused the new config, keeping the old one:" >&2
    rsyslogd -N1 -f "$tmp" >&2 || true
  fi
  rm -f "$tmp"
  systemctl enable --now rsyslog
  write_if_changed /etc/logrotate.d/vega-remote 0644 <<'EOF' || true
# managed by VEGA infra/pi3/setup.sh: at most 3 files of 20 MB per machine (brief 0016 T5)
/var/log/remote/*.log {
  size 20M
  rotate 2
  compress
  delaycompress
  missingok
  notifempty
  postrotate
    /usr/lib/rsyslog/rsyslog-rotate
  endscript
}
EOF
  # the size cap needs a check more often than once a day
  if write_if_changed /etc/systemd/system/logrotate.timer.d/vega.conf 0644 <<'EOF'; then systemctl daemon-reload; systemctl restart logrotate.timer; fi
[Timer]
OnCalendar=
OnCalendar=hourly
EOF
fi

if [ "$DNS$ZIGBEE$EAR" != 000 ]; then
  say "Before the P3.2+ roles (brief 0024 section 4)"
  thr="$(vcgencmd get_throttled 2>/dev/null || true)"
  [ -z "$thr" ] || [ "$thr" = "throttled=0x0" ] ||
    echo "   WARNING: $thr: this Pi has lacked power; brief 0016 T6 wants its own 5V/2.5A supply first" >&2
  grep -qw memory /sys/fs/cgroup/cgroup.controllers 2>/dev/null ||
    echo "   WARNING: no memory cgroup, so MemoryMax caps nothing: add cgroup_enable=memory to /boot/firmware/cmdline.txt, reboot" >&2
fi

if [ "$DNS" = 1 ]; then
  say "AdGuard Home $AGH_VERSION: DNS and ad blocking for the house (brief 0024 P3.2)"
  apt-get install -y --no-install-recommends apache2-utils
  id -u adguard >/dev/null 2>&1 || useradd --system --home-dir "$AGH_DATA" --create-home --shell /usr/sbin/nologin adguard
  chmod 700 "$AGH_DATA"
  if [ "$(cat "$AGH_DIR/.vega-version" 2>/dev/null || true)" != "$AGH_VERSION" ]; then
    tmp="$(mktemp -d)"
    curl -fsSL -o "$tmp/agh.tar.gz" "https://github.com/AdguardTeam/AdGuardHome/releases/download/$AGH_VERSION/AdGuardHome_linux_arm64.tar.gz"
    # any other file stops the script here (set -e)
    echo "$AGH_SHA256  $tmp/agh.tar.gz" | sha256sum -c --quiet
    tar -xzf "$tmp/agh.tar.gz" -C "$tmp"
    systemctl stop AdGuardHome 2>/dev/null || true
    install -D -m 0755 "$tmp/AdGuardHome/AdGuardHome" "$AGH_DIR/AdGuardHome"
    echo "$AGH_VERSION" >"$AGH_DIR/.vega-version"
    rm -rf "$tmp"
  fi
  # written once: AdGuard Home rewrites this file itself when settings change on its page
  if [ ! -f "$AGH_DATA/AdGuardHome.yaml" ]; then
    read -r -s -p "   Choose the password of the AdGuard Home page (user admin, 8+ characters): " pass
    echo
    [ "${#pass}" -ge 8 ] || { echo "   too short: run again" >&2; exit 1; }
    pwhash="$(printf '%s' "$pass" | htpasswd -niBC 10 admin | cut -d: -f2-)"
    tmp="$(mktemp -d)"
    # schema 35 = v1.0.0; every key left out keeps AdGuard Home's default
    cat >"$tmp/AdGuardHome.yaml" <<EOF
# written once by VEGA infra/pi3/setup.sh (brief 0024 D3-D5); AdGuard Home edits it from here on
http:
  address: 127.0.0.1:$AGH_PORT
users:
  - name: admin
    password: $pwhash
dns:
  bind_hosts:
    - 0.0.0.0
  port: 53
  upstream_dns:
    - https://dns.cloudflare.com/dns-query
  bootstrap_dns:
    - 1.1.1.1
    - 1.0.0.1
# the query log stays in RAM, the last 5000 queries (brief 0016 T5: nothing on the SD card)
querylog:
  enabled: true
  file_enabled: false
  size_memory: 5000
schema_version: 35
EOF
    if ! "$AGH_DIR/AdGuardHome" --check-config -c "$tmp/AdGuardHome.yaml" -w "$tmp" >/dev/null 2>&1; then
      echo "   AdGuard Home refused the config:" >&2
      "$AGH_DIR/AdGuardHome" --check-config -c "$tmp/AdGuardHome.yaml" -w "$tmp" >&2 || true
      rm -rf "$tmp"
      exit 1
    fi
    install -o adguard -g adguard -m 0600 "$tmp/AdGuardHome.yaml" "$AGH_DATA/AdGuardHome.yaml"
    rm -rf "$tmp"
  fi
  if write_if_changed "$UNITS/AdGuardHome.service" 0644 <<EOF; then systemctl daemon-reload; systemctl restart AdGuardHome 2>/dev/null || true; fi
# managed by VEGA infra/pi3/setup.sh (brief 0024 D1-D5)
[Unit]
Description=AdGuard Home: DNS and ad blocking for the house
After=network-online.target
Wants=network-online.target

[Service]
User=adguard
Group=adguard
WorkingDirectory=$AGH_DATA
ExecStart=$AGH_DIR/AdGuardHome --no-check-update -c $AGH_DATA/AdGuardHome.yaml -w $AGH_DATA
# port 53 and nothing else
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
Environment=GOMEMLIMIT=90MiB
Restart=on-failure
RestartSec=10
MemoryHigh=100M
MemoryMax=150M

[Install]
WantedBy=multi-user.target
EOF
  systemctl enable --now AdGuardHome
  sleep 2
  systemctl is-active --quiet AdGuardHome || echo "   AdGuard Home is not running (port 53 already taken?): journalctl -u AdGuardHome" >&2
  tailscale serve --bg --https="$AGH_HTTPS" "http://127.0.0.1:$AGH_PORT" >/dev/null || echo "   tailscale serve for AdGuard Home failed" >&2
fi

if [ "$ZIGBEE" = 1 ]; then
  say "Zigbee2MQTT $Z2M_VERSION: Zigbee devices into the Pi 4's MQTT (brief 0024 P3.3)"
  apt-get install -y --no-install-recommends nodejs npm bluez
  id -u zigbee2mqtt >/dev/null 2>&1 ||
    useradd --system --home-dir "$Z2M_DATA" --create-home --shell /usr/sbin/nologin --groups dialout zigbee2mqtt
  if [ "$(cat "$Z2M_DIR/.vega-version" 2>/dev/null || true)" != "$Z2M_VERSION" ]; then
    systemctl stop zigbee2mqtt 2>/dev/null || true
    # code only: the devices and the network key live in $Z2M_DATA and survive this
    rm -rf "$Z2M_DIR"
    mkdir -p "$Z2M_DIR"
    cache="$(mktemp -d)"
    echo "   npm install: 5-15 minutes on a Pi 3"
    # the npm package ships the compiled dist/: nothing is built on this Pi (tsc would not fit in its RAM)
    npm install --prefix "$Z2M_DIR" --omit=dev --no-audit --no-fund --cache "$cache" "zigbee2mqtt@$Z2M_VERSION"
    rm -rf "$cache"
    echo "$Z2M_VERSION" >"$Z2M_DIR/.vega-version"
  fi
  ask_secret MQTT_ZIGBEE_PASS "MQTT_ZIGBEE_PASS from the Pi 4's infra/pi/.env"
  [ -n "$(conf_get Z2M_TOKEN)" ] || conf_set Z2M_TOKEN "$(openssl rand -hex 16)"
  # written once: Zigbee2MQTT edits it from here on (devices, the generated network key)
  if [ ! -f "$Z2M_DATA/configuration.yaml" ]; then
    write_if_changed "$Z2M_DATA/configuration.yaml" 0600 <<EOF || true
# written once by VEGA infra/pi3/setup.sh (brief 0024 Z3); Zigbee2MQTT edits it from here on
version: 5
homeassistant:
  enabled: false
frontend:
  enabled: true
  host: 127.0.0.1
  port: $Z2M_PORT
  auth_token: '!secret auth_token'
mqtt:
  base_topic: zigbee2mqtt
  server: mqtt://$(conf_get PI4_HOST):1883
  user: zigbee
  password: '!secret password'
# the brain (M2) learns a device's state and online/offline even when it starts after the device last reported
availability:
  enabled: true
device_options:
  retain: true
advanced:
  network_key: GENERATE
  pan_id: GENERATE
  ext_pan_id: GENERATE
  # journald in RAM only (brief 0016 T5)
  log_output:
    - console
EOF
  fi
  # Zigbee2MQTT copies ZIGBEE2MQTT_CONFIG_* variables into configuration.yaml, so the secrets go through !secret instead
  write_if_changed "$Z2M_DATA/secret.yaml" 0600 <<EOF || true
password: $(yaml_quote "$(conf_get MQTT_ZIGBEE_PASS)")
auth_token: $(yaml_quote "$(conf_get Z2M_TOKEN)")
EOF
  chown -R zigbee2mqtt:zigbee2mqtt "$Z2M_DATA"
  chmod 700 "$Z2M_DATA"
  if write_if_changed "$UNITS/zigbee2mqtt.service" 0644 <<EOF; then systemctl daemon-reload; fi
# managed by VEGA infra/pi3/setup.sh (brief 0024 Z2)
[Unit]
Description=Zigbee2MQTT: Zigbee devices into the Pi 4's MQTT
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
User=zigbee2mqtt
Group=zigbee2mqtt
WorkingDirectory=$Z2M_DATA
# no onboarding page on 0.0.0.0:8080: the configuration is already written
Environment=NODE_ENV=production ZIGBEE2MQTT_DATA=$Z2M_DATA Z2M_ONBOARD_NO_SERVER=1 NODE_OPTIONS=--max-old-space-size=128
ExecStart=/usr/bin/node $Z2M_DIR/node_modules/zigbee2mqtt/index.js
Restart=on-failure
RestartSec=30
MemoryHigh=180M
MemoryMax=250M

[Install]
WantedBy=multi-user.target
EOF
  if compgen -G '/dev/serial/by-id/*' >/dev/null; then
    systemctl enable zigbee2mqtt
    systemctl restart zigbee2mqtt
  else
    echo "   no Zigbee coordinator on USB: plug it in (on a USB extension cable, away from the Pi), then run this again" >&2
  fi
  tailscale serve --bg --https="$Z2M_HTTPS" "http://127.0.0.1:$Z2M_PORT" >/dev/null || echo "   tailscale serve for Zigbee2MQTT failed" >&2

  say "Presence: is the owner's iPhone home? Bluetooth Classic, every 30 s (brief 0024 B1-B3)"
  if [ -z "$(conf_get BLE_ADDR)" ]; then
    read -r -p "   The iPhone's Bluetooth address (Settings > General > About > Bluetooth), like A1:B2:C3:D4:E5:F6: " addr
    addr="${addr^^}"
    [[ $addr =~ ^([0-9A-F]{2}:){5}[0-9A-F]{2}$ ]] || { echo "   not an address like A1:B2:C3:D4:E5:F6: run again" >&2; exit 1; }
    conf_set BLE_ADDR "$addr"
  fi
  ask_secret MQTT_BLE_PASS "MQTT_BLE_PASS from the Pi 4's infra/pi/.env"
  systemctl enable --now bluetooth
  timeout 10 bluetoothctl power on >/dev/null || echo "   could not power on Bluetooth: bluetoothctl show" >&2
  # a copy outside the owner's home, which the service's throwaway user may not be able to read
  write_if_changed "$BLE_SCRIPT" 0755 <"$HERE/vega-ble.sh" || true
  write_if_changed /etc/vega-ble.env 0600 <<EOF || true
# managed by VEGA infra/pi3/setup.sh (brief 0024 B3): secret
PI4_HOST=$(conf_get PI4_HOST)
MQTT_PASS=$(conf_get MQTT_BLE_PASS)
BLE_ADDR=$(conf_get BLE_ADDR)
EOF
  changed=0
  if write_if_changed "$UNITS/vega-ble.service" 0644 <<EOF; then changed=1; fi
# managed by VEGA infra/pi3/setup.sh (brief 0024 B3)
[Unit]
Description=VEGAS: is the owner's iPhone home? ($BLE_SCRIPT)
After=bluetooth.service network-online.target tailscaled.service
Wants=network-online.target

[Service]
Type=oneshot
# l2ping needs a raw Bluetooth socket, nothing else
DynamicUser=yes
AmbientCapabilities=CAP_NET_RAW
CapabilityBoundingSet=CAP_NET_RAW
# the miss count lives in RAM (brief 0016 T5): after a reboot the phone counts as away until it answers
RuntimeDirectory=vega-ble
RuntimeDirectoryPreserve=yes
EnvironmentFile=/etc/vega-ble.env
Environment=STATE_DIR=/run/vega-ble
ExecStart=/bin/bash $BLE_SCRIPT
EOF
  if write_if_changed "$UNITS/vega-ble.timer" 0644 <<'EOF'; then changed=1; fi
# managed by VEGA infra/pi3/setup.sh
[Unit]
Description=VEGAS presence scan every 30 seconds

[Timer]
OnBootSec=1min
OnUnitActiveSec=30s
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF
  if [ "$changed" = 1 ]; then systemctl daemon-reload; fi
  systemctl enable --now vega-ble.timer
fi

# the satellite ear (brief 0024 P3.4); returns early, saying why, when something only the owner can fix is missing
setup_ear() {
  local pc="$HERE/../../pc-agent" model mic spk avail ok pi4 fqdn
  apt-get install -y --no-install-recommends python3-venv libportaudio2 alsa-utils
  model="$pc/models/hey_vegas.onnx"
  if [ ! -f "$model" ]; then
    echo "   $model is missing (trained on your voice, so not in git). From the PC:" >&2
    echo "   scp pc-agent\\models\\hey_vegas.onnx <user>@vega-watch:~/vega/pc-agent/models/   then run this again" >&2
    return 0
  fi
  # the Pi 3 records nothing itself: the first capture card is the USB mic
  mic="$(arecord -l 2>/dev/null | sed -n '/^card [0-9]*: /{s/^card [0-9]*: \([^ ]*\) .*/\1/p;q}' || true)"
  if [ -z "$mic" ]; then
    echo "   no microphone (arecord -l): plug in the USB mic, then run this again" >&2
    return 0
  fi
  if [ ! -x "$EAR_DIR/venv/bin/python" ]; then
    avail="$(awk '/^MemAvailable:/ {print int($2 / 1024)}' /proc/meminfo)"
    if [ "$avail" -lt 500 ]; then
      echo "   only $avail MB of RAM available: the ear needs about 200 MB and 300 MB stay free (brief 0024 section 5)" >&2
      read -r -p "   Install anyway? [y/N] " ok
      [ "$ok" = y ] || return 0
    fi
    python3 -m venv "$EAR_DIR/venv"
  fi
  echo "   pip install: 5-15 minutes on a Pi 3"
  "$EAR_DIR/venv/bin/pip" install --quiet --no-cache-dir -r "$pc/requirements.txt"
  "$EAR_DIR/venv/bin/pip" install --quiet --no-cache-dir --no-deps openwakeword==0.6.0 # see pc-agent/requirements.txt
  # the shared melspectrogram, embedding and VAD models, now: the service cannot write into the venv
  "$EAR_DIR/venv/bin/python" -c 'from openwakeword.utils import download_models; download_models(["\x00"])'
  id -u vega-ear >/dev/null 2>&1 ||
    useradd --system --no-create-home --home-dir "$EAR_DIR" --shell /usr/sbin/nologin --groups audio vega-ear
  # a copy: the owner's home may be private (0700)
  install -d -m 0755 "$EAR_DIR/app/models"
  install -m 0644 "$pc"/*.py "$EAR_DIR/app/"
  install -m 0644 "$model" "$EAR_DIR/app/models/hey_vegas.onnx"

  ask_secret MQTT_AGENT_PASS "MQTT_AGENT_PASS from the Pi 4's infra/pi/.env"
  pi4="$(conf_get PI4_HOST)"
  case "$pi4" in *.*) fqdn="$pi4" ;; *) fqdn="$pi4.${NAME#*.}" ;; esac
  write_if_changed /etc/vega-ear.env 0600 <<EOF || true
# managed by VEGA infra/pi3/setup.sh (brief 0024 E1): pc-agent settings, secret
MQTT_URL=mqtt://$pi4:1883
MQTT_USER=agent
MQTT_PASS=$(conf_get MQTT_AGENT_PASS)
VEGA_STT_URL=https://$fqdn/voice/stt
VEGA_TTS_URL=https://$fqdn/voice/tts
WAKE_MODEL=models/hey_vegas.onnx
# no keyboard on this Pi: the switch on the mic closes it
HOTKEY=
EOF
  case "$(aplay -l 2>/dev/null || true)" in
    *": Headphones ["*) spk=Headphones ;;
    *) spk="$mic" ;;
  esac
  write_if_changed /etc/asound.conf 0644 <<EOF || true
# managed by VEGA infra/pi3/setup.sh (brief 0024 E3): the USB mic records, the 3.5 mm jack plays; plughw converts to 16 kHz
pcm.!default {
  type asym
  capture.pcm "plughw:CARD=$mic,DEV=0"
  playback.pcm "plughw:CARD=$spk,DEV=0"
}
EOF
  if write_if_changed "$UNITS/vega-ear.service" 0644 <<EOF; then systemctl daemon-reload; fi
# managed by VEGA infra/pi3/setup.sh (brief 0024 E1-E2)
[Unit]
Description=VEGAS satellite ear: "Hey Vegas" on the Pi 3 (pc-agent; speech to text on the Pi 4)
After=network-online.target tailscaled.service sound.target
Wants=network-online.target

[Service]
User=vega-ear
WorkingDirectory=$EAR_DIR/app
EnvironmentFile=/etc/vega-ear.env
Environment=PYTHONDONTWRITEBYTECODE=1
ExecStart=$EAR_DIR/venv/bin/python main.py
Restart=on-failure
RestartSec=10
MemoryHigh=250M
MemoryMax=300M

[Install]
WantedBy=multi-user.target
EOF
  systemctl enable vega-ear
  # new code, model or settings: start fresh every run
  systemctl restart vega-ear
}

if [ "$EAR" = 1 ]; then
  say "Satellite ear: pc-agent, \"Hey Vegas\" on this Pi (brief 0024 P3.4)"
  setup_ear
fi

say "Test push"
if curl -fsS -m 10 -o /dev/null -H "Authorization: Bearer $(conf_get NTFY_TOKEN)" -H 'Content-Type: application/json' \
  -d "{\"topic\":\"$topic\",\"priority\":3,\"tags\":[\"wave\"],\"title\":\"VEGA: Pi 3 sẵn sàng\",\"message\":\"Người gác đang trông Pi 4.\"}" "http://127.0.0.1:$NTFY_PORT"; then
  echo "   sent (your phone shows it once subscribed)"
else
  echo "   ntfy did not accept the test push: journalctl -u ntfy" >&2
fi

cat <<EOF

==> Done. Two things left:

1. On the Pi 4, add these three lines to ~/vega/infra/pi/brain.env, then: cd ~/vega/infra/pi && sudo docker compose up -d vega-brain
   (they are secret: do not paste them anywhere else)

NTFY_URL=https://$NAME
NTFY_TOKEN=$(conf_get NTFY_TOKEN)
NTFY_TOPIC=$topic

2. On the iPhone (Tailscale on): App Store › ntfy › Settings › Default server: https://$NAME
   Users › add: server https://$NAME, user phone, the password you chose. Then subscribe to the topic: $topic
EOF

if [ "$OPS" = 1 ]; then
  cat <<EOF2

==> Ops station (brief 0017). In a browser with Tailscale on:

3. https://$NAME:$KUMA_HTTPS  create the Uptime Kuma account, then Settings > Notifications > Setup Notification:
   type ntfy, server URL http://127.0.0.1:$NTFY_PORT, topic $topic, priority 4, access token $(conf_get KUMA_NTFY_TOKEN)
   Settings > Monitor History: 30 days. Monitors: docs/pi-setup.md, section "Pi 3: trạm điều hành (P3.1)".

4. Tailscale admin console > Machines > vega-watch > Edit route settings: approve the subnet route and "Use as exit node".

5. On the Pi 4: LOG_HOST=$(tailscale ip -4 | head -n1) in ~/vega/infra/pi/.env, then sudo ./infra/pi/setup.sh --no-kiosk
EOF2
fi

if [ "$DNS" = 1 ]; then
  ip4="$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')"
  cat <<EOF3

==> DNS (brief 0024 P3.2). Point the router at this Pi only once it has a fallback DNS (brief 0016 T3):

- From another computer: nslookup doubleclick.net $ip4   must answer 0.0.0.0
- https://$NAME:$AGH_HTTPS  (Tailscale on): the AdGuard Home page, user admin
- Router: keep $ip4 for this Pi (DHCP reservation), then its DHCP DNS: primary $ip4, secondary 1.1.1.1.
  Check: sudo systemctl stop AdGuardHome here, a phone still opens web pages; then sudo systemctl start AdGuardHome
EOF3
fi

if [ "$ZIGBEE" = 1 ]; then
  cat <<EOF4

==> Zigbee and presence (brief 0024 P3.3):

- https://$NAME:$Z2M_HTTPS  the Zigbee2MQTT page, token $(conf_get Z2M_TOKEN)
- Pair the iPhone once: keep Settings > Bluetooth open on it, then here run  sudo bluetoothctl  and type:
  scan on, pair $(conf_get BLE_ADDR) (confirm the code on both), trust $(conf_get BLE_ADDR), scan off, quit
- journalctl -u vega-ble -f  says "presence true" once the phone answers
EOF4
fi

if [ "$EAR" = 1 ] && systemctl is-active --quiet vega-ear; then
  echo
  echo "==> Ear (brief 0024 P3.4): say \"Hey Vegas, ...\" near the mic and watch  journalctl -u vega-ear -f"
  echo "    Stop the PC's pc-agent when you sit next to this Pi, or both hear you and the command is sent twice."
fi

if [ "$DNS$ZIGBEE$EAR" != 000 ]; then
  say "RAM (brief 0016 T4: after 24 hours, write these into the PR)"
  free -m
  for u in ntfy uptime-kuma AdGuardHome zigbee2mqtt vega-ear; do
    m="$(systemctl show -p MemoryCurrent --value "$u" 2>/dev/null || true)"
    if [[ $m =~ ^[0-9]+$ ]]; then echo "   $u: $((m / 1048576)) MB"; fi
  done
fi
