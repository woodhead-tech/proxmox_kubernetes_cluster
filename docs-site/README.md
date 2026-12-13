# Homelab Docs Site (`docs.woodhead.tech`)

Docusaurus static documentation site for the `woodhead.tech` Proxmox homelab, served from the `static-sites` LXC (VMID 228, `192.168.86.51:8081`) behind Traefik (`ansible/files/traefik/dynamic/static-sites.yml`).

## Development & Build (from repo root)

```bash
make docs-dev      # Start Docusaurus dev server with hot reload
make docs-build    # Build static site into docs-site/build/
```

Or directly inside `docs-site/`:

```bash
npm install
npm start          # local dev server
npm run build      # production static build -> build/
```

## Deployment

Static site assets are deployed to the `static-sites` LXC (`192.168.86.51`) via:

```bash
make static-sites
```

## Source Structure

- `docs/intro.md` — Landing overview and quick reference
- `docs/architecture.md` — Network topology, IP allocation, storage, resource allocation, service groups
- `docs/runbook.md` — Deployment walkthrough
- `docs/patching.md` — Patching, digest pinning, and rollback procedures
- `docs/roadmap.md` — Status and planned upgrades
- `docs/kubernetes/` — Talos Linux and K8s workload docs
- `docs/services/` — Per-service guides
- `docs/consulting-ops/` — Consulting operational playbooks
