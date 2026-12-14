# Shared fixtures for the bats suites. Every test runs in its own temp dir with
# stubbed ssh/curl/hostname on PATH, so nothing touches a real host, Discord or
# Cloudflare. Stubs log every call to $STUB_LOG and answer from per-command rules.

REPO_ROOT="$(cd "$BATS_TEST_DIRNAME/../.." && pwd)"

# make_stub NAME: create an executable stub that logs its argv and replays rules.
# Rules live in $STUB_DATA/NAME.rules, one per line:  glob|exit_code|output
# The first rule whose glob matches the whole argument string wins; with no match
# the stub prints nothing and exits 0. Output is printed with printf %b (\n works).
make_stub() {
  local name="$1"
  cat > "$STUB_BIN/$name" <<'STUB'
#!/usr/bin/env bash
name=$(basename "$0")
printf '%s %s\n' "$name" "$*" >> "$STUB_LOG"
# One argument per line (calls separated by "--") so tests can check quoting exactly.
printf '%s\n' "$@" >> "$STUB_DATA/$name.argv"; echo "--" >> "$STUB_DATA/$name.argv"
rules="$STUB_DATA/$name.rules"
[[ -f "$rules" ]] || exit 0
while IFS='|' read -r glob rc out; do
  # shellcheck disable=SC2254  # the rule glob is meant to be a pattern
  case "$*" in
    $glob) printf '%b' "$out"; exit "${rc:-0}" ;;
  esac
done < "$rules"
exit 0
STUB
  chmod +x "$STUB_BIN/$name"
}

# stub_rule NAME GLOB EXIT OUTPUT: append a rule (earlier rules take priority).
stub_rule() {
  printf '%s|%s|%s\n' "$2" "$3" "$4" >> "$STUB_DATA/$1.rules"
}

# setup_stubs: call from setup(). Creates the stub dir and puts it first on PATH.
setup_stubs() {
  STUB_BIN="$BATS_TEST_TMPDIR/bin"
  STUB_DATA="$BATS_TEST_TMPDIR/stubdata"
  STUB_LOG="$BATS_TEST_TMPDIR/calls.log"
  mkdir -p "$STUB_BIN" "$STUB_DATA"
  : > "$STUB_LOG"
  export STUB_BIN STUB_DATA STUB_LOG
  make_stub ssh
  make_stub curl
  make_stub hostname
  PATH="$STUB_BIN:$PATH"
}

# calls NAME [PATTERN]: number of logged calls to NAME, optionally matching PATTERN.
calls() {
  grep -c -- "^$1 .*${2:-}" "$STUB_LOG" || true
}

# setup_watchdog: copy the watchdog tree into the temp dir and write a config.env,
# the way the host gets one rendered from config.env.j2. Sets WD to the copy.
setup_watchdog() {
  WD="$BATS_TEST_TMPDIR/wd"
  cp -r "$REPO_ROOT/watchdog" "$WD"
  export WATCHDOG_STATE_DIR="$BATS_TEST_TMPDIR/state"
  cat > "$WD/config.env" <<CFG
SSH_KEY="/nonexistent/key"
PVE1_IP="192.0.2.29"
ARR_STACK_IP="192.0.2.22"
ARR_NFS_MOUNT="/media"
NFS_CHECK_TIMEOUT="15"
CEPH_SLOW_OP_AGE_SECONDS="1800"
DISCORD_WEBHOOK="https://discord.test/hook"
CFG
}

# discord_posts: how many times the stub curl was asked to POST to the webhook.
discord_posts() {
  calls curl "discord.test/hook"
}
