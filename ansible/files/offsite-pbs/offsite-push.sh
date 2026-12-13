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
#  - Bandwidth is capped by a timetable so the house network stays usable (see <config dir>/env).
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
# A failed scan (unmounted NFS, I/O error, missing path) must NOT look like an empty, successful run: abort with exit 2.
# pipefail makes a failing find fail the whole pipeline. Also refuse an empty scan when the ledger says files existed.
if ! { find ${FIND_PATHS:-.} -path ./.lock -prune -o -type f ! -name '*.tmp*' ! -name '*.lck' -mmin +10 -printf '%p|%s|%T@\n' \
        | sed 's#^\./##' | LC_ALL=C sort > "$CUR"; }; then
  echo "scan of $DS failed: aborting without touching the ledger or the success metric" >&2; exit 2
fi
if [ ! -s "$CUR" ] && [ -s "$LEDGER" ]; then
  echo "scan of $DS found no files but the ledger lists $(wc -l < "$LEDGER"): source unmounted? aborting" >&2; exit 2
fi
LC_ALL=C sort -o "$LEDGER" "$LEDGER"
LC_ALL=C comm -23 "$CUR" "$LEDGER" > "$PEND"
TOTAL=$(wc -l < "$PEND"); echo "pending files: $TOTAL (ledger $(wc -l < "$LEDGER"))"

BATCHES=0; FAILED=0; SENT=0; START=$(date +%s)
PFX=${METRIC_PREFIX:-offsite_push}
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
    echo "${PFX}_last_attempt_timestamp $now"
    echo "${PFX}_last_success_timestamp $last_ok"
    echo "${PFX}_last_progress_timestamp $last_prog"
    echo "${PFX}_pending_files $((TOTAL - SENT))"
    echo "${PFX}_ledger_files $(wc -l < "$LEDGER")"
    echo "${PFX}_failed_batches $FAILED"
  } > "$tmp" && mv "$tmp" "$STATE/metrics.prom"
  if [ -d "$TEXTFILE_DIR" ]; then
    cp "$STATE/metrics.prom" "$TEXTFILE_DIR/${PFX}.prom.$$" \
      && chmod 644 "$TEXTFILE_DIR/${PFX}.prom.$$" \
      && mv "$TEXTFILE_DIR/${PFX}.prom.$$" "$TEXTFILE_DIR/${PFX}.prom"
  fi
}

send_list() {  # send_list <list file of key lines>: chunks first is the caller's job
  local list=$1 b
  rm -rf "$STATE/b"; mkdir -p "$STATE/b"; split -l "$BATCH" -d "$list" "$STATE/b/part."
  for b in "$STATE"/b/part.*; do
    [ -e "$b" ] || continue
    # Strip only the trailing |size|mtime so a '|' inside a file name survives; --files-from-raw below passes names verbatim
    # (plain --files-from would treat '#', ';' and edge whitespace specially).
    sed -E 's/\|[^|]*\|[^|]*$//' "$b" > "$b.files"
    # --no-check-dest: never look at the remote (the writer cannot read); --s3-no-check-bucket: no HeadBucket/Create;
    # --s3-no-head: rclone otherwise HEADs each object after upload, which is a denied read (403) for this key.
    if nice -n 10 ionice -c3 rclone copy "$DS" "$REMOTE" --files-from-raw "$b.files" --no-check-dest \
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
# A test run (MAX_BATCHES set) skips this phase unless no chunk batch ran, so sources without .chunks (photos) can still be tested.
if [ "$FAILED" -eq 0 ] && { [ -z "${MAX_BATCHES:-}" ] || [ "$BATCHES" -eq 0 ]; } && [ -s "$STATE/pend.other" ]; then send_list "$STATE/pend.other"; fi

END=$(date +%s)
# Persist last_success and last_progress so the series stay populated across outages and let stale alerts fire.
# Test runs (MAX_BATCHES) do not count as success or progress.
if [ "$FAILED" -eq 0 ] && [ -z "${MAX_BATCHES:-}" ]; then
  echo "$END" > "$STATE/last_success"
  echo "$END" > "$STATE/last_progress"
fi
write_metrics
echo "done: sent=$SENT failed_batches=$FAILED seconds=$((END - START))"
[ "$FAILED" -eq 0 ]
