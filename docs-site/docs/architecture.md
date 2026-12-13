---
sidebar_position: 2
title: Architecture
---

# Architecture

Comprehensive architecture reference for the `woodhead.tech` Proxmox homelab.
Covers network topology, service dependencies, traffic flow, storage, DNS/TLS,
resource allocation, and service groups.

## Network Topology

```
                        +-----------+
                        |  Internet |
                        +-----+-----+
                              |
                        +-----+-----+
                        |Ziply Fiber|
                        |    ONT    |
                        +-----+-----+
                              |
                   +----------+----------+
                   | Google Nest WiFi    |
                   | Pro (router/mesh)   |
                   |     192.168.86.1    |
                   | NAT / DHCP / DNS /  |
                   | WiFi                |
                   +----------+----------+
                              |
                Dell X1026 (192.168.86.0/24 flat LAN)
                              |
          +-------------------+-------------------+-------------------+
          |                   |                   |                   |
    +-----+------+    +------+------+    +-------+-------+    +-----+------+
    | pve1       |    | pve2        |    | pve3          |    | tower1     |
    |thinkcentre1|    |thinkcentre2 |    |thinkcentre3   |    |            |
    | .29 (8 GB) |    | .30 (8 GB)  |    | .31 (8 GB)    |    |.130 (32 GB)|
    | Ceph osd.0 |    | Ceph osd.2  |    | Ceph osd.1    |    | (no OSD)   |
    +-----+------+    +------+------+    +-------+-------+    +-----+------+
          |                   |                   |                   |
          +------------- Ceph Squid 19.2.7 (vmdata, 3x SSD) ----------+
          |
     +----+---+----+
     | Traefik     |  LXC 200 (.20, pve1) -- Traefik v3.8.2, TLS DNS-01
     | :80 :443    |  All *.woodhead.tech HTTP/HTTPS enters here
     +------+------+
            |
            +-- Core / Security (pve1):
            |     Authentik 2026.11.0 (207, .28) | WireGuard (208, .39)
            |     dnsmasq (221, .35) | Step-CA (222, .36) | Vaultwarden (226, .43)
            |
            +-- Media & Storage:
            |     TrueNAS Scale 24.10.2.4 VM 300 (.40, tower1) -- ZFS + NFSv4.2
            |     ARR Stack (202, .22, pve2) -- 12 Docker apps + Gluetun VPN
            |     Plex (203, .23, tower1) -- iGPU passthrough
            |
            +-- Observability (tower1, vmdata):
            |     Monitoring (205, .25) -- Prometheus v3.17, Grafana 13.4,
            |     Alertmanager v0.35.1, Host Board (:8090), booth (:8088),
            |     netmap (:8089), watchdog cron -> Discord + healthchecks.io
            |
            +-- Apps & Infra:
            |     pve1:   Kanboard (211, .33) | Photos (218, .65) | Hermes (224, .52)
            |             Static Sites (228, .51) | wger (231, .58) | Mealie (232, .61)
            |             Yarnl (233, .62) | Home Assistant VM 301 (.41)
            |     pve2:   PXE (213, .59)
            |     pve3:   Mailcow (212, .34) | PBS 3.4.9-2 (223, .49)
            |     tower1: draw.io (229, .53) | Immich (230, .55) | Waaagh (234, .63)
            |             NetBox 4.7 (235, .66)
            |
            +-- Talos K8s Cluster (v1.12.12 / K8s v1.35.12):
            |     VIP .100 | CP 400 (.101, tower1) | Workers 410 (.111, pve2), 411 (.112, pve3)
            |
            +-- Standalone Devices (not Proxmox-managed):
                  Elegoo CC2 (.54) | Piboard Pi 3B (.131) | Klipper Ender 5 Pro (.136) & Ender 3 (.138)
```

## IP Address Allocation

Active cluster inventory (4-node Proxmox VE 9.3.1 cluster; `zotac` `.147` decommissioned 2026-06-10):

