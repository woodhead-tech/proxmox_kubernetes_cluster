#!/usr/bin/env bash
# Homelab watchdog orchestrator.
# Runs all health checks sequentially, logs results, notifies Discord on issues.
# Designed to run from cron every 5 minutes on the monitoring LXC.
#
# Exit codes: 0=all OK, 1=issues detected (some remediated), 2=escalation needed
set -euo pipefail

WATCHDOG_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG="$WATCHDOG_DIR/config.env"
LOG_DIR="/var/log/watchdog"
LOG_FILE="$LOG_DIR/watchdog.log"

# shellcheck source=lib/notify.sh
source "$WATCHDOG_DIR/lib/notify.sh"

[[ -f "$CONFIG" ]] || { echo "ERROR: $CONFIG not found. Copy config.env.example to config.env."; exit 1; }
# shellcheck source=/dev/null  # config.env is rendered on the host from config.env.j2
source "$CONFIG"

mkdir -p "$LOG_DIR"
exec > >(tee -a "$LOG_FILE") 2>&1

# Heartbeat (optional): HC_PING_URL in config.env. Pinged at the END of a run that completed,
# whatever its exit code (1/2 mean "found problems", still a working watchdog). A crash or a
# dead cron never reaches the ping, so the external check alerts on the silence.
hc_ping() {
    if [[ -n "${HC_PING_URL:-}" ]]; then
        curl -fsS -m 10 --retry 3 -o /dev/null "${HC_PING_URL}${1:-}" 2>/dev/null || true
    fi
    return 0
}

log "=== watchdog run start ==="
hc_ping /start

CHECKS=(
    "check-ceph"
    "check-corosync"
    "check-arp"
    "check-nfs"
    # "check-klipper"  # DISABLED 2026-12-10: Klipper alerts muted (printers offline)
    "check-etcd"
)

overall_exit=0

for check in "${CHECKS[@]}"; do
    script="$WATCHDOG_DIR/checks/${check}.sh"

    if [[ ! -x "$script" ]]; then
        log "SKIP $check — not executable or not found"
        continue
    fi

    set +e
    "$script"
    rc=$?
    set -e

    case $rc in
        0) log "$check: OK"; notify_recovered "${check#check-}" ;;
        1) log "$check: WARN (remediation applied)"; [[ $overall_exit -lt 1 ]] && overall_exit=1 ;;
        2) log "$check: ALERT (escalation needed)"; overall_exit=2 ;;
        *) log "$check: unknown exit $rc"; overall_exit=2 ;;
    esac
done

log "=== watchdog run end (exit $overall_exit) ==="
hc_ping
exit $overall_exit
