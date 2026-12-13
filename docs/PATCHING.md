# Patching Plan

Maintenance and update procedures for every component in the homelab.
Each section covers current versions, how to update safely, and how to roll back.
For the full Dec 2026 patching baseline and upgrade runbooks, see
`docs/image-inventory-2026-12-12.md` and `docs/runbooks/{authentik,talos-k8s,traefik}-upgrade.md`.

## Patching Schedule

| Cadence    | What                                                                |
|------------|---------------------------------------------------------------------|
| Weekly     | Debian 12 LTS LXC packages (`make patch-lxc`, includes `traefik-gw`) |
| Weekly     | Deliberate Docker digest bumps (`patch-docker-monday`..`friday`)     |
| Monthly    | Traefik binary update (`ansible/playbooks/setup-traefik.yml`)       |
| Monthly    | Terraform provider review (`terraform/versions.tf`)                 |
| Quarterly  | Talos + Kubernetes version bump (`talosctl upgrade` / `upgrade-k8s`)|
| Planned    | Proxmox VE host updates (one node at a time with soak)              |
| As-online  | Raspberry Pi packages (`make patch-pi`)                             |
| Self-mgmt  | Home Assistant OS OTA updates (via HA UI)                           |
| Planned    | TrueNAS Scale updates (via UI or QEMU guest agent; follow NFS rules)|

---

## 1. Proxmox VE Hosts

All 4 cluster nodes (`pve1`/`.29`, `pve2`/`.30`, `pve3`/`.31`, `tower1`/`.130`) run
**Proxmox VE 9.3.1 / Corosync 3.2.0 / Ceph Squid 19.2.7 / kernel 7.0.14-33** (upgraded 2026-12-12).
Hosts use the no-subscription community repos configured by `make setup`.

**No HA:** Rebooting `pve1` takes ingress (Traefik) and SSO (Authentik) down for every web app.
Rebooting `tower1` takes TrueNAS, Plex, monitoring, Immich, draw.io, Waaagh, NetBox, and the
single Talos K8s control plane down.

**Ceph-safe host patching order (`pve3` -> `pve2` -> `pve1` -> `tower1`, one node at a time):**
1. Verify PBS backups (`pbs-tc3`) are fresh (<12 h) and `ceph -s` is `HEALTH_OK` (`active+clean`)
2. Set `ceph osd set noout` and `ceph osd set norebalance`
3. Silence Alertmanager; before `tower1` or `pve1`, pause all three healthchecks.io heartbeat checks
4. If the node hosts a K8s worker (`pve2`, `pve3`), cordon and drain it (`kubectl drain --ignore-daemonsets --delete-emptydir-data`)
5. Run `apt update && apt list --upgradable`, then `apt dist-upgrade` (or `make patch-proxmox`)
6. Reboot if a new kernel was installed; wait for node to rejoin Corosync (4/4 quorate) and Ceph `active+clean`
7. Disable `openipmi.service` if it fails on boot (ThinkCentres have no BMC)
8. Uncordon K8s worker, unset `noout`/`norebalance`, unpause heartbeats, verify 80/80 Prometheus targets

**NFS hands-off rule (2026-12-13):** TrueNAS 24.10.2.4 has an NFSv4 `nfsd` kernel bug where
stopping/unmounting NFS-mounting client LXCs (`202`, `203`, `205`, `213`, `230`) can deadlock
`nfsd` and hang host `umount`. Do NOT tear down NFS client LXCs or manually unmount
`/mnt/truenas-media` before TrueNAS maintenance; stopping Docker containers *inside* an LXC is safe.

---

## 2. Debian LXC Containers

All 23 running LXC containers run Debian 12 (bookworm LTS through 2028-06-30; Debian 13 upgrade
deferred). `patch-lxc.yml` covers `lxc_services` and `traefik` (`serial: 2`, `upgrade: safe`).

> Note: Inventory host `omada` (`192.168.86.49`) currently targets the PBS LXC (CT 223).

```bash
# Dry run first
cd ansible && ansible-playbook playbooks/patch-lxc.yml --check

# Patch all LXC containers (or scope with --limit)
make patch-lxc
cd ansible && ansible-playbook playbooks/patch-lxc.yml --limit traefik-gw
```

