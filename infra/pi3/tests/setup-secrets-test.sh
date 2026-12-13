#!/usr/bin/env bash
# shellcheck disable=SC2016 # the patterns below match a literal $ in setup.sh
# infra/pi3/setup.sh never prints the Telegram bot token or chat id (finding 94): tg() reads the token for curl's config
# on stdin, and the hints name /etc/vega-watch.env instead of the values.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
S="$ROOT/infra/pi3/setup.sh"
fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# every read of the token is tg()'s
reads=$(grep -n 'conf_get TELEGRAM_BOT_TOKEN' "$S" | grep -v '^[0-9]*:tg() {' || true)
[ -z "$reads" ] || fail "the bot token is read outside tg(): $reads"
# the chat id only goes to Telegram's sendMessage
ids=$(grep -n 'conf_get TELEGRAM_CHAT_ID' "$S" | grep -v 'tg sendMessage' | grep -v '\[ -z "\$(conf_get TELEGRAM_CHAT_ID)" \]' || true)
[ -z "$ids" ] || fail "the chat id is printed: $ids"
grep -q 'sudo grep TELEGRAM_ \$CONF' "$S" || fail "the hints no longer name the file to copy from"

echo "setup-secrets-test: ok"
