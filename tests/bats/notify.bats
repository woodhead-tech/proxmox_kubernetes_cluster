#!/usr/bin/env bats
# Tests for watchdog/lib/notify.sh: dedupe, repeat window, recovery, failure handling.

load helpers

setup() {
  setup_stubs
  export WATCHDOG_STATE_DIR="$BATS_TEST_TMPDIR/state"
  export WATCHDOG_REPEAT_SECONDS=3600
  export DISCORD_WEBHOOK="https://discord.test/hook"
  # shellcheck source=../../watchdog/lib/notify.sh
  source "$REPO_ROOT/watchdog/lib/notify.sh"
}

# Age every recorded state file so the repeat window has "passed".
age_state() {
  local f
  for f in "$WATCHDOG_STATE_DIR"/*; do
    echo $(( $(date +%s) - 7200 )) > "$f"
  done
}

@test "no webhook configured: silent no-op that still succeeds" {
  unset DISCORD_WEBHOOK
  run notify_discord ALERT nfs "down"
  [ "$status" -eq 0 ]
  [ "$(calls curl)" -eq 0 ]
}

@test "first problem posts once and records state" {
  notify_discord WARN ceph "slow ops"
  [ "$(discord_posts)" -eq 1 ]
  [ "$(ls "$WATCHDOG_STATE_DIR" | wc -l)" -eq 1 ]
}

@test "same problem inside the repeat window is suppressed" {
  notify_discord WARN ceph "slow ops"
  notify_discord WARN ceph "slow ops"
  [ "$(discord_posts)" -eq 1 ]
}

@test "same problem after the repeat window posts again" {
  notify_discord WARN ceph "slow ops"
  age_state
  notify_discord WARN ceph "slow ops"
  [ "$(discord_posts)" -eq 2 ]
}

@test "a drifting measurement is not a new problem" {
  notify_discord WARN corosync "memory 812MB used"
  notify_discord WARN corosync "memory 900MB used"
  [ "$(discord_posts)" -eq 1 ]
}

@test "different host names are distinct problems" {
  notify_discord WARN corosync "thinkcentre1 is slow"
  notify_discord WARN corosync "thinkcentre2 is slow"
  [ "$(discord_posts)" -eq 2 ]
}

@test "WARN to ALERT escalation always posts" {
  notify_discord WARN nfs "mount slow"
  notify_discord ALERT nfs "mount slow"
  [ "$(discord_posts)" -eq 2 ]
}

@test "failed delivery returns 0, records no state, and retries next run" {
  stub_rule curl '*discord.test*' 22 ''
  run notify_discord ALERT nfs "down"
  [ "$status" -eq 0 ]
  [[ "$output" == *"delivery FAILED"* ]]
  [ ! -d "$WATCHDOG_STATE_DIR" ] || [ -z "$(ls -A "$WATCHDOG_STATE_DIR")" ]
  notify_discord ALERT nfs "down" || true
  [ "$(discord_posts)" -eq 2 ]
}

@test "OK notices always post and are never deduped" {
  notify_discord OK nfs "fine"
  notify_discord OK nfs "fine"
  [ "$(discord_posts)" -eq 2 ]
}

@test "double quotes in the message are escaped in the JSON payload" {
  notify_discord WARN ceph 'osd "3" slow'
  grep -q 'osd \\"3\\" slow' "$STUB_LOG"
}

@test "notify_recovered is silent when the check never complained" {
  run notify_recovered nfs
  [ "$status" -eq 0 ]
  [ "$(calls curl)" -eq 0 ]
}

@test "notify_recovered clears state and posts one Recovered notice" {
  notify_discord ALERT nfs "down"
  notify_recovered nfs
  [ "$(discord_posts)" -eq 2 ]
  grep -q "Recovered" "$STUB_LOG"
  [ -z "$(ls -A "$WATCHDOG_STATE_DIR")" ]
}
