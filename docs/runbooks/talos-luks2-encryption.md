# Talos LUKS2 System Disk Encryption (Kanboard #297)

Enabled LUKS2 encryption on `STATE` (`/dev/dm-0`) and `EPHEMERAL` (`/dev/dm-1`) across all three Talos nodes
(`192.168.86.101`, `192.168.86.111`, `192.168.86.112`) on 2026-12-13.

## Key type (`nodeID`)
The Proxmox VMs (400, 410, 411) have no vTPM configured, so Talos derives the LUKS2 passphrase from each VM's SMBIOS UUID
(`keys: [{nodeID: {}, slot: 0}]`). Nodes unlock automatically on boot without manual intervention. If a VM's SMBIOS UUID
(`smbios1: uuid=...` in Proxmox `qm config`) ever changes, its `STATE`/`EPHEMERAL` partitions will not unlock.

## Rollout procedure used
1. Backed up VM 400 (`talos-proxmox-cp-0`) to PBS (`pbs-tc3`) and saved a fresh `talosctl etcd snapshot`.
2. Extracted each node's live `v1alpha1` machine config, added `machine.systemDiskEncryption` for `state` and `ephemeral`,
   and validated each config with `talosctl validate --mode metal`.
3. Rolled workers one at a time (`.111`, then `.112`):
   - `kubectl drain <node> --ignore-daemonsets --delete-emptydir-data`
   - `talosctl reset --nodes <ip> --graceful=true --reboot --system-labels-to-wipe STATE --system-labels-to-wipe EPHEMERAL`
   - Located each VM's temporary maintenance-mode DHCP IP by its Proxmox MAC address, ran `talosctl apply-config --insecure`,
     flushed any transient ARP entry on Traefik (`.20`), verified `encryptionProvider: luks2`, and deleted the old node object.
4. Took a fresh post-worker etcd snapshot (so etcd held the new worker registrations) and reset the single control plane (`.101`)
   with `--graceful=false --reboot --system-labels-to-wipe STATE --system-labels-to-wipe EPHEMERAL`.
5. Applied the LUKS2 control-plane config in maintenance mode, verified `encryptionProvider: luks2`, and recovered etcd via:
   `talosctl bootstrap --nodes 192.168.86.101 --recover-from=<etcd-snapshot>`.
6. Shredded all temporary machine config files.

## Verification
```bash
export TALOSCONFIG=~/Workspace/proxmox_kubernetes_cluster/talos/_out/talosconfig
for ip in 192.168.86.101 192.168.86.111 192.168.86.112; do
  talosctl get volumestatus STATE --nodes "$ip" -o yaml | grep -E 'id:|mountLocation:|encryptionProvider:'
  talosctl get volumestatus EPHEMERAL --nodes "$ip" -o yaml | grep -E 'id:|mountLocation:|encryptionProvider:'
done
```
All 3 nodes report `encryptionProvider: luks2`, `STATE` on `/dev/dm-0`, `EPHEMERAL` on `/dev/dm-1`, all nodes `Ready`, and all pods `Running`/`Completed`.

## Gotcha (DHCP reservations)
When `STATE` is wiped, a Talos node falls back to DHCP in maintenance mode before receiving its static IP config. Until DHCP
reservations (Kanboard #290) are applied on the router, Nest DHCP can temporarily hand out a low LAN IP already used by
another host; apply the config promptly and flush Traefik's ARP cache (`ip neigh del <ip> dev eth0`) afterward.
