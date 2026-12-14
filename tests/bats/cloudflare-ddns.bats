#!/usr/bin/env bats
# Tests for scripts/ddns/cloudflare-ddns.sh with curl stubbed (no network, no Cloudflare).
# This job once died silently for four months, so the heartbeat behaviour is covered
# explicitly: every run must ping on success, ping /fail on error, and a broken
# heartbeat must never change the script's own exit status.

load helpers

setup() {
  command -v jq >/dev/null || skip "jq is required"
  setup_stubs
  DDNS="$BATS_TEST_TMPDIR/cloudflare-ddns.sh"
  STATE_DIR="$BATS_TEST_TMPDIR/ddns"
  ENV_FILE="$BATS_TEST_TMPDIR/cloudflare.env"
  # STATE_DIR is hardcoded to /var/lib/ddns; point a copy at the temp dir.
  sed "s|^STATE_DIR=.*|STATE_DIR=\"$STATE_DIR\"|" "$REPO_ROOT/scripts/ddns/cloudflare-ddns.sh" > "$DDNS"
  grep -q "$STATE_DIR" "$DDNS"
  cat > "$ENV_FILE" <<CFG
CF_API_TOKEN="test-token"
CF_ZONE_ID="zone123"
CF_RECORD_NAMES="home.example.test"
HC_PING_URL="https://hc-ping.test/uuid"
CFG
  # Default world: public IP is 203.0.113.7, the record exists (proxied), updates succeed.
  stub_rule curl '*hc-ping.test*' 0 ''
  stub_rule curl '*-X PUT*' 0 '{"success":true}'
  stub_rule curl '*dns_records?type=A*' 0 '{"result":[{"id":"rec1","proxied":true}]}'
  stub_rule curl '*api.ipify.org*' 0 '203.0.113.7'
}

run_ddns() { run bash "$DDNS" -e "$ENV_FILE" "$@"; }

# Heartbeat helpers: success pings end at the bare URL, failures end in /fail.
pinged_ok()   { grep -q 'hc-ping.test/uuid$' "$STUB_LOG"; }
pinged_fail() { grep -q 'hc-ping.test/uuid/fail$' "$STUB_LOG"; }

@test "missing env file: exit 1 with a clear error" {
  run bash "$DDNS" -e /nonexistent/cloudflare.env
  [ "$status" -eq 1 ]
  [[ "$output" == *"Environment file not found"* ]]
}

@test "IP changed: record updated, state saved, heartbeat reports success" {
  run_ddns
  [ "$status" -eq 0 ]
  [ "$(cat "$STATE_DIR/current-ip")" = "203.0.113.7" ]
  [ "$(calls curl '-X PUT')" -eq 1 ]
  grep -q 'hc-ping.test/uuid/start$' "$STUB_LOG"
  pinged_ok
  ! pinged_fail
}

@test "non-verbose run reaches the end (regression: debug() killed cron runs under set -e)" {
  run_ddns
  [ "$status" -eq 0 ]
  [[ "$output" == *"State file updated"* ]]
}

@test "update preserves the record's proxied state" {
  run_ddns
  grep -q '"proxied":true' "$STUB_LOG"
}

@test "IP unchanged: no update, exit 0, and the heartbeat still pings" {
  mkdir -p "$STATE_DIR"
  echo "203.0.113.7" > "$STATE_DIR/current-ip"
  run_ddns
  [ "$status" -eq 0 ]
  [ "$(calls curl '-X PUT')" -eq 0 ]
  pinged_ok
  ! pinged_fail
}

@test "public IP lookup fails everywhere: exit 1 and /fail ping" {
  # Rules are first-match-wins, so start from an empty rule set instead of the defaults.
  : > "$STUB_DATA/curl.rules"
  stub_rule curl '*hc-ping.test*' 0 ''
  stub_rule curl '*ipify*' 22 ''
  stub_rule curl '*ifconfig.me*' 22 ''
  stub_rule curl '*icanhazip*' 22 ''
  run_ddns
  [ "$status" -eq 1 ]
  [[ "$output" == *"Could not determine public IP"* ]]
  pinged_fail
  [ ! -f "$STATE_DIR/current-ip" ]
}

@test "a non-IP answer from the lookup service is rejected" {
  : > "$STUB_DATA/curl.rules"
  stub_rule curl '*hc-ping.test*' 0 ''
  stub_rule curl '*api.ipify.org*' 0 '<html>rate limited</html>'
  run_ddns
  [ "$status" -eq 1 ]
  [ "$(calls curl '-X PUT')" -eq 0 ]
  pinged_fail
}

@test "no matching A record: exit 1, state not saved, /fail ping" {
  : > "$STUB_DATA/curl.rules"
  stub_rule curl '*hc-ping.test*' 0 ''
  stub_rule curl '*dns_records?type=A*' 0 '{"result":[]}'
  stub_rule curl '*api.ipify.org*' 0 '203.0.113.7'
  run_ddns
  [ "$status" -eq 1 ]
  [[ "$output" == *"No A record found"* ]]
  [ ! -f "$STATE_DIR/current-ip" ]
  pinged_fail
}

@test "Cloudflare rejects the update: exit 1, state not saved, /fail ping" {
  : > "$STUB_DATA/curl.rules"
  stub_rule curl '*hc-ping.test*' 0 ''
  stub_rule curl '*-X PUT*' 0 '{"success":false,"errors":[{"code":9109}]}'
  stub_rule curl '*dns_records?type=A*' 0 '{"result":[{"id":"rec1","proxied":false}]}'
  stub_rule curl '*api.ipify.org*' 0 '203.0.113.7'
  run_ddns
  [ "$status" -eq 1 ]
  [ ! -f "$STATE_DIR/current-ip" ]
  pinged_fail
}

@test "a broken heartbeat endpoint never changes the script's exit status" {
  : > "$STUB_DATA/curl.rules"
  stub_rule curl '*hc-ping.test*' 7 ''
  stub_rule curl '*api.ipify.org*' 0 '203.0.113.7'
  mkdir -p "$STATE_DIR"
  echo "203.0.113.7" > "$STATE_DIR/current-ip"
  run_ddns
  [ "$status" -eq 0 ]
}
