# Offsite push of the Immich photo library

Encrypted copy of the Immich originals and database dumps to `s3://woodhead-homelab-offsite-487054650176/photos/`
(us-west-2, Glacier Instant Retrieval). The photos are NOT in PBS (they live on the TrueNAS NFS share), so this is their only backup.

- **Runs in CT 230** (Immich): `offsite-photos.timer` daily 07:30, script `/usr/local/sbin/offsite-push.sh /etc/offsite-photos`
  (the generic job shared with the PBS push), config `/etc/offsite-photos/{env,rclone.conf}`, repo `ansible/files/offsite-photos/`.
- **What:** `upload/` (originals, about 46 GB, 15.5k files), `profile/`, `library/` and `backups/` (Immich's own daily DB dumps,
  about 110 MB each; without them a restore has files but no albums, faces or metadata). Skipped: `thumbs/`, `encoded-video/` (regenerable).
- **Read-only on the NFS mount.** The job never unmounts or restarts anything; NFS clients stay hands-off (TrueNAS nfsd hang, see
  `truenas-nfsd-hang-after-client-reboot.md`).
- **Timezone:** the container clock is UTC, so the env file exports `TZ=America/Los_Angeles`; the bandwidth timetable below is Pacific time (found 2026-12-13: it had been running 8 hours off).
- **Throttle:** `BWLIMIT="07:00,512k 22:00,1500k"` in the env file, deliberately low because it shares the uplink with the PBS seed
  (1 MiB/s day, 3 MiB/s night). Raise it after the PBS seed finishes.
- **Encryption:** same rclone crypt password and salt as the PBS push (Vaultwarden note "Offsite PBS rclone crypt (password + salt)"), different bucket prefix.
- **Ledger:** `/var/lib/offsite-photos/ledger.txt` (path|size|mtime); copy-only, no deletes remotely. Watch: `journalctl -u offsite-photos -f`, `cat /var/lib/offsite-photos/metrics.prom`.
- **Monitoring & alerts:** `offsite-push.sh` writes `/var/lib/prometheus/node-exporter/offsite_photos.prom` (mode 644, atomic replace) after each batch and on exit, scraped by `prometheus-node-exporter` on CT 230 (`192.168.86.55:9100`). Alerts in `offsite_backup`: `OffsitePhotosStale` (>36h without progress), `OffsitePhotosMetricMissing` (absent 2h), `OffsitePhotosBatchesFailing` (failed batches >0 for 2h).
- **Restore:** read-only restore identity + the crypt secrets: `rclone copy offsite:upload /path`, restore the newest DB dump
  from `backups/` per the Immich restore docs (note: dumps made before 2026-12-13 are v2.7.5/pg14 and need the matching Immich version),
  then run the library scan. Not yet tested.
