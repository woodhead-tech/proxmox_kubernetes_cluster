# Domain Map

All `woodhead.tech` subdomains, their backends, ports, and authentication method.
TLS terminates at Traefik LXC (`192.168.86.20`, Traefik v3.8.2). All certs are wildcard `*.woodhead.tech`
via Let's Encrypt DNS-01 (Cloudflare). Source of truth: `ansible/files/traefik/dynamic/*.yml`.

**Auth key:** `SSO` = Authentik forwardAuth (`authentik@file`) | `LAN` = `lan-only@file` IP allowlist | `None` = publicly accessible | `Own` = service has its own login

---

## Infrastructure & Auth

| Subdomain | Backend IP | Port | Auth | Config File | Notes |
|-----------|-----------|------|------|-------------|-------|
| `auth.woodhead.tech` | 192.168.86.28 | 9000 | Own | `authentik.yml` | Authentik 2026.11.0 identity provider (+ `/outpost.goauthentik.io/` on all subdomains) |
| `proxmox.woodhead.tech` | 192.168.86.29 | 8006 (HTTPS) | SSO + OIDC | `proxmox.yml` | Proxmox VE 9.3.1 web UI (default OIDC realm `authentik`) |
| `pbs.woodhead.tech` | 192.168.86.49 | 8007 (HTTPS) | SSO | `pbs.yml` | Proxmox Backup Server 3.4.9-2 |
| `traefik.woodhead.tech` | `api@internal` | -- | SSO | `dashboard.yml` | Traefik dashboard |
| `vault.woodhead.tech` | 192.168.86.43 | 443 (HTTPS) | Own (SSO on `/admin`) | `vaultwarden.yml` | Vaultwarden 1.37.5 password manager |
| `netbox.woodhead.tech` | 192.168.86.66 | 8080 | SSO | `netbox.yml` | NetBox 4.7 DCIM/IPAM (`REMOTE_AUTH_ENABLED`) |
| `step-ca.woodhead.tech` | 192.168.86.36 | 9000 (HTTPS) | LAN | `step-ca.yml` | Smallstep step-ca internal SSH CA |
| `mail.woodhead.tech` | 192.168.86.34 | 8080 | Own | `mailserver.yml` | Mailcow webmail + admin (SMTP/IMAP direct via port forwards) |
| `nas.woodhead.tech` | 192.168.86.40 | 443 (HTTPS) | SSO | `truenas.yml` | TrueNAS Scale 24.10.2.4 web UI |

## Monitoring & Observability

| Subdomain | Backend IP | Port | Auth | Config File | Notes |
|-----------|-----------|------|------|-------------|-------|
| `grafana.woodhead.tech` | 192.168.86.25 | 3000 | SSO | `monitoring.yml` | Grafana 13.4.0 dashboards |
| `prometheus.woodhead.tech` | 192.168.86.25 | 9090 | SSO | `monitoring.yml` | Prometheus v3.17.0 metrics |
| `alertmanager.woodhead.tech` | 192.168.86.25 | 9093 | SSO | `monitoring.yml` | Alertmanager v0.35.1 |
| `hosts.woodhead.tech` | 192.168.86.25 | 8090 | SSO | `hostboard.yml` | Host Board standalone host/guest dashboard (`?wall=1` for wall mode) |
| `netmap.woodhead.tech` | 192.168.86.25 | 8089 | SSO | `netmap.yml` | Interactive network map |
| `booth.woodhead.tech` | 192.168.86.25 | 8088 | None | `booth.yml` | Photo booth server (hosted on monitoring LXC) |

## Media

