# Docker image inventory (2026-12-12)

What each Docker host was running when the service patching run started. Repo-defined stacks are now pinned by digest (see the compose files);
the rest are listed here as the baseline to roll back to. No secrets in this file.

| Host | Image as run | Version label | Digest (running content) |
|------|--------------|---------------|--------------------------|
| kanboard | `kanboard/kanboard:latest` | - | sha256:871435323da4… |
| authentik | `ghcr.io/goauthentik/server:2024.12.3` | refs/tags/version/2024.12.3 | sha256:7464a70c0d84… |
| authentik | `postgres:16-alpine` | - | sha256:0cefaabd882e… |
| authentik | `redis:alpine` | - | sha256:47b082957377… |
| vaultwarden | `vaultwarden/server:latest` | 1.37.4 | sha256:efb3cde96201… |
| step-ca | `smallstep/step-ca:latest` | - | sha256:a2b17872915c… |
| wger | `journeyapps/powersync-service:latest` | 1.24.0 | sha256:0fc9f65e693c… |
| wger | `nginx:stable` | - | sha256:46ccc48fbb1f… |
| wger | `postgres:15-alpine` | - | sha256:fe0737ba566a… |
| wger | `redis` | - | sha256:691577adaf11… |
| wger | `wger/server:latest` | latest | sha256:f0460f3e7e2a… |
| mealie | `ghcr.io/mealie-recipes/mealie:latest` | v3.23.1 | sha256:5fc5cebedddb… |
| yarnl | `postgres:16-alpine` | - | sha256:cf78e76683b9… |
| yarnl | `titandrive/yarnl:latest` | - | sha256:188171d66e5a… |
| arr-stack | `ghcr.io/flaresolverr/flaresolverr:latest` | v3.5.2 | sha256:c80ae007ce2c… |
| arr-stack | `ghcr.io/hotio/whisparr:latest` | 2.2.0-release.231 | sha256:6a56c01ac277… |
| arr-stack | `lscr.io/linuxserver/bazarr:latest` | v1.6.2-ls369 | sha256:946dc8c5bb53… |
| arr-stack | `lscr.io/linuxserver/calibre-web:latest` | 0.6.27-ls407 | sha256:470b4ed9a7d6… |
| arr-stack | `lscr.io/linuxserver/lazylibrarian:latest` | b6c55d01-ls382 | sha256:09690964959a… |
| arr-stack | `lscr.io/linuxserver/prowlarr:latest` | 2.7.0.5723-ls166 | sha256:04be30163fba… |
| arr-stack | `lscr.io/linuxserver/qbittorrent:latest` | 5.3.0_v2.1.2-ls485 | sha256:75ecbb1c89ab… |
| arr-stack | `lscr.io/linuxserver/radarr:latest` | 6.4.4.10685-ls324 | sha256:084b3b2ab1d0… |
| arr-stack | `lscr.io/linuxserver/sabnzbd:latest` | 5.1.3-ls278 | sha256:3ac1c9ea03ba… |
| arr-stack | `lscr.io/linuxserver/sonarr:latest` | 4.0.20.3014-ls1 | sha256:48e36b608b46… |
| arr-stack | `qmcgaw/gluetun:latest` | latest | sha256:c2ee4191762f… |
| arr-stack | `seerr/seerr:latest` | v3.5.1 | sha256:d8fab675b55a… |
| drawio | `3fbc301ab4cb` | 24.04 | (none: local build … |

## Not defined in this repo (drift)

mealie (CT 232), wger (CT 231) and yarnl (CT 233) run from compose files that exist only on their hosts, so they cannot be pinned or reviewed here.
Track bringing them into `ansible/files/` + a setup playbook as backlog work; until then update them by hand on the host.

## Locally built images (rebuild from source, not pulled)

static-sites (consulting, docs, help, homelab, landing, resume, v2mom), waaagh-web, booth, nest-exporter, netmap, twilio-relay.

drawio runs an image whose tag was since moved (no repo digest, version label 24.04); pin it when it is next bumped.