| IP | Hostname | Type | VMID | Node | Disk | Purpose |
|---|---|---|---|---|---|---|
| 192.168.86.1 | nest-gateway | Router | -- | -- | -- | Google Nest WiFi Pro (NAT, DHCP, DNS, WiFi) |
| 192.168.86.29 | pve1 (thinkcentre1) | Host | -- | -- | -- | Proxmox VE 9.3.1 (7.8 GB RAM, Ceph `osd.0`) |
| 192.168.86.30 | pve2 (thinkcentre2) | Host | -- | -- | -- | Proxmox VE 9.3.1 (7.8 GB RAM, Ceph `osd.2`) |
| 192.168.86.31 | pve3 (thinkcentre3) | Host | -- | -- | -- | Proxmox VE 9.3.1 (7.8 GB RAM, Ceph `osd.1`, UPS NUT) |
| 192.168.86.130 | tower1 | Host | -- | -- | -- | Proxmox VE 9.3.1 (32 GB RAM, no Ceph OSD) |
| 192.168.86.20 | traefik | LXC | 200 | pve1 | local-lvm | Traefik v3.8.2 reverse proxy + TLS termination |
| 192.168.86.22 | arr-stack | LXC | 202 | pve2 | local-lvm | 12 media containers + Gluetun VPN (NFS `/media`) |
| 192.168.86.23 | plex | LXC | 203 | tower1 | local-lvm | Plex Media Server + iGPU passthrough |
| 192.168.86.25 | monitoring | LXC | 205 | tower1 | vmdata | Prometheus v3.17, Grafana 13.4, Alertmanager, Host Board, booth, netmap |
| 192.168.86.28 | authentik | LXC | 207 | pve1 | local-lvm | Authentik 2026.11.0 SSO (`forwardAuth` + Proxmox OIDC) |
| 192.168.86.33 | kanboard | LXC | 211 | pve1 | local-lvm | Kanboard task manager (`tasks.woodhead.tech`) |
| 192.168.86.34 | mailserver | LXC | 212 | pve3 | local-lvm | Mailcow email server (Mailgun relay) |
| 192.168.86.35 | dns | LXC | 221 | pve1 | local-lvm | dnsmasq split-horizon DNS (`*.woodhead.tech` -> `.20`) |
| 192.168.86.36 | step-ca | LXC | 222 | pve1 | local-lvm | Smallstep step-ca internal SSH CA |
| 192.168.86.39 | wireguard | LXC | 208 | pve1 | local-lvm | WireGuard VPN (`wg0` remote + `wg1` ShopStack) |
| 192.168.86.40 | truenas | VM | 300 | tower1 | local-lvm | TrueNAS Scale 24.10.2.4 (16 GB RAM, ZFS, NFSv4.2) |
| 192.168.86.41 | homeassistant | VM | 301 | pve1 | local-lvm | Home Assistant OS (`:8123`, no guest agent) |
| 192.168.86.43 | vaultwarden | LXC | 226 | pve1 | local-lvm | Vaultwarden 1.37.5 password vault (TLS `:443`) |
| 192.168.86.49 | pbs | LXC | 223 | pve3 | local-lvm | Proxmox Backup Server 3.4.9-2 (`pbs-tc3`, `:8007`) |
| 192.168.86.51 | static-sites | LXC | 228 | pve1 | local-lvm | Static web sites (`docs`, `resume`, `lab`, `homelab`, `consulting`, `help`, `v2mom`) |
| 192.168.86.52 | hermes | LXC | 224 | pve1 | local-lvm | Hermes AI agent/dashboard (`:9119`) |
| 192.168.86.53 | drawio | LXC | 229 | tower1 | vmdata | draw.io 32.8.3 (`draw.woodhead.tech`) |
| 192.168.86.54 | elegoo-cc2 | Device | -- | -- | -- | Elegoo Centauri Carbon 2 (`cc2.woodhead.tech`) |
| 192.168.86.55 | immich | LXC | 230 | tower1 | vmdata | Immich photo/video library (`:2283`) |
| 192.168.86.58 | wger | LXC | 231 | pve1 | local-lvm | wger workout tracker |
| 192.168.86.59 | pxe | LXC | 213 | pve2 | local-lvm | PXE boot server (proxy-DHCP + TFTP + HTTP) |
| 192.168.86.61 | mealie | LXC | 232 | pve1 | local-lvm | Mealie recipe manager (`recipes.woodhead.tech`) |
| 192.168.86.62 | yarnl | LXC | 233 | pve1 | local-lvm | Yarnl crochet tracker |
| 192.168.86.63 | waaagh | LXC | 234 | tower1 | vmdata | Waaagh 40k tracker (`:8040`; moved from pve1 2026-12-12) |
| 192.168.86.65 | photos | LXC | 218 | pve1 | local-lvm | Graduation photos upload app |
| 192.168.86.66 | netbox | LXC | 235 | tower1 | vmdata | NetBox 4.7 DCIM/IPAM (`:8080`; moved from pve1 2026-12-12) |
| 192.168.86.100 | k8s-vip | VIP | -- | -- | -- | Talos Kubernetes API VIP (`:6443`) |
| 192.168.86.101 | talos-cp-0 | VM | 400 | tower1 | vmdata | Talos v1.12.12 / K8s v1.35.12 control plane |
| 192.168.86.111-112 | talos-worker-* | VM | 410-411 | pve2/pve3 | local-lvm | Talos v1.12.12 / K8s v1.35.12 workers |
| 192.168.86.131 | piboard | Pi | -- | -- | -- | Raspberry Pi 3B monitoring dashboard |
| 192.168.86.136 / .138 | klipper-ender5pro / ender3 | Pi | -- | -- | -- | Klipper 3D printers (currently offline) |
| 192.168.86.150-199 | metallb-pool | K8s | -- | -- | -- | MetalLB L2 LoadBalancer IPs |
| 192.168.86.210 | dell-x1026 | Switch | -- | -- | -- | Dell Networking X1026 24-port managed switch |

