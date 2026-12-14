#!/usr/bin/env bats
# Tests for watchdog/checks/check-nfs.sh with ssh and curl stubbed.
# Exit codes: 0 healthy, 1 recovered (WARN), 2 needs a human (ALERT).

load helpers

setup() {
  setup_stubs
  setup_watchdog
  # The maintenance flag path is hardcoded; point the copy at the temp dir.
  MAINT="$BATS_TEST_TMPDIR/maintenance-arr-stack"
  sed -i "s|/opt/watchdog/maintenance/arr-stack|$MAINT|" "$WD/checks/check-nfs.sh"
  grep -q "$MAINT" "$WD/checks/check-nfs.sh"
}

run_check() { run bash "$WD/checks/check-nfs.sh"; }

@test "responsive mount: exit 0, no alert" {
  stub_rule ssh '*timeout*' 0 'OK\n'
  run_check
  [ "$status" -eq 0 ]
  [ "$(discord_posts)" -eq 0 ]
}

@test "uses the configured key and BatchMode for every ssh call" {
  stub_rule ssh '*timeout*' 0 'OK\n'
  run_check
  grep -q -- '-i /nonexistent/key' "$STUB_LOG"
  grep -q 'BatchMode=yes' "$STUB_LOG"
}

@test "a key path containing spaces reaches ssh as a single argument" {
  sed -i 's|^SSH_KEY=.*|SSH_KEY="/tmp/key dir/id"|' "$WD/config.env"
  stub_rule ssh '*timeout*' 0 'OK\n'
  run_check
  [ "$status" -eq 0 ]
  grep -qFx '/tmp/key dir/id' "$STUB_DATA/ssh.argv"
}

@test "maintenance flag skips the check entirely" {
  touch "$MAINT"
  run_check
  [ "$status" -eq 0 ]
  [ "$(calls ssh)" -eq 0 ]
}

@test "unreachable host: exit 2 and an ALERT" {
  stub_rule ssh '*' 255 ''
  run_check
  [ "$status" -eq 2 ]
  [ "$(discord_posts)" -eq 1 ]
  grep -q "Cannot SSH" "$STUB_LOG"
}

@test "hung mount that remounts: exit 1, SABnzbd restarted, WARN posted" {
  stub_rule ssh '*timeout*' 0 'HUNG\n'
  stub_rule ssh '*umount*' 0 'REMOUNT_OK\n'
  run_check
  [ "$status" -eq 1 ]
  [ "$(calls ssh 'restart sabnzbd')" -eq 1 ]
  [ "$(discord_posts)" -eq 1 ]
  grep -q "Remounted successfully" "$STUB_LOG"
}

@test "hung mount that will not remount: exit 2, ALERT, SABnzbd untouched" {
  stub_rule ssh '*timeout*' 0 'HUNG\n'
  stub_rule ssh '*umount*' 0 'REMOUNT_FAIL\n'
  run_check
  [ "$status" -eq 2 ]
  [ "$(calls ssh 'restart sabnzbd')" -eq 0 ]
  grep -q "Manual intervention" "$STUB_LOG"
}
