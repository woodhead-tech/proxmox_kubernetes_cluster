---
sidebar_position: 6
title: Patching
---

# Patching Plan

Maintenance and update procedures for every component in the homelab.

## Patching Schedule

| Cadence | What |
|---|---|
| Weekly | Debian 12 LTS LXC packages (`make patch-lxc`, includes `traefik-gw`) |
| Weekly | Deliberate Docker digest bumps (`patch-docker-monday`..`friday`) |
| Monthly | Traefik binary update (`v3.8.2`) |
| Monthly | Terraform provider review (`bpg/proxmox ~> 0.66.0`) |
| Quarterly | Talos + Kubernetes version bump (`v1.12.12` / `v1.35.12`) |
| Planned | Proxmox VE host updates (`PVE 9.3.1` / `Corosync 3.2.0` / `Ceph 19.2.7`) |
| As-online | Raspberry Pi packages (`make patch-pi`) |
| Self-managed | Home Assistant OS OTA updates |
| Planned | TrueNAS Scale updates (`24.10.2.4`; follow NFS hands-off rule) |

## Quick Patch Commands

```bash
make patch-proxmox   # Proxmox hosts (serial, one at a time)
make patch-lxc       # All Debian 12 LXC containers (includes traefik-gw)
make patch-docker    # Recreate Docker stacks (repo stacks are digest-pinned)
make patch-pi        # Raspberry Pi devices
```

---

## 1. Proxmox VE Hosts

All 4 nodes (`pve1` `.29`, `pve2` `.30`, `pve3` `.31`, `tower1` `.130`) run **Proxmox VE 9.3.1 / Corosync 3.2.0 / Ceph Squid 19.2.7 / kernel 7.0.14-33**.

**Ceph-safe host patching order (`pve3` -> `pve2` -> `pve1` -> `tower1`):**
1. Confirm PBS backups (`pbs-tc3`) are fresh and `ceph -s` is `HEALTH_OK` (`active+clean`)
2. Set `ceph osd set noout` and `ceph osd set norebalance`
3. Silence Alertmanager; pause all three healthchecks.io checks before `pve1` or `tower1`
4. Cordon and drain K8s worker if present (`pve2`, `pve3`)
5. Run `apt update && apt dist-upgrade` (or `make patch-proxmox`), reboot if kernel updated
6. Wait for 4/4 quorum and Ceph `active+clean`, disable `openipmi` if failed, uncordon worker, unset `noout`/`norebalance`

---

## 2. Debian LXC Containers

```bash
make patch-lxc
# Or single container:
cd ansible && ansible-playbook playbooks/patch-lxc.yml --limit traefik-gw
```

After restarting a static-IP container, check `arping -I vmbr0 -c 3 <ip>` from a node to confirm no Wi-Fi DHCP IP conflict.

---

## 3. Docker Compose Stacks (Digest-Pinned)

Repo-defined Docker stacks are pinned by digest (`image: name:tag@sha256:<digest>  # <version>`), not `:latest`:
1. Back up data with the stack stopped (`/root/patch-backups/`, mode 600) + fresh PBS backup.
2. Verify `amd64` support with `docker manifest inspect <image:tag>` and `docker image inspect` before editing compose.
3. Diff deployed vs repo compose before overwriting.
4. Update digest, deploy, and verify the backend service directly (not just a Traefik 302 redirect to Authentik).

**Authentik (`2026.11.0`):** Must upgrade sequentially through every release line (see repo `docs/runbooks/authentik-upgrade.md`).

---

## 4. Traefik Binary (`v3.8.2`)

Version is pinned in `ansible/playbooks/setup-traefik.yml`. Verify SHA-256 checksum and ELF arch before swapping; see repo `docs/runbooks/traefik-upgrade.md`.

---

## 5. Talos Linux (`v1.12.12`) & Kubernetes (`v1.35.12`)

1. Take an etcd snapshot outside git (`talosctl -n 192.168.86.101 etcd snapshot ...`) and fresh PBS backups of VMs 400, 410, 411.
2. Upgrade **workers first** (cordon + drain, `--preserve --wait`, uncordon), then **control plane last** (with `--preserve` — single etcd member).
3. Upgrade Kubernetes **one minor at a time** via `talosctl -n 192.168.86.101 upgrade-k8s --to <ver>`.
4. Update `talos/talconfig.yaml` to match `kubectl get nodes`.

---

## 6. Home Assistant & TrueNAS (`24.10.2.4`)

- **HA:** Back up first, then **Settings > System > Updates > Install**.
- **TrueNAS:** Update via UI or QEMU guest agent (`midclt call update.update`), keeping the prior boot environment. **Do NOT stop/unmount NFS-mounting LXCs before touching TrueNAS** (deadlocks `nfsd`). Never `zpool upgrade` casually.

---

## Version Pinning Policy

| Component | Strategy | Rationale |
|---|---|---|
| Docker images | Digest-pinned | Reproducible rollbacks; deliberate bumps |
| Monitoring stack | Pinned semver (`v3.17.0` / `13.4.0` / `v0.61.1`) | Tested with `promtool test rules` |
| Authentik | Pinned release line (`2026.11.0`) | Sequential hop upgrades required |
| Traefik binary | Pinned (`v3.8.2`) | Critical ingress path |
| Talos + K8s | Pinned (`v1.12.12` / `v1.35.12`) | Deliberate rolling upgrades |
| Terraform provider | Range (`~> 0.66.0`) | Manual minor bumps after plan check |
| HAOS / TrueNAS | Self-managed | Built-in boot env / backup rollback |

---

## Rollback

| Component | Procedure |
|---|---|
| Docker | Revert digest in `docker-compose.yml`, restore DB/data backup if migrated, `docker compose up -d` |
| Traefik | Restore `/root/traefik-<old>.bin`, `setcap cap_net_bind_service=ep`, `systemctl restart traefik` |
| Talos | `talosctl rollback --nodes <ip>` (or restore etcd snapshot / PBS VM backup) |
| TrueNAS | Boot previous boot environment under **System > Boot** |
| Proxmox | Boot previous kernel or restore guest from PBS (`pbs-tc3`) |
