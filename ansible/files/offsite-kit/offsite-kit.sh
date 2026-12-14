#!/usr/bin/env bash
# Offsite "rebuild kit": gather the small set of state needed to rebuild the lab if the house is lost,
# encrypt it to a GPG PUBLIC key (this node cannot decrypt it), and upload it to the write-only S3 bucket.
# WHY public-key: the node holds only what is needed to encrypt, so a compromised hypervisor cannot read old kits.
# WHY collect-and-continue: one broken source must not stop the other pieces from being backed up; failures are
# recorded in MANIFEST.txt, in the metric, and in the exit code.
set -uo pipefail
umask 077

CONF=/etc/offsite-kit
# shellcheck disable=SC1091
source "$CONF/writer.env"          # AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, BUCKET, REGION (mode 600)
FPR=$(cat "$CONF/recipient.fpr")
TEXTFILE_DIR=/var/lib/prometheus/node-exporter   # where the node exporter on the Proxmox hosts reads textfile metrics
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
W=$(mktemp -d /var/tmp/offsite-kit.XXXXXX)
OUT=/var/tmp/kit-$STAMP.tar.gpg
trap 'rm -rf "$W" "$OUT"' EXIT
FAILS=()

# Reach the node that currently hosts a container (CTs migrate): map node name -> address.
node_addr() { case "$1" in thinkcentre1) echo local;; thinkcentre2) echo 192.168.86.30;; thinkcentre3) echo 192.168.86.31;; tower1) echo 192.168.86.130;; esac; }
ctexec() { # ctexec <vmid> <command...>
  local id=$1; shift
  local node; node=$(basename "$(dirname "$(dirname "$(ls /etc/pve/nodes/*/lxc/"$id".conf)")")")
  local addr; addr=$(node_addr "$node")
  if [ "$addr" = local ]; then pct exec "$id" -- "$@"
  else ssh -o BatchMode=yes -o ConnectTimeout=15 "root@$addr" pct exec "$id" -- "$@"; fi
}

# step <output-file> <command...>: run, require a non-trivial result, otherwise record the failure and drop the file.
step() {
  local name=$1; shift
  if "$@" >"$W/$name" 2>"$W/$name.err" && [ "$(stat -c %s "$W/$name")" -gt "${MIN_BYTES:-200}" ]; then
    rm -f "$W/$name.err"
  else
    FAILS+=("$name"); mv -f "$W/$name.err" "$W/$name.FAILED.txt"; rm -f "$W/$name"
  fi
}

step pve-etc.tgz          tar -C / -czf - etc/pve etc/corosync etc/hosts etc/network/interfaces etc/ssh/ssh_host_ed25519_key.pub
step pbs-config.tgz       ctexec 223 tar -C / -czf - etc/proxmox-backup
step traefik.tgz          ctexec 200 tar -C / -czf - etc/traefik
step authentik-db.sql.gz  bash -c "$(declare -f ctexec node_addr); ctexec 207 docker exec authentik-postgres sh -c 'pg_dump -U \"\${POSTGRES_USER:-authentik}\" \"\${POSTGRES_DB:-authentik}\"' | gzip"
step authentik-opt.tgz    ctexec 207 tar -C /opt/authentik --exclude=./postgres --exclude=./redis -czf - .
# Vaultwarden runs SQLite in WAL mode, so a raw copy can be inconsistent: use its own online backup command first,
# keep only the newest three db_* backups in the data dir, and leave out the live db files.
step vaultwarden.tgz      ctexec 226 sh -c 'docker exec vaultwarden /vaultwarden backup >/dev/null 2>&1; cd /opt/vaultwarden/data && ls -t db_*.sqlite3 2>/dev/null | tail -n +4 | xargs -r rm -f; cd /opt/vaultwarden && tar -czf - --exclude=data/db.sqlite3 --exclude=data/db.sqlite3-shm --exclude=data/db.sqlite3-wal --exclude=data/tmp .'
# Kanboard is the backlog source of truth: compose file, its data volume (SQLite with the default rollback journal, so an
# idle copy is consistent) and plugins. The stale *.orig copies in the data volume are skipped.
step kanboard-opt.tgz     ctexec 211 tar -C /opt/kanboard -czf - .
step kanboard-data.tgz    ctexec 211 tar -C /var/lib/docker/volumes/kanboard_kanboard_data/_data --exclude='*.orig' -czf - .
# The plugins volume is empty today, so a tiny archive is legitimate here.
MIN_BYTES=20 step kanboard-plugins.tgz ctexec 211 tar -C /var/lib/docker/volumes/kanboard_kanboard_plugins/_data -czf - .

