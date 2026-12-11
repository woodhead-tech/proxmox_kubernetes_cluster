# Cold boot after power loss: NAS-bound LXCs exit, dovecot stays down

**Date:** 2026-11-08 (after ~8h full power loss)

## Symptoms
- After a whole-lab cold boot, `arr-stack` (202) and `pxe` (213) on pve2 were `stopped`
  (`pve-container@<id>.service: Main process exited, code=exited, status=1`).
- `mnt-truenas\x2dmedia.mount` `failed (Result: timeout)` on pve2 and pve3.
- `pbs` (223) stopped: no `onboot` set.
- Mailcow dovecot `Exited (128)`, `docker start` fails with
  `error setting rlimit type 6: operation not permitted`.

## Root cause
1. **NFS race.** TrueNAS is a VM on tower1. Every node boots in parallel, and PVE
   startup order only works within one node. pve2 started 202/213 (which bind-mount
   `/mnt/truenas-media`) before TrueNAS served NFS; the 30s `x-systemd.mount-timeout`
   expired and the LXCs exited. pve3's fstab also lacked `x-systemd.automount`.
2. **PBS** was never given `onboot`.
3. **dovecot.** Mailcow's update on 2026-10-28 regenerated compose with `nproc: 65535`.
   The override capped it at 30000, but in a 3 GiB unprivileged LXC the hard
   RLIMIT_NPROC is 26027, so runc cannot set 30000. Dovecot had been down since the
   update, not the outage.

## Fix (applied 2026-11-08)
- pve2: `/etc/systemd/system/pve-guests.service.d/wait-truenas-nfs.conf` blocks guest
  startup until `192.168.86.40:2049` answers (bounded ~7.5 min, always exits 0).
  Do NOT add this on tower1: TrueNAS starts inside that same unit, so it would deadlock.
- tower1: `qm set 300 --startup order=1,up=180` (was `up=30`) so 203/205/230 wait for
  TrueNAS to finish booting.
- pve3: fstab aligned with the others (`nfsvers=4.2,soft,_netdev,x-systemd.automount,x-systemd.mount-timeout=30`).
- PBS: `pct set 223 --onboot 1`.
- dovecot: in `/opt/mailcow-dockerized/docker-compose.override.yml` set `nproc: 20000`,
  then `docker compose up -d dovecot-mailcow`.

## Recovery steps if it happens again
```bash
# NFS not mounted on a node
ssh root@<node> 'mount /mnt/truenas-media && ls /mnt/truenas-media | head -3'
# Start NAS-bound LXCs only after the mount shows files
ssh root@192.168.86.30 'pct start 202; pct start 213'
```

## Verify
`/media` populated inside 202/203, arr UIs return 302 through Traefik and 200/302 direct
on :8989/:7878/:9696/:6767/:8080/:5055, mail ports 993/143 open, `pvesh get /cluster/resources --type vm` shows no unexpected `stopped`.

## Open follow-ups
- Mailcow's nproc ceiling depends on LXC memory; if the LXC is resized, re-check the override.
- This host-level config is not in Ansible; consider moving it into the repo.
