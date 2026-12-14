# Homarr Portal (`portal.woodhead.tech`)

Daily application portal and family launcher running Homarr v2 (`ghcr.io/homarr-labs/homarr`) on LXC **CT 236** (`192.168.86.67`, `tower1`, Ceph `vmdata` 8 GB, 1 GB RAM, 2 vCPU).

## Architecture
- **Container:** `/opt/homarr/docker-compose.yml` (`ansible/files/homarr/docker-compose.yml`), pinned to `v2.16.0` (`linux/amd64` digest). `/var/run/docker.sock` is intentionally not mounted.
- **Persistence:** `/opt/homarr/appdata` (SQLite DB + encrypted integration credentials). Covered by the nightly PBS `all guests` backup (`pbs-tc3`).
- **Secrets:** `/opt/homarr/.env` (mode `600`, never in git) and Vaultwarden Secure Note **`Homarr secrets (CT 236 /opt/homarr/.env)`** (`SECRET_ENCRYPTION_KEY`, `AUTH_OIDC_CLIENT_SECRET`). Keep `SECRET_ENCRYPTION_KEY` backed up — losing it prevents decrypting stored integration keys on restore.
- **Traefik route:** `ansible/files/traefik/dynamic/homarr.yml` deployed to `/etc/traefik/dynamic/homarr.yml` on CT 200 (`192.168.86.20`, `traefik:traefik`, `644`). Routes `https://portal.woodhead.tech` to `http://192.168.86.67:7575` without `authentik@file` forwardAuth because Homarr handles native OIDC.
- **Authentication:** Native Authentik OIDC via `ansible/files/authentik/blueprints/homarr.yaml` (`issuer: https://auth.woodhead.tech/application/o/homarr/`, `client_id: homarr`, redirect URI `https://portal.woodhead.tech/api/auth/callback/oidc`, `HOMARR_OIDC_CLIENT_SECRET` in `/opt/authentik/.env` on CT 207) plus local `credentials` break-glass (`AUTH_PROVIDERS=oidc,credentials`). Open to all Authentik users so Admins and family users can have separate boards mapped via Authentik groups (`AUTH_OIDC_GROUPS_ATTRIBUTE=groups`).

## First-Time Onboarding
1. Visit `https://portal.woodhead.tech` (redirects to `/init`).
2. Complete the onboarding wizard (create a local break-glass admin account or sign in via **Authentik**).
3. Under **Management > Users > Groups**, create Homarr groups matching your Authentik group names (e.g. `authentik Admins`) to assign board/admin permissions automatically on OIDC login.
4. Add integrations under **Management > Integrations** (SABnzbd `http://192.168.86.22:8080`, Sonarr `:8989`, Radarr `:7878`, Overseerr `:5055`, Plex `http://192.168.86.23:32400`, Home Assistant `http://192.168.86.41:8123`, Immich `http://192.168.86.55:2283`, Proxmox `https://192.168.86.130:8006`).

## Health Checks & Ops
```bash
# Container status on CT 236
ssh -i ~/.ssh/id_ansible root@192.168.86.67 'docker compose -f /opt/homarr/docker-compose.yml ps'

# External route & OIDC provider check
curl -sI https://portal.woodhead.tech/ | head -5
curl -s https://portal.woodhead.tech/api/auth/providers
```

## Rollback / Removal
1. Delete `/etc/traefik/dynamic/homarr.yml` on CT 200 (`192.168.86.20`).
2. Delete `/opt/authentik/blueprints/homarr.yaml` on CT 207 and remove the `Homarr Portal` application/provider in Authentik UI.
3. Stop/destroy CT 236 on `tower1` (`pct stop 236 && pct destroy 236`).
