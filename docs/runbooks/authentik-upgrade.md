# Authentik upgrade runbook

Authentik must be upgraded **through each release line in order**, to the latest patch of each line, and downgrades are not supported.
Done on 2026-12-12: 2024.12.3 -> 2026.11.0 (11 hops, about 1 hour of work plus one avoidable outage, see "What went wrong").

## Path used
2024.12.5 -> 2025.2.3 -> 2025.4.4 -> 2025.6.4 -> 2025.8.6 -> 2025.10.4 -> 2025.12.6 -> 2026.2.7 -> 2026.5.10 -> 2026.8.7 -> 2026.11.0
(2025.2.4 was the latest 2025.2 patch but is published **arm64-only**; 2025.2.3 is multi-arch. Check every tag, see below.)

## Procedure per hop (`scripts/authentik/upgrade-hop.sh <tag>`, run inside the authentik LXC)
1. `pg_dump -Fc` of the database to `/root/patch-backups/` (the script does this) and a full PBS backup of the LXC before the first hop.
2. `docker pull --platform linux/amd64` and **check `Architecture` is amd64 before editing the compose file**.
3. Set the tag on both `server` and `worker`, `docker compose up -d --remove-orphans`.
4. Wait for `http://127.0.0.1:9000/-/health/ready/` (200/204). The script gives up early if the server restart-loops.
5. Verify from OUTSIDE, not just from the host: `https://auth.woodhead.tech/if/flow/default-authentication-flow/` returns 200, and a protected app such as `https://hosts.woodhead.tech` returns a 302 to `https://auth.woodhead.tech/...`.
Run it detached (`nohup sh upgrade-hop.sh TAG > log &`) and poll the log: a dropped SSH session must not strand a hop.

## Compose changes this deployment needed (our compose is not the stock one: host networking, loopback-published postgres, docker.sock on the worker)
- **2025.10**: Redis is gone. Remove the `redis` service, both `depends_on: redis` entries and both `AUTHENTIK_REDIS__HOST` settings.
- **2025.12**: local storage moved to `/data`. Stop server and worker, `mkdir data && mv media data/media && chown -R 1000:1000 data`, mount `/opt/authentik/data:/data` (the server runs as uid 1000).
- **2026.5**: default listen address became `[::]`. We pin `AUTHENTIK_LISTEN__HTTP=0.0.0.0:9000` and `AUTHENTIK_LISTEN__HTTPS=0.0.0.0:9443` because Traefik connects over IPv4.
- **2026.8**: forwarded headers are only trusted from `AUTHENTIK_LISTEN__TRUSTED_PROXY_CIDRS`. We set `192.168.86.20/32,127.0.0.0/8,::1/128` (Traefik plus loopback for the embedded outpost). Confirm the redirect `Location` stays `https://`.
- **2026.11**: `AUTHENTIK_WEB__BASE_URL=https://auth.woodhead.tech` is required.

## Checks before starting
- Duplicate group names (the 2025.12 migration fails on them): `select name, count(*) from authentik_core_group group by name having count(*) > 1;`
- Database encoding is UTF8; only the default tenant exists (2026.11 removes multi-tenancy; a `template` schema is the stock one and is fine).
- Free disk: each server image is about 1.6 GB, so prune old images between hops (`docker image prune -af`).

## What went wrong (so it does not happen again)
- **2025.2.4 is arm64-only in the registry.** `docker manifest inspect` showed a single manifest instead of a multi-arch list, the host pulled the arm64 image and both containers crash-looped with `exec format error`. SSO was down for about 2.5 hours because the first runner's failure detection was broken and nobody was looking at the service. Recovery: restore the previous compose file and recreate (no migration had run, so the database was untouched).
  Always check `docker manifest inspect ghcr.io/goauthentik/server:<tag>` lists amd64 for every planned tag, and verify the pulled image's `Architecture` before changing the compose file.
- Do not trust a script's own success output: also curl the public login flow and a protected app.
- Every login session is invalidated across these upgrades (sessions moved to the database in 2025.4). The embedded outpost logs `record not found` at error level for old cookies; that is expected noise.

## Rollback
No downgrade is supported. If a hop fails after migrations ran: restore the `pg_dump -Fc` from `/root/patch-backups/authentik-before-<tag>.dump` into a clean database (`pg_restore`) together with the matching compose file `authentik-compose-before-<tag>.yml`, or restore the PBS backup of the LXC. If the server never started (as with the arm64 image), just restore the previous compose file.
