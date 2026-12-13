# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Infrastructure-as-Code for a homelab on Proxmox VE. It provisions a Talos Linux Kubernetes cluster, LXC containers, and VMs (TrueNAS, Home Assistant) with Traefik as the central reverse proxy, Cloudflare DDNS, and Authentik SSO (replaced the originally-planned Authelia). Domain: `woodhead.tech`.

## Key Commands

All workflow is driven by `make`. Run `make help` or read the Makefile for the full target list.

**Infrastructure (Terraform):**
```bash
make init       # terraform init
make plan       # terraform plan
make apply      # terraform apply (creates all VMs + LXCs)
make destroy    # destroy all VMs (prompts for confirmation)
```

**Service Deployment (Ansible):**
```bash
make setup      # Configure Proxmox base (run once)
make prepare    # Download ISOs to Proxmox
make traefik    # Deploy Traefik v3.8.2 (requires CF_API_TOKEN env var)
make monitoring # Deploy monitoring stack + Host Board (reads secrets from Vaultwarden via BW_SESSION)
make watchdog   # Deploy homelab watchdog on monitoring LXC (via BW_SESSION)
make hypervisor-exporter  # node-exporter + thin-pool metrics on Proxmox nodes
make authentik  # Deploy Authentik 2026.11.0 SSO + Proxmox OIDC blueprint
make arr-stack  # Deploy ARR media stack (requires WG_PRIVATE_KEY)
make wireguard  # Deploy WireGuard VPN tunnel
make vaultwarden # Deploy Vaultwarden password manager (TLS on :443)
make static-sites # Deploy static web properties on LXC 228 (.51)
make netbox     # Deploy NetBox 4.7 DCIM/IPAM on LXC 235 (.66)
make ddns       # Deploy Cloudflare DDNS updater (with healthchecks.io heartbeat)
```

**Kubernetes (Talos):**
```bash
# Set env vars before bootstrapping:
export CLUSTER_VIP="192.168.86.100"
export CONTROLPLANE_IPS="192.168.86.101"
export WORKER_IPS="192.168.86.111,192.168.86.112"

make bootstrap      # Generate Talos configs + init cluster (destructive, one-time)
make kubeconfig     # Fetch kubeconfig to talos/_out/kubeconfig
make health         # Check cluster node/pod health
make k8s-base       # Apply base namespaces
make k8s-base-metallb  # Apply base + MetalLB IP pool
make clean          # Delete generated talos/_out/ configs only
```

**Day-2 Operations:**
```bash
make group-status   # Check status of all service groups
make patch-proxmox  # Patch Proxmox hosts (serial, one at a time)
make patch-lxc      # Patch Debian packages on all LXCs (includes traefik-gw)
make patch-docker   # Update Docker stacks (repo-defined stacks are digest-pinned)
make patch-pi       # Patch Raspberry Pi devices (piboard, etc.)
make harden-ssh     # Apply sshd drop-in (key-only root, AEAD ciphers)
make certs-check    # Verify K8s/Talos/Traefik/Authentik cert freshness
```

**Accessing the cluster:**
```bash
export KUBECONFIG=talos/_out/kubeconfig
kubectl get nodes
talosctl --talosconfig talos/_out/talosconfig health
```

## Deployment Order

Changes must follow this dependency order:

1. `setup` + `prepare` — Proxmox base config + ISOs
2. `ddns` — Cloudflare DDNS (needed before TLS certs resolve)
3. `init` → `apply` — Terraform creates all infrastructure
4. Service playbooks (`traefik`, `arr-stack`, `monitoring`, etc.)
5. `bootstrap` → `kubeconfig` → `k8s-base` — Talos K8s cluster

Traefik must be running before any HTTP/HTTPS service is reachable. The K8s cluster depends on its VMs already existing from step 3.

## Architecture

