#!/usr/bin/env bash
# Idempotent setup of Libby's SMB access on TrueNAS (Kanboard #305).
# Needs: BW_SESSION exported, jq, curl. TrueNAS has no SSH, so this uses the REST API (/api/v2.0).
# Secrets stay in-process: the admin login is read from Vaultwarden and the new libby password is
# generated here and saved straight back to Vaultwarden. Nothing is printed or written to disk.
set -euo pipefail

NAS=192.168.86.40
LAN=192.168.86.0/24
ADMIN_ITEM="TrueNAS Web UI (truenas_admin)"
LIBBY_ITEM="TrueNAS SMB - libby"

item=$(bw get item "$ADMIN_ITEM")
USR=$(jq -r .login.username <<<"$item"); PW=$(jq -r .login.password <<<"$item"); unset item
tn() { # METHOD PATH [json]
  local a=(-sk --max-time 30 -u "$USR:$PW" -X "$1" -H 'Content-Type: application/json')
  [ $# -ge 3 ] && a+=(-d "$3")
  curl "${a[@]}" "https://$NAS/api/v2.0$2"
}
wait_job() { for _ in $(seq 30); do
  s=$(tn GET "/core/get_jobs?id=$1" | jq -r '.[0].state'); [ "$s" = SUCCESS ] && return 0
  [ "$s" = FAILED ] && { echo "job $1 failed" >&2; return 1; }; sleep 1; done; }

# 1. Datasets: private (libby only) and a shared drop folder (family group). Created only if missing.
for ds in libby family-shared; do
  tn GET "/pool/dataset?extra.flat=true" | jq -e --arg n "tank/$ds" '.[]|select(.name==$n)' >/dev/null \
    || tn POST /pool/dataset "{\"name\":\"tank/$ds\"}" >/dev/null
done

# 2. Group and user. The password is only generated when the user does not exist yet.
tn GET /group | jq -e '.[]|select(.name=="family")' >/dev/null || tn POST /group '{"name":"family","smb":true}' >/dev/null
if ! tn GET /user | jq -e '.[]|select(.username=="libby")' >/dev/null; then
  gid=$(tn GET /group | jq '.[]|select(.name=="family")|.id'); pass=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)
  tn POST /user "$(jq -n --arg p "$pass" --argjson g "$gid" '{username:"libby",full_name:"Libby Woodward",password:$p,group_create:true,groups:[$g],home:"/var/empty",shell:"/usr/sbin/nologin",smb:true}')" >/dev/null
  bw get template item | jq --arg p "$pass" --arg n "$LIBBY_ITEM" '.type=1|.name=$n|.login={username:"libby",password:$p,uris:[{uri:"smb://'$NAS'"}]}' | bw encode | bw create item >/dev/null
  unset pass
fi
uid=$(tn GET /user | jq '.[]|select(.username=="libby")|.uid'); fam=$(tn GET /group | jq '.[]|select(.name=="family")|.gid')
lib=$(tn GET /group | jq '.[]|select(.name=="libby")|.gid')

# 3. Permissions (POSIX mode strings must be 000-777 here: no setgid digit)
wait_job "$(tn POST /filesystem/setperm "{\"path\":\"/mnt/tank/libby\",\"uid\":$uid,\"gid\":$lib,\"mode\":\"700\",\"options\":{\"stripacl\":true}}")"
wait_job "$(tn POST /filesystem/setperm "{\"path\":\"/mnt/tank/family-shared\",\"uid\":$uid,\"gid\":$fam,\"mode\":\"770\",\"options\":{\"stripacl\":true}}")"

# 4. Shares. One per approved folder so adult/, downloads/, pxe/ and booth/ in tank/media stay hidden.
# purpose=NO_PRESET is required: DEFAULT_SHARE silently overwrites ro/hostsallow on save.
share() { # name path ro
  local id body
  body="{\"name\":\"$1\",\"path\":\"$2\",\"purpose\":\"NO_PRESET\",\"ro\":$3,\"abe\":true,\"guestok\":false,\"browsable\":true,\"hostsallow\":[\"$LAN\"],\"enabled\":true}"
  id=$(tn GET /sharing/smb | jq -r --arg n "$1" '.[]|select(.name==$n)|.id')
  if [ -n "$id" ]; then tn PUT "/sharing/smb/id/$id" "$body" >/dev/null; else tn POST /sharing/smb "$body" >/dev/null; fi
}
share libby         /mnt/tank/libby         false
share family-shared /mnt/tank/family-shared false
share photos        /mnt/tank/media/immich  true
for d in movies tv music books; do share "media-$d" "/mnt/tank/media/$d" true; done

# 5. Service on and enabled at boot
tn POST /service/start '{"service":"cifs"}' >/dev/null || true   # already running is fine
tn PUT /service/id/cifs '{"enable":true}' >/dev/null
tn GET /sharing/smb | jq -r '.[]|"\(.name)\tro=\(.ro)\t\(.path)"'