# Manifest: what is inside, how big, and what failed.
{
  echo "kit $STAMP from $(hostname)"; echo "recipient $FPR"
  # ls output is only a human-readable manifest; names here are script-controlled
  # shellcheck disable=SC2012
  (cd "$W" && sha256sum ./* 2>/dev/null | grep -v MANIFEST; ls -l --time-style=+%F ./* | awk '{print $5, $7}')
  echo "failed: ${FAILS[*]:-none}"
} >"$W/MANIFEST.txt"

# Encrypt: whole directory as one tar stream to the recipient public key.
if ! tar -C "$W" -cf - . | gpg --homedir "$CONF/gnupg" --batch --yes --trust-model always -r "$FPR" -e -o "$OUT"; then
  echo "encryption failed" >&2; exit 2
fi
SIZE=$(stat -c %s "$OUT"); MD5=$(md5sum "$OUT" | cut -d' ' -f1); SHA=$(sha256sum "$OUT" | cut -d' ' -f1)
KEY="kit/${STAMP:0:4}/kit-$STAMP.tar.gpg"

# Upload with curl's SigV4 signer (no AWS CLI on the hypervisor). A single PUT's ETag is the MD5 of the body,
# so comparing it proves the object arrived intact. Ask for a header dump to read the ETag.
HDR=$(curl -sS -D - -o /dev/null --aws-sigv4 "aws:amz:$REGION:s3" --user "$AWS_ACCESS_KEY_ID:$AWS_SECRET_ACCESS_KEY" \
  -H "x-amz-content-sha256: $SHA" -T "$OUT" "https://$BUCKET.s3.$REGION.amazonaws.com/$KEY")
# curl -T sends Expect: 100-continue, so the dump holds two status lines: the final one is the real result.
CODE=$(echo "$HDR" | awk '/^HTTP/{c=$2} END{print c}'); ETAG=$(echo "$HDR" | tr -d '\r"' | awk -F': ' 'tolower($1)=="etag"{print $2}')
OK=0
if [ "$CODE" = 200 ] && [ "$ETAG" = "$MD5" ]; then OK=1; else echo "upload failed: http=$CODE etag=$ETAG want=$MD5" >&2; fi

# Metrics for Prometheus (alert if last success is old) when the textfile collector exists.
# chmod 644: the umask above makes files 600 and the exporter runs as a different user, which made it fail to read the file.
if [ -d "$TEXTFILE_DIR" ]; then
  {
    echo "offsite_kit_last_attempt_timestamp $(date +%s)"
    [ "$OK" = 1 ] && echo "offsite_kit_last_success_timestamp $(date +%s)"
    echo "offsite_kit_last_bytes $SIZE"; echo "offsite_kit_failed_sources ${#FAILS[@]}"
  } >"$TEXTFILE_DIR/offsite_kit.prom.$$" && chmod 644 "$TEXTFILE_DIR/offsite_kit.prom.$$" && mv "$TEXTFILE_DIR/offsite_kit.prom.$$" "$TEXTFILE_DIR/offsite_kit.prom"
fi
echo "kit $KEY size=$SIZE upload_ok=$OK failed_sources=${FAILS[*]:-none}"
[ "$OK" = 1 ] && [ ${#FAILS[@]} -eq 0 ]
