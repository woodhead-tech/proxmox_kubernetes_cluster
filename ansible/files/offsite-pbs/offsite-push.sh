#!/usr/bin/env bash
# Generic offsite push: encrypted (rclone crypt) copy of a directory to the write-only S3 bucket, throttled.
# Usage: offsite-push.sh <config dir>   (config dir holds env + rclone.conf; used for the PBS datastore and the Immich photos)
#
# Design (why it looks like this):
#  - The writer IAM user can only put/list: it cannot read or delete. So rclone cannot compare against the remote
#    (no HEAD/GET) and a full remote listing of 65k chunk dirs every night would cost ~10 USD/month in LIST calls.
#    Instead a local LEDGER records what was uploaded (path|size|mtime) and only new/changed files are sent, with
#    --no-check-dest. Interrupted runs resume because the ledger is appended only after a batch succeeds.
#  - Chunks are uploaded BEFORE the index/manifest files that reference them, so the cloud copy never holds an index
#    pointing at chunks that are not there yet.
#  - rclone `copy` only: nothing is ever deleted remotely (a bug or intruder cannot shrink the offsite copy).
#  - Files younger than 10 minutes and temp/lock files are skipped (PBS may still be writing them).
#  - Bandwidth is capped by a timetable so the house network stays usable (see /etc/offsite-pbs/env).
set -uo pipefail
umask 077

CONF=${1:?usage: offsite-push.sh <config dir>}
# shellcheck disable=SC1091
source "$CONF/env"    # DS, REMOTE, BWLIMIT, TRANSFERS, BATCH, STATE_DIR, FIND_PATHS (optional), MAX_BATCHES (optional, for tests)
# Test hook: TEST_BATCH=100 MAX_BATCHES=1 runs a tiny batch without touching the configured settings.
[ -n "${TEST_BATCH:-}" ] && BATCH=$TEST_BATCH
STATE=${STATE_DIR:?STATE_DIR missing in env}
mkdir -p "$STATE"
exec 9>"$STATE/run.lock"
flock -n 9 || { echo "already running"; exit 0; }   # a seed run can last longer than a day

LEDGER=$STATE/ledger.txt; touch "$LEDGER"
CUR=$STATE/current.txt; PEND=$STATE/pending.txt
cd "$DS" || exit 2

# Snapshot of what exists now (sorted for comm). mtime in the key makes a changed file upload again.
# FIND_PATHS limits the scan to some top-level directories (photos: originals and DB dumps, not the regenerable thumbnails).
# shellcheck disable=SC2086
find ${FIND_PATHS:-.} -path ./.lock -prune -o -type f ! -name '*.tmp*' ! -name '*.lck' -mmin +10 -printf '%p|%s|%T@\n' | sed 's#^\./##' | LC_ALL=C sort > "$CUR"
LC_ALL=C sort -o "$LEDGER" "$LEDGER"
LC_ALL=C comm -23 "$CUR" "$LEDGER" > "$PEND"
TOTAL=$(wc -l < "$PEND"); echo "pending files: $TOTAL (ledger $(wc -l < "$LEDGER"))"

BATCHES=0; FAILED=0; SENT=0; START=$(date +%s)
send_list() {  # send_list <list file of key lines>: chunks first is the caller's job
  local list=$1 b
  rm -rf "$STATE/b"; mkdir -p "$STATE/b"; split -l "$BATCH" -d "$list" "$STATE/b/part."
  for b in "$STATE"/b/part.*; do
    [ -e "$b" ] || continue
    cut -d'|' -f1 "$b" > "$b.files"
    # --no-check-dest: never look at the remote (the writer cannot read); --s3-no-check-bucket: no HeadBucket/Create;
    # --s3-no-head: rclone otherwise HEADs each object after upload, which is a denied read (403) for this key.
    if nice -n 10 ionice -c3 rclone copy "$DS" "$REMOTE" --files-from "$b.files" --no-check-dest \
         --bwlimit "$BWLIMIT" --transfers "$TRANSFERS" --checkers 2 --tpslimit 20 --retries 3 --low-level-retries 5 \
         --s3-no-check-bucket --s3-no-head --s3-storage-class GLACIER_IR --stats 0 --log-level ERROR; then
      cat "$b" >> "$LEDGER"; SENT=$((SENT + $(wc -l < "$b")))
    else
      FAILED=$((FAILED + 1)); echo "batch $(basename "$b") failed" >&2
    fi
    BATCHES=$((BATCHES + 1)); echo "progress: batches=$BATCHES sent=$SENT/$TOTAL failed=$FAILED"
    [ -n "${MAX_BATCHES:-}" ] && [ "$BATCHES" -ge "$MAX_BATCHES" ] && return 0
  done
}

grep -E '^\.chunks/' "$PEND" > "$STATE/pend.chunks" || true
grep -vE '^\.chunks/' "$PEND" > "$STATE/pend.other" || true
[ -s "$STATE/pend.chunks" ] && send_list "$STATE/pend.chunks"
# Indexes only after every chunk batch succeeded (and not when a test run stopped early).
# A test run (MAX_BATCHES set) skips this phase unless no chunk batch ran, so sources without .chunks (photos) can still be tested.
if [ "$FAILED" -eq 0 ] && { [ -z "${MAX_BATCHES:-}" ] || [ "$BATCHES" -eq 0 ]; } && [ -s "$STATE/pend.other" ]; then send_list "$STATE/pend.other"; fi

END=$(date +%s)
{
  echo "offsite_pbs_last_attempt_timestamp $END"
  [ "$FAILED" -eq 0 ] && echo "offsite_pbs_last_success_timestamp $END"
  echo "offsite_pbs_pending_files $((TOTAL - SENT))"; echo "offsite_pbs_ledger_files $(wc -l < "$LEDGER")"
  echo "offsite_pbs_failed_batches $FAILED"
} > "$STATE/metrics.prom"
echo "done: sent=$SENT failed_batches=$FAILED seconds=$((END - START))"
[ "$FAILED" -eq 0 ]
