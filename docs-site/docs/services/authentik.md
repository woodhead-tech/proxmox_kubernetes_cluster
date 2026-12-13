---
sidebar_position: 8
title: Authentik SSO
---

# Authentik Identity Provider

LXC 207 (`pve1`) | `192.168.86.28` | Port `9000` | `auth.woodhead.tech` | Version **`2026.11.0`**

Domain-wide single sign-on via Traefik `forwardAuth` (`authentik@file`) and native OpenID Connect for Proxmox VE (default realm `authentik`).

## Architecture

- Docker Compose stack in `/opt/authentik/` (`postgres:16-alpine` + Authentik server + worker; Redis was removed in 2025.10, local data lives in `/opt/authentik/data:/data`)
- Declarative blueprints in `ansible/files/authentik/blueprints/` (including `proxmox.yaml` for Proxmox VE OIDC SSO)
- `security` service group (`always_on: true`, `required_by: [media, apps]`)

```
Client -> Traefik (.20) -> forwardAuth (authentik@file) -> Authentik (.28:9000)
                                                              |
                                                        Session cookie
                                                              |
Client -> Traefik (.20) -> forwardAuth (valid) -> Backend service
```

## Deploy & Upgrade

```bash
make authentik
```

Upgrades must step sequentially through each Authentik release line (and verify `linux/amd64` manifest support before pulling). See repo `docs/runbooks/authentik-upgrade.md` and `docs/runbooks/proxmox-authentik-sso.md`.

## Protected Services

All services with `authentik@file` in `ansible/files/traefik/dynamic/*.yml` require Authentik login (30+ routes):
- **Infra / Auth:** Proxmox (forwardAuth + OIDC), PBS, TrueNAS, Traefik dashboard, NetBox (`REMOTE_AUTH_ENABLED`), Vaultwarden `/admin`
- **Monitoring:** Grafana, Prometheus, Alertmanager, Host Board (`hosts.woodhead.tech`), Netmap
- **Media:** Prowlarr, Sonarr, Radarr, Bazarr, Seerr (`requests.woodhead.tech`), SABnzbd, qBittorrent, Whisparr, FlareSolverr, LazyLibrarian, Calibre-Web (`books.woodhead.tech`)
- **Apps:** Kanboard (`tasks`), Mealie (`recipes`), wger, Yarnl, Waaagh, Immich, draw.io, Hermes, V2MOM, Elegoo CC2

## Verify

```bash
curl -sI https://auth.woodhead.tech/if/flow/default-authentication-flow/
```
