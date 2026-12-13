# step-ca Backend TLS Certificates (Kanboard #273 / #278)

Internal HTTPS backends (all 4 Proxmox VE nodes, PBS, and Vaultwarden) serve 90-day ECDSA P-256 certificates issued by
`Woodhead Home CA` (`step-ca`, CT 222 on `pve1`, `192.168.86.36:9000`). Traefik verifies those backends against
`/etc/traefik/certs/step-root-ca.crt` instead of `insecureSkipVerify: true`.

## Architecture
- **Provisioner:** dedicated least-privilege JWK provisioner `homelab-tls` in `/opt/step-ca/data/config/ca.json`
  (`enableSSHCA: false`, `defaultTLSCertDuration: 2160h` / 90d, `maxTLSCertDuration: 8760h` / 365d). Password file:
  `/opt/step-ca/data/secrets/homelab-tls.pass` (0600, uid 1000, never in git).
- **Renewal job:** `/usr/local/sbin/step-backend-certs.sh` on `pve1`, driven daily at 04:15 by `step-backend-certs.timer`.
  Skips any target whose cert is issued by `Woodhead Home CA` with `>= 30` days remaining (idempotent, zero restarts when valid).
- **Targets renewed automatically:**
  - Proxmox VE (`pve1` `.29`, `pve2` `.30`, `pve3` `.31`, `tower1` `.130`): custom `pveproxy-ssl.{pem,key}` via `pvenode cert set` (leaves internal cluster `pve-ssl.pem` untouched).
  - PBS (`CT 223`, `.49`): `/etc/proxmox-backup/proxy.{pem,key}` (`root:backup`, `0640`), reloads `proxmox-backup-proxy`. All 4 Proxmox nodes trust `/usr/local/share/ca-certificates/woodhead-home-ca.crt`, so `pbs-tc3` in `/etc/pve/storage.cfg` no longer pins a static fingerprint.
  - Vaultwarden (`CT 226`, `.43`): `/opt/vaultwarden/ssl/{cert,key}.pem`, restarts `vaultwarden` container on renewal.
- **Traefik (`CT 200`, `.20`):** `/etc/traefik/certs/step-root-ca.crt` referenced via `rootCAs` in `proxmox.yml`, `pbs.yml`, and `vaultwarden.yml`.
- **Monitoring:** all 6 endpoints are probed by Prometheus `blackbox-tls-cert` (`InfraCertExpiringSoon` <7d, `InfraCertExpired` <1d).

## TrueNAS (`VM 300`, `.40`) — manual step
TrueNAS has no SSH and API access is not automated here. A 365-day ECDSA P-256 cert + key for `192.168.86.40` / `nas.woodhead.tech`
was generated offline to `~/PROJECT_PLANS/encryption-audit/truenas-cert/` (mode 600, outside git). Once imported in TrueNAS
(`Credentials -> Certificates -> Import` and assigned under `System -> General Settings -> GUI SSL Certificate`), replace
`insecureSkipVerify: true` in `ansible/files/traefik/dynamic/truenas.yml` with `rootCAs: ["/etc/traefik/certs/step-root-ca.crt"]`.

## Manual renewal / force rotate
```bash
ssh -i ~/.ssh/id_ansible root@192.168.86.29 '/usr/local/sbin/step-backend-certs.sh'
# Force immediate rotation of all 6 certs:
ssh -i ~/.ssh/id_ansible root@192.168.86.29 'RENEW_DAYS=999 /usr/local/sbin/step-backend-certs.sh'
```

## Rollback
Backups from 2026-12-13 are stored on each host:
- `pve1`: `/root/patch-backups/storage.cfg.20261213` (original `pbs-tc3` fingerprint); delete custom Proxmox cert with `pvenode cert delete` (falls back to `pve-ssl.pem`).
- `CT 222`: `/opt/step-ca/data/config/ca.json.bak-20261213`
- `CT 223`: `/root/patch-backups/proxy.{pem,key}`
- `CT 226`: `/root/patch-backups/{cert,key}.pem`
- `CT 200`: `/root/patch-backups/{proxmox,pbs,vaultwarden}.yml`
