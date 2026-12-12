# zotac decommission (monitoring side, 2026-12-11)

zotac (`192.168.86.147`) was a standalone Proxmox host (removed from the cluster 2026-06-10) that
ran Ollama for Hermes, the NUT UPS monitor and the Zigbee2MQTT LXC (214). It is decommissioned.

## Removed in this change (monitoring and watchdog)
- `nut-exporter-zotac` container from `ansible/files/monitoring/docker-compose.yml`
  (nothing scraped it; no Prometheus job existed)
- the zotac row, its five panels and the summary tile from the UPS Grafana dashboard
  (`ups-monitoring.json`); the remaining two summary tiles were widened to fill the row
- the zotac entry from the corosync RSS check (`watchdog/checks/check-corosync.sh`). It was never
  a cluster member, and with the host down the check reported a meaningless "OK 0MB RSS"
- `ZOTAC_IP` from the watchdog config template and example

## Deliberately NOT removed here
These touch Terraform state or the inventory, so they belong in their own reviewed change
(a stray `terraform apply` after deleting a `.tf` file plans a destroy):
- `ansible/inventory/hosts.yml` zotac host and `ansible/playbooks/setup-zigbee2mqtt.yml`
  (`hosts: zotac`), plus the `zigbee2mqtt` Makefile target
- `terraform/lxc-zigbee2mqtt.tf` (LXC 214) and the Hermes note in `terraform/lxc-hermes.tf`
- README, `docs/ROADMAP.md`, `docs/ARCHITECTURE.md`, `docs/runbooks/talos-k8s-cert-mismatch-recovery.md`
- the `zotac` mentions in the homelab MCP server's host list and health check (outside this repo)

Decide where Zigbee2MQTT lives now before removing it: Home Assistant depends on its MQTT broker.

## Live cleanup
`make monitoring` removes the exporter container (`--remove-orphans`); `make watchdog` drops the
corosync entry. Nothing on zotac itself was touched (it is down).
