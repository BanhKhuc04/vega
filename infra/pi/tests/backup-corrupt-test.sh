#!/usr/bin/env bash
# backup.sh while the brain runs on an empty db after moving a corrupt one aside (finding 53): it must fail and keep
# every older backup, or 14 nights of empty backups rotate the good ones out. Fake age; needs node 22.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/pi" "$W/out" "$W/bin"
printf 'AGE_RECIPIENT=age1test\n' >"$W/pi/.env"
# shellcheck disable=SC2016 # the fake age's own $1 and $out
printf '#!/usr/bin/env bash\nwhile [ $# -gt 0 ]; do if [ "$1" = -o ]; then out="$2"; fi; shift; done\ncat >"$out"\n' >"$W/bin/age"
chmod +x "$W/bin/age"
node -e 'new (require("node:sqlite").DatabaseSync)(process.argv[1]).exec("CREATE TABLE t (x)")' "$W/brain.db"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}
backup() { PATH="$W/bin:$PATH" VEGA_DIR="$W/pi" BACKUP_DIR="$W/out" BRAIN_DB_FILE="$W/brain.db" KEEP=2 RCLONE_CONFIG=/nonexistent bash "$ROOT/infra/pi/backup.sh" --dry-run; }

for _ in 1 2; do
  backup >/dev/null 2>&1 || fail "a normal backup failed"
  sleep 1.1 # names carry the second
done
good="$(ls "$W/out")"
touch "$W/brain.db.corrupt-20261212T021530"
for _ in 1 2 3; do
  if backup >/dev/null 2>"$W/err"; then fail "backed up an empty db while brain.db.corrupt-* exists"; fi
  sleep 1.1
done
grep -q 'brain.db was corrupt' "$W/err" || fail "no reason given: $(cat "$W/err")"
[ "$(ls "$W/out")" = "$good" ] || fail "the good backups changed: $(ls "$W/out")"
rm "$W/brain.db.corrupt-20261212T021530" # a restore renames it
backup >/dev/null 2>&1 || fail "backups did not resume after the restore"
sleep 1.1
good="$(ls "$W/out")"

# finding 109: a broken page past the header opens fine, so nothing is moved aside; quick_check stops the backup instead
node -e '
const {DatabaseSync}=require("node:sqlite");const fs=require("node:fs");const p=process.argv[1];
const db=new DatabaseSync(p);db.exec("CREATE TABLE big (x)");const ins=db.prepare("INSERT INTO big VALUES (?)");
for(let i=0;i<400;i++)ins.run("x".repeat(200));db.close();
const fd=fs.openSync(p,"r+");fs.writeSync(fd,Buffer.alloc(4096,0xa5),0,4096,Math.floor(fs.statSync(p).size/4096/2)*4096);fs.closeSync(fd)' "$W/brain.db"
if backup >/dev/null 2>"$W/err"; then fail "backed up a brain.db that fails quick_check"; fi
grep -q 'brain.db is corrupt (quick_check failed)' "$W/err" || fail "the reason does not name corruption: $(cat "$W/err")"
[ "$(ls "$W/out")" = "$good" ] || fail "the good backups changed after a quick_check failure: $(ls "$W/out")"
echo "backup-corrupt-test: ok"
