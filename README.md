# Proxmox Kubernetes Cluster

Homelab infrastructure-as-code for [woodhead.tech](https://woodhead.tech) — a 4-node Proxmox VE cluster with shared Ceph storage, a Talos Linux Kubernetes cluster, LXC application stacks, Traefik ingress, Authentik SSO, and Prometheus/Grafana observability.

## Architecture

```
Ziply Fiber ONT
    |
[Google Nest WiFi Pro] (192.168.86.1) -- NAT, DHCP, DNS, WiFi
    |
    192.168.86.0/24 (flat LAN via Dell X1026 switch)
    |
    +-- Proxmox VE 9.3.1 Cluster (4 nodes, Corosync 3.2.0, Ceph Squid 19.2.7)
    |       pve1/thinkcentre1 (.29) | pve2/thinkcentre2 (.30) | pve3/thinkcentre3 (.31) | tower1 (.130)
    |
    +-- Traefik v3.8.2 LXC 200 (192.168.86.20)  <-- ports 80/443 forwarded here
    |       |
    |       +-- Authentik 2026.11.0 LXC 207 (.28) -- SSO forwardAuth + Proxmox OIDC
    |       +-- ARR Stack LXC 202 (.22) -- Sonarr, Radarr, Prowlarr, Bazarr, Seerr, SABnzbd, qBittorrent, Whisparr, Calibre-Web (+ Gluetun VPN)
    |       +-- Plex LXC 203 (.23) -- Plex Media Server (iGPU passthrough)
    |       +-- Monitoring LXC 205 (.25) -- Prometheus v3.17, Grafana 13.4, Alertmanager, Host Board (:8090), watchdog, booth, netmap
    |       +-- Kanboard LXC 211 (.33) -- Project management (tasks.woodhead.tech)
    |       +-- Mailserver LXC 212 (.34) -- Mailcow email server (SMTP/IMAP port-forwarded)
    |       +-- DNS LXC 221 (.35) -- dnsmasq split-horizon DNS
    |       +-- Step-CA LXC 222 (.36) -- Internal SSH certificate authority
    |       +-- Vaultwarden LXC 226 (.43) -- Password manager (TLS :443)
    |       +-- PBS LXC 223 (.49) -- Proxmox Backup Server 3.4.9-2 (pbs-tc3)
    |       +-- Static Sites LXC 228 (.51) -- docs, resume, lab, homelab, consulting, help, v2mom
    |       +-- Hermes LXC 224 (.52) -- Hermes AI agent/dashboard
    |       +-- draw.io LXC 229 (.53) -- Self-hosted diagram editor
    |       +-- Immich LXC 230 (.55) -- Photo/video library
    |       +-- wger LXC 231 (.58) -- Workout tracker
    |       +-- PXE LXC 213 (.59) -- Proxy-DHCP + TFTP + HTTP netboot
    |       +-- Mealie LXC 232 (.61) -- Recipe manager (recipes.woodhead.tech)
    |       +-- Yarnl LXC 233 (.62) -- Crochet tracker
    |       +-- Waaagh LXC 234 (.63) -- 40k army tracker
    |       +-- Photos LXC 218 (.65) -- Graduation photos upload app
    |       +-- NetBox LXC 235 (.66) -- NetBox 4.7 DCIM/IPAM
    |
    +-- WireGuard LXC 208 (192.168.86.39) -- VPN tunnel (UDP 51820 wg0 + ShopStack wg1)
    +-- TrueNAS Scale 24.10.2.4 VM 300 (192.168.86.40, tower1) -- ZFS + NFS media storage
    +-- Home Assistant OS VM 301 (192.168.86.41, pve1) -- Smart home automation
    +-- Talos K8s Cluster (v1.12.12 / K8s v1.35.12) -- VIP .100 | CP .101 (tower1) | Workers .111 (pve2), .112 (pve3)
    |
    +-- Standalone Devices (not Proxmox-managed)
            +-- Elegoo Centauri Carbon 2 (.54, cc2.woodhead.tech) -- 3D printer
            +-- Piboard Pi 3B (.131) -- Waveshare 5" monitoring kiosk
            +-- Klipper Ender 5 Pro (.136) & Ender 3 (.138) -- MainsailOS 3D printers
```

- **Proxmox VE 9.3.1** — 4-node cluster (`pve1–3`, `tower1`) with Ceph Squid 19.2.7 (`vmdata`) and PBS (`pbs-tc3`)
- **Talos Linux v1.12.12 / Kubernetes v1.35.12** — immutable, API-driven K8s (1 control plane + 2 workers, MetalLB `.150–.199`)
- **Terraform** (`bpg/proxmox ~> 0.66.0`) — provisions VMs and LXC containers
- **Ansible** — configures Proxmox hosts, Traefik, service stacks, patching, and SSH hardening
- **Traefik v3.8.2 + Authentik 2026.11.0** — wildcard TLS via Cloudflare DNS-01 + domain-wide SSO forwardAuth & Proxmox OIDC
- **Cloudflare** — authoritative DNS for `woodhead.tech` with DDNS updater + healthchecks.io dead-man's switches

## Prerequisites

- Proxmox VE 9.x cluster with Ceph storage
- Cloudflare account with `woodhead.tech` DNS
- Proxmox API token (`Datacenter > Permissions > API Tokens`)
- Local tools: `terraform >= 1.5`, `talosctl`, `kubectl`, `ansible`, `bw` (Bitwarden CLI for Vaultwarden secrets)

## Quick Start

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for full architecture, [docs/DOMAIN-MAP.md](docs/DOMAIN-MAP.md) for all routes, [docs/INFRA_MAP.md](docs/INFRA_MAP.md) for cross-service dependencies, and [docs/RUNBOOK.md](docs/RUNBOOK.md) for the step-by-step deployment guide.

```bash
# 1. Configure
cp terraform/terraform.tfvars.example terraform/terraform.tfvars
vim terraform/terraform.tfvars
vim ansible/inventory/hosts.yml

# 2. Proxmox base setup + DDNS
make setup
make prepare
make ddns

# 3. Create infrastructure
make init && make apply

# 4. Configure core & application services
make traefik
make authentik
make arr-stack
make monitoring   # requires BW_SESSION for Vaultwarden secrets

# 5. Bootstrap Kubernetes
export CLUSTER_VIP="192.168.86.100"
export CONTROLPLANE_IPS="192.168.86.101"
export WORKER_IPS="192.168.86.111,192.168.86.112"
make bootstrap
make kubeconfig
make k8s-base-metallb

# 6. Verify & harden
export KUBECONFIG=talos/_out/kubeconfig
kubectl get nodes
make group-status
make harden
```

## Key Makefile Targets

Run `make help` for the complete list.

| Target | Category | Description |
|--------|----------|-------------|
| `setup`, `prepare`, `prepare-truenas`, `nut-client` | Proxmox | Base host config, ISO downloads, NUT UPS client |
| `init`, `plan`, `apply`, `plan-lxc`, `apply-lxc` | Terraform | Provision VMs and LXC containers |
| `ddns`, `traefik`, `authentik`, `wireguard`, `dns`, `step-ca`, `vaultwarden` | Core / Security | Ingress, SSO, VPN, DNS, SSH CA, password vault |
| `arr-stack`, `plex`, `upgrade-plex`, `truenas`, `homeassistant`, `beardie` | Media / Home | Media stack, NAS setup, smart home |
| `monitoring`, `watchdog`, `node-exporter`, `hypervisor-exporter` | Observability | Prometheus/Grafana/Alertmanager/Host Board, watchdog, exporters |
| `kanboard`, `mailserver`, `static-sites`, `drawio`, `immich`, `waaagh`, `netbox`, `pxe`, `booth` | Apps / Infra | Application stacks and static web sites |
| `group-status`, `group-start`, `group-stop` | Lifecycle | Manage logical service groups (`GROUP=<name>`) |
| `bootstrap`, `kubeconfig`, `health`, `k8s-base`, `k8s-base-metallb`, `approve-csrs`, `recover-k8s` | Kubernetes | Talos K8s cluster lifecycle |
| `certs-push`, `certs-pull`, `certs-check` | Certs | Back up/restore K8s configs to Vaultwarden and check TLS expiry |
| `patch-proxmox`, `patch-lxc`, `patch-docker`, `patch-docker-monday`..`friday`, `patch-pi` | Patching | OS and container updates |
| `harden`, `harden-ssh` | Security | SSH drop-in (key-only root, AEAD ciphers), fail2ban, Proxmox firewall |
| `docs-build`, `docs-dev`, `resume-build`, `consulting-build` | Sites | Build static web sites |

## Project Structure

```
.
├── Makefile                    # Workflow orchestration
├── CLAUDE.md                   # Ground truth & AI assistant instructions
├── docs/
│   ├── ARCHITECTURE.md         # Network topology, storage, resources, service groups
│   ├── DOMAIN-MAP.md           # All *.woodhead.tech routes, ports, and auth
│   ├── INFRA_MAP.md            # Generated cross-service dependency graph
│   ├── RUNBOOK.md              # Step-by-step deployment walkthrough
│   ├── PATCHING.md             # Digest pinning, upgrade & rollback procedures
│   ├── SECRETS.md              # Vaultwarden + SOPS/age + step-ca design
│   ├── ROADMAP.md              # Completed milestones & planned work
│   ├── diagrams/               # Home network wiring draw.io templates
│   └── runbooks/               # Operational runbooks (alerts, upgrades, SSO, recovery)
├── terraform/                  # Proxmox VM & LXC definitions (bpg/proxmox)
├── talos/                      # Talos cluster config & patches (talconfig.yaml)
├── ansible/
│   ├── inventory/hosts.yml     # Proxmox, Traefik, LXC, Pi, workstation inventory
│   ├── vars/service_groups.yml # Service group definitions & dependency rules
│   ├── playbooks/              # setup-*, patch-*, group-*, harden-* playbooks
│   └── files/                  # Compose files, Traefik configs, monitoring, Host Board
├── k8s/base/                   # Base namespaces, kube-state-metrics, node-exporter, MetalLB
├── scripts/                    # Bootstrap, K8s recovery, Vaultwarden certs, DDNS, NetBox seed
├── watchdog/                   # Homelab cron watchdog scripts (ceph, corosync, arp, nfs, etcd)
├── piboard/                    # Raspberry Pi Go status dashboard
└── *-site/                     # Static site sources (docs, resume, consulting, landing, help)
```

## Service Status Summary

| Service | Type | IP | Status | Subdomain |
|---------|------|----|--------|-----------|
| Traefik v3.8.2 | LXC 200 | `.20` | Active | `traefik.woodhead.tech` |
| ARR Stack (12 apps) | LXC 202 | `.22` | Active | `sonarr/radarr/prowlarr/requests/sabnzbd/...` |
| Plex | LXC 203 | `.23` | Active | `plex.woodhead.tech` |
| Monitoring + Host Board | LXC 205 | `.25` | Active | `grafana/prometheus/alertmanager/hosts.woodhead.tech` |
| Authentik 2026.11.0 | LXC 207 | `.28` | Active | `auth.woodhead.tech` |
| WireGuard | LXC 208 | `.39` | Active | UDP 51820 (`wg0`) / 51821 (`wg1`) |
| Kanboard | LXC 211 | `.33` | Active | `tasks.woodhead.tech` |
| Mailcow | LXC 212 | `.34` | Active | `mail.woodhead.tech` |
| PXE Boot Server | LXC 213 | `.59` | Active | LAN-only |
| Photos | LXC 218 | `.65` | Active | `photos.woodhead.tech` |
| DNS (dnsmasq) | LXC 221 | `.35` | Active | LAN-only (split-horizon) |
| Step-CA | LXC 222 | `.36` | Active | `step-ca.woodhead.tech` (LAN-only) |
| PBS 3.4.9-2 | LXC 223 | `.49` | Active | `pbs.woodhead.tech` |
| Hermes | LXC 224 | `.52` | Active | `hermes.woodhead.tech` |
| Vaultwarden 1.37.5 | LXC 226 | `.43` | Active | `vault.woodhead.tech` |
| Static Sites | LXC 228 | `.51` | Active | `docs/resume/lab/homelab/consulting/help/v2mom.woodhead.tech` |
| draw.io 32.8.3 | LXC 229 | `.53` | Active | `draw.woodhead.tech` |
| Immich | LXC 230 | `.55` | Active | `immich.woodhead.tech` |
| wger | LXC 231 | `.58` | Active | `wger.woodhead.tech` |
| Mealie | LXC 232 | `.61` | Active | `recipes.woodhead.tech` |
| Yarnl | LXC 233 | `.62` | Active | `yarnl.woodhead.tech` |
| Waaagh | LXC 234 | `.63` | Active | `waaagh.woodhead.tech` |
| NetBox 4.7 | LXC 235 | `.66` | Active | `netbox.woodhead.tech` |
| TrueNAS Scale 24.10.2.4 | VM 300 | `.40` | Active | `nas.woodhead.tech` |
| Home Assistant OS | VM 301 | `.41` | Active | `home.woodhead.tech` |
| Talos K8s (v1.12.12 / v1.35.12) | VMs 400, 410–411 | `.100–.112` | Active | K8s API `:6443` |

**Decommissioned (configs retained for reference/redeploy):** `recipe-site` (201, replaced by Mealie/wger/Yarnl), `jellyfin` (204), `openclaw` (206), `libby-alert` (209, PBS `ct/209`), `sdr-scanner` (210), `zigbee2mqtt` (214, was on zotac), `claude-os` (215), `pwnagotchi` (216, stopped), `ollama` (217), `omada` (225), `ragnar` (227), `alertmind` (container on 205), and `zotac` node (`.147`).

## Adding New Services

### New LXC Service
1. Create `terraform/lxc-<name>.tf` and add variables to `terraform/lxc-variables.tf`
2. Add Traefik route in `ansible/files/traefik/dynamic/<name>.yml` (include `authentik@file` if protected)
3. Create Ansible playbook in `ansible/playbooks/setup-<name>.yml` (pin Docker images by digest)
4. Add host to `ansible/inventory/hosts.yml` and service group in `ansible/vars/service_groups.yml`
5. Run `make apply-lxc`, deploy with Ansible, then `make traefik`

### New K8s Workload
1. Add manifests to `k8s/<app>/`
2. Enable the K8s catch-all route in `ansible/files/traefik/dynamic/k8s-ingress.yml`
3. Run `make traefik` to update routing
