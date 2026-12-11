---
sidebar_position: 13
title: Libby Alert
---

# Libby Alert

:::caution Decommissioned 2026-12-10
LXC 209 was destroyed on 2026-12-10. The code is kept for redeploy. Final backup: PBS `pbs-tc3:backup/ct/209/2026-12-11T00:21:01Z` (restore with `pct restore`, which brings back the Twilio/Discord env file).

To redeploy from code instead:
1. Rename `terraform/lxc-libby-alert.tf.disabled` to `lxc-libby-alert.tf` and re-add `-target=proxmox_virtual_environment_container.libby_alert` to the two Makefile target lists.
2. Uncomment `libby-alert` in `ansible/inventory/hosts.yml` (host and `libby_alert` group) and `ansible/vars/service_groups.yml` (`home` group).
3. Move `ansible/files/traefik/disabled/libby-alert.yml` back to `ansible/files/traefik/dynamic/` and run `make traefik`.
4. Run `make libby-alert` (needs Twilio and/or Discord credentials).
5. Uncomment the Libby probes in `ansible/files/monitoring/prometheus/prometheus.yml` (node-exporter, `:8080/health`, `alert.woodhead.tech/health`, ICMP) and run `make monitoring`.
:::

LXC 209 | `192.168.86.27` | Port 8080 | [alert.woodhead.tech](https://alert.woodhead.tech)

Life alert QR-code website. A static page with a prominent QR code that, when scanned, triggers SMS and Discord alerts to notify family members of an emergency.

## Architecture

- Static HTML/CSS site served by Nginx on port 80
- QR code links to a trigger endpoint that fires alerts via Twilio SMS and/or Discord webhook
- Alert cooldown prevents duplicate notifications within a configurable window

```
QR Code (physical card / printed page)
    |  Scan
    v
alert.woodhead.tech (Traefik -> LXC 209)
    |
    +---> Twilio SMS -> Alert phones
    +---> Discord webhook -> Channel notification
```

## Deploy

```bash
# Provision the LXC
make apply-lxc

# Deploy with both Twilio and Discord alerts
make libby-alert \
  TWILIO_SID=ACxxx \
  TWILIO_TOKEN=xxx \
  TWILIO_FROM=+1xxxxxxxxxx \
  ALERT_PHONES=+1xxxxxxxxxx,+1xxxxxxxxxx \
  DISCORD_WEBHOOK=https://discord.com/api/webhooks/...

# Deploy with Discord only
make libby-alert DISCORD_WEBHOOK=https://discord.com/api/webhooks/...

# Optional: set cooldown in minutes (default: 5)
make libby-alert ... COOLDOWN=10
```

## Verify

```bash
# Check site is reachable
curl -s https://alert.woodhead.tech | grep -c "QR"

# Check Nginx
ssh root@192.168.86.27 'systemctl status nginx'
```

## Troubleshooting

- **SMS not sending**: Verify Twilio credentials in `/opt/libby-alert/.env` and confirm the Twilio account has a verified number.
- **Discord alert not firing**: Check the webhook URL; Discord webhooks expire if unused.
- **Cooldown too aggressive**: Adjust `ALERT_COOLDOWN_MINUTES` in the `.env` file and restart the service.
