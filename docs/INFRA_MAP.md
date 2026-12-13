# Homelab Infrastructure Map
Generated: 2026-12-13 from commit `0dae5cb` (plus uncommitted NetBox/diagrams)

> Re-generate with: `/infra-graph update` | Query with: `/infra-graph query <term>`

---

## Service Inventory

| Service | IP | VMID | Node | Group | Role | always_on? |
|---------|-----|------|------|-------|------|-----------|
| traefik-gw | 192.168.86.20 | 200 | pve1 | core | Traefik v3.8.2 reverse proxy ingress | yes |
| wireguard | 192.168.86.39 | 208 | pve1 | core | WireGuard VPN (`wg0` remote + `wg1` ShopStack) | yes |
| truenas | 192.168.86.40 | 300 (VM) | tower1 | storage | TrueNAS Scale 24.10.2.4 — ZFS pool, NFS exports | yes |
| authentik | 192.168.86.28 | 207 | pve1 | security | Authentik 2026.11.0 SSO (`forwardAuth` + Proxmox OIDC) | yes |
| homeassistant | 192.168.86.41 | 301 (VM) | pve1 | home | Home Assistant OS smart home automation | no |
| arr-stack | 192.168.86.22 | 202 | pve2 | media | Sonarr, Radarr, Prowlarr, Bazarr, Seerr, SABnzbd, qBittorrent, Whisparr, FlareSolverr, LazyLibrarian, Calibre-Web + Gluetun | no |
| plex-server | 192.168.86.23 | 203 | tower1 | media | Plex Media Server (iGPU passthrough) | no |
| monitoring-stack | 192.168.86.25 | 205 | tower1 | observability | Prometheus v3.17.0, Grafana 13.4.0, Alertmanager v0.35.1, Host Board (`:8090`), booth (`:8088`), netmap (`:8089`), watchdog, exporters | no |
| kanboard | 192.168.86.33 | 211 | pve1 | apps | Kanboard project management | no |
| photos | 192.168.86.65 | 218 | pve1 | apps | Graduation photos upload app | no |
| hermes | 192.168.86.52 | 224 | pve1 | apps | Hermes AI agent/dashboard (`:9119`) | no |
| static-sites | 192.168.86.51 | 228 | pve1 | apps | Static web properties (`docs`, `resume`, `lab`, `homelab`, `consulting`, `help`, `v2mom`) | no |
| drawio | 192.168.86.53 | 229 | tower1 | apps | Self-hosted draw.io 32.8.3 diagram editor | no |
| immich | 192.168.86.55 | 230 | tower1 | apps | Immich photo/video library (`:2283`) | no |
| wger | 192.168.86.58 | 231 | pve1 | apps | wger workout tracker | no |
| mealie | 192.168.86.61 | 232 | pve1 | apps | Mealie recipe manager (`recipes.woodhead.tech`) | no |
| yarnl | 192.168.86.62 | 233 | pve1 | apps | Yarnl crochet tracker | no |
| waaagh | 192.168.86.63 | 234 | tower1 | apps | Waaagh 40k army tracker (`:8040`) | no |
| mailserver | 192.168.86.34 | 212 | pve3 | infra | Mailcow email server (Mailgun relay) | no |
| pxe | 192.168.86.59 | 213 | pve2 | infra | PXE boot server (proxy-DHCP + TFTP + HTTP) | no |
| dns | 192.168.86.35 | 221 | pve1 | infra | dnsmasq split-horizon DNS (`*.woodhead.tech` -> `.20`; unused by DHCP clients today) | no |
| step-ca | 192.168.86.36 | 222 | pve1 | infra | Smallstep step-ca internal SSH CA | no |
| pbs | 192.168.86.49 | 223 | pve3 | infra | Proxmox Backup Server 3.4.9-2 (`pbs-tc3`, `:8007`) | no |
| vaultwarden | 192.168.86.43 | 226 | pve1 | infra | Vaultwarden 1.37.5 password manager (TLS `:443`) | no |
| netbox | 192.168.86.66 | 235 | tower1 | infra | NetBox 4.7 DCIM/IPAM (`:8080`) | no |
| pwnagotchi | 192.168.86.38 | 216 | pve3 | special (hw-bound) | Stopped / decommissioned (config still in `pct list`) | no |
| talos-cp-0 | 192.168.86.101 | 400 (VM) | tower1 | k8s | Talos v1.12.12 / K8s v1.35.12 control plane (VIP `.100`) | no |
| talos-worker-0 | 192.168.86.111 | 410 (VM) | pve2 | k8s | Talos v1.12.12 / K8s v1.35.12 worker | no |
| talos-worker-1 | 192.168.86.112 | 411 (VM) | pve3 | k8s | Talos v1.12.12 / K8s v1.35.12 worker | no |
| elegoo-cc2 | 192.168.86.54 | -- | standalone | standalone | Elegoo Centauri Carbon 2 (`cc2.woodhead.tech`) | no |
| piboard | 192.168.86.131 | -- | standalone Pi | standalone Pi | Waveshare 5" Prometheus dashboard | no |
| klipper-ender5pro | 192.168.86.136 | -- | standalone Pi | standalone Pi | Ender 5 Pro (MainsailOS; offline) | no |
| klipper-ender3 | 192.168.86.138 | -- | standalone Pi | standalone Pi | Ender 3 (MainsailOS; offline) | no |

