---
sidebar_position: 1
title: Traefik
---

# Traefik Reverse Proxy

LXC 200 (`pve1`) | `192.168.86.20` | Ports 80, 443 | Version **`v3.8.2`**

Central reverse proxy and TLS terminator for all `*.woodhead.tech` services (`core` group, `always_on: true`).

## Architecture

- Runs as a native binary (`/usr/local/bin/traefik`) under a hardened systemd unit on a Debian 12 LXC
- Wildcard TLS (`*.woodhead.tech`) via Let's Encrypt DNS-01 challenge (Cloudflare API)
- Certificate stored in `/etc/traefik/acme.json` (0600)
- Dynamic routes in `ansible/files/traefik/dynamic/*.yml` -> `/etc/traefik/dynamic/` (hot-reloaded)
- `authentik@file` forwardAuth middleware (`maxResponseBodySize: 1 MiB`) and `lan-only@file` IP allowlist

## Deploy & Upgrade

```bash
make traefik   # requires scripts/ddns/cloudflare.env
```

For binary upgrades (SHA-256 + ELF verification and rollback), see repo `docs/runbooks/traefik-upgrade.md`.

## Verify

```bash
ssh -i ~/.ssh/id_ansible root@192.168.86.20 "traefik version && systemctl status traefik --no-pager"
curl -sI https://hosts.woodhead.tech   # expect 302 redirect to auth.woodhead.tech
```
