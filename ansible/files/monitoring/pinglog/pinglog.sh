#!/usr/bin/env bash
# Wired-side LAN ping logger: records only loss and slow replies, so the log stays small
# and each entry can be matched to Nest loop bursts or client-side timeouts.
# Override per host with PINGLOG_TARGETS (systemd drop-in) so a host does not ping itself.
TARGETS="${PINGLOG_TARGETS:-192.168.86.1 192.168.86.20 192.168.86.29 192.168.86.30 192.168.86.31 192.168.86.130}"
SLOW_MS=50
LOG=/var/log/pinglog.log
probe() {
  local t=$1 out rtt
  if ! out=$(ping -c1 -W1 "$t" 2>&1); then
    echo "$(date -u +%FT%TZ) $t LOSS" >> "$LOG"
  else
    rtt=$(sed -n 's/.*time=\([0-9.]*\) ms.*/\1/p' <<<"$out")
    # awk handles the float compare; bash can't. Skip if ping exited 0 with no time= field.
    [ -n "$rtt" ] && awk -v r="$rtt" -v s="$SLOW_MS" 'BEGIN{exit !(r+0>s+0)}' && echo "$(date -u +%FT%TZ) $t SLOW ${rtt}ms" >> "$LOG"
  fi
}
while true; do
  for t in $TARGETS; do probe "$t" & done
  wait
  sleep 1
done
