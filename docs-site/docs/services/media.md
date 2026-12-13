---
sidebar_position: 4
title: Plex
---

# Plex Media Server

LXC 203 (`tower1`) | `192.168.86.23` | Port `32400` | [plex.woodhead.tech](https://plex.woodhead.tech)

:::note Jellyfin Retired
Jellyfin (LXC 204, `192.168.86.24`) was decommissioned. Plex is the sole active media server.
:::

## Deploy & Upgrade

```bash
make plex           # Initial setup / config
make upgrade-plex   # Upgrade Plex to latest version (checks plex.tv API)
```

## iGPU Passthrough & NFS Media

- Mounts `/dev/dri` from `tower1` for Intel Quick Sync hardware transcoding.
- Bind-mounts TrueNAS NFSv4.2 `/mnt/truenas-media` -> `/media` (`/media/movies`, `/media/tv`, `/media/music`).
- Follow the TrueNAS NFS hands-off rule: do not stop/reboot LXC 203 or unmount `/mnt/truenas-media` before TrueNAS maintenance.
