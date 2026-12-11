#!/usr/bin/env bash
# setup.sh step_restore_db without a Pi or Docker: a second --restore, over a brain whose brain.db-wal still holds newer
# pages, must give the backup's rows, keep the db it replaces, and stop the brain first. Needs node 22.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/bin" "$W/data" "$W/restored"
printf '#!/usr/bin/env bash\n' >"$W/bin/chown" # the brain's uid 1000 needs root; not under test
chmod +x "$W/bin/chown"
PATH="$W/bin:$PATH"

# the live volume: 3 reminders backed up last night, deleted today, the deletions only in brain.db-wal (as a killed brain leaves it)
node -e '
  const { DatabaseSync } = require("node:sqlite");
  const [live, backup] = process.argv.slice(1);
  const d = new DatabaseSync(live);
  d.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE reminders (id INTEGER PRIMARY KEY, text TEXT)");
  for (let i = 1; i <= 3; i++) d.prepare("INSERT INTO reminders (text) VALUES (?)").run("old " + i);
  d.exec("VACUUM INTO \x27" + backup + "\x27");
  d.exec("DELETE FROM reminders");
  process.exit(0); // no close: no checkpoint
' "$W/data/brain.db" "$W/restored/brain.db"
[ -f "$W/data/brain.db-wal" ] || {
  echo "SKIP: this SQLite removed the WAL on exit"
  exit 0
}

# docker compose on a local folder: cp into it, run a shell in it, record every call
compose() {
  echo "$*" >>"$W/ran"
  case "$1" in
    cp) cp "$2" "$W/data/${3#vega-brain:/data/}" ;;
    run) sh -c "${*: -1}" ;;
  esac
}
# shellcheck disable=SC2034 # read by the eval'd step_restore_db
COMPOSE=(compose)
eval "$(sed -n '/^step_restore_db() {/,/^}/p' "$ROOT/infra/pi/setup.sh" | sed "s#cd /data#cd '$W/data'#")"
say() { :; }
export RESTORE=backup.tar.gz.age RESTORED="$W/restored" DRY=0

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

step_restore_db >/dev/null
n="$(node -e 'const { DatabaseSync } = require("node:sqlite"); console.log(new DatabaseSync(process.argv[1]).prepare("SELECT COUNT(*) AS n FROM reminders").get().n)' "$W/data/brain.db")"
[ "$n" = 3 ] || fail "restored brain.db shows $n reminders, expected the backup's 3 (an old brain.db-wal was read over it)"
[ -f "$W/data/brain.db.before-restore" ] || fail "the brain.db it replaced was not kept"
stop="$(grep -n '^stop vega-brain' "$W/ran" | cut -d: -f1)"
cp="$(grep -n '^cp .*brain.db' "$W/ran" | cut -d: -f1)"
if [ -z "$stop" ] || [ "$stop" -gt "$cp" ]; then fail "the brain was not stopped before the copy: $(cat "$W/ran")"; fi

echo "restore-test: ok"