| Subdomain | Backend IP | Port | Auth | Config File | Notes |
|-----------|-----------|------|------|-------------|-------|
| `plex.woodhead.tech` | 192.168.86.23 | 32400 | Own | `media-stack.yml` | Plex Media Server (iGPU passthrough) |
| `requests.woodhead.tech` (`request.woodhead.tech`) | 192.168.86.22 | 5055 | SSO | `arr-stack.yml` | Seerr v3.5.2 request portal (replaced Overseerr) |
| `sonarr.woodhead.tech` | 192.168.86.22 | 8989 | SSO | `arr-stack.yml` | Sonarr (TV) |
| `radarr.woodhead.tech` | 192.168.86.22 | 7878 | SSO | `arr-stack.yml` | Radarr (movies) |
| `bazarr.woodhead.tech` | 192.168.86.22 | 6767 | SSO | `arr-stack.yml` | Bazarr (subtitles) |
| `prowlarr.woodhead.tech` | 192.168.86.22 | 9696 | SSO | `arr-stack.yml` | Prowlarr (indexers) |
| `sabnzbd.woodhead.tech` | 192.168.86.22 | 8080 | SSO | `arr-stack.yml` | SABnzbd (usenet; via Gluetun VPN; 40 MiB/s cap) |
| `whisparr.woodhead.tech` | 192.168.86.22 | 6969 | SSO | `arr-stack.yml` | Whisparr 2.3.0 |
| `qbittorrent.woodhead.tech` | 192.168.86.22 | 8090 | SSO | `arr-stack.yml` | qBittorrent (torrent; via Gluetun VPN) |
| `flaresolverr.woodhead.tech` | 192.168.86.22 | 8191 | SSO | `arr-stack.yml` | FlareSolverr (Cloudflare bypass proxy) |
| `lazylibrarian.woodhead.tech` | 192.168.86.22 | 5299 | SSO | `arr-stack.yml` | LazyLibrarian (ebook/audiobook search) |
| `books.woodhead.tech` | 192.168.86.22 | 8083 | SSO (`/opds` Own) | `arr-stack.yml` | Calibre-Web (ebook library + OPDS) |

## Apps & Smart Home

| Subdomain | Backend IP | Port | Auth | Config File | Notes |
|-----------|-----------|------|------|-------------|-------|
| `home.woodhead.tech` | 192.168.86.41 | 8123 | Own | `homeassistant.yml` | Home Assistant OS VM |
| `tasks.woodhead.tech` | 192.168.86.33 | 8000 | SSO | `kanboard.yml` | Kanboard project management |
| `recipes.woodhead.tech` | 192.168.86.61 | 80 | SSO | `mealie.yml` | Mealie recipe manager (replaced retired `recipe-site`) |
| `wger.woodhead.tech` | 192.168.86.58 | 80 | SSO | `wger.yml` | wger workout tracker |
| `yarnl.woodhead.tech` | 192.168.86.62 | 80 | SSO | `yarnl.yml` | Yarnl crochet tracker |
| `waaagh.woodhead.tech` | 192.168.86.63 | 8040 | SSO | `waaagh.yml` | Waaagh 40k army tracker |
| `immich.woodhead.tech` | 192.168.86.55 | 2283 | SSO | `immich.yml` | Immich photo/video library |
| `draw.woodhead.tech` | 192.168.86.53 | 8080 | SSO | `drawio.yml` | Self-hosted draw.io 32.8.3 diagram editor |
| `hermes.woodhead.tech` | 192.168.86.52 | 9119 | SSO | `hermes.yml` | Hermes dashboard / AI agent |
| `photos.woodhead.tech` | 192.168.86.65 | 80 | None | `photos.yml` | Graduation photos upload app (moved from `.45` -> `.65`) |

## 3D Printers

| Subdomain | Backend IP | Port | Auth | Config File | Notes |
|-----------|-----------|------|------|-------------|-------|
| `cc2.woodhead.tech` | 192.168.86.54 | 8080 | SSO | `cc2.yml` | Elegoo Centauri Carbon 2 |
| `ender5.woodhead.tech` | 192.168.86.136 | 80 | None | `klipper.yml` | Klipper Ender 5 Pro (Mainsail; Pi currently offline) |
| `ender3.woodhead.tech` | 192.168.86.138 | 80 | None | `klipper.yml` | Klipper Ender 3 (Mainsail; Pi currently offline) |

## Web & Static Sites

Static sites moved off the monitoring LXC (`.25`) to dedicated `static-sites` LXC 228 (`192.168.86.51`).

