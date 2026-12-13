#!/usr/bin/env bash
# Offsite push of the PBS datastore: encrypted (rclone crypt) copy to the write-only S3 bucket, throttled.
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

CONF=/etc/offsite-pbs
# shellcheck disable=SC1091
source "$CONF/env"    # DS, REMOTE, BWLIMIT, TRANSFERS, BATCH, MAX_BATCHES (optional, for tests)
# Test hook: TEST_BATCH=100 MAX_BATCHES=1 runs a tiny batch without touching the configured settings.
[ -n "${TEST_BATCH:-}" ] && BATCH=$TEST_BATCH
STATE=/var/lib/offsite-pbs
mkdir -p "$STATE"
exec 9>"$STATE/run.lock"
flock -n 9 || { echo "already running"; exit 0; }   # a seed run can last longer than a day

LEDGER=$STATE/ledger.txt; touch "$LEDGER"
CUR=$STATE/current.txt; PEND=$STATE/pending.txt
cd "$DS" || exit 2

# Snapshot of what exists now (sorted for comm). mtime in the key makes a changed file upload again.
find . -path ./.lock -prune -o -type f ! -name '*.tmp*' ! -name '*.lck' -mmin +10 -printf '%P|%s|%T@\n' | LC_ALL=C sort > "$CUR"
LC_ALL=C sort -o "$LEDGER" "$LEDGER"
LC_ALL=C comm -23 "$CUR" "$LEDGER" > "$PEND"
TOTAL=$(wc -l < "$PEND"); echo "pending files: $TOTAL (ledger $(wc -l < "$LEDGER"))"

BATCHES=0; FAILED=0; SENT=0; START=$(date +%s)
TEXTFILE_DIR=${TEXTFILE_DIR:-/var/lib/prometheus/node-exporter}

# Publish metrics to $STATE and node-exporter's textfile dir (if present). Called after each batch and on exit so
# multi-day seeds stay observable without false-firing stall alerts. chmod 644 overrides umask 077 for the exporter user.
write_metrics() {
  local now last_ok last_prog tmp
  now=$(date +%s)
  last_ok=$(cat "$STATE/last_success" 2>/dev/null || echo 0)
  last_prog=$(cat "$STATE/last_progress" 2>/dev/null || echo "$last_ok")
  tmp="$STATE/metrics.prom.$$"
  {
    echo "offsite_pbs_last_attempt_timestamp $now"
    echo "offsite_pbs_last_success_timestamp $last_ok"
    echo "offsite_pbs_last_progress_timestamp $last_prog"
    echo "offsite_pbs_pending_files $((TOTAL - SENT))"
    echo "offsite_pbs_ledger_files $(wc -l < "$LEDGER")"
    echo "offsite_pbs_failed_batches $FAILED"
  } > "$tmp" && mv "$tmp" "$STATE/metrics.prom"
  if [ -d "$TEXTFILE_DIR" ]; then
    cp "$STATE/metrics.prom" "$TEXTFILE_DIR/offsite_pbs.prom.$$" \
      && chmod 644 "$TEXTFILE_DIR/offsite_pbs.prom.$$" \
      && mv "$TEXTFILE_DIR/offsite_pbs.prom.$$" "$TEXTFILE_DIR/offsite_pbs.prom"
  fi
}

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
      [ -z "${MAX_BATCHES:-}" ] && date +%s > "$STATE/last_progress"
    else
      FAILED=$((FAILED + 1)); echo "batch $(basename "$b") failed" >&2
    fi
    BATCHES=$((BATCHES + 1)); echo "progress: batches=$BATCHES sent=$SENT/$TOTAL failed=$FAILED"
    write_metrics
    [ -n "${MAX_BATCHES:-}" ] && [ "$BATCHES" -ge "$MAX_BATCHES" ] && return 0
  done
}

grep -E '^\.chunks/' "$PEND" > "$STATE/pend.chunks" || true
grep -vE '^\.chunks/' "$PEND" > "$STATE/pend.other" || true
[ -s "$STATE/pend.chunks" ] && send_list "$STATE/pend.chunks"
# Indexes only after every chunk batch succeeded (and not when a test run stopped early).
if [ "$FAILED" -eq 0 ] && [ -z "${MAX_BATCHES:-}" ] && [ -s "$STATE/pend.other" ]; then send_list "$STATE/pend.other"; fi

END=$(date +%s)
if [ "$FAILED" -eq 0 ] && [ -z "${MAX_BATCHES:-}" ]; then
  echo "$END" > "$STATE/last_success"
  echo "$END" > "$STATE/last_progress"
fi
write_metrics
echo "done: sent=$SENT failed_batches=$FAILED seconds=$((END - START))"
[ "$FAILED" -eq 0 ]
