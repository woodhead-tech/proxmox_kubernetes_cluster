#!/usr/bin/env bash
# Discord notification helper. Source this file, then call notify_discord.
#
# Dedupe: the watchdog runs every 5 minutes, so a standing problem (Ceph WARN, an offline
# printer) used to post the same message 288 times a day. Now a given problem posts once,
# repeats only every WATCHDOG_REPEAT_SECONDS (default 6h) while it persists, and posts a
# single "Recovered" notice when its check passes again (see notify_recovered).
#
# A problem is identified by level + check + message, with number+unit tokens (812MB, 1830s,
# 85%) masked so a drifting measurement does not look like a new problem. Names are kept, so
# "thinkcentre1" and "thinkcentre2" stay distinct. A level change (WARN -> ALERT) is a new
# problem and always posts. Every function here returns 0: under `set -e`, a trailing
# `[[ ... ]] && ...` that is false, or a failed Discord POST, would otherwise kill the caller.
#
# Delivery and dedupe are coupled on purpose: a message is only recorded as "sent" after Discord
# accepted it. A failed delivery (Discord down, DNS blip, revoked webhook) is logged, does not
# abort the calling check, and is retried on the next run instead of being suppressed for 6h.

WATCHDOG_STATE_DIR="${WATCHDOG_STATE_DIR:-/var/lib/watchdog/state}"
WATCHDOG_REPEAT_SECONDS="${WATCHDOG_REPEAT_SECONDS:-21600}"

_notify_key() {
    local level="$1" check="$2" message="$3" masked
    masked=$(printf '%s' "$message" | sed -E 's/[0-9]+(\.[0-9]+)?(ms|MB|GB|s|%)/N/g')
    printf '%s|%s|%s' "$level" "$check" "$masked" | sha256sum | cut -c1-16
}

notify_discord() {
    local level="$1"   # OK | WARN | ALERT
    local check="$2"   # check name
    local message="$3" # human-readable detail

    if [[ -z "${DISCORD_WEBHOOK:-}" ]]; then
        return 0
    fi

    # Dedupe everything except OK/recovery notices (those must always post). The state file is
    # only written AFTER a successful delivery (see the end of this function).
    local state="" now=""
    if [[ "$level" != "OK" ]]; then
        local key last
        key=$(_notify_key "$level" "$check" "$message")
        state="${WATCHDOG_STATE_DIR}/${check}.${key}"
        now=$(date +%s)
        mkdir -p "$WATCHDOG_STATE_DIR" 2>/dev/null || true
        if [[ -f "$state" ]]; then
            last=$(cat "$state" 2>/dev/null || echo 0)
            [[ "$last" =~ ^[0-9]+$ ]] || last=0
            if (( now - last < WATCHDOG_REPEAT_SECONDS )); then
                log "notify: suppressed repeat $level for $check (last sent $(( (now - last) / 60 ))m ago)"
                return 0
            fi
        fi
    fi

    local color emoji
    case "$level" in
        OK)    color=3066993;  emoji="✅" ;;
        WARN)  color=16776960; emoji="⚠️" ;;
        ALERT) color=15158332; emoji="🚨" ;;
        *)     color=10070709; emoji="ℹ️" ;;
    esac

    local hostname
    hostname=$(hostname -s 2>/dev/null || echo "watchdog")

    local payload
    payload=$(printf '{"embeds":[{"title":"%s [WATCHDOG] %s","description":"%s","color":%d,"footer":{"text":"host: %s • %s"}}]}' \
        "$emoji" "$check" \
        "$(echo "$message" | sed 's/"/\\"/g; s/$/\\n/' | tr -d '\n')" \
        "$color" \
        "$hostname" \
        "$(date -u '+%Y-%m-%d %H:%M UTC')")

    # -f makes HTTP errors (revoked webhook, 4xx/5xx) count as failures too. -S keeps curl's own
    # error text (host and reason only, never the webhook URL) in the log.
    if curl -fsS -X POST "$DISCORD_WEBHOOK" \
        -H "Content-Type: application/json" \
        -d "$payload" \
        --max-time 10 \
        --retry 2 \
        > /dev/null; then
        if [[ -n "$state" ]]; then
            echo "$now" > "$state" 2>/dev/null || true
        fi
    else
        log "notify: Discord delivery FAILED for $check ($level); will retry on the next run"
    fi
    return 0
}

# Call when a check passes. If it had open (deduped) notifications, clear them and post one
# "Recovered" message; if it never complained, this is silent.
notify_recovered() {
    local check="$1" f any=0
    shopt -s nullglob
    for f in "${WATCHDOG_STATE_DIR}/${check}".*; do
        rm -f "$f"
        any=1
    done
    shopt -u nullglob
    if [[ $any -eq 1 ]]; then
        notify_discord OK "$check" "Recovered: this check is passing again."
    fi
    return 0
}

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"
}