**Network (192.168.86.0/24):**
- Proxmox nodes: `.29` (`pve1`/thinkcentre1), `.30` (`pve2`/thinkcentre2), `.31` (`pve3`/thinkcentre3), `.130` (`tower1`) — 4-node Proxmox VE 9.3.1 cluster, Corosync 3.2.0, shared Ceph Squid 19.2.7 (`vmdata`, 3 OSDs on thinkcentre1–3)
- Traefik LXC: `.20` (VMID 200, Traefik v3.8.2 — single ingress for all `*.woodhead.tech` services)
- Active service LXCs: `.22` (arr-stack), `.23` (plex), `.25` (monitoring + Host Board + booth + netmap), `.28` (Authentik 2026.11.0), `.33` (Kanboard), `.34` (Mailcow), `.35` (dnsmasq), `.36` (step-ca), `.39` (WireGuard), `.43` (Vaultwarden 1.37.5), `.49` (PBS 3.4.9-2), `.51` (static-sites), `.52` (Hermes), `.53` (draw.io 32.8.3), `.55` (Immich), `.58` (wger), `.59` (PXE), `.61` (Mealie), `.62` (Yarnl), `.63` (Waaagh), `.65` (Photos), `.66` (NetBox 4.7)
- TrueNAS VM: `.40` (VMID 300 on tower1, TrueNAS Scale 24.10.2.4, 16GB RAM) | Home Assistant VM: `.41` (VMID 301 on pve1)
- K8s VIP: `.100` | control plane: `.101` (tower1, VM 400) | workers: `.111` (pve2, VM 410), `.112` (pve3, VM 411) — Talos v1.12.12 / Kubernetes v1.35.12
- Standalone devices: Piboard Pi 3B (`.131`), Klipper Ender 5 Pro (`.136`), Klipper Ender 3 (`.138`), Elegoo Centauri Carbon 2 (`.54`, `cc2.woodhead.tech`)
- MetalLB pool: `.150`–`.199`

**Talos/K8s:** Immutable OS, API-driven. Config lives in `talos/talconfig.yaml` (reference) and `talos/patches/`. Generated secrets/configs go to `talos/_out/` (gitignored).

**Traefik routing:** Static config in `ansible/files/traefik/traefik.yml`; per-service routes in `ansible/files/traefik/dynamic/*.yml`. TLS via Let's Encrypt + Cloudflare DNS challenge. Authentik `forwardAuth` middleware applied to protected routes — check the specific service's `dynamic/*.yml` for its `middlewares:` list rather than assuming a service is public.

## Homelab Ground Truth (read before debugging reachability)

