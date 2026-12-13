---
sidebar_position: 3
title: Roadmap
---

# Roadmap

Implementation status and planned upgrades for the `woodhead.tech` homelab.

## Status

| # | Service / Milestone | Status |
|---|---|---|
| 1 | TrueNAS Scale 24.10.2.4 NAS (VM 300 on `tower1`) | DONE |
| 2 | PBS 3.4.9-2 Nightly Backups (`pbs-tc3`, 5 staggered `vzdump` jobs) | DONE |
| 3 | ARR Stack (12 digest-pinned apps + Gluetun VPN, SABnzbd 40 MiB/s cap) | DONE |
| 4 | Plex Media Server (iGPU passthrough; Jellyfin retired) | DONE |
| 5 | Home Assistant OS (VM 301 on `pve1`) | DONE |
| 6 | Authentik 2026.11.0 SSO + Proxmox VE Default OIDC Realm | DONE |
| 7 | WireGuard VPN (`wg0` remote + `wg1` ShopStack hub) | DONE |
| 8 | 4-Node Rebalance (`zotac` retired; `waaagh` & `netbox` moved to `tower1`) | DONE |
| 9 | Piboard Dashboard & 3D Printers (Klipper + Elegoo CC2) | DONE |
| 10 | Talos v1.12.12 / Kubernetes v1.35.12 Cluster (3 nodes, MetalLB) | DONE |
| 11 | Static Sites LXC 228 (`.51`: `docs`, `resume`, `lab`, `homelab`, `consulting`, `help`, `v2mom`) | DONE |
| 12 | Vaultwarden 1.37.5 Secrets Vault (`vault.woodhead.tech`, TLS `:443`) | DONE |
| 13 | Monitoring Hardening, Host Board (`hosts.woodhead.tech`) & healthchecks.io Heartbeats | DONE |
| 14 | Mailcow Email Server (`mail.woodhead.tech`) & Kanboard (`tasks.woodhead.tech`) | DONE |
| 15 | Personal Apps (Mealie, wger, Yarnl, Waaagh, Immich, draw.io, NetBox, Hermes) | DONE |
| 16 | Full Stack Patching (PVE 9.3.1, Corosync 3.2.0, Ceph 19.2.7, Traefik v3.8.2, digest pinning) | DONE |
| 17 | Secondary DNS (`netsvc1` `.207`) & DHCP IP Conflict Fix (Kanboard #286, #290) | PLANNED |
| 18 | Offsite Backups | PLANNED |
| 19 | Dedicated 2.5G/10G Storage Backplane & VLAN Segmentation (Project Popeye) | PLANNED |

## Active IP Summary

See [Architecture](/architecture) or NetBox (`https://netbox.woodhead.tech`) for the full live IP table.

- **Proxmox nodes (4):** `pve1` `.29`, `pve2` `.30`, `pve3` `.31`, `tower1` `.130`
- **Core / Security:** Traefik `.20`, Authentik `.28`, DNS `.35`, Step-CA `.36`, WireGuard `.39`, Vaultwarden `.43`, PBS `.49`
- **Media / Storage:** ARR `.22`, Plex `.23`, TrueNAS `.40`
- **Observability:** Monitoring + Host Board `.25`
- **Apps:** Kanboard `.33`, Mailcow `.34`, Static Sites `.51`, Hermes `.52`, draw.io `.53`, Immich `.55`, wger `.58`, PXE `.59`, Mealie `.61`, Yarnl `.62`, Waaagh `.63`, Photos `.65`, NetBox `.66`
- **Smart Home / Standalone:** Home Assistant `.41`, Elegoo CC2 `.54`, Piboard `.131`, Klipper `.136`/`.138`
- **Talos K8s:** VIP `.100`, CP `.101`, Workers `.111`/`.112`, MetalLB `.150–.199`

## Planned Upgrades

- **Offsite Backups:** Automated encrypted off-prem replication for PBS backups and critical data.
- **Secondary DNS (`netsvc1`, `.207`):** Redundant internal DNS + NTP host (Kanboard #286).
- **Network Upgrade Roadmap (Project Popeye):**
  1. Quick wins: Living Room MoCA -> 5-port switch -> Nest 2; mini-UPS for ONT + Nest 1.
  2. Dedicated 2.5GbE/10GbE storage backplane (`10.10.10.0/24`) for Ceph + Corosync + TrueNAS NFS + PBS.
  3. Rack 1 firewall (OPNsense) + 802.1Q VLANs on Dell X1026 + wired APs.
