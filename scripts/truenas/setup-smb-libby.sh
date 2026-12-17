#!/usr/bin/env bash
# Idempotent setup of Libby's SMB access on TrueNAS (Kanboard #305); also creates Brandon's SMB user (bwoodwar).
# Needs: BW_SESSION exported, bw, jq, curl, openssl. TrueNAS has no SSH, so this uses the REST API.
# Secrets are kept off process command lines: the admin login goes to curl via a config fd, request
# bodies via stdin, and the generated libby password reaches jq via the environment. Nothing is
# printed or written to disk; the password is saved to Vaultwarden.
set -euo pipefail
: "${BW_SESSION:?export BW_SESSION=\$(bw unlock --raw) first}"

NAS=192.168.86.40
LAN=192.168.86.0/24
ADMIN_ITEM="TrueNAS Web UI (truenas_admin)"
LIBBY_ITEM="TrueNAS SMB - libby"
BRANDON_ITEM="TrueNAS SMB - bwoodwar"

item=$(bw get item "$ADMIN_ITEM")
USR=$(jq -er .login.username <<<"$item"); PW=$(jq -er .login.password <<<"$item"); unset item

# -f/-S: any HTTP error aborts the script instead of being mistaken for "not found".
tn() { # METHOD PATH [json body]
  # The -K <(...) must sit inline in the curl command: the fd would be closed if built into an array first.
  local a=(-sS --fail-with-body -k --max-time 30 -X "$1" -H 'Content-Type: application/json')
  if [ $# -ge 3 ]; then printf '%s' "$3" | curl "${a[@]}" -K <(printf 'user = "%s:%s"\n' "$USR" "$PW") --data-binary @- "https://$NAS/api/v2.0$2"
  else curl "${a[@]}" -K <(printf 'user = "%s:%s"\n' "$USR" "$PW") "https://$NAS/api/v2.0$2"; fi
}
wait_job() { # fail loudly on bad id, FAILED/ABORTED, or a 60s timeout
  local s
  [[ "$1" =~ ^[0-9]+$ ]] || { echo "bad job id: $1" >&2; return 1; }
  for _ in $(seq 60); do
    s=$(tn GET "/core/get_jobs?id=$1" | jq -r '.[0].state')
    case "$s" in SUCCESS) return 0;; FAILED|ABORTED) echo "job $1 $s" >&2; return 1;; esac
    sleep 1
  done
  echo "job $1 timed out" >&2; return 1
}

# 1. Datasets: private (libby only) and a shared drop folder (family group). Created only if missing.
datasets=$(tn GET "/pool/dataset?extra.flat=true")
for ds in libby family-shared; do
  jq -e --arg n "tank/$ds" '.[]|select(.name==$n)' <<<"$datasets" >/dev/null \
    || tn POST /pool/dataset "$(jq -nc --arg n "tank/$ds" '{name:$n}')" >/dev/null
done

# 2. Group and user. The password is generated once and saved to Vaultwarden BEFORE the user is
# created, so a failure in between never loses it and a re-run reuses the saved one.
groups=$(tn GET /group)
jq -e '.[]|select(.name=="family")' <<<"$groups" >/dev/null || tn POST /group '{"name":"family","smb":true}' >/dev/null
users=$(tn GET /user)
# ensure_smb_user USERNAME "Full Name" "Vaultwarden item name": SMB-only member of family, nologin.
ensure_smb_user() {
  local name=$1 full=$2 vitem=$3 pass gid body
  jq -e --arg u "$name" '.[]|select(.username==$u)' <<<"$users" >/dev/null && return 0
  pass=$(bw get password "$vitem" 2>/dev/null || true)
  if [ -z "$pass" ]; then
    pass=$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-20)
    bw get template item | P="$pass" N="$NAS" I="$vitem" U="$name" \
      jq '.type=1|.name=$ENV.I|.login={username:$ENV.U,password:$ENV.P,uris:[{uri:("smb://"+$ENV.N)}]}' \
      | bw encode | bw create item >/dev/null
  fi
  gid=$(tn GET /group | jq -er '.[]|select(.name=="family")|.id')
  body=$(P="$pass" G="$gid" U="$name" F="$full" jq -nc '{username:$ENV.U,full_name:$ENV.F,password:$ENV.P,group_create:true,groups:[($ENV.G|tonumber)],home:"/var/empty",shell:"/usr/sbin/nologin",smb:true}')
  tn POST /user "$body" >/dev/null
}
ensure_smb_user libby    "Libby Woodward"   "$LIBBY_ITEM"
ensure_smb_user bwoodwar "Brandon Woodward" "$BRANDON_ITEM"
uid=$(tn GET /user  | jq -er '.[]|select(.username=="libby")|.uid')
fam=$(tn GET /group | jq -er '.[]|select(.name=="family")|.gid')
lib=$(tn GET /group | jq -er '.[]|select(.name=="libby")|.gid')

# 3. Permissions (setperm rejects 4-digit modes, so no setgid digit; family-shared relies on the
# share's force group below instead). stripacl wipes ACLs, so do not hand-edit ACLs on these.
wait_job "$(tn POST /filesystem/setperm "$(jq -nc --argjson u "$uid" --argjson g "$lib" '{path:"/mnt/tank/libby",uid:$u,gid:$g,mode:"700",options:{stripacl:true}}')")"
wait_job "$(tn POST /filesystem/setperm "$(jq -nc --argjson u "$uid" --argjson g "$fam" '{path:"/mnt/tank/family-shared",uid:$u,gid:$g,mode:"770",options:{stripacl:true}}')")"

# 4. Shares. One per approved folder so adult/, downloads/, pxe/ and booth/ in tank/media stay hidden.
# purpose=NO_PRESET is required: DEFAULT_SHARE silently overwrites ro/hostsallow on save.
shares=$(tn GET /sharing/smb)
share() { # name path ro [auxsmbconf]
  local id body
  body=$(jq -nc --arg n "$1" --arg p "$2" --argjson ro "$3" --arg lan "$LAN" --arg aux "${4:-}" \
    '{name:$n,path:$p,purpose:"NO_PRESET",ro:$ro,abe:true,guestok:false,browsable:true,hostsallow:[$lan],enabled:true,auxsmbconf:$aux}')
  id=$(jq -r --arg n "$1" '.[]|select(.name==$n)|.id' <<<"$shares")
  if [ -n "$id" ]; then tn PUT "/sharing/smb/id/$id" "$body" >/dev/null; else tn POST /sharing/smb "$body" >/dev/null; fi
}
share libby         /mnt/tank/libby         false
# Only @family members may connect; their files are forced group-writable. "+family" only forces the
# group for users who are already members, so a non-family SMB user can never ride the force group in.
share family-shared /mnt/tank/family-shared false $'valid users = @family\nforce group = +family\ncreate mask = 0660\ndirectory mask = 0770\nforce create mode = 0660\nforce directory mode = 0770'
share photos        /mnt/tank/media/immich  true
for d in movies tv music books; do share "media-$d" "/mnt/tank/media/$d" true; done

# 5. Service: start only if not running, always enable at boot
state=$(tn GET /service | jq -r '.[]|select(.service=="cifs")|.state')
[ "$state" = RUNNING ] || tn POST /service/start '{"service":"cifs"}' >/dev/null
tn PUT /service/id/cifs '{"enable":true}' >/dev/null
tn GET /sharing/smb | jq -r '.[]|"\(.name)\tro=\(.ro)\t\(.path)"'
