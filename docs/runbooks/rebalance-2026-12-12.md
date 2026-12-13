# Container rebalance off thinkcentre1 (2026-12-12)

## Why
thinkcentre1 (pve1, `.29`) has 7.8 GB RAM but 17.9 GB allocated to 15 LXCs plus the Home Assistant VM. It was
~5 GB into swap, including ~1.5 GB of osd.0 and parts of the Ceph mon/mgr, and the newest guest (netbox) had 1 GB
of its 1.1 GB swapped out. Memory use had grown 75.8% -> 87.2% over a week. See `alerts.md` (ceph section) for
why this is the leading suspect for osd.0's slow ops.

## What moved
| CT | Name | From | To | Downtime |
|----|------|------|----|----------|
| 235 | netbox | thinkcentre1 | tower1 | ~50 s (14 s shutdown + app start) |
| 234 | waaagh | thinkcentre1 | tower1 | ~35 s |

Both have their root disk on `vmdata` (Ceph RBD, shared), so `pct migrate <id> tower1 --restart` copied nothing.
IPs and MACs are unchanged. Effect on pve1: available RAM 972 -> 1597 MB, swap used 5121 -> 3895 MB, and swap
keeps draining as the freed pages are not re-read. tower1 lost ~1.3 GB of its ~7.4 GB headroom.

Undo: `ssh root@192.168.86.130 'pct migrate 235 thinkcentre1 --restart'` (same for 234).

## Why only these two
- The three thinkcentres are all swapping (pve1 5.1 GB, pve2 3.9 GB, pve3 3.2 GB) and have ~7.8 GB each, so moving
  guests between them just moves the problem. Only tower1 (32 GB, ~6 GB free) has RAM headroom.
- tower1's `local-lvm` thin pool is small (83 GB, ~46% used) and has gone read-only before, so guests with
  node-local disks are NOT moved there. Only guests whose root disk is on shared Ceph (`vmdata`) are cheap and safe.
- The other 13 pve1 containers use node-local `local-lvm`. wger (12 GB used) is the next-best candidate:
  `pct move-volume 231 rootfs vmdata` (stopped) would make it shared and movable; not done, it adds write load to Ceph.
- Core services (traefik, authentik, dns, step-ca, vaultwarden, wireguard) were deliberately left alone.

## Terraform caveat (important)
`terraform.tfvars` `node_assignments` now says tower1 for both (local, gitignored). netbox is in Terraform state
(waaagh is not). Because the state still has netbox on thinkcentre1, `terraform plan` now reports
`1 to add` for it (it cannot find CT 235 at the old node). That fails safe: an `apply` would hit a VMID conflict with
the real CT 235 and error out.

Do NOT fix it by importing: `terraform import ... tower1/235` was tried and produced `1 to add, 1 to destroy`
(replacement forced by attributes the import cannot read back, e.g. `unprivileged`, `vm_id`), which would destroy
the real container. It was rolled back (state restored byte-for-byte from `terraform.tfstate.bak-before-netbox-move-*`).
A real fix needs `lifecycle { ignore_changes = [...] }` for those attributes in `lxc-netbox.tf` (not committed yet)
before importing, and a clean `terraform plan` as the gate. Until then, avoid bare `make apply-lxc`.

## Still to do
- pve1 remains tight (see the memory alert idea in the PR discussion); more RAM is the durable fix.
- Stale location comments in `ansible/inventory/hosts.yml` still say "thinkcentre1" for these two.
- tower1's monitoring LXC (205) runs at 2008/2048 MB of its cap; raise it before it OOMs.
