# Alert runbook

Every alert in `ansible/files/monitoring/prometheus/rules/alerts.yml` carries a
`runbook_url` pointing at the section here named after its rule group. Each section says
what the alert means and the first things to check, not a full procedure.

Useful URLs: Prometheus `http://192.168.86.25:9090`, Alertmanager `http://192.168.86.25:9093`,
Grafana `https://grafana.woodhead.tech`. The monitoring stack runs on LXC 205 (`192.168.86.25`),
compose project in `/opt/monitoring`.

Hosts: pve1 `.29`, pve2 `.30`, pve3 `.31`, tower1 `.130`; Traefik `.20`; K8s API VIP `.100`.

## service_health
An HTTP or ICMP probe from blackbox-exporter failed. Work down the layers and show evidence
at each before moving on (see CLAUDE.md "debugging reachability"):
1. DNS: does the client resolve through `192.168.86.35` (dnsmasq)?
2. Traefik router matches the host (`ansible/files/traefik/dynamic/*.yml`).
3. Authentik forward-auth, if the route uses it.
4. Backend: `docker compose ps` / `docker logs` on the service LXC.

Past causes worth ruling out first: the router not forwarding DNS (`router-dns-not-forwarding-to-adguard.md`),
stale ARP for Traefik breaking SSO (`stale-arp-traefik-sso-outage.md`), and LXCs exiting after a power
loss (`cold-boot-nfs-race-lxcs-exit-after-power-loss.md`).

`Keystone*` alerts mean the landing site on static-sites (`192.168.86.51:8083`) or Traefik's
route to it is down. `HostUnreachable` is ICMP only: check the host or LXC is running in Proxmox.

## host_resources
node-exporter based. On the host: `top`, `df -h`, `du -xh / | sort -h | tail`. Disk alerts on LXCs
are usually Docker images/logs: `docker system df`, `journalctl --vacuum-size=200M`. See also
`HostDiskFillingUp` under [storage](#storage), which fires earlier on a fast leak.

## container_health
cAdvisor only sees containers on the monitoring LXC. `docker compose -f /opt/monitoring/docker-compose.yml ps`
and `docker logs <name>`. A restart loop is usually a bad config file or a missing env file.

## traefik
- `TraefikHighErrorRate`: find the service. In Prometheus:
  `sum by (service, code) (rate(traefik_service_requests_total{code=~"5.."}[10m]))`.
  `error-pages@file` (unknown hostnames) is excluded from the alert on purpose.
- `TlsCertExpiringSoon`: Traefik's store can hold a superseded cert beside the renewed one; the
  alert already judges each name by its newest cert. If it still fires, check the cert actually
  served: `echo | openssl s_client -connect 192.168.86.20:443 -servername grafana.woodhead.tech | openssl x509 -noout -enddate`,
  then Traefik's ACME logs and the Cloudflare API token (`make traefik`).

## tls_certs
Infra certs probed by blackbox (currently the K8s API). `make certs-check` shows what is expiring.
Talos/K8s cert recovery: `docs/runbooks/talos-k8s-cert-mismatch-recovery.md` and `talos-k8s-cluster-recovery.md`.

## nest_wifi
Nest Wifi exporter on the monitoring LXC. `LanLoopReflection` means an L2 loop on the LAN (Nest
MoCA backhaul plus mesh through the Dell switch), tracked in Kanboard #262; corosync can flap when
it spikes (`docs/runbooks/corosync-knet-loopback-spin-quorum-loss.md`; also `pvecm status` on each node). Other alerts: check power and the router/point IPs.

## home_assistant
VM 301 on Proxmox. `ssh root@pve1 'qm status 301'`, start with `qm start 301`. If the web UI is down
but the VM is up, check the disk is not zeroed before restarting anything.

## kubernetes
`KubeAPIDown`: the API VIP `192.168.86.100:6443` is not accepting TLS. Check `talos-cp-0` is running in
Proxmox, then `make health`. The `kube_*` alerts were removed because kube-state-metrics is not deployed;
re-add them with it.

## ups
NUT server on thinkcentre3 (`192.168.86.31:3493`). `OnBattery` means mains power is out or the UPS
is faulting. Check the UPS dashboard in Grafana and expect shutdown ordering to matter at low runtime.

## prometheus
- `PrometheusTargetDown`: Targets page in the Prometheus UI shows the scrape error. `proxmox-pve`
  targets blip after any pve-exporter restart because the Proxmox API is intermittently slow; see
  `PveApiSlow`.
- `AlertmanagerDown`: Prometheus cannot scrape Alertmanager, so notifications may not be delivered.
  `docker compose ps alertmanager` on the monitoring LXC.

## ceph
`ceph health detail` on any node, then `ceph osd tree`. An OSD that is down: `systemctl status ceph-osd@<id>`
on its host. `CephMetricsMissing` means the active mgr moved or its prometheus module is off; both mgr
hosts are scraped. The watchdog (`make watchdog`) also restarts OSDs with long-stuck slow ops.

`CephOsdLatencyHigh` / the BlueStore slow-op warning: osd.0 is a consumer QLC SSD (Samsung 860 QVO 1TB,
thinkcentre1 `/dev/sda`) that stalls under Ceph's sync writes. As of 2026-12-11 SMART is clean (0 reallocated,
0 uncorrectable, no kernel I/O errors) and typical latency matches the other OSDs, so the standing
`BLUESTORE_SLOW_OP_ALERT` is a performance trait, not a failing disk. `smartctl -a /dev/sda`, `journalctl -k | grep sda`,
and `ceph osd perf` tell you if that changes. Replace it with a power-loss-protected SSD if latency episodes become frequent.

