# Host Board

At-a-glance status of every host we have metrics for: https://hosts.woodhead.tech (behind Authentik). Add `?wall=1` for a large-type wall display.

## What it shows
One card per host, worst first (critical, warning, no data, ok, off), grouped into hypervisors, containers and VMs:
CPU, RAM, swap, network, and on the hypervisors also load, hottest temperature, thin-pool data and metadata, and root disk.
Sparklines cover the last hour; click a card for 6-hour charts. The header counts hosts by state and lists firing alerts
(the always-firing `Watchdog` heartbeat is hidden). Cards for guests without node-exporter say "CPU and RAM from Proxmox only".

## Where each number comes from (and what not to trust)
- **Guest CPU**: Proxmox (pve-exporter). node-exporter inside an LXC reports a virtualized `/proc/stat` and was wrong for 12 of 13 containers.
- **Load**: hypervisors only. Inside an LXC `node_load1` is the node's load average, so every container on a node shows the same value.
- **Hypervisor CPU, RAM, swap, temperature, thin pool**: node-exporter on the host (`make hypervisor-exporter`); thin-pool metadata via the textfile collector.
- **Container RAM and swap**: node-exporter (lxcfs gives per-container values); falls back to Proxmox when a guest has no node-exporter.
- Guests on nodes outside the cluster (stale inventory such as the decommissioned zotac) are hidden.

Thresholds (warn / critical) live in `hostboard.logic.js`: CPU 80/95, RAM 85/95, swap 50/80, load per core 1/2, temperature 70/85, disk 80/92,
thin pool 80/90, thin metadata 70/85. A stopped guest that is set to start on boot is critical; one that is not is "off".

## How it is served
`hostboard` container on the monitoring LXC (`192.168.86.25:8090`, nginx 1.28 pinned by digest, read-only filesystem). Only four files are in the web
root. nginx proxies **GET only** to Prometheus `query`, `query_range` and `alerts`; everything else under `/prom/` is 404 and writes are 403, so the page
(and anyone who reaches it) cannot call Prometheus admin or lifecycle APIs. Strict CSP: no inline script or style, same-origin only.

## Deploying and changing it
- Container and files: `make monitoring` (needs `BW_SESSION`). It recreates the whole monitoring stack, so expect a minute of probe and scrape blips.
- Traefik route: `ansible/files/traefik/dynamic/hostboard.yml` must exist in `/etc/traefik/dynamic/` on the Traefik LXC (`.20`, owner `traefik:traefik`, mode 644).
  Traefik watches the directory. `make traefik` does it but needs `scripts/ddns/cloudflare.env` locally; copying the single file also works.
- Static-only change (HTML/CSS/JS): `scp` the four files to `/opt/monitoring/hostboard/html/` on `.25`, then compare `md5sum` with the repo. No restart needed.
- Tests: `cd ansible/files/monitoring/hostboard && node --test test/logic.test.js`. A mutation check that breaks the logic and expects a failing test was used
  during development; run any such check only against a passing baseline, or every mutant "fails".
- Render check without a browser session: `chromium --headless=new --no-sandbox --virtual-time-budget=25000 --screenshot=out.png http://192.168.86.25:8090/`.

## Troubleshooting
- Banner "Cannot reach Prometheus": the page keeps the last good data and says when it was fetched. Check `docker compose ps prometheus` on `.25`.
- Everything greyed or "no data": the `proxmox-pve` scrape is probably down (pve-exporter times out when the Proxmox API is slow, mainly right after a restart).
- A host missing: it is not in `pve_guest_info`/`pve_node_info`, or its node is not one of the four cluster nodes.
- 502 at `hosts.woodhead.tech`: the route file is missing on the Traefik LXC (unknown hosts fall through to the catch-all, which returns 502, not 404).
