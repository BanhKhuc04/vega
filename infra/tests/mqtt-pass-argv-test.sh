#!/usr/bin/env bash
# No script, unit or compose file passes an MQTT password with -P on a command line (ps shows it to every local user):
# it goes in the client's options file ($XDG_CONFIG_HOME/mosquitto_sub, _pub) as infra/pi3/vega-watch.sh does. Nor with
# mosquitto_passwd -b: setup.sh hashes a 0600 file with -U (finding 73b).
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
# a client call with -P later on the same command (a | or ; ends it); docs and the fakes in tests may say -P
if hits="$(git grep -nE 'mosquitto_(pub|sub)[^|;]*-P ' -- ':!*.md' ':!**/tests/**')"; then
  echo "an MQTT password on a command line:"
  echo "$hits"
  exit 1
fi
if hits="$(git grep -nE 'mosquitto_passwd[^|;]* -b ' -- ':!*.md' ':!**/tests/**')"; then
  echo "an MQTT password on mosquitto_passwd's command line:"
  echo "$hits"
  exit 1
fi
echo "mqtt-pass-argv-test: ok"
