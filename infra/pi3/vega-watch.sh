#!/usr/bin/env bash
# The Pi 3 watchdog (brief 0014 P3-P4), run every minute by the vega-watch systemd timer that infra/pi3/setup.sh installs.
# Reads the Pi 4's retained health report (vega/system/health, published every minute by infra/pi/health.sh). Missing or
# older than STALE_S for FAILS runs in a row: one Telegram message (with sound) saying why. Back: one silent message "Pi 4
# is back". The brain on the Pi 4 sends every other alert; this one cannot wait for it (brief 0033). Also beats on
# vega/system/watch so the Pi 4 can tell when this Pi dies. Settings come from /etc/vega-watch.env (setup.sh writes it).
set -uo pipefail

: "${PI4_HOST:?}" "${MQTT_PASS:?}" "${TELEGRAM_BOT_TOKEN:?}" "${TELEGRAM_CHAT_ID:?}"
MQTT_PORT="${MQTT_PORT:-1883}"
MQTT_USER="${MQTT_USER:-watch}"
TELEGRAM_API="${TELEGRAM_API:-https://api.telegram.org}"
STATE_DIR="${STATE_DIR:-/var/lib/vega-watch}"
STALE_S="${STALE_S:-180}"
FAILS="${FAILS:-3}"
BRAIN_FAILS="${BRAIN_FAILS:-2}"
# a Pi 4 that flaps (down 3 min, up 1, …) pushes once: no new "down" until it has been back REARM_S (the brain's 15 min)
REARM_S="${REARM_S:-900}"
# a powered-off Pi 4 leaves the MQTT connect hanging for minutes (-W does not cover it): cap every call
MQTT_TIMEOUT_S="${MQTT_TIMEOUT_S:-15}"
NOW="${NOW:-$(date +%s)}"

mkdir -p "$STATE_DIR"
# the password reaches mosquitto_sub/_pub through their options files ($XDG_CONFIG_HOME/<program>), written by the printf
# builtin: never on a command line, which every user of this Pi (kuma, adguard, zigbee2mqtt) can read in /proc
XDG_CONFIG_HOME="$(mktemp -d)"
export XDG_CONFIG_HOME
trap 'rm -rf "$XDG_CONFIG_HOME"' EXIT
for p in mosquitto_sub mosquitto_pub; do printf -- '-P %s\n' "$MQTT_PASS" >"$XDG_CONFIG_HOME/$p"; done
mqtt=(-h "$PI4_HOST" -p "$MQTT_PORT" -u "$MQTT_USER")

# push <silent: true|false> <text>: the URL holds the token, so it reaches curl on stdin (-K -), never its command line (ps)
push() {
  printf 'url = "%s/bot%s/sendMessage"\n' "$TELEGRAM_API" "$TELEGRAM_BOT_TOKEN" |
    curl -fsS -m 10 -o /dev/null -K - --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" --data-urlencode "text=$2" -d "disable_notification=$1"
}

