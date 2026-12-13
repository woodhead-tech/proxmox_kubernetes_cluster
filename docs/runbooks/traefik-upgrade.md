# Traefik upgrade runbook

Done 2026-12-12: v3.2.0 -> v3.8.2 on the Traefik LXC (CT 200, `192.168.86.20`), file provider only, binary at `/usr/local/bin/traefik` run by a hardened systemd unit.
`make traefik` needs a local `scripts/ddns/cloudflare.env` that does not exist on the admin machine, so the binary was swapped by hand and `traefik_version` in
`ansible/playbooks/setup-traefik.yml` was bumped to match.

## Procedure
1. Read the migration guide for every minor you jump (https://doc.traefik.io/traefik/migrate/v3/) and compare it with what we use: ACME Cloudflare DNS challenge, forwardAuth (authentik), `ipAllowList`, `errors`, `replacePath`, `serversTransport insecureSkipVerify`, old-style `HostRegexp`.
2. Back up `/etc/traefik` and the current binary (`cp -a /usr/local/bin/traefik /root/traefik-<old>.bin`).
3. Download `traefik_<ver>_linux_amd64.tar.gz` and `traefik_<ver>_checksums.txt` from the GitHub release **on the container**, verify the SHA-256, extract and run `./traefik version` (also check the ELF machine type matches the live binary: `od -An -tx1 -j18 -N2` should print `3e00`).
4. Stop, install with `setcap cap_net_bind_service=ep`, start, then check a protected route (302 to authentik) and Vaultwarden (200) through the live listener. Script it with an automatic rollback to the saved binary; run it detached inside the container and poll its log.
5. Verify every hostname in `dynamic/*.yml`, the certificate (Let's Encrypt, TLS 1.3) and the http -> https redirect. Real error lines are only the listener-closed messages from the old process.

## Result and findings
- Downtime: a few seconds. All 46 live routes answered as before; the 7 that did not are stale routes to decommissioned services (ender3, ender5, jellyfin, pwnagotchi, skypups) plus `step-ca` returning 404 at `/` and `home` (see below).
- **`home.woodhead.tech` (Home Assistant) returns 400 with the old 3.2.0 binary as well**, so it is not from this upgrade. HA is supposed to trust Traefik (`trusted_proxies` for 192.168.86.20, see `setup-homeassistant.yml`); that setting has apparently been lost or is not taking effect. Direct requests carrying `X-Forwarded-For` from an untrusted peer also get 400. Tracked separately.
- New warnings in 3.8 and what we did: `forwardAuth maxResponseBodySize` unlimited -> set to 1 MiB in `dynamic/authentik.yml` (hot-reloaded, verified). Left as is, harmless: `aliasHeadersStrategy` not configured, post-quantum TLS advice for the default TLS options and for the insecureSkipVerify servers transports, the access log path `/var/log/traefik` that never existed under `ProtectSystem=strict`.
- The `HostRegexp(`{subdomain:[a-z0-9-]+}...`)` rule in `authentik.yml` (v2 syntax) is deprecated and is removed in the next major; it logs a warning but behaves as before.

## Rollback
`cp -a /root/traefik-3.2.0.bin /usr/local/bin/traefik && setcap cap_net_bind_service=ep /usr/local/bin/traefik && systemctl restart traefik`. If you also applied `maxResponseBodySize`, remove that line first: 3.2.0 does not know the option.
