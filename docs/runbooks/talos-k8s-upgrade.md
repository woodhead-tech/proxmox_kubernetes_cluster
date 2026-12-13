# Talos and Kubernetes upgrade runbook

Done on 2026-12-12: Talos 1.12.5 -> 1.12.12 on all three nodes, Kubernetes 1.32.0 -> 1.35.12 (1.33.13, 1.34.13, 1.35.12). Single control plane (`192.168.86.101`, VM 400),
workers `.111` (VM 410) and `.112` (VM 411). Stock installer image, no extensions, no schematic. About 30 minutes of work; only the API was briefly unavailable.

## Before
- `talosctl -n 192.168.86.101 etcd snapshot <file>`: contains cluster secrets, keep it **outside git** (mode 600).
- Fresh PBS backups of VMs 400, 410 and 411 (`vzdump <vmid> --storage pbs-tc3 --mode snapshot`). Run them detached on the node; a dropped SSH session kills a foreground run.
- `kubectl get nodes`, `kubectl get pods -A` all healthy. Confirm the installer image is the stock one (`talos/patches/*.yaml`) and there are no extensions (`talosctl get extensions`).
- Pick targets: latest Talos patch of the current minor, then each Kubernetes minor in turn (a minor must not be skipped). Check the Talos support matrix for the Kubernetes range.

## Talos OS (workers first, control plane last)
For a worker: `kubectl cordon` + `kubectl drain --ignore-daemonsets --delete-emptydir-data`, then
`talosctl -n <ip> upgrade --image ghcr.io/siderolabs/installer:v1.12.12 --preserve --wait`, wait for the node to report the new version and Ready, `kubectl uncordon`.
For the control plane: no drain, same command. **`--preserve` matters on a single control plane** (etcd lives on the node). The API is unreachable for a few minutes. It took about 3 minutes here.
A worker upgrade took about a minute and a half.

## Kubernetes (one minor at a time)
`talosctl -n 192.168.86.101 upgrade-k8s --to 1.33.13` (use `--dry-run` first to see the manifest changes), then verify, then `1.34.13`, then `1.35.12`.
Gate between steps: all nodes report the new version, 3/3 Ready, 0 pods not running. Each step took 7 to 8 minutes.
`upgrade-k8s` is safe to re-run: the first attempt at 1.34.13 failed in its image pre-pull stage (connection reset), before any change, and a rerun completed it.

## After
- `talosctl health --control-plane-nodes <cp> --worker-nodes <w1>,<w2>` (all OK), MetalLB pool and one speaker per node present, CoreDNS on the new version.
- Update `talos/talconfig.yaml` (`talosVersion`, `kubernetesVersion`) to what is running. It had drifted (said 1.35.2 while the cluster ran 1.32.0).
- The local `talosctl` client (v1.14.7) is newer than the nodes' Talos (v1.12.x); that worked for all of the above.

## Gotchas
- `talosctl version` prints `Server:` then `NODE:` then `Tag:`: parse the tag with `grep -A4 '^Server' | grep Tag`, not `-A1`.
- The upgrade command returning quickly with a "post check passed" is the real signal; the pipe's exit code is not.
- The Kubernetes control plane runs as static pods, so `kubectl` shows the new image versions only after each step finishes.
