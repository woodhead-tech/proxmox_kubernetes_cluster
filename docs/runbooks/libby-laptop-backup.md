# Libby laptop backup (Kanboard #307)

Plan: `~/PROJECT_PLANS/libby-laptop/backup-plan.md` (outside git). Laptop LIBBYSLENOVO (192.168.86.209), about 4 GB of user data.

| Layer | What | Where |
|---|---|---|
| Configs | app list, settings notes, scripts | GitHub `woodhead-tech/libby_configs` + `L:\configs` mirror |
| Cloud | Desktop, Documents, Pictures | OneDrive (known-folder backup, already on) |
| NAS copy | those folders + Downloads | `\\192.168.86.40\libby\laptop-backup`, nightly robocopy with no `/MIR` (deletes are not propagated) |
| NAS versions | history of the NAS copy | TrueNAS snapshots of `tank/libby` (this repo: `scripts/truenas/setup-snapshots-libby.sh`) |
| Offsite | `tank/libby` is included in the offsite backup job | see the offsite backup plan |
| Alert | healthchecks.io check `libby-laptop-backup` (3 day period, 1 day grace) | ping URL in Vaultwarden item "Healthchecks Libby Laptop Backup Ping URL" (Libby collection) |

## Snapshots (TrueNAS, applied 2026-12-17)
`BW_SESSION=$(bw unlock --raw) scripts/truenas/setup-snapshots-libby.sh` (idempotent; re-run to change retention).
- `hourly-*` every hour, keep 24 hours; `daily-*` 02:30, keep 30 days; `weekly-*` Sunday 03:30, keep 8 weeks.
- A distinct naming prefix per tier so one tier's retention never prunes another tier's snapshots.
- `allow_empty=true` on all tiers: with false, TrueNAS skips a snapshot when nothing changed since the latest snapshot of ANY tier, so the hourly
  task would starve the daily and weekly tiers. Empty snapshots cost only metadata (count is capped at 24 + 30 + 8).
- `snapdir=VISIBLE` on `tank/libby`, so `.zfs/snapshot` is browsable over SMB.
- Snapshots are copy-on-write and cost almost nothing at this data size. Check with `zfs list -t snapshot` equivalents in the UI
  (Data Protection > Periodic Snapshot Tasks) or `GET /api/v2.0/zfs/snapshot?dataset=tank/libby`.

## Restore a file or folder
1. In Explorer open `\\192.168.86.40\libby\.zfs\snapshot`, pick the snapshot (name carries the date and time), copy the file out.
   Right click > Properties > Previous Versions on a file inside `L:` also works.
2. Whole-dataset rollback (Brandon only, destructive: loses everything newer): TrueNAS UI > Storage > snapshot > Rollback.
   Prefer cloning or copying out a single folder.

## Laptop restore
Rebuild with `libby_configs/RECOVERY.md` and `winget-packages.json`; copy data back from OneDrive or `laptop-backup`.

## Things that look like bugs but are not
- `.zfs` shows as a hidden folder in the share; that is the snapshot directory.
- A failed or missed backup alerts only after about 4 days (3 day period + 1 day grace); the laptop is often off, so a tighter alert would be noise.
