---
sidebar_position: 1
title: Talos Linux
---

# Talos Kubernetes Cluster

Cluster: `talos-proxmox` | **Talos `v1.12.12`** | **Kubernetes `v1.35.12`** (upgraded 2026-12-12)
API VIP: `192.168.86.100:6443` | CP: `.101` (`tower1`) | Workers: `.111` (`pve2`), `.112` (`pve3`)

Talos Linux is an immutable, API-driven Kubernetes OS. No SSH -- all management is through `talosctl` and `kubectl`. Configs live in `talos/_out/` (gitignored; backed up to Vaultwarden via `make certs-push` / `make certs-pull`).

## Nodes

| Role | Hostname | IP | VM ID | Host | Disk | Resources |
|---|---|---|---|---|---|---|
| Control Plane | `talos-proxmox-cp-0` | 192.168.86.101 | 400 | `tower1` | `vmdata` (Ceph) | 4 cores, 4 GB RAM, 50 GB |
| Worker 0 | `talos-proxmox-worker-0` | 192.168.86.111 | 410 | `pve2` | `local-lvm` | 4 cores, 8 GB RAM, 32 GB |
| Worker 1 | `talos-proxmox-worker-1` | 192.168.86.112 | 411 | `pve3` | `local-lvm` | 4 cores, 8 GB RAM, 32 GB |

*(Worker 2 `.113` on `zotac` was decommissioned 2026-06-10.)*

## Bootstrap

```bash
export CLUSTER_VIP="192.168.86.100"
export CONTROLPLANE_IPS="192.168.86.101"
export WORKER_IPS="192.168.86.111,192.168.86.112"
make bootstrap
make kubeconfig
```

## Verify

```bash
export KUBECONFIG=talos/_out/kubeconfig
export TALOSCONFIG=talos/_out/talosconfig
kubectl get nodes -o wide
talosctl --talosconfig talos/_out/talosconfig health
```

## Namespaces & MetalLB

- Namespaces: `ingress-system`, `apps`, `monitoring`, `metallb-system`
- MetalLB L2 IP pool: `192.168.86.150 - 192.168.86.199` (`make k8s-base-metallb`)

## Upgrades

Always take an etcd snapshot outside git (`talosctl -n 192.168.86.101 etcd snapshot ...`) and fresh PBS backups of VMs 400/410/411 first. Upgrade **workers first** (cordon + drain, upgrade, uncordon), then **control plane last** with `--preserve` (single etcd member). Upgrade Kubernetes one minor at a time via `talosctl -n 192.168.86.101 upgrade-k8s --to <version>`.

```bash
# Workers first (after cordon + drain)
talosctl -n 192.168.86.111 upgrade --image ghcr.io/siderolabs/installer:v1.12.12 --preserve --wait
talosctl -n 192.168.86.112 upgrade --image ghcr.io/siderolabs/installer:v1.12.12 --preserve --wait

# Control plane last (--preserve is critical for single CP)
talosctl -n 192.168.86.101 upgrade --image ghcr.io/siderolabs/installer:v1.12.12 --preserve --wait
```

Full procedure and gotchas: repo `docs/runbooks/talos-k8s-upgrade.md`.