## Traffic Flow & DNS

- **External:** Client -> Cloudflare DNS -> Ziply ONT -> Google Nest port forward (`:80`/`:443`) -> Traefik v3.8.2 (`.20`, wildcard `*.woodhead.tech` cert via Cloudflare DNS-01) -> Authentik `forwardAuth` (`.28:9000`, if protected) -> backend LXC/VM.
- **Internal:** Verified 2026-12-12 — Google Nest DHCP hands out `.1`, all nodes/guests use `.1` then `8.8.8.8`, and **hairpin NAT works**. A split-horizon `dnsmasq` LXC (`.35`, VMID 221) is also running and probed by Prometheus, though no clients currently point at it.

**Port forwarding (Google Nest -> LAN):**

| WAN Port | Destination | Protocol | Purpose |
|---|---|---|---|
| 80 | 192.168.86.20:80 | TCP | HTTP -> Traefik |
| 443 | 192.168.86.20:443 | TCP | HTTPS -> Traefik |
| 51820 | 192.168.86.39:51820 | UDP | WireGuard VPN (`wg0`) |
| 25 / 465 / 587 / 993 | 192.168.86.34 | TCP | Mailcow SMTP / SMTPS / Submission / IMAPS |

## Storage & Backup Architecture

| Storage | Type | Used By |
|---|---|---|
| `local-lvm` | LVM thin (per node) | TrueNAS OS, HAOS, K8s workers, most LXCs (`tower1` thin pool is 83 GB) |
| `vmdata` | Ceph Squid 19.2.7 RBD (3x SSD on `pve1–3`, ~589 GiB avail) | K8s CP (400), Monitoring (205), draw.io (229), Immich (230), Waaagh (234), NetBox (235) |
| `pbs-tc3` | PBS 3.4.9-2 (CT 223 on `pve3`, ~3.8 TB) | 5 staggered nightly `vzdump` backup jobs (02:00–05:30) |
| TrueNAS ZFS | Physical SATA passthrough (`tower1` VM 300) | NFSv4.2 `/mnt/truenas-media` -> `/media` on CTs 202, 203, 205, 213, 230 |

