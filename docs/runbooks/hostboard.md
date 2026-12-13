# Homelab Ops Board (Host Board)

At-a-glance operations dashboard for the homelab: https://hosts.woodhead.tech (behind Authentik). Add `?wall=1` for a large-type wall display.

## What it shows
- **Top bar:** Combined severity chips across subsystems, services, and instances; clickable firing alert tags (the always-firing `Watchdog` heartbeat is hidden); view tabs (`All`, `Subsystems`, `Services`, `Instances`); quick links to Grafana, Proxmox, and Wall mode (`?wall=1`); search filter, `Problems only`, and `Pause`.
- **Cluster & Subsystems (8 cards, 4×2 grid, worst first, click for detail drawer):**
  - **Ceph Storage:** `ceph_health_status`, PGs active+clean, OSDs up+in, 15m avg OSD commit latency (`avg_over_time(ceph_osd_commit_latency_ms[15m])`, warn 50ms / crit 100ms), capacity used %.
  - **Kubernetes (Talos):** `kube-state-metrics` (`192.168.86.101:30080`) + K8s API TLS probe (`192.168.86.100:6443`): nodes Ready/NotReady, running/pending/failed pods (excluding `Succeeded` CronJobs from not-ready checks), 1h container restarts (warn >=5 / crit >=15), unavailable Deployments/DaemonSets, and K8s/Talos versions. Click for per-node and degraded workload breakdown.
  - **TrueNAS (NAS):** VM `qemu/300` status/CPU/RAM/network/uptime (`proxmox-pve`), `tank/media` ZFS pool capacity & NFSv4 mount health (`node_filesystem_*` on `192.168.86.40:*`, warn >=80% / crit >=90%), NFSv4 ops/s, and HTTPS UI probe (`https://192.168.86.40:443`).
  - **Offsite Backups:** Rebuild Kit (`offsite_kit_*`), PBS Push (`offsite_pbs_*`), and Immich Photos (`offsite_photos_*`) freshness and failed counts. Initial cloud seeds track `last_progress_timestamp` and file progress % when `last_success_timestamp == 0`.
  - **TLS Certificates:** Traefik public wildcard (`traefik_tls_certs_not_after`, warn <14d / crit <3d) and `blackbox-tls-cert` backend certs (warn <7d / crit <1d), matching `alerts.yml`. Click the card for per-cert days remaining.
  - **Network & WiFi:** Nest Wifi router WAN status, points up, 10m LAN loop reflected frames (`increase(nest_lan_reflected_frames_total[10m]) > 5`), and internal DNS (`.35`) probe.
  - **UPS Power:** `ups-thinkcentre3` status (`OL`/`OB`/`LB`), battery charge, load, and input voltage (tower1 UPS has no NUT exporter).
  - **Scrapes & Alerts:** Prometheus `up` target ratio (`88/88`) and active firing alert counts; click to inspect alert summaries and any down targets.
- **Services & Probes (`blackbox-http|https|https-auth|https-insecure|https-keystone|dns`):** Sorted failures-first with response latency. Public `*.woodhead.tech` tiles link directly to the service; internal/DNS tiles open a 6h availability and latency drawer. In `?wall=1` mode, if any probe is failing/degraded, healthy probes collapse so failures stay prominent.
- **Running Instances (Hypervisors, Containers (LXC), Virtual machines):** One card per host, worst first (`critical`, `warning`, `no data`, `ok`, `off`): CPU, RAM, swap, network, and on hypervisors also load, hottest temperature, thin-pool data and metadata, and root disk. Sparklines cover the last hour; click a card for 6-hour charts. Cards for guests without node-exporter say "CPU and RAM from Proxmox only".

## Where each number comes from (and what not to trust)
- **Guest CPU**: Proxmox (pve-exporter). node-exporter inside an LXC reports a virtualized `/proc/stat` and was wrong for 12 of 13 containers.
- **Load**: hypervisors only. Inside an LXC `node_load1` is the node's load average, so every container on a node shows the same value.
- **Hypervisor CPU, RAM, swap, temperature, thin pool**: node-exporter on the host (`make hypervisor-exporter`); thin-pool metadata via the textfile collector.
- **Container RAM and swap**: node-exporter (lxcfs gives per-container values); falls back to Proxmox when a guest has no node-exporter.
- Guests on nodes outside the cluster (stale inventory such as the decommissioned zotac) are hidden.

Thresholds (warn / critical) live in `hostboard.logic.js`: CPU 80/95, RAM 85/95, swap 50/80, load per core 1/2, temperature 70/85, disk 80/92,
thin pool 80/90, thin metadata 70/85, Ceph 15m commit latency 50/100 ms, Ceph capacity 75/85%, TrueNAS ZFS pool 80/90%, UPS load 70/85%. A stopped guest that is set to start on boot is critical; one that is not is "off".

## How it is served
`hostboard` container on the monitoring LXC (`192.168.86.25:8090`, nginx 1.28 pinned by digest, read-only filesystem). Only four files are in the web
root (`index.html`, `style.css`, `hostboard.logic.js`, `hostboard.app.js`). nginx proxies **GET only** to Prometheus `query`, `query_range` and `alerts`; everything else under `/prom/` is 404 and writes are 403, so the page (and anyone who reaches it) cannot call Prometheus admin or lifecycle APIs. Strict CSP: no inline script or style, same-origin only.

## Deploying and changing it
- Container and files: `make monitoring` (needs `BW_SESSION`). It recreates the whole monitoring stack, so expect a minute of probe and scrape blips.
- Traefik route: `ansible/files/traefik/dynamic/hostboard.yml` must exist in `/etc/traefik/dynamic/` on the Traefik LXC (`.20`, owner `traefik:traefik`, mode 644).
  Traefik watches the directory. `make traefik` does it but needs `scripts/ddns/cloudflare.env` locally; copying the single file also works.
- Static-only change (HTML/CSS/JS): `scp` the four files to `/opt/monitoring/hostboard/html/` on `.25`, then compare `md5sum` with the repo. No restart needed.
- Tests: `cd ansible/files/monitoring/hostboard && node --test test/logic.test.js` (23 tests).
- Render check without a browser session: `chromium --headless=new --no-sandbox --virtual-time-budget=12000 --screenshot=out.png http://192.168.86.25:8090/`.

## Troubleshooting
- Banner "Cannot reach Prometheus": the page keeps the last good data and says when it was fetched. Check `docker compose ps prometheus` on `.25`.
- Everything greyed or "no data": the `proxmox-pve` scrape is probably down (pve-exporter times out when the Proxmox API is slow, mainly right after a restart).
- A host missing: it is not in `pve_guest_info`/`pve_node_info`, or its node is not one of the four cluster nodes.
- 502 at `hosts.woodhead.tech`: the route file is missing on the Traefik LXC (unknown hosts fall through to the catch-all, which returns 502, not 404).
