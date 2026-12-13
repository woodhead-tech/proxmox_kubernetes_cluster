# Architecture

Comprehensive architecture reference for the woodhead.tech Proxmox homelab.
Covers network topology, service dependencies, traffic flow, storage, DNS/TLS,
and resource allocation.

## Table of Contents

- [Network Topology](#network-topology)
- [IP Address Allocation](#ip-address-allocation)
- [Traffic Flow: External](#traffic-flow-external)
- [Traffic Flow: Internal](#traffic-flow-internal)
- [DNS Resolution](#dns-resolution)
- [TLS Certificate Flow](#tls-certificate-flow)
- [Service Dependency Graph](#service-dependency-graph)
- [Boot Order](#boot-order)
- [Storage Architecture](#storage-architecture)
- [Resource Allocation](#resource-allocation)
- [Terraform Resource Map](#terraform-resource-map)
- [Traefik Routing Table](#traefik-routing-table)
- [ARR Stack Internal Architecture](#arr-stack-internal-architecture)
- [Kubernetes Cluster](#kubernetes-cluster)
- [VLAN Segmentation (Project Popeye)](#vlan-segmentation-project-popeye----in-progress)
- [Firewall Rules](#firewall-rules)
- [Backup Strategy](#backup-strategy)
- [Service Group Management](#service-group-management)

---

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
          |   +----- Proxmox VE 9.3.1 / Corosync 3.2.0 guests -----+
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

---

## IP Address Allocation

Active cluster inventory (verified 2026-12-12/13; `zotac` `.147` decommissioned 2026-06-10):

| IP                 | Hostname          | Type   | VMID | Node   | Disk      | Purpose |
|--------------------|-------------------|--------|------|--------|-----------|---------|
| 192.168.86.1       | nest-gateway      | Router | --   | --     | --        | Google Nest WiFi Pro (NAT, DHCP, DNS, WiFi) |
| 192.168.86.29      | pve1 (thinkcentre1)| Host  | --   | --     | --        | Proxmox VE 9.3.1 node 1 (7.8 GB RAM, Ceph `osd.0`) |
| 192.168.86.30      | pve2 (thinkcentre2)| Host  | --   | --     | --        | Proxmox VE 9.3.1 node 2 (7.8 GB RAM, Ceph `osd.2`) |
| 192.168.86.31      | pve3 (thinkcentre3)| Host  | --   | --     | --        | Proxmox VE 9.3.1 node 3 (7.8 GB RAM, Ceph `osd.1`, Rack UPS NUT) |
| 192.168.86.130     | tower1            | Host   | --   | --     | --        | Proxmox VE 9.3.1 node 4 (32 GB RAM, no Ceph OSD) |
| 192.168.86.20      | traefik           | LXC    | 200  | pve1   | local-lvm | Traefik v3.8.2 reverse proxy + TLS termination |
| 192.168.86.22      | arr-stack         | LXC    | 202  | pve2   | local-lvm | 12 media containers + Gluetun VPN (NFS `/media`) |
| 192.168.86.23      | plex              | LXC    | 203  | tower1 | local-lvm | Plex Media Server + iGPU passthrough (NFS `/media`) |
| 192.168.86.25      | monitoring        | LXC    | 205  | tower1 | vmdata    | Prometheus v3.17, Grafana 13.4, Alertmanager, Host Board, booth, netmap, watchdog |
| 192.168.86.28      | authentik         | LXC    | 207  | pve1   | local-lvm | Authentik 2026.11.0 SSO (`forwardAuth` + Proxmox OIDC) |
| 192.168.86.33      | kanboard          | LXC    | 211  | pve1   | local-lvm | Kanboard task manager (`tasks.woodhead.tech`) |
| 192.168.86.34      | mailserver        | LXC    | 212  | pve3   | local-lvm | Mailcow email server (Mailgun outbound relay) |
| 192.168.86.35      | dns               | LXC    | 221  | pve1   | local-lvm | dnsmasq split-horizon DNS (`*.woodhead.tech` -> `.20`) |
| 192.168.86.36      | step-ca           | LXC    | 222  | pve1   | local-lvm | Smallstep step-ca internal SSH CA |
| 192.168.86.38      | pwnagotchi        | LXC    | 216  | pve3   | local-lvm | Stopped / decommissioned (still present in `pct list`) |
| 192.168.86.39      | wireguard         | LXC    | 208  | pve1   | local-lvm | WireGuard VPN (`wg0` remote; `wg1` ShopStack hub decommissioned 2026-12-13) |
| 192.168.86.40      | truenas           | VM     | 300  | tower1 | local-lvm | TrueNAS Scale 24.10.2.4 NAS (16 GB RAM, ZFS, NFSv4.2) |
| 192.168.86.41      | homeassistant     | VM     | 301  | pve1   | local-lvm | Home Assistant OS VM (`:8123`, no guest agent) |
| 192.168.86.43      | vaultwarden       | LXC    | 226  | pve1   | local-lvm | Vaultwarden 1.37.5 password vault (TLS `:443`) |
| 192.168.86.49      | pbs               | LXC    | 223  | pve3   | local-lvm | Proxmox Backup Server 3.4.9-2 (`pbs-tc3`, `:8007`) |
| 192.168.86.51      | static-sites      | LXC    | 228  | pve1   | local-lvm | Static web sites (`docs`, `resume`, `lab`, `homelab`, `v2mom`) |
| 192.168.86.52      | hermes            | LXC    | 224  | pve1   | local-lvm | Hermes AI agent/dashboard (`:9119`) |
| 192.168.86.53      | drawio            | LXC    | 229  | tower1 | vmdata    | Self-hosted draw.io 32.8.3 (`draw.woodhead.tech`) |
| 192.168.86.54      | elegoo-cc2        | Device | --   | --     | --        | Elegoo Centauri Carbon 2 (`cc2.woodhead.tech`) |
| 192.168.86.55      | immich            | LXC    | 230  | tower1 | vmdata    | Immich photo/video library (`:2283`) |
| 192.168.86.58      | wger              | LXC    | 231  | pve1   | local-lvm | wger workout tracker (`wger.woodhead.tech`) |
| 192.168.86.59      | pxe               | LXC    | 213  | pve2   | local-lvm | PXE boot server (proxy-DHCP + TFTP + HTTP) |
| 192.168.86.61      | mealie            | LXC    | 232  | pve1   | local-lvm | Mealie recipe manager (`recipes.woodhead.tech`) |
| 192.168.86.62      | yarnl             | LXC    | 233  | pve1   | local-lvm | Yarnl crochet tracker (`yarnl.woodhead.tech`) |
| 192.168.86.63      | waaagh            | LXC    | 234  | tower1 | vmdata    | Waaagh 40k army tracker (`:8040`; moved from pve1 2026-12-12) |
| 192.168.86.65      | photos            | LXC    | 218  | pve1   | local-lvm | Graduation photos upload app (moved from `.45`) |
| 192.168.86.66      | netbox            | LXC    | 235  | tower1 | vmdata    | NetBox 4.7 DCIM/IPAM (`:8080`; moved from pve1 2026-12-12) |
| 192.168.86.100     | k8s-vip           | VIP    | --   | --     | --        | Talos Kubernetes API VIP (`:6443`) |
| 192.168.86.101     | talos-cp-0        | VM     | 400  | tower1 | vmdata    | Talos v1.12.12 / K8s v1.35.12 control plane |
| 192.168.86.111     | talos-worker-0    | VM     | 410  | pve2   | local-lvm | Talos v1.12.12 / K8s v1.35.12 worker |
| 192.168.86.112     | talos-worker-1    | VM     | 411  | pve3   | local-lvm | Talos v1.12.12 / K8s v1.35.12 worker |
| 192.168.86.131     | piboard           | Pi     | --   | --     | --        | Raspberry Pi 3B monitoring dashboard |
| 192.168.86.136     | klipper-ender5pro | Pi     | --   | --     | --        | Klipper 3D printer (Ender 5 Pro; offline) |
| 192.168.86.137     | ubuntu-laptop     | Client | --   | --     | --        | Ubuntu workstation |
| 192.168.86.138     | klipper-ender3    | Pi     | --   | --     | --        | Klipper 3D printer (Ender 3; offline) |
| 192.168.86.150-199 | metallb-pool      | K8s    | --   | --     | --        | MetalLB L2 LoadBalancer IPs |
| 192.168.86.154     | lenovo-go         | Client | --   | --     | --        | Lenovo Legion Go (wired; WiFi `.152`) |
| 192.168.86.210     | dell-x1026        | Switch | --   | --     | --        | Dell Networking X1026 24-port managed switch |

**Decommissioned / freed IPs:** `.21` (recipe-site), `.24` (jellyfin), `.26` (openclaw), `.27` (libby-alert, 2026-12-10), `.32` (sdr-scanner), `.37` (claude-os), `.42` (ollama), `.44` (zigbee2mqtt on zotac), `.46` (tv-kiosk), `.50` (ragnar / Nest Wifi mesh point), `.113` (talos-worker-2 on zotac), `.147` (zotac node). `.207` (`netsvc1`) is a planned secondary DNS/NTP box (Kanboard #286, not yet built).

---

## Traffic Flow: External

An external request to `https://recipes.woodhead.tech` (Mealie, Authentik-protected):

```
1. CLIENT                  DNS query: recipes.woodhead.tech
       |
       v
2. CLOUDFLARE DNS          Returns public IP (WAN) via A record
       |                   (Updated every 5 min by DDNS cron on pve1 + healthchecks.io ping)
       v
3. ZIPLY ONT -> NEST       Receives on public IP :443
       |                   Port forward: :443 -> 192.168.86.20:443
       v
4. TRAEFIK (192.168.86.20) Terminates TLS (wildcard *.woodhead.tech cert)
       |                   Matches route: Host(`recipes.woodhead.tech`)
       |                   Runs forwardAuth middleware -> Authentik (.28:9000)
       v
5. MEALIE (192.168.86.61)  Proxies authenticated request to http://192.168.86.61:80
       |
       v
6. TRAEFIK -> NEST -> CLIENT
```

**Port forwarding (Google Nest -> LAN):**

Configure via Google Home app > WiFi > Settings > Advanced Networking > Port Management.

| WAN Port | Destination           | Protocol | Purpose               |
|----------|-----------------------|----------|-----------------------|
| 80       | 192.168.86.20:80      | TCP      | HTTP -> Traefik       |
| 443      | 192.168.86.20:443     | TCP      | HTTPS -> Traefik      |
| 51820    | 192.168.86.39:51820   | UDP      | WireGuard VPN tunnel  |
| 25       | 192.168.86.34:25      | TCP      | SMTP inbound -> Mailcow |
| 465      | 192.168.86.34:465     | TCP      | SMTPS -> Mailcow      |
| 587      | 192.168.86.34:587     | TCP      | SMTP Submission -> Mailcow |
| 993      | 192.168.86.34:993     | TCP      | IMAPS -> Mailcow      |

---

## Traffic Flow: Internal

**Verified live 2026-12-12:** Google Nest DHCP hands clients only itself (`192.168.86.1`), and all Proxmox nodes and guests use `.1` then `8.8.8.8`, resolving `*.woodhead.tech` to the public IP. **Hairpin NAT works** (containers and LAN clients reach services through the public IP -> Traefik `.20`).

A split-horizon `dns` LXC (dnsmasq, `192.168.86.35`, VMID 221, `ansible/playbooks/setup-dns.yml`, replaced AdGuard on 2026-09-29) is also running and probed by Prometheus (`blackbox-dns`), answering `*.woodhead.tech` with `192.168.86.20` and forwarding other queries upstream, though no hosts currently point at it. There is no secondary resolver (`netsvc1` `.207` is not yet built; Kanboard #286). `mail.woodhead.tech` resolves to Traefik for the web UI; IMAP/SMTP go direct to `.34`.

---

## DNS Resolution

```
                    +-------------------+
                    |  External Client  |
                    +--------+----------+
                             |
                    +--------v----------+
                    |   Cloudflare DNS  |  Authoritative for woodhead.tech
                    |   (free tier)     |  A record: *.woodhead.tech -> public IP
                    +-------------------+  Updated by DDNS cron on pve1 every 5 min


                    +-------------------+
                    |  Internal Client  |
                    +--------+----------+
                             |
                    +--------v----------+
                    | Router / DHCP     |  Hands out 192.168.86.1 (hairpin NAT works)
                    |  (192.168.86.1)   |  (Optional split-horizon dnsmasq at .35)
                    +-------------------+
```

**DNS record management:**
- **Registrar:** Squarespace (nameservers pointed to Cloudflare)
- **Authoritative DNS:** Cloudflare (free tier)
- **DDNS updates:** Cron script on `pve1` every 5 min with healthchecks.io heartbeat (`cloudflare-ddns`)
- **Split-horizon DNS (optional):** dnsmasq on the `dns` LXC (`192.168.86.35`)

---

## TLS Certificate Flow

Traefik handles all TLS termination using Let's Encrypt certificates
obtained via Cloudflare DNS-01 challenges.

```
1. TRAEFIK detects new route requiring TLS
       |
       v
2. Requests cert from LET'S ENCRYPT
       |  Challenge type: DNS-01
       |  Resolver: "cloudflare"
       v
3. TRAEFIK creates TXT record via CLOUDFLARE API
       |  _acme-challenge.woodhead.tech = <token>
       |  Uses CF_DNS_API_TOKEN from environment
       v
4. LET'S ENCRYPT validates TXT record
       |  Queries public resolvers (1.1.1.1, 8.8.8.8)
       |  Verifies domain ownership
       v
5. Certificate issued
       |  Wildcard: *.woodhead.tech
       |  Stored: /etc/traefik/acme.json (0600)
       |  Auto-renewal: 30 days before expiry
       v
6. TRAEFIK applies cert to all matching routes
       |  Hot-reload, no restart needed
```

**Why DNS-01?**
- Supports wildcard certs (`*.woodhead.tech`) -- one cert for all subdomains
- Works before port forwarding is configured
- Works with internal-only IPs (no HTTP validation needed)
- Cloudflare free tier supports it

---

## Service Dependency Graph

```
    Google Nest WiFi Pro (192.168.86.1)
    Router, NAT, DHCP, DNS, WiFi
    (physical device, not managed by Proxmox)
              |
              +-- 192.168.86.0/24 (flat LAN)
              |
    +---------+---------+--------------+
    |         |         |              |
    v         v         v              v
+--------+ +--------+ +----------+ +--------+
|TrueNAS | |Traefik | |K8s       | |Home    |
|(storage)| |(routing)| |Cluster  | |Asst    |
+---+----+ +---+----+ +----+-----+ +--------+
    |          |            |
    |   +------+------+    |
    |   |      |      |    |
    v   v      v      v    v
+-------+-+ +------+ +----------+
|ARR Stack| |Apps  | |K8s Pods  |
|(media)  | |LXCs  | |          |
+----+----+ +------+ +----------+
     |
+----v-----------+
| Monitoring     |  Scrapes all services via
| (Prometheus)   |  PVE Exporter, Blackbox,
| + Host Board   |  Traefik metrics, hypervisor node-exporter
| (observes all) |  Alerts -> Discord via Alertmanager + healthchecks.io
+-------+--------+
        |
        | Prometheus API (/api/v1/query)
        |
+-------v--------+
| Piboard        |  Raspberry Pi 3B (standalone)
| (dashboard)    |  Polls Prometheus every 20s
| 192.168.86.131 |  SSE -> Chromium kiosk (localhost)
+----------------+
     |
NFSv4.2 mount (/mnt/truenas-media -> /media)
     |
+----v-------+
| Plex       |
| (media)    |
+------------+
```

**Hard dependencies (service won't function without):**
- All services -> Google Nest gateway (routing, DHCP, DNS, hairpin NAT)
- All external access -> Traefik v3.8.2 (TLS, routing)
- Protected services -> Authentik 2026.11.0 (forwardAuth SSO, Proxmox OIDC)
- Remote VPN access -> WireGuard (UDP 51820 port forward required)
- ARR stack media storage -> TrueNAS 24.10.2.4 (NFSv4.2 at `/media`)
- Plex media library -> TrueNAS (NFSv4.2 at `/media`)
- Plex transcoding -> iGPU (`/dev/dri` passthrough from `tower1`)

**Soft dependencies (service works but with reduced functionality):**
- Plex without iGPU: falls back to software transcoding (CPU-heavy)
- Protected services without Authentik: accessible via direct IP:port only (Traefik blocks)
- Services without Traefik: accessible via direct IP:port (no TLS, no subdomain)
- K8s without MetalLB: ClusterIP services only (no external access)
- Monitoring without PVE token: Proxmox metrics unavailable (all other scrapes still work)
- Monitoring without Discord webhook: `make monitoring` refuses to run (webhook pulled from Vaultwarden via `BW_SESSION`)
- Piboard without Prometheus: dashboard shows "connection lost" overlay (reconnects via SSE)
- Piboard without Blackbox Exporter: service tiles show unknown status (Prometheus still reachable)

---

## Boot Order

Proxmox starts VMs in this order after a host reboot. LXC containers start
in parallel after the host is ready.

| Order | Service              | VM ID | Delay  | Why                                        |
|-------|----------------------|-------|--------|--------------------------------------------|
| 1     | TrueNAS              | 300   | 30s    | NFS shares must be ready before consumers   |
| 2     | Home Assistant       | 301   | 15s    | Smart home should always be running         |
| auto  | Traefik LXC          | 200   | --     | Starts on boot (pve1)                       |
| auto  | ARR Stack LXC        | 202   | --     | Starts on boot (pve2), NFS mount `/media`   |
| auto  | Plex LXC             | 203   | --     | Starts on boot (tower1), iGPU passthrough   |
| auto  | Monitoring LXC       | 205   | --     | Starts on boot (tower1, Ceph `vmdata`)      |
| auto  | Authentik LXC        | 207   | --     | Starts on boot (pve1), SSO + Proxmox OIDC   |
| auto  | WireGuard LXC        | 208   | --     | Starts on boot (pve1), VPN tunnel           |
| auto  | Kanboard LXC         | 211   | --     | Starts on boot (pve1)                       |
| auto  | Mailserver LXC       | 212   | --     | Starts on boot (pve3), Mailcow stack        |
| auto  | PXE LXC              | 213   | --     | Starts on boot (pve2)                       |
| auto  | Photos LXC           | 218   | --     | Starts on boot (pve1)                       |
| auto  | DNS (dnsmasq) LXC    | 221   | --     | Starts on boot (pve1)                       |
| auto  | Step-CA LXC          | 222   | --     | Starts on boot (pve1), internal SSH CA      |
| auto  | PBS LXC              | 223   | --     | Starts on boot (pve3), `pbs-tc3` datastore  |
| auto  | Hermes LXC           | 224   | --     | Starts on boot (pve1)                       |
| auto  | Vaultwarden LXC      | 226   | --     | Starts on boot (pve1), TLS `:443`           |
| auto  | Static Sites LXC     | 228   | --     | Starts on boot (pve1)                       |
| auto  | draw.io LXC          | 229   | --     | Starts on boot (tower1, Ceph `vmdata`)      |
| auto  | Immich LXC           | 230   | --     | Starts on boot (tower1, Ceph `vmdata`)      |
| auto  | wger / Mealie / Yarnl| 231–233 | --   | Starts on boot (pve1)                       |
| auto  | Waaagh / NetBox LXCs | 234–235 | --   | Starts on boot (tower1, Ceph `vmdata`)      |
| auto  | K8s Cluster          | 400, 410–411 | -- | Talos v1.12.12 / K8s v1.35.12            |

---

## Storage Architecture

```
+-- Proxmox Cluster Storage -------------------------------+
|                                                          |
|  local-lvm (per-node LVM thin)                           |
|    pve1-3 + tower1 (tower1 thin pool is 83 GB)           |
|    Most LXCs, HAOS, TrueNAS OS, K8s workers              |
|                                                          |
|  vmdata (Ceph Squid 19.2.7 RBD, 3x SSD on pve1-3)       |
|    ~589 GiB usable (size=3 min_size=2)                   |
|    K8s CP (400), Monitoring (205), draw.io (229),        |
|    Immich (230), Waaagh (234), NetBox (235)              |
|                                                          |
|  pbs-tc3 (PBS 3.4.9-2 on pve3 CT 223, ~3.8 TB)          |
|    5 staggered nightly vzdump backup jobs                |
|                                                          |
|  TrueNAS ZFS Pool (VM 300 on tower1, SATA passthrough)   |
|    /mnt/pool/media -> NFSv4.2 /mnt/truenas-media         |
|      +-- downloads/ | movies/ | tv/ | music/ | books/    |
+----------------------------------------------------------+
```

**Storage assignments (live cluster):**

| Storage      | Type       | Used By                                                                  |
|--------------|------------|--------------------------------------------------------------------------|
| `local-lvm`  | LVM thin (per node) | TrueNAS OS, HAOS, K8s workers, most LXCs (tower1 thin pool is small — 83 GB) |
| `vmdata`     | Ceph RBD (3x SSD, ~589 GiB avail) | Shared storage: K8s CP (400), Monitoring (205), draw.io (229), Immich (230), Waaagh (234), NetBox (235) |
| `pbs-tc3`    | PBS (CT 223 on pve3, ~3.8 TB) | 5 nightly `vzdump` backup jobs for all guests |
| `backup-hdd` | Directory (tower1) | Secondary local backup storage |
| Passthrough  | Physical SATA | TrueNAS ZFS data pool on `tower1` |

**NFS exports (TrueNAS `192.168.86.40` -> Proxmox hosts `/mnt/truenas-media` via NFSv4.2 -> LXC `mp0`):**

| Export Path       | Mount Point | Consumers                                          | Access     |
|-------------------|-------------|----------------------------------------------------|------------|
| `/mnt/pool/media` | `/media`    | ARR Stack (202), Plex (203), Monitoring (205), PXE (213), Immich (230) | R/W or R/O |

> **NFS hands-off rule (2026-12-13):** Never stop/reboot NFS-mounting LXCs or unmount `/mnt/truenas-media` before TrueNAS maintenance — client disconnects deadlock TrueNAS's `nfsd` and hang host `umount`. Stopping Docker containers *inside* a running LXC is safe.

---

## Resource Allocation

### Live Guest Allocation (CPU, RAM & Root Disk)

Verified from live Proxmox cluster resources (2026-12-13):

| Service | VMID | Node | Cores | RAM | Disk | Storage | Notes |
|---------|------|------|-------|-----|------|---------|-------|
| TrueNAS (VM) | 300 | tower1 | 4 | 16 GiB | 16 GB OS + passthrough | local-lvm + ZFS | ZFS ARC + NFSv4.2 |
| Home Assistant (VM) | 301 | pve1 | 2 | 2 GiB | 32 GB | local-lvm | HAOS, no guest agent |
| Talos CP 0 (VM) | 400 | tower1 | 4 | 4 GiB | 50 GB | vmdata | Single K8s control plane |
| Talos Worker 0 (VM) | 410 | pve2 | 4 | 8 GiB | 32 GB | local-lvm | Uses ~1–2 GiB typical |
| Talos Worker 1 (VM) | 411 | pve3 | 4 | 8 GiB | 32 GB | local-lvm | Uses ~1–2 GiB typical |
| Traefik | 200 | pve1 | 1 | 256 MiB | 4 GB | local-lvm | Traefik v3.8.2 |
| ARR Stack | 202 | pve2 | 2 | 4 GiB | 20 GB | local-lvm | 12 Docker containers + Gluetun |
| Plex | 203 | tower1 | 2 | 2 GiB | 32 GB | local-lvm | iGPU passthrough |
| Monitoring | 205 | tower1 | 2 | 2 GiB | 50 GB | vmdata | Prometheus/Grafana/AM/Host Board |
| Authentik | 207 | pve1 | 1 | 2 GiB | 8 GB | local-lvm | Postgres 16 + server + worker |
| WireGuard | 208 | pve1 | 1 | 256 MiB | 4 GB | local-lvm | `wg0` + `wg1` |
| Kanboard | 211 | pve1 | 1 | 512 MiB | 8 GB | local-lvm | Docker + SQLite |
| Mailserver | 212 | pve3 | 2 | 3 GiB | 20 GB | local-lvm | Mailcow stack |
| PXE | 213 | pve2 | 1 | 512 MiB | 8 GB | local-lvm | dnsmasq + TFTP + nginx |
| Photos | 218 | pve1 | 2 | 2 GiB | 32 GB | local-lvm | Graduation photos app |
| DNS (dnsmasq) | 221 | pve1 | 1 | 256 MiB | 4 GB | local-lvm | Split-horizon DNS |
| Step-CA | 222 | pve1 | 1 | 256 MiB | 4 GB | local-lvm | Internal SSH CA |
| PBS | 223 | pve3 | 2 | 2 GiB | 8 GB + backup disk | local-lvm | PBS 3.4.9-2 (`pbs-tc3`) |
| Hermes | 224 | pve1 | 2 | 2 GiB | 15 GB | local-lvm | Hermes AI agent |
| Vaultwarden | 226 | pve1 | 1 | 512 MiB | 4 GB | local-lvm | Vaultwarden 1.37.5 (TLS `:443`) |
| Static Sites | 228 | pve1 | 1 | 512 MiB | 8 GB | local-lvm | 7 static nginx sites |
| draw.io | 229 | tower1 | 1 | 512 MiB | 8 GB | vmdata | draw.io 32.8.3 |
| Immich | 230 | tower1 | 4 | 6 GiB | 24 GB | vmdata | Photo/video library + ML |
| wger | 231 | pve1 | 2 | 2 GiB | 18 GB | local-lvm | Workout tracker |
| Mealie | 232 | pve1 | 1 | 1 GiB | 10 GB | local-lvm | Recipe manager |
| Yarnl | 233 | pve1 | 1 | 1 GiB | 10 GB | local-lvm | Crochet tracker |
| Waaagh | 234 | tower1 | 1 | 1 GiB | 12 GB | vmdata | Moved from pve1 2026-12-12 |
| NetBox | 235 | tower1 | 2 | 2 GiB | 20 GB | vmdata | Moved from pve1 2026-12-12 |

### Standalone Devices (not Proxmox-managed)

| Device | IP | Notes |
|--------|-----|-------|
| Elegoo Centauri Carbon 2 | `.54` | 3D printer (`cc2.woodhead.tech`) |
| Piboard (Pi 3B) | `.131` | Waveshare 5" HDMI Prometheus kiosk |
| Klipper Ender 5 Pro (Pi 3B) | `.136` | MainsailOS (currently offline) |
| Klipper Ender 3 (Pi 3B) | `.138` | MainsailOS (currently offline) |
| Lenovo Legion Go | `.154` (wired) / `.152` (WiFi) | CachyOS/KDE primary dev workstation |
| Ubuntu Laptop | `.137` | Ubuntu workstation |

### Node Capacity & Memory Pressure

- **ThinkCentres (`pve1`–`pve3`):** 4 physical cores, **7.8 GB RAM** each — all three swap under normal load (~3–4 GB swap) while running Ceph OSDs + guests. Do not run `swapoff`.
- **`tower1`:** **32 GB RAM**, no Ceph OSD — primary headroom node for memory-heavy workloads, but its `local-lvm` thin pool is only 83 GB, so new/migrated guests placed on `tower1` should use shared Ceph `vmdata` root disks.
- **CPU units (VMs + LXCs):** CFS scheduler weights prioritize `traefik` (2048), `truenas` (1500), `talos-cp-0` and `authentik` (1200) over lower-priority apps.

---

## Terraform Resource Map

| Resource                                          | File                        | Type | ID  |
|---------------------------------------------------|-----------------------------|------|-----|
| `proxmox_virtual_environment_container.traefik`      | `lxc-traefik.tf`        | LXC  | 200 |
| `proxmox_virtual_environment_container.arr`          | `lxc-arr.tf`            | LXC  | 202 |
| `proxmox_virtual_environment_container.plex`         | `lxc-plex.tf`           | LXC  | 203 |
| `proxmox_virtual_environment_container.monitoring`   | `lxc-monitoring.tf`     | LXC  | 205 |
| `proxmox_virtual_environment_container.authelia`     | `lxc-authelia.tf` (Authentik) | LXC | 207 |
| `proxmox_virtual_environment_container.wireguard`    | `lxc-wireguard.tf`      | LXC  | 208 |
| `proxmox_virtual_environment_container.kanboard`     | `lxc-kanboard.tf`       | LXC  | 211 |
| `proxmox_virtual_environment_container.mailserver`   | `lxc-mailserver.tf`     | LXC  | 212 |
| `proxmox_virtual_environment_container.pxe`          | `lxc-pxe.tf`            | LXC  | 213 |
| `proxmox_virtual_environment_container.pwnagotchi`   | `lxc-pwnagotchi.tf`     | LXC  | 216 |
| `proxmox_virtual_environment_container.photos`       | `lxc-photos.tf`         | LXC  | 218 |
| `proxmox_virtual_environment_container.dns`          | `lxc-dns.tf`            | LXC  | 221 |
| `proxmox_virtual_environment_container.step_ca`      | `lxc-step-ca.tf`        | LXC  | 222 |
| `proxmox_virtual_environment_container.hermes`       | `lxc-hermes.tf`         | LXC  | 224 |
| `proxmox_virtual_environment_container.omada`        | `lxc-omada.tf` (decommissioned) | LXC | 225 |
| `proxmox_virtual_environment_container.vaultwarden`  | `lxc-vaultwarden.tf`    | LXC  | 226 |
| `proxmox_virtual_environment_container.static_sites` | `lxc-static-sites.tf`   | LXC  | 228 |
| `proxmox_virtual_environment_container.drawio`       | `lxc-drawio.tf`         | LXC  | 229 |
| `proxmox_virtual_environment_container.immich`       | `lxc-immich.tf`         | LXC  | 230 |
| `proxmox_virtual_environment_container.waaagh`       | `lxc-waaagh.tf`         | LXC  | 234 |
| `proxmox_virtual_environment_container.netbox`       | `lxc-netbox.tf`         | LXC  | 235 |
| `proxmox_virtual_environment_file.lxc_ssh_fix`       | `lxc-ssh-hook.tf`       | File | --  |
| `proxmox_virtual_environment_vm.truenas`             | `vm-truenas.tf`         | VM   | 300 |
| `proxmox_virtual_environment_vm.homeassistant`       | `vm-homeassistant.tf`   | VM   | 301 |
| `proxmox_virtual_environment_vm.controlplane[*]`     | `control-plane.tf`      | VM   | 400 |
| `proxmox_virtual_environment_vm.worker[*]`           | `workers.tf`            | VM   | 410–411 |

*(Disabled/retained: `lxc-libby-alert.tf.disabled` [209]. Note: `waaagh` 234 and `netbox` 235 were live-migrated to `tower1` on 2026-12-12; do not run bare `make apply-lxc` or `terraform import` before adding `lifecycle { ignore_changes }` — see `docs/runbooks/rebalance-2026-12-12.md`.)*

**Provider:** [bpg/proxmox](https://registry.terraform.io/providers/bpg/proxmox-virtual-environment) ~0.66.0

**Variable files:**
- `variables.tf` -- Proxmox connection, network, K8s cluster sizing
- `lxc-variables.tf` -- LXC storage, SSH key, per-service IPs/VMIDs
- `vm-truenas-variables.tf` -- TrueNAS ISO, sizing
- `vm-homeassistant-variables.tf` -- HAOS image URL, sizing

**Terraform state notes:**
- Terraform state (`terraform.tfstate`) is gitignored. In state: traefik, recipe_site, authelia, wireguard, sdr, zigbee2mqtt, claude_os, pwnagotchi, ollama, lxc_ssh_fix.
- Not in state (VM disk import hangs): truenas (300), homeassistant (301), controlplane (400), K8s workers (410–412). Use `-target` for LXC-only applies.
- Not in state (deployed manually or pre-terraform): arr (202), plex (203), jellyfin (204), monitoring (205), openclaw (206), kanboard (211), mailserver (212), pxe (213).

**Hookscript restriction:**
The `lxc-ssh-hook.tf` snippet uploads to Proxmox as a file resource. Wiring it as a hookscript on an LXC (`hook_script_file_id`) requires `root@pam` authentication — the Terraform API token (non-root) gets a 403. Set hookscripts manually via SSH: `pct set <vmid> --hookscript local:snippets/lxc-ssh-fix.sh`.

---

## Traefik Routing Table

See [DOMAIN-MAP.md](DOMAIN-MAP.md) and [INFRA_MAP.md](INFRA_MAP.md) for the complete, authoritative table of all 50+ active `*.woodhead.tech` routes generated from `ansible/files/traefik/dynamic/*.yml`.

All routes terminate wildcard TLS (`*.woodhead.tech`) via Cloudflare DNS-01 on Traefik v3.8.2 (`192.168.86.20`). Protected services use `authentik@file` forwardAuth (`192.168.86.28:9000`, `maxResponseBodySize: 1 MiB`); Proxmox also uses native Authentik OpenID Connect (default realm `authentik`); internal-only routes (`step-ca`, `pwnagotchi`) use `lan-only@file`. Traefik watches `/etc/traefik/dynamic/` and hot-reloads without restarting.

---

## ARR Stack Internal Architecture

All ARR services run as Docker containers inside a single LXC (192.168.86.22).
They communicate via Docker's internal DNS (container names).

```
+-- ARR Stack LXC (192.168.86.22) ----------------------------------------+
|                                                                           |
|  Docker Compose Network (bridge)                                          |
|                                                                           |
|  +----------+  +---------+  +---------+  +---------+  +----------+      |
|  | Prowlarr |  | Sonarr  |  | Radarr  |  | Bazarr  |  | Whisparr |      |
|  | :9696    |  | :8989   |  | :7878   |  | :6767   |  | :6969    |      |
|  +----+-----+  +----+----+  +----+----+  +----+----+  +----+-----+      |
|       |              |            |            |             |            |
|       +--- Prowlarr syncs indexers to Sonarr/Radarr/Whisparr             |
|            Bazarr connects to Sonarr/Radarr for subtitles                 |
|                                                                           |
|  +-----------+   +-------------+                                          |
|  | Seerr     |   | FlareSolverr|  Cloudflare bypass proxy                 |
|  | :5055     |   | :8191       |  Used by Prowlarr for CF-protected        |
|  | request   |   |             |  indexers (e.g., XXXClub)                |
|  | portal    |   +-------------+                                          |
|  +-----------+                                                            |
|                                                                           |
|  +----------+     +----------+  +-------------+                          |
|  | Gluetun  |<--->| SABnzbd  |  | qBittorrent |                          |
|  | (VPN)    |     | :8080    |  | :8090       |  Both share Gluetun's    |
|  | :8080    |     |          |  |             |  network namespace.       |
|  | :8090    |     +----------+  +-------------+  All torrent + usenet    |
|  +----------+                                     traffic exits via VPN.  |
|       |                                                                   |
|       +--- PrivadoVPN WireGuard (WIREGUARD_ENDPOINT_IP=45.38.15.158)     |
|            Private key in /opt/arr/gluetun/wireguard_private_key (never  |
|            committed to git)                                              |
|                                                                           |
|  Shared volume: /media (NFS from TrueNAS 192.168.86.40)                 |
|  +----------------------------------------------------------+            |
|  | /media/downloads/complete    <-- SABnzbd/qBittorrent out  |            |
|  | /media/downloads/incomplete  <-- in-progress downloads    |            |
|  | /media/movies/               <-- Radarr library           |            |
|  | /media/tv/                   <-- Sonarr library           |            |
|  | /media/adult/                <-- Whisparr library         |            |
|  | /media/music/                <-- Lidarr (future)          |            |
|  | /media/books/                <-- LazyLibrarian + Calibre-Web         |            |
|  +----------------------------------------------------------+            |
|                                                                           |
|  All containers run as PUID=1000, PGID=1000 (arrstack user)             |
|  LinuxServer.io images (except Whisparr: hotio), TZ=America/Chicago      |
+---------------------------------------------------------------------------+
```

**Service configuration order:**
1. Prowlarr -- Add indexers (Usenet + torrent); add FlareSolverr proxy for CF-protected indexers
2. SABnzbd -- Configure Usenet server credentials; add category `whisparr`
3. Sonarr -- Connect to Prowlarr + SABnzbd, add TV libraries
4. Radarr -- Connect to Prowlarr + SABnzbd, add movie libraries
5. Bazarr -- Connect to Sonarr + Radarr for subtitle downloads
6. Seerr -- Connect to Sonarr + Radarr for user requests (replaced Overseerr; v3.5.2)
7. Whisparr -- Connect to Prowlarr (fullSync), SABnzbd + qBittorrent; root folder `/media/adult`
8. Gluetun -- Configure VPN provider credentials (PrivadoVPN WireGuard)

---

## Kubernetes Cluster

Talos Linux is an immutable, API-driven Kubernetes OS. No SSH access --
all management is through `talosctl` and `kubectl`.

```
+-- Kubernetes Cluster (talos-proxmox) ---+
|                                          |
|  API VIP: 192.168.86.100:6443            |
|  Talos v1.12.12 | Kubernetes v1.35.12    |
|  (upgraded 2026-12-12)                   |
|                                          |
|  +-- Control Plane (192.168.86.101) --+ |
|  |   VM 400 on tower1 (single CP)     | |
|  |   etcd, kube-apiserver             | |
|  |   kube-scheduler, kube-controller  | |
|  |   4 cores, 4GB RAM, 50GB (vmdata)  | |
|  +------------------------------------+ |
|                                          |
|  +-- Worker 0 (192.168.86.111) -------+ |
|  |   VM 410 on pve2 (thinkcentre2)    | |
|  |   4 cores, 8GB RAM, 32GB           | |
|  +------------------------------------+ |
|                                          |
|  +-- Worker 1 (192.168.86.112) -------+ |
|  |   VM 411 on pve3 (thinkcentre3)    | |
|  |   4 cores, 8GB RAM, 32GB           | |
|  +------------------------------------+ |
|                                          |
|  Namespaces: ingress-system, apps,       |
|              monitoring, metallb-system  |
|                                          |
|  MetalLB: L2 mode                        |
|  IP Pool: 192.168.86.150 - 192.168.86.199|
|                                          |
+------------------------------------------+
```

*(Worker 2 `.113` on `zotac` was decommissioned 2026-06-10.)*
Upgrade procedure: `docs/runbooks/talos-k8s-upgrade.md`. Configs backed up in Vaultwarden (`make certs-push` / `make certs-pull`).

---

## WiFi / Network Architecture

Google Nest WiFi Pro mesh serves as the network router and WiFi access point.
It handles NAT, DHCP, DNS forwarding, and WiFi for all clients.

```
ISP Modem/ONT
    |
    +-- Google Nest WiFi Pro (192.168.86.1)
            |  Router mode (default)
            |  NAT, DHCP, DNS forwarding, WiFi
            |
            +-- Primary unit (wired to ISP modem + switch)
            +-- Satellite(s) (wireless mesh backhaul)
            |
            +-- [Switch] -- Proxmox nodes, wired devices
            |
            WiFi + wired clients on 192.168.86.0/24
```

**Port forwarding**: Google Home app > WiFi > Settings > Advanced Networking >
Port Management. Forward 80/443 to Traefik LXC (192.168.86.20).

**DDNS**: Cloudflare DDNS script runs on a Proxmox node via cron (every 5 min).

**Limitation**: Google Nest does not support VLANs or multiple SSIDs per VLAN.
All clients land on the same flat 192.168.86.0/24 network. This is fine
for current use -- no services require VLAN segmentation to function.

---

## VLAN Segmentation (Project Popeye -- In Progress)

Network migration from flat 192.168.86.0/24 to segmented VLANs is underway.
Codename "Project Popeye" (named after the house).

**Status:** VLANs created on Dell X1026 switch. Awaiting OPNsense hardware
(Topton N100) and TP-Link Omada APs before cutting over.

### Hardware

| Component | Model | IP | Notes |
|-----------|-------|-----|-------|
| Managed Switch | Dell Networking X1026 | 192.168.86.210 | 24-port GbE, 802.1Q, mgmt via x1026 wrapper on tc1 |
| Firewall (planned) | Topton N100 4x 2.5GbE | TBD | OPNsense + Suricata IDS/IPS |
| AP - Basement | TP-Link EAP670 (planned) | TBD | WiFi 6, multi-SSID, near homelab rack |
| AP - 1st Floor | TP-Link EAP245 (planned) | TBD | Multi-SSID, wired via MoCA |
| AP - 3rd Floor | TP-Link EAP245 (planned) | TBD | Multi-SSID, wired via MoCA |
| AP - Garage | Google Nest (reuse) | TBD | Wireless bridge, IoT VLAN only |

### VLAN Design

| VLAN | Subnet | Purpose | SSID |
|------|--------|---------|------|
| 1 | 192.168.1.0/24 | Management (switch, APs, OPNsense) | -- (wired) |
| 10 | 192.168.10.0/24 | Trusted LAN (personal devices) | "Popeye" |
| 20 | 192.168.20.0/24 | Servers (Proxmox, LXCs, VMs, MetalLB) | -- (wired) |
| 30 | 192.168.30.0/24 | IoT (ESP32, 3D printers, Zigbee, smart devices) | "Popeye-IoT" |
| 40 | 192.168.40.0/24 | Guest WiFi | "Popeye-Guest" |
| 50 | 192.168.50.0/24 | DMZ (Traefik, Mailcow, WireGuard) | -- (wired) |
| 99 | 192.168.99.0/24 | Lab (pwnagotchi, offensive tools) | -- (wired) |

### Dell X1026 Port Map (Target)

| Port | Mode | VLANs Tagged | Untagged | Device |
|------|------|-------------|----------|--------|
| 1 | Trunk | 1,10,20,30,40,50,99 | 1 | OPNsense LAN |
| 2-5 | Trunk | 1,20 | 20 | Proxmox nodes (4x ThinkCentre) |
| 6 | Trunk | 1,20 | 20 | Proxmox node 5 (zotac) |
| 7 | Trunk | 1,10,30,40 | 1 | AP1 - Basement (EAP670) |
| 8 | Trunk | 1,10,30,40 | 1 | AP2 - 1st Floor (EAP245, via MoCA) |
| 9 | Trunk | 1,10,30,40 | 1 | AP3 - 3rd Floor (EAP245, via MoCA) |
| 10 | -- | -- | -- | (unused -- garage AP is wireless) |
| 11-12 | Access | -- | 20 | TrueNAS, Raspberry Pis |
| 13-14 | Access | -- | 10 | Wired workstations |
| 15 | Access | -- | 30 | Wired IoT |
| 16 | Access | -- | 99 | Pwnagotchi/Lab |
| 17-22 | Access | -- | 20 | Future servers / expansion |
| 23 | Access | -- | 1 | Management access (laptop) |
| 24 | Trunk | all | 1 | Mirror/debug uplink |

### Inter-VLAN Firewall Rules (OPNsense -- planned)

```
Trusted (10) ---> Servers (20)              ALLOW   (access Plex, Grafana, HA)
Trusted (10) ---> IoT (30)                  ALLOW   (manage 3D printers, ESP32)
IoT (30) -------> HA on Servers (20:8123)   ALLOW   (smart home control + MQTT)
IoT (30) -------> Internet                  ALLOW   (OTA updates, NTP)
IoT (30) -------> everything else           DENY    (isolate compromised devices)
Guest (40) -----> Internet                  ALLOW   (internet only)
Guest (40) -----> ALL RFC1918               DENY    (full isolation)
Lab (99) -------> Internet                  ALLOW   (updates)
Lab (99) -------> ALL RFC1918               DENY    (full isolation)
DMZ (50) -------> Internet                  ALLOW   (ACME, mail relay)
DMZ (50) -------> Servers (20)              ALLOW   (Traefik -> backends)
WAN ------------> DMZ (50)                  ALLOW   (HTTP/S, SMTP/IMAP, WireGuard)
```

### Physical Topology (House "Popeye")

130-year-old house, 3 floors + detached garage. MoCA backhaul between
basement, 1st floor (living room), and 3rd floor (attic).

- **Basement:** Homelab rack (Proxmox nodes, Dell X1026, OPNsense), MoCA endpoint
- **1st Floor:** Zotac (Zigbee hub), MoCA hub, EAP245 AP
- **3rd Floor (Attic):** Home office (Brandon), Ender's bedroom, MoCA endpoint, EAP245 AP
- **Garage (detached):** Motorcycle workshop, 3D print lab, Google Nest wireless bridge

### Migration Phases

| Phase | Description | Status |
|-------|-------------|--------|
| 0 | Prep: VLANs on switch, order hardware | **In Progress** |
| 1 | Parallel infrastructure: OPNsense + Omada APs alongside Nest | Pending |
| 2 | Service migration: move LXCs to VLAN 20 one at a time | Pending |
| 3 | Client migration: personal devices to new SSIDs | Pending |
| 4 | Cutover: disable Google Nest routing | Pending |
| 5 | Hardening: Suricata IPS, GeoIP blocking, CrowdSec | Pending |

---

## Firewall Rules

### Port Forwarding (Google Nest WiFi Pro -- current)

Configured via Google Home app. Will be replaced by OPNsense NAT rules in Phase 2.

| WAN Port | Destination | Protocol | Purpose |
|----------|-------------|----------|---------|
| 80 | 192.168.86.20:80 | TCP | HTTP -> Traefik |
| 443 | 192.168.86.20:443 | TCP | HTTPS -> Traefik |
| 51820 | 192.168.86.39:51820 | UDP | WireGuard VPN tunnel |
| 25 | 192.168.86.34:25 | TCP | SMTP inbound -> Mailcow |
| 465 | 192.168.86.34:465 | TCP | SMTPS -> Mailcow |
| 587 | 192.168.86.34:587 | TCP | SMTP Submission -> Mailcow |
| 993 | 192.168.86.34:993 | TCP | IMAPS -> Mailcow |

### IDS/IPS (OPNsense + Suricata -- planned)

- WAN interface: Inline IPS mode (ET Open ruleset)
- Inter-VLAN: IDS mode initially (log lateral movement, tune before blocking)
- GeoIP blocking on WAN inbound
- CrowdSec plugin for collaborative threat intelligence

---

## Backup Strategy

| What                | Where                              | Method                                 | Frequency  |
|---------------------|------------------------------------|----------------------------------------|------------|
| All Proxmox VMs/LXCs| PBS `pbs-tc3` (CT 223 on `pve3`)   | 5 staggered `vzdump` jobs (02:00–05:30)| Nightly    |
| Home Assistant      | HA internal + PBS `vm/301`         | HA snapshots + Proxmox backup          | Daily      |
| Pre-upgrade DB dumps| `/root/patch-backups/` (mode 600)  | `pg_dump` / tarball with stack stopped | Pre-upgrade|
| K8s / Talos configs | Vaultwarden (`make certs-push`)    | Bitwarden CLI (`scripts/certs-vault.sh`)| After K8s changes |
| K8s etcd snapshots  | Local admin machine (outside git)  | `talosctl etcd snapshot`               | Pre-upgrade|
| TrueNAS config      | TrueNAS boot environments          | Auto boot env on update + JSON export  | Pre-upgrade|

**Offsite backups:** Planned (`~/PROJECT_PLANS/backup-offsite/offsite-backup-plan.md`).

---

## Service Group Management

Services are organized into logical groups in `ansible/vars/service_groups.yml`. Node location is discovered at runtime via the Proxmox cluster API — no node is hardcoded.

| Group | Members (VMID) | Always On | Notes |
|-------|----------------|-----------|-------|
| `core` | `traefik` (200), `wireguard` (208) | Yes | Stop refused |
| `storage` | `truenas` (300) | Yes | Stop refused; required by `media` |
| `security` | `authentik` (207) | Yes | Stop refused; required by `media`, `apps` |
| `home` | `homeassistant` (301) | No | |
| `media` | `arr-stack` (202), `plex` (203) | No | Depends on `core`, `storage` |
| `observability` | `monitoring` (205) | No | Prometheus, Grafana, Alertmanager, Host Board, watchdog |
| `apps` | `kanboard` (211), `photos` (218), `hermes` (224), `static-sites` (228), `drawio` (229), `immich` (230), `wger` (231), `mealie` (232), `yarnl` (233), `waaagh` (234) | No | |
| `infra` | `mailserver` (212), `pxe` (213), `dns` (221), `step-ca` (222), `pbs` (223), `vaultwarden` (226), `netbox` (235) | No | (`omada` 225 listed in YAML, decommissioned) |
| `special` | `sdr-scanner` (210, disabled), `pwnagotchi` (216, stopped) | No | Hardware-bound; excluded from bulk ops |
| `k8s` | `talos-cp-0` (400), `talos-worker-0` (410), `talos-worker-1` (411) | No | Drain workers before stop |

### Usage

```bash
make group-status                   # Show live status of all groups
make group-start GROUP=<name>       # Start a group
make group-stop GROUP=<name>        # Stop a group
```

### Safety Rules

- **`always_on`** (`core`, `storage`, `security`) — stop is refused unconditionally
- **Dependency blocking** — stop is blocked if a dependent group is running (e.g., `make group-stop GROUP=storage` fails while `media` is running); operator must stop dependents first, no cascading
- **Dependency warnings** — start emits a warning (non-blocking) if `depends_on` groups have stopped members
- **`hardware_bound`** (`special`) — excluded from bulk ops; manage individual members via `pct`/`qm` on the host node directly
- **K8s group** — workers are drained via `kubectl drain --ignore-daemonsets --delete-emptydir-data` before VMs are shut down; control plane starts first on start

### Implementation Files

| File | Purpose |
|------|---------|
| `ansible/vars/service_groups.yml` | Group definitions: VMIDs, types, dependency graph, `proxmox_node_map` |
| `ansible/playbooks/group-status.yml` | Read-only status query against cluster API |
| `ansible/playbooks/group-start.yml` | Start group with dependency warnings |
| `ansible/playbooks/group-stop.yml` | Stop group with dependency blocking |

Node discovery queries `pvesh get /cluster/resources --type vm` on `pve1`. The `proxmox_node_map` in `service_groups.yml` translates Proxmox node hostnames (e.g., `thinkcentre2`) to Ansible inventory names (e.g., `pve2`).

---

## Operations Notes

### Ceph Cluster (3-OSD SSD Squid 19.2.7)

The 4-node cluster runs Ceph Squid 19.2.7 with 3 SSD OSDs (one per ThinkCentre; `tower1` has no OSD):
- `osd.0`: `pve1` (thinkcentre1) — Samsung 860 QVO 1 TB (per-OSD override `bluestore_slow_ops_warn_threshold 600`; slow commits correlate with `pve1` memory pressure, not disk health)
- `osd.1`: `pve3` (thinkcentre3) — 477 GiB SSD
- `osd.2`: `pve2` (thinkcentre2) — 477 GiB SSD
- Pool `vmdata`: `size=3 min_size=2`, CRUSH failure domain `host`, ~589 GiB available. Cephx keys migrated to `aes256k`-only (2026-11-24).

### Memory Pressure & Rebalance (2026-12-12)

Each ThinkCentre has 7.8 GB physical RAM while `tower1` has 32 GB. On 2026-12-12, `waaagh` (CT 234) and `netbox` (CT 235) were migrated from `pve1` to `tower1` over shared Ceph `vmdata` to relieve `pve1` memory pressure (see `docs/runbooks/rebalance-2026-12-12.md`).

### TrueNAS & NFS Reliability (2026-12-13)

TrueNAS VM 300 (`192.168.86.40` on `tower1`) runs TrueNAS Scale 24.10.2.4. SABnzbd is rate-limited to 40 MiB/s (`bandwidth_max = 40M`) to prevent NFS write saturation. Do NOT stop/unmount NFS-mounting LXCs (`202`, `203`, `205`, `213`, `230`) before touching TrueNAS (client disconnects deadlock `nfsd` and hang host `umount`).

Full operational runbooks: `docs/runbooks/` and `homelab-admin` skill (`references/monitoring.md`, `references/infrastructure.md`, `references/operations.md`).

---

## Automation Toolchain

```
+-- Admin Workstation (Linux) ---+
|                                |
|  Makefile (orchestration)      |
|       |                        |
|       +-- Terraform            |  Provisions VMs + LXCs on Proxmox
|       |   (bpg/proxmox)        |  State: terraform/terraform.tfstate
|       |                        |
|       +-- Ansible              |  Configures services inside VMs/LXCs
|       |   (playbooks)          |  Inventory: ansible/inventory/hosts.yml
|       |                        |
|       +-- talosctl / kubectl   |  Manages Talos K8s cluster
|       |                        |  Configs: talos/_out/ (backed up in Vaultwarden)
|       |                        |
|       +-- bw (Bitwarden CLI)   |  Injects Vaultwarden secrets via BW_SESSION
|       |                        |
|       +-- Scripts              |  Bootstrap, K8s recovery, certs, DDNS, NetBox seed
|                                |
+--------------------------------+
```

## Smart Home Device Mapping

### Linkind Plug Serial → Device Mapping

| Matter Serial | Commissioning Code | HA Device ID | Role |
|---|---|---|---|
| `00005795737` | `3016-351-2379` | `a5477bf1...` | Basking lamp |
| `00005806904` | `2201-851-2373` | `8be2197e...` | Ambient light |
| `00005795754` | `1016-521-2372` | `aa9590f7...` | Ceramic heater |
| `00005807765` | *(check sticker)* | `98adc57d...` | Living room lamp |

Manufacturer reports as "Leedarson" in Home Assistant (Linkind OEM). All four are in the **Choppy's Enclosure** area (enclosure devices) or **Living Room** area (living room lamp).