:::warning NFS Hands-Off Rule
TrueNAS 24.10.2.4 has an NFSv4 `nfsd` bug where stopping/restarting NFS-mounting LXCs (`202`, `203`, `205`, `213`, `230`) or unmounting `/mnt/truenas-media` before TrueNAS maintenance deadlocks `nfsd` and hangs host `umount`. Stopping Docker containers *inside* an LXC is safe. SABnzbd is capped at 40 MiB/s.
:::

## Traefik Routing Summary

All routes terminate wildcard TLS (`*.woodhead.tech`) at Traefik (`192.168.86.20`). Authoritative config: `ansible/files/traefik/dynamic/*.yml` (see repo `docs/DOMAIN-MAP.md` for all 50+ entries):

- **Core / Infra (Authentik SSO):** `proxmox`, `pbs`, `traefik`, `nas`, `netbox`, `vault` (`/admin`), `step-ca` (`lan-only`)
- **Monitoring (Authentik SSO):** `grafana`, `prometheus`, `alertmanager`, `hosts` (Host Board), `netmap` (plus `booth` public)
- **Media:** `plex` (Plex auth); `sonarr`, `radarr`, `prowlarr`, `bazarr`, `requests` (Seerr), `sabnzbd`, `qbittorrent`, `whisparr`, `flaresolverr`, `lazylibrarian`, `books` (Authentik SSO)
- **Apps (Authentik SSO):** `tasks` (Kanboard), `recipes` (Mealie), `wger`, `yarnl`, `waaagh`, `immich`, `draw`, `hermes`, `cc2`; `home` (HA auth), `mail` (Mailcow auth), `photos` (public)
- **Static Sites (`.51`, LXC 228):** `docs`, `resume`, `lab`, `homelab`, `consulting`, `help` (public); `v2mom` (Authentik SSO); `woodhead.tech` & `class2026.woodhead.tech` (Cloudflare Pages)

## Service Group Management

Defined in `ansible/vars/service_groups.yml`:

| Group | Members (VMID) | Always On | Notes |
|---|---|---|---|
| `core` | `traefik` (200), `wireguard` (208) | Yes | Stop refused |
| `storage` | `truenas` (300) | Yes | Stop refused; required by `media` |
| `security` | `authentik` (207) | Yes | Stop refused; required by `media`, `apps` |
| `home` | `homeassistant` (301) | No | |
| `media` | `arr-stack` (202), `plex` (203) | No | Depends on `core`, `storage` |
| `observability` | `monitoring` (205) | No | Prometheus, Grafana, Alertmanager, Host Board, watchdog |
| `apps` | `kanboard` (211), `photos` (218), `hermes` (224), `static-sites` (228), `drawio` (229), `immich` (230), `wger` (231), `mealie` (232), `yarnl` (233), `waaagh` (234) | No | |
| `infra` | `mailserver` (212), `pxe` (213), `dns` (221), `step-ca` (222), `pbs` (223), `vaultwarden` (226), `netbox` (235) | No | |
| `special` | `sdr-scanner` (210, disabled), `pwnagotchi` (216, stopped) | No | Hardware-bound; excluded from bulk ops |
| `k8s` | `talos-cp-0` (400), `talos-worker-0` (410), `talos-worker-1` (411) | No | Drain workers before stop |

```bash
make group-status                 # Show live status of all groups
make group-start GROUP=<name>     # Start a group
make group-stop GROUP=<name>      # Stop a group
```

:::note
Stop is never cascaded. `core`, `storage`, and `security` have `always_on: true` and refuse stop requests.
:::