# 1. the Pi 4's last health report
msg="$(timeout "$MQTT_TIMEOUT_S" mosquitto_sub "${mqtt[@]}" -t vega/system/health -C 1 -W 10 2>/dev/null)"
ts="$(printf '%s' "$msg" | sed -n 's/.*"ts":"\([^"]*\)".*/\1/p')"
ok=0
if [ -n "$ts" ] && t="$(date -d "$ts" +%s 2>/dev/null)" && [ $((NOW - t)) -le "$STALE_S" ]; then ok=1; fi

# 2. heartbeat for the Pi 4 (fails quietly while the Pi 4 is down), with this Pi's own health where it can tell (contract
# v20): under-voltage drops a Pi 3 off Wi-Fi, so the Pi 4 should see it coming
own=""
if t="$(vcgencmd get_throttled 2>/dev/null)" && [[ "$t" =~ ^throttled=0x([0-9a-fA-F]+)$ ]]; then own+=",\"throttled\":$((16#${BASH_REMATCH[1]}))"; fi
if c="$(cat "${THERMAL_FILE:-/sys/class/thermal/thermal_zone0/temp}" 2>/dev/null)" && [[ "$c" =~ ^[0-9]+$ ]]; then own+=",\"temp_c\":$(awk -v c="$c" 'BEGIN { printf "%.1f", c / 1000 }')"; fi
m="$(awk '/^MemTotal:/ { t = $2 } /^MemAvailable:/ { a = $2 } END { if (t > 0) printf "%d", (t - a) * 100 / t }' "${MEMINFO_FILE:-/proc/meminfo}" 2>/dev/null)"
[[ "$m" =~ ^[0-9]+$ ]] && own+=",\"mem_pct\":$m"
timeout "$MQTT_TIMEOUT_S" mosquitto_pub "${mqtt[@]}" -r -t vega/system/watch -m "{\"v\":1,\"ts\":\"$(date -u -d "@$NOW" +%Y-%m-%dT%H:%M:%SZ)\"$own}" 2>/dev/null || true

# 3. the brain sends every other alert, so a brain that is down or crash-looping (a corrupt brain.db) while health.sh keeps
# reporting fresh can only be told from here. Bad = not running, unhealthy, or restarted since the last run; BRAIN_FAILS
# runs in a row: one push with sound, then one silent push when it runs again. A stale report is step 4's alert instead.
b="$(printf '%s' "$msg" | grep -o '{"name":"vega-brain"[^}]*}' | head -n1)"
if [ "$ok" = 1 ] && [ -n "$b" ]; then
  state="$(sed -n 's/.*"state":"\([^"]*\)".*/\1/p' <<<"$b")"
  health="$(sed -n 's/.*"health":"\([^"]*\)".*/\1/p' <<<"$b")"
  restarts="$(sed -n 's/.*"restarts":\([0-9]*\).*/\1/p' <<<"$b")"
  restarts="${restarts:-0}"
  last="$(cat "$STATE_DIR/brain_restarts" 2>/dev/null || echo "$restarts")"
  [[ "$last" =~ ^[0-9]+$ ]] || last="$restarts"
  echo "$restarts" >"$STATE_DIR/brain_restarts"
  # a redeploy makes a new container with 0 restarts: fewer counts as fine
  if [ "$state" = running ] && [ "$health" != unhealthy ] && [ "$restarts" -le "$last" ]; then
    if [ -f "$STATE_DIR/brain_alerted" ] && push true $'✅ VEGAS: bộ não chạy lại\nvega-brain chạy bình thường, cảnh báo đã hoạt động trở lại.'; then
      rm -f "$STATE_DIR/brain_alerted"
      echo "pushed: brain back"
    fi
    echo 0 >"$STATE_DIR/brain_fails"
  else
    bfails=$(($(cat "$STATE_DIR/brain_fails" 2>/dev/null || echo 0) + 1))
    echo "$bfails" >"$STATE_DIR/brain_fails"
    echo "vega-brain $state/$health, $restarts restarts ($bfails/$BRAIN_FAILS)"
    if [ "$bfails" -ge "$BRAIN_FAILS" ] && [ ! -f "$STATE_DIR/brain_alerted" ]; then
      why="vega-brain đang $state, đã khởi động lại $restarts lần. Cửa, báo khói, nhắc việc và mọi cảnh báo khác đang tắt. Xem log: docker compose logs vega-brain. Nếu brain.db hỏng: setup.sh --restore."
      if push false "🚨 VEGAS: bộ não không chạy"$'\n'"$why"; then
        touch "$STATE_DIR/brain_alerted"
        echo "pushed: brain down"
      else
        echo "could not reach Telegram: will try again next minute" >&2
      fi
    fi
  fi
fi

# 4. count failures, push once when the Pi 4 goes and once when it comes back
fails="$(cat "$STATE_DIR/fails" 2>/dev/null || echo 0)"
back_at="$(cat "$STATE_DIR/back_at" 2>/dev/null || echo 0)"
[[ "$back_at" =~ ^[0-9]+$ ]] || back_at=0
# a clock behind the "back" push (Pi 3 rebooted on fake-hwclock, NTP not synced yet) must not hold a real outage
[ "$NOW" -ge "$back_at" ] || back_at=0
if [ "$ok" = 1 ]; then
  if [ -f "$STATE_DIR/alerted" ] && push true $'✅ VEGAS: Pi 4 đã trở lại\nPi 4 gửi báo cáo sức khoẻ bình thường trở lại.'; then
    rm -f "$STATE_DIR/alerted"
    echo "$NOW" >"$STATE_DIR/back_at"
    echo "pushed: Pi 4 back"
  fi
  echo 0 >"$STATE_DIR/fails"
  exit 0
fi
fails=$((fails + 1))
echo "$fails" >"$STATE_DIR/fails"
echo "Pi 4 health report missing or old ($fails/$FAILS)"
if [ "$fails" -ge "$FAILS" ] && [ ! -f "$STATE_DIR/alerted" ] && [ $((NOW - back_at)) -lt "$REARM_S" ]; then
  # still down REARM_S after the "back" push: this branch stops matching and the push below goes out then
  echo "Pi 4 down again within $((REARM_S / 60)) min of coming back: no new push yet"
elif [ "$fails" -ge "$FAILS" ] && [ ! -f "$STATE_DIR/alerted" ]; then
  if tailscale ping -c 1 --timeout 5s "$PI4_HOST" >/dev/null 2>&1; then
    why='Pi 4 còn trả lời mạng, nhưng MQTT hoặc báo cáo sức khoẻ đã ngừng. Mở Console hoặc SSH vào Pi 4 để xem.'
  else
    why='Pi 4 không trả lời: mất điện, treo, hoặc mất mạng. VEGAS ở nhà đang không chạy.'
  fi
  if push false "🚨 VEGAS: Pi 4 mất liên lạc"$'\n'"$why"; then
    touch "$STATE_DIR/alerted"
    echo "pushed: Pi 4 down"
  else
    echo "could not reach Telegram: will try again next minute" >&2
  fi
fi
exit 0