**Post-restart checks:**
- `ssh root@<container-ip> "apt list --upgradable 2>/dev/null | wc -l"` -> `1` (header only)
- After any static-IP LXC restart, check for Wi-Fi DHCP IP conflicts (Kanboard #290):
  `arping -I vmbr0 -c 3 <ip>` from a Proxmox node (expect a single MAC).

---

## 3. Docker Compose Stacks

**Policy change (2026-12-12):** Repo-defined Docker stacks are **digest-pinned**
(`image: name:tag@sha256:<digest>  # <version>`), not blind `:latest` pulls.
See `docs/image-inventory-2026-12-12.md` for the baseline inventory.

### Safe Image Bump Procedure
1. **Back up data with the stack stopped** (consistent SQLite/Postgres dump to `/root/patch-backups/`, mode 600) + confirm fresh PBS backup.
2. **Verify `amd64` architecture before editing:**
   ```bash
   docker manifest inspect <image:tag>    # confirm linux/amd64 is present
   docker pull --platform linux/amd64 <image:tag>
   docker image inspect <image:tag> --format '{{.Architecture}} {{index .RepoDigests 0}}'
   ```
   *(Authentik `2025.2.4` was published arm64-only and caused an outage when pulled unchecked.)*
3. **Diff deployed vs repo compose** (ignoring comments and `image:` lines) before overwriting.
4. Update the digest + version comment in `ansible/files/<service>/docker-compose.yml`, deploy, and **verify the backend service itself** (not just a Traefik 302 redirect to Authentik).

### Key Stack Notes
- **ARR Stack (`192.168.86.22`):** 12 digest-pinned containers (Prowlarr, Sonarr, Radarr, Bazarr, Seerr v3.5.2, Gluetun, SABnzbd [40 MiB/s cap], qBittorrent, FlareSolverr, Whisparr 2.3.0, LazyLibrarian, Calibre-Web). Back up `/opt/arr/<app>` before bumping — Servarr DBs migrate forward only.
- **Monitoring Stack (`192.168.86.25`):** Pinned tags — Prometheus `v3.17.0`, Grafana `13.4.0`, Alertmanager `v0.35.1`, cAdvisor `v0.61.1`, blackbox-exporter `v0.30.0`, pve-exporter `3.12.0`, nginx `1.28-alpine` (Host Board), nut_exporter (digest). Run `promtool test rules` before deploying.
- **Authentik (`192.168.86.28`):** Currently **2026.11.0** (+ `postgres:16-alpine`). Must upgrade sequentially through every release line — see `docs/runbooks/authentik-upgrade.md`.
- **Vaultwarden (`192.168.86.43`):** Digest-pinned (`1.37.5`); runs TLS directly on `:443`.
- **Draw.io (`192.168.86.53`):** Digest-pinned (`32.8.3`).
- **Kanboard (`192.168.86.33`) / Step-CA (`192.168.86.36`):** Digest-pinned.
- **NetBox (`192.168.86.66`):** `v4.7-5.1.2`; `pg_dump` before bumping within the v4.7 line.
- **Immich (`192.168.86.55`):** Major upgrades involving vector DB migrations (pgvecto-rs -> VectorChord) are handled as dedicated changes.
- **Mailcow (`192.168.86.34`):** Upgraded to **2026-11b** (2026-12-13, `docs/runbooks/mailcow-update.md`). Use Mailcow's own `update.sh` after `helper-scripts/backup_and_restore.sh backup all`.
- **Mealie (`.61`), wger (`.58`), Yarnl (`.62`):** Compose stacks captured in git and digest-pinned (`ansible/files/{mealie,wger,yarnl}/`, `setup-{mealie,wger,yarnl}.yml`, `docs/runbooks/wger-mealie-yarnl-capture.md`).
- **Locally built images** (`static-sites`, `waaagh`, `booth`, `nest-exporter`, `netmap`, `twilio-relay`): rebuild from source, do not `docker pull`.

### Ansible Playbook & Weekday Schedule
```bash
make patch-docker            # Pull/recreate all stacks in patch-docker.yml
make patch-docker-monday     # security: authentik
make patch-docker-tuesday    # media: arr-stack
make patch-docker-wednesday  # apps: drawio, immich, kanboard
make patch-docker-thursday   # infra: mailserver, vaultwarden, netbox
make patch-docker-friday     # observability: monitoring-stack (includes booth)
```

---

## 4. Traefik Binary

Traefik runs as a native binary (`/usr/local/bin/traefik`) under a hardened systemd unit on
LXC 200 (`192.168.86.20`). Version is pinned in `ansible/playbooks/setup-traefik.yml`.

- **Current version:** `v3.8.2` (upgraded from `v3.2.0` on 2026-12-12)
- **Full procedure & rollback:** `docs/runbooks/traefik-upgrade.md`
- **Release notes:** https://github.com/traefik/traefik/releases

Verify after upgrade:
```bash
ssh -i ~/.ssh/id_ansible root@192.168.86.20 "traefik version && systemctl status traefik --no-pager"
```

---

## 5. Talos Linux + Kubernetes

Talos is immutable — updates replace the OS image atomically.
- **Current versions:** **Talos `v1.12.12`** | **Kubernetes `v1.35.12`** (upgraded 2026-12-12)
- **Nodes:** CP `192.168.86.101` (tower1, VM 400), workers `.111` (pve2, VM 410), `.112` (pve3, VM 411)
- **Full procedure & gotchas:** `docs/runbooks/talos-k8s-upgrade.md`

Key rules:
1. Take an etcd snapshot (`talosctl -n 192.168.86.101 etcd snapshot <path-outside-git>`, mode 600) and fresh PBS backups of VMs 400/410/411 first.
2. Upgrade **workers first** (cordon + drain, `talosctl upgrade --preserve --wait`, uncordon), **control plane last** (with `--preserve` — single etcd member!).
3. Upgrade Kubernetes **one minor at a time** (`talosctl -n 192.168.86.101 upgrade-k8s --to <ver>` with `--dry-run` first).
4. Keep `talos/talconfig.yaml` (`talosVersion`, `kubernetesVersion`) in sync with `kubectl get nodes`.

---

## 6. Home Assistant OS

HAOS (VM 301 on `pve1`, `192.168.86.41`) manages its own updates via the web UI. Do not patch via apt or Ansible.
Create a backup first (**Settings > System > Backups > Create Backup**), then apply updates under **Settings > System > Updates**.

---

## 7. TrueNAS Scale

TrueNAS Scale (VM 300 on `tower1`, `192.168.86.40`) runs **24.10.2.4** (upgraded 2026-12-13).
- Apply point updates via the web UI or QEMU guest agent (`midclt call update.update`).
- Keep the previous boot environment for rollback; **never run `zpool upgrade`** casually.
- **Do NOT stop/unmount NFS client LXCs before updating TrueNAS** (see NFS hands-off rule in Section 1).
- Major upgrades (25.04 / 25.10) are separate projects.

---

## 8. Proxmox Backup Server (PBS)

PBS (CT 223 on `pve3`, `192.168.86.49`) runs **3.4.9-2**. Apply `apt` updates within the 3.4 line only; PBS 4 (Debian 13) is a separate major upgrade. Run a verify job and small restore test after patching.

---

## 9. Raspberry Pi Devices

Standalone Raspberry Pis (`piboard` `.131`, Klipper printers `.136`/`.138` when online) are patched via:
```bash
make patch-pi
```
Post-patch check for piboard: `curl http://192.168.86.131:8080/api/health`.

---

## 10. Kubernetes Manifests & Terraform Provider

- **K8s manifests (`k8s/base/`):** Update image tags (`kube-state-metrics`, `node-exporter`) and apply with `make k8s-base`.
- **Terraform provider (`terraform/versions.tf`):** Currently `bpg/proxmox ~> 0.66.0`. Before upgrading, back up `terraform.tfstate` outside the repo and verify `terraform plan` (note: containers moved between nodes need state reconciliation with `lifecycle { ignore_changes }` before any bare `make apply-lxc`).

---

## Version Pinning Policy

| Component           | Strategy            | Rationale                                                      |
|---------------------|---------------------|----------------------------------------------------------------|
| Docker images       | Digest-pinned       | Reproducible rollbacks; deliberate, release-note-reviewed bumps |
| Monitoring stack    | Pinned semver tags  | Tested with `promtool test rules` before deploy                |
| Authentik           | Pinned release line | Sequential hop upgrades required; verify `amd64` manifest      |
| Traefik binary      | Pinned (`v3.8.2`)   | Critical ingress path; SHA-256 verified before swap            |
| Talos + K8s         | Pinned (`1.12.12` / `1.35.12`) | Deliberate rolling upgrade; no minor-version skips   |
| Terraform provider  | Range (`~> 0.66.0`) | Manual minor bumps after `terraform plan` check                |
| Proxmox VE / Ceph   | Community repo      | Serial node upgrades with Ceph `noout` and soak window         |
| HAOS / TrueNAS      | Self-managed        | Purpose-built OS with built-in boot env / backup rollback      |

---

## Rollback Procedures

- **Docker Compose:** Revert the digest/tag in `docker-compose.yml` to the prior digest (see `docs/image-inventory-2026-12-12.md`), restore DB/data backup from `/root/patch-backups/` if schema migrated (mandatory for Authentik & Servarr), and run `docker compose up -d`.
- **Traefik:** Restore `/root/traefik-<old>.bin`, `setcap cap_net_bind_service=ep /usr/local/bin/traefik`, `systemctl restart traefik`.
- **Talos:** `talosctl rollback --nodes <node-ip>` (or restore etcd snapshot / PBS VM backup).
- **TrueNAS:** Select the previous boot environment under **System > Boot**.
- **Proxmox:** Boot previous kernel from GRUB, downgrade specific package (`apt install pkg=oldver`), or restore guest from PBS (`pbs-tc3`).