- **recipe-site is retired** (decommissioned 2026-08-20, was VMID 201/`.21`) — replaced by **Mealie** (`.61`, `recipes.woodhead.tech`), **wger** (`.58`), and **Yarnl** (`.62`). All three sit behind **Authentik** (`ansible/files/traefik/dynamic/{mealie,wger,yarnl}.yml`).
- Before reasoning about whether a service exists, is public, or sits behind Authentik: check the live Traefik dynamic config (`ansible/files/traefik/dynamic/*.yml`) and Ansible inventory (`ansible/inventory/hosts.yml`) — those are the authoritative config sources (see also `docs/DOMAIN-MAP.md` and `docs/INFRA_MAP.md`).
- **Proxmox SSO**: Proxmox VE uses native Authentik OpenID Connect (`authentik` is the default realm; `akadmin@authentik` and `bwoodwar@authentik` have Administrator role) in addition to `authentik@file` forwardAuth on `proxmox.woodhead.tech` (`docs/runbooks/proxmox-authentik-sso.md`).
- **NFS / TrueNAS hands-off**: TrueNAS 24.10.2.4's `nfsd` deadlocks if NFSv4 client LXCs are stopped or `/mnt/truenas-media` is unmounted before TrueNAS maintenance (hangs host `umount`). Leave NFS-mounting LXCs up; stop only Docker containers inside them if needed. SABnzbd is capped at 40 MiB/s.
- **Split-horizon DNS**: dnsmasq LXC `dns` (VMID 221, `192.168.86.35`, `make dns`) answers `*.woodhead.tech` with Traefik `192.168.86.20`; it replaced AdGuard (decommissioned 2026-09-29). **Verified 2026-12-12: nothing is configured to use it.** The router's DHCP hands clients only itself (`192.168.86.1`), and every Proxmox node and all 25 guests use the router, then `8.8.8.8`, so they resolve `*.woodhead.tech` to the public IP (`50.34.63.148`). **Hairpin NAT currently works**: containers and LAN clients reach services through that public IP (checked from the arr-stack container and a LAN laptop), which contradicts the earlier finding that the router does not hairpin and that DHCP DNS had to be set to `.35` in Google Home (history: `docs/runbooks/router-dns-not-forwarding-to-adguard.md`). If a name works from one place and is refused from another, check hairpin/DNS first instead of assuming either note. The interim per-container `extra_hosts` workaround (Seerr pins `auth.woodhead.tech`) may now be unnecessary. There is no secondary resolver: `netsvc1` (`.207`) appears in the wiring diagram and inventory but does not exist (Kanboard #286).
- **Debugging "site can't be reached"**: work down the layers in order and show evidence at each before moving to the next: (1) client DNS resolution (which resolver does the client use and what does it return: the router `.1` answers the public IP, `.35` answers `192.168.86.20`), (2) Traefik router match, (3) Authentik forward-auth, (4) backend container health via SSH/`docker compose ps`. Never bypass DNS (`curl --resolve`, `/etc/hosts`) to "prove" a layer works — that hides the actual failure.
- **Physical network & DCIM**: ISP is **Ziply Fiber** (ONT in Master Bedroom -> `Google Nest 1` `.1` -> Ethernet run -> Server Room Rack 1 `Dell X1026` + Patch Panel + MoCA adapter -> `ThinkCentres 1–3` + standalone `Tower 1`; MoCA coax feeds Living Room `Nest 2` -> 5-port switch -> `Zotac` [offline] + `TV` + `Elegoo CC2` `.54`, and Ender's Bedroom `Nest 3`; Workshop `Nest 4` is mesh-only + Klipper printers; Rack 2 is currently empty). Visual maps live in `docs/diagrams/home-network-wiring-template.drawio` (3 tabs: current wiring, Proxmox IPs, target upgrade topology; edit at `https://draw.woodhead.tech`, LXC 229 / `.53`). Authoritative DCIM/IPAM is **NetBox 4.7** at `https://netbox.woodhead.tech` (LXC 235 / `.66` on `tower1` since the 2026-12-12 rebalance, Ceph `vmdata`, `make netbox`, Authentik `REMOTE_AUTH_ENABLED`, seeded via `scripts/seed-netbox.py`).

**Monitoring stack:** Prometheus v3.17.0 + Grafana 13.4.0 + Alertmanager v0.35.1 + Host Board (`hosts.woodhead.tech`, `:8090`) + blackbox/PVE/NUT exporters + watchdog cron on LXC 205 (`192.168.86.25`, tower1). Alertmanager posts directly to Discord (alertmind was decommissioned 2026-12-11) and feeds an external healthchecks.io dead-man's switch. Hypervisors run node-exporter + thin-pool metadata textfile collector (`make hypervisor-exporter`). Static sites moved off LXC 205 to `static-sites` LXC 228 (`192.168.86.51`).

**Decommissioned services (configs/playbooks retained for reference or redeploy):** `recipe-site` (201, replaced by Mealie/wger/Yarnl), `jellyfin` (204), `openclaw` (206), `libby-alert` (209, PBS `ct/209`), `sdr-scanner` (210, disabled), `zigbee2mqtt` (214, was on zotac), `claude-os` (215), `pwnagotchi` (216, stopped on pve3), `ollama` (217), `omada` (225; inventory host `omada` currently points to PBS `.49`), `ragnar` (227), `alertmind` (container on 205), and `zotac` node (`.147`, worker-2 `.113`).

**Piboard:** Go dashboard on a Raspberry Pi 3B (192.168.86.131) with a Waveshare 5" HDMI display. Polls Prometheus via HTTP API, streams status via SSE to a Chromium kiosk. Source in `piboard/`, deployed via `make deploy PI_HOST=...` from the piboard directory. Patched via `make patch-pi`.

## Configuration Files

Before first use, copy and edit:
```bash
cp terraform/terraform.tfvars.example terraform/terraform.tfvars
# Also update: ansible/inventory/hosts.yml
```

IPs in `terraform/terraform.tfvars` and `ansible/inventory/hosts.yml` must be kept in sync — Terraform sets IPs via `ipconfig0`, Ansible uses them for SSH targeting.

## Sensitive / Gitignored Files

- `terraform/terraform.tfvars` — Proxmox API token, SSH keys, cluster topology
- `talos/_out/` — Generated Talos configs containing cluster secrets
- `ansible/files/wireguard/clients/` — WireGuard private keys
- `.env` files — API tokens and credentials

## Tool Dependencies

Local tools required: `terraform >= 1.5`, `talosctl` (matching cluster version), `kubectl`, `ansible`. Terraform provider: `bpg/proxmox ~> 0.66.0`.

## Docs

Detailed reference in `docs/`:
- `ARCHITECTURE.md` — network flows, storage, resource allocation, service groups
- `DOMAIN-MAP.md` — all `*.woodhead.tech` Traefik routes, ports, and auth
- `INFRA_MAP.md` — generated cross-service dependency graph (`/infra-graph`)
- `RUNBOOK.md` — step-by-step deployment walkthrough
- `PATCHING.md` — update strategy, digest pinning, and rollback procedures
- `SECRETS.md` — Vaultwarden + SOPS/age + step-ca secrets architecture
- `ROADMAP.md` — completed milestones, planned services, and IP plan
- `runbooks/` — incident postmortems and operational runbooks (alerts, upgrades, SSO, rebalance, recovery)
