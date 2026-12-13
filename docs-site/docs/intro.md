---
slug: /
sidebar_position: 1
title: Overview
---

# woodhead.tech

Infrastructure documentation for the `woodhead.tech` Proxmox homelab.

## What's Here

- **[Architecture](/architecture)** -- Network topology, IP allocation, traffic flows, storage, resource budgets, and service groups
- **[Runbook](/runbook)** -- Step-by-step deployment guide from bare metal to running stack
- **[Patching](/patching)** -- Digest pinning, upgrade procedures, and rollback steps for every layer
- **[Roadmap](/roadmap)** -- Completed milestones, IP address plan, and planned upgrades

## Quick Reference

| Resource | URL |
|----------|-----|
| Lab Dashboard | [lab.woodhead.tech](https://lab.woodhead.tech) |
| Host Board | [hosts.woodhead.tech](https://hosts.woodhead.tech) |
| Grafana | [grafana.woodhead.tech](https://grafana.woodhead.tech) |
| Prometheus | [prometheus.woodhead.tech](https://prometheus.woodhead.tech) |
| Authentik SSO | [auth.woodhead.tech](https://auth.woodhead.tech) |
| Vaultwarden | [vault.woodhead.tech](https://vault.woodhead.tech) |
| NetBox DCIM/IPAM | [netbox.woodhead.tech](https://netbox.woodhead.tech) |
| draw.io Diagrams | [draw.woodhead.tech](https://draw.woodhead.tech) |
| Proxmox VE | [proxmox.woodhead.tech](https://proxmox.woodhead.tech) |
| PBS Backups | [pbs.woodhead.tech](https://pbs.woodhead.tech) |
| Home Assistant | [home.woodhead.tech](https://home.woodhead.tech) |
| Docs | [docs.woodhead.tech](https://docs.woodhead.tech) |
| Resume | [resume.woodhead.tech](https://resume.woodhead.tech) |

## Stack

```
Proxmox VE 9.3.1 (4-node cluster: pve1-3 + tower1, Corosync 3.2.0, Ceph Squid 19.2.7)
├── LXC Containers (Traefik v3.8.2, Authentik 2026.11.0, ARR, Plex, Monitoring + Host Board,
│                   Vaultwarden, PBS, Static Sites, Immich, NetBox, draw.io, Mealie, wger, ...)
├── VMs (TrueNAS Scale 24.10.2.4, Home Assistant OS, Talos v1.12.12 / Kubernetes v1.35.12)
└── Standalone (Elegoo CC2, Piboard Pi 3B, Klipper printers)
```

## Key Commands

```bash
make help                 # Show all targets
make group-status         # Show running status of all service groups
make plan                 # Terraform plan
make monitoring           # Deploy monitoring stack + Host Board (needs BW_SESSION)
make traefik              # Deploy Traefik v3.8.2 config
make patch-proxmox        # Patch Proxmox hosts (serial, one at a time)
make patch-lxc            # Patch all Debian 12 LXC containers (includes traefik-gw)
make patch-docker         # Recreate Docker stacks (repo-defined stacks are digest-pinned)
make certs-check          # Verify K8s/Talos/Traefik/Authentik certificate freshness
```
