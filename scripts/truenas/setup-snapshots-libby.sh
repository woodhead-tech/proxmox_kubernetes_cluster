#!/usr/bin/env bash
# Idempotent periodic ZFS snapshots for tank/libby on TrueNAS (Kanboard #307, laptop backup plan layer 4).
# Gives Libby's laptop backup (laptop-backup/ in her share) older versions to restore from, and protects
# against deletes and ransomware. Needs: BW_SESSION exported, bw, jq, curl. TrueNAS has no SSH, so this uses
# the REST API; the admin login goes to curl via a config fd, never argv, and nothing secret is printed.
set -euo pipefail
: "${BW_SESSION:?export BW_SESSION=\$(bw unlock --raw) first}"

NAS=192.168.86.40
DATASET=tank/libby
ADMIN_ITEM="TrueNAS Web UI (truenas_admin)"

item=$(bw get item "$ADMIN_ITEM")
USR=$(jq -er .login.username <<<"$item"); PW=$(jq -er .login.password <<<"$item"); unset item

# -f/-S: any HTTP error aborts instead of being mistaken for "not found".
tn() { # METHOD PATH [json body]
  # The -K <(...) must sit inline in the curl command: the fd would be closed if built into an array first.
  local a=(-sS --fail-with-body -k --max-time 30 -X "$1" -H 'Content-Type: application/json')
  if [ $# -ge 3 ]; then printf '%s' "$3" | curl "${a[@]}" -K <(printf 'user = "%s:%s"\n' "$USR" "$PW") --data-binary @- "https://$NAS/api/v2.0$2"
  else curl "${a[@]}" -K <(printf 'user = "%s:%s"\n' "$USR" "$PW") "https://$NAS/api/v2.0$2"; fi
}

# The dataset must already exist (created by setup-smb-libby.sh); fail rather than snapshot nothing.
tn GET "/pool/dataset/id/tank%2Flibby" | jq -e '.name=="tank/libby"' >/dev/null

# allow_empty must be true: with false, TrueNAS skips a snapshot when nothing changed since the latest snapshot of ANY
# tier, so the hourly task would keep resetting that baseline and starve the daily/weekly tiers (no 30-day/8-week history).
# Empty snapshots cost only metadata and the count is capped (24 + 30 + 8).
# ensure_task PREFIX KEEP_VALUE KEEP_UNIT MINUTE HOUR DOM MONTH DOW
# A distinct naming prefix per tier keeps each tier's retention from pruning another tier's snapshots.
ensure_task() {
  local prefix=$1 val=$2 unit=$3 min=$4 hour=$5 dom=$6 mon=$7 dow=$8 body id
  body=$(jq -nc --arg d "$DATASET" --arg n "${prefix}-%Y-%m-%d_%H-%M" --argjson v "$val" --arg u "$unit" \
    --arg mi "$min" --arg h "$hour" --arg dm "$dom" --arg mo "$mon" --arg dw "$dow" \
    '{dataset:$d,recursive:false,enabled:true,allow_empty:true,naming_schema:$n,lifetime_value:$v,lifetime_unit:$u,
      schedule:{minute:$mi,hour:$h,dom:$dm,month:$mo,dow:$dw}}')
  id=$(tn GET /pool/snapshottask | jq -r --arg d "$DATASET" --arg p "${prefix}-" \
    '[.[]|select(.dataset==$d and (.naming_schema|startswith($p)))][0].id // empty')
  if [ -n "$id" ]; then tn PUT "/pool/snapshottask/id/$id" "$body" >/dev/null; echo "updated $prefix (task $id)"
  else id=$(tn POST /pool/snapshottask "$body" | jq -er .id); echo "created $prefix (task $id)"; fi
}
ensure_task hourly 24 HOUR 0  '*' '*' '*' '*'   # every hour, keep 24 hours
ensure_task daily  30 DAY  30 2   '*' '*' '*'   # 02:30 daily, keep 30 days
ensure_task weekly 8  WEEK 30 3   '*' '*' '0'   # Sunday 03:30, keep 8 weeks

# Make .zfs/snapshot browsable so restores are a copy from \\NAS\libby\.zfs\snapshot (Previous Versions in Explorer also works).
tn PUT "/pool/dataset/id/tank%2Flibby" '{"snapdir":"VISIBLE"}' >/dev/null
echo "snapdir set to VISIBLE on $DATASET"