**Decommissioned / absent from cluster:** `recipe-site` (201), `jellyfin` (204), `openclaw` (206), `libby-alert` (209, PBS `ct/209`), `sdr-scanner` (210, disabled in `special`), `zigbee2mqtt` (214, was on zotac), `claude-os` (215), `ollama` (217), `omada` (225; inventory host `omada` targets PBS `.49`), `ragnar` (227), `alertmind` (container on 205), `talos-worker-2` (412, zotac), `netsvc1` (`.207`, never built — Kanboard #286).

---

## Hub Nodes (most referenced)

| Rank | Node | References | Referenced By |
|------|------|-----------|---------------|
| 1 | **traefik-gw** (`192.168.86.20`) | 35+ files | All 34 Traefik dynamic route configs in `ansible/files/traefik/dynamic/*.yml`; `core` group (`always_on`); `setup-traefik.yml`; `patch-lxc.yml` |
| 2 | **authentik** (`192.168.86.28`) | 30+ routes | `authentik@file` forwardAuth on 30+ Traefik routers (arr-stack, monitoring, Host Board, Proxmox, PBS, TrueNAS, NetBox, draw.io, Immich, Kanboard, Mealie, wger, Yarnl, Waaagh, Hermes, V2MOM, CC2, Vaultwarden `/admin`, Traefik dash); Proxmox OIDC realm; `security` group (`always_on`, `required_by: [media, apps]`) |
| 3 | **arr-stack** (`192.168.86.22`) | 14 | 12 Traefik routers (`arr-stack.yml`) + TrueNAS NFS `/media` mount + `setup-arr-stack.yml` + `patch-docker-tuesday` |
| 4 | **monitoring-stack** (`192.168.86.25`) | 12 | 6 Traefik routes (grafana, prometheus, alertmanager, hosts, netmap, booth) + scrapes 80 targets (4 hypervisors + 13 LXCs + blackbox + PVE + Ceph + NUT) + watchdog cron + healthchecks.io dead-man's switch |
| 5 | **static-sites** (`192.168.86.51`) | 9 | 7 Traefik routes (`static-sites.yml`: docs, resume, lab, homelab, consulting, help, v2mom) + `setup-static-sites.yml` + `apps` group |
| 6 | **vaultwarden** (`192.168.86.43`) | 8 | `BW_SESSION` secrets source for `make monitoring`, `make watchdog`, `make ddns`, `make certs-push/pull`, Authentik Proxmox OIDC secret; `vaultwarden.yml`; `infra` group |
| 7 | **truenas** (`192.168.86.40`) | 7 | `storage` group (`always_on`, `required_by: [media]`); NFS `/mnt/truenas-media` bind-mounted into CTs 202/203/205/213/230; `truenas.yml`; `setup-truenas.yml` |
| 8 | **pbs** (`192.168.86.49`) | 6 | 5 nightly `vzdump` backup jobs (`pbs-tc3`); `pbs.yml`; `infra` group; pre-upgrade backup target for all CTs/VMs |
| 9 | **talos/_out/** | 6 | `bootstrap.sh`, `recover-k8s.sh`, `certs-vault.sh`, `apply-k8s-base.sh`, `make kubeconfig`, `make health` |
| 10 | **Makefile** | 60+ targets | Central orchestration entry point for Terraform, Ansible, K8s, service groups, patching, and cert workflows |

---

## Service Group Dependency Order

Defined in `ansible/vars/service_groups.yml`:

```
core (always_on)
  └─ traefik (200), wireguard (208)

storage (always_on, required_by: media)
  └─ truenas (300)

security (always_on, required_by: media, apps)
  └─ authentik (207)

home
  └─ homeassistant (301)

media (depends_on: core, storage)
  └─ arr-stack (202), plex (203)

observability
  └─ monitoring (205)

apps
  └─ kanboard (211), photos (218), hermes (224), static-sites (228),
     drawio (229), immich (230), wger (231), mealie (232), yarnl (233), waaagh (234)

infra
  └─ pxe (213), mailserver (212), dns (221), step-ca (222), pbs (223),
     omada (225, absent), vaultwarden (226), netbox (235)

special (hardware_bound — excluded from bulk ops)
  └─ sdr-scanner (210, disabled), pwnagotchi (216, stopped), ragnar (227, absent)

k8s
  └─ talos-cp-0 (400), talos-worker-0 (410), talos-worker-1 (411)
```

**Safe stop order:** `media`, `apps` -> `observability`, `home`, `infra`, `k8s`. (`core`, `storage`, and `security` have `always_on: true` and refuse stop.)

---

## Makefile Target Chains

| Target | Calls Script | Playbook | Target Hosts | Env Vars Required | Destructive? |
|--------|-------------|----------|--------------|-------------------|-------------|
| `setup` | -- | `setup-proxmox-base.yml` | `proxmox` | -- | no |
| `nut-client` | -- | `setup-nut-client.yml` | `pve1`, `pve2` | -- | no |
| `ddns` | -- | `setup-ddns.yml` | `pve1` (`proxmox[0]`) | `BW_SESSION` (optional heartbeat) | no |
| `traefik` | -- | `setup-traefik.yml` | `traefik-gw` (`.20`) | `CF_API_TOKEN` (from `scripts/ddns/cloudflare.env`) | no |
| `arr-stack` | -- | `setup-arr-stack.yml` | `arr-stack` (`.22`) | `WG_PRIVATE_KEY` | no |
| `plex` / `upgrade-plex` | -- | `setup-plex.yml` / `upgrade-plex.yml` | `plex-server` (`.23`) | -- | no |
| `monitoring` | -- | `setup-monitoring.yml` | `monitoring-stack` (`.25`) | `BW_SESSION` (or `DISCORD_WEBHOOK`, `HEALTHCHECKS_WATCHDOG_URL`) | brief blip |
| `watchdog` | -- | `setup-watchdog.yml` | `monitoring-stack` (`.25`) | `BW_SESSION` (or `DISCORD_WEBHOOK`) | no |
| `node-exporter` | -- | `setup-node-exporter.yml` | `lxc_services` + `traefik` | -- | no |
| `hypervisor-exporter` | -- | `setup-hypervisor-exporter.yml` | `proxmox` (`serial: 1`) | -- | no |
| `authentik` | -- | `setup-authentik.yml` | `authentik` (`.28`) | `/opt/authentik/.env` (incl. `PROXMOX_OIDC_CLIENT_SECRET`) | no |
| `wireguard` | -- | `setup-wireguard.yml` | `wireguard` (`.39`) | -- | no |
| `vaultwarden` | -- | `setup-vaultwarden.yml` | `vaultwarden` (`.43`) | `VAULTWARDEN_ADMIN_TOKEN`, `SMTP_USER`, `SMTP_PASSWORD` | no |
| `dns` | -- | `setup-dns.yml` | `dns` (`.35`) | -- | no |
| `step-ca` | -- | `setup-step-ca.yml` | `step-ca` (`.36`) | -- | no |
| `homeassistant` / `beardie` | -- | `setup-homeassistant.yml` | `homeassistant` (`.41`) | `HA_TOKEN` (optional) | no |
| `truenas` | -- | `setup-truenas.yml` | `truenas` (`.40`) | `TRUENAS_PASSWORD` | no |
| `kanboard` | -- | `setup-kanboard.yml` | `kanboard` (`.33`) | -- | no |
| `mailserver` | -- | `setup-mailserver.yml` | `mailserver` (`.34`) | `MAILGUN_USER`, `MAILGUN_PASSWORD` (optional) | no |
| `static-sites` | -- | `setup-static-sites.yml` | `static-sites` (`.51`) | -- | no |
| `drawio` | -- | `setup-drawio.yml` | `drawio` (`.53`) | -- | no |
| `immich` | -- | `setup-immich.yml` | `immich` (`.55`) | -- | no |
| `waaagh` | -- | `setup-waaagh.yml` | `waaagh` (`.63`) | -- | no |
| `netbox` | -- | `setup-netbox.yml` | `netbox` (`.66`) | -- (generates `/opt/netbox/.env`) | no |
| `pxe` | -- | `setup-pxe.yml` | `pxe` (`.59`) | -- | no |
| `booth` | rsync + compose | -- | `monitoring-stack` (`.25`) | `GEMINI_API_KEY` (optional) | no |
| `bootstrap` | `check-iso.sh`, `bootstrap.sh` | -- | `talos/_out/` + K8s VMs | `CLUSTER_VIP`, `CONTROLPLANE_IPS`, `WORKER_IPS` | **yes** |
| `recover-k8s` | `recover-k8s.sh` | -- | Talos VMs via Proxmox SSH | `CLUSTER_VIP`, `CONTROLPLANE_IPS`, `WORKER_IPS` | **YES — resets VMs** |
| `rejoin-worker` | `rejoin-worker.sh` | -- | Proxmox node via SSH | `NODE_IP` | **yes (`qm stop`)** |
| `certs-push` / `certs-pull` | `certs-vault.sh` | -- | `vaultwarden` (`.43`) | `BW_SESSION` | no |
| `certs-check` | `certs-vault.sh check` | -- | K8s / Talos | -- | no |
| `k8s-base` / `k8s-base-metallb` | `apply-k8s-base.sh` | -- | K8s API | `KUBECONFIG` | no |
| `patch-proxmox` | -- | `patch-proxmox.yml` | `proxmox` (serial) | -- | host reboot |
| `patch-lxc` | -- | `patch-lxc.yml` | `lxc_services`, `traefik` | -- | no |
| `patch-docker` (`-monday`..`-friday`) | -- | `patch-docker.yml` | Docker LXCs | -- | brief downtime |
| `patch-pi` | -- | `patch-pi.yml` | `raspberry_pi` | -- | no |
| `harden` / `harden-ssh` | -- | `harden-proxmox.yml`, `harden-ssh.yml` | `proxmox`, `traefik`, `lxc_services` | -- | no |
| `group-status` / `group-start` / `group-stop` | -- | `group-*.yml` | `proxmox` | `GROUP=` (start/stop) | stop stops guests |
| `destroy` | `destroy.sh` | -- | Terraform resources | -- | **YES — destroys VMs** |

---

## Traefik Routes

All routes terminate wildcard TLS (`*.woodhead.tech`) via Cloudflare DNS-01 on `traefik-gw` (`192.168.86.20`, Traefik v3.8.2).

| Hostname | Backend | Auth / Middleware | Config File |
|----------|---------|-------------------|-------------|
| `alertmanager.woodhead.tech` | `http://192.168.86.25:9093` | `authentik@file` | `monitoring.yml` |
| `auth.woodhead.tech` (+ `*.woodhead.tech/outpost.goauthentik.io/`) | `http://192.168.86.28:9000` | none (auth provider) | `authentik.yml` |
| `bazarr.woodhead.tech` | `http://192.168.86.22:6767` | `authentik@file` | `arr-stack.yml` |
| `books.woodhead.tech` | `http://192.168.86.22:8083` | `authentik@file` (`/opds` none) | `arr-stack.yml` |
| `booth.woodhead.tech` | `http://192.168.86.25:8088` | none | `booth.yml` |
| `cc2.woodhead.tech` | `http://192.168.86.54:8080` | `authentik@file` | `cc2.yml` |
| `class2026.woodhead.tech` | `https://ender-graduation.pages.dev` | none | `graduation-site.yml` |
| `consulting.woodhead.tech` | `http://192.168.86.51:8085` | none | `static-sites.yml` |
| `docs.woodhead.tech` | `http://192.168.86.51:8081` | none | `static-sites.yml` |
| `draw.woodhead.tech` | `http://192.168.86.53:8080` | `authentik@file` | `drawio.yml` |
| `ender3.woodhead.tech` | `http://192.168.86.138:80` | none (offline) | `klipper.yml` |
| `ender5.woodhead.tech` | `http://192.168.86.136:80` | none (offline) | `klipper.yml` |
| `flaresolverr.woodhead.tech` | `http://192.168.86.22:8191` | `authentik@file` | `arr-stack.yml` |
| `grafana.woodhead.tech` | `http://192.168.86.25:3000` | `authentik@file` | `monitoring.yml` |
| `help.woodhead.tech` | `http://192.168.86.51:8086` | none | `static-sites.yml` |
| `hermes.woodhead.tech` | `http://192.168.86.52:9119` | `authentik@file` | `hermes.yml` |
| `home.woodhead.tech` | `http://192.168.86.41:8123` | none (HA own auth) | `homeassistant.yml` |
| `homelab.woodhead.tech` | `http://192.168.86.51:8084` | none | `static-sites.yml` |
| `hosts.woodhead.tech` | `http://192.168.86.25:8090` | `authentik@file` | `hostboard.yml` |
| `immich.woodhead.tech` | `http://192.168.86.55:2283` | `authentik@file` | `immich.yml` |
| `jellyfin.woodhead.tech` | `http://192.168.86.24:8096` | none (decommissioned) | `media-stack.yml` |
| `lab.woodhead.tech` | `http://192.168.86.51:8083` | none | `static-sites.yml` |
| `lazylibrarian.woodhead.tech` | `http://192.168.86.22:5299` | `authentik@file` | `arr-stack.yml` |
| `mail.woodhead.tech` | `http://192.168.86.34:8080` | none (Mailcow own auth) | `mailserver.yml` |
| `nas.woodhead.tech` | `https://192.168.86.40` | `authentik@file` | `truenas.yml` |
| `netbox.woodhead.tech` | `http://192.168.86.66:8080` | `authentik@file` (`REMOTE_AUTH`) | `netbox.yml` |
| `netmap.woodhead.tech` | `http://192.168.86.25:8089` | `authentik@file` | `netmap.yml` |
| `pbs.woodhead.tech` | `https://192.168.86.49:8007` | `authentik@file` | `pbs.yml` |
| `photos.woodhead.tech` | `http://192.168.86.65:80` | none | `photos.yml` |
| `plex.woodhead.tech` | `http://192.168.86.23:32400` | none (Plex own auth) | `media-stack.yml` |
| `prometheus.woodhead.tech` | `http://192.168.86.25:9090` | `authentik@file` | `monitoring.yml` |
| `prowlarr.woodhead.tech` | `http://192.168.86.22:9696` | `authentik@file` | `arr-stack.yml` |
| `proxmox.woodhead.tech` | `https://192.168.86.29:8006` | `authentik@file` + OIDC default realm | `proxmox.yml` |
| `pwnagotchi.woodhead.tech` | `http://192.168.86.38:8080` | `lan-only@file` (CT 216 stopped) | `pwnagotchi.yml` |
| `qbittorrent.woodhead.tech` | `http://192.168.86.22:8090` | `authentik@file` | `arr-stack.yml` |
| `radarr.woodhead.tech` | `http://192.168.86.22:7878` | `authentik@file` | `arr-stack.yml` |
| `recipes.woodhead.tech` | `http://192.168.86.61:80` | `authentik@file` | `mealie.yml` |
| `requests.woodhead.tech` / `request.woodhead.tech` | `http://192.168.86.22:5055` | `authentik@file` | `arr-stack.yml` |
| `resume.woodhead.tech` | `http://192.168.86.51:8082` | none | `static-sites.yml` |
| `sabnzbd.woodhead.tech` | `http://192.168.86.22:8080` | `authentik@file` | `arr-stack.yml` |
| `scanner.woodhead.tech` | `http://192.168.86.32:3000` | `authentik@file` (decommissioned) | `sdr.yml` |
| ~~`skypups.woodhead.tech`~~ | decommissioned 2026-12-13 | -- | `disabled/skypups.yml` |
| `sonarr.woodhead.tech` | `http://192.168.86.22:8989` | `authentik@file` | `arr-stack.yml` |
| `step-ca.woodhead.tech` | `https://192.168.86.36:9000` | `lan-only@file` | `step-ca.yml` |
| `tasks.woodhead.tech` | `http://192.168.86.33:8000` | `authentik@file` | `kanboard.yml` |
| `traefik.woodhead.tech` | `api@internal` | `authentik@file` | `dashboard.yml` |
| `v2mom.woodhead.tech` | `http://192.168.86.51:8087` | `authentik@file` | `static-sites.yml` |
| `vault.woodhead.tech` | `https://192.168.86.43:443` | none (`authentik@file` on `/admin`) | `vaultwarden.yml` |
| `waaagh.woodhead.tech` | `http://192.168.86.63:8040` | `authentik@file` | `waaagh.yml` |
| `wger.woodhead.tech` | `http://192.168.86.58:80` | `authentik@file` | `wger.yml` |
| `whisparr.woodhead.tech` | `http://192.168.86.22:6969` | `authentik@file` | `arr-stack.yml` |
| `yarnl.woodhead.tech` | `http://192.168.86.62:80` | `authentik@file` | `yarnl.yml` |
| `*.woodhead.tech` (catch-all) | `http://192.168.86.25:8083` | `serve-404` (stale port -> 502; Kanboard #260) | `errors.yml` |

---

## Docker Compose Port Map

| Service | LXC IP | Host Port | Container Port | Purpose |
|---------|--------|-----------|----------------|---------|
| prowlarr | `.22` | 9696 | 9696 | Indexer manager |
| sonarr | `.22` | 8989 | 8989 | TV shows |
| radarr | `.22` | 7878 | 7878 | Movies |
| bazarr | `.22` | 6767 | 6767 | Subtitles |
| seerr | `.22` | 5055 | 5055 | Request UI (`requests.woodhead.tech`) |
| sabnzbd (via gluetun) | `.22` | 8080 | 8080 | Usenet downloader (40 MiB/s cap) |
| qbittorrent (via gluetun) | `.22` | 8090 | 8090 | Torrent downloader |
| whisparr | `.22` | 6969 | 6969 | Whisparr |
| flaresolverr | `.22` | 8191 | 8191 | Cloudflare bypass proxy |
| lazylibrarian | `.22` | 5299 | 5299 | Ebook/audiobook manager |
| calibre-web | `.22` | 8083 | 8083 | Ebook library + OPDS |
| prometheus | `.25` | 9090 | 9090 | Metrics scraper (v3.17.0) |
| grafana | `.25` | 3000 | 3000 | Dashboards (13.4.0) |
| alertmanager | `.25` | 9093 | 9093 | Alert routing -> Discord + healthchecks.io |
| cadvisor | `.25` | 8080 | 8080 | Container metrics (LXC 205 only, v0.61.1) |
| blackbox-exporter | `.25` | 9115 | 9115 | HTTP/HTTPS/ICMP/TLS/DNS probes |
| pve-exporter | `.25` | 9221 | 9221 | Proxmox cluster metrics |
| nest-exporter | `.25` | 9668 | 9668 | Google Nest Wifi status + L2 loop counter |
| hostboard | `.25` | 8090 | 80 | Standalone Host Board (`hosts.woodhead.tech`, nginx 1.28) |
| booth | `.25` | 8088 | 8080 | Photo booth (`booth.woodhead.tech`) |
| netmap | `.25` | 8089 | 80 | Network map (`netmap.woodhead.tech`) |
| authentik-server | `.28` | host:9000/9443 | 9000/9443 | Authentik 2026.11.0 (pinned IPv4 `0.0.0.0:9000`) |
| authentik-postgres | `.28` | 127.0.0.1:5432 | 5432 | Authentik DB (Redis removed in 2025.10) |
| kanboard | `.33` | 8000 | 80 | `tasks.woodhead.tech` |
| mailcow | `.34` | 8080 (+ 25/465/587/993) | 8080 | Mailcow web + mail ports |
| step-ca | `.36` | 9000 | 9000 | Internal SSH CA |
| vaultwarden | `.43` | 443 | 443 | `vault.woodhead.tech` (TLS direct) |
| docs/resume/lab/homelab/consulting/help/v2mom | `.51` | 8081–8087 | 80 | Static web sites (`static-sites` LXC 228) |
| drawio | `.53` | 8080 | 8080 | `draw.woodhead.tech` (32.8.3) |
| immich | `.55` | 2283 | 2283 | `immich.woodhead.tech` |
| waaagh | `.63` | 8040 | 8040 | `waaagh.woodhead.tech` |
| netbox | `.66` | 8080 | 8080 | `netbox.woodhead.tech` (NetBox 4.7 + Postgres + Valkey) |

*(Mealie `.61:80`, wger `.58:80`, and Yarnl `.62:80` compose stacks and setup playbooks are captured and digest-pinned under `ansible/files/{mealie,wger,yarnl}/`.)*

---

## Docker Compose Volume Map (Shared State)

| Volume Path | Used By | Type | Notes |
|-------------|---------|------|-------|
| `/mnt/truenas-media` -> `/media` | `arr-stack` (202), `plex` (203), `monitoring` (205), `pxe` (213), `immich` (230) | Host NFSv4.2 -> LXC `mp0` bind mount | **Hands-off rule:** do not stop/unmount these LXCs before TrueNAS maintenance (deadlocks `nfsd`). All *arr services share `/media` for hardlinks. |
| `/opt/authentik/data:/data` | `authentik-server`, `authentik-worker` | Bind mount (uid 1000) | Moved from `/media` to `/data` in Authentik 2025.12 |
| `/opt/authentik/blueprints:/blueprints/custom` | `authentik-worker` | Bind mount | Declarative OIDC blueprints (`proxmox.yaml`) |

---

## Scripts Inventory

| Script | Called By | Key CLIs | Env Vars | Destructive? |
|--------|-----------|----------|----------|-------------|
| `bootstrap.sh` | `make bootstrap` | `talosctl` | `CLUSTER_VIP`, `CONTROLPLANE_IPS`, `WORKER_IPS` | yes |
| `recover-k8s.sh` | `make recover-k8s` | `talosctl`, `ssh` (`qm reset`) | `CLUSTER_VIP`, `CONTROLPLANE_IPS`, `WORKER_IPS` | **YES — resets VMs** |
| `rejoin-worker.sh` | `make rejoin-worker` | `ssh` (`qm stop/start`), `talosctl` | `NODE_IP` | yes (`qm stop`) |
| `certs-vault.sh` | `make certs-push/pull/check` | `bw`, `talosctl`, `kubectl` | `BW_SESSION` (push/pull) | no |
| `apply-k8s-base.sh` | `make k8s-base*` | `kubectl` | `KUBECONFIG` | no |
| `check-iso.sh` | `make bootstrap` | `ssh` | -- | no |
| `find-talos-nodes.sh` | `make find-talos-nodes` | `ssh` (ARP probe) | `CONTROLPLANE_IPS`, `WORKER_IPS` | no |
| `destroy.sh` | `make destroy` | `terraform` | -- | **YES — destroys VMs** |
| `seed-netbox.py` | manual | NetBox v4.7 API | `NETBOX_TOKEN` | no (idempotent) |
| `authentik/upgrade-hop.sh` | manual (inside CT 207) | `docker`, `pg_dump`, `curl` | -- | DB dump + image hop |
| `ddns/cloudflare-ddns.sh` | cron on `pve1` | `curl` | `/etc/ddns/cloudflare.env` (`HC_PING_URL`) | no |

---

## Kubernetes Workloads

Cluster: `talos-proxmox` — **Talos v1.12.12 / Kubernetes v1.35.12** (3 nodes: CP `.101`, workers `.111`/`.112`).

| Name | Namespace | Kind | Image | Notes |
|------|-----------|------|-------|-------|
| `kubelet-csr-approver` | `kube-system` | CronJob | `bitnami/kubectl:latest` | Runs every 5 min; auto-approves kubelet serving CSRs |
| `kube-state-metrics` | `monitoring` | Deployment | `kube-state-metrics:v2.13.0` | Exports K8s object metrics to Prometheus |
| `node-exporter` | `monitoring` | DaemonSet | Prometheus node-exporter | Host-level metrics on each Talos node |
| `metallb` | `metallb-system` | Operator | MetalLB | L2 LoadBalancer IP pool `192.168.86.150–199` |

---

## Cross-group Surprises

1. **Monitoring LXC (`observability`, `.25`) still hosts `booth`, `netmap`, `hostboard`, and the broken `errors.yml` catch-all**
   Static sites (`docs`, `resume`, `lab`, `homelab`, `consulting`, `help`, `v2mom`) moved to `static-sites` LXC 228 (`.51`), so stopping monitoring no longer takes those down — but `errors.yml` still points at `.25:8083` (returns 502; Kanboard #260), and stopping LXC 205 silences all Prometheus alerting and watchdog checks (pause healthchecks.io first).
2. **`vaultwarden` (`infra`, `.43`) is a deploy-time dependency for `observability`, `core`, `security`, and `k8s`**
   `make monitoring`, `make watchdog`, `make ddns`, `make certs-push/pull`, and Authentik's Proxmox OIDC secret all pull credentials from Vaultwarden via `BW_SESSION`.
3. **`arr-stack` (`media`, `.22`) depends on Gluetun WireGuard VPN (`WG_PRIVATE_KEY`) and TrueNAS NFS (`storage`)**
   SABnzbd and qBittorrent share Gluetun's netns; downloads route through PrivadoVPN and write directly to TrueNAS NFS `/media/downloads` (SABnzbd capped at 40 MiB/s).
4. **Inventory host `omada` (`192.168.86.49`) actually points to PBS (CT 223)**
   Omada LXC 225 is decommissioned, but `hosts.yml` still calls `.49` `omada` — `patch-lxc.yml --limit omada` patches PBS.
5. **Split-horizon DNS LXC (`infra`, `.35`) is live and probed, but unused by LAN clients**
   Verified 2026-12-12: Google Nest DHCP hands out only `.1`, and hairpin NAT currently works; rebooting `pve1` breaks ingress/SSO but not general DNS resolution.
6. **TrueNAS (`storage`, VM 300) NFSv4 client-disconnect bug spans `media`, `observability`, `infra`, and `apps`**
   CTs 202, 203, 205, 213, and 230 bind-mount `/mnt/truenas-media`; do not stop/unmount them before TrueNAS maintenance.

---

## Changelog
- **2026-12-13:** Full regeneration from commit `0dae5cb` + live cluster state (4-node Proxmox VE 9.3.1 / Ceph 19.2.7, Traefik v3.8.2, Authentik 2026.11.0 + Proxmox OIDC, Talos v1.12.12 / K8s v1.35.12, TrueNAS 24.10.2.4, static-sites on `.51`, Host Board on `.25:8090`, NetBox/draw.io/Immich/wger/Mealie/Yarnl/Waaagh/Hermes/PBS, `security` `always_on: true`, decommissioned legacy services removed from active inventory).
