#!/usr/bin/env bats
# Tests for watchdog/checks/check-ceph.sh with ssh and curl stubbed.
# Exit codes: 0 healthy/monitoring, 1 acted (WARN), 2 needs a human (ALERT).

load helpers

setup() {
  setup_stubs
  setup_watchdog
}

run_check() { run bash "$WD/checks/check-ceph.sh"; }

@test "HEALTH_OK: exit 0, no alert" {
  stub_rule ssh '*ceph health detail*' 0 'HEALTH_OK\n'
  run_check
  [ "$status" -eq 0 ]
  [ "$(discord_posts)" -eq 0 ]
}

@test "no answer from the Proxmox host: exit 2 and an ALERT" {
  stub_rule ssh '*' 255 ''
  run_check
  [ "$status" -eq 2 ]
  [ "$(discord_posts)" -eq 1 ]
}

@test "health problem that is not slow ops: exit 1 with a WARN" {
  stub_rule ssh '*ceph health detail*' 0 'HEALTH_WARN 1 pool(s) have no replicas configured\n'
  run_check
  [ "$status" -eq 1 ]
  [ "$(discord_posts)" -eq 1 ]
  grep -q "Ceph health is not OK" "$STUB_LOG"
}

@test "slow ops older than the threshold restart the slow OSD" {
  # "N sec old" is the form the script's regex looks for.
  stub_rule ssh '*ceph health detail*' 0 'HEALTH_WARN 3 slow ops, 2400 sec old\n'
  stub_rule ssh '*ceph osd perf*' 0 '3\n'
  run_check
  [ "$status" -eq 1 ]
  [ "$(calls ssh 'restart ceph-osd@3')" -eq 1 ]
  grep -q "Restarted OSD(s)" "$STUB_LOG"
}

@test "slow ops older than the threshold with no identifiable OSD: exit 2" {
  stub_rule ssh '*ceph health detail*' 0 'HEALTH_WARN 3 slow ops, 2400 sec old\n'
  stub_rule ssh '*ceph osd perf*' 0 ''
  run_check
  [ "$status" -eq 2 ]
  [ "$(calls ssh 'systemctl restart')" -eq 0 ]
}

@test "slow ops below the threshold are only monitored" {
  stub_rule ssh '*ceph health detail*' 0 'HEALTH_WARN 3 slow ops, 60 sec old\n'
  run_check
  [ "$status" -eq 0 ]
  [ "$(calls ssh 'systemctl restart')" -eq 0 ]
  [ "$(discord_posts)" -eq 0 ]
}

# Known gap, found while writing these tests. Ceph's own wording is
# "N slow ops, oldest one blocked for 2400 sec, osd.3 has slow ops", which has no
# "sec old", so the age regex never matches and the OSD restart path is dead.
# Fixing it would turn on automatic OSD restarts, so it needs a decision first.
@test "KNOWN GAP: Ceph's real slow-ops wording should trigger the restart path" {
  skip "check-ceph age regex does not match 'blocked for N sec'; see PR description"
  stub_rule ssh '*ceph health detail*' 0 'HEALTH_WARN 3 slow ops, oldest one blocked for 2400 sec, osd.3 has slow ops\n'
  stub_rule ssh '*ceph osd perf*' 0 '3\n'
  run_check
  [ "$(calls ssh 'restart ceph-osd@3')" -eq 1 ]
}