| Subdomain | Backend IP | Port | Auth | Config File | Notes |
|-----------|-----------|------|------|-------------|-------|
| ~~`woodhead.tech`~~ | decommissioned 2026-12-13 | -- | -- | -- | Consulting site: Pages project and apex/www DNS removed (mail records kept) |
| `class2026.woodhead.tech` | Cloudflare Pages | -- | None | `graduation-site.yml` | Proxies to `ender-graduation.pages.dev` |
| `minis.woodhead.tech` | GCP Cloud Run (`woodhead-mini-shelf`, us-west1) | -- | None (Google Sign-In allowlist for uploads) | -- | Mini Shelf miniature painting gallery. External: DNS-only CNAME to `ghs.googlehosted.com` (Cloud Run domain mapping), not routed through Traefik/Authentik. Health: `/api/health`. Ops notes in the `homelab-admin` skill (operations.md, "External Cloud Apps"); code in `~/Workspace/mini-shelf` |
| `docs.woodhead.tech` | 192.168.86.51 | 8081 | None | `static-sites.yml` | Homelab docs (Docusaurus) |
| `resume.woodhead.tech` | 192.168.86.51 | 8082 | None | `static-sites.yml` | Resume site (Hugo) |
| `lab.woodhead.tech` | 192.168.86.51 | 8083 | None | `static-sites.yml` | Homelab ops landing page |
| `homelab.woodhead.tech` | 192.168.86.51 | 8084 | None | `static-sites.yml` | Homelab portfolio site |
| `v2mom.woodhead.tech` | 192.168.86.51 | 8087 | SSO | `static-sites.yml` | V2MOM planning dashboard |
| ~~`skypups.woodhead.tech`~~ | decommissioned 2026-12-13 | -- | -- | `disabled/skypups.yml` | Route, DNS and AWS demo resources removed; demo site archived in `archive/skypups-demo-site/` |

## Decommissioned / Stale Routes Still Present in `dynamic/`

| Subdomain | Backend IP | Config File | Status |
|-----------|-----------|-------------|--------|
| `jellyfin.woodhead.tech` | 192.168.86.24:8096 | `media-stack.yml` | Jellyfin LXC 204 decommissioned |
| `scanner.woodhead.tech` | 192.168.86.32:3000 | `sdr.yml` | SDR scanner LXC 210 decommissioned/disabled |
| `pwnagotchi.woodhead.tech` | 192.168.86.38:8080 | `pwnagotchi.yml` (`lan-only@file`) | Pwnagotchi CT 216 stopped/decommissioned |
| `*.woodhead.tech` (catch-all) | 192.168.86.25:8083 | `errors.yml` | Points at old monitoring landing port (returns 502; Kanboard #260) |
| `*.woodhead.tech` (K8s) | 192.168.86.100 | `k8s-ingress.yml` | Commented out / inactive |

Removed routes (no longer in `dynamic/`): `alert.woodhead.tech` (`disabled/libby-alert.yml`, decommissioned 2026-12-10), `alertmind.woodhead.tech` (decommissioned 2026-12-11), `claw.woodhead.tech` (OpenClaw), `claude-os*.woodhead.tech`, `ollama.woodhead.tech`, `unifi.woodhead.tech`.

---

## Port Forwarding (Google Nest -> LAN)

| WAN Port | Destination | Protocol | Purpose |
|----------|------------|----------|---------|
| 80 | 192.168.86.20:80 | TCP | HTTP -> Traefik |
| 443 | 192.168.86.20:443 | TCP | HTTPS -> Traefik |
| 51820 | 192.168.86.39:51820 | UDP | WireGuard VPN (`wg0`) |
| 25 | 192.168.86.34:25 | TCP | SMTP inbound -> Mailcow |
| 465 | 192.168.86.34:465 | TCP | SMTPS -> Mailcow |
| 587 | 192.168.86.34:587 | TCP | SMTP Submission -> Mailcow |
| 993 | 192.168.86.34:993 | TCP | IMAPS -> Mailcow |
