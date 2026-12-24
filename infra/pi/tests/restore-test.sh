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
  d.prepare("INSERT INTO reminders (text) VALUES (?)").run("today"); // committed, but only in the -wal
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
# shellcheck disable=SC2329,SC2034 # called by the eval'd step_restore_db, which reads TO_BUILD; pulling is setup-net-test.sh's
pull_images() { TO_BUILD=(); }
export RESTORE=backup.tar.gz.age RESTORED="$W/restored" DRY=0

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

count() { node -e 'const { DatabaseSync } = require("node:sqlite"); console.log(new DatabaseSync(process.argv[1]).prepare("SELECT group_concat(text) AS t FROM reminders").get().t ?? "")' "$1"; }

step_restore_db >/dev/null
[ "$(count "$W/data/brain.db")" = "old 1,old 2,old 3" ] || fail "restored brain.db shows '$(count "$W/data/brain.db")', expected the backup's 3 (an old brain.db-wal was read over it)"
stop="$(grep -n '^stop vega-brain' "$W/ran" | cut -d: -f1)"
cp="$(grep -n '^cp .*brain.db' "$W/ran" | cut -d: -f1)"
if [ -z "$stop" ] || [ "$stop" -gt "$cp" ]; then fail "the brain was not stopped before the copy: $(cat "$W/ran")"; fi
# 1. the db it replaced is kept with its -wal: the row committed only there is still in it
kept=("$W"/data/brain.db.before-restore-*[0-9])
[ "${#kept[@]}" = 1 ] && [ -f "${kept[0]}" ] || fail "expected one kept brain.db.before-restore-<time>: $(ls "$W/data")"
[ -f "${kept[0]}-wal" ] || fail "the kept db lost its -wal"
[ "$(count "${kept[0]}")" = today ] || fail "the kept db shows '$(count "${kept[0]}")', expected the row only its -wal held"

# 2. a third run keeps the second run's copy too
sleep 1.1 # names carry the second
step_restore_db >/dev/null
kept=("$W"/data/brain.db.before-restore-*[0-9])
[ "${#kept[@]}" = 2 ] || fail "a later run overwrote an earlier kept copy: $(ls "$W/data")"

# 4. a corrupt db the brain moved aside (finding 53) is kept like the others, so its health problem and the held backups end
touch "$W/data/brain.db.corrupt-20261212T021530" "$W/data/brain.db.corrupt-20261212T021530-wal"
sleep 1.1
step_restore_db >/dev/null
if ls "$W"/data/brain.db.corrupt-* >/dev/null 2>&1; then fail "a restore left brain.db.corrupt-*: $(ls "$W/data")"; fi
ls "$W"/data/brain.db.before-restore-*-corrupt-20261212T021530-wal >/dev/null 2>&1 || fail "the corrupt copy was not kept with its -wal: $(ls "$W/data")"

# 3. a move that fails stops before the copy: the live db stays as it was
printf '#!/bin/sh\nexit 1\n' >"$W/bin/mv"
chmod +x "$W/bin/mv"
before="$(cksum <"$W/data/brain.db")"
: >"$W/ran"
set +e
(step_restore_db) >/dev/null 2>&1
rc=$?
set -e
rm -f "$W/bin/mv"
[ "$rc" != 0 ] || fail "a failed move did not stop setup.sh"
if grep -q '^cp ' "$W/ran"; then fail "brain.db was copied over the live db after a failed move"; fi
[ "$(cksum <"$W/data/brain.db")" = "$before" ] || fail "the live brain.db changed after a failed move"

echo "restore-test: ok"