Ceph config that is NOT in git (it lives in the monitors' config database). The cluster-wide
`bluestore_slow_ops_warn_threshold` is overridden to 10 (default is lower). On 2026-12-12 osd.0 got its own override
of **600** per 24h: it averages ~172 slow commits/day in bursts (since its restart on Dec 5), against 6-7/day for
osd.1 and osd.2, which stay at 10 so they remain sensitive. Set with
`ceph config set osd.0 bluestore_slow_ops_warn_threshold 600`; undo with
`ceph config rm osd.0 bluestore_slow_ops_warn_threshold`. Check the rate with
`ceph daemon osd.0 perf dump | grep slow_committed_kv_count` on thinkcentre1 (cumulative since the OSD started).
If `HEALTH_WARN` returns with this in place, osd.0 is slow well beyond its own baseline: investigate, don't raise it again.

## storage
- `PveStorageHigh` / `PveStorageCritical`: `pvesm status` on the node. `local-lvm` is the LVM thin
  pool: a full pool goes read-only and takes every guest disk with it. Do not wait for 100%. See
  `docs/runbooks/lvm-thin-pool-exhaustion.md` and `plex-null-preferences-after-thin-pool-ro.md`.
  Thin-pool metadata % is not yet exported; check `lvs -a` on the node.
- `CephCapacityHigh` / `CephCapacityCritical`: `ceph df`. The nearfull ratio is 85%.
- `HostDiskFillingUp`: find the growth, usually logs or a container: `du -xh / | sort -h | tail`.
- `PveApiSlow`: the Proxmox API on that node is slow (exporter timeout is 5s). On the node:
  `systemctl status pveproxy pvestatd`, load, and whether the storage layer is stalling.

## meta
`Watchdog` is supposed to be firing at all times; it is the dead-man's switch. It is routed to an
external heartbeat check. If that check reports it missing, the monitoring stack is not delivering
alerts: check LXC 205 is up, then `docker compose ps` for prometheus and alertmanager, then
`curl localhost:9093/-/healthy`. It is intentionally invisible in Discord.
