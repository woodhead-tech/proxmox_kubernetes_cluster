#!/usr/bin/env bash
# step-backend-certs.sh - Issue and renew step-ca ECDSA P-256 TLS certs for internal HTTPS backends (Kanboard #273/#278).
#
# Runs on pve1 (hosts step-ca CT 222 and Vaultwarden CT 226; SSHs to pve2/pve3/tower1).
# Idempotent: skips any target whose cert is already issued by Woodhead Home CA with >= RENEW_DAYS remaining.
# Only replaces custom serving certs (pveproxy-ssl on Proxmox, proxy.pem on PBS, ssl/cert.pem on Vaultwarden);
# never touches Proxmox cluster pve-ssl.pem or restarts any LXC (NFS hands-off rule).
set -euo pipefail
umask 077

RENEW_DAYS=${RENEW_DAYS:-30}
NOT_AFTER=${NOT_AFTER:-2160h}
CA_ISSUER="Woodhead Home CA"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=8)

W=$(mktemp -d /tmp/step-backend-certs.XXXXXX)
trap 'rm -rf "$W"; pct exec 222 -- docker exec step-ca rm -f /tmp/issue.crt /tmp/issue.key 2>/dev/null || true' EXIT

# Check whether PEM on stdin needs renewal (missing, wrong issuer, or expiring within RENEW_DAYS).
needs_renew() {
  local pem="$1"
  [ -s "$pem" ] || return 0
  openssl x509 -in "$pem" -noout -issuer 2>/dev/null | grep -q "$CA_ISSUER" || return 0
  openssl x509 -in "$pem" -noout -checkend $((RENEW_DAYS * 86400)) >/dev/null 2>&1 || return 0
  return 1
}

# Issue an ECDSA P-256 leaf+intermediate chain from step-ca CT 222 into $2 (crt) and $3 (key).
issue_cert() {
  local cn="$1" out_crt="$2" out_key="$3"; shift 3
  local san_args=() s
  for s in "$@"; do san_args+=(--san "$s"); done
  pct exec 222 -- docker exec step-ca step ca certificate "$cn" /tmp/issue.crt /tmp/issue.key \
    --provisioner homelab-tls \
    --provisioner-password-file /home/step/secrets/homelab-tls.pass \
    --not-after "$NOT_AFTER" --kty EC --crv P-256 --force \
    "${san_args[@]}" >/dev/null
  pct exec 222 -- docker exec step-ca cat /tmp/issue.crt > "$out_crt"
  pct exec 222 -- docker exec step-ca cat /tmp/issue.key > "$out_key"
  pct exec 222 -- docker exec step-ca rm -f /tmp/issue.crt /tmp/issue.key
  [ -s "$out_crt" ] && [ -s "$out_key" ]
}

RENEWED=0

# 1. Proxmox VE nodes (pveproxy-ssl only; pve-ssl cluster cert stays untouched).
for spec in \
  "thinkcentre1 192.168.86.29" \
  "thinkcentre2 192.168.86.30" \
  "thinkcentre3 192.168.86.31" \
  "tower1 192.168.86.130"; do
  read -r node ip <<< "$spec"
  cur="/etc/pve/nodes/$node/pveproxy-ssl.pem"
  if needs_renew "$cur"; then
    echo "issuing cert for Proxmox node $node ($ip)"
    issue_cert "${node}.lan" "$W/$node.crt" "$W/$node.key" "$ip" "$node" "${node}.lan" "proxmox.woodhead.tech"
    if [ "$ip" = "192.168.86.29" ]; then
      pvenode cert set "$W/$node.crt" "$W/$node.key" --force --restart >/dev/null
    else
      scp "${SSH_OPTS[@]}" "$W/$node.crt" "root@$ip:/tmp/pve-cert.pem" >/dev/null
      scp "${SSH_OPTS[@]}" "$W/$node.key" "root@$ip:/tmp/pve-cert.key" >/dev/null
      ssh "${SSH_OPTS[@]}" "root@$ip" "chmod 600 /tmp/pve-cert.key && pvenode cert set /tmp/pve-cert.pem /tmp/pve-cert.key --force --restart >/dev/null && rm -f /tmp/pve-cert.pem /tmp/pve-cert.key"
    fi
    RENEWED=$((RENEWED + 1))
  else
    echo "ok: Proxmox node $node ($ip)"
  fi
done

# 2. Proxmox Backup Server (CT 223 on thinkcentre3 / 192.168.86.31).
ssh "${SSH_OPTS[@]}" root@192.168.86.31 "pct exec 223 -- cat /etc/proxmox-backup/proxy.pem" > "$W/pbs-cur.pem" 2>/dev/null || true
if needs_renew "$W/pbs-cur.pem"; then
  echo "issuing cert for PBS CT 223 (192.168.86.49)"
  issue_cert "pbs.lan" "$W/pbs.crt" "$W/pbs.key" "192.168.86.49" "pbs" "pbs.lan" "pbs.woodhead.tech"
  scp "${SSH_OPTS[@]}" "$W/pbs.crt" root@192.168.86.31:/tmp/pbs-proxy.pem >/dev/null
  scp "${SSH_OPTS[@]}" "$W/pbs.key" root@192.168.86.31:/tmp/pbs-proxy.key >/dev/null
  ssh "${SSH_OPTS[@]}" root@192.168.86.31 "
    set -e
    pct push 223 /tmp/pbs-proxy.pem /etc/proxmox-backup/proxy.pem.new
    pct push 223 /tmp/pbs-proxy.key /etc/proxmox-backup/proxy.key.new
    rm -f /tmp/pbs-proxy.pem /tmp/pbs-proxy.key
    pct exec 223 -- bash -c '
      set -e
      chown root:backup /etc/proxmox-backup/proxy.pem.new /etc/proxmox-backup/proxy.key.new
      chmod 640 /etc/proxmox-backup/proxy.pem.new /etc/proxmox-backup/proxy.key.new
      mv /etc/proxmox-backup/proxy.pem.new /etc/proxmox-backup/proxy.pem
      mv /etc/proxmox-backup/proxy.key.new /etc/proxmox-backup/proxy.key
      systemctl reload-or-restart proxmox-backup-proxy
    '
  "
  RENEWED=$((RENEWED + 1))
else
  echo "ok: PBS CT 223 (192.168.86.49)"
fi

# 3. Vaultwarden (CT 226 on pve1).
pct exec 226 -- cat /opt/vaultwarden/ssl/cert.pem > "$W/vw-cur.pem" 2>/dev/null || true
if needs_renew "$W/vw-cur.pem"; then
  echo "issuing cert for Vaultwarden CT 226 (192.168.86.43)"
  issue_cert "vault.woodhead.tech" "$W/vw.crt" "$W/vw.key" "192.168.86.43" "vaultwarden" "vault.woodhead.tech"
  pct push 226 "$W/vw.crt" /opt/vaultwarden/ssl/cert.pem.new
  pct push 226 "$W/vw.key" /opt/vaultwarden/ssl/key.pem.new
  pct exec 226 -- bash -c '
    set -e
    chmod 644 /opt/vaultwarden/ssl/cert.pem.new
    chmod 600 /opt/vaultwarden/ssl/key.pem.new
    mv /opt/vaultwarden/ssl/cert.pem.new /opt/vaultwarden/ssl/cert.pem
    mv /opt/vaultwarden/ssl/key.pem.new /opt/vaultwarden/ssl/key.pem
    docker restart vaultwarden >/dev/null
  '
  RENEWED=$((RENEWED + 1))
else
  echo "ok: Vaultwarden CT 226 (192.168.86.43)"
fi

echo "done: renewed=$RENEWED"
