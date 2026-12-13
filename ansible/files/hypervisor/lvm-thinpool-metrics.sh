#!/usr/bin/env bash
# lvm-thinpool-metrics - export LVM thin-pool data and METADATA usage for node-exporter's textfile collector.
# Why: pve-exporter already reports thin-pool data %, but not metadata %, and a thin pool whose metadata fills
# goes read-only just like a full data area (see docs/runbooks/lvm-thin-pool-exhaustion.md).
# Runs from cron every minute. Writes atomically so node-exporter never reads a half-written file.
set -euo pipefail

# cron runs with PATH=/usr/bin:/bin, where lvs (in /usr/sbin) is not found: the script failed every minute and the
# metric went stale (found 2026-12-13; ~2,280 stray temp files per node had piled up since Dec 11).
export PATH=/usr/sbin:/sbin:/usr/bin:/bin

OUT_DIR="${TEXTFILE_DIR:-/var/lib/prometheus/node-exporter}"
OUT="${OUT_DIR}/lvm_thinpool.prom"
TMP=$(mktemp "${OUT}.XXXXXX")
# Remove the temp file if lvs/awk fails half way (set -e would exit and leave a stray .XXXXXX file in the textfile directory).
# After the final mv the file no longer exists, so the trap is a harmless no-op on success.
trap 'rm -f "$TMP"' EXIT

{
    echo '# HELP lvm_thinpool_data_percent LVM thin pool data usage in percent'
    echo '# TYPE lvm_thinpool_data_percent gauge'
    echo '# HELP lvm_thinpool_metadata_percent LVM thin pool metadata usage in percent'
    echo '# TYPE lvm_thinpool_metadata_percent gauge'
    # attr starting with "t" = thin pool; skip pools that report no usage (inactive)
    lvs --noheadings --separator '|' -o vg_name,lv_name,lv_attr,data_percent,metadata_percent 2>/dev/null \
        | awk -F'|' '{ for (i = 1; i <= NF; i++) gsub(/^ +| +$/, "", $i) }
                     $3 ~ /^t/ && $4 != "" && $5 != "" {
                         printf "lvm_thinpool_data_percent{vg=\"%s\",pool=\"%s\"} %s\n", $1, $2, $4
                         printf "lvm_thinpool_metadata_percent{vg=\"%s\",pool=\"%s\"} %s\n", $1, $2, $5
                     }'
} > "$TMP"

chmod 644 "$TMP"
mv "$TMP" "$OUT"
